import type Phaser from 'phaser';
import type { DefensiveMatrixFx } from '../effects/DefensiveMatrixFx';
import type { CombatDrone } from '../entities/CombatDrone';
import type { EmpShock } from '../entities/EmpShock';
import type { Player } from '../entities/Player';
import type { Rootkit } from '../entities/Rootkit';
import type { SynapticOverload } from '../entities/SynapticOverload';
import type { Virus } from '../entities/Virus';
import type { Weapon } from '../entities/Weapon';
import type { Discharge } from './Discharge';
import type { KeyboardInput } from './PlayerInput';
import type { Progression } from './Progression';

/** The runtime object of one damage skill. */
export type Skill = Weapon | Virus | SynapticOverload | EmpShock | Rootkit | CombatDrone;

/**
 * One player in a run: their character, level, skills and the cyberware that acts on its own.
 * A solo run has one; a co-op run has one per player (GAME_DESIGN section 9b). Everything that measures
 * from "the player" (enemy targeting, spawning, pickups) works over the list of these.
 */
export class RunPlayer {
  /** Damage skills, in the order they were learnt. */
  weapons: Skill[] = [];
  /** Auxilliary Discharge Plates, if installed. */
  discharge: Discharge | null = null;
  /** Faint ring showing the Proximity Sensors zone, if installed. */
  slowRing: Phaser.GameObjects.Graphics | null = null;
  kills = 0;
  /** Game time of this player's next swarm spawn: every player has their own stream. */
  nextSpawnAt = 0;

  constructor(
    readonly player: Player,
    readonly progression: Progression,
    readonly matrixFx: DefensiveMatrixFx,
    /** Where this player's movement comes from. */
    readonly input: KeyboardInput,
  ) {}

  get index() {
    return this.player.index;
  }

  get stats() {
    return this.progression.stats;
  }

  get alive() {
    return !this.player.isDead;
  }
}
