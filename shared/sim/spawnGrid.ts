/**
 * Points d'apparition aléatoires : grille de positions au sol où un joueur
 * tient debout sans toucher de décor, reliées à pied aux apparitions de la
 * carte (on n'apparaît jamais dans un recoin fermé). Le serveur y tire au sort
 * les apparitions (voir server/src/game/Arena.ts) ; les tests vérifient que
 * chacune est atteignable à pied.
 */
import { CENTER_TO_FEET, PLAYER_RADIUS } from '../constants/game';
import type { BoxDef, MapDef } from '../maps/types';
import type { Vec3 } from './hitbox';

/** Écart entre deux points de la grille (m). */
export const SPAWN_GRID_STEP = 2;
/** Dégagement autour de la capsule du joueur (m). */
const CLEARANCE = PLAYER_RADIUS + 0.45;
/** Hauteurs testées (pieds au sol) : du bas des jambes au-dessus de la tête. */
const SAMPLE_Y = [0.45, 1.0, 1.5, 2.0];

/** Distance d'un point à une boîte (orientée selon un seul axe, convention three.js). */
export function pointBoxDistance(p: Vec3, b: BoxDef): number {
  let dx = p[0] - b.pos[0];
  let dy = p[1] - b.pos[1];
  let dz = p[2] - b.pos[2];
  if (b.rot) {
    const c = Math.cos(b.rot.angle);
    const s = Math.sin(b.rot.angle);
    // Passage dans le repère de la boîte (rotation inverse).
    if (b.rot.axis === 'y') [dx, dz] = [c * dx - s * dz, s * dx + c * dz];
    else if (b.rot.axis === 'z') [dx, dy] = [c * dx + s * dy, -s * dx + c * dy];
    else [dy, dz] = [c * dy + s * dz, -s * dy + c * dz];
  }
  const ox = Math.max(0, Math.abs(dx) - b.size[0] / 2);
  const oy = Math.max(0, Math.abs(dy) - b.size[1] / 2);
  const oz = Math.max(0, Math.abs(dz) - b.size[2] / 2);
  return Math.hypot(ox, oy, oz);
}

/** Sols (dessus à l'altitude 0) : le point doit être soutenu, avec de la marge (îles au-dessus du vide). */
function grounds(map: MapDef): BoxDef[] {
  return map.boxes.filter((b) => (!b.rot || b.rot.axis === 'y') && Math.abs(b.pos[1] + b.size[1] / 2) < 0.05);
}

/** Le point (x, z) et quatre points autour (à 0,8 m) sont-ils au-dessus d'un sol ? */
function supported(floors: BoxDef[], x: number, z: number): boolean {
  const m = 0.8;
  for (const [dx, dz] of [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]] as const) {
    if (!floors.some((b) => pointBoxDistance([x + dx, -0.01, z + dz], b) === 0)) return false;
  }
  return true;
}

function free(map: MapDef, blockers: BoxDef[], x: number, z: number, floors: BoxDef[] = grounds(map)): boolean {
  const [hx, hz] = map.halfSize;
  if (Math.abs(x) > hx - CLEARANCE || Math.abs(z) > hz - CLEARANCE) return false;
  if (!supported(floors, x, z)) return false;
  // Pas dans l'eau (bassins décoratifs).
  for (const d of map.decals) {
    if (d.type === 'water' && Math.abs(x - d.pos[0]) < d.size[0] / 2 + 0.5 && Math.abs(z - d.pos[1]) < d.size[1] / 2 + 0.5) return false;
  }
  for (const b of blockers) {
    // Tri rapide : boîte trop loin dans le plan horizontal.
    const reach = Math.hypot(b.size[0], b.size[1], b.size[2]) / 2 + CLEARANCE;
    if (Math.abs(x - b.pos[0]) > reach || Math.abs(z - b.pos[2]) > reach) continue;
    for (const y of SAMPLE_Y) if (pointBoxDistance([x, y, z], b) < CLEARANCE) return false;
  }
  return true;
}

const cache = new Map<string, Vec3[]>();

/**
 * Points d'apparition possibles d'une carte (centre du joueur, au sol) : cases
 * libres de la grille, dans la zone reliée à pied à la première apparition.
 */
export function spawnCandidates(map: MapDef): readonly Vec3[] {
  const hit = cache.get(map.id);
  if (hit) return hit;
  const blockers = map.boxes.filter((b) => b.kind !== 'floor' && b.kind !== 'island' && b.kind !== 'bridge');
  const floors = grounds(map);
  const [hx, hz] = map.halfSize;
  const step = SPAWN_GRID_STEP;
  const nx = Math.floor((hx * 2) / step);
  const nz = Math.floor((hz * 2) / step);
  const x0 = -((nx - 1) * step) / 2;
  const z0 = -((nz - 1) * step) / 2;
  const at = (i: number, j: number): [number, number] => [x0 + i * step, z0 + j * step];
  const ok: boolean[] = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) ok.push(free(map, blockers, ...at(i, j), floors));
  // Zone reliée à pied (au sol) à la première apparition de la carte.
  const start = map.spawns[0]!.a.pos;
  let first = -1;
  let best = Infinity;
  ok.forEach((v, k) => {
    if (!v) return;
    const [x, z] = at(k % nx, Math.floor(k / nx));
    const d = Math.hypot(x - start[0], z - start[2]);
    if (d < best) {
      best = d;
      first = k;
    }
  });
  const seen = new Uint8Array(ok.length);
  const out: Vec3[] = [];
  if (first >= 0) {
    const queue = [first];
    seen[first] = 1;
    while (queue.length) {
      const k = queue.pop()!;
      const i = k % nx;
      const j = Math.floor(k / nx);
      const [x, z] = at(i, j);
      out.push([x, CENTER_TO_FEET + 0.08, z]);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
        const nk = nj * nx + ni;
        if (seen[nk] || !ok[nk]) continue;
        // Passage entre deux cases : le milieu doit être libre aussi.
        if (!free(map, blockers, x + (di * step) / 2, z + (dj * step) / 2, floors)) continue;
        seen[nk] = 1;
        queue.push(nk);
      }
    }
  }
  out.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  cache.set(map.id, out);
  return out;
}
