import Phaser from 'phaser';
import { ATMS } from '../data/balance';
import { Atm, type AtmPhase } from '../entities/Atm';
import { hint } from '../ui/touchMode';
import type { TouchInteract, TouchTarget } from '../ui/TouchInteract';
import { type City, type Point } from './City';
import { distance, pickApart, serverSpots } from './CitySpots';
import type { Actor } from './PlayerInput';
import type { Player } from '../entities/Player';
import { emitFx } from '../net/protocol';

/** Phases by number, for the network. */
const PHASES: AtmPhase[] = ['idle', 'decrypting', 'channeling', 'offline'];

/**
 * Picks the ATM positions of one run: on the sidewalk against a building's south wall (the same spots servers use),
 * clear of everything in `avoid` (objectives, caches, poles, start and exit), of the spawn `doors` and of each other.
 */
export function pickAtmPositions(city: City, avoid: Point[], doors: Point[]): Point[] {
  const count = city.between(ATMS.count.min, ATMS.count.max);
  const spots = serverSpots(city).filter((s) => distance(s, city.start) >= ATMS.minDistFromStart && avoid.every((p) => distance(s, p) >= ATMS.clearance) && doors.every((p) => distance(s, p) >= ATMS.doorClearance));
  const placed: Point[] = [];
  for (let i = 0; i < count && spots.length > 0; i++) placed.push(pickApart(spots, placed, ATMS.minSpacing, city));
  return placed;
}

interface AtmState {
  atm: Atm;
  /** Touch: holding the ATM itself counts as holding E. */
  touch: TouchTarget;
  phase: AtmPhase;
  /** Decryption: how long E has been held (ms), and by whom (the first player holding it). */
  holdMs: number;
  holder: Player | null;
  /** The player who finished the decryption: only they have to stay in the ring while it channels. */
  channeler: Player | null;
  /** Channeling: time spent so far and time since the last credit (ms), and how many waves have been sent. */
  channelMs: number;
  creditMs: number;
  wavesSent: number;
}

/**
 * The ATMs: hold E (or the ATM itself, on touch) in the ring to decrypt, then stay in the ring to channel credits while goons come.
 * Leaving the ring while channeling, or running the clock out, switches that ATM off for good.
 * Co-op (GAME_DESIGN section 9b): any player can decrypt; whoever finishes it is the channeler, and only they must stay in the
 * ring (the teammate is free to fight around it). Credits go to the team.
 * Time is fed in by the caller (game time, so it slows with the rest of the world while a hack prompt is typed).
 */
export class Atms {
  private states: AtmState[];

  constructor(
    private scene: Phaser.Scene,
    /** The screen's own player: the touch targets and the hints are theirs. */
    private viewer: Player,
    positions: Point[],
    /** Asked each frame: false while the game is paused, the screen's player is typing a prompt, and so on. Touch only. */
    private canInteract: () => boolean,
    private addCredits: (amount: number) => void,
    /** Sends a wave of hunters out of the spawn point closest to the ATM. */
    private summonWave: (x: number, y: number, enemies: string[]) => void,
    touch: TouchInteract,
  ) {
    this.states = positions.map((p) => {
      const s: AtmState = { atm: new Atm(scene, p.x, p.y), touch: null!, phase: 'idle', holdMs: 0, holder: null, channeler: null, channelMs: 0, creditMs: 0, wavesSent: 0 };
      // Holding the ATM counts as holding E (see LocalControls).
      s.touch = touch.hold(s.atm.x, s.atm.y, () => s.phase === 'idle' && this.canInteract() && distance(this.viewer, s.atm) <= ATMS.radius);
      return s;
    });
  }

  /** ATMs not yet used up (idle or channeling), for the Optic Nerve HUD. */
  get usable(): { x: number; y: number }[] {
    return this.states.filter((s) => s.phase !== 'offline').map((s) => s.atm);
  }

  /** True while `player` is decrypting an ATM (holding E on it). A level-up waits for that. */
  decryptingBy(player: Player) {
    return this.states.some((s) => s.phase === 'idle' && s.holdMs > 0 && s.holder === player);
  }

  /** Where the ATMs are (for keeping other things clear of them). */
  get positions(): Point[] {
    return this.states.map((s) => s.atm);
  }

  /** Taking damage restarts the decryption that player is holding. A channel in progress is not affected. */
  onPlayerHit(player: Player) {
    for (const s of this.states) {
      if (s.phase !== 'idle' || s.holder !== player) continue;
      s.holdMs = 0;
      s.holder = null;
    }
  }

