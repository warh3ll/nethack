import Phaser from 'phaser';
import { COOP } from '../data/balance';
import { SKILLS } from '../data/skills';
import type { Bullet } from '../entities/Bullet';
import { CombatDrone } from '../entities/CombatDrone';
import type { CreditChip } from '../entities/CreditChip';
import { EmpShock } from '../entities/EmpShock';
import { ENEMY_DAMAGED, type Enemy } from '../entities/Enemy';
import type { EnemyBullet } from '../entities/EnemyBullet';
import { PLAYER_HEALED } from '../entities/Player';
import { Rootkit } from '../entities/Rootkit';
import { SynapticOverload } from '../entities/SynapticOverload';
import { Virus } from '../entities/Virus';
import type { Atms } from '../systems/Atms';
import type { Factories } from '../systems/Factories';
import type { Objectives } from '../systems/Objectives';
import type { PlayerCommands } from '../systems/PlayerInput';
import type { Upgrade } from '../systems/Progression';
import type { RunPlayer, Skill } from '../systems/RunPlayer';
import type { Spawner } from '../systems/Spawner';
import type { SpawnPoint } from '../systems/SpawnPoints';
import { ENEMY_FLAGS, unpackChips, unpackEnemies, type EnemyNet } from './pack';
import type { NetEvent, Snapshot } from './protocol';
import type { Transport } from './Transport';

/** What the guest's scene hands over: the things the host's updates are drawn into, and what to do on events. */
export interface GuestWorld {
  scene: Phaser.Scene;
  /** Every player, in index order (0 is the host). */
  players: RunPlayer[];
  /** The guest's own player. */
  me: RunPlayer;
  enemies: Phaser.Physics.Arcade.Group;
  bullets: Phaser.Physics.Arcade.Group;
  enemyBullets: Phaser.Physics.Arcade.Group;
  chips: Phaser.GameObjects.Group;
  objectives: Objectives;
  atms: Atms;
  factories: Factories;
  spawner: Spawner;
  spawnPoints: SpawnPoint[];
  /** The guest's own clock for effects (ms). */
  now: () => number;
  /** Run clock, credits, blueprints and whether the host's world is stopped. */
  setRunState: (s: Snapshot) => void;
  /** A cache was opened (by either player): it leaves the map, and the guest gets their own roll and choice. */
  cacheOpened: (index: number) => void;
  /** The host's upgrades (the guest's own are applied as they pick them, so the host's echo of those is skipped). */
  applyUpgrade: (u: Upgrade, rp: RunPlayer) => void;
  levelUpFx: (rp: RunPlayer, level: number) => void;
  /** A downed player was raised (the burst; their HP comes with the update). */
  revived: (rp: RunPlayer) => void;
  horde: (wave: number, of: number) => void;
  end: (won: boolean, bonus: number, credits: number) => void;
}

interface Frame {
  snap: Snapshot;
  enemies: Map<number, EnemyNet>;
  chips: Map<number, { x: number; y: number }>;
  applied: boolean;
}

/** Further apart than this (ms) from where it should be, the guest's clock jumps instead of easing back. */
const RESYNC_MS = 500;

const lerp = Phaser.Math.Linear;

/**
 * The guest's side of a co-op run (GAME_DESIGN section 9b). The guest runs no AI, spawning or damage: it draws the
 * host's world COOP.interpolationDelayMs in the past, moving everything smoothly between the two updates around that
 * moment, and plays each update's events (shots, damage numbers, effects) as the update is reached. The guest moves
 * its own character itself and sends its commands and position every frame.
 */
export class GuestSync {
  private frames: Frame[] = [];
  /** Where on the host's clock the guest is showing the world (ms); -1 before the first update. */
  private renderT = -1;
  private latestT = 0;
  private latestAt = 0;
  private enemyById = new Map<number, Enemy>();
  private chipById = new Map<number, CreditChip>();
  private stopListening: () => void;

  constructor(
    private transport: Transport,
    private w: GuestWorld,
  ) {
    this.stopListening = transport.listen((msg) => {
      if (msg.type === 'snap') this.receive(msg);
    });
    w.scene.events.once('shutdown', () => this.stopListening());
  }

  /** This frame's commands and where the guest's character is, for the host. */
  sendInput(cmd: PlayerCommands, x: number, y: number) {
    this.transport.send({ type: 'input', ...cmd, x, y });
  }

  private receive(snap: Snapshot) {
    this.frames.push({ snap, enemies: unpackEnemies(snap.enemies), chips: unpackChips(snap.chips), applied: false });
    this.latestT = snap.t;
    this.latestAt = performance.now();
  }

