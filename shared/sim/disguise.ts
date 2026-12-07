/**
 * Cache-cache : déguisements. Le catalogue d'une arène est construit à partir
 * de ses propres décors (peluches, tonneaux, caisses, cactus…), de façon
 * déterministe : le client et le serveur obtiennent exactement la même liste,
 * et le joueur caché a la même apparence que les vrais objets de la carte.
 *
 * Chaque déguisement a une hitbox faite de boîtes (repère local du décor, pieds
 * à l'origine) : un tir touche le joueur caché là où l'objet est dessiné.
 */
import type { BoxDef, BoxKind, MapDef, PropDef, PropType } from '../maps/types';
import type { Vec3 } from './hitbox';

export interface DisguisePart {
  /** Centre (repère local du décor, pieds à l'origine, avant = +z). */
  c: Vec3;
  /** Dimensions complètes. */
  s: Vec3;
}

export interface DisguiseDef {
  /** Identifiant stable (ex. `prop:teddy`, `box:crate`). */
  id: string;
  /** Nom affiché (« une peluche »). */
  name: string;
  /** Décor à dessiner (centré sur l'origine) : un PropDef ou une boîte. */
  prop?: PropDef;
  box?: BoxDef;
  /** Hitbox (déjà à l'échelle). */
  parts: DisguisePart[];
  /** Hauteur totale (caméra à la troisième personne). */
  height: number;
}

/** Hitbox des décors à l'échelle 1 et nom affiché. */
const PROP_SHAPES: Partial<Record<PropType, { name: string; parts: DisguisePart[] }>> = {
  teddy: {
    name: 'une peluche',
    parts: [
      { c: [0, 0.58, 0.05], s: [1.3, 1.16, 1.15] },
      { c: [0, 1.36, 0.03], s: [0.9, 0.72, 0.82] },
    ],
  },
  duck: { name: 'un canard', parts: [{ c: [0.04, 0.42, 0], s: [1.05, 0.84, 0.64] }] },
  robot: {
    name: 'un robot',
    parts: [
      { c: [0, 0.68, 0], s: [1.4, 1.36, 0.6] },
      { c: [0, 1.65, 0], s: [0.6, 0.58, 0.5] },
    ],
  },
  ball: { name: 'un ballon', parts: [{ c: [0, 0.5, 0], s: [0.92, 0.92, 0.92] }] },
  barrel: { name: 'un tonneau', parts: [{ c: [0, 0.6, 0], s: [1.02, 1.2, 1.02] }] },
  rocket: { name: 'une fusée', parts: [{ c: [0, 1.6, 0], s: [1.0, 3.2, 1.0] }] },
  hydrant: { name: 'une bouche d’incendie', parts: [{ c: [0, 0.43, 0], s: [0.55, 0.86, 0.42] }] },
  bench: { name: 'un banc', parts: [{ c: [0, 0.5, -0.03], s: [1.9, 1.0, 0.55] }] },
  tree: {
    name: 'un arbre',
    parts: [
      { c: [0, 1.2, 0], s: [0.4, 2.4, 0.4] },
      { c: [0, 3.4, 0], s: [2.4, 2.0, 2.4] },
    ],
  },
  streetlamp: {
    name: 'un lampadaire',
    parts: [
      { c: [0, 2.1, 0], s: [0.36, 4.2, 0.36] },
      { c: [0.6, 4.07, 0], s: [0.8, 0.34, 0.4] },
    ],
  },
  cactus: { name: 'un cactus', parts: [{ c: [0.05, 1.25, 0], s: [1.6, 2.5, 0.64] }] },
  skull: { name: 'un crâne', parts: [{ c: [0, 0.25, 0], s: [1.3, 0.5, 0.8] }] },
  weights: { name: 'un banc de musculation', parts: [{ c: [0, 0.45, 0], s: [1.7, 0.9, 0.7] }] },
  laundry: { name: 'un chariot de linge', parts: [{ c: [0, 0.6, 0], s: [1.4, 1.2, 0.9] }] },
  toilet: { name: 'des toilettes', parts: [{ c: [0, 0.4, 0], s: [0.5, 0.8, 0.7] }] },
};

const BOX_NAMES: Partial<Record<BoxKind, string>> = {
  crate: 'une caisse',
  block: 'un cube',
  console: 'une console',
};

/** Encombrement maximal d'un déguisement (le joueur reste une capsule pour les collisions). */
const MAX_FOOTPRINT = 2;
const MAX_HEIGHT = 4.6;

function extent(parts: DisguisePart[]): { w: number; h: number } {
  let w = 0;
  let h = 0;
  for (const p of parts) {
    w = Math.max(w, Math.abs(p.c[0]) * 2 + p.s[0], Math.abs(p.c[2]) * 2 + p.s[2]);
    h = Math.max(h, p.c[1] + p.s[1] / 2);
  }
  return { w, h };
}

