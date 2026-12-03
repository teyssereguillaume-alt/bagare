/**
 * Tests d'intersection rayon / hitbox analytiques (sans moteur physique),
 * utilisés par le serveur pour valider les tirs avec compensation de latence.
 */
import { CENTER_TO_FEET, HITBOX } from '../constants/game';

export type Vec3 = [number, number, number];

/** Intersection rayon / sphère. Renvoie la distance ou -1. */
export function raySphere(o: Vec3, d: Vec3, c: Vec3, r: number): number {
  const ox = o[0] - c[0];
  const oy = o[1] - c[1];
  const oz = o[2] - c[2];
  const b = ox * d[0] + oy * d[1] + oz * d[2];
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const h = b * b - cc;
  if (h < 0) return -1;
  const sq = Math.sqrt(h);
  const t = -b - sq;
  if (t >= 0) return t;
  const t2 = -b + sq;
  return t2 >= 0 ? 0 : -1; // origine à l'intérieur
}

/** Intersection rayon / capsule (segment pa-pb, rayon r). Renvoie la distance ou -1. */
export function rayCapsule(o: Vec3, d: Vec3, pa: Vec3, pb: Vec3, r: number): number {
  const bax = pb[0] - pa[0];
  const bay = pb[1] - pa[1];
  const baz = pb[2] - pa[2];
  const oax = o[0] - pa[0];
  const oay = o[1] - pa[1];
  const oaz = o[2] - pa[2];
  const baba = bax * bax + bay * bay + baz * baz;
  const bard = bax * d[0] + bay * d[1] + baz * d[2];
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = d[0] * oax + d[1] * oay + d[2] * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;
  const a = baba - bard * bard;
  const b = baba * rdoa - baoa * bard;
  const c = baba * oaoa - baoa * baoa - r * r * baba;
  const h = b * b - a * c;
  if (h >= 0 && a !== 0) {
    const t = (-b - Math.sqrt(h)) / a;
    const y = baoa + t * bard;
    if (y > 0 && y < baba && t >= 0) return t;
    // Calottes sphériques
    const cap: Vec3 = y <= 0 ? pa : pb;
    const ts = raySphere(o, d, cap, r);
    if (ts >= 0) return ts;
    return -1;
  }
  const t1 = raySphere(o, d, pa, r);
  const t2 = raySphere(o, d, pb, r);
  if (t1 < 0) return t2;
  if (t2 < 0) return t1;
  return Math.min(t1, t2);
}

export interface PlayerHit {
  dist: number;
  head: boolean;
}

/**
 * Teste un rayon contre la hitbox d'un joueur dont le centre de capsule est `p`.
 * `inflate` agrandit la hitbox (projectiles).
 */
export function rayPlayer(o: Vec3, d: Vec3, maxDist: number, p: Vec3, inflate = 0): PlayerHit | null {
  const feet = p[1] - CENTER_TO_FEET;
  const head: Vec3 = [p[0], feet + HITBOX.headCenter, p[2]];
  const th = raySphere(o, d, head, HITBOX.headRadius + inflate);
  const pa: Vec3 = [p[0], feet + HITBOX.bodyBottom, p[2]];
  const pb: Vec3 = [p[0], feet + HITBOX.bodyTop, p[2]];
  const tb = rayCapsule(o, d, pa, pb, HITBOX.bodyRadius + inflate);
  let best: PlayerHit | null = null;
  if (th >= 0 && th <= maxDist) best = { dist: th, head: true };
  if (tb >= 0 && tb <= maxDist && (!best || tb < best.dist - 0.05)) best = { dist: tb, head: false };
  return best;
}

/** Distance d'un point au segment central du corps (dégâts de zone). */
export function distanceToBody(point: Vec3, p: Vec3): number {
  const feet = p[1] - CENTER_TO_FEET;
  const y = Math.max(feet + HITBOX.bodyBottom, Math.min(feet + HITBOX.headCenter, point[1]));
  const dx = point[0] - p[0];
  const dy = point[1] - y;
  const dz = point[2] - p[2];
  return Math.max(0, Math.hypot(dx, dy, dz) - HITBOX.bodyRadius);
}
