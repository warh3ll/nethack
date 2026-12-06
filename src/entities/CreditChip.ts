import Phaser from 'phaser';
import { CREDITS } from '../data/balance';

/** Last network id handed out (co-op: the host and the guest name chips by it). Wraps at 16 bits. */
let lastNetId = 0;

/** Pooled credit chip dropped by a dead enemy. Never destroyed: drop() reuses it, collect() returns it to the pool. */
export class CreditChip extends Phaser.GameObjects.Image {
  value = 0;
  /** Co-op: names this drop over the network. */
  netId = 0;
  /** The player it is flying to once magnetized, or null. */
  private target: { x: number; y: number } | null = null;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    super(scene, x, y, 'credit-chip');
    scene.add.existing(this);
    this.setDepth(2);
  }

  drop(x: number, y: number, value: number) {
    lastNetId = (lastNetId % 0xffff) + 1;
    this.netId = lastNetId;
    this.value = value;
    this.target = null;
    this.setPosition(x, y).setActive(true).setVisible(true);
  }

  /**
   * Pulls toward the first player whose magnet radius it is inside (it stays locked on to them after that, so a
   * fast-moving player can't outrun a chip that's already flying). Returns the value if collected.
   */
  update(players: readonly { x: number; y: number; stats: { magnetRadius: number } }[], dtSeconds: number): number {
    if (!this.target) {
      for (const p of players) {
        const d = Phaser.Math.Distance.Between(this.x, this.y, p.x, p.y);
        if (d <= CREDITS.collectRadius) {
          this.collect();
          return this.value;
        }
        if (d <= p.stats.magnetRadius) {
          this.target = p;
          break;
        }
      }
      if (!this.target) return 0;
    }
    const { x, y } = this.target;
    const d = Phaser.Math.Distance.Between(this.x, this.y, x, y);
    if (d <= CREDITS.collectRadius) {
      this.collect();
      return this.value;
    }
    const step = Math.min(d, CREDITS.magnetSpeed * dtSeconds);
    this.x += ((x - this.x) / d) * step;
    this.y += ((y - this.y) / d) * step;
    return 0;
  }

  collect() {
    this.setActive(false).setVisible(false);
  }
}
