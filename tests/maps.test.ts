/**
 * Vérifications de toutes les arènes avec la vraie simulation de déplacement :
 * apparitions sûres, carte entièrement parcourable, positions hautes accessibles.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { CENTER_TO_FEET, EYE_HEIGHT, SIM_DT } from '@shared/constants/game';
import { MAP_LIST } from '@shared/maps';
import type { MapDef } from '@shared/maps/types';
import { PhysicsWorld, initPhysics } from '@shared/sim/physicsWorld';
import { createSimState } from '@shared/sim/state';
import { stepPlayer } from '@shared/sim/step';
import { spawnCandidates } from '@shared/sim/spawnGrid';
import { KEY } from '@shared/types/protocol';

type P3 = [number, number, number];

/** Positions hautes qui doivent être accessibles à pied (x, hauteur du sol, z). */
const HIGH_POINTS: Record<string, { label: string; at: P3 }[]> = {
  'toy-factory': [
    { label: 'passerelle', at: [-12, 3.6, -17.5] },
    { label: "toit de l'entrepôt", at: [-16, 4.9, 10] },
  ],
  'mini-city': [
    { label: 'toit de la boulangerie', at: [-16, 4.9, -12] },
    { label: 'passerelle piétonne', at: [-8, 4.2, 0] },
    { label: 'échafaudage', at: [-26, 3.0, -18.5] },
  ],
  'space-base': [
    { label: 'toit du laboratoire', at: [-15, 4.6, 9] },
    { label: 'passerelle', at: [-13, 3.6, -17.5] },
  ],
  prison: [
    { label: 'coursive au-dessus des cellules', at: [-20, 3.6, -16] },
    { label: 'intérieur de la première cellule', at: [-28.2, 0, -16.5] },
    { label: 'intérieur de la dernière cellule', at: [-12.2, 0, -16.5] },
    { label: 'réfectoire', at: [-19, 0, 14.4] },
    { label: 'cour (près du mirador)', at: [-3, 0, 3] },
  ],
  'desert-arena': [
    { label: 'tour de guet', at: [-14, 4.7, 14] },
    { label: 'intérieur des ruines', at: [-16, 0, -12] },
  ],
};

const worlds = new Map<string, PhysicsWorld>();
beforeAll(async () => {
  await initPhysics();
  for (const m of MAP_LIST) worlds.set(m.id, new PhysicsWorld(m));
});

const CELL = 1;

/** Exploration en largeur : marche dans 8 directions depuis chaque position atteinte. */
function explore(map: MapDef, world: PhysicsWorld, start: P3): P3[] {
  const seen = new Set<string>();
  const nodes: P3[] = [];
  const key = (p: P3) => `${Math.round(p[0] / CELL)},${Math.round(p[2] / CELL)},${Math.round(p[1] / 0.75)}`;
  const queue: P3[] = [start];
  seen.add(key(start));
  while (queue.length) {
    const p = queue.shift()!;
    nodes.push(p);
    for (let d = 0; d < 8; d++) {
      const yaw = (d / 8) * Math.PI * 2;
      const s = createSimState(p[0], p[1], p[2], yaw);
      s.frozen = false;
      s.grounded = true;
      let i = 0;
      for (; i < 24; i++) {
        stepPlayer(s, { s: i, k: KEY.forward, y: yaw, p: 0, w: 1 }, world.mover, SIM_DT);
        if (Math.hypot(s.x - p[0], s.z - p[2]) >= CELL) break;
      }
      // Laisse retomber (bord d'une plateforme, fin de rampe…)
      for (let j = 0; j < 90 && !s.grounded; j++) stepPlayer(s, { s: i + j, k: 0, y: yaw, p: 0, w: 1 }, world.mover, SIM_DT);
      if (!s.grounded || s.y < map.killY) continue;
      if (Math.hypot(s.x - p[0], s.z - p[2]) < CELL * 0.6) continue; // bloqué
      const q: P3 = [s.x, s.y, s.z];
      const k = key(q);
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push(q);
    }
  }
  return nodes;
}

function reached(nodes: P3[], x: number, floorY: number, z: number): boolean {
  return nodes.some((n) => Math.hypot(n[0] - x, n[2] - z) < 1.6 && Math.abs(n[1] - CENTER_TO_FEET - floorY) < 0.5);
}

