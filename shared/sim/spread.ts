/**
 * Dispersion des tirs, partagée entre client et serveur.
 *
 * Le tirage est déterministe : il dépend uniquement du numéro de l'entrée qui a
 * déclenché le tir. Le client calcule donc exactement les mêmes trajectoires
 * que le serveur, ce qui permet d'afficher immédiatement traînées, impacts et
 * marqueur de touche sans attendre la réponse du réseau. Le serveur reste seul
 * juge des dégâts.
 */
import type { Vec3 } from './hitbox';

/** Générateur pseudo-aléatoire rapide (mulberry32), valeurs dans [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Générateur de dispersion d'un tir, à partir du numéro de l'entrée. */
export function shotRandom(inputSeq: number): () => number {
  return seededRandom(Math.imul(inputSeq ^ 0x5bd1e995, 0x27d4eb2d) ^ 0x9e3779b9);
}

/** Direction dans un cône de demi-angle `spreadDeg` autour de `dir`. */
export function spreadDirection(dir: Vec3, spreadDeg: number, rand: () => number): Vec3 {
  if (spreadDeg <= 0) return [...dir] as Vec3;
  const angle = ((spreadDeg * Math.PI) / 180) * Math.sqrt(rand());
  const phi = rand() * Math.PI * 2;
  // Base orthonormée autour de dir
  const up: Vec3 = Math.abs(dir[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
  let ux = up[1] * dir[2] - up[2] * dir[1];
  let uy = up[2] * dir[0] - up[0] * dir[2];
  let uz = up[0] * dir[1] - up[1] * dir[0];
  const ul = Math.hypot(ux, uy, uz);
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = dir[1] * uz - dir[2] * uy;
  const vy = dir[2] * ux - dir[0] * uz;
  const vz = dir[0] * uy - dir[1] * ux;
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const out: Vec3 = [
    dir[0] * c + (ux * cp + vx * sp) * s,
    dir[1] * c + (uy * cp + vy * sp) * s,
    dir[2] * c + (uz * cp + vz * sp) * s,
  ];
  const l = Math.hypot(out[0], out[1], out[2]);
  return [out[0] / l, out[1] / l, out[2] / l];
}
