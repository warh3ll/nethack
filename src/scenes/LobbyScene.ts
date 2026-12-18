import Phaser from 'phaser';
import { createParallax } from '../entities/Parallax';
import { hostRoom, joinLink, joinRoom } from '../net/peer';
import type { NetMessage } from '../net/protocol';
import type { NetRun } from '../net/session';
import type { Transport } from '../net/Transport';
import { account } from '../systems/Account';
import { pickSeed } from '../systems/City';
import { addButton } from '../ui/Button';
import { RoomCodeDialog } from '../ui/RoomCodeDialog';

const CYAN = '#2ef2ff';
const GOLD = '#ffd23e';
const PINK = '#ff2e88';
const GREEN = '#5fe08a';
const DIM = '#7f93b8';
const CONTENT_W = 440;
const BUTTON_H = 48;
const GAP = 12;
const SCREEN_MARGIN = 16;

type Phase = 'choose' | 'opening' | 'joining' | 'room';

/** Back in the lobby after a run, with the link to the teammate kept. */
export interface LobbyResume {
  role: 'host' | 'guest';
  transport: Transport;
  code: string;
}

/**
 * The co-op lobby (GAME_DESIGN section 9b): host a room (a short code and a join link to share) or join one with a code.
 * Both players see each other and ready up; the host starts the run on their seed. Each brings their own save: their
 * installed cyberware goes along for their own character. After a run both come back here, still linked.
 */
export class LobbyScene extends Phaser.Scene {
  private root!: Phaser.GameObjects.Container;
  private scrim!: Phaser.GameObjects.Rectangle;
  private contentH = 0;
  private phase: Phase = 'choose';
  private role: 'host' | 'guest' = 'host';
  private code = '';
  private transport: Transport | null = null;
  /** Stops a room being opened or a join under way. */
  private cancelPending: (() => void) | null = null;
  private unlisten: (() => void)[] = [];
  private ready = false;
  private mateHere = false;
  private mateReady = false;
  private mateCyberware: string[] = [];
  private status = '';
  private statusColor = PINK;
  private dialog: RoomCodeDialog | null = null;

  constructor() {
    super('lobby');
  }

  /** `notice`: a message for the first screen (the teammate left while on the results screen). */
  create(data: { join?: string; resume?: LobbyResume; notice?: string }) {
    this.phase = 'choose';
    this.transport = null;
    this.cancelPending = null;
    this.unlisten = [];
    this.status = '';
    this.dialog = null;
    createParallax(this);
    this.scrim = this.add.rectangle(0, 0, 1, 1, 0x05060a, 0.6).setOrigin(0).setScrollFactor(0);
    this.root = this.add.container(0, 0).setScrollFactor(0);

    const kb = this.input.keyboard!;
    const key = (name: string, run: () => void) => kb.on(`keydown-${name}`, () => !this.dialog && run());
    key('H', () => this.phase === 'choose' && this.host());
    key('J', () => this.phase === 'choose' && this.askCode());
    key('R', () => this.phase === 'room' && this.mateHere && this.toggleReady());
    key('ENTER', () => this.phase === 'room' && this.startRun());
    key('C', () => this.code && this.role === 'host' && this.copyLink());
    key('ESC', () => this.leave());

    this.scale.on('resize', this.layout, this);
    this.events.once('shutdown', () => {
      this.scale.off('resize', this.layout, this);
      this.dialog?.close();
      this.cancelPending?.();
      for (const off of this.unlisten) off();
    });

    if (data?.resume) this.linked(data.resume.transport, data.resume.role, data.resume.code);
    else if (data?.join) this.join(data.join);
    else if (data?.notice) this.backToChoose(data.notice);
    else this.render();
  }

  private host() {
    this.phase = 'opening';
    this.role = 'host';
    this.say('');
    this.cancelPending = hostRoom({
      onOpen: (code) => {
        this.code = code;
        this.phase = 'room';
        this.render();
      },
      onGuest: (transport) => this.linked(transport, 'host', this.code),
      onError: (message) => this.backToChoose(message),
    });
    this.render();
  }

  private askCode() {
    this.dialog = new RoomCodeDialog(
      this,
      (code) => {
        this.dialog = null;
        this.join(code);
      },
      () => (this.dialog = null),
    );
  }

  private join(code: string) {
    this.phase = 'joining';
    this.role = 'guest';
    this.code = code;
    this.say('');
    this.cancelPending = joinRoom(code, {
      onOpen: (transport) => this.linked(transport, 'guest', code),
      onError: (message) => this.backToChoose(message),
    });
    this.render();
  }

  /** Linked to the teammate (new, or back from a run): say who we are and ask for their state. */
  private linked(transport: Transport, role: 'host' | 'guest', code: string) {
    this.transport = transport;
    this.role = role;
    this.code = code;
    this.phase = 'room';
    this.ready = false;
    this.mateHere = false;
    this.mateReady = false;
    this.unlisten.push(transport.listen((msg) => this.onMessage(msg)));
    this.unlisten.push(transport.onClose(() => this.lost()));
    this.sendState(true);
    this.render();
  }

  private onMessage(msg: NetMessage) {
    if (msg.type === 'lobby') {
      this.mateHere = true;
      this.mateReady = msg.ready;
      this.mateCyberware = msg.cyberware;
      if (msg.ask) this.sendState(false);
      this.render();
    } else if (msg.type === 'leave') {
      this.lost();
    } else if (msg.type === 'start' && this.role === 'guest') {
      this.go(msg.seed, msg.cyberware);
    }
  }

  private sendState(ask: boolean) {
    this.transport?.send({ type: 'lobby', cyberware: account.installed, ready: this.ready, ask });
  }

