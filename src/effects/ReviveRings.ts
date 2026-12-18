import Phaser from 'phaser';
import { COOP } from '../data/balance';
import type { RunPlayer } from '../systems/RunPlayer';

const COLOR = 0x5fe08a;

/**
 * Co-op (GAME_DESIGN section 9b): the revive ring around each downed player, filling up while a teammate stands in it,
 * and a burst when they get back up. Drawn the same way on both screens (the guest gets the progress from the host).
 */
export class ReviveRings {
  private gfx: Phaser.GameObjects.Graphics;

  constructor(private scene: Phaser.Scene) {
    this.gfx = scene.add.graphics().setDepth(8);
  }

  update(players: RunPlayer[]) {
    const g = this.gfx;
    g.clear();
    if (players.length < 2) return;
    const pulse = 0.45 + 0.25 * Math.sin(this.scene.time.now / 180);
    for (const rp of players) {
      if (rp.alive || rp.gone) continue;
      const { x, y } = rp.player;
      const r = COOP.reviveRadius;
      g.fillStyle(COLOR, 0.08).fillCircle(x, y, r);
      g.lineStyle(2, COLOR, pulse).strokeCircle(x, y, r);
      const progress = Math.min(1, rp.reviveMs / COOP.reviveMs);
      if (progress > 0) {
        g.lineStyle(5, COLOR, 0.95).beginPath();
        g.arc(x, y, r + 5, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
        g.strokePath();
      }
    }
  }

  /** A downed player got back up. */
  burst(rp: RunPlayer) {
    const ring = this.scene.add.circle(rp.player.x, rp.player.y, COOP.reviveRadius, COLOR, 0.35).setDepth(8);
    this.scene.tweens.add({ targets: ring, scale: 3, alpha: 0, duration: 450, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
  }
}
