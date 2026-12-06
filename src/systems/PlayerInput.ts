import Phaser from 'phaser';
import type { Player } from '../entities/Player';
import type { TouchInteract } from '../ui/TouchInteract';

/**
 * One piece of typed input for a hack prompt: a key from the keyboard (KeyboardEvent.key), a key from the touch
 * keypad (IP dots fill in by themselves), or a word tile picked on touch.
 */
export interface TypedInput {
  kind: 'key' | 'keypad' | 'word';
  value: string;
}

/**
 * What one player tells their character to do this frame, wherever it comes from (keyboard, touch, the dev second
 * player, and later the network). Plain data, so it can be sent as it is.
 */
export interface PlayerCommands {
  /** Wanted direction, length 0..1 (the touch stick can be part-way). */
  move: { x: number; y: number };
  /** True on the frame a dash is asked for. */
  dash: boolean;
  /** The interact key (E) went down since the last frame, or an object was tapped. */
  interact: boolean;
  /** The interact key is down, or an object is being held. */
  interactHeld: boolean;
  /** Typed input since the last frame, oldest first. */
  typed: TypedInput[];
}

/** A player still standing, with this frame's commands: what the objectives, ATMs and caches act on. */
export interface Actor {
  player: Player;
  cmd: PlayerCommands;
}

/** Where a player's commands come from. Read once per frame. */
export interface PlayerControls {
  /**
   * `typing`: a hack prompt wants this player's letters, so WASD doesn't move them and E is a letter, not interact
   * (the arrow keys still move). `stick`: the touch joystick, used when no movement key is held.
   */
  read(typing: boolean, stick?: Phaser.Math.Vector2): PlayerCommands;
  /** An object was tapped (touch): counts as pressing interact on the next read. */
  pressInteract(): void;
}

/** Nothing pressed: for a player whose input isn't read this frame. */
export function idleCommands(): PlayerCommands {
  return { move: { x: 0, y: 0 }, dash: false, interact: false, interactHeld: false, typed: [] };
}

/**
 * The screen's own player: arrows + WASD to move, Space to dash, E to interact, typed keys for hack prompts, plus the
 * touch stick and taps and holds on objects. Keys typed while `accepting()` is false (paused, level-up picker) are dropped.
 */
export class LocalControls implements PlayerControls {
  private keys: Record<'up' | 'down' | 'left' | 'right' | 'w' | 'a' | 's' | 'd' | 'space' | 'e', Phaser.Input.Keyboard.Key>;
  private typed: TypedInput[] = [];
  private tapped = false;

  constructor(
    scene: Phaser.Scene,
    private touch: TouchInteract,
    private accepting: () => boolean,
  ) {
    const kb = scene.input.keyboard!;
    // E is not captured, so the browser keeps its shortcuts.
    this.keys = { ...(kb.addKeys('up,down,left,right,w,a,s,d,space') as object), e: kb.addKey(Phaser.Input.Keyboard.KeyCodes.E, false) } as LocalControls['keys'];
    // Typed keys and E presses come from the key events, so a tap shorter than a frame still counts.
    const onKey = (ev: KeyboardEvent) => {
      if (ev.repeat || !this.accepting()) return;
      this.typed.push({ kind: 'key', value: ev.key });
      if (ev.key === 'e' || ev.key === 'E') this.tapped = true;
    };
    kb.on('keydown', onKey);
    scene.events.once('shutdown', () => scene.input.keyboard?.off('keydown', onKey));
  }

  pressInteract() {
    this.tapped = true;
  }

  /** Typed input that doesn't come from the keyboard (a co-op guest's touch prompt panel): sent with the next read. */
  type(input: TypedInput) {
    this.typed.push(input);
  }

  read(typing: boolean, stick?: Phaser.Math.Vector2): PlayerCommands {
    const k = this.keys;
    const letters = !typing;
    const dir = new Phaser.Math.Vector2(
      (k.right.isDown || (letters && k.d.isDown) ? 1 : 0) - (k.left.isDown || (letters && k.a.isDown) ? 1 : 0),
      (k.down.isDown || (letters && k.s.isDown) ? 1 : 0) - (k.up.isDown || (letters && k.w.isDown) ? 1 : 0),
    );
    // Normalize so diagonals aren't faster.
    if (dir.lengthSq() > 0) dir.normalize();
    else if (stick) dir.copy(stick).limit(1);
    const cmd: PlayerCommands = {
      move: { x: dir.x, y: dir.y },
      dash: Phaser.Input.Keyboard.JustDown(k.space),
      // While a prompt takes the letters, E is one of them.
      interact: this.tapped && !typing,
      interactHeld: (k.e.isDown || this.touch.anyHeld) && !typing,
      typed: this.typed,
    };
    this.typed = [];
    this.tapped = false;
    return cmd;
  }
}

/**
 * Dev builds only: the local second player (?p2), on IJKL to move, U to dash and O to interact. Typing is fed in by a
 * test script through `typeInput` (window.game in the console), since the keyboard's letters belong to player 1.
 */
export class DevSecondControls implements PlayerControls {
  private keys: Record<'up' | 'down' | 'left' | 'right' | 'dash' | 'interact', Phaser.Input.Keyboard.Key>;
  private typed: TypedInput[] = [];
  private tapped = false;

  constructor(scene: Phaser.Scene) {
    const kb = scene.input.keyboard!;
    this.keys = kb.addKeys({ up: 'I', down: 'K', left: 'J', right: 'L', dash: 'U', interact: 'O' }) as DevSecondControls['keys'];
    const onKey = (ev: KeyboardEvent) => {
      if (!ev.repeat && (ev.key === 'o' || ev.key === 'O')) this.tapped = true;
    };
    kb.on('keydown', onKey);
    scene.events.once('shutdown', () => scene.input.keyboard?.off('keydown', onKey));
  }

  typeInput(input: TypedInput) {
    this.typed.push(input);
  }

  pressInteract() {
    this.tapped = true;
  }

  read(typing: boolean): PlayerCommands {
    const k = this.keys;
    const dir = new Phaser.Math.Vector2((k.right.isDown ? 1 : 0) - (k.left.isDown ? 1 : 0), (k.down.isDown ? 1 : 0) - (k.up.isDown ? 1 : 0));
    if (dir.lengthSq() > 0) dir.normalize();
    const cmd: PlayerCommands = {
      move: { x: dir.x, y: dir.y },
      dash: Phaser.Input.Keyboard.JustDown(k.dash),
      interact: this.tapped && !typing,
      interactHeld: k.interact.isDown && !typing,
      typed: this.typed,
    };
    this.typed = [];
    this.tapped = false;
    return cmd;
  }
}
