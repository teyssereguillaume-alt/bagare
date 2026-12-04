/**
 * Outils de construction des arènes (partagés par toutes les cartes).
 *
 * Toutes les arènes sont symétriques par rotation de 180° autour de l'axe
 * vertical : on décrit une moitié, l'autre est obtenue par `mirrorBox` /
 * `mirrorProp` / `mirrorDecal`. Les deux joueurs ont ainsi exactement les mêmes
 * positions, couverts et chemins.
 */
import type { BoxDef, DecalDef, MapDef, PropDef } from './types';

export type V3 = [number, number, number];

export function box(kind: BoxDef['kind'], pos: V3, size: V3, extra: Partial<BoxDef> = {}): BoxDef {
  return { kind, pos, size, ...extra };
}

/**
 * Rampe entre un point bas et un point haut alignés sur l'axe X ou Z.
 * `lateral` : coordonnée sur l'autre axe. `h0` / `h1` : hauteur de la surface
 * supérieure aux deux extrémités (`from` / `to`).
 */
export function ramp(
  axis: 'x' | 'z',
  from: number,
  to: number,
  lateral: number,
  h0: number,
  h1: number,
  width: number,
  color?: number,
): BoxDef {
  const thick = 0.4;
  const L = to - from;
  const rise = h1 - h0;
  const S = Math.hypot(L, rise) + 0.4;
  const mid = (from + to) / 2;
  const midH = (h0 + h1) / 2;
  if (axis === 'x') {
    const a = Math.atan(rise / L);
    // Normale de la face supérieure : (-sin a, cos a, 0)
    const nx = -Math.sin(a);
    const ny = Math.cos(a);
    return {
      kind: 'ramp',
      pos: [mid - (nx * thick) / 2, midH - (ny * thick) / 2, lateral],
      size: [S, thick, width],
      rot: { axis: 'z', angle: a },
      color,
    };
  }
  const a = Math.atan(-rise / L);
  // Normale de la face supérieure : (0, cos a, sin a)
  const ny = Math.cos(a);
  const nz = Math.sin(a);
  return {
    kind: 'ramp',
    pos: [lateral, midH - (ny * thick) / 2, mid - (nz * thick) / 2],
    size: [width, thick, S],
    rot: { axis: 'x', angle: a },
    color,
  };
}

/** Symétrie centrale (x, z) -> (-x, -z). */
export function mirrorBox(b: BoxDef): BoxDef {
  const m: BoxDef = { ...b, pos: [-b.pos[0], b.pos[1], -b.pos[2]], size: [...b.size] as V3 };
  if (b.rot) m.rot = { axis: b.rot.axis, angle: b.rot.axis === 'y' ? b.rot.angle : -b.rot.angle };
  return m;
}

export function mirrorProp(p: PropDef): PropDef {
  return { ...p, pos: [-p.pos[0], p.pos[1], -p.pos[2]], rotY: (p.rotY ?? 0) + Math.PI };
}

export function mirrorDecal(d: DecalDef): DecalDef {
  return { ...d, pos: [-d.pos[0], -d.pos[1]] };
}

/** Moitié décrite + son symétrique. */
export function symmetric<T>(half: T[], mirror: (t: T) => T): T[] {
  return [...half, ...half.map(mirror)];
}

/**
 * Sol, quatre murs d'enceinte visibles de hauteur `wallH`, et prolongement
 * invisible jusqu'à 40 m : impossible de sortir de l'arène, même en sautant
 * avec une roquette. `ceiling` ajoute un plafond invisible (arène couverte).
 */
export function enclosure(
  halfX: number,
  halfZ: number,
  wallH: number,
  opts: { wallKind?: BoxDef['kind']; wallColor?: number; thickness?: number; ceiling?: number } = {},
): BoxDef[] {
  const t = opts.thickness ?? 1;
  const kind = opts.wallKind ?? 'wall';
  const extra = opts.wallColor !== undefined ? { color: opts.wallColor } : {};
  const W = halfX * 2 + 2 * t;
  const D = halfZ * 2 + 2 * t;
  const TOP = 40;
  const boxes: BoxDef[] = [
    box('floor', [0, -0.5, 0], [W, 1, D]),
    box(kind, [0, wallH / 2, -halfZ - t / 2], [W, wallH, t], extra),
    box(kind, [0, wallH / 2, halfZ + t / 2], [W, wallH, t], extra),
    box(kind, [-halfX - t / 2, wallH / 2, 0], [t, wallH, D], extra),
    box(kind, [halfX + t / 2, wallH / 2, 0], [t, wallH, D], extra),
  ];
  if (wallH < TOP) {
    const h = TOP - wallH;
    const y = wallH + h / 2;
    boxes.push(
      box('invisible', [0, y, -halfZ - t / 2], [W, h, t]),
      box('invisible', [0, y, halfZ + t / 2], [W, h, t]),
      box('invisible', [-halfX - t / 2, y, 0], [t, h, D]),
      box('invisible', [halfX + t / 2, y, 0], [t, h, D]),
    );
  }
  if (opts.ceiling !== undefined) boxes.push(box('invisible', [0, opts.ceiling + 0.5, 0], [W, 1, D]));
  return boxes;
}

