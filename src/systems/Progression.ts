import Phaser from 'phaser'
import { CACHES, CREDITS, DASH, LEVELING, PASSIVE_SLOTS, PLAYER, WEAPON_SLOTS } from '../data/balance'
import { CYBERWARE, isCyberwareId, type CyberEffects } from '../data/cyberware'
import {
  FALLBACK_UPGRADES,
  SKILLS,
  getPassiveStats,
  maxSkillLevel,
} from '../data/skills'

/** The player's live stats: base values from balance.ts plus all passive and cyberware bonuses. */
export interface PlayerStats {
  maxHp: number
  /** HP regenerated per second. */
  hpRegenPerSec: number
  /** Part of hpRegenPerSec that each passive adds (the rest is base regen). For the run stats. */
  hpRegenBySkill: Record<string, number>
  /** Percent off every hit the player receives (passives and cyberware added together). */
  damageReductionPct: number
  /** Damage dealt back to an enemy whose touch reaches the player, blocked or not. */
  retaliationDamage: number
  /** Hits the shield absorbs when fully charged (0 = no shield). */
  shieldHits: number
  /** Time (ms) for the shield to get one hit back. */
  shieldRechargeMs: number
  moveSpeed: number
  /** Multiplier on all damage the player deals (1 = no bonus). */
  damageMult: number
  /** Pixels covered by one dash (it always takes DASH.durationMs). */
  dashDistance: number
  /** Credit chips this close start flying to the player. */
  magnetRadius: number
  /** Multiplier on the targeting range of active skills (not area sizes or minimum ranges). */
  weaponRangeMult: number
  /** Multiplier on how fast timed hack steps progress. */
  hackSpeedMult: number
  /** Enemies within `radius` move `pct` percent slower (Proximity Sensors). */
  enemySlow: { pct: number; radius: number } | null
  /** Ranged enemies shooting at the player aim up to this many degrees off. */
  enemyAimSpreadDeg: number
  /** Chance (0..1) an enemy bullet is turned back instead of hitting. */
  ricochetChance: number
  /** Periodic zap of nearby enemies (Discharge Plates). */
  discharge: CyberEffects['discharge'] | null
  /** Optic Nerve HUD: compass needle to the nearest usable camera pole or ATM. */
  poiCompass: boolean
}

export type Upgrade =
  /** Learn a skill (toLevel 1) or raise one the player already has. */
  | { type: 'skill'; skillId: string; toLevel: number }
  /** Restores this fraction of max HP (fallback choice). */
  | { type: 'heal'; fraction: number }
  /** Grants credits for the run (fallback choice, or the contents of a data cache). */
  | { type: 'credits'; amount: number }
  /** Unlocks a cyberware piece at the ripdoc once the run ends (data caches only). */
  | { type: 'blueprint'; cyberwareId: string }

/** XP needed to go from `level` to `level + 1`. */
export function xpToNextLevel(level: number): number {
  return Math.round(LEVELING.xpForLevel2 * LEVELING.xpGrowth ** (level - 1))
}

/** Player level, XP, owned skills and the stats derived from them. */
export class Progression {
  level = 1
  /** XP collected toward the next level. */
  xp = 0
  /** Owned skills (weapons and passives) and their levels, in the order they were picked up. */
  readonly skills = new Map<string, number>()
  /** Shared by reference with the player and weapons; rewritten in place by recomputeStats(). */
  readonly stats: PlayerStats = {
    maxHp: 0,
    hpRegenPerSec: 0,
    hpRegenBySkill: {},
    damageReductionPct: 0,
    retaliationDamage: 0,
    shieldHits: 0,
    shieldRechargeMs: 0,
    moveSpeed: 0,
    damageMult: 1,
    dashDistance: 0,
    magnetRadius: 0,
    weaponRangeMult: 1,
    hackSpeedMult: 1,
    enemySlow: null,
    enemyAimSpreadDeg: 0,
    ricochetChance: 0,
    discharge: null,
    poiCompass: false,
  }
  /** Installed cyberware ids, fixed for the run. */
  private readonly cyberware: string[]

  constructor(startingSkill: string, cyberware: string[] = []) {
    this.cyberware = cyberware.filter(isCyberwareId)
    this.skills.set(startingSkill, 1)
    this.recomputeStats()
  }

