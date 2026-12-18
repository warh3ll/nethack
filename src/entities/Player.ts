import Phaser from 'phaser';
import { DASH, PLAYER } from '../data/balance';
import { FRAME, dirFromAngle, playerAnimKey, type Dir8, type PlayerState } from '../data/playerAnims';
import { lit } from '../systems/Lighting';
import { emitFx, type PlayerNet } from '../net/protocol';
import type { PlayerCommands } from '../systems/PlayerInput';
import type { PlayerStats } from '../systems/Progression';

/** Scene event fired when a player actually gains HP: (amount, sourceId, playerIndex). */
export const PLAYER_HEALED = 'player-healed';
/** Source id for the base regeneration every run has (not from a skill). */
export const BASE_REGEN = 'baseRegen';

/** What a hit did: took HP, was absorbed by the shield, or never landed at all (null). */
export type HitResult = 'damaged' | 'blocked' | null;

/** Whoever a skill belongs to: its position, which player it is (for kills, XP and run stats), and the shooting pose. */
export interface SkillOwner {
  readonly x: number;
  readonly y: number;
  readonly index: number;
  noteShot?(angle: number): void;
}

export class Player extends Phaser.Physics.Arcade.Sprite {
  hp: number;
  /** True while a hack prompt wants this player's typing: WASD doesn't move them then and E is a letter (see PlayerControls). Set by Objectives. */
  typingLock = false;
  /**
   * Co-op guest: HP and shield come from the host, so this character doesn't regenerate, recharge or take hits by
   * itself. Its movement (and dash) is still its own when it is the guest's character.
   */
  mirrored = false;
  /** Hits the shield can absorb right now (Defensive Matrix). */
  shieldCharges = 0;
  /** The stat as last seen, to notice the shield growing. */
  private shieldMax = 0;
  /** Ms until the shield gets a hit back; 0 while it is full. */
  private shieldRechargeLeftMs = 0;
  private invulnerableUntil = 0;
  private facing: Dir8 = 'down';
  /** Ms left of the shooting pose; refilled by every shot (see noteShot). */
  private shootingMs = 0;
  private shotFacing: Dir8 = 'down';
  private deathStarted = false;
  /** Dash timers, in game ms. */
  private dashMs = 0;
  private dashCooldownMs = 0;
  private dashSafeMs = 0;
  private dashVel = new Phaser.Math.Vector2();
  private trail: { x: number; y: number; age: number }[] = [];
  private trailGfx: Phaser.GameObjects.Graphics;

  /**
   * `stats`: live stats (base + passives), owned and re-summed by Progression.
   * `index`: which player this is in the run (0 = the host, or the only player).
   */
  constructor(scene: Phaser.Scene, x: number, y: number, readonly stats: PlayerStats, readonly index = 0) {
    super(scene, x, y, 'player-idle-down');
    this.hp = stats.maxHp;
    scene.add.existing(this);
    scene.physics.add.existing(this);
    this.setScale(PLAYER.spriteScale);
    lit(this);
    // Hit circle centred on the frame. Phaser reads radius and offset in unscaled frame pixels, so divide the world radius by the sprite scale.
    const k = PLAYER.radius / PLAYER.spriteScale;
    this.body!.setCircle(k, FRAME.width / 2 - k, FRAME.height / 2 - k);
    this.setCollideWorldBounds(true);
    this.setDepth(10);
    this.trailGfx = scene.add.graphics().setDepth(9);
    this.on(Phaser.GameObjects.Events.DESTROY, () => this.trailGfx.destroy());
  }

  get maxHp() {
    return this.stats.maxHp;
  }

  get isDead() {
    return this.hp <= 0;
  }

  /** 0..1, how far the dash cooldown has recharged (1 = ready). */
  get dashReadiness() {
    return 1 - this.dashCooldownMs / DASH.cooldownMs;
  }

