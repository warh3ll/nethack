import type { NetMessage } from './protocol';

/** A two-way link between the host and the guest. Messages arrive in order and are never lost. */
export interface Transport {
  send(msg: NetMessage): void;
  /** Calls `listener` for every message from the other side. Returns a function that stops listening. */
  listen(listener: (msg: NetMessage) => void): () => void;
}

/**
 * Dev only: two tabs of the same browser on one machine, linked by a BroadcastChannel. Each message says which side
 * sent it, so a tab never acts on a message from its own side (a second host tab, say).
 * PeerJS takes its place for play over the internet (docs/PLAN.md, K step 4).
 */
export class BroadcastTransport implements Transport {
  private channel = new BroadcastChannel('nethack-dev-coop');
  private listeners = new Set<(msg: NetMessage) => void>();

  constructor(private side: 'host' | 'guest') {
    this.channel.onmessage = (ev: MessageEvent<{ from: string; msg: NetMessage }>) => {
      if (ev.data.from === this.side) return;
      for (const l of [...this.listeners]) l(ev.data.msg);
    };
  }

  send(msg: NetMessage) {
    this.channel.postMessage({ from: this.side, msg });
  }

  listen(listener: (msg: NetMessage) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
