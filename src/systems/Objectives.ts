import Phaser from 'phaser';
import { ENEMIES } from '../data/balance';
import { CAMERA_POLE, STEAL_SECRETS, CONNECT_SERVERS, ENCRYPTION_KEY, EXTRACTION, HACK, INJECT_WORDS, PASSWORD_ADJECTIVES, PASSWORD_NOUNS, type ObjectiveDef } from '../data/objectives';
import { CableServers } from '../entities/CableServers';
import { CameraPole } from '../entities/CameraPole';
import { Dossier } from '../entities/Dossier';
import type { Enemy } from '../entities/Enemy';
import { ExtractionPoint } from '../entities/ExtractionPoint';
import { HackServer } from '../entities/HackServer';
import type { Player } from '../entities/Player';
import { CameraHack, pickPolePositions } from './CameraHack';
import type { City, Point } from './City';
import { Connect } from './Connect';
import { Hack, INTERACT_KEY, promptWords, type KeyResult } from './Hack';
import type { Actor, TypedInput } from './PlayerInput';
import type { TouchInteract } from '../ui/TouchInteract';
import { emitFx, type ObjectivesNet } from '../net/protocol';

/** The prompt that takes input right now, as the touch prompt panel needs it (GAME_DESIGN section 8b). */
export interface TouchPrompt {
  /** Changes when a new prompt comes up, so the panel knows to rebuild. */
  id: unknown;
  /** Keypad for digits (PIN, IP), word tiles for the rest. */
  input: 'keypad' | 'words';
  title: string;
  text: string;
  typed: number;
  /** For word tiles: the correct words in order, and the list the decoys are drawn from. */
  words: string[];
  pool: readonly string[];
}

const PASSWORD_POOL = [...PASSWORD_ADJECTIVES, ...PASSWORD_NOUNS];

export interface ObjectiveEntry {
  def: ObjectiveDef;
  /** Hack state; only for 'hackServer' objectives. */
  hack: Hack | null;
  server: HackServer | null;
  /** The player who answers the current prompt (hack servers and nothing else): see Objectives. */
  typist: Player | null;
  /** Only for 'encryptionKey' objectives, until picked up. */
  dossier: Dossier | null;
  /** The Goon guarding the dossier. Hunts the player for good once the dossier is taken. */
  goon: Enemy | null;
  /** Only for 'connectServers' objectives: the state and the look of the two servers and the cable. */
  connect: Connect | null;
  cable: CableServers | null;
  /** The player carrying the cable, while it is carried. */
  carrier: Player | null;
  /** Only for 'stealSecrets' objectives: the outposts (kept after they die, to count them) and their drone timers. */
  outposts: Outpost[] | null;
  /** Only for 'destroyFactories' objectives: how many factories have gone down so far. */
  factoriesDown: number;
  /** Co-op guest: parts destroyed and total, as the host counts them (the guest has no outposts of its own). */
  netCount?: { down: number; total: number } | null;
  done: boolean;
}

interface Outpost {
  enemy: Enemy;
  /** ms until this outpost may spawn its next drone. */
  spawnTimerMs: number;
}

interface Pole {
  pole: CameraPole;
  hack: CameraHack;
  /** The player who types the PIN and the command, while one is up. */
  typist: Player | null;
}

/** Spawns an enemy of the given type (the scene owns the enemy pool). `hp` overrides the type's hp. */
export type EnemySpawner = (x: number, y: number, type: string, hp?: number) => Enemy | null;

const dist = (a: Point, b: Point) => Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);

/**
 * Runs the objectives of a run. All of them are in the world from the start and can be done in any order.
 * Each player engages the closest server in range of them (it progresses and takes their input).
 * Objective types: "hack server", "encryption key" (a Goon guards a dossier you walk onto)
 * and "connect servers" (carry a cable from one server to another, hold E to attach).
 *
 * Co-op (GAME_DESIGN section 9b): input comes in as each player's commands (`Actor`), not from the keyboard.
 * - Hack server: progress fills while either player is in range. Each prompt goes to whoever is closest when it pops
 *   up (the typist); only they answer it. If the typist leaves range it passes to a teammate in range.
 * - Connect servers: whoever grabs the cable carries it, and only they can attach or drop it.
 * - Camera pole: any player in range can do any step; typed steps go to a typist like a server's prompts.
 * - Dossier and secrets: whoever walks onto them. Extraction: every living player in the ring.
 * The screen's own player (`viewer`) decides what the HUD shows: the compass, the active objective, the touch prompt.
 */
