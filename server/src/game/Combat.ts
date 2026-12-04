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
}

export interface HitscanResult {
  origin: Vec3;
  pellets: PelletResult[];
  totalDamage: number;
  headshot: boolean;
  /** Point d'impact représentatif sur la cible. */
  hitPoint: Vec3 | null;
}

export function resolveHitscan(
  physics: PhysicsWorld,
  shooter: SimState,
  weapon: WeaponConfig,
  target: Vec3 | null,
  rand: () => number,
  /** Test d'impact personnalisé (cache-cache : hitbox du déguisement) à la place de la silhouette. */
  hitTest?: (o: Vec3, d: Vec3, maxDist: number) => { dist: number; head: boolean } | null,
): HitscanResult {
  const origin = eyePosition(shooter);
  const aim = aimDirection(shooter.yaw, shooter.pitch) as Vec3;
  const hSpeed = Math.hypot(shooter.vx, shooter.vz);
  const spread = effectiveSpread(weapon, shooter.aiming, hSpeed, shooter.grounded);
  const pellets: PelletResult[] = [];
  let total = 0;
  let headshot = false;
  let hitPoint: Vec3 | null = null;
  for (let i = 0; i < weapon.pellets; i++) {
    const dir = spreadDirection(aim, spread, rand);
    const wall = physics.raycast(origin, dir, weapon.rangeMax);
    const maxD = wall ? wall.dist : weapon.rangeMax;
    const ph = hitTest ? hitTest(origin, dir, maxD) : target ? rayPlayer(origin, dir, maxD, target) : null;
    if (ph) {
      const base = damageAtDistance(weapon, ph.dist);
      const dmg = base * (ph.head ? weapon.headMultiplier : 1);
      total += dmg;
      if (ph.head) headshot = true;
      const end: Vec3 = [origin[0] + dir[0] * ph.dist, origin[1] + dir[1] * ph.dist, origin[2] + dir[2] * ph.dist];
      hitPoint ??= end;
      pellets.push({ end, hit: true, head: ph.head, damage: dmg });
    } else {
      const end: Vec3 = wall
        ? wall.point
        : [origin[0] + dir[0] * maxD, origin[1] + dir[1] * maxD, origin[2] + dir[2] * maxD];
      pellets.push({ end, hit: false, head: false, damage: 0 });
    }
  }
  return { origin, pellets, totalDamage: Math.round(total), headshot, hitPoint };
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
