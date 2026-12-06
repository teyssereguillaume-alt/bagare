/**
 * Mode « Explosif » : tous piégeurs (classe imposée), pas d'arme, mines sans
 * limite (clic : KEY.mine) et grenades à volonté (touche G, une par seconde
 * au plus). Les mines disparaissent à chaque manche.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { CLASSES, classAllowed, effectiveClass } from '@shared/constants/classes';
import { CENTER_TO_FEET, SIM_DT } from '@shared/constants/game';
import { getMode } from '@shared/constants/modes';
import { EXPLOSIVE, MINE, NO_WEAPON } from '@shared/constants/trapper';
import { MAPS } from '@shared/maps';
import { initPhysics } from '@shared/sim/physicsWorld';
import { KEY, type PlayerSlot } from '@shared/types/protocol';
import { Arena } from '../server/src/game/Arena';

beforeAll(async () => {
  await initPhysics();
});

const STEP_MS = 1000 / 60;
const noEvents = {
  shot: () => undefined,
  damage: () => undefined,
  explosion: () => undefined,
  ability: () => undefined,
  ping: () => undefined,
  pickup: () => undefined,
};

/** Usine, mode Explosif : A et B piégeurs, combat actif. */
function setup(n = 2) {
  const arena = new Arena(MAPS['toy-factory']!, noEvents);
  arena.mode = getMode('explosive');
  arena.setActive(Array.from({ length: n }, (_, i) => i as PlayerSlot));
  arena.setRandom(() => 0);
  arena.setMedkitRandom(() => 0);
  for (const p of arena.inGame) p.cls = effectiveClass(arena.mode, 'support');
  arena.resetForMatch();
  arena.resetForRound(0, false);
  arena.setFrozen(false);
  arena.damageEnabled = true;
  const [a, b] = arena.players;
  Object.assign(a.sim, { x: 5, y: CENTER_TO_FEET, z: 4, vx: 0, vy: 0, vz: 0, yaw: Math.PI, pitch: -0.6, grounded: true });
  Object.assign(b.sim, { x: 5, y: CENTER_TO_FEET, z: 16, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true });
  let now = 10_000;
  const seq = [0, 0];
  const run = (seconds: number, ka = 0) => {
    const steps = Math.max(1, Math.round(seconds / SIM_DT));
    for (let i = 0; i < steps; i++) {
      arena.queueInputs(0, [{ s: seq[0]!++, k: ka, y: a.sim.yaw, p: a.sim.pitch, w: 1 }]);
      arena.queueInputs(1, [{ s: seq[1]!++, k: 0, y: b.sim.yaw, p: 0, w: 1 }]);
      now += STEP_MS;
      arena.tick(now, STEP_MS);
    }
  };
  /** Appui bref sur une touche (front montant), puis relâchement. */
  const tap = (key: number) => {
    run(SIM_DT, key);
    run(SIM_DT);
  };
  const grenadesInAir = () => (arena as unknown as { grenades: unknown[] }).grenades.length;
  const myMines = () => arena.minesDebug.filter((m) => m.owner === 0).length;
  return { arena, a, b, run, tap, grenadesInAir, myMines, snap: (slot: PlayerSlot) => arena.snapshot(slot, now) };
}

describe('mode Explosif : règles', () => {
  it('existe, à manches, et impose le piégeur à tous', () => {
    const mode = getMode('explosive');
    expect(mode.id).toBe('explosive');
    expect(mode.explosive).toBe(true);
    expect(mode.kind).toBe('rounds');
    for (const c of CLASSES) {
      expect(effectiveClass(mode, c.id)).toBe('trapper');
      expect(classAllowed(mode, c.id)).toBe(c.id === 'trapper');
    }
  });

  it('tous les joueurs sont piégeurs, sans arme', () => {
    const { arena } = setup(3);
    for (const p of arena.inGame) {
      expect(arena.isTrapper(p)).toBe(true);
      expect(p.sim.lockedWeapon).toBe(NO_WEAPON);
    }
  });
});