export class Objectives {
  readonly entries: ObjectiveEntry[];
  /** Each player's engaged server (the closest hack server in range of them). */
  private engaged = new Map<Player, ObjectiveEntry>();
  private scene: Phaser.Scene;
  /** Revealed after the last objective is done; null before that. */
  private extraction: ExtractionPoint | null = null;
  /** ms left on the extraction countdown while everyone stands in the ring. */
  private countdownMs = 0;
  private counting = false;
  /** The optional camera poles: not objectives, but they share the keys and the hack rules. Each has its own hack, and either one reveals the map. */
  readonly poles: Pole[];
  private mapRevealed = false;
  /** Where the extraction point opens: the subway station on the exit plaza. */
  private exit: Point;
  /** The doors of the factories still standing; set by the scene once the factories exist. For the compass. */
  private standingFactories: () => Point[] = () => [];
  /** Players who held interact on the last update (a level-up waits for that to end). */
  private heldLast = new Set<Player>();
  /** The players still standing as of the last update. */
  private actors: Actor[] = [];
  /** Co-op guest: the objectives only show what the host reports (applyNet), they never run. */
  private remote = false;

  constructor(
    scene: Phaser.Scene,
    /** The screen's own player. */
    private viewer: Player,
    /** Keys are ignored while this returns false (paused, level-up picker, game over). */
    private acceptingInput: () => boolean,
    private onExtracted: () => void,
    private onMapRevealed: () => void,
    city: City,
    defs: ObjectiveDef[],
    /** Spots the camera pole keeps clear of, besides the objectives. */
    caches: Point[],
    private spawnEnemy: EnemySpawner,
    touch: TouchInteract,
    /** A tap on an object (touch) means interact for the screen's own player. */
    private touchInteract: () => void,
  ) {
    this.scene = scene;
    this.exit = city.exit;
    this.entries = defs.map((def) => ({
      def,
      hack: def.type === 'hackServer' ? new Hack() : null,
      server: null,
      typist: null,
      dossier: null,
      goon: null,
      connect: def.type === 'connectServers' ? new Connect() : null,
      cable: null,
      carrier: null,
      outposts: null,
      factoriesDown: 0,
      done: false,
    }));
    for (const e of this.entries) {
      const { x, y } = e.def;
      if (e.def.type === 'hackServer') {
        e.server = new HackServer(scene, x, y);
      } else if (e.def.type === 'connectServers') {
        e.cable = new CableServers(scene, { x, y }, e.def.partner!);
      } else if (e.def.type === 'stealSecrets') {
        e.outposts = this.spawnOutposts(x, y);
      } else if (e.def.type === 'destroyFactories') {
        // Nothing stands on the map for this one: the factories are already there.
      } else {
        e.dossier = new Dossier(scene, x, y);
        e.goon = spawnEnemy(x + ENCRYPTION_KEY.goonOffset.x, y + ENCRYPTION_KEY.goonOffset.y, 'goon');
        e.goon?.setGuard();
      }
    }
    this.poles = pickPolePositions(city, [...this.mapPoints, ...caches]).map((p) => ({ pole: new CameraPole(scene, p.x, p.y), hack: new CameraHack(), typist: null }));
    this.addTouchTargets(touch);
  }

  /**
   * Touch, for the screen's own player: tap the server to smack it, tap a cable server to grab, hold the other to attach,
   * hold a pole to insert the worm. A tap counts as pressing interact, a hold as holding it (see LocalControls).
   */
  private addTouchTargets(touch: TouchInteract) {
    const me = this.viewer;
    const ok = () => this.acceptingInput() && !this.typingFor(me);
    for (const e of this.entries) {
      if (e.server) {
        touch.tap(e.server.x, e.server.y, () => ok() && this.engaged.get(me) === e && e.typist === me && e.hack?.prompt?.kind === 'smack', this.touchInteract);
      }
      if (e.cable && e.connect) {
        const c = e.connect;
        const near = (side: 'a' | 'b') => dist(me, e.cable![side]) <= (side === 'a' ? CONNECT_SERVERS.grabRadius : CONNECT_SERVERS.attachRadius);
        for (const side of ['a', 'b'] as const) {
          const at = e.cable[side];
          touch.tap(at.x, at.y, () => ok() && !e.done && !c.grabbed && near(side), this.touchInteract);
          touch.hold(at.x, at.y, () => ok() && !e.done && c.grabbed && e.carrier === me && c.from !== side && near(side));
        }
      }
    }
    for (const p of this.poles) {
      touch.hold(p.pole.x, p.pole.y, () => ok() && !this.mapRevealed && p.hack.step === 'worm' && dist(me, p.pole) <= CAMERA_POLE.range);
    }
  }

