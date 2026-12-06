import type { PlayerCommands, PlayerControls, TypedInput } from '../systems/PlayerInput';
import type { GuestInput } from './protocol';

/**
 * On the host: the guest's commands as they arrive over the network. Presses and typed input pile up until the next
 * read, so none are lost when the guest sends more often than the host reads; movement and holds are the latest.
 * Also keeps the guest's own idea of where their character is (the guest moves it; the host goes along).
 */
export class NetworkControls implements PlayerControls {
  private move = { x: 0, y: 0 };
  private dash = false;
  private interact = false;
  private held = false;
  private typed: TypedInput[] = [];
  /** Where the guest last said their character is, or null before the first message. */
  position: { x: number; y: number } | null = null;

  receive(input: GuestInput) {
    this.move = input.move;
    this.dash ||= input.dash;
    this.interact ||= input.interact;
    this.held = input.interactHeld;
    this.typed.push(...input.typed);
    this.position = { x: input.x, y: input.y };
  }

  pressInteract() {
    this.interact = true;
  }

  /** The guest already applied the typing rules (letters don't move them while they type), so `typing` isn't needed. */
  read(): PlayerCommands {
    const cmd: PlayerCommands = { move: this.move, dash: this.dash, interact: this.interact, interactHeld: this.held, typed: this.typed };
    this.dash = false;
    this.interact = false;
    this.typed = [];
    return cmd;
  }
}