  /** Every frame: moves the shown moment on, applies the updates it passed and smooths everything in between. */
  update(deltaMs: number) {
    if (this.frames.length === 0) return;
    const target = this.latestT + (performance.now() - this.latestAt) - COOP.interpolationDelayMs;
    if (this.renderT < 0 || Math.abs(target - this.renderT) > RESYNC_MS) this.renderT = target;
    else this.renderT += deltaMs + (target - this.renderT) * 0.1;

    let base = 0;
    while (base + 1 < this.frames.length && this.frames[base + 1].snap.t <= this.renderT) base++;
    for (let i = 0; i <= base; i++) if (!this.frames[i].applied) this.apply(this.frames[i]);
    this.frames.splice(0, base);

    const a = this.frames[0];
    const b = this.frames[1];
    const k = b ? Phaser.Math.Clamp((this.renderT - a.snap.t) / (b.snap.t - a.snap.t), 0, 1) : 0;
    this.interpolate(a, b, k, deltaMs);
  }

  /** An update reached: new enemies and chips in, its state and events, then whatever it no longer has out. */
  private apply(f: Frame) {
    f.applied = true;
    const s = f.snap;
    const { players } = this.w;

    for (const [id, n] of f.enemies) {
      let e = this.enemyById.get(id);
      if (e && (!e.active || e.netId !== id)) e = undefined;
      if (!e) {
        e = (this.w.enemies.get() as Enemy | null) ?? undefined;
        if (!e) continue;
        e.spawn(n.x, n.y, n.type);
        // Placed by the host's updates, never moved by physics here.
        (e.body as Phaser.Physics.Arcade.Body).moves = false;
        e.netId = id;
        this.enemyById.set(id, e);
      }
      e.hp = n.hp * e.maxHp;
      e.applyRemote(!!(n.flags & ENEMY_FLAGS.stunned), !!(n.flags & ENEMY_FLAGS.hijacked));
      const infectedBy = n.flags & ENEMY_FLAGS.infectedBy0 ? 0 : n.flags & ENEMY_FLAGS.infectedBy1 ? 1 : -1;
      const virus = infectedBy >= 0 ? players[infectedBy]?.weapons.find((w) => w instanceof Virus) : undefined;
      e.infection = virus ? { expiresAt: Infinity, source: virus } : null;
      if (n.flags & ENEMY_FLAGS.damagedLook && !e.texture.key.endsWith('-damaged')) e.setTexture(`enemy-${n.type}-damaged`);
    }
    for (const [id, n] of f.chips) {
      if (this.chipById.has(id)) continue;
      const chip = this.w.chips.get(n.x, n.y) as CreditChip | null;
      if (!chip) continue;
      chip.drop(n.x, n.y, 0);
      chip.netId = id;
      this.chipById.set(id, chip);
    }

    this.w.setRunState(s);
    s.players.forEach((n, i) => {
      const rp = players[i];
      if (!rp) return;
      rp.kills = n.kills;
      rp.progression.level = n.level;
      rp.progression.xp = n.xp;
      rp.player.hp = n.hp;
      rp.player.shieldCharges = n.shield;
      rp.reviveMs = n.revive;
    });
    const bodies = players.map((p) => p.player);
    this.w.objectives.applyNet(s.objectives, bodies);
    this.w.atms.applyNet(s.atms, bodies);
    this.w.factories.applyNet(s.factories);

    for (const ev of s.events) this.play(ev, s);

    for (const [id, e] of this.enemyById) {
      if (f.enemies.has(id)) continue;
      if (e.netId === id) e.despawn();
      this.enemyById.delete(id);
    }
    for (const [id, chip] of this.chipById) {
      if (f.chips.has(id)) continue;
      if (chip.netId === id) chip.collect();
      this.chipById.delete(id);
    }
  }

  /** Places everything between update `a` and the next one `b` (`k` of the way), and draws what lasts. */
  private interpolate(a: Frame, b: Frame | undefined, k: number, deltaMs: number) {
    const { players, me } = this.w;
    const now = this.w.now();
    for (const [id, n] of a.enemies) {
      const e = this.enemyById.get(id);
      if (!e?.active) continue;
      const m = b?.enemies.get(id);
      const x = m ? lerp(n.x, m.x, k) : n.x;
      const y = m ? lerp(n.y, m.y, k) : n.y;
      // The walk animation faces the way it moves (see Enemy.preUpdate).
      if (deltaMs > 0) (e.body as Phaser.Physics.Arcade.Body).velocity.set(((x - e.x) * 1000) / deltaMs, ((y - e.y) * 1000) / deltaMs);
      e.setPosition(x, y);
    }
    for (const [id, n] of a.chips) {
      const chip = this.chipById.get(id);
      const m = b?.chips.get(id);
      chip?.setPosition(m ? lerp(n.x, m.x, k) : n.x, m ? lerp(n.y, m.y, k) : n.y);
    }

    a.snap.players.forEach((n, i) => {
      const rp = players[i];
      if (!rp) return;
      const m = b?.snap.players[i];
      if (rp !== me) rp.player.applyRemote({ ...n, x: m ? lerp(n.x, m.x, k) : n.x, y: m ? lerp(n.y, m.y, k) : n.y }, deltaMs);
      for (const skill of rp.weapons) {
        const state = n.skills[skill.skillId];
        if (!state) continue;
        const next = m?.skills[skill.skillId];
        if (skill instanceof CombatDrone) {
          skill.applyRemote(next ? lerp(state[0], next[0], k) : state[0], next ? lerp(state[1], next[1], k) : state[1], state[2], now);
        } else if (skill instanceof SynapticOverload) {
          skill.drawRemote(this.enemyById.get(state[0]) ?? null, next && next[0] === state[0] ? lerp(state[1], next[1], k) : state[1]);
        }
      }
    });
    for (const rp of players) {
      for (const skill of rp.weapons) if (skill instanceof Virus) skill.draw();
      rp.discharge?.draw(now);
      rp.slowRing?.setPosition(rp.player.x, rp.player.y);
    }

    this.w.spawner.drawRemote(a.snap.flashes, this.w.spawnPoints, this.renderT - a.snap.t);
    this.w.objectives.renderRemote(players.map((p) => p.player));
    this.w.atms.renderRemote();
  }