  /** True while `player` carries a cable (a touch double tap on open ground drops it). */
  carrying(player: Player) {
    return this.entries.some((e) => !e.done && e.carrier === player);
  }

  /** One smack on the server (E, or a tap on the server). */
  private smack(e: ObjectiveEntry) {
    if (!e.server || !e.hack) return;
    if (e.hack.onKey(INTERACT_KEY) !== 'ok') return;
    e.server.wriggle();
    emitFx(this.scene, ['wriggle', this.entries.indexOf(e)]);
  }

  /** A random number of outposts on a ring around the centre; more outposts means a bit less hp each. */
  private spawnOutposts(cx: number, cy: number): Outpost[] {
    const count = Phaser.Math.Between(STEAL_SECRETS.outposts.min, STEAL_SECRETS.outposts.max);
    const hp = ENEMIES.outpost.hp - STEAL_SECRETS.hpLossPerExtra * (count - STEAL_SECRETS.outposts.min);
    const start = Math.random() * Math.PI * 2;
    const outposts: Outpost[] = [];
    for (let i = 0; i < count; i++) {
      const a = start + (i / count) * Math.PI * 2;
      const enemy = this.spawnEnemy(cx + Math.cos(a) * STEAL_SECRETS.ringRadius, cy + Math.sin(a) * STEAL_SECRETS.ringRadius, 'outpost', hp);
      if (enemy) outposts.push({ enemy, spawnTimerMs: 0 });
    }
    return outposts;
  }

  /** Outposts still standing. A dead one's pooled enemy may be reused as a drone, so check the type too. */
  private static standing(o: Outpost) {
    return o.enemy.active && !!o.enemy.stats.stationary;
  }

  /** Parts destroyed and total (outposts, or factories), for the objective panel; null for other objective types. */
  progressCount(e: ObjectiveEntry) {
    if (this.remote) return e.netCount ?? null;
    if (e.def.type === 'destroyFactories') return { down: Math.min(e.factoriesDown, e.def.total ?? 0), total: e.def.total ?? 0 };
    if (!e.outposts) return null;
    return { down: e.outposts.filter((o) => !Objectives.standing(o)).length, total: e.outposts.length };
  }

  /** The scene tells the objectives where the standing factories are (the compass points at the closest). */
  setFactorySource(standing: () => Point[]) {
    this.standingFactories = standing;
  }

  /** A factory went down: it counts for every Destroy factories objective, whichever factory it was. */
  onFactoryDestroyed() {
    for (const e of this.entries) {
      if (e.def.type !== 'destroyFactories' || e.done) continue;
      e.factoriesDown++;
      if (e.factoriesDown >= (e.def.total ?? 0)) this.finish(e);
    }
  }

  /** True if any player still standing is within `radius` of `p`. */
  private anyWithin(p: Point, radius: number) {
    return this.actors.some((a) => dist(a.player, p) <= radius);
  }

