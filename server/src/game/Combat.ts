/**
 * Résolution des tirs instantanés (hitscan) et des explosions côté serveur.
 */
import { CENTER_TO_FEET, EYE_HEIGHT } from '@shared/constants/game';
import { eyeHeightFor } from '@shared/constants/hunt';
import { damageAtDistance, effectiveSpread, type WeaponConfig } from '@shared/constants/weapons';
import { distanceToBody, rayPlayer, type Vec3 } from '@shared/sim/hitbox';
import type { PhysicsWorld } from '@shared/sim/physicsWorld';
import type { SimState } from '@shared/sim/state';
import { spreadDirection } from '@shared/sim/spread';
import { aimDirection } from '@shared/sim/step';

export function eyePosition(s: { x: number; y: number; z: number; stance?: number }): Vec3 {
  return [s.x, s.y - CENTER_TO_FEET + eyeHeightFor(s.stance ?? 0, EYE_HEIGHT), s.z];
}

export { spreadDirection };

export interface PelletResult {
  end: Vec3;
  hit: boolean;
  head: boolean;
  damage: number;
  /** Joueur touché par ce plomb (-1 : aucun). */
  victim: number;
  /** Bedwars : bloc touché par ce plomb (clé de case) et dégâts qu'il reçoit. */
  block?: number;
  blockDamage?: number;
}

/** Dégâts infligés à un joueur par un tir (tous plombs confondus). */
export interface VictimHit {
  slot: number;
  damage: number;
  headshot: boolean;
  /** Premier point d'impact sur ce joueur. */
  hitPoint: Vec3;
}

export interface HitscanResult {
  origin: Vec3;
  pellets: PelletResult[];
  /** Dégâts totaux (toutes cibles). */
  totalDamage: number;
  /** Joueurs touchés, dans l'ordre du premier impact. */
  victims: VictimHit[];
}

/** Test d'impact d'un rayon contre une cible : distance (et tête), ou null. */
export type HitTest = (o: Vec3, d: Vec3, maxDist: number) => { dist: number; head: boolean } | null;

/** Cible possible d'un tir : emplacement et test d'impact (silhouette, déguisement…). */
export interface HitTarget {
  slot: number;
  test: HitTest;
}

/** Cible à la silhouette d'un joueur debout (centre de capsule `pos`). */
export function bodyTarget(slot: number, pos: Vec3): HitTarget {
  return { slot, test: (o, d, max) => rayPlayer(o, d, max, pos) };
}

/**
 * Tir instantané : chaque plomb s'arrête sur le premier obstacle, décor ou
 * joueur (le plus proche des cibles sur sa trajectoire).
 */
export function resolveHitscan(
  physics: PhysicsWorld,
  shooter: SimState,
  weapon: WeaponConfig,
  targets: readonly HitTarget[],
  rand: () => number,
): HitscanResult {
  const origin = eyePosition(shooter);
  const aim = aimDirection(shooter.yaw, shooter.pitch) as Vec3;
  const hSpeed = Math.hypot(shooter.vx, shooter.vz);
  const spread = effectiveSpread(weapon, shooter.aiming, hSpeed, shooter.grounded);
  const pellets: PelletResult[] = [];
  const victims: VictimHit[] = [];
  const raw = new Map<number, number>();
  for (let i = 0; i < weapon.pellets; i++) {
    const dir = spreadDirection(aim, spread, rand);
    const wall = physics.raycast(origin, dir, weapon.rangeMax);
    const maxD = wall ? wall.dist : weapon.rangeMax;
    let best: { dist: number; head: boolean } | null = null;
    let bestSlot = -1;
    for (const t of targets) {
      const ph = t.test(origin, dir, best ? best.dist : maxD);
      if (ph && (!best || ph.dist < best.dist)) {
        best = ph;
        bestSlot = t.slot;
      }
    }
    if (best) {
      const base = damageAtDistance(weapon, best.dist);
      const dmg = base * (best.head ? weapon.headMultiplier : 1);
      const end: Vec3 = [origin[0] + dir[0] * best.dist, origin[1] + dir[1] * best.dist, origin[2] + dir[2] * best.dist];
      let v = victims.find((x) => x.slot === bestSlot);
      if (!v) {
        v = { slot: bestSlot, damage: 0, headshot: false, hitPoint: end };
        victims.push(v);
      }
      raw.set(bestSlot, (raw.get(bestSlot) ?? 0) + dmg);
      if (best.head) v.headshot = true;
      pellets.push({ end, hit: true, head: best.head, damage: dmg, victim: bestSlot });
    } else {
      const end: Vec3 = wall ? wall.point : [origin[0] + dir[0] * maxD, origin[1] + dir[1] * maxD, origin[2] + dir[2] * maxD];
      const pellet: PelletResult = { end, hit: false, head: false, damage: 0, victim: -1 };
      if (wall?.block !== undefined) {
        pellet.block = wall.block;
        pellet.blockDamage = damageAtDistance(weapon, wall.dist);
      }
      pellets.push(pellet);
    }
  }
  let total = 0;
  for (const v of victims) {
    v.damage = Math.round(raw.get(v.slot) ?? 0);
    total += v.damage;
  }
  return { origin, pellets, totalDamage: total, victims };
}

/** Dégâts d'explosion reçus par un joueur (0 si hors de portée ou abrité). */
export function explosionDamage(
  physics: PhysicsWorld,
  center: Vec3,
  playerPos: Vec3,
  radius: number,
  maxDamage: number,
): { damage: number; dist: number } {
  const d = distanceToBody(center, playerPos);
  if (d >= radius) return { damage: 0, dist: d };
  const chest: Vec3 = [playerPos[0], playerPos[1] + 0.2, playerPos[2]];
  const feet: Vec3 = [playerPos[0], playerPos[1] - CENTER_TO_FEET + 0.3, playerPos[2]];
  if (!physics.lineOfSight(center, chest) && !physics.lineOfSight(center, feet)) return { damage: 0, dist: d };
  return { damage: Math.round(maxDamage * (1 - d / radius)), dist: d };
}
