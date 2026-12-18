import Phaser from 'phaser';
import { createParallax } from '../entities/Parallax';
import { cleanRoomCode } from '../net/peer';
import { devNetRole, startDevLobby } from '../net/session';
import { account } from '../systems/Account';
import { addButton } from '../ui/Button';
import { canFullscreen, toggleFullscreen } from '../ui/fullscreen';
import { SaveCodeDialog } from '../ui/SaveCodeDialog';

const CYAN = '#2ef2ff';
const GOLD = '#ffd23e';
const CONTENT_W = 360;
const BUTTON_H = 48;
const BUTTON_GAP = 12;
/** Space kept clear around the menu on small screens. */
const SCREEN_MARGIN = 16;

/** The title screen, where a run starts and the player returns to afterwards (GAME_DESIGN section 9). */
export class MenuScene extends Phaser.Scene {
  private root!: Phaser.GameObjects.Container;
  private scrim!: Phaser.GameObjects.Rectangle;
  private creditsText!: Phaser.GameObjects.Text;
  private contentH = 0;
  private dialog: SaveCodeDialog | null = null;

  constructor() {
    super('menu');
  }

  create() {
    this.dialog = null;
    createParallax(this);
    this.scrim = this.add.rectangle(0, 0, 1, 1, 0x05060a, 0.6).setOrigin(0).setScrollFactor(0);
    this.root = this.add.container(0, 0).setScrollFactor(0);

    const title = this.add
      .text(CONTENT_W / 2, 0, 'NETHACK', { fontFamily: 'monospace', fontSize: '64px', fontStyle: 'bold', color: CYAN })
      .setOrigin(0.5, 0);
    const hook = this.add
      .text(CONTENT_W / 2, 84, 'Corpos are ruining the life and livelihoods of regular people, make sure they suffer.', {
        fontFamily: 'monospace',
        fontSize: '15px',
        color: '#c8f7ff',
        align: 'center',
        wordWrap: { width: CONTENT_W },
      })
      .setOrigin(0.5, 0);
    this.creditsText = this.add
      .text(CONTENT_W / 2, hook.y + hook.height + 24, '', { fontFamily: 'monospace', fontSize: '20px', color: GOLD })
      .setOrigin(0.5, 0);
    this.root.add([title, hook, this.creditsText]);
    this.showCredits();

    let y = this.creditsText.y + this.creditsText.height + 28;
    const button = (label: string, color: string, run?: () => void) => {
      addButton(this, this.root, { x: 0, y, width: CONTENT_W, height: BUTTON_H, label, color, run });
      y += BUTTON_H + BUTTON_GAP;
    };
    button('[ENTER] START RUN', CYAN, () => this.startRun());
    button('[O] CO-OP', CYAN, () => this.openCoop());
    button('[R] RIPDOC', CYAN, () => this.openRipdoc());
    button('[C] SAVE CODE', GOLD, () => this.openSaveCode());
    // Only where the browser supports it (not on iPhone, which uses Add to Home Screen instead).
    if (canFullscreen(this)) button('[F] FULLSCREEN', CYAN, () => toggleFullscreen(this));
    this.contentH = y - BUTTON_GAP;

    // The keyboard reaches the game even while the player types in the dialog, so these all check for it.
    this.input.keyboard!.on('keydown-ENTER', () => this.startRun());
    this.input.keyboard!.on('keydown-O', () => this.openCoop());
    this.input.keyboard!.on('keydown-R', () => this.openRipdoc());
    this.input.keyboard!.on('keydown-C', () => this.openSaveCode());
    this.input.keyboard!.on('keydown-ESC', () => this.dialog?.close());
    this.input.keyboard!.on('keydown-F', () => {
      if (!this.dialog) toggleFullscreen(this);
    });

    // Dev builds only: ?net=host / ?net=guest pairs two tabs for a co-op run (stand-in for the lobby, docs/PLAN.md K4).
    const netRole = devNetRole();
    if (netRole) {
      const status = this.add
        .text(SCREEN_MARGIN, SCREEN_MARGIN, '', { fontFamily: 'monospace', fontSize: '16px', color: GOLD, stroke: '#05060a', strokeThickness: 3 })
        .setScrollFactor(0)
        .setDepth(10);
      startDevLobby(this, netRole, (text) => status.setText(text));
    }

    this.layout();
    this.scale.on('resize', this.layout, this);

    // A join link (?join=CODE) goes straight to the lobby. Taken out of the address, so coming back here doesn't join again.
    const params = new URLSearchParams(window.location.search);
    const join = cleanRoomCode(params.get('join') ?? '');
    if (join) {
      params.delete('join');
      const rest = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
      this.time.delayedCall(0, () => this.scene.start('lobby', { join }));
    }
    this.events.once('shutdown', () => this.scale.off('resize', this.layout, this));
  }

  private showCredits() {
    this.creditsText.setText(`credits ${account.credits}`);
  }

  private startRun() {
    if (!this.dialog) this.scene.start('game', {}); // {}: Phaser would otherwise hand the last run's data (a co-op link) back
  }

  private openCoop() {
    if (!this.dialog) this.scene.start('lobby');
  }

  private openRipdoc() {
    if (!this.dialog) this.scene.start('ripdoc');
  }

  private openSaveCode() {
    if (this.dialog) return;
    this.dialog = new SaveCodeDialog(this, () => {
      this.dialog = null;
      this.showCredits();
    });
  }

  /** Centres the menu, shrinking it to fit small screens. */
  private layout() {
    const { width, height } = this.scale;
    this.scrim.setSize(width, height);
    const fit = Math.min(1, (width - SCREEN_MARGIN * 2) / CONTENT_W, (height - SCREEN_MARGIN * 2) / this.contentH);
    this.root.setScale(fit).setPosition((width - CONTENT_W * fit) / 2, (height - this.contentH * fit) / 2);
  }
}