  /** Steal secrets: outposts spawn drones while a player is near; once all are down the secrets appear. */
  private updateStealSecrets(e: ObjectiveEntry, deltaMs: number) {
    const outposts = e.outposts!;
    if (e.dossier) {
      if (this.anyWithin(e.dossier, STEAL_SECRETS.pickupRadius)) this.finish(e);
      return;
    }
    let alive = 0;
    for (const o of outposts) {
      if (!Objectives.standing(o)) continue;
      alive++;
      if (!this.anyWithin(o.enemy, STEAL_SECRETS.spawnTriggerRadius)) continue;
      o.spawnTimerMs -= deltaMs;
      if (o.spawnTimerMs > 0) continue;
      o.spawnTimerMs = STEAL_SECRETS.spawnIntervalMs;
      const a = Math.random() * Math.PI * 2;
      const r = o.enemy.stats.radius + ENEMIES.drone.radius + 6;
      this.spawnEnemy(o.enemy.x + Math.cos(a) * r, o.enemy.y + Math.sin(a) * r, 'drone');
    }
    if (alive === 0) e.dossier = new Dossier(this.scene, e.def.x, e.def.y, 'secrets', 'SECRETS STOLEN', STEAL_SECRETS.pickupRadius);
  }

  get isComplete() {
    return this.entries.every((e) => e.done);
  }

  /** World position the screen's compass points at: the closest unfinished objective, or the extraction point once all are done. */
  get target() {
    if (this.isComplete) return this.exit;
    const from = this.viewer;
    let best: ObjectiveEntry | null = null;
    let bestDist = Infinity;
    let spot: Point | null = null;
    for (const e of this.entries) {
      if (e.done) continue;
      // The factory objective has no spot of its own: it points at the closest factory still standing.
      const at = e.def.type === 'destroyFactories' ? this.closestFactory(from) : { x: e.def.x, y: e.def.y };
      if (!at) continue;
      const d = dist(from, at);
      if (d < bestDist) {
        best = e;
        bestDist = d;
        spot = at;
      }
    }
    if (!best) return null;
    // With the cable in hand the way leads to the second server.
    if (best.connect?.grabbed && best.carrier === from && best.cable) return best.connect.from === 'a' ? { x: best.cable.b.x, y: best.cable.b.y } : { x: best.cable.a.x, y: best.cable.a.y };
    return spot;
  }

  private closestFactory(from: Point): Point | null {
    let best: Point | null = null;
    let bestDist = Infinity;
    for (const f of this.standingFactories()) {
      const d = dist(from, f);
      if (d < bestDist) {
        best = f;
        bestDist = d;
      }
    }
    return best;
  }

  /** Where the unfinished objectives are, for the minimap. Connect servers counts as both of its servers. */
  get mapPoints() {
    const points: { x: number; y: number }[] = [];
    for (const e of this.entries) {
      if (e.done || e.def.type === 'destroyFactories') continue;
      if (e.cable) points.push(e.cable.a, e.cable.b);
      else points.push({ x: e.def.x, y: e.def.y });
    }
    return points;
  }

  /** The objective the screen's own player is hacking right now, or null. */
  get current() {
    return this.engaged.get(this.viewer) ?? null;
  }

  /** True while `player` is hacking: in range of a server, or at a camera pole whose hack has begun. Draws enemies in faster. */
  isHacking(player: Player) {
    return this.engaged.has(player) || this.polesInRange(player).some((p) => p.hack.started);
  }

  /** Camera poles that can still be hacked: all of them until one reveals the map, then none. */
  get usablePoles(): { x: number; y: number }[] {
    return this.mapRevealed ? [] : this.poles.map((p) => p.pole);
  }

  /** The camera poles within range of a player (the map is only revealed once, so none after that). */
  private polesInRange(player: Point) {
    return this.mapRevealed ? [] : this.poles.filter((p) => dist(player, p.pole) <= CAMERA_POLE.range);
  }

  /** The pole whose typed step `player` answers right now, if any. */
  private typingPoleOf(player: Player) {
    return this.mapRevealed ? null : (this.poles.find((p) => p.typist === player && p.hack.typing) ?? null);
  }

  /** The server whose prompt `player` answers right now, if any. */
  private promptServerOf(player: Player) {
    const e = this.engaged.get(player);
    return e && e.typist === player && e.hack?.prompt ? e : null;
  }

  /** True while a prompt takes `player`'s typed letters (so WASD doesn't move them, E is a letter and P doesn't pause). */
  typingFor(player: Player) {
    return !!this.promptServerOf(player)?.hack?.typing || this.typingPoleOf(player) !== null;
  }

  /** True while `player` is in the middle of an input: a hack prompt, a camera pole step, or holding E. A level-up waits for this to end. */
  busyFor(player: Player) {
    const prompt = this.engaged.get(player)?.hack?.prompt != null;
    const pole = this.polesInRange(player).some((p) => p.hack.started && !p.hack.done);
    return this.typingFor(player) || prompt || pole || this.heldLast.has(player);
  }