  /** Co-op: each ATM's phase, hold, holder, channeler and channel time, for the guest. `players` in index order. */
  netState(players: Player[]): number[][] {
    const idx = (p: Player | null) => (p ? players.indexOf(p) : -1);
    return this.states.map((s) => [PHASES.indexOf(s.phase), Math.round(s.holdMs), idx(s.holder), idx(s.channeler), Math.round(s.channelMs)]);
  }

  /** Co-op guest: takes over the host's state (switching an ATM off when the host did). */
  applyNet(n: number[][], players: Player[]) {
    n.forEach(([phase, holdMs, holder, channeler, channelMs], i) => {
      const s = this.states[i];
      if (!s) return;
      if (PHASES[phase] === 'offline' && s.phase !== 'offline') s.atm.goOffline();
      s.phase = PHASES[phase] ?? s.phase;
      s.holdMs = holdMs;
      s.holder = players[holder] ?? null;
      s.channeler = players[channeler] ?? null;
      s.channelMs = channelMs;
    });
  }

  /** Co-op guest: draws every ATM from the state applyNet took over. Every frame. */
  renderRemote() {
    for (const s of this.states) this.render(s, distance(this.viewer, s.atm) <= ATMS.radius);
  }

  /** Co-op guest: a credit floating up from an ATM, as the host paid it out. */
  floatCredit(index: number) {
    this.states[index]?.atm.floatCredit(1);
  }

  /** `actors`: the players still standing, with this frame's commands. */
  update(deltaMs: number, actors: Actor[]) {
    for (const s of this.states) {
      const inRing = (p: Point) => distance(p, s.atm) <= ATMS.radius;
      switch (s.phase) {
        case 'idle':
          this.decrypt(s, deltaMs, actors.filter((a) => a.cmd.interactHeld && inRing(a.player)).map((a) => a.player));
          break;
        case 'channeling':
          this.channel(s, deltaMs, !!s.channeler && actors.some((a) => a.player === s.channeler) && inRing(s.channeler));
          break;
      }
      this.render(s, inRing(this.viewer));
    }
  }

  /** `holding`: the players holding E in the ring. The first one keeps the hold (and the hit rule); a switch carries on. */
  private decrypt(s: AtmState, deltaMs: number, holding: Player[]) {
    if (!s.holder || !holding.includes(s.holder)) s.holder = holding[0] ?? null;
    if (!s.holder) {
      s.holdMs = 0;
      return;
    }
    s.holdMs += deltaMs * s.holder.stats.hackSpeedMult;
    if (s.holdMs < ATMS.decryptMs) return;
    s.phase = 'channeling';
    s.channeler = s.holder;
    s.holder = null;
    s.holdMs = 0;
  }

  private channel(s: AtmState, deltaMs: number, inRange: boolean) {
    if (!inRange) return this.shutDown(s);
    s.channelMs += deltaMs;
    s.creditMs += deltaMs;
    const every = 1000 / ATMS.creditsPerSecond;
    while (s.creditMs >= every) {
      s.creditMs -= every;
      this.addCredits(1);
      s.atm.floatCredit(1);
      emitFx(this.scene, ['atmCredit', this.states.indexOf(s)]);
    }
    if (s.channelMs >= ATMS.channelMs) return this.shutDown(s);
    while (s.wavesSent < ATMS.waves.length && s.channelMs >= ATMS.waves[s.wavesSent].atMs) {
      this.summonWave(s.atm.x, s.atm.y, ATMS.waves[s.wavesSent].enemies);
      s.wavesSent++;
    }
  }

  private shutDown(s: AtmState) {
    s.phase = 'offline';
    s.atm.goOffline();
  }

  private render(s: AtmState, inRange: boolean) {
    const { phase } = s;
    if (phase === 'offline') return s.atm.render(phase, 0, 'OFFLINE', false);
    if (phase === 'channeling' && s.channeler !== this.viewer) {
      const left = Math.max(0, ATMS.channelMs - s.channelMs);
      return s.atm.render(phase, left / ATMS.channelMs, `TEAMMATE CHANNELING  ${Math.ceil(left / 1000)}s`, true);
    }
    if (phase === 'channeling') {
      const left = Math.max(0, ATMS.channelMs - s.channelMs);
      return s.atm.render(phase, left / ATMS.channelMs, `CHANNELING FUNDS  ${Math.ceil(left / 1000)}s  STAY IN THE RING`, true);
    }
    if (s.holdMs > 0) return s.atm.render('decrypting', s.holdMs / ATMS.decryptMs, hint('DECRYPTING, KEEP HOLDING [E]', 'DECRYPTING, KEEP HOLDING'), true);
    s.atm.render('idle', 0, inRange ? hint('HOLD [E] TO DECRYPT', 'HOLD THE ATM TO DECRYPT') : '', inRange);
  }
}
