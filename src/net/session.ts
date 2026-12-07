import type Phaser from 'phaser';
import { account } from '../systems/Account';
import { pickSeed } from '../systems/City';
import { BroadcastTransport, type Transport } from './Transport';

/** What GameScene needs to play a co-op run: which side this screen is, the link, the seed and the teammate's cyberware. */
export interface NetRun {
  role: 'host' | 'guest';
  transport: Transport;
  seed: number;
  /** The other player's installed cyberware (it acts on their character). */
  mateCyberware: string[];
  /** Where both go after the results screen: back to the lobby with the link kept, or (dev tabs) to the menu. */
  returnTo: 'lobby' | 'menu';
  /** The room code, shown again in the lobby after a run ('' for dev tabs). */
  code: string;
}

/** One transport per page: the BroadcastChannel stays open between runs. */
let devTransport: BroadcastTransport | null = null;

/** Dev builds only: `?net=host` or `?net=guest` in the URL plays co-op between two tabs (see startDevLobby). */
export function devNetRole(): 'host' | 'guest' | null {
  if (!import.meta.env.DEV) return null;
  const role = new URLSearchParams(window.location.search).get('net');
  return role === 'host' || role === 'guest' ? role : null;
}

/**
 * Dev builds only, for testing without the internet (the real lobby is LobbyScene): the guest tab says hello until the host tab answers with the
 * seed, then both start the run. Called from the menu; it happens again every time both are back in the menu.
 * `onStatus` shows what it is waiting for.
 */
export function startDevLobby(scene: Phaser.Scene, role: 'host' | 'guest', onStatus: (text: string) => void) {
  devTransport ??= new BroadcastTransport(role);
  const transport = devTransport;
  let helloTimer: ReturnType<typeof setInterval> | null = null;

  const stop = transport.listen((msg) => {
    if (role === 'host' && msg.type === 'hello') {
      const seed = pickSeed();
      transport.send({ type: 'start', seed, cyberware: account.installed });
      cleanup();
      scene.scene.start('game', { net: { role, transport, seed, mateCyberware: msg.cyberware, returnTo: 'menu', code: '' } satisfies NetRun });
    } else if (role === 'guest' && msg.type === 'start') {
      cleanup();
      scene.scene.start('game', { net: { role, transport, seed: msg.seed, mateCyberware: msg.cyberware, returnTo: 'menu', code: '' } satisfies NetRun });
    }
  });

  if (role === 'guest') {
    const hello = () => transport.send({ type: 'hello', cyberware: account.installed });
    hello();
    helloTimer = setInterval(hello, 500);
    onStatus('CO-OP GUEST: waiting for the host tab');
  } else {
    onStatus('CO-OP HOST: waiting for a guest tab (?net=guest)');
  }

  function cleanup() {
    stop();
    if (helloTimer) clearInterval(helloTimer);
    helloTimer = null;
  }
  scene.events.once('shutdown', cleanup);
}
