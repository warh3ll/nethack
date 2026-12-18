import Phaser from 'phaser';
import { hint } from './touchMode';

/**
 * Co-op HUD (GAME_DESIGN section 9b, no pause): shows the level-ups and cache choices waiting for this player, who opens
 * them with Tab whenever they choose. On touch the indicator itself is the button.
 */
export class ChoiceIndicator {
  private root: Phaser.GameObjects.Container;
  private bg: Phaser.GameObjects.Rectangle;
  private text: Phaser.GameObjects.Text;
  private shown = '';

  constructor(scene: Phaser.Scene, onOpen: () => void) {
    this.text = scene.add.text(12, 7, '', { fontFamily: 'monospace', fontSize: '15px', color: '#ffd23e' }).setScrollFactor(0);
    this.bg = scene.add.rectangle(0, 0, 10, 32, 0x0d1226, 0.85).setOrigin(0).setStrokeStyle(2, 0xffd23e, 0.9).setScrollFactor(0);
    // A bit bigger than it looks, so it's easy to hit with a thumb.
    this.bg.setInteractive({ useHandCursor: true }).on('pointerdown', onOpen);
    this.root = scene.add.container(16, 66, [this.bg, this.text]).setScrollFactor(0).setDepth(140).setVisible(false);
    scene.tweens.add({ targets: this.bg, alpha: 0.55, duration: 600, yoyo: true, repeat: -1 });
  }

  /** `levels` level-ups and `caches` cache choices waiting; hidden with none, and while `hidden` (a picker or the menu is open, or the run is over). */
  update(levels: number, caches: number, hidden: boolean) {
    const parts: string[] = [];
    if (levels > 0) parts.push(levels > 1 ? `LEVEL UP x${levels}` : 'LEVEL UP');
    if (caches > 0) parts.push(caches > 1 ? `CACHE x${caches}` : 'CACHE');
    const label = parts.length && !hidden ? `${hint('[TAB] ', 'TAP: ')}${parts.join('  ')}` : '';
    if (label === this.shown) return;
    this.shown = label;
    this.root.setVisible(label !== '');
    if (!label) return;
    this.text.setText(label);
    this.bg.setSize(this.text.width + 24, 32);
    this.bg.input?.hitArea.setTo(-8, -8, this.text.width + 40, 48);
  }

  /** Below the HUD line, which wraps to two lines on narrow screens. */
  setY(y: number) {
    this.root.setY(y);
  }
}
