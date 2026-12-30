import { PING_INTERVAL_MS, PROTOCOL_VERSION } from '../shared/constants.js';
import type { ClientMessage, ServerMessage } from '../shared/types.js';
import type { OfflineHost } from './offlineHost.js';

export type ConnStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface NetworkCallbacks {
  onStatus: (status: ConnStatus, info?: string) => void;
  onMessage: (msg: ServerMessage) => void;
  onRtt?: (rttMs: number) => void;
}

export class NetworkClient {
  private ws: WebSocket | null = null;
  private connecting: Promise<void> | null = null;
  private cb: NetworkCallbacks;
  private status: ConnStatus = 'disconnected';
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pingIntervalMs = PING_INTERVAL_MS;
  private pingCid = 0;
  private pingSentAt = new Map<number, number>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private manualClose = false;
  private reconnectAuth: { code: string; token: string } | null = null;
  private local: OfflineHost | null = null;
  rttMs = 0;

  constructor(cb: NetworkCallbacks) {
    this.cb = cb;
  }

  get offlineHost(): OfflineHost | null {
    return this.local;
  }

  playOffline(host: OfflineHost): void {
    this.close();
    this.setReconnectAuth(null, null);
    this.rttMs = 0;
    this.local = host;
  }

  getWsUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  setReconnectAuth(code: string | null, token: string | null): void {
    this.reconnectAuth = code && token ? { code, token } : null;
    if (!this.reconnectAuth) this.cancelReconnect();
  }

  private cancelReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  connect(): Promise<void> {
    if (this.local) return Promise.resolve();
    this.manualClose = false;
    this.cancelReconnect();
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.ws?.readyState === WebSocket.CONNECTING && this.connecting) return this.connecting;

    this.connecting = new Promise<void>((resolve, reject) => {
      this.setStatus(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
      let settled = false;

      const ws = new WebSocket(this.getWsUrl());
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.connecting = null;
        this.reconnectAttempt = 0;
        this.setStatus('connected');
        this.startPingLoop();
        if (!settled) {
          settled = true;
          resolve();
        }
        // Automatically attempt token reconnect if we lost socket mid-room
        if (this.reconnectAuth) {
          this.send({
            v: PROTOCOL_VERSION,
            t: 'reconnect',
            code: this.reconnectAuth.code,
            token: this.reconnectAuth.token,
          });
        }
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws || typeof ev.data !== 'string') return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(ev.data) as ServerMessage;
        } catch {
          return;
        }
        if (msg.t === 'pong') {
          const sent = this.pingSentAt.get(msg.cid);
          if (sent !== undefined) {
            const rtt = Math.max(1, performance.now() - sent);
            // Lighter smoothing so latency spikes appear promptly during active matches
            this.rttMs = this.rttMs === 0 ? Math.round(rtt) : Math.round(this.rttMs * 0.4 + rtt * 0.6);
            this.pingSentAt.delete(msg.cid);
            this.cb.onRtt?.(this.rttMs);
          }
          return;
        }
        this.cb.onMessage(msg);
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('Could not connect to game server WebSocket.'));
        }
      };

      ws.onclose = (event) => {
        if (!settled) {
          settled = true;
          reject(new Error('Connection closed before joining the game server.'));
        }
        if (this.ws !== ws) return;
        this.connecting = null;
        this.stopPingLoop();
        this.ws = null;
        // A newer tab or connection owns this slot. Never fight it for ownership.
        if (event.code === 4000) {
          this.setReconnectAuth(null, null);
          this.setStatus('disconnected', 'This player reconnected in another session.');
          return;
        }
        if (this.manualClose) {
          this.setStatus('disconnected');
          return;
        }
        if (this.reconnectAuth && this.reconnectAttempt < 8) {
          const delay = Math.min(8000, 600 * Math.pow(1.6, this.reconnectAttempt));
          this.reconnectAttempt++;
          this.setStatus('reconnecting', `Reconnecting in ${(delay / 1000).toFixed(1)}s...`);
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            void this.connect().catch(() => {});
          }, delay);
        } else {
          this.setStatus('disconnected', 'Connection lost.');
        }
      };
    });
    return this.connecting;
  }

  send(msg: ClientMessage): boolean {
    if (this.local) return this.local.send(msg);
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  close(): void {
    this.local?.stop();
    this.local = null;
    this.manualClose = true;
    this.cancelReconnect();
    this.connecting = null;
    this.stopPingLoop();
    if (this.ws) {
      this.ws.close(1000, 'Client closed');
      this.ws = null;
    }
    this.setStatus('disconnected');
  }

  private setStatus(s: ConnStatus, info?: string): void {
    this.status = s;
    this.cb.onStatus(s, info);
  }

  private sendPing(): void {
    if (!this.isOpen()) return;
    const cid = ++this.pingCid;
    this.pingSentAt.set(cid, performance.now());
    if (this.pingSentAt.size > 10) {
      const firstKey = this.pingSentAt.keys().next().value;
      if (firstKey !== undefined) this.pingSentAt.delete(firstKey);
    }
    if (this.rttMs > 0) {
      this.send({ v: PROTOCOL_VERSION, t: 'ping', cid, rtt: Math.round(this.rttMs) });
    } else {
      this.send({ v: PROTOCOL_VERSION, t: 'ping', cid });
    }
  }

  /** Adjust ping cadence (e.g. 500 ms during active matches, 2000 ms in Lobby/menu). */
  setPingIntervalMs(ms: number): void {
    const clamped = Math.max(250, Math.round(ms));
    if (clamped === this.pingIntervalMs) return;
    this.pingIntervalMs = clamped;
    if (this.isOpen()) {
      this.startPingLoop();
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    // Measure real end-to-end RTT right away on connect instead of waiting 2 seconds
    this.sendPing();
    this.pingTimer = setInterval(() => {
      this.sendPing();
    }, this.pingIntervalMs);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.pingSentAt.clear();
  }
}
