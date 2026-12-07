import type Phaser from 'phaser';
import { COOP } from '../data/balance';
import { cleanRoomCode } from '../net/peer';

/**
 * Asks for a co-op room code (GAME_DESIGN section 9b, Join). Plain HTML like the save code dialog, so phones bring up
 * their keyboard; styled by the `.save-dialog` rules in index.html.
 */
export class RoomCodeDialog {
  private root = document.createElement('div');
  private input: HTMLInputElement;

  constructor(
    private scene: Phaser.Scene,
    private onJoin: (code: string) => void,
    private onCancel: () => void,
  ) {
    scene.input.keyboard!.disableGlobalCapture();
    this.root.className = 'save-dialog';
    this.root.innerHTML = `
      <div class="panel">
        <h2>JOIN A ROOM</h2>
        <label for="room-code">Room code from the host</label>
        <input id="room-code" maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" />
        <div class="status" role="status"></div>
        <div class="row"><button data-action="cancel">CANCEL</button> <button data-action="join">JOIN</button></div>
      </div>`;
    this.input = this.root.querySelector('#room-code')!;
    this.root.querySelector('[data-action="join"]')!.addEventListener('click', () => this.submit());
    this.root.querySelector('[data-action="cancel"]')!.addEventListener('click', () => this.cancel());
    this.input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') this.submit();
      if (ev.key === 'Escape') this.cancel();
    });
    this.input.addEventListener('input', () => (this.input.value = cleanRoomCode(this.input.value)));
    document.body.append(this.root);
    // Focus a frame later: the J press that opened this would otherwise type a J into the box.
    requestAnimationFrame(() => this.input.focus());
  }

  close() {
    this.root.remove();
    this.scene.input.keyboard!.enableGlobalCapture();
  }

  private submit() {
    const code = cleanRoomCode(this.input.value);
    if (code.length !== COOP.roomCodeLength) {
      this.root.querySelector('.status')!.textContent = `A room code has ${COOP.roomCodeLength} letters and digits.`;
      return;
    }
    this.close();
    this.onJoin(code);
  }

  private cancel() {
    this.close();
    this.onCancel();
  }
}