  /** `player` took damage: it halts the server they're at, restarts a pole hold near them and the attach of a cable they carry. */
  onPlayerHit(player: Player) {
    this.engaged.get(player)?.hack?.halt(HACK.damageHaltMs);
    for (const p of this.polesInRange(player)) p.hack.resetHold();
    for (const e of this.entries) if (!e.done && e.carrier === player) e.connect?.reset();
  }

  /** `actors`: the players still standing, with this frame's commands. */
  update(deltaMs: number, actors: Actor[]) {
    this.actors = actors;
    const players = actors.map((a) => a.player);
    // Keep each player's current server while they stay in range (so two overlapping rings don't flip-flop);
    // otherwise engage the closest one in range.
    for (const p of [...this.engaged.keys()]) if (!players.includes(p)) this.engaged.delete(p);
    for (const p of players) {
      const e = this.engaged.get(p);
      const keep = e && !e.done && this.inRange(p, e) ? e : this.closestInRange(p);
      if (keep) this.engaged.set(p, keep);
      else this.engaged.delete(p);
    }

    // Commands only count while the game takes input.
    const accepting = this.acceptingInput();
    this.heldLast = new Set(accepting ? actors.filter((a) => a.cmd.interactHeld).map((a) => a.player) : []);
    if (accepting) {
      for (const a of actors) {
        // Smack: interact on the server whose smack prompt this player has.
        const e = this.promptServerOf(a.player);
        if (a.cmd.interact && e?.hack?.prompt?.kind === 'smack') this.smack(e);
        for (const t of a.cmd.typed) this.applyTyped(a.player, t);
      }
    }
    const pressed = (a: Actor) => accepting && a.cmd.interact;
    const held = (a: Actor) => accepting && a.cmd.interactHeld;

    for (const e of this.entries) {
      if (e.done) continue;
      if (e.connect && e.cable) {
        this.updateConnect(e, e.connect, e.cable, deltaMs, pressed, held);
        continue;
      }
      if (e.outposts) {
        this.updateStealSecrets(e, deltaMs);
        continue;
      }
      if (e.def.type === 'destroyFactories') continue; // finished by onFactoryDestroyed
      if (e.dossier) {
        if (this.anyWithin(e.def, ENCRYPTION_KEY.pickupRadius)) this.finish(e);
        continue;
      }
      if (!e.server || !e.hack) continue;
      const at = players.filter((p) => this.engaged.get(p) === e);
      const inRange = at.length > 0;
      e.hack.update(deltaMs, inRange, Math.max(1, ...at.map((p) => p.stats.hackSpeedMult)));
      e.typist = e.hack.prompt ? this.pickTypist(e.typist, at, e.def) : null;
      e.server.render(e.hack, inRange);
      if (e.hack.complete) this.finish(e);
    }
    this.updateCameraPoles(deltaMs, held);
    for (const p of players) p.typingLock = this.typingFor(p);

    if (this.extraction) {
      // Everyone still standing has to be in the ring. Leaving it cancels the countdown: it starts over on the way back in.
      const allIn = players.length > 0 && players.every((p) => dist(p, this.exit) <= EXTRACTION.radius);
      if (!allIn) {
        this.counting = false;
        this.countdownMs = 0;
      } else {
        if (!this.counting) {
          this.counting = true;
          this.countdownMs = EXTRACTION.countdownSeconds * 1000;
        }
        this.countdownMs -= deltaMs;
        if (this.countdownMs <= 0) this.onExtracted();
      }
      this.extraction.render(this.counting ? Math.max(1, Math.ceil(this.countdownMs / 1000)) : 0);
    }
  }

  /** Keeps the current typist while they are still at the spot; otherwise the closest player there, or nobody. */
  private pickTypist(current: Player | null, at: Player[], spot: Point): Player | null {
    if (current && at.includes(current)) return current;
    let best: Player | null = null;
    for (const p of at) if (!best || dist(p, spot) < dist(best, spot)) best = p;
    return best;
  }