/**
 * Bâtiment creux à toit accessible : quatre murs avec portes, toit plat.
 * `doors` : côtés percés d'une porte de 2 m (nord = -z, sud = +z, ouest = -x, est = +x).
 */
export function hollowBuilding(
  cx: number,
  cz: number,
  w: number,
  d: number,
  h: number,
  doors: ('n' | 's' | 'w' | 'e')[],
  wallColor: number,
  roofColor?: number,
): BoxDef[] {
  const t = 0.5;
  const doorW = 2;
  const doorH = 3;
  const out: BoxDef[] = [];
  const wall = (pos: V3, size: V3) => out.push(box('wall', pos, size, { color: wallColor }));
  // Murs le long de X (nord / sud)
  for (const side of ['n', 's'] as const) {
    const z = side === 'n' ? cz - d / 2 : cz + d / 2;
    const len = w + t;
    if (!doors.includes(side)) {
      wall([cx, h / 2, z], [len, h, t]);
      continue;
    }
    const seg = (len - doorW) / 2;
    wall([cx - doorW / 2 - seg / 2, h / 2, z], [seg, h, t]);
    wall([cx + doorW / 2 + seg / 2, h / 2, z], [seg, h, t]);
    wall([cx, doorH + (h - doorH) / 2, z], [doorW, h - doorH, t]);
  }
  // Murs le long de Z (ouest / est)
  for (const side of ['w', 'e'] as const) {
    const x = side === 'w' ? cx - w / 2 : cx + w / 2;
    const len = d - t;
    if (!doors.includes(side)) {
      wall([x, h / 2, cz], [t, h, len]);
      continue;
    }
    const seg = (len - doorW) / 2;
    wall([x, h / 2, cz - doorW / 2 - seg / 2], [t, h, seg]);
    wall([x, h / 2, cz + doorW / 2 + seg / 2], [t, h, seg]);
    wall([x, doorH + (h - doorH) / 2, cz], [t, h - doorH, doorW]);
  }
  out.push(box('platform', [cx, h + 0.2, cz], [w + t, 0.4, d + t], roofColor !== undefined ? { color: roofColor } : {}));
  return out;
}

/** Garde-corps orienté selon X ou Z (hauteur 1 m au-dessus de `floorY`). */
export function rail(axis: 'x' | 'z', cx: number, cz: number, length: number, floorY: number): BoxDef {
  return axis === 'x'
    ? box('rail', [cx, floorY + 0.5, cz], [length, 1, 0.2])
    : box('rail', [cx, floorY + 0.5, cz], [0.2, 1, length]);
}

/**
 * Agrandissement des arènes : chaque arène est décrite à sa taille d'origine,
 * puis agrandie uniformément (dans les trois directions) de ce facteur. Les
 * personnages, eux, gardent leur taille : l'arène est plus vaste, les décors
 * plus imposants, et tout reste cohérent (rampes de même pente, caisses posées
 * sur leurs plateformes, affiches sur leurs murs, symétrie conservée).
 */
export const ARENA_SCALE = 1.4;

const sv = (v: readonly number[], k: number) => v.map((x) => x * k) as V3;

/** Agrandit une arène de `k` (positions, dimensions, décors, brouillard…). */
export function scaleMap(def: MapDef, k = ARENA_SCALE): MapDef {
  // Les points d'apparition sont à hauteur du centre du joueur : seule l'altitude du sol est agrandie.
  const spawnY = (y: number) => (y - 1) * k + 1;
  return {
    ...def,
    scale: (def.scale ?? 1) * k,
    showcase: { ...def.showcase, pos: [def.showcase.pos[0] * k, def.showcase.pos[1] * k] },
    decals: def.decals.map((d) => ({ ...d, pos: [d.pos[0] * k, d.pos[1] * k], size: [d.size[0] * k, d.size[1] * k] })),
    halfSize: [def.halfSize[0] * k, def.halfSize[1] * k],
    boxes: def.boxes.map((b) => ({ ...b, pos: sv(b.pos, k), size: sv(b.size, k) })),
    props: def.props.map((p) => ({ ...p, pos: sv(p.pos, k), scale: (p.scale ?? 1) * k })),
    spawns: def.spawns.map((s) => ({
      a: { ...s.a, pos: [s.a.pos[0] * k, spawnY(s.a.pos[1]), s.a.pos[2] * k] },
      b: { ...s.b, pos: [s.b.pos[0] * k, spawnY(s.b.pos[1]), s.b.pos[2] * k] },
    })),
    medkitSpots: def.medkitSpots.map((m) => sv(m, k)),
    theme: { ...def.theme, fogNear: def.theme.fogNear * k, fogFar: def.theme.fogFar * k },
  };
}
