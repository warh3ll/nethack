import Peer, { type DataConnection, type PeerError } from 'peerjs';
import { COOP } from '../data/balance';
import type { NetMessage } from './protocol';
import type { Transport } from './Transport';

/** Room code letters: no O/0, I/1 or other pairs that are easy to mix up when read out loud. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** The PeerJS id a room's host registers under. The prefix keeps our rooms apart from other games on the free server. */
const peerId = (code: string) => `nethack-coop-${code}`;

export function makeRoomCode() {
  return Array.from({ length: COOP.roomCodeLength }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
}

/** A typed code tidied up: upper case, anything a code can't contain (spaces, dashes, look-alikes) dropped. */
export function cleanRoomCode(text: string) {
  return text
    .toUpperCase()
    .split('')
    .filter((c) => ALPHABET.includes(c))
    .join('')
    .slice(0, COOP.roomCodeLength);
}

/** The link that opens the game straight into this room. */
export function joinLink(code: string) {
  return `${window.location.origin}${window.location.pathname}?join=${code}`;
}

/** The link to the other player over a PeerJS data connection (reliable and in order). */
export class PeerTransport implements Transport {
  private listeners = new Set<(msg: NetMessage) => void>();
  private closeListeners = new Set<() => void>();
  closed = false;
  /** When anything last came in (a ping at least every COOP.pingMs while the other side is there). */
  private lastHeard = performance.now();
  private keepalive: ReturnType<typeof setInterval>;

  constructor(
    private peer: Peer,
    private conn: DataConnection,
  ) {
    conn.on('data', (data) => {
      this.lastHeard = performance.now();
      const msg = data as NetMessage;
      if (msg.type === 'ping') this.send({ type: 'pong' });
      if (msg.type === 'ping' || msg.type === 'pong') return;
      for (const l of [...this.listeners]) l(msg);
    });
    conn.on('close', () => this.ended());
    conn.on('error', () => this.ended());
    // Closing or reloading the tab ends the link on purpose, so the other player is told at once.
    window.addEventListener('pagehide', this.onPageHide);
    // A link that just drops (lost Wi-Fi, a crashed tab) says nothing: pings keep a quiet link alive, so silence for
    // COOP.linkTimeoutMs means the other side is gone. A background tab's timers can slow to once a minute, but it
    // still answers the other side's pings (see Ping).
    this.keepalive = setInterval(() => {
      if (performance.now() - this.lastHeard > COOP.linkTimeoutMs) this.close();
      else this.send({ type: 'ping' });
    }, COOP.pingMs);
  }

  private onPageHide = () => this.close();

  send(msg: NetMessage) {
    if (!this.closed && this.conn.open) void this.conn.send(msg);
  }

  listen(listener: (msg: NetMessage) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onClose(listener: () => void) {
    this.closeListeners.add(listener);
    return () => {
      this.closeListeners.delete(listener);
    };
  }

  close() {
    if (this.closed) return;
    this.conn.close();
    this.ended();
  }

  private ended() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.keepalive);
    window.removeEventListener('pagehide', this.onPageHide);
    this.peer.destroy();
    for (const l of [...this.closeListeners]) l();
  }
}

/** Plain words for what went wrong, for the lobby. */
function describe(err: PeerError<string>) {
  switch (err.type) {
    case 'peer-unavailable':
      return 'No room with that code. Check the code, or ask the host for a new one.';
    case 'browser-incompatible':
      return 'This browser cannot do online co-op.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return 'Could not reach the co-op server. Check your connection and try again.';
    default:
      return `Connection failed (${err.type}).`;
  }
}

export interface HostHandlers {
  /** The room is open under this code. */
  onOpen(code: string): void;
  /** A player joined: the link to them. Only one guest at a time; others are turned away. */
  onGuest(transport: PeerTransport): void;
  onError(message: string): void;
}

/** Opens a room on the PeerJS server under a fresh code. Returns a function that closes it (not a guest already let in). */
export function hostRoom(h: HostHandlers): () => void {
  let peer: Peer | null = null;
  let guest: PeerTransport | null = null;
  let cancelled = false;

  const open = () => {
    const code = makeRoomCode();
    const p = new Peer(peerId(code), { debug: 0 });
    peer = p;
    p.on('open', () => !cancelled && h.onOpen(code));
    p.on('connection', (conn) => {
      if (guest || cancelled) {
        conn.on('open', () => conn.close());
        return;
      }
      conn.on('open', () => {
        if (guest || cancelled) return conn.close();
        guest = new PeerTransport(p, conn);
        guest.onClose(() => (guest = null));
        h.onGuest(guest);
      });
    });
    p.on('error', (err) => {
      if (cancelled) return;
      // Someone else has this code right now: try another one.
      if (err.type === 'unavailable-id') {
        p.destroy();
        return open();
      }
      // A guest that vanished mid-handshake is not the room's problem.
      if (err.type === 'peer-unavailable' || err.type === 'webrtc') return;
      h.onError(describe(err));
    });
  };
  open();

  return () => {
    cancelled = true;
    if (!guest) peer?.destroy();
  };
}

export interface JoinHandlers {
  onOpen(transport: PeerTransport): void;
  onError(message: string): void;
}

/** Joins the room with this code. Returns a function that gives up. */
export function joinRoom(code: string, h: JoinHandlers): () => void {
  const peer = new Peer({ debug: 0 });
  let done = false;
  const fail = (message: string) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    peer.destroy();
    h.onError(message);
  };
  const timer = setTimeout(() => fail('Could not reach the room. Check the code and try again.'), COOP.joinTimeoutMs);
  peer.on('open', () => {
    const conn = peer.connect(peerId(code), { reliable: true, serialization: 'binary' });
    conn.on('open', () => {
      if (done) return conn.close();
      done = true;
      clearTimeout(timer);
      h.onOpen(new PeerTransport(peer, conn));
    });
  });
  peer.on('error', (err) => fail(describe(err)));
  return () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    peer.destroy();
  };
}
