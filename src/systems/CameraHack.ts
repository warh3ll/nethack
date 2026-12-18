import { CAMERA_POLE } from '../data/objectives';
import { CELL, type City, type Point } from './City';
import { distance, pickApart, tileSpots } from './CitySpots';
import { makePin, matchWord, type KeyResult } from './Hack';

export type CameraStep = 'worm' | 'pin' | 'reveal' | 'done';

/**
 * Picks the camera poles' spots: on sidewalks, far from the start, clear of everything in `avoid` and at least
 * CAMERA_POLE.minSeparation from each other (if a map has no room for that, the farthest spot there is).
 */
export function pickPolePositions(city: City, avoid: Point[]): Point[] {
  const spots = tileSpots(city, [CELL.sidewalk]).filter((s) => distance(s, city.start) >= CAMERA_POLE.minDistFromStart);
  const poles: Point[] = [];
  for (let i = 0; i < CAMERA_POLE.count; i++) {
    const apart = poles.length === 0 ? spots : spots.filter((s) => poles.every((p) => distance(s, p) >= CAMERA_POLE.minSeparation));
    // No room for the separation: take the spot farthest from the poles already placed.
    const farthest = [...spots].sort((a, b) => Math.min(...poles.map((p) => distance(b, p))) - Math.min(...poles.map((p) => distance(a, p))))[0];
    poles.push(apart.length > 0 ? pickApart(apart, [...avoid, ...poles], CAMERA_POLE.minSpacing, city) : farthest);
  }
  return poles;
}

/**
 * State of the camera pole hack: hold E to insert the worm, wait, enter the PIN, wait, type the reveal word.
 * The waits (CAMERA_POLE.stepDelayMs) run while the player is in range and are sped up by hack-speed cyberware.
 * Pure logic, no Phaser: the caller feeds it time and keys. Finished steps stay finished, so walking
 * away only pauses it. Letting go of E, leaving range or taking damage restarts the hold.
 */
export class CameraHack {
  step: CameraStep = 'worm';
  /** How long E has been held for the worm (ms). */
  holdMs = 0;
  /** Characters of the current text typed so far. */
  typed = 0;
  /** Time left of the pause before the current typed step opens (ms). */
  waitMs = 0;
  private pin = makePin();

  /** Co-op: the state the guest needs to show this pole's hack. */
  toNet(): unknown[] {
    return [this.step, this.holdMs, this.typed, this.waitMs, this.pin];
  }

  /** Co-op guest: takes over the host's state. */
  fromNet(n: unknown[]) {
    [this.step, this.holdMs, this.typed, this.waitMs, this.pin] = n as [CameraStep, number, number, number, string];
  }

  /** What to type at this step. Empty when nothing needs typing. */
  get text() {
    if (this.step === 'pin') return this.pin;
    return this.step === 'reveal' ? CAMERA_POLE.revealText : '';
  }

  /** 0..1, how far the worm hold has come. */
  get holdProgress() {
    return Math.min(1, this.holdMs / CAMERA_POLE.holdMs);
  }

  /** True while the worm is working on the pole, before the next prompt opens. */
  get waiting() {
    return this.waitMs > 0;
  }

  /** 0..1, how far the current wait has come. */
  get waitProgress() {
    return 1 - Math.min(1, this.waitMs / CAMERA_POLE.stepDelayMs);
  }

  get typing() {
    return (this.step === 'pin' || this.step === 'reveal') && !this.waiting;
  }

  /** True once the player has actually begun the hack, rather than just walking past. */
  get started() {
    return this.holdMs > 0 || this.waiting || this.typing;
  }

  get done() {
    return this.step === 'done';
  }

  /** Taking damage restarts the hold. Typed steps are not affected. */
  resetHold() {
    this.holdMs = 0;
  }

  /** `speed`: multiplier on the hold and the waits (hack-speed cyberware of whoever is at the pole). Typing is up to the player. */
  update(deltaMs: number, held: boolean, inRange: boolean, speed = 1) {
    if (this.waiting) {
      if (inRange) this.waitMs = Math.max(0, this.waitMs - deltaMs * speed);
      return;
    }
    if (this.step !== 'worm') return;
    this.holdMs = held && inRange ? this.holdMs + deltaMs * speed : 0;
    if (this.holdMs >= CAMERA_POLE.holdMs) {
      this.holdMs = 0;
      this.step = 'pin';
      this.waitMs = CAMERA_POLE.stepDelayMs;
    }
  }

  /** `key` is KeyboardEvent.key. Case-sensitive; a wrong key is just ignored (and reported). */
  onKey(key: string): KeyResult {
    if (!this.typing || key.length !== 1) return 'ignored';
    if (key !== this.text[this.typed]) return 'wrong';
    this.typed++;
    return this.advance();
  }

  /** A word picked from the touch word tiles (the reveal step). */
  onWord(word: string): KeyResult {
    if (this.step !== 'reveal') return 'ignored';
    const typed = matchWord(this.text, this.typed, word);
    if (typed < 0) return 'wrong';
    this.typed = typed;
    return this.advance();
  }

  private advance(): KeyResult {
    if (this.typed < this.text.length) return 'ok';
    this.typed = 0;
    this.step = this.step === 'pin' ? 'reveal' : 'done';
    if (this.step === 'reveal') this.waitMs = CAMERA_POLE.stepDelayMs;
    return 'done';
  }
}
