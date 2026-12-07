/**
 * Coup de couteau (mode Corps à corps) : choix de la cible et dégâts.
 * Fonction pure, utilisée par le serveur (autorité) et par les tests.
 */
import { CENTER_TO_FEET, HITBOX } from '../constants/game';
import { KNIFE } from '../constants/knife';
import type { Vec3 } from './hitbox';

export interface MeleeTarget {
  slot: number;
  /** Centre de la capsule du joueur (même convention que SimState). */
  pos: Vec3;
  /** Orientation (lacet) de la cible, pour le coup dans le dos. */
  yaw: number;
}

export interface MeleeHit {
  slot: number;
  /** Distance des yeux de l'attaquant à la surface du corps (m). */
  dist: number;
  /** Point touché (sur l'axe du corps, à hauteur du regard). */
  at: Vec3;
  backstab: boolean;
  damage: number;
}

/** Point de l'axe du corps (des hanches au centre de la tête) le plus proche de `from`. */
function bodyPoint(from: Vec3, p: Vec3): Vec3 {
  const feet = p[1] - CENTER_TO_FEET;
  const y = Math.max(feet + HITBOX.bodyBottom, Math.min(feet + HITBOX.headCenter, from[1]));
  return [p[0], y, p[2]];
}

/**
 * L'attaquant (à `attackerPos`, orientation `attackerYaw`) est-il dans le dos
 * de la cible ? Comparaison dans le plan horizontal.
 */
export function isBehind(target: MeleeTarget, attackerPos: Vec3): boolean {
  const ax = attackerPos[0] - target.pos[0];
  const az = attackerPos[2] - target.pos[2];
  const len = Math.hypot(ax, az);
  if (len < 1e-6) return false;
  // Regard de la cible : (-sin, -cos). L'attaquant est derrière si sa direction est opposée.
  const fx = -Math.sin(target.yaw);
  const fz = -Math.cos(target.yaw);
  const cos = (ax * fx + az * fz) / len;
  return cos <= -Math.cos((KNIFE.backstabHalfAngle * Math.PI) / 180);
}

/**
 * Cible du coup : la plus proche des cibles à portée, dans le cône du regard
 * et en vue directe (`clear(a, b)` : aucun décor entre deux points). Renvoie
 * null si le coup ne touche personne.
 */
export function resolveMelee(
  eye: Vec3,
  aim: Vec3,
  attackerPos: Vec3,
  targets: readonly MeleeTarget[],
  clear: (a: Vec3, b: Vec3) => boolean,
): MeleeHit | null {
  const minCos = Math.cos((KNIFE.halfAngle * Math.PI) / 180);
  let best: MeleeHit | null = null;
  for (const t of targets) {
    const at = bodyPoint(eye, t.pos);
    const dx = at[0] - eye[0];
    const dy = at[1] - eye[1];
    const dz = at[2] - eye[2];
    const axis = Math.hypot(dx, dy, dz);
    const dist = Math.max(0, axis - HITBOX.bodyRadius);
    if (dist > KNIFE.range) continue;
    if (dist > KNIFE.closeRange && axis > 1e-6) {
      const cos = (dx * aim[0] + dy * aim[1] + dz * aim[2]) / axis;
      if (cos < minCos) continue;
    }
    if (!clear(eye, at)) continue;
    if (best && best.dist <= dist) continue;
    const backstab = isBehind(t, attackerPos);
    best = { slot: t.slot, dist, at, backstab, damage: backstab ? KNIFE.backstabDamage : KNIFE.damage };
  }
  return best;
}
