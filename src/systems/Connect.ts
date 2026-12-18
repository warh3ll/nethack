import { CONNECT_SERVERS } from '../data/objectives';

/**
 * State of one "connect servers" objective: grab the cable at either server, carry it to the other,
 * hold E there to attach it. Pure logic, no Phaser; CableServers draws it.
 */
export class Connect {
  /** True once the cable has been grabbed at either server. */
  grabbed = false;
  /** Which server the cable is attached to while grabbed; the other one is the target. */
  from: 'a' | 'b' = 'a';
  /** How long E has been held at the target server (ms). */
  attachMs = 0;

  /** Co-op: the state the guest needs to draw the cable. */
  toNet(): unknown[] {
    const u = this.unwind;
    return [this.grabbed, this.from, this.attachMs, u ? [u.x, u.y, u.ms, u.from] : null];
  }

  /** Co-op guest: takes over the host's state. */
  fromNet(n: unknown[]) {
    const [grabbed, from, attachMs, u] = n as [boolean, 'a' | 'b', number, [number, number, number, 'a' | 'b'] | null];
    this.grabbed = grabbed;
    this.from = from;
    this.attachMs = attachMs;
    this.unwind = u ? { x: u[0], y: u[1], ms: u[2], from: u[3] } : null;
  }

  get progress() {
    return Math.min(1, this.attachMs / CONNECT_SERVERS.attachMs);
  }

  get complete() {
    return this.attachMs >= CONNECT_SERVERS.attachMs;
  }

  /** Taking damage resets the attach action (the cable stays in hand). */
  reset() {
    this.attachMs = 0;
  }

  /** Lets go of the cable at (x, y): it winds back to the server it came from. Also when the carrier goes down. */
  drop(x: number, y: number) {
    if (!this.grabbed) return;
    this.grabbed = false;
    this.attachMs = 0;
    this.unwind = { x, y, ms: 0, from: this.from };
  }

  /** After a drop: where the loose end lay and how far the cable has unwound back to the server it came from (ms). */
  unwind: { x: number; y: number; ms: number; from: 'a' | 'b' } | null = null;

  /**
   * @param pressed E went down this frame
   * @param held E is currently down
   * @param nearA player is within grab range of server A (either server can be the start)
   * @param nearB player is within grab range of server B
   * @param speed multiplier on how fast the attach hold fills (the carrier's hack-speed cyberware)
   */
  update(deltaMs: number, pressed: boolean, held: boolean, nearA: boolean, nearB: boolean, playerX: number, playerY: number, speed = 1) {
    if (this.unwind) {
      this.unwind.ms += deltaMs;
      if (this.unwind.ms >= CONNECT_SERVERS.unwindMs) this.unwind = null;
    }
    if (!this.grabbed) {
      if (pressed && (nearA || nearB)) {
        this.grabbed = true;
        this.from = nearA ? 'a' : 'b';
        this.unwind = null;
      }
      return;
    }
    const nearTarget = this.from === 'a' ? nearB : nearA;
    // E away from the target server drops the cable; it winds back to where it came from.
    if (pressed && !nearTarget) return this.drop(playerX, playerY);
    if (held && nearTarget) this.attachMs += deltaMs * speed;
    else this.attachMs = 0;
  }
}