  /** The skill object `skillId` of player `owner` (the guest has a copy of every player's skills, for their looks). */
  private skill(owner: number, skillId: string): Skill | undefined {
    return this.w.players[owner]?.weapons.find((w) => w.skillId === skillId);
  }

  private play(ev: NetEvent, s: Snapshot) {
    const { players, me, scene } = this.w;
    switch (ev[0]) {
      case 'b': {
        const [, x, y, angle, speed, pierce, range, texture, skillId, owner] = ev;
        // The host has the guest's character a moment behind where it is here: the guest's own shots leave from where it is now.
        const host = owner === me.index ? s.players[owner] : undefined;
        const dx = host ? me.player.x - host.x : 0;
        const dy = host ? me.player.y - host.y : 0;
        (this.w.bullets.get() as Bullet | null)?.fire(x + dx, y + dy, angle, speed, 0, pierce, range, texture, skillId, owner);
        const behavior = (SKILLS[skillId] as { behavior?: string } | undefined)?.behavior;
        if (owner === me.index && SKILLS[skillId]?.kind === 'weapon' && behavior !== 'drone') me.player.noteShot(angle);
        break;
      }
      case 'eb': {
        const [, x, y, angle, speed, range] = ev;
        (this.w.enemyBullets.get() as EnemyBullet | null)?.fire(x, y, angle, speed, 0, range);
        break;
      }
      case 'd': {
        const [, id, amount, skillId, dealt, show, by, flash] = ev;
        const e = this.enemyById.get(id);
        const there = !!e?.active && e.netId === id;
        // Without the enemy there is no number to show, but the run stats still count the damage.
        scene.events.emit(ENEMY_DAMAGED, there ? e : null, amount, skillId, dealt, show && there, by, flash);
        if (flash && there) e!.flashHit();
        break;
      }
      case 'h':
        scene.events.emit(PLAYER_HEALED, ev[1], ev[2], ev[3]);
        break;
      case 'emp': {
        const s = this.skill(ev[1], ev[2]);
        if (s instanceof EmpShock) s.playRing(ev[3]);
        break;
      }
      case 'syn': {
        const s = this.skill(ev[1], ev[2]);
        if (s instanceof SynapticOverload) s.playBoom(ev[3], ev[4], ev[5]);
        break;
      }
      case 'rkFlash':
      case 'rkSmoke':
      case 'rkBoom': {
        const s = this.skill(ev[1], ev[2]);
        if (!(s instanceof Rootkit)) break;
        if (ev[0] === 'rkFlash') s.playFlash(ev[3], ev[4]);
        else if (ev[0] === 'rkSmoke') s.playSmoke(ev[3], ev[4]);
        else s.playBoom(ev[3], ev[4], ev[5]);
        break;
      }
      case 'virus': {
        const s = this.skill(ev[1], ev[2]);
        const target = this.enemyById.get(ev[5]);
        if (s instanceof Virus && target?.active) s.playJump(ev[3], ev[4], target);
        break;
      }
      case 'zap':
        players[ev[1]]?.discharge?.addArcs(ev[2], this.w.now());
        break;
      case 'spike':
        players[ev[1]]?.matrixFx.spike({ x: ev[2], y: ev[3] });
        break;
      case 'hit':
        players[ev[1]]?.player.blink();
        break;
      case 'lvl': {
        const rp = players[ev[1]];
        if (rp) this.w.levelUpFx(rp, ev[2]);
        break;
      }
      case 'upg': {
        const rp = players[ev[1]];
        if (rp && rp !== this.w.me) this.w.applyUpgrade(ev[2], rp);
        break;
      }
      case 'horde':
        this.w.horde(ev[1], ev[2]);
        break;
      case 'cache':
        this.w.cacheOpened(ev[1]);
        break;
      case 'wriggle':
      case 'srvErr':
      case 'poleErr':
        this.w.objectives.playFx(ev[0], ev[1]);
        break;
      case 'revive': {
        const rp = players[ev[1]];
        if (rp) this.w.revived(rp);
        break;
      }
      case 'atmCredit':
        this.w.atms.floatCredit(ev[1]);
        break;
      case 'end':
        this.stopListening();
        this.w.end(ev[1], ev[2], ev[3]);
        break;
    }
  }
}
