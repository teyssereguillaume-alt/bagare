/**
 * Apparitions aléatoires (Arena) : points tirés au sort parmi les cases libres
 * de l'arène, éloignés et hors de vue les uns des autres, différents d'une
 * manche à l'autre ; réapparition loin des adversaires ; la Chasse garde ses
 * enclos fixes.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { CENTER_TO_FEET, EYE_HEIGHT, MAX_PLAYERS, SIM_DT } from '@shared/constants/game';
import { getMode } from '@shared/constants/modes';
import { MAPS, MAP_LIST } from '@shared/maps';
import type { Vec3 } from '@shared/sim/hitbox';
import { initPhysics } from '@shared/sim/physicsWorld';
import { spawnCandidates } from '@shared/sim/spawnGrid';
import type { PlayerSlot } from '@shared/types/protocol';
import { Arena } from '../server/src/game/Arena';

beforeAll(async () => {
  await initPhysics();
});

/** Générateur pseudo-aléatoire reproductible. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const noEvents = {
  shot: () => undefined,
  damage: () => undefined,
  explosion: () => undefined,
  ability: () => undefined,
  ping: () => undefined,
  pickup: () => undefined,
};

function arenaFor(mapId: string, n: number, seed = 1, modeId: Parameters<typeof getMode>[0] = 'classic') {
  const arena = new Arena(MAPS[mapId]!, noEvents);
  arena.mode = getMode(modeId);
  arena.setActive(Array.from({ length: n }, (_, i) => i as PlayerSlot));
  arena.setRandom(() => 0);
  arena.setMedkitRandom(() => 0);
  arena.spawnRandom = seeded(seed);
  arena.resetForMatch();
  return arena;
}

const eye = (p: Vec3): Vec3 => [p[0], p[1] - CENTER_TO_FEET + EYE_HEIGHT, p[2]];
const posOf = (a: Arena): Vec3[] => a.inGame.map((p) => [p.sim.x, p.sim.y, p.sim.z]);

describe.each(MAP_LIST.map((m) => [m.name, m.id] as const))('apparitions aléatoires « %s »', (_name, mapId) => {
  it.each([2, 3, 5])('%i joueurs : points libres, éloignés et hors de vue', (n) => {
    const cands = spawnCandidates(MAPS[mapId]!);
    for (let seed = 1; seed <= 8; seed++) {
      const arena = arenaFor(mapId, n, seed);
      arena.resetForRound(0, false);
      const pos = posOf(arena);
      expect(pos).toHaveLength(n);
      for (const p of pos) {
        expect(cands.some((c) => Math.hypot(c[0] - p[0], c[2] - p[2]) < 1e-6)).toBe(true);
      }
      const [hx, hz] = arena.map.halfSize;
      // Distance minimale entre joueurs : au moins un dixième de la diagonale de l'arène.
      const minWanted = Math.hypot(hx, hz) * 0.2;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const d = Math.hypot(pos[i]![0] - pos[j]![0], pos[i]![2] - pos[j]![2]);
          expect(d, `seed ${seed}, joueurs ${i}/${j}`).toBeGreaterThan(minWanted);
        }
      }
      // À 2 ou 3 joueurs, personne ne voit personne à l'apparition.
      if (n <= 3) {
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) expect(arena.physics.lineOfSight(eye(pos[i]!), eye(pos[j]!)), `seed ${seed}, ${i}/${j}`).toBe(false);
        }
      }
    }
  });
});

describe('apparitions aléatoires : comportement', () => {
  it('les points changent d’une manche à l’autre et couvrent toute l’arène', () => {
    const arena = arenaFor('mini-city', 2, 7);
    arena.spawnRandom = Math.random;
    const seen = new Set<string>();
    const quadrants = new Set<string>();
    for (let r = 0; r < 20; r++) {
      arena.resetForRound(r % 3, r % 2 === 1);
      for (const p of posOf(arena)) {
        seen.add(`${p[0].toFixed(1)},${p[2].toFixed(1)}`);
        quadrants.add(`${Math.sign(p[0])},${Math.sign(p[2])}`);
      }
    }
    expect(seen.size).toBeGreaterThan(25);
    expect(quadrants.size).toBe(4);
  });

  it('l’orientation de départ regarde vers un côté dégagé, pas un mur', () => {
    for (const map of MAP_LIST) {
      const arena = arenaFor(map.id, 5, 3);
      for (let r = 0; r < 6; r++) {
        arena.resetForRound(r, false);
        for (const p of arena.inGame) {
          const e = eye([p.sim.x, p.sim.y, p.sim.z]);
          const hit = arena.physics.raycast(e, [-Math.sin(p.sim.yaw), 0, -Math.cos(p.sim.yaw)], 40);
          expect(hit ? hit.dist : 40, `${map.id} (${p.sim.x}, ${p.sim.z})`).toBeGreaterThan(4);
        }
      }
    }
  });

  it('l’instantané transmet l’orientation de départ au client, même après ses entrées', () => {
    const arena = arenaFor('prison', 2, 4, 'deathmatch');
    arena.resetForRound(0, false);
    const [a] = arena.inGame;
    const spawnYaw = a!.sim.yaw;
    const first = arena.snapshot(a!.slot, 10_000).sp!;
    expect(first[1]).toBe(spawnYaw);
    // Le client envoie encore l'ancienne orientation de sa caméra : le serveur la suit…
    arena.queueInputs(a!.slot, [{ s: 0, k: 0, y: spawnYaw + 2, p: 0, w: 1 }]);
    arena.tick(10_020, 20);
    expect(a!.sim.yaw).not.toBeCloseTo(spawnYaw);
    // …mais l'instantané garde l'orientation d'apparition, sous le même numéro.
    expect(arena.snapshot(a!.slot, 10_040).sp).toEqual(first);
    // Nouvelle manche, puis réapparition : nouveau numéro à chaque fois.
    arena.resetForRound(1, false);
    const second = arena.snapshot(a!.slot, 10_060).sp!;
    expect(second[0]).toBe(first[0] + 1);
    a!.sim.alive = false;
    arena.respawn(a!.slot);
    const third = arena.snapshot(a!.slot, 10_080).sp!;
    expect(third[0]).toBe(second[0] + 1);
    expect(third[1]).toBe(a!.sim.yaw);
    // Les autres joueurs ne reçoivent pas l'orientation de départ d'autrui.
    expect(arena.snapshot(null, 10_080).sp).toBeUndefined();
  });

  it('les joueurs apparaissent au sol et peuvent bouger tout de suite', () => {
    const arena = arenaFor('toy-factory', MAX_PLAYERS, 11);
    arena.resetForRound(0, false);
    arena.setFrozen(false);
    let now = 10_000;
    for (let i = 0; i < 30; i++) {
      for (const p of arena.inGame) arena.queueInputs(p.slot, [{ s: i, k: 0, y: p.sim.yaw, p: 0, w: p.sim.weapon }]);
      now += SIM_DT * 1000;
      arena.tick(now, SIM_DT * 1000);
    }
    for (const p of arena.inGame) {
      expect(p.sim.grounded).toBe(true);
      expect(p.sim.alive).toBe(true);
      expect(Math.abs(p.sim.y - CENTER_TO_FEET)).toBeLessThan(0.1);
    }
  });

  it('réapparition loin des adversaires vivants et hors de leur vue', () => {
    for (const map of MAP_LIST) {
      const arena = arenaFor(map.id, 3, 5, 'deathmatch');
      arena.resetForRound(0, false);
      const [a, b, c] = arena.inGame;
      // Les deux adversaires au centre de l'arène.
      Object.assign(b!.sim, { x: 0, z: 2 });
      Object.assign(c!.sim, { x: 2, z: -2 });
      for (let k = 0; k < 10; k++) {
        a!.sim.alive = false;
        arena.respawn(a!.slot);
        expect(a!.sim.alive).toBe(true);
        expect(a!.hp).toBeGreaterThan(0);
        const me: Vec3 = [a!.sim.x, a!.sim.y, a!.sim.z];
        for (const o of [b!, c!]) {
          const op: Vec3 = [o.sim.x, o.sim.y, o.sim.z];
          expect(Math.hypot(me[0] - op[0], me[2] - op[2]), map.id).toBeGreaterThan(10);
          expect(arena.physics.lineOfSight(eye(me), eye(op)), `${map.id} (${me[0]}, ${me[2]})`).toBe(false);
        }
      }
    }
  });

  it('la réapparition ignore les adversaires déjà éliminés', () => {
    const arena = arenaFor('desert-arena', 2, 9, 'deathmatch');
    arena.resetForRound(0, false);
    const [a, b] = arena.inGame;
    b!.sim.alive = false;
    Object.assign(b!.sim, { x: 0, z: 0 });
    const near = new Set<boolean>();
    // Tirage pseudo-aléatoire à graine fixe : test reproductible (Math.random le rendait aléatoire).
    let seed = 12345;
    arena.spawnRandom = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let k = 0; k < 200; k++) {
      arena.respawn(a!.slot);
      near.add(Math.hypot(a!.sim.x, a!.sim.z) < 12);
    }
    // Sans adversaire vivant, le centre de l'arène reste possible.
    expect(near.has(true)).toBe(true);
  });

  it('la Chasse garde ses enclos fixes face à face', () => {
    const arena = arenaFor('toy-factory', 2, 1, 'hunt');
    arena.resetForRound(0, false);
    const pair = MAPS['toy-factory']!.spawns[0]!;
    const [a, b] = arena.inGame;
    expect(a!.sim.x).toBeCloseTo(pair.a.pos[0]);
    expect(a!.sim.z).toBeCloseTo(pair.a.pos[2]);
    expect(b!.sim.x).toBeCloseTo(pair.b.pos[0]);
    expect(b!.sim.z).toBeCloseTo(pair.b.pos[2]);
  });
});
