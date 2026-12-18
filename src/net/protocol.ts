import type Phaser from 'phaser';
import type { PlayerCommands } from '../systems/PlayerInput';
import type { Upgrade } from '../systems/Progression';

/**
 * Everything the host and the guest say to each other (GAME_DESIGN section 9b). Plain data, so any transport can
 * carry it: PeerJS over the internet, or the dev BroadcastChannel between two tabs.
 */
export type NetMessage = Hello | LobbyState | Leave | Start | Again | Away | Ping | GuestInput | GuestPick | Snapshot;

/**
 * Either way, in the lobby: this player's installed cyberware and whether they are ready. Sent on entering the lobby
 * (with `ask`, so the other side answers with theirs) and whenever ready changes.
 */
export interface LobbyState {
  type: 'lobby';
  cyberware: string[];
  ready: boolean;
  ask: boolean;
}

/** Either way: this player left the lobby on purpose. */
export interface Leave {
  type: 'leave';
}

/** Dev tabs only (session.ts), guest → host: I'm here, with my installed cyberware. Repeated until the run starts. */
export interface Hello {
  type: 'hello';
  cyberware: string[];
}

/** Host → guest: the run starts on this seed; the host's installed cyberware comes along for the guest's copy of them. */
export interface Start {
  type: 'start';
  seed: number;
  cyberware: string[];
}

/**
 * Either way, on the results screen: this player pressed new run. Once both have, the host sends `start` and the next
 * run begins straight away (heading for the lobby instead sends that lobby's `lobby` message, which takes the other along).
 */
export interface Again {
  type: 'again';
}

/**
 * Either way, during a run: this player's tab went to the background (or came back). A hidden tab's game stops, so
 * when it is the host's, the whole run waits for them; the other screen says why.
 */
export interface Away {
  type: 'away';
  away: boolean;
}

/**
 * Either way, every COOP.pingMs (PeerJS only): keeps a quiet link alive, so one that has dropped can be told apart.
 * Each ping is answered with a pong, so a background tab whose timers have slowed right down is still heard.
 */
export interface Ping {
  type: 'ping' | 'pong';
}

/** Guest → host, every frame: the guest's commands, and where the guest's character is (the guest moves it). */
export interface GuestInput extends PlayerCommands {
  type: 'input';
  x: number;
  y: number;
}

/**
 * Guest → host: the guest chose an upgrade on their own screen (a level-up or a cache they took). The host applies it to
 * the guest's character; skips and discards send nothing.
 */
export interface GuestPick {
  type: 'pick';
  upgrade: Upgrade;
}

/** One player as the guest needs to draw them and fill in the HUD. */
export interface PlayerNet {
  x: number;
  y: number;
  hp: number;
  shield: number;
  /** The animation playing (texture key of the sheet), and whether a dash is under way (for its trail). */
  anim: string;
  dash: boolean;
  level: number;
  xp: number;
  kills: number;
  /** Downed: how far a teammate's revive has got (ms, of COOP.reviveMs). */
  revive: number;
  /** Lasting skill visuals by skill id: the drone's spot and reload, the synaptic hack's target and progress. */
  skills: Record<string, number[]>;
}

/** Host → guest, COOP.snapshotsPerSecond times a second: the state of the world and what happened since the last one. */
export interface Snapshot {
  type: 'snap';
  /** Host clock (ms of real time since the run began). */
  t: number;
  /** Run clock (ms). */
  clock: number;
  credits: number;
  blueprints: string[];
  /** The host's world is stopped (pause screen, level-up picker, death). */
  frozen: boolean;
  players: PlayerNet[];
  /** Packed with packEnemies. */
  enemies: ArrayBuffer;
  /** Credit chips: id, x, y, one after another. */
  chips: number[];
  objectives: ObjectivesNet;
  atms: number[][];
  factories: number[];
  /** Spawn points flashing: spawn point index, progress (0..1), flash length (ms), one after another. */
  flashes: number[];
  events: NetEvent[];
}

export interface ObjectivesNet {
  entries: EntryNet[];
  poles: { hack: unknown[]; typist: number }[];
  /** Each player's engaged hack server (entry index), or -1. */
  engaged: number[];
  /** The pole that revealed the map, or -1 while none has. */
  revealed: number;
  counting: boolean;
  countdownMs: number;
}

export interface EntryNet {
  done: boolean;
  hack: unknown[] | null;
  connect: unknown[] | null;
  /** Player index, or -1. */
  typist: number;
  carrier: number;
  /** Parts destroyed and total, for the objective panel. */
  count: { down: number; total: number } | null;
  /** Steal secrets: the secrets lie on the ground waiting to be picked up. */
  secrets: boolean;
}

/**
 * Something that happened on the host, for the guest to play back. Bullets are fired again on the guest and fly on
 * their own; damage, heals and effects are shown as they come.
 */
export type NetEvent =
  /** Player bullet: x, y, angle, speed, pierce, range, texture, skill id, owner. */
  | ['b', number, number, number, number, number, number, string, string, number]
  /** Enemy bullet: x, y, angle, speed, range. */
  | ['eb', number, number, number, number, number]
  /** Damage to an enemy: enemy id, amount, skill id, dealt, show number, player index, flash. */
  | ['d', number, number, string, number, boolean, number, boolean]
  /** A player healed: amount, source id, player index. */
  | ['h', number, string, number]
  | NetFx;

/** Effects sent through the scene's NET_FX event, by whoever plays them on the host (skills, objectives, the scene). */
export type NetFx =
  | ['emp', number, string, number]
  | ['syn', number, string, number, number, number]
  | ['rkFlash', number, string, number, number]
  | ['rkSmoke', number, string, number, number]
  | ['rkBoom', number, string, number, number, number]
  | ['virus', number, string, number, number, number]
  | ['zap', number, number[]]
  | ['spike', number, number, number]
  | ['hit', number]
  | ['lvl', number, number]
  | ['upg', number, Upgrade]
  | ['horde', number, number]
  | ['cache', number]
  | ['wriggle', number]
  | ['srvErr', number]
  | ['poleErr', number]
  | ['atmCredit', number]
  /** A downed player was raised: their index. */
  | ['revive', number]
  /** The run is over: won, extraction bonus, the team's credits in the end (bonus included). */
  | ['end', boolean, number, number];

/** Scene event the host listens to for effects: emitted with one NetFx. Nothing listens in solo play. */
export const NET_FX = 'net-fx';

/** Shortcut for emitting a NetFx on a scene. */
export function emitFx(scene: Phaser.Scene, fx: NetFx) {
  scene.events.emit(NET_FX, fx);
}
