import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { PROTOCOL_VERSION } from '../shared/constants.js';
import type { ServerInfoResponse } from '../shared/types.js';
type LanInterfaceEntry = ServerInfoResponse['lanInterfaces'][number];
import { LocalHostEngine, type HostRoomMeta } from './localHostEngine.js';

export interface DiscoveredLanRoom {
  origin: string;
  ip: string;
  port: number;
  code: string;
  hostName: string;
  mapId: string;
  mode: string;
  players: number;
  maxPlayers: number;
  phase: string;
  hostType: string;
}

export const DEFAULT_ONLINE_ORIGIN = 'https://rushpoint.onrender.com';

interface RushpointHostPluginInterface {
  startServer(opts: { port?: number }): Promise<{
    port: number;
    selectedIp: string | null;
    interfaces: LanInterfaceEntry[];
  }>;
  stopServer(): Promise<{ stopped: boolean }>;
  getLanInterfaces(): Promise<{
    selectedIp: string | null;
    interfaces: LanInterfaceEntry[];
  }>;
  setSelectedLanIp(opts: { address: string }): Promise<{ selectedIp: string }>;
  setServerMeta(opts: { activeRooms: number; activeRoom: HostRoomMeta | null }): Promise<{ ok: boolean }>;
  discoverRooms(opts?: { code?: string; port?: number }): Promise<{
    rooms: DiscoveredLanRoom[];
    gatewayIp: string | null;
    diag?: string;
  }>;
  bindNetworkForOrigin(opts: { origin: string | null }): Promise<{ bound: boolean }>;
  sendWs(opts: { id: number; data: string }): Promise<{ ok: boolean }>;
  sendWsBatch(opts: { items: Array<{ id: number; data: string }> }): Promise<{ ok: boolean }>;
  closeWs(opts: { id: number; code?: number; reason?: string }): Promise<{ ok: boolean }>;
  setKeepScreenOn(opts: { enabled: boolean }): Promise<{ ok: boolean }>;
  getPowerState(): Promise<{ saver: boolean; thermal: number }>;
  calibrateGyro(): Promise<{ status: 'ok' | 'moved' | 'timeout' | 'unavailable' | 'cancelled' }>;
  cancelGyroCalibration(opts: { reset: boolean }): Promise<void>;
  isGyroAvailable(): Promise<{ available: boolean }>;
  setGyroEnabled(opts: { enabled: boolean }): Promise<{ enabled: boolean }>;
  vibrate(opts: { ms: number }): Promise<{ ok: boolean }>;
  exitApp(): Promise<{ ok: boolean }>;
  addListener(eventName: 'wsOpen', cb: (ev: { id: number }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'wsMessage', cb: (ev: { id: number; data: string }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'wsClose', cb: (ev: { id: number }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'gyro', cb: (ev: { dyaw: number; dpitch: number }) => void): Promise<PluginListenerHandle>;
}

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/**
 * Parse a user-entered local host address or full invite link into origin + optional room code.
 * Accepts e.g. "192.168.43.1", "192.168.43.1:3000", "http://192.168.43.1:3000/?room=AB3CD4".
 */
export function parseHostTargetInput(raw: string): { origin: string; roomCode: string | null } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `http://${candidate}`;
  }
  try {
    const u = new URL(candidate);
    if (!u.hostname) return null;
    if (!u.port && u.protocol === 'http:') {
      u.port = '3000';
    }
    const roomParam = u.searchParams.get('room');
    return { origin: `${u.protocol}//${u.host}`, roomCode: roomParam };
  } catch {
    return null;
  }
}

let pluginSingleton: RushpointHostPluginInterface | null = null;
function getPlugin(): RushpointHostPluginInterface {
  if (!pluginSingleton) {
    pluginSingleton = registerPlugin<RushpointHostPluginInterface>('RushpointHost');
  }
  return pluginSingleton;
}

export class NativeHostController {
  private readonly plugin = getPlugin();
  private engine: LocalHostEngine | null = null;
  private listeners: PluginListenerHandle[] = [];
  private hosting = false;
  private port = 3000;
  private selectedLanIp: string | null = null;
  private lanInterfaces: LanInterfaceEntry[] = [];

  isHosting(): boolean {
    return this.hosting;
  }