describe('mode Explosif : mines sans limite', () => {
  it('le clic (KEY.mine) pose une mine ; bien plus de 5 à la fois, aucune ne disparaît', () => {
    const { tap, run, myMines, arena } = setup();
    expect(arena.mineCap).toBe(Infinity);
    for (let i = 0; i < 12; i++) {
      tap(KEY.mine);
      run(MINE.placeCooldown);
    }
    expect(myMines()).toBe(12);
  });

  it('la pose garde son délai (0,8 s entre deux mines)', () => {
    const { tap, myMines } = setup();
    tap(KEY.mine);
    tap(KEY.mine);
    expect(myMines()).toBe(1);
  });

  it('les mines disparaissent à la manche suivante', () => {
    const { tap, run, myMines, arena } = setup();
    for (let i = 0; i < 8; i++) {
      tap(KEY.mine);
      run(MINE.placeCooldown);
    }
    expect(myMines()).toBe(8);
    arena.resetForRound(1, false);
    expect(arena.minesDebug.length).toBe(0);
  });
});

describe('mode Explosif : grenades à volonté', () => {
  it('la touche G lance une grenade (et ne pose pas de mine)', () => {
    const { tap, grenadesInAir, myMines } = setup();
    tap(KEY.grenade);
    expect(grenadesInAir()).toBe(1);
    expect(myMines()).toBe(0);
  });

  it('jamais à court : 6 grenades d’affilée, une par seconde ; la réserve reste pleine', () => {
    const { tap, run, a, snap } = setup();
    let thrown = 0;
    const count = () => thrown++;
    for (let i = 0; i < 6; i++) {
      const before = a.grenadeCd;
      tap(KEY.grenade);
      if (a.grenadeCd > before) count();
      expect(a.grenades).toBeGreaterThan(0);
      run(EXPLOSIVE.grenadeDelay);
    }
    expect(thrown).toBe(6);
    expect(snap(0).gear?.g).toBeGreaterThan(0);
  });

  it('pas plus d’une grenade par seconde', () => {
    const { tap, run, grenadesInAir } = setup();
    tap(KEY.grenade);
    tap(KEY.grenade);
    run(0.3);
    tap(KEY.grenade);
    expect(grenadesInAir()).toBe(1);
    run(EXPLOSIVE.grenadeDelay);
    tap(KEY.grenade);
    expect(grenadesInAir()).toBe(2);
  });

  it('hors mode Explosif, le piégeur n’a toujours pas de grenade (G pose une mine)', () => {
    const { arena, a, tap, grenadesInAir, myMines } = setup();
    arena.mode = getMode('classic');
    arena.resetForMatch();
    arena.resetForRound(0, false);
    arena.setFrozen(false);
    Object.assign(a.sim, { x: 5, y: CENTER_TO_FEET, z: 4, yaw: Math.PI, pitch: -0.6 });
    expect(a.grenades).toBe(0);
    tap(KEY.grenade);
    expect(grenadesInAir()).toBe(0);
    expect(myMines()).toBe(1);
    expect(arena.mineCap).toBe(MINE.max);
  });
});

describe('mode Explosif : charge', () => {
  it('5 joueurs × 150 mines (une manche entière à poser sans arrêt) : instantanés et calcul restent légers', () => {
    const { arena, run } = setup(5);
    // Mines réparties sur le sol de l'arène (plus que ce qu'un joueur peut poser en 120 s).
    const mines = (arena as unknown as { mines: unknown[] }).mines;
    let id = 1_000_000;
    for (const p of arena.inGame) {
      for (let i = 0; i < 150; i++) {
        const x = ((i * 7 + p.slot * 13) % 40) - 20;
        const z = ((i * 11 + p.slot * 5) % 40) - 20;
        mines.push({ id: id++, owner: p.slot, pos: [x, 0.04, z], normal: [0, 1, 0], probe: [x, 0.15, z], armedAt: Infinity, blowAt: 0 });
      }
    }
    const t0 = performance.now();
    run(1);
    const tickMs = (performance.now() - t0) / 60;
    const t1 = performance.now();
    let bytes = 0;
    for (const p of arena.inGame) bytes = Math.max(bytes, JSON.stringify(arena.snapshot(p.slot, 20_000).mn ?? []).length);
    const snapMs = (performance.now() - t1) / arena.inGame.length;
    // Rapport de mesure (visible avec --reporter verbose).
    console.log(`750 mines : pas de simulation ${tickMs.toFixed(2)} ms, instantané ${snapMs.toFixed(2)} ms, mines envoyées ${(bytes / 1024).toFixed(1)} Ko`);
    expect(tickMs).toBeLessThan(8);
    expect(snapMs).toBeLessThan(8);
  });
});