  /** `input` is this frame's commands; only movement and dash matter here (none while dead or frozen). */
  update(input?: PlayerCommands, deltaMs = 0) {
    if (this.isDead) {
      this.setVelocity(0, 0);
      this.playDeath();
      return;
    }
    // Co-op: back on their feet after a revive (on a guest screen the HP that says so comes from the host).
    this.deathStarted = false;
    if (!this.mirrored) {
      this.regenerate(deltaMs);
      this.updateShield(deltaMs);
    }
    this.dashCooldownMs = Math.max(0, this.dashCooldownMs - deltaMs);
    this.dashSafeMs = Math.max(0, this.dashSafeMs - deltaMs);
    const dir = input ? new Phaser.Math.Vector2(input.move.x, input.move.y).limit(1) : new Phaser.Math.Vector2();
    if (this.dashMs <= 0 && this.dashCooldownMs <= 0 && input?.dash && dir.lengthSq() > 0) {
      // Snap to one of the 8 directions (the stick can point anywhere).
      const a = Math.round(dir.angle() / (Math.PI / 4)) * (Math.PI / 4);
      this.dashVel.setToPolar(a, this.stats.dashDistance / (DASH.durationMs / 1000));
      this.dashMs = DASH.durationMs;
      this.dashCooldownMs = DASH.cooldownMs;
      this.facing = dirFromAngle(a);
    }
    if (this.dashMs > 0) {
      this.dashMs -= deltaMs;
      if (this.dashMs <= 0) this.dashSafeMs = DASH.invulnerableAfterMs;
      this.setVelocity(this.dashVel.x, this.dashVel.y);
      this.trail.push({ x: this.x, y: this.y, age: 0 });
      this.play(playerAnimKey('dash', this.facing), true);
      this.drawTrail(deltaMs);
      return;
    }
    this.drawTrail(deltaMs);
    dir.scale(this.stats.moveSpeed);
    this.setVelocity(dir.x, dir.y);
    const moving = dir.lengthSq() > 0;
    this.shootingMs = Math.max(0, this.shootingMs - deltaMs);
    const shooting = this.shootingMs > 0;
    if (shooting) this.facing = this.shotFacing;
    else if (moving) this.facing = dirFromAngle(dir.angle());
    const state: PlayerState = shooting ? (moving ? 'runshoot' : 'shooting') : moving ? 'run' : 'idle';
    this.play(playerAnimKey(state, this.facing), true);
  }

  /** The animation playing now (sent to the guest so the host's character looks the same there). */
  get animKey() {
    return this.anims.currentAnim?.key ?? 'player-idle-down';
  }

  get dashing() {
    return this.dashMs > 0;
  }

  /**
   * Co-op guest: the teammate's character, drawn from the host's updates (`s` already smoothed by the caller):
   * position, HP, shield, animation and the dash trail. Nothing about it is simulated here.
   */
  applyRemote(s: PlayerNet, deltaMs: number) {
    this.setPosition(s.x, s.y);
    this.hp = s.hp;
    this.shieldCharges = s.shield;
    if (this.anims.currentAnim?.key !== s.anim) this.play(s.anim, true);
    if (s.dash) this.trail.push({ x: this.x, y: this.y, age: 0 });
    this.drawTrail(deltaMs);
  }

  /** Teal streak: the recent dash positions as a tapered ribbon that fades with age. */
  private drawTrail(deltaMs: number) {
    const g = this.trailGfx;
    g.clear();
    for (const p of this.trail) p.age += deltaMs;
    while (this.trail.length && this.trail[0].age >= DASH.trailFadeMs) this.trail.shift();
    for (let i = 1; i < this.trail.length; i++) {
      const a = this.trail[i - 1];
      const b = this.trail[i];
      const life = 1 - b.age / DASH.trailFadeMs;
      g.lineStyle(DASH.trailWidth * life, DASH.trailColor, 0.8 * life);
      g.lineBetween(a.x, a.y, b.x, b.y);
    }
  }

  /** Called by weapons when they fire: the player turns to the shot and shows the shooting pose for a moment. */
  noteShot(angle: number) {
    this.shotFacing = dirFromAngle(angle);
    this.shootingMs = PLAYER.shootingPoseMs;
  }

  /** Total time the death animation plus its hold take. */
  get deathDurationMs() {
    return (FRAME.count / PLAYER.deathFps) * 1000 + PLAYER.deathHoldMs;
  }

