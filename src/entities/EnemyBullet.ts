import Phaser from 'phaser';
import { insideMap } from './MapWall';

/** Scene event fired for every enemy shot: (x, y, angle, speed, range). Co-op sends it to the guest. */
export const ENEMY_BULLET_FIRED = 'enemy-bullet-fired';

/** Pooled projectile fired by an enemy (the Goon). Hurts the player, passes through other enemies. */
export class EnemyBullet extends Phaser.Physics.Arcade.Image {
  damage = 0;
  /** The enemy that fired it, so a ricochet (Carbon Fiber Second Skin) can fly back at it. */
  shooter: { x: number; y: number; active: boolean } | null = null;
  maxDistance = 0;
  private startX = 0;
  private startY = 0;

  fire(x: number, y: number, angle: number, speed: number, damage: number, range: number, shooter: EnemyBullet['shooter'] = null) {
    this.shooter = shooter;
    this.setTexture('bullet-enemy');
    this.enableBody(true, x, y, true, true);
    this.body!.setCircle(this.width / 2);
    this.scene.physics.velocityFromRotation(angle, speed, this.body!.velocity);
    this.damage = damage;
    this.maxDistance = range;
    this.startX = x;
    this.startY = y;
    this.scene.events.emit(ENEMY_BULLET_FIRED, x, y, angle, speed, range);
  }

  /** Called every frame by its group (runChildUpdate). */
  update() {
    if (!this.active) return;
    const spent = Phaser.Math.Distance.Between(this.startX, this.startY, this.x, this.y) > this.maxDistance;
    if (spent || !insideMap(this.x, this.y)) this.kill();
  }

  kill() {
    this.disableBody(true, true);
  }
}