  get xpNeeded() {
    return xpToNextLevel(this.level)
  }

  /** Adds XP and returns how many levels were gained (can be more than one). */
  addXp(amount: number): number {
    this.xp += amount
    let gained = 0
    while (this.xp >= this.xpNeeded) {
      this.xp -= this.xpNeeded
      this.level++
      gained++
    }
    return gained
  }

  /** Owned skill ids of one kind, in pickup order. Each kind has its own slot group. */
  ownedOfKind(kind: 'weapon' | 'passive'): string[] {
    return [...this.skills.keys()].filter((id) => SKILLS[id].kind === kind)
  }

  hasFreeSlot(kind: 'weapon' | 'passive'): boolean {
    const slots = kind === 'weapon' ? WEAPON_SLOTS : PASSIVE_SLOTS
    return this.ownedOfKind(kind).length < slots
  }

  /** Every upgrade that could be offered right now: level-ups for owned skills, plus new skills while a slot is free. */
  private offerPool(): Upgrade[] {
    const options: Upgrade[] = []
    for (const [id, lvl] of this.skills) {
      if (lvl < maxSkillLevel(id))
        options.push({ type: 'skill', skillId: id, toLevel: lvl + 1 })
    }
    for (const id of Object.keys(SKILLS)) {
      if (this.skills.has(id) || !this.hasFreeSlot(SKILLS[id].kind)) continue
      options.push({ type: 'skill', skillId: id, toLevel: 1 })
    }
    return options
  }

  /**
   * Whether `u` could still be taken. Co-op choices wait until the player opens them, so an offer shown earlier and put
   * off can go stale (that skill level taken since, or its slot group full).
   */
  stillOffered(u: Upgrade): boolean {
    if (u.type !== 'skill') return true
    return this.offerPool().some((o) => o.type === 'skill' && o.skillId === u.skillId && o.toLevel === u.toLevel)
  }

  /** Random distinct upgrade choices. On a reroll, pass the previous choices: those are only repeated if the pool is too small. */
  rollUpgrades(count = LEVELING.choices, previous: Upgrade[] = []): Upgrade[] {
    const options = this.offerPool()
    if (options.length === 0) {
      return [
        { type: 'heal', fraction: FALLBACK_UPGRADES.heal.fraction },
        { type: 'credits', amount: FALLBACK_UPGRADES.credits.amount },
      ]
    }
    const seen = (u: Upgrade) =>
      previous.some(
        (p) =>
          p.type === 'skill' && u.type === 'skill' && p.skillId === u.skillId,
      )
    // Shuffled, with anything shown on the previous roll last.
    const ordered = (list: Upgrade[]) => [
      ...Phaser.Utils.Array.Shuffle(list.filter((u) => !seen(u))),
      ...Phaser.Utils.Array.Shuffle(list.filter(seen)),
    ]
    const isNew = (u: Upgrade) => u.type === 'skill' && u.toLevel === 1
    const newSkills = ordered(options.filter(isNew))
    const upgrades = ordered(options.filter((u) => !isNew(u)))

    // Aim for (count - newSkillChoices) upgrades and newSkillChoices new skills.
    // When one group runs short, the other fills the gap.
    const wantNew = Math.min(LEVELING.newSkillChoices, count)
    let takeNew = Math.min(wantNew, newSkills.length)
    const takeUpgrades = Math.min(count - takeNew, upgrades.length)
    takeNew = Math.min(count - takeUpgrades, newSkills.length)
    return [...upgrades.slice(0, takeUpgrades), ...newSkills.slice(0, takeNew)]
  }

  /**
   * What a data cache holds: usually credits (CACHES.creditChance), rarely a cyberware blueprint (CACHES.blueprintChance),
   * otherwise one random entry from the same pool as level-ups, so the slot rules apply.
   * `lockedBlueprints` are the blueprints not found yet; with none left, their share holds upgrades.
   * With nothing useful in the pool, the upgrade share holds credits.
   */
  rollCacheContents(lockedBlueprints: string[] = []): Upgrade {
    const roll = Math.random()
    const credits = (): Upgrade => ({
      type: 'credits',
      amount: Phaser.Math.Between(CACHES.creditAmount.min, CACHES.creditAmount.max),
    })
    if (roll < CACHES.creditChance) return credits()
    if (roll < CACHES.creditChance + CACHES.blueprintChance && lockedBlueprints.length > 0)
      return { type: 'blueprint', cyberwareId: Phaser.Utils.Array.GetRandom(lockedBlueprints) }
    const options = this.offerPool()
    if (options.length === 0) return credits()
    return Phaser.Utils.Array.GetRandom(options)
  }