function scaled(parts: DisguisePart[], k: number): DisguisePart[] {
  return parts.map((p) => ({ c: [p.c[0] * k, p.c[1] * k, p.c[2] * k], s: [p.s[0] * k, p.s[1] * k, p.s[2] * k] }));
}

const cache = new Map<string, DisguiseDef[]>();

/** Catalogue des déguisements d'une arène (ordre déterministe, sans doublon). */
export function disguisesFor(map: MapDef): readonly DisguiseDef[] {
  const hit = cache.get(map.id);
  if (hit) return hit;
  const out: DisguiseDef[] = [];
  const seen = new Set<string>();
  // Arène agrandie : les décors le sont aussi, et les déguisements doivent leur ressembler.
  const ms = map.scale ?? 1;
  const maxFoot = MAX_FOOTPRINT * ms;
  const maxH = MAX_HEIGHT * ms;
  for (const b of map.boxes) {
    const name = BOX_NAMES[b.kind];
    if (!name || b.rot) continue;
    const [w, h, d] = b.size;
    // Comptoirs (caisses basses et longues) exclus : seuls les objets compacts conviennent.
    if (Math.max(w, d) > maxFoot + 0.3 * ms || h > maxH || (b.kind === 'crate' && h < 1.2 * ms)) continue;
    const id = `box:${b.kind}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      box: { kind: b.kind, pos: [0, h / 2, 0], size: [w, h, d], color: b.color, label: b.label },
      parts: [{ c: [0, h / 2, 0], s: [w, h, d] }],
      height: h,
    });
  }
  for (const p of map.props) {
    const shape = PROP_SHAPES[p.type];
    if (!shape) continue;
    const id = `prop:${p.type}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const e = extent(shape.parts);
    let k = p.scale ?? 1;
    k = Math.min(k, maxFoot / e.w, maxH / e.h);
    k = Math.round(k * 100) / 100;
    out.push({
      id,
      name: shape.name,
      prop: { type: p.type, pos: [0, 0, 0], scale: k, color: p.color },
      parts: scaled(shape.parts, k),
      height: e.h * k,
    });
  }
  cache.set(map.id, out);
  return out;
}

/** Rotation du décor pour un joueur de lacet `yaw` : la face avant (+z) regarde où il regarde. */
export function disguiseRotY(yaw: number): number {
  return yaw + Math.PI;
}

/**
 * Rayon contre la hitbox du déguisement d'un joueur (centre de capsule `p`,
 * pieds à `feetY`). Renvoie la distance du premier impact, ou -1.
 */
export function rayDisguise(o: Vec3, d: Vec3, maxDist: number, feet: Vec3, yaw: number, def: DisguiseDef): number {
  const r = disguiseRotY(yaw);
  // Passage dans le repère local : rotation inverse autour de Y (convention three.js).
  const c = Math.cos(r);
  const s = Math.sin(r);
  const toLocal = (x: number, z: number): [number, number] => [x * c - z * s, x * s + z * c];
  const [ox, oz] = toLocal(o[0] - feet[0], o[2] - feet[2]);
  const oy = o[1] - feet[1];
  const [dx, dz] = toLocal(d[0], d[2]);
  const dy = d[1];
  let best = -1;
  for (const part of def.parts) {
    let t0 = 0;
    let t1 = maxDist;
    const lo = [part.c[0] - part.s[0] / 2, part.c[1] - part.s[1] / 2, part.c[2] - part.s[2] / 2];
    const hi = [part.c[0] + part.s[0] / 2, part.c[1] + part.s[1] / 2, part.c[2] + part.s[2] / 2];
    const oo = [ox, oy, oz];
    const dd = [dx, dy, dz];
    let ok = true;
    for (let a = 0; a < 3 && ok; a++) {
      if (Math.abs(dd[a]!) < 1e-9) {
        if (oo[a]! < lo[a]! || oo[a]! > hi[a]!) ok = false;
        continue;
      }
      let ta = (lo[a]! - oo[a]!) / dd[a]!;
      let tb = (hi[a]! - oo[a]!) / dd[a]!;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 > t1) ok = false;
    }
    if (ok && (best < 0 || t0 < best)) best = t0;
  }
  return best;
}

/** Point local du déguisement -> monde (tests, effets). */
export function disguiseToWorld(feet: Vec3, yaw: number, l: Vec3): Vec3 {
  const r = disguiseRotY(yaw);
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [feet[0] + l[0] * c + l[2] * s, feet[1] + l[1], feet[2] - l[0] * s + l[2] * c];
}
