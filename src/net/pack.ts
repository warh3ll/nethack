import { ENEMIES } from '../data/balance';
import type { CreditChip } from '../entities/CreditChip';
import type { Enemy } from '../entities/Enemy';
import type { RunPlayer } from '../systems/RunPlayer';
import type { PlayerNet } from './protocol';

/** Enemy types by number, so a type fits in one byte. */
const TYPES = Object.keys(ENEMIES);

/** Bytes per enemy: id (2), type (1), flags (1), hp (1), x (4), y (4). */
const STRIDE = 13;

/** What an enemy shows besides its position: stun, hijack, whose Virus infects it, the damaged factory core look. */
export const ENEMY_FLAGS = { stunned: 1, hijacked: 2, infectedBy0: 4, infectedBy1: 8, damagedLook: 16 } as const;

export interface EnemyNet {
  type: string;
  flags: number;
  /** 0..1 of its max HP. */
  hp: number;
  x: number;
  y: number;
}

/** Every active enemy in a compact binary block (a few hundred enemies stay under 4 KB). */
export function packEnemies(enemies: Enemy[]): ArrayBuffer {
  const active = enemies.filter((e) => e.active);
  const buf = new ArrayBuffer(active.length * STRIDE);
  const v = new DataView(buf);
  active.forEach((e, i) => {
    const o = i * STRIDE;
    let flags = 0;
    if (e.stunVisual) flags |= ENEMY_FLAGS.stunned;
    if (e.hijacked) flags |= ENEMY_FLAGS.hijacked;
    const infectedBy = (e.infection?.source as { ownerIndex?: number } | undefined)?.ownerIndex;
    if (infectedBy === 0) flags |= ENEMY_FLAGS.infectedBy0;
    else if (infectedBy === 1) flags |= ENEMY_FLAGS.infectedBy1;
    if (e.texture.key.endsWith('-damaged')) flags |= ENEMY_FLAGS.damagedLook;
    v.setUint16(o, e.netId);
    v.setUint8(o + 2, Math.max(0, TYPES.indexOf(e.enemyType)));
    v.setUint8(o + 3, flags);
    v.setUint8(o + 4, Math.round(255 * Math.min(1, Math.max(0, e.hp / (e.maxHp || 1)))));
    v.setFloat32(o + 5, e.x);
    v.setFloat32(o + 9, e.y);
  });
  return buf;
}

/** Takes the block as sent, or as a byte view of it (how some transports hand binary data back). */
export function unpackEnemies(buf: ArrayBuffer | ArrayBufferView): Map<number, EnemyNet> {
  const v = buf instanceof ArrayBuffer ? new DataView(buf) : new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = new Map<number, EnemyNet>();
  for (let o = 0; o + STRIDE <= v.byteLength; o += STRIDE) {
    out.set(v.getUint16(o), {
      type: TYPES[v.getUint8(o + 2)],
      flags: v.getUint8(o + 3),
      hp: v.getUint8(o + 4) / 255,
      x: v.getFloat32(o + 5),
      y: v.getFloat32(o + 9),
    });
  }
  return out;
}

/** Credit chips on the map: id, x, y, one after another. */
export function packChips(chips: CreditChip[]): number[] {
  return chips.filter((c) => c.active).flatMap((c) => [c.netId, Math.round(c.x), Math.round(c.y)]);
}

export function unpackChips(flat: number[]): Map<number, { x: number; y: number }> {
  const out = new Map<number, { x: number; y: number }>();
  for (let i = 0; i + 2 < flat.length; i += 3) out.set(flat[i], { x: flat[i + 1], y: flat[i + 2] });
  return out;
}

/** One player for the guest: where they are, how they look, their HUD numbers and lasting skill visuals. */
export function playerNet(rp: RunPlayer): PlayerNet {
  const p = rp.player;
  const skills: Record<string, number[]> = {};
  for (const w of rp.weapons) if ('netState' in w) skills[w.skillId] = w.netState();
  return {
    x: Math.round(p.x * 10) / 10,
    y: Math.round(p.y * 10) / 10,
    hp: p.hp,
    shield: p.shieldCharges,
    anim: p.animKey,
    dash: p.dashing,
    level: rp.progression.level,
    xp: rp.progression.xp,
    kills: rp.kills,
    revive: Math.round(rp.reviveMs),
    skills,
  };
}
