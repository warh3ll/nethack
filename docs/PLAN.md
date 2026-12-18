# Build Plan

Checklist of the main features, derived from `GAME_DESIGN.md` (which wins if the two disagree). Tick items off as they land; reorder freely. Each item should leave the game playable. This is a menu, not a schedule: pick whatever sounds fun next.

Legend: `[x]` done, `[ ]` to do. Section numbers refer to the design doc.

## Already in game

- [x] Player movement, health, invulnerability window, pause (s4)
- [x] Enemy swarm (Drone) with pooling and ramping spawn rate (s6)
- [x] Auto-Pistol, Virus and Railgun damage skills (s5)
- [x] XP from kills and level-up picker (s5)
- [x] Hack server objective with prompts: IP, password, smack, inject, PIN (s7, s8)
- [x] Objective panel and objective marker (s7)
- [x] Skill bar, split into 5 active + 5 passive slots (s5)
- [x] Large bounded map (10000x10000) with visible wall, camera follow and background grid (s7)
- [x] Parallax city backdrop behind the map, visible past the wall (s7)
- [x] Compass to the closest unfinished objective; objectives in any order (s7)
- [x] Random per-run objectives, 3-5, max two of a type, at least one hack, one near the start (s7)
- [x] All four objective types: Hack server, Grab encryption key (Goon), Steal secrets (outposts), Connect servers (s7). Steal secrets is switched off for now (`RUN_GENERATION.disabled` in `objectives.ts`), the code stays
- [x] Extraction point, "log out" prompt, countdown, win (s7)
- [x] Game over on HP 0, results screen on win and death (s7)
- [x] Goon miniboss and Marksman ranged enemy with a shared, time-scaled spawn pool (s6)
- [x] Credit chip drops with magnet pickup (s6, s9)
- [x] Passive stat system, re-summed from scratch, with four passives (s5)
- [x] Fallback level-up choice (heal) when nothing is useful (s5)
- [x] GitHub Pages playtest deploy (`.github/workflows/pages.yml`)

## Work packages (suggested next)

Roughly in the order I'd do them. Each is a few sessions' worth at most and leaves the game playable.

### A. HUD and run polish (small, do first)

