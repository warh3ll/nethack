import Phaser from 'phaser';

/** What a player's character is told to do this frame, wherever it comes from (keyboard, touch, and later the network). */
export interface PlayerInput {
  /** Wanted direction, length 0..1 (the touch stick can be part-way). */
  move: Phaser.Math.Vector2;
  /** True on the frame a dash is asked for. */
  dash: boolean;
}

type KeyName = 'up' | 'down' | 'left' | 'right' | 'dash';
/** Extra movement keys that are letters, so a hack prompt that wants typing can switch them off. */
type LetterName = 'w' | 'a' | 's' | 'd';

/**
 * Movement from the keyboard (and the touch stick). The main layout is arrows + WASD + Space.
 * The `dev2` layout (IJKL + U) drives the dev-only local second player.
 */
export class KeyboardInput {
  private keys: Record<KeyName, Phaser.Input.Keyboard.Key>;
  private letters: Record<LetterName, Phaser.Input.Keyboard.Key> | null;

  constructor(scene: Phaser.Scene, layout: 'main' | 'dev2' = 'main') {
    const kb = scene.input.keyboard!;
    if (layout === 'main') {
      this.keys = kb.addKeys({ up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT', dash: 'SPACE' }) as KeyboardInput['keys'];
      this.letters = kb.addKeys('w,a,s,d') as Record<LetterName, Phaser.Input.Keyboard.Key>;
    } else {
      this.keys = kb.addKeys({ up: 'I', down: 'K', left: 'J', right: 'L', dash: 'U' }) as KeyboardInput['keys'];
      this.letters = null;
    }
  }

  /**
   * `typing`: a hack prompt wants the letters, so WASD doesn't move (the arrow keys still do).
   * `stick` (touch joystick) is used when no movement key is held.
   */
  read(typing = false, stick?: Phaser.Math.Vector2): PlayerInput {
    const k = this.keys;
    const l = typing ? null : this.letters;
    const dir = new Phaser.Math.Vector2(
      (k.right.isDown || l?.d.isDown ? 1 : 0) - (k.left.isDown || l?.a.isDown ? 1 : 0),
      (k.down.isDown || l?.s.isDown ? 1 : 0) - (k.up.isDown || l?.w.isDown ? 1 : 0),
    );
    // Normalize so diagonals aren't faster.
    if (dir.lengthSq() > 0) dir.normalize();
    else if (stick) dir.copy(stick).limit(1);
    return { move: dir, dash: Phaser.Input.Keyboard.JustDown(k.dash) };
  }
}