  /** Connect servers: anyone can grab the cable; from then on only the carrier's commands move it on. */
  private updateConnect(e: ObjectiveEntry, c: Connect, cable: CableServers, deltaMs: number, pressed: (a: Actor) => boolean, held: (a: Actor) => boolean) {
    const nearA = (p: Point) => dist(p, cable.a) <= CONNECT_SERVERS.grabRadius;
    const nearB = (p: Point) => dist(p, cable.b) <= CONNECT_SERVERS.attachRadius;
    if (c.grabbed && e.carrier) {
      const carrier = this.actors.find((a) => a.player === e.carrier);
      if (!carrier) {
        // The carrier went down: the cable falls where they stood.
        c.drop(e.carrier.x, e.carrier.y);
      } else {
        const p = carrier.player;
        this.tether(p, c.from === 'a' ? cable.a : cable.b);
        c.update(deltaMs, pressed(carrier), held(carrier), nearA(p), nearB(p), p.x, p.y, p.stats.hackSpeedMult);
      }
    } else {
      const grabber = this.actors.find((a) => pressed(a) && (nearA(a.player) || nearB(a.player)));
      if (grabber) {
        const p = grabber.player;
        c.update(deltaMs, true, held(grabber), nearA(p), nearB(p), p.x, p.y, p.stats.hackSpeedMult);
        e.carrier = p;
      } else {
        c.update(deltaMs, false, false, false, false, 0, 0); // runs the unwind of a dropped cable
      }
    }
    if (!c.grabbed) e.carrier = null;
    // Drawn from the carrier's end; before anyone has it, the grab hint shows while any player is near a server.
    const end = e.carrier ?? this.viewer;
    const shown = e.carrier ? [e.carrier] : this.actors.map((a) => a.player);
    cable.render(c, end.x, end.y, shown.some(nearA), shown.some(nearB));
    if (c.complete) this.finish(e);
  }

  /** Camera poles: any player in range can hold for the worm; the PIN and the command go to a typist, like a server's prompts. */
  private updateCameraPoles(deltaMs: number, held: (a: Actor) => boolean) {
    if (this.mapRevealed) return;
    const done = this.poles.find((p) => p.hack.done);
    if (done) {
      // One pole is enough: the other one switches off too.
      this.mapRevealed = true;
      for (const p of this.poles) p.pole.playRevealed(p === done);
      this.onMapRevealed();
      return;
    }
    for (const p of this.poles) {
      const there = this.actors.filter((a) => dist(a.player, p.pole) <= CAMERA_POLE.range);
      const holders = there.filter(held);
      const speed = Math.max(1, ...(holders.length ? holders : there).map((a) => a.player.stats.hackSpeedMult));
      p.hack.update(deltaMs, holders.length > 0, there.length > 0, speed);
      p.typist = p.hack.typing ? this.pickTypist(p.typist, there.map((a) => a.player), p.pole) : null;
      p.pole.render(p.hack, there.length > 0);
    }
  }

  /** Holds a player inside the cable's reach: pulled back onto the circle, outward movement cancelled so they slide along it. */
  private tether(player: Player, anchor: { x: number; y: number }) {
    const max = CONNECT_SERVERS.maxCableLength;
    const dx = player.x - anchor.x;
    const dy = player.y - anchor.y;
    const d = Math.hypot(dx, dy);
    if (d < max) return;
    const nx = dx / d;
    const ny = dy / d;
    player.setPosition(anchor.x + nx * max, anchor.y + ny * max);
    const body = player.body as Phaser.Physics.Arcade.Body;
    const outward = body.velocity.x * nx + body.velocity.y * ny;
    if (outward > 0) body.setVelocity(body.velocity.x - outward * nx, body.velocity.y - outward * ny);
  }

  private inRange(player: Point, e: ObjectiveEntry) {
    return dist(player, e.def) <= HACK.range;
  }

  private closestInRange(player: Point) {
    let best: ObjectiveEntry | null = null;
    let bestDist = Infinity;
    for (const e of this.entries) {
      if (e.done || !e.hack || !this.inRange(player, e)) continue;
      const d = dist(player, e.def);
      if (d < bestDist) {
        best = e;
        bestDist = d;
      }
    }
    return best;
  }