- [x] Run clock shown as its own HUD element (it's currently in the one-line text with `lv`, `kills`, `credits`, `enemies`) (s7, s10)
- [x] Remove the enemies counter; credits counter stays; items-found counter once caches exist (s10)
- [x] Extraction bonus credits on win (15, in `balance.ts`) added to the run's credits (s9)
- [x] Verify the 3-5 objective rule, the extraction-cancel rule and the results screen against the design doc in one playtest pass

### B. Skills and level-up rules (the biggest gap in the core loop)

- [x] Separate offer rules for active vs passive slots: when one group is full, only offer upgrades there plus the other group (s5). `Progression.offerPool()` checks the free slot per kind; not yet reachable in play since there are fewer than 5 skills per group
- [x] One reroll per level-up, and skip (s5)
- [x] Fallback choice when nothing is useful: heal 30% of max HP or 15 credits (s5)
- [x] Remaining damage skills: all 7 damage skills exist (Auto-Pistol, Virus, Railgun, Scatter Gun, Synaptic Overload, EMP Shock, Rootkit; the roster was raised from 6 to 7) (s5)
- [x] Black ICE became Defensive Matrix: a shield that absorbs a hit and recharges, plus retaliation on every touch, with shield and spike animations (s5)
- [x] Both weapon skills and passive skills should only have 3 levels. Old levels 1, 3 and 5 kept; Virus spread and Rootkit hijack stay at 1 at every level, and Synaptic Overload hack time is 500/400/300 ms
- [x] Uncapped player level with a rising XP curve: x1.2 per level (`LEVELING.xpGrowth`) (s5)
- [x] Combat Drone, an 8th damage skill (roster stays TBD in the design doc): a hovering turret within 50 px of the player, 100 ms between pellets, 100-shot magazine and a 4 s reload with a small bar. `entities/CombatDrone.ts`, stats in `skills.ts`, placeholder `combat-drone` texture in `BootScene.ts`; damage numbers merge per 500 ms (`DAMAGE_NUMBERS.mergeMsBySkill`)

### C. Data caches

- [x] Caches scattered randomly on the map, rare; compass/marker does not point to them (s3, s5). Placed at run start (`systems/Caches.ts`, `CACHES` in `balance.ts`); inert until opening lands
- [x] Opening a cache grants a skill/passive using the slot rules; the player can only take it or discard it, and the cache is removed either way (s5). `Progression.rollCacheContents()`; credits if the pool is empty
- [x] Most caches hold credits instead of an upgrade: 75% credits, 25% upgrade (s5). `creditChance` and `creditAmount` (random 5-15) in `CACHES`
- [x] Cache-opening UI (`CachePicker`, press E or tap the prompt) and the blueprints-found counter in the HUD (s10)
- [x] Rare cyberware blueprints, 2.5% of caches (`blueprintChance` in `CACHES`), taken from the upgrade share so upgrades end up at 22.5%; once every blueprint is found that share is upgrades again. Banked like credits: kept on death or extraction, forfeited on quit. Listed by name on the results screen (s4b)
- [ ] Optional: rare cache drop from enemies (s5)

### D. Meta loop: save, menu, ripdoc, cyberware (turns it into a game you return to)

Best done together, in this order:

- [x] Credits persist across runs (kept on death) (s9). `systems/Account.ts`
- [x] Save to localStorage (s9). `systems/Save.ts`; saved only when a run ends, so leaving mid-run forfeits that run's credits
- [x] Export/import save code buttons in the main menu (s9). `ui/SaveCodeDialog.ts`; importing asks for confirmation first
- [x] Main menu scene: start run, ripdoc (s9). `scenes/MenuScene.ts`. Results screen offers reboot or main menu; pause screen offers quit to menu, which forfeits the run's credits
- [x] Cyberware data file (`src/data/cyberware.ts`: slot, cost, shop or blueprint, effects), first list from `docs/CYBERWARE.md`. Save format v2 stores installed cyberware and found blueprints; v1 saves and codes still load
- [x] Ripdoc screen (`scenes/RipdocScene.ts`, [R] in the menu): list by slot on the left, silhouette with slot markers on the right (stacked on phones), buy with a confirm step, blueprint pieces hidden until found. Placeholder silhouette in `BootScene`; art for a piece goes in as texture `cyberware-<id>`
- [x] Simple stat cyberware applied at run start through the same re-sum as passives (`Progression.recomputeStats`): damage reduction %, run speed, dash distance, magnet radius, targeting range, hacking speed. Firewall is now 3/6/9% and all damage-reduction percentages add up
- [x] Cyberware with behaviour: proximity slow (faint ring shows the zone), aim spread on enemy shots, discharge zap (`systems/Discharge.ts`), ricochet, Optic HUD compass needle. Feel numbers in `CYBER_FX` (`src/data/cyberware.ts`); damage from cyberware shows on the results screen under the piece's name
- [x] Fast runs award more credits: the extraction bonus is 100 up to 3:00, falls in a straight line to 15 at 6:00 and stays at 15 after (`CREDITS.extractionBonus` in `balance.ts`, used in `GameScene.endRun`)

### E. Enemies and difficulty

- [x] Enemy difficulty scaling with the run clock beyond the Marksman chance: hp, damage, spawn rate (s6). Moved into J (Balance), steps 2 and 3
- [ ] More enemy types joining over time (designs TBD): a fast one, a tank, an elite? Needs a design session (s6)
- [ ] Decide whether difficulty also scales with objectives completed (open question in s7)
- [x] Add the Dash mechanic for the player, pressing space will perform a dash, has to be in combination with a direction (any of the 8 directions)

### F. More objective types (optional, after the above)

Candidates from the design doc: boss fight, defend a point, retrieve an item, eliminate a target. None are decided, so pick one and write it into the design doc first (s7).

- [x] Camera pole: optional three-step hack (hold E, PIN, type "reveal") that unlocks a minimap for the rest of the run (s7). `systems/CameraHack.ts`, `entities/CameraPole.ts`, `ui/Minimap.ts`; numbers in `CAMERA_POLE` and `MINIMAP`. The pole texture is a generated placeholder (`camera-pole` in `BootScene.ts`)
- [x] ATMs: optional interactive element. The player can channel funds from the megacorps from their ATMs with a short decryption. Waves spawn from the closest spawning point while channeling (5 s: drone and marksman, 10 s: two heavies, 15 s: a goon). Maximum channeling of funds for 20 seconds, if the player leaves the circle, that ATM is disabled for the rest of the run. 4-6 ATMs per map. `systems/Atms.ts`, `entities/Atm.ts`, numbers in `ATMS` and `LIGHTING.atm`; the `atm` texture is a generated placeholder in `BootScene.ts`. Not on the minimap yet

### H. Street-level city (s6, s7)

Replaces the open map with a generated city. In this order, each step leaves the game playable. Prototype numbers so far: 64 px tiles, map 10240 px, avenues 576 px and streets 448 px between buildings, alleys 128 px.

- [x] Generator and look: seeded city data, placeholder streets and buildings, no collision yet. `systems/City.ts`, `entities/CityView.ts`, numbers in `data/city.ts`. Reserved plazas and a fixed number of alleys are in the generator already. `?seed=123` in the URL replays a map, and the pause screen shows the seed
- [x] Placement: player start and extraction in the middle of the start plaza, Grab encryption key and Steal secrets on the reserved plazas, servers on the sidewalk in front of a building (`systems/CitySpots.ts`), caches off the road, camera pole on a sidewalk. A seed now replays the whole layout, not just the streets
- [x] Collision, flow field and spawn points together: solid buildings (anything overlapping one is pushed out after every physics step, `Navigation.pushOut`), enemies follow one shared flow field and walk straight at the player when they can see it (`systems/Navigation.ts`, `NAVIGATION` in `balance.ts`), 6 factories and about 100 small exits replace the spawn ring (`systems/SpawnPoints.ts`, `systems/Spawner.ts`, counts in `city.ts`). A spawn point is active by world distance only (`SPAWN_POINTS` in `balance.ts`), and fewer active points nearby means some spawns are skipped, so sparse areas are quieter. Every spawn point flashes before its enemy steps out (factories longer). Swarm enemies farther than 2600 px are recycled. A guard (the Goon) walks back to his post through the streets. Factories and exits are placeholder drawings until the art exists
- [x] Destructible factories that release small groups after their flash; destroying one lowers the overall spawn rate. A factory flashes for 2 s and then lets out 3-5 enemies side by side, each rolling its own type. Its core stands on the sidewalk by the door and is shot like an outpost (`factoryCore` in `ENEMIES`); below half hp the factory shows cracks and a red core, and once destroyed it goes dark (OFFLINE), never spawns again and every factory down takes 8% off the spawn rate of the whole map (`SPAWN_POINTS` in `balance.ts`, `systems/Factories.ts`). Caches and the camera pole keep off factory fronts
- [x] Shots: buildings stop bullets, guns need a clear line, Marksman and Goon too; hacking skills reach through walls. Any bullet inside a building dies after the physics step it got there (player and enemy bullets alike). Guns skip targets they can't hit and take the best one they can; the Marksman and Goon hold their shot until they see the player, then fire at once. Virus, Synaptic Overload, EMP Shock and Rootkit are unchanged
- [x] Dressing: lane markings, crosswalks, non-solid props, street layout on the minimap. Lane dashes run down the middle of every road and a crosswalk crosses it where it meets a junction (worked out from the road layout in `CityView.ts`). Lamps line every sidewalk and plaza edge, with the odd bin, bench, hydrant and so on (`entities/CityProps.ts`, numbers and sheet positions in `city.ts`); props never block anything and keep clear of objectives, caches, spawn points and the pole. The minimap draws buildings, plazas and factories under the dots, and a factory greys out there once destroyed
- [ ] Night lighting. First iteration is in: the city is dim and lit by Phaser lights from every street lamp, factory (orange, red when hurt, off when destroyed), server (cyan, green once hacked or connected), data cache and the camera pole. The city, props, servers, player and enemies are lit; bullets, effects and the UI are not. The player and every enemy get a still blob shadow under their feet (`SHADOWS` in `balance.ts`, `systems/Shadows.ts`; real light-blocking shadows are not planned) All the numbers (ambient darkness, light colours, radii, how many lights at once) are in `LIGHTING` in `balance.ts`; code in `systems/Lighting.ts`. Still to do: lit windows and neon signs once the building fronts are drawn (one light per lit window tile), objective pickups, muzzle flashes, and tuning the darkness by playtest
- [x] Subway exit, two camera poles, Destroy factories objective. The run now starts at a subway station on the start plaza and ends at another on a different plaza at least 3500 px away (`city.exit`, `entities/SubwayEntrance.ts`, placeholder `subway` texture in `BootScene.ts`). Once every objective is done the exit station's ring opens: stepping in starts a 5 s countdown, leaving the ring cancels it, no typing (`EXTRACTION` in `objectives.ts`). There are two camera poles at least 4000 px apart and hacking either one reveals the map and switches the other off (`CAMERA_POLE`). Every run has exactly one Destroy factories objective (2-3 factories, any of them count, `DESTROY_FACTORIES`), the compass points at the closest standing factory; Steal secrets stays switched off
- [ ] Districts for variety, and real building art (do together with "Real art and texture swap" in G)

#### Art to make (Henrik)

All at the same scale as the floor, player and drones: 32x32 px tiles, shown at 2x in game (64x64). Neighbouring tiles must line up at the edges. Placeholders are in `public/assets/city/` (`ground.png`, `building-1.png`, 256x128 px, and `props.png`): paint over them and keep the file names. `docs/art/` has the same sheets enlarged, with every tile labelled; those are only a guide, the game does not load them. Start with one building style and the ground sheet; the game runs on placeholders until then.

**Building style sheet** (one per style, about 25 tiles, fits an 8x4 sheet of 256x128 px):

- [ ] Roof, 9 pieces: 4 corners, 4 edges, and a centre that tiles seamlessly
- [ ] Roof details, 3-4 pieces the game scatters around: vents, AC units, antennas, skylights and the like. Rule (Henrik), in the game: at most one skylight (tile 6) and one antenna (tile 5) per roof, vents and AC units (3, 4) can repeat
- [ ] Front, 3 rows x 3 columns: top row, repeatable window row and street level, each with left end, middle and right end. 3 tiles (96 px) tall in total
- [ ] Front variants, 3-5 swappable street-level tiles: door (about 48 px tall, check against the player sprite), shopfront, neon sign
- [ ] More building styles once the first one works in game

Only the south side gets a front. The north, east and west sides just show the roof edge.

**Ground sheet:**

- [ ] Road surface
- [ ] Lane dashes, horizontal and vertical
- [ ] Crosswalks, horizontal and vertical
- [ ] Sidewalk, 9 pieces: 4 corners, 4 curb edges and a centre
- [ ] Alley surface
- [ ] Plaza surface

**Props sheet** (`props.png`, 256x64 px, 8x2 tiles; the guide is `docs/art/city-props-template.png`):

- [ ] Lamp, bin, hydrant, bench, planter, vending machine, bollard, cone (one tile each, the second row is spare for more)

**Spawn points:**

- [ ] Factory, one large whole image (for example 256x192 px); the generator fits it into a block and the leftover space becomes a yard
- [ ] Factory core, the visible part to shoot, by its door
- [ ] Factory damaged and destroyed versions
- [ ] Small exits, a single 32x32 tile each, placed in the street-level row: hatch, loading bay, subway exit

### I. Mobile (s8b)

Rough size: 3-5 focused sessions to "playable start to finish on a phone", plus whatever phone performance needs. Touch can be tested with desktop-browser emulation, but feel and speed need a real phone (Henrik).

- [x] Floating touch joystick for movement (`ui/TouchJoystick.ts`)
- [x] Tap and hold on objects: generous tap areas, only in range, one gesture per object. Smack (tap the server repeatedly), ATM decrypt (hold), camera pole hold step. Hold keeps going if the finger drifts; hold indicator raised above the thumb (offset in `balance.ts`)
- [x] Prompt panel layout: bottom half in portrait, right side in landscape, with a quick, smooth camera shift so the player stays in the uncovered part
- [x] On-screen keypad for PIN and IP (dots fill in automatically)
- [x] Word tiles for Password, Inject and the camera pole's "reveal": 8 tiles, at least 44 px high, wrong tap blinks red, used tiles dim in place. Code: `ui/TouchInteract.ts`, `ui/TouchPromptPanel.ts`, `ui/touchMode.ts`; numbers in `TOUCH_INTERACT` and `TOUCH_PROMPT` in `balance.ts`. Connect servers works by touch too (tap to grab, hold to attach, double tap anywhere to drop)
- [x] Fullscreen: button in the main menu and pause screen where supported (Android, desktop, iPad); iPhone uses Add to Home Screen (manifest and meta tags in `index.html`, `public/manifest.webmanifest`)
- [ ] Home-screen icon art to replace the placeholder `N` (`public/apple-touch-icon.png` 180 px, `icon-192.png`, `icon-512.png`) (Henrik)
- [ ] Touch buttons for keyboard-only screens: results screen (R/M), pause quit confirmation (Q/Y/N), main menu
- [ ] Phone layout check: orientation, notches, readable HUD
- [ ] Performance check on a real phone (lighting, swarm size) (Henrik)

## J. Balance

The game is quite unbalanced at the moment, both in terms of skills and progression, but also spawn rates. Typically the game is tough for maybe the first minute, then you get powerful really quick and the sense of agency is gone. Destroy a couple of factories and the chance of being overwhelmed is basically removed. I want to plan this with you, but here are some of my initial ideas.

Why it goes easy (found in the code, 2026-11-16):

- The spawn interval hits its 400 ms floor at 1:40 (`SPAWNING.intervalDecayPerSecond`), so after that only the enemy mix changes.
- Enemy hp and damage never change over the run; level 1 Synaptic Overload (20) and Railgun (25) already one-shot every Drone (10 hp) they reach.
- Factories supply most of the local swarm: picked twice as often as an exit and letting out 3-5 enemies instead of 1. Near one factory and three exits, about 70% of enemies come from the factory, so destroying it more than halves local spawns, on top of the 8% map-wide cut.
- Passives top out at +9% (OverClock, Firewall) while a second weapon roughly doubles damage output.

Agreed order and approach (each step leaves the game playable):

1. - [x] Multiply all health and damage numbers by 10, so that % upgrades aren't in the fractions (that often). Its own change with no feel change: player hp, regen, min damage taken, enemy hp, contact and bullet damage, every skill's damage, Defensive Matrix retaliation. Percentages, credits and XP stay as they are
2. - [x] Enemy difficulty over the run clock (moved here from E): swarm enemies (anything from a factory or small exit, ATM waves included) spawn with +5% hp and +5% damage per minute of run time (`ENEMY_SCALING` in `balance.ts`). Objective guards, outposts and factory cores keep their fixed numbers
3. - [x] Door spawns should increase over time so that destroying factories aren't making it too easy. The spawn rate now follows `SPAWNING.spawnRate` (1.1/s at the start, 2.5/s at 1:40, 3.5/s at 7:00, straight line between, held after) instead of stopping at 1:40, and small exits let out 1, then 1-2 from 3:00 and 1-3 from 5:00 (`SPAWNING.exitGroup`)
4. - [x] Reduce the power of skills across the board, improve passive numbers instead, there's currently no reason to pick a passive before a weapon (Claude did a first pass, Henrik balances after). Area skills trimmed about 20% at every level: Railgun 200/240/280, Synaptic Overload 160/260/360, EMP Shock 65/105/160. Passives: OverClock 10/20/30%, Firewall 8/15/22%, Healing Nanites 15/25/35 HP/s, Exoskeleton 8/15/22%, Defensive Matrix recharge 4/3/2 s and retaliation 60/120/200
5. - [x] At 3, 5 and 7 minutes an "Incoming enemy horde" alert, increasing in intensity: 25, 50 and 75 enemies in the player's vicinity. Decided: after the alert, every active spawn point near the player flashes and lets out its share, so the horde comes from readable places (enemies never just appear). In game: `HORDES` in `balance.ts` (times, counts, 5 s warning, range 450-1800 px, at least 4 spawn points); banner `ui/HordeAlert.ts`, spawning `Spawner.horde()`. Horde enemies get the run-clock scaling and still respect the enemy cap
6. - [x] Moving away feels empty outside the player's current location. Decided: target density, keep about N enemies (N grows over time) within a radius of the player and top up from spawn points when below it, favouring the direction the player is moving. In game: `DENSITY` in `balance.ts` (radius 1100 px, target 8 at the start, 25 at 3:00, 45 at 7:00, at most 2 extra openings every 0.6 s, points ahead weigh up to 4x), `Spawner.topUp()`. Quiet zones still shrink the target. First playtest: running down a street kept about 19 enemies around the player on average against 14 without it

### K. Online co-op (s9b)

Two players, one hosting in their browser, the other joining by room code. In this order, each step leaves solo play unchanged and playable. Online is the main way to test (Henrik): Claude tests with two browser tabs on one machine (host + guest), and Henrik with two devices, through the GitHub Pages build or the dev server. Rough size: the biggest package so far, larger than H. Step 1 alone is a few sessions.

1. - [x] Players as a list: everything that measures from "the player" handles two. The flow field leads to the nearest player, spawn ranges, top-up density, hordes and the far-enemy cleanup work per player, each skill belongs to a player, enemy targeting picks the nearest player, the compass works per player. Solo plays exactly as before. A dev-only local second player (URL flag, not a feature) is used for testing this step. In game: `systems/RunPlayer.ts` (one per player: character, progression, skills, cyberware), `GameScene.players` / `me` (the screen's own player). Each living player has their own spawn stream, density top-up and horde; nothing spawns next to any player; the flow field is built from every player's tile; each enemy walks and shoots at the nearest living player. Bullets, Virus infections and damage carry the owning player's index, so kills, XP and the results screen's damage rows are per player. Credit chips fly to whichever player's magnet catches them and count for the team. The XP rule from step 7 came along: own kills 100%, the teammate's 50% (`COOP.teammateXpShare`). A teammate needle (`P2 368m`) and a minimap dot show where the other player is. Dev only: `?p2` in the URL adds a second player on IJKL + U (dash) who takes the first level-up choice by itself. Still tied to the screen's own player until step 2: objectives (hack, cable, dossier, extraction), caches, ATMs and camera poles; a second player that dies just stays down (step 6)
2. - [x] Input split: keyboard, touch and network all feed the same move/dash/interact/type commands, so the host can drive the guest's character from network input. In game: `PlayerCommands` in `systems/PlayerInput.ts` (move, dash, interact pressed and held, typed keys, keypad keys and word tiles; plain data, ready to send). `LocalControls` makes them from the keyboard and touch (a tap on an object is interact, a hold is interact held), `DevSecondControls` from IJKL/U/O for `?p2`; a network source plugs in the same way. Each frame every player's commands go to their character, the objectives, the ATMs and the caches. Objectives (`systems/Objectives.ts`) and ATMs (`systems/Atms.ts`) now work per player with Henrik's co-op rules (s9b): shared server hacks with one typist, cable only for the carrier, the ATM's channeler stays, any player does any pole step. Hack-speed cyberware counts for whoever is doing the step. The step 6 extraction rule came along: every living player has to be in the ring. Still only on this screen: the cache picker (each player's own roll is step 7) and the touch prompt panel (it types straight into the screen's own player's prompt)
3. - [x] State over the network: stable IDs for pooled enemies, bullets and pickups; compact state updates from the host about 15-20 times a second; a guest mode that draws the host's world without running AI or spawning itself, moves its own character instantly, and plays effects (damage numbers, explosions, flashes) from events. In game: `src/net/`. `protocol.ts` lists every message; `Transport.ts` has the dev link (`BroadcastTransport`: two tabs of one browser), and PeerJS goes behind the same interface in step 4; `session.ts` is a dev stand-in for the lobby (`?net=host` in one tab and `?net=guest` in another pair up from the menu, and again whenever both are back in the menu). Both screens build the same city from the host's seed. The host (`HostSync`) sends `COOP.snapshotsPerSecond` (20) updates a second: players, enemies packed in binary (13 bytes each, named by `Enemy.netId`), credit chips (`CreditChip.netId`), the state of objectives, ATMs, factories and spawn flashes, the clock, credits and blueprints, and everything that happened since the last update (shots, damage, heals, skill effects through the `NET_FX` scene event, level-ups, upgrades, hordes, caches, run end). The guest (`GuestSync`) shows the world `COOP.interpolationDelayMs` (100 ms) behind, smoothing between updates. It runs no AI, spawning or damage. Bullets are fired again on the guest and fly there on their own; the guest's own shots leave from where it stands. The guest moves its own character and sends its commands and position every frame. The host puts the guest's character where the guest says, without correcting it (cheating doesn't matter in co-op, and this avoids rubber-banding). The guest's HP, shield, level, XP and kills come from the host, and the host still picks the guest's upgrades (first choice) until step 5. The guest's touch prompt panel sends its keys and words with its commands. At run end the guest gets their own results screen and banks the team's credits and blueprints into their own save; from the results screen both players go back to the menu (the lobby, from step 4). Still to come: the host's pause screen and level-up picker stop both screens (done in step 5); the cache picker shows on the host's screen (done in step 5); a guest at 0 HP stays down, and the host dying ends the run for both (done in step 6). A browser stops a tab that isn't visible, so two-tab testing needs both windows on screen. For the same reason the game stops for both players if the host's tab goes to the background (step 9)
4. - [x] Connection and lobby: PeerJS with its free public server. Main menu gets Co-op → Host (room code + join link) / Join (enter code). Both players shown, ready up, host starts the run with the host's seed. Each player brings their own save and cyberware. First version playable online from here. In game: `[O] CO-OP` in the main menu opens the lobby (`LobbyScene`). `[H]` hosts a room: a `COOP.roomCodeLength` (5) letter-and-digit code (no 0/O or 1/I to mix up) and a join link (`?join=CODE`) with a copy button. `[J]` asks for the code; a wrong code, or no answer within `COOP.joinTimeoutMs` (15 s), says so. Opening the link goes straight into the room. Both players are listed with their ready state and how much cyberware they bring; `[R]` readies up, and the host starts with `[Enter]` once both are ready. The run uses the host's seed, and each player brings their own cyberware and banks into their own save. `src/net/peer.ts` puts PeerJS (`PeerTransport`, one reliable binary connection through the free public broker at 0.peerjs.com) behind the same `Transport` interface as the dev tabs. After a run the results screen offers `[R] new run` (once both players have pressed it, the next run starts straight away on a new seed from the host; the first to press sees who it is waiting for) and `[M] return to lobby` (back to the room, still linked, and the teammate's screen follows). If the teammate leaves meanwhile, the results screen says so and either button goes to the lobby with that notice. Solo keeps `[R] reboot` and `[M] main menu`. `[Esc]` leaves the room and tells the teammate; if either player leaves or the link drops, the other is told and the room closes (the host opens a new one). A third player trying to join is turned away. Also fixed a Phaser 4.2.1 keyboard bug that could fire one key press two or three times when several key events arrive in one frame (`src/ui/keyboardFix.ts`): it undid ready toggles and could double letters when typing a hack prompt fast. Not yet tried: two different machines or networks; WebRTC between some networks (strict NAT, some mobile carriers) needs a TURN relay, which the free setup doesn't have (step 10)
5. - [x] No pause in co-op: level-up indicator in the HUD, Tab (or tap the indicator) opens the picker while the world keeps running, several level-ups can wait; hack typing doesn't slow the world (already in, from step 3); the cache choice doesn't pause; no pause screen, quitting from a menu that doesn't stop the run. In game: in co-op nothing pops up or stops. Level-ups and cache choices queue up for each player on their own screen, and a HUD indicator (`ChoiceIndicator`, under the stats line) shows what is waiting, e.g. `[TAB] LEVEL UP x2  CACHE`. Tab, or a tap on the indicator, opens the next one, level-ups first. While a picker is open the world runs on and that player stands still with no protection, but their weapons keep firing (Henrik's call, which settles the open question in 9b). Tab or Esc (or the `[TAB] later` button) puts the choice off again; it keeps the same offer and rerolls left, so reopening is no free reroll, unless the offer went stale meanwhile, in which case it is rolled again (`Progression.stillOffered`). The guest picks for themselves now: their screen rolls the offer and sends the pick to the host (`pick` message), which applies it to the guest's character. Skills show at once on the guest; heals, credits and blueprints come from the host. The cache part of step 7 came along (Henrik's call): opening a cache gives each player their own roll and take/discard choice, waiting behind the same indicator, and a blueprint both players roll counts once. Esc/P or the pause button opens a MENU that doesn't stop the run (quit to menu with a confirm, fullscreen); that player stands still while it is open. A picker or the menu still open when the run ends, or when the player dies, closes. Solo is unchanged: the picker pops up by itself and stops the run, and Esc pauses. The pickers' 300 ms arm delay now counts real time, so a stutter can't swallow a deliberate key press
6. - [x] Downed and revive: at 0 HP a player goes down; a 30 px revive ring, 5 s standing in it raises them (placeholder: back with 30% HP, no bleed-out, enemies ignore a downed player; numbers in `balance.ts`). Run lost when both are down. (Extraction needing every standing player in the ring is already in, from step 2). In game: at 0 HP a co-op player goes down (they lie in the death pose) and the run goes on. A green ring (`ReviveRings`) marks them, with an arc that fills while a standing teammate is within `COOP.reviveRadius` (30 px) of them. After `COOP.reviveMs` (5 s) they are back up with `COOP.reviveHpFraction` (30%) of their max HP and the usual short invulnerability after a hit; stepping out of the ring starts it over, and being hit doesn't. Under the clock, the downed player's screen says YOU ARE DOWN and the teammate's says P2 IS DOWN with how to revive (the teammate needle already points the way). While down: no moving, no weapons, no regeneration, no XP from kills, no bleed-out; enemies and their shots ignore the body, and shots pass over it instead of being soaked up. A downed carrier drops the cable, a downed typist's prompt passes to the teammate if they are in range, and a downed ATM channeler counts as leaving the ring, so that ATM switches off (as with a death in solo). The run is lost when both are down. The host going down no longer ends the run. The dev `?p2` second player follows the same rules. Revive progress goes to the guest with each update, and the revive burst goes as an event
7. - [x] Rewards: own kills give 100% XP, the teammate's 50%, at any distance; credit chips, cache rolls and blueprints go to both players in full (each gets their own cache roll and choice: already in, from step 5); each player banks into their own save at run end. In game: this was already in from steps 2 to 5 and is now checked end to end over PeerJS, with two separate saves. Every damage source carries its owner, so a kill counts for whoever made it (the guest's weapons too, far from the host). The killer gets all its XP and the standing teammate `COOP.teammateXpShare` (50%), at any distance; a downed player gets none (see step 6). Credits (chips, ATMs, the credits fallback) and blueprints are the team's, one count for both screens, and at run end each player banks the team's total (extraction bonus included) and every blueprint into their own save. Also: the level-up indicator no longer shows over the results screen. Not changed: level-ups still waiting when the run ends are simply lost, as in solo
8. - [x] Bigger swarm when together: multiplier on spawn rate, top-up density, horde size and the enemy cap for the second player (placeholder x1.5 in `balance.ts`). In game: how together the two standing players are runs from fully together (within `COOP.togetherWithin`, 600 px) to fully apart (beyond `COOP.apartBeyond`, 2200 px, where their density circles no longer overlap), in a straight line between (`GameScene.coopSwarm`). Together, the pair faces `COOP.swarmMultiplier` (x1.5) of a solo swarm: each player's spawn stream and horde share drop to 75%, and the shared density target grows to x1.5. Apart, each player faces a normal solo swarm of their own. With one player down, the one standing faces a solo swarm. The enemy cap (and the enemy pool, on both screens) is x1.5 in a two-player run: 600 instead of 400. Measured over 10 s of run time against solo: x1.50 spawns together, x1.75 halfway, x2.00 apart; first horde 38 + 38 together and 50 each apart
9. - [x] Disconnects: guest leaves → host plays on solo; host leaves → the run ends for the guest, who keeps the team's credits and blueprints (no extraction bonus). In game: closing or reloading the tab, or quitting from the menu, ends the link on purpose (`pagehide` in `peer.ts`), so the other player is told at once. A link that just drops (lost Wi-Fi, a hung tab) is caught by pings: both sides ping every `COOP.pingMs` (1 s) and answer each ping, and `COOP.linkTimeoutMs` (10 s) of silence counts as gone. When the guest goes (`GameScene.onMateGone`), the host sees "P2 LEFT THE RUN" for a few seconds; the guest's character, drone and skill effects leave the map; the swarm goes back to solo size; and solo rules come back (pause and pickers stop the run, slow motion while typing). When the host goes, the guest's results screen is headed "P1 LEFT THE RUN". Once the teammate has left, the results screen's new run is a solo run, and return to lobby opens a fresh lobby. A tab in the background tells the other side, which shows a line under the clock; when it's the host's tab, the guest stands still until it's back (the host's game has stopped). Fixed along the way: a solo run started from the menu after a co-op run picked up the old co-op link
10. - [ ] Playtest across two real networks and on a phone as guest (Henrik). If some networks can't connect, add a relay server (needs an account somewhere)

### X. Polish and release

- [x] Results screen run stats: damage per skill (number and %), HP healed per source, distance travelled
- [x] Floating damage numbers over enemies, coloured like the skill that did the damage
- [ ] Balance pass on `src/data/` once B, C and D exist (Henrik)
- [ ] Real art and texture swap in `BootScene.ts`, boundary wall textures (s10)
- [ ] Audio (s10)
- [ ] Playtest build review with outside testers via GitHub Pages
- [ ] itch.io HTML5 build and upload (CLAUDE.md)