  async startHosting(preferredPort = 3000): Promise<ServerInfoResponse> {
    if (this.hosting && this.engine) {
      await this.refreshInterfaces();
      return this.buildServerInfo();
    }

    const res = await this.plugin.startServer({ port: preferredPort });
    this.port = res.port;
    this.selectedLanIp = res.selectedIp;
    this.lanInterfaces = res.interfaces;

    this.engine = new LocalHostEngine(
      {
        sendBatch: (items) => {
          void this.plugin.sendWsBatch({ items });
        },
        closeClient: (id, code, reason) => {
          void this.plugin.closeWs({ id, code, reason });
        },
        onMeta: (activeRooms, activeRoom) => {
          void this.plugin.setServerMeta({ activeRooms, activeRoom });
        },
      },
      1
    );

    const hOpen = await this.plugin.addListener('wsOpen', (ev) => {
      this.engine?.handleRemoteOpen(ev.id);
    });
    const hMsg = await this.plugin.addListener('wsMessage', (ev) => {
      this.engine?.handleRemoteMessage(ev.id, ev.data);
    });
    const hClose = await this.plugin.addListener('wsClose', (ev) => {
      this.engine?.handleRemoteClose(ev.id);
    });
    this.listeners = [hOpen, hMsg, hClose];

    this.engine.start();
    this.hosting = true;
    return this.buildServerInfo();
  }

  async stopHosting(): Promise<void> {
    this.hosting = false;
    for (const h of this.listeners) {
      try { await h.remove(); } catch { /* noop */ }
    }
    this.listeners = [];
    if (this.engine) {
      this.engine.stop();
      this.engine = null;
    }
    try { await this.plugin.stopServer(); } catch { /* noop */ }
  }

  getLoopbackTransport() {
    return {
      open: (onServerMessage: (data: string) => void) => {
        this.engine?.openLoopback(onServerMessage);
      },
      send: (data: string) => {
        this.engine?.sendLoopback(data);
      },
      close: () => {
        this.engine?.closeLoopback();
      },
    };
  }

  private lastLanDiag = '';

  getLastLanDiag(): string {
    return this.lastLanDiag;
  }

  async discoverRooms(code?: string): Promise<DiscoveredLanRoom[]> {
    const res = await this.plugin.discoverRooms({ code: code ?? '', port: 3000 });
    this.lastLanDiag = typeof res?.diag === 'string' ? res.diag : '';
    return Array.isArray(res.rooms) ? res.rooms : [];
  }

  async bindNetworkForOrigin(origin: string | null): Promise<boolean> {
    try {
      const res = await this.plugin.bindNetworkForOrigin({ origin });
      return Boolean(res?.bound);
    } catch {
      return false;
    }
  }

  async refreshInterfaces(): Promise<ServerInfoResponse> {
    const res = await this.plugin.getLanInterfaces();
    this.selectedLanIp = res.selectedIp;
    this.lanInterfaces = res.interfaces;
    return this.buildServerInfo();
  }

  async setSelectedLanIp(address: string): Promise<string> {
    const res = await this.plugin.setSelectedLanIp({ address });
    this.selectedLanIp = res.selectedIp;
    return res.selectedIp;
  }

  buildServerInfo(): ServerInfoResponse {
    return {
      mode: 'lan',
      selectedLanIp: this.selectedLanIp,
      lanInterfaces: this.lanInterfaces,
      port: this.port,
      publicOrigin: null,
      maxRooms: 1,
      activeRooms: this.engine ? this.engine.roomManager.rooms.size : 0,
      version: PROTOCOL_VERSION,
      otherHostHint:
        'Turn on Mobile Hotspot (or connect to shared Wi-Fi). Friends can scan the lobby QR code from any browser or the Android app — zero laptop or internet needed.',
    };
  }

  exitApp(): void {
    void this.plugin.exitApp();
  }

  private gyroListener: PluginListenerHandle | null = null;

  setKeepScreenOn(enabled: boolean): void {
    void this.plugin.setKeepScreenOn({ enabled }).catch(() => {});
  }

  async getPowerState() {
    return this.plugin.getPowerState().catch(() => null);
  }

  async calibrateGyro() {
    try {
      return (await this.plugin.calibrateGyro()).status;
    } catch {
      return 'unavailable' as const;
    }
  }

  cancelGyroCalibration(reset = false): void {
    void this.plugin.cancelGyroCalibration({ reset }).catch(() => {});
  }

  async isGyroAvailable(): Promise<boolean> {
    try {
      const res = await this.plugin.isGyroAvailable();
      return Boolean(res?.available);
    } catch {
      return false;
    }
  }

  async attachGyroListener(cb: (dyaw: number, dpitch: number) => void): Promise<void> {
    if (this.gyroListener) {
      try { await this.gyroListener.remove(); } catch { /* noop */ }
      this.gyroListener = null;
    }
    try {
      this.gyroListener = await this.plugin.addListener('gyro', (ev) => {
        if (typeof ev.dyaw === 'number' && typeof ev.dpitch === 'number') {
          cb(ev.dyaw, ev.dpitch);
        }
      });
    } catch {
      // Ignore if sensor plugin unavailable
    }
  }

  async setGyroEnabled(enabled: boolean): Promise<boolean> {
    try {
      const res = await this.plugin.setGyroEnabled({ enabled });
      return Boolean(res?.enabled);
    } catch {
      return false;
    }
  }

  vibrate(ms: number): void {
    void this.plugin.vibrate({ ms });
  }
}