  /** True when a reroll could show something different (more options than fit on one screen). */
  canReroll(count = LEVELING.choices): boolean {
    return this.offerPool().length > count
  }

  /** Records a skill upgrade. Healing is applied by the scene, which owns the player. */
  apply(upgrade: Upgrade) {
    if (upgrade.type !== 'skill') return
    this.skills.set(upgrade.skillId, upgrade.toLevel)
    this.recomputeStats()
  }

  /** Re-sums every passive and cyberware bonus from scratch (never adjusted incrementally). */
  recomputeStats() {
    let damageReductionPct = 0
    let retaliation = 0
    let shieldHits = 0
    const shieldRecharges: number[] = []
    let hpRegen = 0
    const regenBySkill: Record<string, number> = {}
    let moveSpeedPct = 0
    let damagePct = 0
    for (const [id, lvl] of this.skills) {
      if (SKILLS[id].kind !== 'passive') continue
      const p = getPassiveStats(id, lvl)
      damageReductionPct += p.damageReductionPct ?? 0
      retaliation += p.retaliationDamage ?? 0
      shieldHits += p.shieldHits ?? 0
      if (p.shieldRechargeMs) shieldRecharges.push(p.shieldRechargeMs)
      hpRegen += p.hpRegenPerSec ?? 0
      if (p.hpRegenPerSec) regenBySkill[id] = p.hpRegenPerSec
      moveSpeedPct += p.moveSpeedPct ?? 0
      damagePct += p.damagePct ?? 0
    }
    let dashPct = 0
    let magnetPct = 0
    let rangePct = 0
    let hackPct = 0
    let slowPct = 0
    let slowRadius = 0
    let aimSpread = 0
    let ricochet = 0
    let discharge: PlayerStats['discharge'] = null
    let poiCompass = false
    for (const id of this.cyberware) {
      const c = CYBERWARE[id].effects
      // Behaviour pieces: one source each for now. Should two ever overlap, they add up (slow, spread, ricochet).
      slowPct += c.enemySlow?.pct ?? 0
      slowRadius = Math.max(slowRadius, c.enemySlow?.radius ?? 0)
      aimSpread += c.enemyAimSpreadDeg ?? 0
      ricochet += c.ricochetChance ?? 0
      discharge ??= c.discharge ?? null
      poiCompass ||= !!c.poiCompass
      damageReductionPct += c.damageReductionPct ?? 0
      moveSpeedPct += c.moveSpeedPct ?? 0
      dashPct += c.dashDistancePct ?? 0
      magnetPct += c.magnetRadiusPct ?? 0
      rangePct += c.weaponRangePct ?? 0
      hackPct += c.hackSpeedPct ?? 0
    }
    this.stats.maxHp = PLAYER.maxHp
    this.stats.damageReductionPct = damageReductionPct
    this.stats.retaliationDamage = retaliation
    this.stats.shieldHits = shieldHits
    this.stats.shieldRechargeMs = shieldRecharges.length > 0 ? Math.min(...shieldRecharges) : 0
    this.stats.hpRegenPerSec = PLAYER.hpRegenPerSec + hpRegen
    this.stats.hpRegenBySkill = regenBySkill
    this.stats.moveSpeed = PLAYER.moveSpeed * (1 + moveSpeedPct / 100)
    this.stats.damageMult = 1 + damagePct / 100
    this.stats.dashDistance = DASH.distance * (1 + dashPct / 100)
    this.stats.magnetRadius = CREDITS.magnetRadius * (1 + magnetPct / 100)
    this.stats.weaponRangeMult = 1 + rangePct / 100
    this.stats.hackSpeedMult = 1 + hackPct / 100
    this.stats.enemySlow = slowPct > 0 ? { pct: slowPct, radius: slowRadius } : null
    this.stats.enemyAimSpreadDeg = aimSpread
    this.stats.ricochetChance = Math.min(1, ricochet)
    this.stats.discharge = discharge
    this.stats.poiCompass = poiCompass
  }
}