  private finish(e: ObjectiveEntry) {
    e.done = true;
    e.server?.playHacked();
    e.server = null;
    e.typist = null;
    e.dossier?.playCollected();
    e.dossier = null;
    e.cable?.playConnected();
    e.carrier = null;
    // Taking the dossier from under his nose: if he's still alive he never gives up.
    if (e.goon?.active) e.goon.provoke();
    e.goon = null;
    for (const [p, engaged] of this.engaged) if (engaged === e) this.engaged.delete(p);
    if (this.isComplete) this.extraction = new ExtractionPoint(this.scene, this.exit.x, this.exit.y);
  }

  private applyTyped(player: Player, t: TypedInput) {
    if (t.kind === 'key') this.typeKey(t.value, player);
    else if (t.kind === 'keypad') this.typeKeypad(t.value, player);
    else this.typeWord(t.value, player);
  }

  /** A key for whichever prompt `player` answers: a camera pole being typed at, or their server's prompt. Smack goes by interact. */
  typeKey(key: string, player: Player = this.viewer): KeyResult {
    if (!this.acceptingInput()) return 'ignored';
    const pole = this.typingPoleOf(player);
    if (pole) {
      const result = pole.hack.onKey(key);
      if (result === 'wrong') {
        pole.pole.flashError();
        emitFx(this.scene, ['poleErr', this.poles.indexOf(pole)]);
      }
      return result;
    }
    const e = this.promptServerOf(player);
    if (!e?.server || !e.hack || e.hack.prompt?.kind === 'smack') return 'ignored';
    const result = e.hack.onKey(key);
    if (result === 'wrong') {
      e.server.flashError();
      emitFx(this.scene, ['srvErr', this.entries.indexOf(e)]);
    }
    return result;
  }

  /** Touch keypad: like typeKey, but the dots of an IP address fill in by themselves. */
  typeKeypad(key: string, player: Player = this.viewer): KeyResult {
    const result = this.typeKey(key, player);
    const p = this.promptServerOf(player)?.hack?.prompt;
    if (result === 'ok' && p?.kind === 'ip') while (p.text[p.typed] === '.') this.typeKey('.', player);
    return result;
  }

  /** A word tile tapped: added if it's the next word, otherwise nothing happens. */
  typeWord(word: string, player: Player = this.viewer): KeyResult {
    if (!this.acceptingInput()) return 'ignored';
    const pole = this.typingPoleOf(player);
    if (pole) return pole.hack.onWord(word);
    return this.promptServerOf(player)?.hack?.onWord(word) ?? 'ignored';
  }

  /** Co-op: everything the guest needs to show the objectives. `players` in index order. */
  netState(players: Player[]): ObjectivesNet {
    const idx = (p: Player | null) => (p ? players.indexOf(p) : -1);
    return {
      entries: this.entries.map((e) => ({
        done: e.done,
        hack: e.hack?.toNet() ?? null,
        connect: e.connect?.toNet() ?? null,
        typist: idx(e.typist),
        carrier: idx(e.carrier),
        count: this.progressCount(e),
        secrets: !!e.outposts && !!e.dossier,
      })),
      poles: this.poles.map((p) => ({ hack: p.hack.toNet(), typist: idx(p.typist) })),
      engaged: players.map((p) => {
        const e = this.engaged.get(p);
        return e ? this.entries.indexOf(e) : -1;
      }),
      revealed: this.mapRevealed ? Math.max(0, this.poles.findIndex((p) => p.hack.done)) : -1,
      counting: this.counting,
      countdownMs: this.countdownMs,
    };
  }