  private toggleReady() {
    this.ready = !this.ready;
    this.sendState(false);
    this.render();
  }

  private get canStart() {
    return this.role === 'host' && !!this.transport && this.ready && this.mateHere && this.mateReady;
  }

  /** Host: both are ready, so the run starts for both on the host's seed. */
  private startRun() {
    if (!this.canStart) return;
    const seed = pickSeed();
    this.transport!.send({ type: 'start', seed, cyberware: account.installed });
    this.go(seed, this.mateCyberware);
  }

  private go(seed: number, mateCyberware: string[]) {
    const net: NetRun = { role: this.role, transport: this.transport!, seed, mateCyberware, returnTo: 'lobby', code: this.code };
    this.scene.start('game', { net });
  }

  /** The teammate left or the link dropped. */
  private lost() {
    const wasHost = this.role === 'host';
    this.dropLink();
    this.backToChoose(wasHost ? 'Your teammate left. Host again for a new room.' : 'The host left the room.');
  }

  private dropLink() {
    for (const off of this.unlisten) off();
    this.unlisten = [];
    this.transport?.close();
    this.transport = null;
  }

  /** Esc or the leave button: out of the room (telling the teammate), or from the first screen back to the menu. */
  private leave() {
    if (this.phase === 'choose') {
      this.scene.start('menu');
      return;
    }
    this.transport?.send({ type: 'leave' });
    this.dropLink();
    this.cancelPending?.();
    this.cancelPending = null;
    this.code = '';
    this.backToChoose('');
  }

  private backToChoose(message: string) {
    this.cancelPending = null;
    this.phase = 'choose';
    this.code = '';
    this.say(message);
    this.render();
  }

  private say(message: string, color = PINK) {
    this.status = message;
    this.statusColor = color;
  }

  private async copyLink() {
    try {
      await navigator.clipboard.writeText(joinLink(this.code));
      this.say('Join link copied.', GREEN);
    } catch {
      this.say('Could not copy. Share the room code instead.');
    }
    this.render();
  }

  /** Rebuilds the screen for the current phase. */
  private render() {
    this.root.removeAll(true);
    let y = 0;
    const text = (s: string, color: string, size = 16, gapAfter = 8) => {
      const t = this.add
        .text(CONTENT_W / 2, y, s, { fontFamily: 'monospace', fontSize: `${size}px`, color, align: 'center', wordWrap: { width: CONTENT_W } })
        .setOrigin(0.5, 0)
        .setScrollFactor(0);
      this.root.add(t);
      y += t.height + gapAfter;
      return t;
    };
    const button = (label: string, color: string, run?: () => void) => {
      addButton(this, this.root, { x: 0, y, width: CONTENT_W, height: BUTTON_H, label, color, run });
      y += BUTTON_H + GAP;
    };

    text('CO-OP', CYAN, 48, 20);
    if (this.phase === 'choose') {
      text('Two players, one run. The host plays it out in their browser; the guest joins with a room code.', '#c8f7ff', 15, 20);
      button('[H] HOST A ROOM', CYAN, () => this.host());
      button('[J] JOIN A ROOM', CYAN, () => this.askCode());
      button('[ESC] BACK', DIM, () => this.leave());
    } else if (this.phase === 'opening' || this.phase === 'joining') {
      text(this.phase === 'opening' ? 'Opening a room...' : `Joining room ${this.code}...`, GOLD, 20, 20);
      button('[ESC] CANCEL', DIM, () => this.leave());
    } else {
      text('ROOM CODE', DIM, 14, 4);
      text(this.code, GOLD, 40, 6);
      if (this.role === 'host') {
        text(joinLink(this.code), DIM, 13, 10);
        button('[C] COPY JOIN LINK', CYAN, () => void this.copyLink());
      }
      const me = { ready: this.ready, cyberware: account.installed.length };
      const mate = this.mateHere ? { ready: this.mateReady, cyberware: this.mateCyberware.length } : null;
      const row = (slot: string, who: string, p: { ready: boolean; cyberware: number } | null) => {
        if (!p) return text(`${slot}  waiting for a player to join`, DIM, 16, 6);
        return text(`${slot}  ${who}  ${p.ready ? 'READY' : 'not ready'}  (${p.cyberware} cyberware)`, p.ready ? GREEN : '#c8f7ff', 16, 6);
      };
      y += 6;
      if (this.role === 'host') {
        row('P1 host ', 'you     ', me);
        row('P2 guest', 'teammate', mate);
      } else {
        row('P1 host ', 'teammate', mate);
        row('P2 guest', 'you     ', me);
      }
      y += 12;
      button(this.ready ? '[R] NOT READY' : '[R] READY', GREEN, this.mateHere ? () => this.toggleReady() : undefined);
      if (this.role === 'host') button('[ENTER] START RUN', GOLD, this.canStart ? () => this.startRun() : undefined);
      else text(this.ready && this.mateReady ? 'Waiting for the host to start the run.' : 'The host starts the run once both are ready.', DIM, 15, 12);
      button('[ESC] LEAVE ROOM', DIM, () => this.leave());
    }
    if (this.status) text(this.status, this.statusColor, 15, 0);
    this.contentH = y;
    this.layout();
  }

  /** Centres the lobby, shrinking it to fit small screens. */
  private layout() {
    const { width, height } = this.scale;
    this.scrim.setSize(width, height);
    const fit = Math.min(1, (width - SCREEN_MARGIN * 2) / CONTENT_W, (height - SCREEN_MARGIN * 2) / Math.max(1, this.contentH));
    this.root.setScale(fit).setPosition((width - CONTENT_W * fit) / 2, (height - this.contentH * fit) / 2);
  }
}
