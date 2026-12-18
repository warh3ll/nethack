import Phaser from 'phaser';
import { getVirusStats } from '../data/skills';
import { emitFx } from '../net/protocol';
import type { PlayerStats } from '../systems/Progression';
import { ENEMY_KILLED, type Enemy } from './Enemy';
import type { SkillOwner } from './Player';

const INFECTED_COLOR = 0x5fe08a;

/** Look of the spread animation (cosmetic only, not balance). */
const JUMP_FX = {
  radius: 5,
  /** Packet speed in pixels/second, so a long jump takes visibly longer than a short one. */
  speed: 900,
  /** A jump never takes less than this, so very short ones still show. */
  minDurationMs: 120,
  pulseMs: 250,
};

/**
 * Hacking weapon: infects an enemy in range, which then takes damage over time.
 * When an infected enemy dies (from anything), the infection jumps to nearby enemies.
 * Every infection runs on the current level and damage bonus, so an upgrade reaches running chains at once.
 * In co-op each player's Virus ticks and spreads only its own infections, and never takes over the other's.
 * Stats come from data/skills.ts.
 */
export class Virus {
  level = 1;
  private nextInfectAt = 0;
  private nextTickAt = 0;
  /** Game time of the latest update, for spreads that happen between updates. */
  private now = 0;
  private fx: Phaser.GameObjects.Graphics;
  private jumpPool: Phaser.GameObjects.Arc[] = [];
  private pulsePool: Phaser.GameObjects.Arc[] = [];
  private scene: Phaser.Scene;

  constructor(
    readonly skillId: string,
    private owner: SkillOwner,
    private enemies: Phaser.Physics.Arcade.Group,
    private playerStats: PlayerStats,
    scene: Phaser.Scene,
    /** Called when the infection itself kills an enemy, so the scene can count the kill and XP. */
    private onKill: (enemy: Enemy) => void,
  ) {
    this.scene = scene;
    this.fx = scene.add.graphics().setDepth(5);
    scene.events.on(ENEMY_KILLED, this.spreadFrom, this);
    scene.events.once('shutdown', () => scene.events.off(ENEMY_KILLED, this.spreadFrom, this));
  }

  /** Index of the player this Virus belongs to (co-op: the guest marks infections by it). */
  get ownerIndex() {
    return this.owner.index;
  }

  get stats() {
    return getVirusStats(this.skillId, this.level);
  }

  /** Co-op: the owner left the run, so what it keeps drawing goes (update is no longer called). */
  vanish() {
    this.fx.clear();
  }

  update(time: number) {
    const s = this.stats;
    this.now = time;

    // Expired infections end here, every frame, so the ring and the damage stop on time.
    for (const obj of this.enemies.getChildren()) {
      const e = obj as Enemy;
      if (e.active && e.infection && time >= e.infection.expiresAt) e.infection = null;
    }

    if (time >= this.nextInfectAt) {
      const target = this.nearestUninfected(this.owner.x, this.owner.y, s.infectRange * this.playerStats.weaponRangeMult, null);
      if (target) {
        this.infect(target);
        this.playJump(this.owner.x, this.owner.y, target);
        this.nextInfectAt = time + s.cooldownMs;
      }
    }

    if (time >= this.nextTickAt) {
      // Stays on schedule instead of restarting from this frame, so ticks don't drift and an infection gets all of them.
      this.nextTickAt = time - this.nextTickAt < s.tickMs ? this.nextTickAt + s.tickMs : time + s.tickMs;
      const tickDamage = (s.dps * this.playerStats.damageMult * s.tickMs) / 1000;
      for (const obj of this.enemies.getChildren()) {
        const e = obj as Enemy;
        if (!e.active || e.infection?.source !== this) continue;
        // Killing here fires ENEMY_KILLED, which spreads the infection.
        if (e.takeDamage(tickDamage, false, this.skillId, true, this.owner.index)) this.onKill(e);
      }
    }

    this.draw();
  }

  private infect(e: Enemy) {
    e.infection = { expiresAt: this.now + this.stats.maxDurationMs, source: this };
  }

  private spreadFrom(dead: Enemy) {
    if (dead.infection?.source !== this) return;
    const s = this.stats;
    for (let i = 0; i < s.spreadCount; i++) {
      const next = this.nearestUninfected(dead.x, dead.y, s.spreadRange, dead);
      if (!next) return;
      this.infect(next);
      this.playJump(dead.x, dead.y, next);
    }
  }

  /**
   * Cosmetic: a glowing packet flies to the new victim, from the player or from the dead enemy.
   * It follows the victim as it moves; if the victim dies mid-flight it finishes at the last spot. Circles are pooled and reused.
   */
  playJump(fromX: number, fromY: number, target: Enemy) {
    emitFx(this.scene, ['virus', this.owner.index, this.skillId, fromX, fromY, target.netId]);
    let dot = this.jumpPool.find((d) => !d.visible);
    if (!dot) {
      dot = this.scene.add.circle(0, 0, JUMP_FX.radius, INFECTED_COLOR).setDepth(6);
      this.jumpPool.push(dot);
    }
    const packet = dot;
    packet.setPosition(fromX, fromY).setScale(1.6).setAlpha(1).setVisible(true);
    let toX = target.x;
    let toY = target.y;
    const distance = Phaser.Math.Distance.Between(fromX, fromY, toX, toY);
    this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: Math.max(JUMP_FX.minDurationMs, (distance / JUMP_FX.speed) * 1000),
      ease: 'Quad.easeIn',
      onUpdate: (tween) => {
        // Infection is cleared on death, so this also stops following a pooled enemy that respawned.
        if (target.active && target.infection) {
          toX = target.x;
          toY = target.y;
        }
        const t = tween.getValue() ?? 0;
        packet
          .setPosition(Phaser.Math.Linear(fromX, toX, t), Phaser.Math.Linear(fromY, toY, t))
          .setScale(Phaser.Math.Linear(1.6, 0.6, t))
          .setAlpha(Phaser.Math.Linear(1, 0.4, t));
      },
      onComplete: () => {
        packet.setVisible(false);
        // Pulse on arrival.
        this.pulseAt(toX, toY);
      },
    });
  }

  private pulseAt(x: number, y: number) {
    let ring = this.pulsePool.find((r) => !r.visible);
    if (!ring) {
      ring = this.scene.add.circle(0, 0, JUMP_FX.radius * 2).setStrokeStyle(2, INFECTED_COLOR).setDepth(6);
      this.pulsePool.push(ring);
    }
    ring.setPosition(x, y).setScale(0.5).setAlpha(1).setVisible(true);
    this.scene.tweens.add({
      targets: ring,
      scale: 2.2,
      alpha: 0,
      duration: JUMP_FX.pulseMs,
      onComplete: () => ring.setVisible(false),
    });
  }

  private nearestUninfected(x: number, y: number, range: number, exclude: Enemy | null): Enemy | null {
    let best: Enemy | null = null;
    let bestD = range * range;
    for (const obj of this.enemies.getChildren()) {
      const e = obj as Enemy;
      if (!e.active || e.infection || e === exclude) continue;
      const d = Phaser.Math.Distance.Squared(x, y, e.x, e.y);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  /** Green ring around every infected enemy. */
  draw() {
    this.fx.clear().lineStyle(2, INFECTED_COLOR, 0.9);
    for (const obj of this.enemies.getChildren()) {
      const e = obj as Enemy;
      if (e.active && e.infection?.source === this) this.fx.strokeCircle(e.x, e.y, e.stats.radius + 4);
    }
  }
}