describe.each(MAP_LIST.map((m) => [m.name, m] as const))('arène « %s »', (_name, map) => {
  it('est symétrique et ses apparitions sont équitables', () => {
    expect(map.spawns.length).toBeGreaterThanOrEqual(3);
    for (const { a, b } of map.spawns) {
      expect(b.pos[0]).toBeCloseTo(-a.pos[0]);
      expect(b.pos[2]).toBeCloseTo(-a.pos[2]);
      expect(Math.abs(a.pos[0])).toBeLessThan(map.halfSize[0]);
      expect(Math.abs(a.pos[2])).toBeLessThan(map.halfSize[1]);
    }
  });

  it("les apparitions opposées n'ont pas de ligne de vue directe", () => {
    const world = worlds.get(map.id)!;
    const eye = (p: P3): P3 => [p[0], p[1] - CENTER_TO_FEET + EYE_HEIGHT, p[2]];
    for (const pair of map.spawns) expect(world.lineOfSight(eye(pair.a.pos), eye(pair.b.pos))).toBe(false);
  });

  it('les apparitions sont libres et au sol', () => {
    const world = worlds.get(map.id)!;
    for (const pair of map.spawns) {
      for (const sp of [pair.a, pair.b]) {
        const s = createSimState(sp.pos[0], sp.pos[1], sp.pos[2], sp.yaw);
        s.frozen = false;
        for (let i = 0; i < 40; i++) stepPlayer(s, { s: i, k: 0, y: sp.yaw, p: 0, w: 1 }, world.mover, SIM_DT);
        expect(s.grounded).toBe(true);
        expect(Math.hypot(s.x - sp.pos[0], s.z - sp.pos[2])).toBeLessThan(0.05);
        // On peut quitter la zone d'apparition (pas coincé)
        for (let i = 0; i < 30; i++) stepPlayer(s, { s: 100 + i, k: KEY.forward, y: sp.yaw, p: 0, w: 1 }, world.mover, SIM_DT);
        expect(Math.hypot(s.x - sp.pos[0], s.z - sp.pos[2])).toBeGreaterThan(1.5);
      }
    }
  });

  it('les apparitions aléatoires sont libres et au sol', () => {
    const world = worlds.get(map.id)!;
    for (const c of spawnCandidates(map)) {
      const s = createSimState(c[0], c[1], c[2], 0);
      s.frozen = false;
      for (let i = 0; i < 30; i++) stepPlayer(s, { s: i, k: 0, y: 0, p: 0, w: 1 }, world.mover, SIM_DT);
      expect(s.grounded, `(${c[0]}, ${c[2]})`).toBe(true);
      expect(Math.abs(s.y - CENTER_TO_FEET), `(${c[0]}, ${c[2]}) au sol`).toBeLessThan(0.1);
      expect(Math.hypot(s.x - c[0], s.z - c[2]), `(${c[0]}, ${c[2]}) poussé par le décor`).toBeLessThan(0.05);
    }
  });

  it("se parcourt à pied d'une apparition à l'autre, positions hautes comprises", () => {
    const world = worlds.get(map.id)!;
    const a = map.spawns[0]!.a.pos;
    const start = createSimState(a[0], a[1], a[2], 0);
    start.frozen = false;
    for (let i = 0; i < 40; i++) stepPlayer(start, { s: i, k: 0, y: 0, p: 0, w: 1 }, world.mover, SIM_DT);
    const nodes = explore(map, world, [start.x, start.y, start.z]);
    // Toutes les zones d'apparition sont atteignables
    for (const pair of map.spawns) {
      for (const sp of [pair.a, pair.b]) {
        expect(reached(nodes, sp.pos[0], 0, sp.pos[2]), `apparition (${sp.pos[0]}, ${sp.pos[2]})`).toBe(true);
      }
    }
    // Positions hautes (et leur symétrique)
    // (coordonnées de la description d'origine, agrandies comme l'arène)
    const k = map.scale ?? 1;
    for (const hp of HIGH_POINTS[map.id] ?? []) {
      const [x, y, z] = hp.at.map((v) => v * k) as P3;
      expect(reached(nodes, x, y, z), hp.label).toBe(true);
      expect(reached(nodes, -x, y, -z), `${hp.label} (côté opposé)`).toBe(true);
    }
    // Emplacements des trousses de soin (et leurs symétriques) atteignables à pied
    expect(map.medkitSpots.length).toBeGreaterThanOrEqual(2);
    for (const [x, y, z] of map.medkitSpots) {
      expect(reached(nodes, x, y, z), `trousse (${x}, ${y}, ${z})`).toBe(true);
      expect(reached(nodes, -x, y, -z), `trousse (${-x}, ${y}, ${-z})`).toBe(true);
    }
    // Points d'apparition aléatoires : nombreux, répartis et tous atteignables à pied
    const cands = spawnCandidates(map);
    expect(cands.length).toBeGreaterThan(60);
    const xs = cands.map((c) => c[0]);
    const zs = cands.map((c) => c[2]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(map.halfSize[0]);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(map.halfSize[1]);
    const unreachable = cands.filter((c) => !reached(nodes, c[0], 0, c[2]));
    expect(unreachable, 'apparitions aléatoires hors de portée').toEqual([]);
    // La majorité de la surface au sol est accessible (pas de zone enfermée)
    const ground = nodes.filter((n) => Math.abs(n[1] - CENTER_TO_FEET) < 0.3).length;
    const cells = ((map.halfSize[0] * 2) / CELL) * ((map.halfSize[1] * 2) / CELL);
    expect(ground / cells).toBeGreaterThan(0.6);
  }, 60_000);
});
