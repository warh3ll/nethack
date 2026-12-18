import Phaser from 'phaser';
import { COOP, CREDITS, DENSITY, ENEMY_SCALING, HORDES, LEVELING, SPAWN_POINTS, SPAWNING, STARTING_SKILL, TOUCH_PROMPT } from '../data/balance';
import { HACK } from '../data/objectives';
import { SKILLS } from '../data/skills';
import { playLevelUpFx } from '../effects/levelUpFx';
import { Bullet } from '../entities/Bullet';
import { DataCache } from '../entities/DataCache';
import { account } from '../systems/Account';
import { pickCachePositions } from '../systems/Caches';
import { Atms, pickAtmPositions } from '../systems/Atms';
import { generateCity, pickSeed } from '../systems/City';
import { Navigation } from '../systems/Navigation';
import { pickSpawnPoints } from '../systems/SpawnPoints';
import { densityTargetAt, exitGroupAt, Spawner, spawnsPerSecond } from '../systems/Spawner';
import { Factories } from '../systems/Factories';
import { generateRunObjectives, objectivePoints } from '../systems/RunObjectives';
import { CreditChip } from '../entities/CreditChip';
import { PATCH_UP, RunStats } from '../systems/RunStats';
import { DamageNumbers } from '../effects/DamageNumbers';
import { DefensiveMatrixFx } from '../effects/DefensiveMatrixFx';
import { Enemy, ENEMY_KILLED, SHOT_RADIUS } from '../entities/Enemy';
import { EnemyBullet } from '../entities/EnemyBullet';
import { createMap } from '../entities/MapWall';
import { createCityProps } from '../entities/CityProps';
import { createSubwayEntrance } from '../entities/SubwayEntrance';
import { enableLighting } from '../systems/Lighting';
import { Shadows } from '../systems/Shadows';
import { createParallax } from '../entities/Parallax';
import { Player } from '../entities/Player';
import { Virus } from '../entities/Virus';
import { SynapticOverload } from '../entities/SynapticOverload';
import { EmpShock } from '../entities/EmpShock';
import { Rootkit } from '../entities/Rootkit';
import { CombatDrone } from '../entities/CombatDrone';
import { Weapon } from '../entities/Weapon';
import { Objectives } from '../systems/Objectives';
import { Progression, type Upgrade } from '../systems/Progression';
import { addButton } from '../ui/Button';
import { CachePicker } from '../ui/CachePicker';
import { ChoiceIndicator } from '../ui/ChoiceIndicator';
import { ReviveRings } from '../effects/ReviveRings';
import { LevelUpPicker } from '../ui/LevelUpPicker';
import { ObjectiveMarker } from '../ui/ObjectiveMarker';
import { ObjectivePanel } from '../ui/ObjectivePanel';
import { ResultsScreen } from '../ui/ResultsScreen';
import { Minimap } from '../ui/Minimap';
import { SkillBar } from '../ui/SkillBar';
import { HordeAlert } from '../ui/HordeAlert';
import { TouchJoystick } from '../ui/TouchJoystick';
import { TouchInteract, type TouchTarget } from '../ui/TouchInteract';
import { TouchPromptPanel } from '../ui/TouchPromptPanel';
import { watchTouchMode } from '../ui/touchMode';
import { CYBERWARE, CYBER_FX } from '../data/cyberware';
import { Discharge } from '../systems/Discharge';
import { DevSecondControls, idleCommands, LocalControls, type Actor, type TypedInput } from '../systems/PlayerInput';
import type { SpawnPoint } from '../systems/SpawnPoints';
import type { PromptInput } from '../ui/TouchPromptPanel';
import { GuestSync } from '../net/GuestSync';
import { HostSync } from '../net/HostSync';
import { NetworkControls } from '../net/NetworkControls';
import { emitFx } from '../net/protocol';
import type { NetRun } from '../net/session';
import { RunPlayer, type Skill } from '../systems/RunPlayer';
import { canFullscreen, toggleFullscreen } from '../ui/fullscreen';

/** Ignore taps this long after the game-over screen appears, so a thumb still steering doesn't skip it. */
const RESTART_ARM_DELAY_MS = 800;
/** How long the "P2 LEFT THE RUN" line stays up on the host's screen. */
const LEFT_NOTICE_MS = 5000;

/** A co-op choice waiting for its player. An offer put off with Tab is kept, so reopening it is no free reroll. */
type Choice = { kind: 'level'; level: number; offer?: { upgrades: Upgrade[]; rerollsLeft: number } } | { kind: 'cache'; contents?: Upgrade };

export class GameScene extends Phaser.Scene {
  /** Everyone in the run: one in solo, two in co-op (GAME_DESIGN section 9b). */
  private players: RunPlayer[] = [];
  /** The player this screen belongs to: the camera, HUD, objectives and level-up picker are theirs. */
  private me!: RunPlayer;
  private dying = false;
  private enemies!: Phaser.Physics.Arcade.Group;
  /** Most live enemies at once: SPAWNING.maxEnemies, times COOP.swarmMultiplier in a two-player run. */
  private enemyCap = SPAWNING.maxEnemies;
  private bullets!: Phaser.Physics.Arcade.Group;
  private enemyBullets!: Phaser.Physics.Arcade.Group;
  private chips!: Phaser.GameObjects.Group;
  /** The streets as enemies see them: blocked tiles and the flow field towards the player. */
  private nav!: Navigation;
  private spawner!: Spawner;
  private factories!: Factories;
  private shadows!: Shadows;
  /** Shown on the pause screen, so a map can be replayed with ?seed= in the URL. */
  private citySeed = 0;
  private caches: DataCache[] = [];
  private atms!: Atms;
  private hud!: Phaser.GameObjects.Text;
  private clockText!: Phaser.GameObjects.Text;
  private runStats!: RunStats;
  private enemyBars!: Phaser.GameObjects.Graphics;
  private hpBar!: Phaser.GameObjects.Graphics;
  private hpText!: Phaser.GameObjects.Text;
  private xpBar!: Phaser.GameObjects.Graphics;
  private skillBar!: SkillBar;
  /** Only exists once the camera pole has been hacked. */
  private minimap: Minimap | null = null;
  private objectives!: Objectives;
  private objectivePanel!: ObjectivePanel;
  private objectiveMarker!: ObjectiveMarker;
  private joystick!: TouchJoystick;
  /** Touch play: tapping and holding objects, and the panel for hack prompts (GAME_DESIGN section 8b). */
  private touch!: TouchInteract;
  private promptPanel!: TouchPromptPanel;
  private cacheTouch = new Map<DataCache, TouchTarget>();
  private pauseButton!: Phaser.GameObjects.Container;

  private elapsedMs = 0;
  /** Index of the next horde in HORDES.waves. */
  private nextHorde = 0;
  /** Game time of the next target-density check (DENSITY). */
  private nextDensityAt = 0;
  private hordeAlert!: HordeAlert;
  /** Scaled game clock (ms): runs slower than real time during hack typing. */
  private gameTime = 0;
  private appliedScale = 1;
  /** Credits picked up this run. */
  private credits = 0;
  private gameOver = false;
  private paused = false;
  private pauseOverlay?: Phaser.GameObjects.Container;
  /** Cyberware blueprints found this run; banked with the credits when the run ends. */
  private blueprints: string[] = [];
  /** Optic Nerve HUD needle (null when not installed). */
  private poiMarker: ObjectiveMarker | null = null;
  /** Co-op: needle to the teammate while they are off screen. */
  private teammateMarker: ObjectiveMarker | null = null;
  /** True while the pause screen asks whether to give up the run. */
  private confirmingQuit = false;
  /**
   * True while a level-up or cache picker is open. Solo: from the level-up burst until the last pending upgrade is
   * picked, and the run is frozen meanwhile. Co-op: the world runs on, and this player stands still.
   */
  private levelingUp = false;
  private pendingLevelUps = 0;
  /** Co-op (GAME_DESIGN section 9b, no pause): level-ups and cache choices waiting for this screen's player, opened with Tab. */
  private choices: Choice[] = [];
  /** Co-op: the highest level that has had its choice queued. */
  private levelsQueued = 1;
  private choiceIndicator: ChoiceIndicator | null = null;
  /** Co-op: revive rings around downed players, and the line saying who is down. */
  private reviveRings!: ReviveRings;
  private downText!: Phaser.GameObjects.Text;
  /** Co-op: the open picker, closed if the run ends under it (nothing stops for it). */
  private picker: { destroy(): void } | null = null;
  /** Co-op (GAME_DESIGN section 9b): which side this screen is and the link to the other one; null in solo play. */
  private net: NetRun | null = null;
  private hostSync: HostSync | null = null;
  private guestSync: GuestSync | null = null;
  /** Co-op guest: the host's world is stopped (their pause screen, level-up picker or death). */
  private hostFrozen = false;
  /** Co-op: the teammate's tab is in the background (their game stops; when it's the host's, the run waits for them). */
  private mateAway = false;
  /** Co-op: the teammate left mid-run (their link closed or dropped); game time when it happened. */
  private mateGone = false;
  private mateGoneAt = 0;
  private spawnPoints: SpawnPoint[] = [];
  /** Every cache the run started with, in order: co-op names a cache by its place in this list. */
  private allCaches: DataCache[] = [];

  constructor() {
    super('game');
  }

  /** This screen's player character. */
  private get player(): Player {
    return this.me.player;
  }

  /** This screen's player's level, XP, skills and stats. */
  private get progression(): Progression {
    return this.me.progression;
  }

