import { SERVER_TICK_RATE } from '../shared/constants.js';
import type { ClientMessage, MapId, PrimaryWeaponId, ServerMessage } from '../shared/types.js';
import { RoomManager, type GameRoom } from '../server/room.js';

const TICK_MS = 1000 / SERVER_TICK_RATE;

/** One private bot match, using the same rules and snapshots as a multiplayer room. */
export class OfflineHost {
  private room: GameRoom | null = null;
  private playerId = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextTickAt = 0;

  start(name: string, map: MapId, weapon: PrimaryWeaponId, receive: (event: ServerMessage) => void): void {
    const session = new RoomManager('lan', 1).createRoom({
      readyState: 1, bufferedAmount: 0,
      send: raw => receive(JSON.parse(raw)),
      close: () => this.stop(),
    }, name, map, 2, weapon);
    if (!session.ok) throw new Error(session.message);
    this.room = session.room;
    this.playerId = session.player.id;
    this.setPaused(false);
  }

  send(msg: ClientMessage): boolean {
    if (!this.room) return false;
    this.room.handleMessage(this.playerId, msg);
    return true;
  }

  setPaused(paused: boolean): void {
    if (paused) {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null;
    } else if (this.room && this.timer === null) {
      this.nextTickAt = performance.now() + TICK_MS;
      this.timer = setTimeout(this.tick, TICK_MS);
    }
  }

  stop(): void {
    this.setPaused(true);
    this.room = null;
  }

  private readonly tick = (): void => {
    const now = performance.now();
    // Recover short frame delays, but never replay a long tab suspension as a burst.
    for (let step = 0; step < 2 && now >= this.nextTickAt; step++) {
      this.nextTickAt += TICK_MS;
      this.room?.tick();
      if (this.timer === null) return;
    }
    if (this.nextTickAt <= now) this.nextTickAt = now + TICK_MS;
    this.timer = setTimeout(this.tick, Math.max(0, Math.ceil(this.nextTickAt - performance.now())));
  };
}
