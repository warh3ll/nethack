import type Phaser from 'phaser';
import { COOP } from '../data/balance';
import { BULLET_FIRED } from '../entities/Bullet';
import type { CreditChip } from '../entities/CreditChip';
import { ENEMY_DAMAGED, type Enemy } from '../entities/Enemy';
import { ENEMY_BULLET_FIRED } from '../entities/EnemyBullet';
import { PLAYER_HEALED } from '../entities/Player';
import type { RunPlayer } from '../systems/RunPlayer';
import type { NetworkControls } from './NetworkControls';
import { packChips, packEnemies, playerNet } from './pack';
import { NET_FX, type NetEvent, type NetFx, type Snapshot } from './protocol';
import type { Transport } from './Transport';
import type { Upgrade } from '../systems/Progression';

/** What the host's scene hands over for the updates. */
export interface HostWorld {
  scene: Phaser.Scene;
  /** Every player, in index order. */
  players: RunPlayer[];
  enemies: Phaser.Physics.Arcade.Group;
  chips: Phaser.GameObjects.Group;
  /** The guest chose an upgrade on their own screen (GAME_DESIGN section 9b, no pause). */
  guestPick: (upgrade: Upgrade) => void;
  /** The rest of the run's state, read at each update. */
  state: () => Pick<Snapshot, 'clock' | 'credits' | 'blueprints' | 'frozen' | 'objectives' | 'atms' | 'factories' | 'flashes'>;
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * The host's side of a co-op run (GAME_DESIGN section 9b): sends the world to the guest COOP.snapshotsPerSecond times a
 * second, with everything that happened since the last update (shots, damage, heals, effects), and feeds the guest's
 * commands into their character's controls as they arrive.
 */
export class HostSync {
  /** Real time since the run began (ms): the guest lines the updates up by it. */
  private clock = 0;
  private sinceSend = 0;
  private events: NetEvent[] = [];
  /** HP regenerates a little every frame, so heals are summed per player and source until the next update. */
  private heals = new Map<string, number>();
  /** The run is over: the update telling the guest so goes out, then no more. */
  private ending = false;
  private done = false;

  constructor(
    private transport: Transport,
    private world: HostWorld,
    guest: NetworkControls,
  ) {
    const ev = world.scene.events;
    const onFx = (fx: NetFx) => {
      this.events.push(fx);
      if (fx[0] === 'end') this.ending = true;
    };
    const onBullet = (x: number, y: number, angle: number, speed: number, pierce: number, range: number, texture: string, skillId: string, owner: number) =>
      this.events.push(['b', round(x), round(y), angle, speed, pierce, range, texture, skillId, owner]);
    const onEnemyBullet = (x: number, y: number, angle: number, speed: number, range: number) => this.events.push(['eb', round(x), round(y), angle, speed, range]);
    const onDamage = (e: Enemy, amount: number, skillId: string, dealt: number, show: boolean, by: number, flash: boolean) =>
      this.events.push(['d', e.netId, round(amount), skillId, round(dealt), show, by, !!flash]);
    const onHeal = (amount: number, sourceId: string, index: number) => {
      const key = `${index}|${sourceId}`;
      this.heals.set(key, (this.heals.get(key) ?? 0) + amount);
    };
    ev.on(NET_FX, onFx);
    ev.on(BULLET_FIRED, onBullet);
    ev.on(ENEMY_BULLET_FIRED, onEnemyBullet);
    ev.on(ENEMY_DAMAGED, onDamage);
    ev.on(PLAYER_HEALED, onHeal);
    const stopListening = transport.listen((msg) => {
      if (msg.type === 'input') guest.receive(msg);
      else if (msg.type === 'pick') world.guestPick(msg.upgrade);
    });
    ev.once('shutdown', () => {
      ev.off(NET_FX, onFx);
      ev.off(BULLET_FIRED, onBullet);
      ev.off(ENEMY_BULLET_FIRED, onEnemyBullet);
      ev.off(ENEMY_DAMAGED, onDamage);
      ev.off(PLAYER_HEALED, onHeal);
      stopListening();
    });
  }

  /** Every frame, with real time (also while the host's world is stopped, so the guest sees that). */
  update(deltaMs: number) {
    if (this.done) return;
    this.clock += deltaMs;
    this.sinceSend += deltaMs;
    const every = 1000 / COOP.snapshotsPerSecond;
    if (this.sinceSend < every) return;
    this.sinceSend %= every;
    for (const [key, amount] of this.heals) {
      const [index, sourceId] = key.split('|');
      this.events.push(['h', amount, sourceId, Number(index)]);
    }
    this.heals.clear();
    const snap: Snapshot = {
      type: 'snap',
      t: this.clock,
      ...this.world.state(),
      players: this.world.players.map(playerNet),
      enemies: packEnemies(this.world.enemies.getChildren() as Enemy[]),
      chips: packChips(this.world.chips.getChildren() as CreditChip[]),
      events: this.events,
    };
    this.events = [];
    this.transport.send(snap);
    this.done = this.ending;
  }
}