  /**
   * Solo rules (pause, slow motion while typing): solo, and a co-op host whose guest has left. Otherwise nothing stops
   * or slows the run (GAME_DESIGN section 9b).
   */
  private get soloRules() {
    return !this.net || this.mateGone;
  }

  /** Solo: the pause screen and pickers stop the run. Co-op: nothing does. */
  private get worldStopped() {
    return this.soloRules && (this.paused || this.levelingUp);
  }

  /** Co-op guest: the host's world isn't moving (stopped, or their tab is in the background). */
  private get hostStill() {
    return !!this.guestSync && (this.hostFrozen || this.mateAway);
  }

  /** False while input is ignored: paused, level-up picker, game over, or (co-op guest) the host's world stopped. */
  private acceptingInput() {
    return !this.gameOver && !this.paused && !this.levelingUp && !this.hostStill;
  }

  init(data?: { net?: NetRun }) {
    this.net = data?.net ?? null;
  }

  private alivePlayers(): RunPlayer[] {
    return this.players.filter((p) => p.alive);
  }

  create() {
    this.elapsedMs = 0;
    this.nextHorde = 0;
    this.nextDensityAt = 0;
    this.gameTime = 0;
    this.appliedScale = 0; // forces the first update to set the time scale
    this.credits = 0;
    this.blueprints = [];
    this.gameOver = false;
    this.dying = false;
    this.levelingUp = false;
    this.pendingLevelUps = 0;
    this.choices = [];
    this.levelsQueued = 1;
    this.picker = null;
    this.minimap = null;
    this.hostSync = null;
    this.guestSync = null;
    this.hostFrozen = false;
    this.mateAway = false;
    this.mateGone = false;
    const guest = this.net?.role === 'guest';

    createParallax(this);
    this.citySeed = this.net?.seed ?? pickSeed();
    const city = generateCity(this.citySeed);
    enableLighting(this);
    createMap(this, city);
    this.nav = new Navigation(city);
    const objectiveDefs = generateRunObjectives(city);

    // Dev builds only: ?p2 in the URL adds a local second player (IJKL to move, U to dash, O to interact) to test co-op rules with.
    const devSecondPlayer = !this.net && import.meta.env.DEV && new URLSearchParams(window.location.search).has('p2');
    // A two-player run has a bigger enemy cap (COOP.swarmMultiplier).
    this.enemyCap = Math.round(SPAWNING.maxEnemies * (this.net || devSecondPlayer ? COOP.swarmMultiplier : 1));

    // Object pools: everything is created up front-ish and reused, never destroyed mid-run.
    this.enemies = this.physics.add.group({ classType: Enemy, maxSize: this.enemyCap });
    this.bullets = this.physics.add.group({ classType: Bullet, maxSize: 300, runChildUpdate: true });

    this.enemyBullets = this.physics.add.group({ classType: EnemyBullet, maxSize: 60, runChildUpdate: true });

    // Drops are rare, so the pool needs no cap.
    this.chips = this.add.group({ classType: CreditChip });
    // Every enemy death (bullets, Virus, anything) may drop a chip, wherever it died.
    const dropChip = (e: Enemy) => {
      if (Math.random() >= e.stats.creditChance) return;
      const chip = this.chips.get(e.x, e.y) as CreditChip | null;
      chip?.drop(e.x, e.y, e.stats.credits);
    };
    this.events.on(ENEMY_KILLED, dropChip);
    this.events.once('shutdown', () => this.events.off(ENEMY_KILLED, dropChip));

    // Data caches: scattered on the map. Not objectives, so the compass and marker ignore them.
    this.caches.forEach((c) => c.destroy());
    this.caches = pickCachePositions(city, objectivePoints(objectiveDefs)).map((p) => new DataCache(this, p.x, p.y));
    this.allCaches = [...this.caches];
    watchTouchMode(this);
    this.touch = new TouchInteract(this);
    this.cacheTouch.clear();
    // Tapping a cache is interact for this screen's player; E comes in through each player's commands (see update).
    for (const c of this.caches) this.cacheTouch.set(c, this.touch.tap(c.x, c.y, () => this.reachableCache(this.player) === c, () => this.me.controls.pressInteract()));

    // Co-op: player 0 is always the host and player 1 the guest, on both screens. Each brings their own cyberware.
    const { x: sx, y: sy } = city.start;
    const mate = this.net?.mateCyberware ?? [];
    if (this.net?.role === 'host') {
      this.players = [this.createRunPlayer(0, sx, sy, 'local', account.installed), this.createRunPlayer(1, sx + 60, sy, 'network', mate)];
    } else if (guest) {
      this.players = [this.createRunPlayer(0, sx, sy, 'network', mate), this.createRunPlayer(1, sx + 60, sy, 'local', account.installed)];
      // HP and shields are the host's to decide.
      for (const rp of this.players) rp.player.mirrored = true;
    } else {
      this.players = [this.createRunPlayer(0, sx, sy, 'local', account.installed)];
      if (devSecondPlayer) this.players.push(this.createRunPlayer(1, sx + 60, sy, 'dev2', account.installed));
    }
    this.me = this.players[guest ? 1 : 0];
    this.shadows = new Shadows(this, this.players.map((p) => p.player), this.enemies);
    this.cameras.main.startFollow(this.player, true, 0.12, 0.12);
    this.cameras.main.setFollowOffset(0, 0);
    // Draw sprites on whole pixels so a moving pixel-art sprite does not shimmer or blur between pixel positions.
    this.cameras.main.roundPixels = true;

    if (guest) this.addGuestOverlaps();
    else this.addOverlaps();
    // Buildings are solid for everyone who walks: after every physics step, anything overlapping one is pushed out.
    // They stop bullets too, the player's and the enemies' alike.
    // A co-op guest only moves their own character: the rest stands where the host's updates put it.
    const solidBuildings = () => {
      for (const rp of guest ? [this.me] : this.players) this.nav.pushOut(rp.player.body as Phaser.Physics.Arcade.Body);
      if (!guest) for (const e of this.enemies.getChildren() as Enemy[]) if (e.active && !e.stats.stationary) this.nav.pushOut(e.body as Phaser.Physics.Arcade.Body);
      for (const b of this.bullets.getChildren() as Bullet[]) if (b.active && this.nav.solidAt(b.x, b.y)) b.kill();
      for (const b of this.enemyBullets.getChildren() as EnemyBullet[]) if (b.active && this.nav.solidAt(b.x, b.y)) b.kill();
    };
    // The world is cleared on shutdown before scene listeners run, so the listener is removed from the one it was added to.
    const world = this.physics.world;
    world.on('worldstep', solidBuildings);
    this.events.once('shutdown', () => world.off('worldstep', solidBuildings));

    this.enemyBars = this.add.graphics().setDepth(6);
    new DamageNumbers(this);
    this.runStats = new RunStats(this, this.me.index);
    this.hpBar = this.add.graphics().setScrollFactor(0).setDepth(100);
    this.hpText = this.add
      .text(16 + 220 + 8, 12, '', { fontFamily: 'monospace', fontSize: '14px', color: '#c8f7ff', stroke: '#05060a', strokeThickness: 3 })
      .setScrollFactor(0)
      .setDepth(100);
    this.xpBar = this.add.graphics().setScrollFactor(0).setDepth(100);
    this.hud = this.add
      // Wraps on narrow (phone) screens instead of running under the pause button.
      .text(16, 40, '', { fontFamily: 'monospace', fontSize: '16px', color: '#c8f7ff', wordWrap: { width: this.scale.width - 80 } })
      .setScrollFactor(0)
      .setDepth(100);

    // Run clock, always visible, top centre.
    this.clockText = this.add
      .text(this.scale.width / 2, 12, '0:00', { fontFamily: 'monospace', fontSize: '28px', color: '#ffffff', stroke: '#05060a', strokeThickness: 4 })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(100);
    this.placeClock(this.scale.width);

    this.downText = this.add
      .text(this.scale.width / 2, 0, '', { fontFamily: 'monospace', fontSize: '20px', color: '#5fe08a', align: 'center', stroke: '#05060a', strokeThickness: 4 })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(100);
    this.reviveRings = new ReviveRings(this);
    this.skillBar = new SkillBar(this, this.progression);
    this.hordeAlert = new HordeAlert(this);

    this.objectives = new Objectives(
      this,
      this.player,
      () => this.acceptingInput(),
      () => this.endRun(true),
      () => {
        this.minimap = new Minimap(
          this,
          this.player,
          this.skillBar,
          () => this.objectives.mapPoints,
          () => this.caches,
          city.exit,
          () => this.objectives.isComplete,
          city,
          () => this.factories.buildings,
          () => this.players.filter((p) => p !== this.me && !p.gone).map((p) => p.player),
        );
      },
      city,
      objectiveDefs,
      this.caches,
      (x, y, type, hp) => {
        if (guest) return null; // the guest's enemies all come from the host
        const enemy = this.enemies.get() as Enemy | null;
        enemy?.spawn(x, y, type, hp);
        return enemy;
      },
      this.touch,
      () => this.me.controls.pressInteract(),
    );
    this.promptPanel = new TouchPromptPanel(this, guest ? this.remotePromptInput() : this.objectives);
    const spawnPoints = pickSpawnPoints(city, [...objectivePoints(objectiveDefs), ...this.caches, city.exit]);
    this.spawnPoints = spawnPoints;
    this.spawner = new Spawner(this, spawnPoints, (x, y, type) => {
      if (guest) return null;
      const enemy = this.enemies.get() as Enemy | null;
      enemy?.spawn(x, y, type, undefined, this.enemyScale());
      return enemy;
    });
    this.factories = new Factories(
      this,
      city,
      spawnPoints,
      (x, y) => {
        if (guest) return null;
        const core = this.enemies.get() as Enemy | null;
        core?.spawn(x, y, 'factoryCore');
        return core;
      },
      (point) => {
        this.spawner.remove(point);
        this.objectives.onFactoryDestroyed();
      },
    );
    this.objectives.setFactorySource(() => this.factories.standing);
    // ATMs: an optional find like the caches. Placed after the spawn points so earlier seeds keep their layouts.
    this.atms = new Atms(
      this,
      this.player,
      pickAtmPositions(city, [...objectivePoints(objectiveDefs), ...this.caches, ...this.objectives.poles.map((p) => p.pole), city.start, city.exit], spawnPoints),
      () => this.acceptingInput() && !this.player.isDead && !this.objectives.typingFor(this.player),
      (amount) => (this.credits += amount),
      (x, y, enemies) => {
        const point = this.spawner.nearest(x, y);
        if (point) this.spawner.summonHunters(this.gameTime, point, enemies);
      },
      this.touch,
    );
    // The subway stations: the start plaza and the exit plaza. The exit's ring only opens once every objective is done.
    createSubwayEntrance(this, city.start.x, city.start.y);
    createSubwayEntrance(this, city.exit.x, city.exit.y);
    // Last, since it uses the city's random stream after everything that stands on the map has been placed.
    createCityProps(this, city, [...objectivePoints(objectiveDefs), ...this.caches, ...spawnPoints, ...this.atms.positions, ...this.objectives.poles.map((p) => p.pole), city.start, city.exit]);
    this.objectivePanel = new ObjectivePanel(this, this.objectives);
    this.objectiveMarker = new ObjectiveMarker(this, () => this.objectives.target, this.player);
    this.teammateMarker =
      this.players.length > 1
        ? new ObjectiveMarker(
            this,
            () => {
              const mate = this.players.find((p) => p !== this.me);
              return mate && !mate.gone ? { x: mate.player.x, y: mate.player.y, tag: `P${mate.index + 1}` } : null;
            },
            this.player,
            COOP.teammateNeedleColor,
          )
        : null;
    this.createCyberware();

    this.paused = false;
    this.pauseOverlay = undefined;
    this.confirmingQuit = false;
    this.input.keyboard!.on('keydown-ESC', this.togglePause, this);
    // P is a letter too: while a hack prompt is taking typed input it must not pause.
    this.input.keyboard!.on('keydown-P', () => {
      if (!this.objectives.typingFor(this.player)) this.togglePause();
    });
    this.input.keyboard!.on('keydown-Q', () => {
      if (this.paused) this.setConfirmingQuit(true);
    });
    this.input.keyboard!.on('keydown-Y', () => {
      if (this.confirmingQuit) this.quitToMenu();
    });
    this.input.keyboard!.on('keydown-N', () => {
      if (this.confirmingQuit) this.setConfirmingQuit(false);
    });
    // F is a letter too, so only on the pause screen (never while a prompt takes typing).
    this.input.keyboard!.on('keydown-F', () => {
      if (this.paused && !this.confirmingQuit) toggleFullscreen(this);
    });
    this.pauseButton = this.createPauseButton();
    this.choiceIndicator = this.net ? new ChoiceIndicator(this, () => this.openChoice()) : null;
    if (this.net) {
      // Tab would otherwise move the browser's focus.
      this.input.keyboard!.addCapture('TAB');
      this.input.keyboard!.on('keydown-TAB', () => this.openChoice());
    }

    this.joystick = new TouchJoystick(this, () => this.acceptingInput());
    // A double tap on open ground drops a cable being carried (like E away from the target server).
    this.joystick.onDoubleTap = () => {
      if (this.objectives.carrying(this.player)) this.me.controls.pressInteract();
    };

    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => this.scale.off('resize', this.onResize, this));
    this.startNet();
  }

  /** Co-op: links up with the other player (the host sends the world, the guest draws it). Nothing in solo play. */
  private startNet() {
    const net = this.net;
    if (!net) return;
    // Disconnects (GAME_DESIGN section 9b) and background tabs, either way.
    const stopClose = net.transport.onClose(() => this.onMateGone());
    const stopAway = net.transport.listen((msg) => {
      if (msg.type === 'away') this.mateAway = msg.away;
    });
    const onVisibility = () => net.transport.send({ type: 'away', away: document.hidden });
    document.addEventListener('visibilitychange', onVisibility);
    this.events.once('shutdown', () => {
      stopClose();
      stopAway();
      document.removeEventListener('visibilitychange', onVisibility);
    });
    if (net.role === 'host') {
      this.hostSync = new HostSync(
        net.transport,
        {
          scene: this,
          players: this.players,
          enemies: this.enemies,
          chips: this.chips,
          guestPick: (u) => this.applyUpgrade(u, this.players[1]),
          state: () => {
            const bodies = this.players.map((p) => p.player);
            return {
              clock: this.elapsedMs,
              credits: this.credits,
              blueprints: this.blueprints,
              frozen: this.gameOver || this.dying || this.worldStopped,
              objectives: this.objectives.netState(bodies),
              atms: this.atms.netState(bodies),
              factories: this.factories.netState(),
              flashes: this.spawner.netState(this.spawnPoints),
            };
          },
        },
        this.players[1].controls as NetworkControls,
      );
      return;
    }
    this.guestSync = new GuestSync(net.transport, {
      scene: this,
      players: this.players,
      me: this.me,
      enemies: this.enemies,
      bullets: this.bullets,
      enemyBullets: this.enemyBullets,
      chips: this.chips,
      objectives: this.objectives,
      atms: this.atms,
      factories: this.factories,
      spawner: this.spawner,
      spawnPoints: this.spawnPoints,
      now: () => this.gameTime,
      setRunState: (snap) => {
        this.elapsedMs = snap.clock;
        this.credits = snap.credits;
        this.blueprints = snap.blueprints;
        this.hostFrozen = snap.frozen;
      },
      cacheOpened: (i) => {
        const cache = this.allCaches[i];
        if (cache && this.caches.includes(cache)) this.removeCache(cache);
        this.choices.push({ kind: 'cache' });
      },
      applyUpgrade: (u, rp) => this.applyUpgrade(u, rp),
      levelUpFx: (rp, level) => this.playLevelUp(rp, level),
      revived: (rp) => this.reviveRings.burst(rp),
      horde: (wave, of) => this.hordeAlert.show(this.gameTime, wave, of),
      end: (won, bonus, credits) => this.endRun(won, { bonus, credits }),
    });
  }

  /** Co-op guest: the touch panel's keys and word tiles go to the host with the guest's commands. */
  private remotePromptInput(): PromptInput {
    const send = (t: TypedInput) => {
      (this.me.controls as LocalControls).type(t);
      return 'ok' as const;
    };
    return { typeKeypad: (value) => send({ kind: 'keypad', value }), typeWord: (value) => send({ kind: 'word', value }) };
  }

  update(_time: number, delta: number) {
    if (this.guestSync) return this.updateGuest(delta);
    this.step(delta);
    this.hostSync?.update(delta);
  }

  /**
   * Co-op guest, every frame: the world comes from the host (GuestSync); only the guest's own character moves here,
   * and its commands and position go back to the host.
   */
  private updateGuest(delta: number) {
    if (this.gameOver) return;
    this.gameTime += delta;
    this.touch.update();
    this.guestSync!.update(delta);
    this.queueLevelUps();
    const me = this.me;
    const cmd = me.controls.read(me.player.typingLock, this.joystick.vector);
    me.cmd = this.acceptingInput() ? cmd : idleCommands();
    me.player.update(this.hostStill ? undefined : me.cmd, this.hostStill ? 0 : delta);
    this.objectives.tetherViewer();
    this.reviveRings.update(this.players);
    this.guestSync!.sendInput(me.cmd, me.player.x, me.player.y);
    this.runStats.trackPosition(me.player.x, me.player.y);
    this.promptPanel.update(this.objectives.touchPrompt);
    this.shiftCamera(delta);
    this.hordeAlert.update(this.gameTime);
    this.shadows.update();
    this.drawEnemyBars();
    this.updateCachePrompts();
    this.minimap?.update();
    this.drawHud();
  }

  /** One frame of the run, played out on this screen (solo, or the host of a co-op run). */
  private step(delta: number) {
    if (this.gameOver || this.dying || this.worldStopped) return;

    // Slow motion while typing a hack prompt: the world runs on scaled time, the hack on real time.
    // Never in co-op: the world doesn't slow for one player's typing (GAME_DESIGN section 9b).
    const scale = this.soloRules && this.objectives.typingFor(this.player) ? HACK.typingTimeScale : 1;
    this.applyTimeScale(scale);
    const gameDelta = delta * scale;
    this.gameTime += gameDelta;

    this.elapsedMs += gameDelta;
    this.touch.update();
    for (const rp of this.players) {
      if (rp.gone) continue;
      // Each player's commands are read once per frame; only this screen's player has the touch stick.
      const cmd = rp.controls.read(rp.player.typingLock, rp === this.me ? this.joystick.vector : undefined);
      // Co-op: this player stands still while their picker or menu is open (the world doesn't stop for it).
      rp.cmd = rp === this.me && !this.acceptingInput() ? idleCommands() : cmd;
      rp.player.update(rp.cmd, gameDelta);
      // Co-op host: the guest moves their own character, so it stands where they say it is.
      const reported = rp.controls instanceof NetworkControls ? rp.controls.position : null;
      if (reported && rp.alive) rp.player.setPosition(reported.x, reported.y);
      if (!rp.alive) continue;
      for (const w of rp.weapons) w.update(this.gameTime);
      rp.discharge?.update(this.gameTime);
      rp.slowRing?.setPosition(rp.player.x, rp.player.y);
    }
    this.updateRevives(gameDelta);
    this.runStats.trackPosition(this.player.x, this.player.y);
    const actors: Actor[] = this.alivePlayers().map((rp) => ({ player: rp.player, cmd: rp.cmd }));
    this.openCaches(actors);
    this.objectives.update(delta, actors);
    this.promptPanel.update(this.objectives.touchPrompt);
    this.shiftCamera(delta);
    this.atms.update(gameDelta, actors);
    this.tryStartLevelUp();
    this.queueLevelUps();
    this.spawnEnemies(this.gameTime);
    this.startHordes();
    this.topUpDensity();
    this.spawner.update(this.gameTime);
    this.hordeAlert.update(this.gameTime);
    this.factories.update();
    this.shadows.update();
    this.updateEnemies();
    this.drawEnemyBars();
    this.updateChips(gameDelta / 1000);
    this.updateCachePrompts();
    this.minimap?.update();

    this.drawHud();
    // Co-op: a player at 0 HP is only down; the run is lost when nobody is left standing.
    const lost = this.players.length > 1 ? this.alivePlayers().length === 0 : this.player.isDead;
    if (lost && !this.gameOver) this.onPlayerDeath();
  }

  /**
   * Co-op (GAME_DESIGN section 9b): a standing teammate within COOP.reviveRadius of a downed player for COOP.reviveMs
   * raises them. Stepping out starts it over; damage to the reviver doesn't.
   */
  private updateRevives(deltaMs: number) {
    if (this.players.length < 2) return;
    for (const rp of this.players) {
      if (rp.alive || rp.gone) {
        rp.reviveMs = 0;
        continue;
      }
      const helped = this.players.some((o) => o !== rp && o.alive && Phaser.Math.Distance.Between(o.player.x, o.player.y, rp.player.x, rp.player.y) <= COOP.reviveRadius);
      rp.reviveMs = helped ? rp.reviveMs + deltaMs : 0;
      if (rp.reviveMs < COOP.reviveMs) continue;
      rp.reviveMs = 0;
      rp.player.revive(COOP.reviveHpFraction, this.gameTime);
      this.reviveRings.burst(rp);
      emitFx(this, ['revive', rp.index]);
    }
    this.reviveRings.update(this.players);
  }

  /**
   * Every enemy goes for the nearest living player: the flow field leads to the nearest one, and each enemy walks and
   * shoots at whichever is closest to it. Swarm enemies far from every player go back to the pool.
   */
  private updateEnemies() {
    const alive = this.alivePlayers();
    if (alive.length === 0) return;
    this.nav.trackPlayers(alive.map((p) => p.player));

    // Rootkit taunt: the hijacked enemy nearest a player draws the swarm's attention for as long as it lives.
    let decoy: Enemy | null = null;
    let decoyD = Infinity;
    for (const obj of this.enemies.getChildren()) {
      const o = obj as Enemy;
      if (!o.active || !o.hijacked) continue;
      for (const p of alive) {
        const d = (o.x - p.player.x) ** 2 + (o.y - p.player.y) ** 2;
        if (d < decoyD) {
          decoyD = d;
          decoy = o;
        }
      }
    }
    if (decoy) this.nav.trackDecoy(decoy.x, decoy.y);

    const recycle = SPAWN_POINTS.recycleDistance ** 2;
    for (const obj of this.enemies.getChildren()) {
      const e = obj as Enemy;
      if (!e.active) continue;
      let target = alive[0];
      let targetD = Infinity;
      for (const p of alive) {
        const d = (e.x - p.player.x) ** 2 + (e.y - p.player.y) ** 2;
        if (d < targetD) {
          targetD = d;
          target = p;
        }
      }
      // Swarm stragglers far behind everyone go back to the pool. Guards, outposts and hijacked allies stay.
      if (targetD > recycle && !e.guarding && !e.stats.stationary && !e.hijacked) {
        e.despawn();
        continue;
      }
      e.act(target.player, this.gameTime, this.nav, decoy, this.slowAt(e, alive));
      let angle = e.shotAngle(this.gameTime, target.player, this.nav, decoy);
      if (angle !== null && e.stats.ranged) {
        const r = e.stats.ranged;
        // Holographic Disruptors: shots at a player (not at a Rootkit decoy) go up to this many degrees off.
        const atPlayer = !(decoy && !e.guarding);
        const spread = target.stats.enemyAimSpreadDeg;
        if (atPlayer && spread > 0) angle += Phaser.Math.DegToRad(Phaser.Math.FloatBetween(-spread, spread));
        (this.enemyBullets.get() as EnemyBullet | null)?.fire(e.x, e.y, angle, r.speed, e.shotDamage, r.range, e);
      }
    }
  }

  /** Proximity Sensors: speed multiplier for an enemy inside any living player's slow zone (the strongest one counts). */
  private slowAt(e: Enemy, alive: RunPlayer[]) {
    let mult = 1;
    for (const p of alive) {
      const slow = p.stats.enemySlow;
      if (slow && Phaser.Math.Distance.Between(e.x, e.y, p.player.x, p.player.y) <= slow.radius) mult = Math.min(mult, Math.max(0, 1 - slow.pct / 100));
    }
    return mult;
  }

  /**
   * While the touch prompt panel is open, the camera eases so the player sits in the part of the screen it leaves free
   * (and back when it closes). Real time, so it stays quick while the world is slowed for typing.
   */
  private shiftCamera(deltaMs: number) {
    const target = this.promptPanel.cameraOffset();
    const off = this.cameras.main.followOffset;
    const k = 1 - Math.exp(-deltaMs / TOUCH_PROMPT.cameraShiftMs);
    off.set(off.x + (target.x - off.x) * k, off.y + (target.y - off.y) * k);
  }

  /** Real damage (not a blocked hit) interrupts whatever that player is doing with E. */
  private onPlayerHurt(rp: RunPlayer) {
    this.objectives.onPlayerHit(rp.player);
    this.atms.onPlayerHit(rp.player);
  }

  /** Freezes the world, lets the death animation play out, then shows the results. */
  private onPlayerDeath() {
    if (this.dying) return;
    this.dying = true;
    this.closeCoopModals();
    this.player.update(undefined, 0); // starts the death animation
    this.joystick.release();
    this.physics.pause();
    this.time.delayedCall(this.player.deathDurationMs, () => this.endRun());
  }

  /** The cache within reach of `player`, if any. Not while they type a hack prompt (the E would be text) or have a modal open. */
  private reachableCache(player: Player): DataCache | null {
    if (this.gameOver || player.isDead || this.objectives.typingFor(player)) return null;
    // This screen's pause screen or picker (co-op: the teammate can still open a cache meanwhile).
    if ((player === this.player || !this.net) && (this.paused || this.levelingUp)) return null;
    return this.caches.find((c) => c.isNear(player.x, player.y)) ?? null;
  }

  /** Interact next to a cache opens it, whoever pressed it. */
  private openCaches(actors: Actor[]) {
    for (const a of actors) {
      const c = a.cmd.interact ? this.reachableCache(a.player) : null;
      if (c) return this.openCache(c);
    }
  }

  private updateCachePrompts() {
    const reach = this.reachableCache(this.player);
    // A co-op guest's tap goes to the host like E does.
    for (const c of this.caches) c.showPrompt(c === reach, () => (this.guestSync ? this.me.controls.pressInteract() : this.openCache(c)));
  }

  /**
   * Opens a cache, whoever pressed E at it; it leaves the map whether its contents are taken or discarded. Solo: the
   * picker shows at once and stops the run. Co-op: each player gets their own roll and choice, waiting behind Tab.
   */
  private openCache(cache: DataCache) {
    if (this.gameOver) return;
    if (this.net) {
      // Co-op: the cache leaves the map, and each player gets their own roll and choice, waiting behind Tab.
      emitFx(this, ['cache', this.allCaches.indexOf(cache)]);
      this.removeCache(cache);
      this.choices.push({ kind: 'cache' });
      return;
    }
    if (this.levelingUp || this.paused) return;
    this.levelingUp = true; // same freeze as the level-up picker
    this.joystick.release();
    this.physics.pause();
    const contents = this.rollCache();
    new CachePicker(this, contents, (take) => {
      if (take) this.applyUpgrade(contents);
      emitFx(this, ['cache', this.allCaches.indexOf(cache)]);
      this.removeCache(cache);
      this.levelingUp = false;
      this.physics.resume();
    });
  }

  /** What a cache holds for this screen's player: blueprints only for cyberware they don't have and nobody found this run. */
  private rollCache(): Upgrade {
    const locked = Object.keys(CYBERWARE).filter((id) => !account.isAvailable(id) && !this.blueprints.includes(id));
    return this.progression.rollCacheContents(locked);
  }

  private removeCache(cache: DataCache) {
    this.caches = this.caches.filter((c) => c !== cache);
    this.cacheTouch.get(cache)?.destroy();
    this.cacheTouch.delete(cache);
    cache.destroy();
  }

  /** Credits are the team's: a chip picked up by anyone counts for everyone (GAME_DESIGN section 9b). */
  private updateChips(dtSeconds: number) {
    const alive = this.alivePlayers().map((p) => p.player);
    if (alive.length === 0) return;
    for (const obj of this.chips.getChildren()) {
      const chip = obj as CreditChip;
      if (chip.active) this.credits += chip.update(alive, dtSeconds);
    }
  }

  /** Slows physics and tweens to `scale` (1 = normal). Arcade's fixed step is retuned so motion stays smooth. */
  private applyTimeScale(scale: number) {
    if (scale === this.appliedScale) return;
    this.appliedScale = scale;
    // One physics step per rendered frame, each covering only `scale` of a frame's time.
    this.physics.world.setFPS(60 / scale);
    this.physics.world.timeScale = 1 / scale;
    this.tweens.timeScale = scale;
  }

  /** A kill by `killer`: they get all its XP, every living teammate COOP.teammateXpShare of it, at any distance. */
  private onKill(killer: RunPlayer, enemy: Enemy) {
    killer.kills++;
    for (const rp of this.players) {
      if (!rp.alive) continue;
      const gained = rp.progression.addXp(enemy.stats.xp * (rp === killer ? 1 : COOP.teammateXpShare));
      if (gained === 0) continue;
      emitFx(this, ['lvl', rp.index, rp.progression.level]);
      if (this.net) {
        // Co-op: no picker pops up; each player opens their own with Tab when they choose (queueLevelUps).
        this.playLevelUp(rp, rp.progression.level);
        continue;
      }
      if (rp === this.me) {
        this.pendingLevelUps += gained;
        this.tryStartLevelUp();
      } else {
        this.autoLevelUp(rp, gained);
      }
    }
  }

  /**
   * The dev-only second player has no picker of its own, so it takes the first choice it is offered.
   * A stand-in until the teammate picks for themselves (co-op step 5 in docs/PLAN.md).
   */
  private autoLevelUp(rp: RunPlayer, levels: number) {
    for (let i = 0; i < levels; i++) {
      const choice = rp.progression.rollUpgrades()[0];
      if (choice) this.applyUpgrade(choice, rp);
    }
  }

  /** Co-op: every level this screen's player has reached gets a choice in the queue (the guest's level comes from the host). */
  private queueLevelUps() {
    if (!this.net) return;
    while (this.levelsQueued < this.progression.level) this.choices.push({ kind: 'level', level: ++this.levelsQueued });
  }

  /**
   * Co-op, Tab or a tap on the HUD indicator: opens the next waiting choice, level-ups first. The world keeps running
   * and this player stands still while it is open (no protection); Tab or Esc puts it off again.
   */
  private openChoice() {
    if (!this.net || this.picker || this.gameOver || this.dying || this.paused) return;
    const choice = this.choices.find((c) => c.kind === 'level') ?? this.choices[0];
    if (!choice) return;
    this.choices.splice(this.choices.indexOf(choice), 1);
    this.levelingUp = true;
    this.joystick.release();
    // Under solo rules (the guest left) the picker stops the run, as in solo.
    const freeze = this.soloRules;
    if (freeze) this.physics.pause();
    const close = () => {
      this.picker = null;
      this.levelingUp = false;
      if (freeze) this.physics.resume();
    };
    const putOff = (c: Choice) => {
      close();
      this.choices.unshift(c);
    };
    const p = this.progression;
    if (choice.kind === 'level') {
      // A kept offer can go stale (a cache took that skill level since): then it is rolled again.
      const kept = choice.offer && choice.offer.upgrades.every((u) => p.stillOffered(u)) ? choice.offer : null;
      const offer = kept ?? { upgrades: p.rollUpgrades(), rerollsLeft: p.canReroll() ? LEVELING.rerolls : 0 };
      this.picker = new LevelUpPicker(
        this,
        choice.level,
        offer.upgrades,
        offer.rerollsLeft,
        (current) => (p.canReroll() ? p.rollUpgrades(LEVELING.choices, current) : null),
        (u) => {
          close();
          if (u) this.takeUpgrade(u); // null = skipped: no reward
        },
        (o) => putOff({ ...choice, offer: o }),
      );
    } else {
      const stale = !choice.contents || !p.stillOffered(choice.contents) || (choice.contents.type === 'blueprint' && this.blueprints.includes(choice.contents.cyberwareId));
      const contents = stale ? this.rollCache() : choice.contents!;
      this.picker = new CachePicker(
        this,
        contents,
        (take) => {
          close();
          if (take) this.takeUpgrade(contents);
        },
        () => putOff({ kind: 'cache', contents }),
      );
    }
  }

  /**
   * Co-op: this screen's player takes an upgrade. The guest sends it to the host, which applies it to the guest's
   * character; skills are applied here at once too (the host's echo of them is skipped), heals and team rewards only there.
   */
  private takeUpgrade(u: Upgrade) {
    if (!this.guestSync) return this.applyUpgrade(u);
    this.net!.transport.send({ type: 'pick', upgrade: u });
    if (u.type === 'skill') this.applyUpgrade(u);
  }

  /** Co-op: the run ended or this player died with a picker or the menu open (nothing stops the run for them). */
  private closeCoopModals() {
    if (!this.net) return;
    this.picker?.destroy();
    this.picker = null;
    this.levelingUp = false;
    if (this.paused) {
      this.paused = false;
      this.confirmingQuit = false;
      this.pauseOverlay?.destroy();
      this.pauseOverlay = undefined;
    }
  }

  /** Opens the picker for queued level-ups, but never in the middle of a hack input or an E hold: it waits until the player is done. */
  private tryStartLevelUp() {
    if (this.net || this.levelingUp || this.pendingLevelUps <= 0) return; // already showing the picker; extra levels queue up
    if (this.objectives.busyFor(this.player) || this.atms.decryptingBy(this.player)) return;
    this.levelingUp = true;
    this.joystick.release();
    this.physics.pause();
    this.drawHud();
    playLevelUpFx(this, this.player, this.progression.level);
    this.time.delayedCall(500, () => this.showUpgradePicker());
  }

  /** The level-up burst on a player. The flash clears the teammate tint, so it goes back on after. */
  private playLevelUp(rp: RunPlayer, level: number) {
    playLevelUpFx(this, rp.player, level);
    if (rp.index > 0) this.time.delayedCall(400, () => rp.player.setTint(COOP.teammateTint).setTintMode(Phaser.TintModes.MULTIPLY));
  }

  private showUpgradePicker() {
    const level = this.progression.level - this.pendingLevelUps + 1;
    const choices = this.progression.rollUpgrades();
    // The heal/credits fallback has nothing to reroll; a reroll with nothing new to show is hidden too.
    const rerolls = this.progression.canReroll() ? LEVELING.rerolls : 0;
    new LevelUpPicker(this, level, choices, rerolls, (current) => (this.progression.canReroll() ? this.progression.rollUpgrades(LEVELING.choices, current) : null), (u) => {
      if (u) this.applyUpgrade(u); // null = skipped: no reward
      this.pendingLevelUps--;
      if (this.pendingLevelUps > 0) {
        this.showUpgradePicker();
      } else {
        this.levelingUp = false;
        this.physics.resume();
      }
    });
  }

  private applyUpgrade(u: Upgrade, rp = this.me) {
    if (u.type === 'heal') {
      rp.player.heal(rp.player.maxHp * u.fraction, PATCH_UP);
      return;
    }
    if (u.type === 'credits') {
      this.credits += u.amount;
      return;
    }
    if (u.type === 'blueprint') {
      // Co-op: both players roll caches, so the same blueprint can come up twice.
      if (!this.blueprints.includes(u.cyberwareId)) this.blueprints.push(u.cyberwareId);
      return;
    }
    const hpBefore = rp.player.maxHp;
    emitFx(this, ['upg', rp.index, u]);
    rp.progression.apply(u);
    if (rp === this.me) this.skillBar.refresh();
    // Extra max HP from a passive comes with that much HP, so it isn't an empty bar.
    if (rp.player.maxHp > hpBefore) rp.player.heal(rp.player.maxHp - hpBefore);

    const skill = SKILLS[u.skillId];
    if (skill.kind !== 'weapon') return;
    const existing = rp.weapons.find((w) => w.skillId === u.skillId);
    if (existing) existing.level = u.toLevel;
    else rp.weapons.push(this.createWeapon(u.skillId, rp));
  }

  /**
   * One player in the run, with their own level, skills and installed cyberware. Index 0 is the host (or the only player).
   * Made after the enemy and bullet pools and the navigation exist, since their skills use them.
   */
  private createRunPlayer(index: number, x: number, y: number, controls: 'local' | 'dev2' | 'network', cyberware: string[]): RunPlayer {
    const progression = new Progression(STARTING_SKILL, cyberware);
    const player = new Player(this, x, y, progression.stats, index);
    if (index > 0) player.setTint(COOP.teammateTint).setTintMode(Phaser.TintModes.MULTIPLY);
    const input =
      controls === 'local' ? new LocalControls(this, this.touch, () => this.acceptingInput()) : controls === 'dev2' ? new DevSecondControls(this) : new NetworkControls();
    const rp = new RunPlayer(player, progression, new DefensiveMatrixFx(this, player), input);
    rp.weapons = [this.createWeapon(STARTING_SKILL, rp)];
    // Cyberware that acts on its own; the stat pieces live in Progression.
    const s = progression.stats;
    rp.discharge = s.discharge ? new Discharge(this, player, this.enemies, s.discharge, (e) => this.onKill(rp, e)) : null;
    if (s.enemySlow && CYBER_FX.slowRingAlpha > 0) {
      rp.slowRing = this.add.graphics().setDepth(1);
      rp.slowRing.lineStyle(2, CYBER_FX.poiNeedleColor, CYBER_FX.slowRingAlpha).strokeCircle(0, 0, s.enemySlow.radius);
    }
    return rp;
  }

  /** The runtime object for one of `rp`'s damage skills, by its behavior. Its kills and XP go to `rp`. */
  private createWeapon(skillId: string, rp: RunPlayer): Skill {
    const behavior = (SKILLS[skillId] as { behavior?: string }).behavior;
    const { player, stats } = rp;
    const onKill = (e: Enemy) => this.onKill(rp, e);
    if (behavior === 'virus') return new Virus(skillId, player, this.enemies, stats, this, onKill);
    if (behavior === 'synaptic') return new SynapticOverload(skillId, player, this.enemies, stats, this, onKill);
    if (behavior === 'emp') return new EmpShock(skillId, player, this.enemies, stats, this, onKill);
    if (behavior === 'rootkit') return new Rootkit(skillId, player, this.enemies, stats, this, onKill);
    const canHit = (ax: number, ay: number, bx: number, by: number) => this.nav.clearLine(ax, ay, bx, by, SHOT_RADIUS);
    if (behavior === 'drone') return new CombatDrone(skillId, player, this.enemies, this.bullets, stats, this, canHit);
    return new Weapon(skillId, player, this.enemies, this.bullets, stats, canHit);
  }

  /**
   * Target density (DENSITY): counts the swarm around each living player and opens extra spawn points ahead of them when short.
   * Enemies near a teammate count for them too, so players standing together share one target, made bigger by
   * COOP.swarmMultiplier (coopSwarm).
   */
  private topUpDensity() {
    if (this.gameTime < this.nextDensityAt) return;
    this.nextDensityAt = this.gameTime + DENSITY.checkMs;
    const alive = this.alivePlayers();
    const positions = alive.map((p) => p.player);
    const r2 = DENSITY.radius ** 2;
    const seconds = this.elapsedMs / 1000;
    const swarm = this.coopSwarm();
    for (const rp of alive) {
      if (this.enemies.countActive(true) + this.spawner.waiting >= this.enemyCap) return;
      const { x, y } = rp.player;
      let nearby = this.spawner.waiting;
      for (const obj of this.enemies.getChildren()) {
        const e = obj as Enemy;
        if (!e.active || e.hijacked || e.guarding || e.stats.stationary) continue;
        if ((e.x - x) ** 2 + (e.y - y) ** 2 <= r2) nearby++;
      }
      const v = (rp.player.body as Phaser.Physics.Arcade.Body).velocity;
      const speed = v.length();
      const heading = speed >= DENSITY.minSpeed ? { x: v.x / speed, y: v.y / speed } : null;
      this.spawner.topUp(this.gameTime, x, y, heading, Math.round(densityTargetAt(seconds) * swarm.density), nearby, () => this.rollEnemyType(seconds), exitGroupAt(seconds), positions);
    }
  }

  /**
   * Starts the next horde once its run time comes (HORDES): alert, long flash at every spawn point near each living
   * player, then the enemies. Co-op: each player's share shrinks when together (coopSwarm), so the pair's horde is
   * COOP.swarmMultiplier of a solo one.
   */
  private startHordes() {
    const wave = HORDES.waves[this.nextHorde];
    if (!wave || this.elapsedMs / 1000 < wave.atSec) return;
    this.nextHorde++;
    const seconds = this.elapsedMs / 1000;
    const alive = this.alivePlayers();
    const positions = alive.map((p) => p.player);
    const swarm = this.coopSwarm();
    for (const rp of alive) {
      // Still bound by the enemy cap, counting the ones already waiting behind doors.
      const room = this.enemyCap - this.enemies.countActive(true) - this.spawner.waiting;
      const count = Math.round(wave.count * swarm.perPlayer);
      this.spawner.horde(this.gameTime, rp.player.x, rp.player.y, Math.min(count, room), () => this.rollEnemyType(seconds), HORDES.warningMs, positions);
    }
    this.hordeAlert.show(this.gameTime, this.nextHorde, HORDES.waves.length);
    emitFx(this, ['horde', this.nextHorde, HORDES.waves.length]);
  }

  /**
   * Co-op swarm size (GAME_DESIGN section 9b): how together the two standing players are, from 1 (within
   * COOP.togetherWithin) to 0 (beyond COOP.apartBeyond). Together, the pair faces COOP.swarmMultiplier of a solo swarm:
   * each player's own spawn stream and horde share shrink to `perPlayer` (half of it), and the shared density target
   * grows to `density`. Apart, both are 1: each player faces a solo swarm. Solo, or with one player down, both are 1.
   */
  private coopSwarm() {
    const alive = this.alivePlayers();
    if (alive.length < 2) return { together: 0, perPlayer: 1, density: 1 };
    const [a, b] = alive.map((p) => p.player);
    const d = Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);
    const together = Phaser.Math.Clamp((COOP.apartBeyond - d) / (COOP.apartBeyond - COOP.togetherWithin), 0, 1);
    const m = COOP.swarmMultiplier;
    return { together, perPlayer: Phaser.Math.Linear(1, m / 2, together), density: Phaser.Math.Linear(1, m, together) };
  }

  /**
   * Every living player has their own spawn stream: at the normal rate when apart, less when together, so the pair
   * faces COOP.swarmMultiplier of a solo stream (coopSwarm).
   */
  private spawnEnemies(time: number) {
    const alive = this.alivePlayers();
    const positions = alive.map((p) => p.player);
    const seconds = this.elapsedMs / 1000;
    const interval = 1000 / spawnsPerSecond(seconds);
    const swarm = this.coopSwarm();
    for (const rp of alive) {
      if (time < rp.nextSpawnAt) continue;
      // Hacking draws enemies in a bit faster; every factory destroyed slows the whole map down.
      // Counted from when this spawn was due (not from this frame), so frame timing doesn't slow the rate down; after a long gap it restarts from now.
      const due = time - rp.nextSpawnAt < 1000 ? rp.nextSpawnAt : time;
      const hacking = this.objectives.isHacking(rp.player);
      rp.nextSpawnAt = due + (interval * (hacking ? HACK.spawnIntervalMultiplier : 1)) / this.factories.rateFactor / swarm.perPlayer;

      // Enemies behind a flashing door count towards the cap already.
      if (this.enemies.countActive(true) + this.spawner.waiting >= this.enemyCap) return;
      // The enemy comes out of a spawn point near this player (factories and small exits, see Spawner).
      this.spawner.request(time, rp.player.x, rp.player.y, () => this.rollEnemyType(seconds), exitGroupAt(seconds), positions);
    }
  }

  /** Run-clock multipliers for swarm enemies spawned now (ENEMY_SCALING). */
  private enemyScale() {
    const minutes = this.elapsedMs / 60000;
    return {
      hp: 1 + (minutes * ENEMY_SCALING.hpPctPerMinute) / 100,
      damage: 1 + (minutes * ENEMY_SCALING.damagePctPerMinute) / 100,
    };
  }

  /** One roll per spawn: each special type gets its time-scaled chance, otherwise a plain swarm enemy. */
  private rollEnemyType(seconds: number): string {
    let roll = Math.random();
    for (const s of SPAWNING.specialEnemies) {
      const from = s.fromSeconds ?? 0;
      if (seconds < from) continue;
      const chance = Math.min(s.maxChance, s.startChance + s.chanceStep * Math.floor((seconds - from) / s.stepSeconds));
      if (roll < chance) return s.type;
      roll -= chance;
    }
    return SPAWNING.enemyType;
  }

  /** Small health bar above enemies that have one (the Goon). */
  private drawEnemyBars() {
    this.enemyBars.clear();
    for (const obj of this.enemies.getChildren()) {
      const e = obj as Enemy;
      if (!e.active || !e.stats.healthBar) continue;
      const w = e.stats.radius * 2;
      const x = e.x - w / 2;
      const y = e.y - e.stats.radius - 12;
      this.enemyBars.fillStyle(0x1a2140).fillRect(x, y, w, 5);
      this.enemyBars.fillStyle(0xff2e88).fillRect(x, y, w * Math.max(0, e.hp / e.maxHp), 5);
    }
  }

  private drawHud() {
    const w = 220;
    const frac = this.player.hp / this.player.maxHp;
    this.hpBar.clear();
    this.hpBar.fillStyle(0x1a2140).fillRect(16, 14, w, 12);
    this.hpBar.fillStyle(frac > 0.3 ? 0x2ef2ff : 0xff2e88).fillRect(16, 14, w * frac, 12);
    this.hpText.setText(`${Math.ceil(this.player.hp)}/${this.player.maxHp}`);

    const p = this.progression;
    const xpFrac = p.xp / p.xpNeeded;
    this.xpBar.clear();
    this.xpBar.fillStyle(0x1a2140).fillRect(16, 30, w, 5);
    this.xpBar.fillStyle(0xffd23e).fillRect(16, 30, w * xpFrac, 5);

    this.skillBar.setDashProgress(this.player.dashReadiness);

    const t = Math.floor(this.elapsedMs / 1000);
    const time = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    this.clockText.setText(time);
    this.hud.setText(`lv ${this.progression.level}   kills ${this.me.kills}   credits ${this.credits}   blueprints ${this.blueprints.length}`);
    this.objectivePanel.update();
    this.objectiveMarker.update();
    this.poiMarker?.update();
    this.teammateMarker?.update();
    this.drawDownText();
    if (this.choiceIndicator) {
      const levels = this.choices.filter((c) => c.kind === 'level').length;
      this.choiceIndicator.setY(this.hud.y + this.hud.height + 8);
      this.choiceIndicator.update(levels, this.choices.length - levels, !!this.picker || this.paused || this.gameOver);
    }
  }

  /**
   * Co-op: the link to the teammate closed or dropped mid-run (GAME_DESIGN section 9b). The host plays on alone: the
   * guest's character and skills leave the map, the swarm goes back to solo size, and pausing and slow motion while
   * typing come back. The guest's run ends, and they keep the team's credits and blueprints (no extraction bonus).
   */
  private onMateGone() {
    if (this.gameOver || this.mateGone) return;
    this.mateGone = true;
    this.mateAway = false;
    const mate = this.players.find((p) => p !== this.me);
    if (this.guestSync) {
      this.endRun(false, { bonus: 0, credits: this.credits }, `P${(mate?.index ?? 0) + 1} LEFT THE RUN`);
      return;
    }
    this.hostSync = null; // nobody left to send the world to
    this.mateGoneAt = this.gameTime;
    if (!mate) return;
    mate.gone = true;
    mate.reviveMs = 0;
    mate.player.vanish();
    for (const w of mate.weapons) if ('vanish' in w) w.vanish();
    mate.discharge?.vanish();
    mate.slowRing?.setVisible(false);
  }

  /** Co-op: says who is down and how a revive works, under the clock. */
  private drawDownText() {
    const mate = this.players.find((p) => p !== this.me);
    const tag = `P${(mate?.index ?? 1) + 1}`;
    const seconds = COOP.reviveMs / 1000;
    let text = '';
    if (!mate || this.gameOver) text = '';
    else if (mate.gone) text = this.gameTime - this.mateGoneAt < LEFT_NOTICE_MS ? `${tag} LEFT THE RUN\nyou play on alone` : '';
    else if (this.mateAway) text = this.guestSync ? `${tag}'s game is in the background\nthe run waits for them` : `${tag}'s game is in the background`;
    else if (!this.me.alive && mate.alive) text = `YOU ARE DOWN\n${tag} can get you up: ${seconds} s standing by you`;
    else if (!mate.alive && this.me.alive) text = `${tag} IS DOWN\nstand by them for ${seconds} s to get them up`;
    if (this.downText.text !== text) this.downText.setText(text).setColor(this.me.alive ? '#5fe08a' : '#ff2e88');
    this.downText.setPosition(this.scale.width / 2, this.clockText.y + this.clockText.height + 8);
  }

  /**
   * This screen's cyberware HUD (docs/CYBERWARE.md). Cyberware that acts in the world is made per player in
   * createRunPlayer; stat pieces live in Progression.
   */
  private createCyberware() {
    const s = this.progression.stats;
    // Optic Nerve HUD: the nearest camera pole or ATM still usable.
    this.poiMarker = s.poiCompass
      ? new ObjectiveMarker(
          this,
          () => {
            const near = (list: { x: number; y: number }[], tag: string) =>
              list.map((p) => ({ x: p.x, y: p.y, tag, d: Phaser.Math.Distance.Squared(p.x, p.y, this.player.x, this.player.y) }));
            const all = [...near(this.objectives.usablePoles, 'CAM'), ...near(this.atms.usable, 'ATM')];
            return all.sort((a, b) => a.d - b.d)[0] ?? null;
          },
          this.player,
          CYBER_FX.poiNeedleColor,
        )
      : null;
  }

  /** Hits, touches and shots that do damage: only where the run is played out (solo, or the co-op host). */
  private addOverlaps() {
    this.physics.add.overlap(this.bullets, this.enemies, (a, b) => {
      const bullet = (a instanceof Bullet ? a : b) as Bullet;
      const enemy = (a instanceof Enemy ? a : b) as Enemy;
      if (!bullet.active || !enemy.active || enemy.hijacked) return; // hijacked enemies are allies
      if (bullet.tryHit(enemy) && enemy.takeDamage(bullet.damage, true, bullet.skillId, true, bullet.owner)) {
        this.onKill(this.players[bullet.owner] ?? this.me, enemy);
      }
    });

    for (const rp of this.players) {
      this.physics.add.overlap(rp.player, this.enemies, (_p, e) => {
        const enemy = e as Enemy;
        if (enemy.contactDamage <= 0 || enemy.hijacked) return; // outposts and hijacked enemies don't hurt on touch
        const hit = rp.player.takeDamage(enemy.contactDamage, this.gameTime);
        if (!hit) return;
        if (hit === 'damaged') this.onPlayerHurt(rp);
        // Defensive Matrix: the enemy whose touch landed takes damage back, blocked or not.
        const back = rp.stats.retaliationDamage;
        if (back <= 0) return;
        rp.matrixFx.spike(enemy);
        if (enemy.takeDamage(back, true, 'defensiveMatrix', true, rp.index)) this.onKill(rp, enemy);
      });

      this.physics.add.overlap(rp.player, this.enemyBullets, (_p, b) => {
        const bullet = b as EnemyBullet;
        // Shots pass over a downed player (they'd otherwise shield the teammate).
        if (!bullet.active || !rp.alive) return;
        // Carbon Fiber Second Skin: a hit that would land may instead fly back at the shooter, doing no damage.
        const turned = rp.player.canBeHit(this.gameTime) && Math.random() < rp.stats.ricochetChance;
        if (turned) this.ricochet(bullet, rp); // reads the bullet's velocity, so before kill() stops it
        bullet.kill();
        if (turned) return;
        if (rp.player.takeDamage(bullet.damage, this.gameTime) === 'damaged') this.onPlayerHurt(rp);
      });
    }

    // Enemy bullets hurt a hijacked (Rootkit) enemy too. Its death makes it explode, see Rootkit.
    this.physics.add.overlap(this.enemyBullets, this.enemies, (a, b) => {
      const bullet = (a instanceof EnemyBullet ? a : b) as EnemyBullet;
      const enemy = (a instanceof Enemy ? a : b) as Enemy;
      if (!bullet.active || !enemy.active || !enemy.hijacked) return;
      bullet.kill();
      enemy.takeDamage(bullet.damage);
    });

    // Keep the swarm from collapsing into a single blob. Factory cores stand on the sidewalk, so the swarm walks through them.
    this.physics.add.collider(this.enemies, this.enemies, undefined, (a, b) => !(a as Enemy).stats.passable && !(b as Enemy).stats.passable);
  }

  /** Co-op guest: shots fly and stop here only for looks; all the damage is dealt on the host. */
  private addGuestOverlaps() {
    this.physics.add.overlap(this.bullets, this.enemies, (a, b) => {
      const bullet = (a instanceof Bullet ? a : b) as Bullet;
      const enemy = (a instanceof Enemy ? a : b) as Enemy;
      if (bullet.active && enemy.active && !enemy.hijacked) bullet.tryHit(enemy);
    });
    for (const rp of this.players) {
      this.physics.add.overlap(rp.player, this.enemyBullets, (_p, b) => rp.alive && (b as EnemyBullet).kill());
    }
    this.physics.add.overlap(this.enemyBullets, this.enemies, (a, b) => {
      const bullet = (a instanceof EnemyBullet ? a : b) as EnemyBullet;
      const enemy = (a instanceof Enemy ? a : b) as Enemy;
      if (bullet.active && enemy.active && enemy.hijacked) bullet.kill();
    });
  }

  /**
   * Sends a player bullet back at whoever fired `bullet`, at its original damage (straight back if the shooter is gone).
   */
  private ricochet(bullet: EnemyBullet, rp: RunPlayer) {
    const shooter = bullet.shooter?.active ? bullet.shooter : null;
    const v = bullet.body!.velocity;
    const angle = shooter ? Phaser.Math.Angle.Between(bullet.x, bullet.y, shooter.x, shooter.y) : Math.atan2(-v.y, -v.x);
    (this.bullets.get() as Bullet | null)?.fire(bullet.x, bullet.y, angle, CYBER_FX.ricochetSpeed, bullet.damage, 0, bullet.maxDistance, 'bullet-enemy', 'carbonFiberSkin', rp.index);
  }

  /** Credits for extracting: the full bonus early, less the longer the run took. */
  private extractionBonus(won: boolean) {
    const eb = CREDITS.extractionBonus;
    const t = Phaser.Math.Clamp((this.elapsedMs / 1000 - eb.fullUntilSeconds) / (eb.minFromSeconds - eb.fullUntilSeconds), 0, 1);
    return won ? Math.round(Phaser.Math.Linear(eb.max, eb.min, t)) : 0;
  }

  /** `fromHost`: a co-op guest takes the bonus and the final credits the host worked out. */
  /** `title`: replaces the win/lose heading (the host left a co-op run). */
  private endRun(won = false, fromHost?: { bonus: number; credits: number }, title?: string) {
    if (this.gameOver) return; // credits must only be banked once
    this.gameOver = true;
    this.closeCoopModals();
    this.physics.pause();
    const bonus = fromHost?.bonus ?? this.extractionBonus(won);
    this.credits = fromHost?.credits ?? this.credits + bonus;
    emitFx(this, ['end', won, bonus, this.credits]);
    account.bankRun(this.credits, this.blueprints);
    this.drawHud();
    const coop = this.net ? this.afterCoopRun(this.net) : null;
    const reboot = () => (coop ? coop.again() : this.scene.restart());
    const toMenu = () => (coop ? coop.back() : this.scene.start('menu'));
    let armed = false;
    const tapped = (go: () => void) => {
      if (armed) go();
    };
    const results = new ResultsScreen(this, {
      won,
      level: this.progression.level,
      kills: this.me.kills,
      timeMs: this.elapsedMs,
      objectivesDone: this.objectives.entries.filter((e) => e.done).length,
      objectivesTotal: this.objectives.entries.length,
      credits: this.credits,
      bonus,
      totalCredits: account.credits,
      blueprints: this.blueprints.map((id) => CYBERWARE[id].name),
      stats: this.runStats,
      title,
    }, {
      reboot: () => tapped(reboot),
      menu: () => tapped(toMenu),
      labels: this.net ? ['[R] new run', this.net.returnTo === 'lobby' ? '[M] return to lobby' : '[M] main menu'] : undefined,
    });
    coop?.show(results);
    this.joystick.release();
    this.pauseButton.setVisible(false);
    this.input.keyboard!.once('keydown-R', reboot);
    this.input.keyboard!.once('keydown-M', toMenu);
    this.time.delayedCall(RESTART_ARM_DELAY_MS, () => (armed = true));
  }

  /**
   * Co-op results screen. New run: once both players have pressed it, the host starts the next run straight away on a
   * new seed. Return to lobby: back to the room, and the teammate comes along (the lobby's hello takes them there).
   * Dev tabs go to the menu instead, where they pair up again. Once the teammate has left, new run is a solo run and
   * return to lobby opens a fresh lobby.
   */
  private afterCoopRun(net: NetRun) {
    const mate = `P${(this.players.find((p) => p !== this.me)?.index ?? 1) + 1}`;
    let results: ResultsScreen | null = null;
    let meAgain = false;
    let mateAgain = false;
    let mateLeft = net.transport.closed;
    let gone = false;
    const say = (message: string) => results?.setStatus(message);
    const leaveTo = (go: () => void) => {
      if (gone) return;
      gone = true;
      go();
    };
    const toLobby = () =>
      leaveTo(() =>
        net.returnTo === 'lobby' ? this.scene.start('lobby', { resume: { role: net.role, transport: net.transport, code: net.code } }) : this.scene.start('menu'),
      );
    // The teammate is gone: the room is closed, so the lobby starts over (with a word on why).
    const alone = () => leaveTo(() => (net.returnTo === 'lobby' ? this.scene.start('lobby', { notice: `${mate} left the room.` }) : this.scene.start('menu')));
    const nextRun = (seed: number, mateCyberware: string[]) => leaveTo(() => this.scene.start('game', { net: { ...net, seed, mateCyberware } }));
    const tryStart = () => {
      if (net.role !== 'host' || !meAgain || !mateAgain) return;
      const seed = pickSeed();
      net.transport.send({ type: 'start', seed, cyberware: account.installed });
      nextRun(seed, net.mateCyberware);
    };
    const stopListening = net.transport.listen((msg) => {
      if (gone) return;
      if (msg.type === 'again') {
        mateAgain = true;
        say(meAgain ? `starting...` : `${mate} wants a new run: press R`);
        tryStart();
      } else if (msg.type === 'start' && net.role === 'guest') {
        nextRun(msg.seed, msg.cyberware);
      } else if (msg.type === 'lobby' || msg.type === 'hello') {
        // The teammate went to the lobby (dev tabs: the menu): this screen follows.
        toLobby();
      }
    });
    const leftNote = `${mate} left the room: a new run is solo`;
    const stopClose = net.transport.onClose(() => {
      mateLeft = true;
      say(leftNote);
    });
    this.events.once('shutdown', () => {
      stopListening();
      stopClose();
    });
    return {
      show: (r: ResultsScreen) => {
        results = r;
        if (mateLeft) say(leftNote);
      },
      again: () => {
        if (mateLeft) return leaveTo(() => this.scene.start('game', {}));
        if (meAgain || gone) return;
        meAgain = true;
        net.transport.send({ type: 'again' });
        say(mateAgain ? 'starting...' : `waiting for ${mate} to press new run`);
        tryStart();
      },
      back: () => (mateLeft ? alone() : toLobby()),
    };
  }

  private togglePause() {
    if (this.gameOver || this.levelingUp) return;
    this.paused = !this.paused;
    // Co-op: the menu covers only this screen, and the run goes on (GAME_DESIGN section 9b, no pause).
    const freeze = this.soloRules;
    if (this.paused) {
      this.joystick.release();
      if (freeze) {
        this.physics.pause();
        this.tweens.pauseAll();
        this.time.paused = true;
      }
      this.drawPauseOverlay();
    } else {
      if (freeze) {
        this.physics.resume();
        this.tweens.resumeAll();
        this.time.paused = false;
      }
      this.confirmingQuit = false;
      this.pauseOverlay?.destroy();
      this.pauseOverlay = undefined;
    }
  }

  private drawPauseOverlay() {
    this.pauseOverlay?.destroy();
    const cam = this.cameras.main;
    const quitting = this.confirmingQuit;
    const lost = `${this.credits} credit${this.credits === 1 ? '' : 's'}`;
    const coop = !this.soloRules;
    const mateTag = `P${(this.players.find((p) => p !== this.me)?.index ?? 1) + 1}`;
    const leaving = this.guestSync ? `${mateTag} plays on alone` : `the run ends for ${mateTag}`;
    const message = quitting
      ? `QUIT TO MENU?\n\nYou lose the ${lost}\nfrom this run${coop ? `,\nand ${leaving}` : ''}.`
      : coop
        ? `MENU\n\nthe run keeps going!\npress Esc or P\nor tap to go back\n\nmap seed ${this.citySeed}`
        : `PAUSED\n\npress Esc or P\nor tap to resume\n\nmap seed ${this.citySeed}`;
    const overlay = this.add
      .container(0, 0, [
        // Tap anywhere to resume (touch has no Esc key).
        this.add
          .rectangle(0, 0, cam.width, cam.height, 0x05060a, coop ? 0.35 : 0.6)
          .setOrigin(0)
          .setScrollFactor(0)
          .setInteractive()
          .on('pointerdown', () => this.togglePause()),
        // Co-op: the run goes on behind a lighter backdrop, so the menu gets a panel of its own to stay readable.
        this.add
          .rectangle(cam.width / 2, cam.height / 2 + 42, Math.min(440, cam.width - 24), 340, 0x0d1226, coop ? 0.92 : 0)
          .setStrokeStyle(2, 0x2ef2ff, coop ? 0.6 : 0)
          .setScrollFactor(0),
        this.add
          .text(cam.width / 2, cam.height / 2, message, {
            fontFamily: 'monospace',
            fontSize: '24px',
            color: quitting ? '#ff2e88' : '#2ef2ff',
            align: 'center',
          })
          .setOrigin(0.5),
      ])
      .setScrollFactor(0)
      .setDepth(150);
    this.pauseOverlay = overlay;

    const y = cam.height / 2 + 90;
    const button = (x: number, width: number, label: string, color: string, run: () => void) =>
      addButton(this, overlay, { x, y, width, height: 44, label, color, run });
    if (quitting) {
      button(cam.width / 2 - 170, 160, '[Y] quit', '#ff2e88', () => this.quitToMenu());
      button(cam.width / 2 + 10, 160, '[N] keep playing', '#2ef2ff', () => this.setConfirmingQuit(false));
    } else {
      button(cam.width / 2 - 110, 220, '[Q] quit to menu', '#ff2e88', () => this.setConfirmingQuit(true));
      if (canFullscreen(this)) addButton(this, overlay, { x: cam.width / 2 - 110, y: y + 56, width: 220, height: 44, label: '[F] fullscreen', color: '#2ef2ff', run: () => toggleFullscreen(this) });
    }
  }

  private setConfirmingQuit(confirming: boolean) {
    this.confirmingQuit = confirming;
    this.drawPauseOverlay();
  }

  /** Gives up the run: nothing is banked (GAME_DESIGN section 9, leaving mid-run). */
  private quitToMenu() {
    // The pause outlives the scene change unless it is released here.
    this.time.paused = false;
    this.tweens.resumeAll();
    // Co-op: quitting mid-run leaves the room too: the host plays on alone, or the guest's run ends (onMateGone).
    this.net?.transport.close();
    this.scene.start('menu');
  }

  /** Top-right pause button, mainly for touch screens (no Esc key there). */
  private createPauseButton() {
    const size = 40;
    const bg = this.add.rectangle(0, 0, size, size, 0x0d1226, 0.7).setOrigin(0).setStrokeStyle(2, 0x2ef2ff, 0.6);
    const bars = this.add.graphics().fillStyle(0x2ef2ff, 0.9).fillRect(13, 11, 5, 18).fillRect(22, 11, 5, 18);
    const button = this.add.container(this.scale.width - size - 12, 12, [bg, bars]).setScrollFactor(0).setDepth(140);
    // Children of a scrollFactor-0 container need their own scrollFactor 0, or hit-testing drifts with the camera.
    bg.setScrollFactor(0);
    bars.setScrollFactor(0);
    // A bit bigger than it looks, so it's easy to hit with a thumb.
    bg.setInteractive(new Phaser.Geom.Rectangle(-8, -8, size + 16, size + 16), Phaser.Geom.Rectangle.Contains).on('pointerdown', () => {
      if (!this.paused) this.togglePause();
    });
    return button;
  }

  /** Centred on wide screens; on phones it sits left of the pause button so it clears the HP bar. */
  private placeClock(width: number) {
    const narrow = width < 600;
    this.clockText.setFontSize(narrow ? 22 : 28).setOrigin(narrow ? 1 : 0.5, 0).setX(narrow ? width - 64 : width / 2);
  }

  private onResize(size: Phaser.Structs.Size) {
    this.pauseButton.setPosition(size.width - 52, 12);
    this.hud.setWordWrapWidth(size.width - 80);
    this.placeClock(size.width);
  }
}