  /** Co-op guest: takes over the host's state, and plays what changed (a finished objective, the map revealed). */
  applyNet(n: ObjectivesNet, players: Player[]) {
    this.remote = true;
    const who = (i: number) => (i >= 0 ? (players[i] ?? null) : null);
    n.entries.forEach((ne, i) => {
      const e = this.entries[i];
      if (!e || e.done) return;
      if (ne.hack) e.hack?.fromNet(ne.hack);
      if (ne.connect) e.connect?.fromNet(ne.connect);
      e.typist = who(ne.typist);
      e.carrier = who(ne.carrier);
      e.netCount = ne.count;
      if (ne.secrets && !e.dossier) e.dossier = new Dossier(this.scene, e.def.x, e.def.y, 'secrets', 'SECRETS STOLEN', STEAL_SECRETS.pickupRadius);
      if (ne.done) this.finish(e);
    });
    this.engaged.clear();
    n.engaged.forEach((ei, pi) => {
      const p = players[pi];
      const e = ei >= 0 ? this.entries[ei] : undefined;
      if (p && e && !e.done) this.engaged.set(p, e);
    });
    n.poles.forEach((np, i) => {
      const p = this.poles[i];
      if (!p) return;
      p.hack.fromNet(np.hack);
      p.typist = who(np.typist);
    });
    if (n.revealed >= 0 && !this.mapRevealed) {
      this.mapRevealed = true;
      this.poles.forEach((p, i) => p.pole.playRevealed(i === n.revealed));
      this.onMapRevealed();
    }
    this.counting = n.counting;
    this.countdownMs = n.countdownMs;
    for (const p of players) p.typingLock = this.typingFor(p);
  }

  /** Co-op guest: draws the servers, cables, poles and the exit ring from the state applyNet took over. Every frame. */
  renderRemote(players: Player[]) {
    const standing = players.filter((p) => !p.isDead);
    const engaged = new Set(this.engaged.values());
    for (const e of this.entries) {
      if (e.done) continue;
      if (e.server && e.hack) e.server.render(e.hack, engaged.has(e));
      if (e.connect && e.cable) {
        const cable = e.cable;
        const end = e.carrier ?? this.viewer;
        const shown = e.carrier ? [e.carrier] : standing;
        const nearA = shown.some((p) => dist(p, cable.a) <= CONNECT_SERVERS.grabRadius);
        const nearB = shown.some((p) => dist(p, cable.b) <= CONNECT_SERVERS.attachRadius);
        cable.render(e.connect, end.x, end.y, nearA, nearB);
      }
    }
    if (!this.mapRevealed) for (const p of this.poles) p.pole.render(p.hack, standing.some((q) => dist(q, p.pole) <= CAMERA_POLE.range));
    this.extraction?.render(this.counting ? Math.max(1, Math.ceil(this.countdownMs / 1000)) : 0);
  }

  /** Co-op guest: the guest moves their own character, so they keep themselves within the cable's reach. */
  tetherViewer() {
    for (const e of this.entries) {
      if (e.done || e.carrier !== this.viewer || !e.connect?.grabbed || !e.cable) continue;
      this.tether(this.viewer, e.connect.from === 'a' ? e.cable.a : e.cable.b);
    }
  }

  /** Co-op guest: a server wriggling from a smack, or a server or pole flashing a wrong key. */
  playFx(kind: 'wriggle' | 'srvErr' | 'poleErr', index: number) {
    if (kind === 'poleErr') return this.poles[index]?.pole.flashError();
    const server = this.entries[index]?.server;
    if (kind === 'wriggle') server?.wriggle();
    else server?.flashError();
  }

  /** The prompt the screen's own player answers right now, for the touch panel. Null when they have nothing to type. */
  get touchPrompt(): TouchPrompt | null {
    if (!this.acceptingInput()) return null;
    const pole = this.typingPoleOf(this.viewer);
    if (pole) {
      const h = pole.hack;
      const pin = h.step === 'pin';
      return {
        id: `${this.poles.indexOf(pole)}:${h.step}`,
        input: pin ? 'keypad' : 'words',
        title: pin ? '2/3 ENTER THE PIN CODE' : '3/3 TAP THE COMMAND',
        text: h.text,
        typed: h.typed,
        words: pin ? [] : promptWords(h.text),
        pool: INJECT_WORDS,
      };
    }
    const p = this.promptServerOf(this.viewer)?.hack?.prompt;
    if (!p || p.kind === 'smack') return null;
    const keypad = p.kind === 'ip' || p.kind === 'pin';
    return {
      id: p,
      input: keypad ? 'keypad' : 'words',
      title: { ip: 'ENTER THE IP ADDRESS', pin: 'ENTER THE PIN CODE', password: 'TAP THE PASSWORD', inject: 'TAP THE CODE IN ORDER' }[p.kind],
      text: p.text,
      typed: p.typed,
      words: keypad ? [] : promptWords(p.text),
      pool: p.kind === 'password' ? PASSWORD_POOL : INJECT_WORDS,
    };
  }
}