  /**
   * Co-op: a teammate raised this downed player (GAME_DESIGN section 9b). They come back with `hpFraction` of their max
   * HP and the usual short invulnerability after a hit, so they aren't downed again the same instant.
   */
  revive(hpFraction: number, now: number) {
    this.hp = Math.max(1, Math.round(this.maxHp * hpFraction));
    this.deathStarted = false;
    this.invulnerableUntil = now + PLAYER.invulnerableMs;
    this.setAlpha(1);
  }

  /** Co-op: this player left the run; the character leaves the map (hidden and out of the physics, not destroyed). */
  vanish() {
    this.setVisible(false).setVelocity(0, 0);
    (this.body as Phaser.Physics.Arcade.Body).enable = false;
    this.trail.length = 0;
    this.trailGfx.clear();
  }

  private playDeath() {
    if (this.deathStarted) return;
    this.deathStarted = true;
    this.setAlpha(1);
    this.play(playerAnimKey('death', this.facing));
  }

  /** A bigger shield comes charged, like extra max HP. Lost hits return one at a time, and being hit doesn't delay that. */
  private updateShield(deltaMs: number) {
    const max = this.stats.shieldHits;
    if (max > this.shieldMax) this.shieldCharges += max - this.shieldMax;
    this.shieldMax = max;
    if (this.shieldCharges >= max) {
      this.shieldRechargeLeftMs = 0;
      return;
    }
    this.shieldRechargeLeftMs -= deltaMs;
    if (this.shieldRechargeLeftMs > 0) return;
    this.shieldCharges++;
    this.shieldRechargeLeftMs = this.shieldCharges < max ? this.stats.shieldRechargeMs : 0;
  }

  /** Passive regeneration; the HP actually gained is credited to base regen and the passives behind it. */
  private regenerate(deltaMs: number) {
    const rate = this.stats.hpRegenPerSec;
    if (rate <= 0) return;
    const gained = this.heal((rate * deltaMs) / 1000);
    if (gained <= 0) return;
    let rest = gained;
    for (const [id, perSec] of Object.entries(this.stats.hpRegenBySkill)) {
      const share = (gained * perSec) / rate;
      this.scene.events.emit(PLAYER_HEALED, share, id, this.index);
      rest -= share;
    }
    this.scene.events.emit(PLAYER_HEALED, rest, BASE_REGEN, this.index);
  }

  /** Heals up to max HP and returns how much was actually gained. With `sourceId` the gain is reported for the run stats. */
  heal(amount: number, sourceId?: string): number {
    const gained = Math.max(0, Math.min(this.maxHp, this.hp + amount) - this.hp);
    this.hp += gained;
    if (sourceId && gained > 0) this.scene.events.emit(PLAYER_HEALED, gained, sourceId, this.index);
    return gained;
  }

  /** False while a hit would pass harmlessly (invulnerability window, dash, dead). */
  canBeHit(now: number) {
    return !(now < this.invulnerableUntil || this.dashMs > 0 || this.dashSafeMs > 0 || this.isDead);
  }

  /** A charged shield absorbs the hit completely; either way a hit that lands starts the invulnerability window. */
  takeDamage(amount: number, now: number): HitResult {
    if (!this.canBeHit(now)) return null;
    this.invulnerableUntil = now + PLAYER.invulnerableMs;
    if (this.shieldCharges > 0) {
      this.shieldCharges--;
      if (this.shieldRechargeLeftMs <= 0) this.shieldRechargeLeftMs = this.stats.shieldRechargeMs;
      return 'blocked';
    }
    // Damage reduction is a percentage; all sources add up (Firewall, cyberware).
    const reduced = amount * Math.max(0, 1 - this.stats.damageReductionPct / 100);
    this.hp = Math.max(0, this.hp - Math.max(PLAYER.minDamageTaken, reduced));
    this.blink();
    emitFx(this.scene, ['hit', this.index]);
    return 'damaged';
  }

  /** The quick fade in and out that shows a hit landed. */
  blink() {
    this.scene.tweens.add({ targets: this, alpha: 0.3, duration: 80, yoyo: true, repeat: 2 });
  }
}
