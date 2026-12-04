import { beforeAll, describe, expect, it } from 'vitest';
import { CENTER_TO_FEET, SIM_DT, WALK_SPEED, SPRINT_SPEED } from '@shared/constants/game';
import { WEAPONS, damageAtDistance, fireInterval } from '@shared/constants/weapons';
import { MAPS } from '@shared/maps';
import { rayCapsule, rayPlayer, raySphere } from '@shared/sim/hitbox';
import { PhysicsWorld, initPhysics } from '@shared/sim/physicsWorld';
import { cloneSimState, createSimState } from '@shared/sim/state';
import { shotRandom, spreadDirection } from '@shared/sim/spread';
import { stepPlayer } from '@shared/sim/step';
import { KEY, type InputCmd } from '@shared/types/protocol';

/** Agrandissement de l'usine de jouets (les coordonnées des tests sont celles de la description d'origine). */
const K = MAPS['toy-factory']!.scale ?? 1;

let world: PhysicsWorld;
beforeAll(async () => {
  await initPhysics();
  world = new PhysicsWorld(MAPS['toy-factory']!);
});

function run(stateX: number, stateZ: number, yaw: number, frames: number, k: number, w = 1) {
  const s = createSimState(stateX, 1, stateZ, yaw);
  s.frozen = false;
  s.weapon = w;
  const events: ReturnType<typeof stepPlayer>[] = [];
  for (let i = 0; i < frames; i++) {
    const cmd: InputCmd = { s: i, k, y: yaw, p: 0, w };
    events.push(stepPlayer(s, cmd, world.mover, SIM_DT));
  }
  return { s, events };
}

describe('configuration des armes', () => {
  it('définit cinq armes distinctes avec toutes les caractéristiques', () => {
    expect(WEAPONS).toHaveLength(5);
    const ids = new Set(WEAPONS.map((w) => w.id));
    expect(ids.size).toBe(5);
    for (const w of WEAPONS) {
      expect(w.magSize).toBeGreaterThan(0);
      expect(w.reloadTime).toBeGreaterThan(0);
      expect(w.rangeMax).toBeGreaterThan(0);
      expect(fireInterval(w)).toBeGreaterThan(0);
    }
    expect(WEAPONS.find((w) => w.id === 'launcher')?.projectile).toBeDefined();
  });

  it('applique la baisse de dégâts avec la distance', () => {
    const shotgun = WEAPONS.find((w) => w.id === 'shotgun')!;
    expect(damageAtDistance(shotgun, 2)).toBe(shotgun.damage);
    expect(damageAtDistance(shotgun, 15)).toBeLessThan(shotgun.damage);
    expect(damageAtDistance(shotgun, 100)).toBe(0);
  });
});

describe('hitbox', () => {
  it('intersecte sphère et capsule', () => {
    expect(raySphere([0, 0, -5], [0, 0, 1], [0, 0, 0], 1)).toBeCloseTo(4);
    expect(raySphere([0, 3, -5], [0, 0, 1], [0, 0, 0], 1)).toBe(-1);
    expect(rayCapsule([0, 0.5, -5], [0, 0, 1], [0, 0, 0], [0, 1, 0], 0.5)).toBeCloseTo(4.5);
    expect(rayCapsule([0, 1.4, -5], [0, 0, 1], [0, 0, 0], [0, 1, 0], 0.5)).toBeGreaterThan(4.5);
  });

  it('distingue la tête du corps', () => {
    const p: [number, number, number] = [0, CENTER_TO_FEET, 0];
    const head = rayPlayer([0, 1.6, -10], [0, 0, 1], 100, p);
    const body = rayPlayer([0, 0.9, -10], [0, 0, 1], 100, p);
    const miss = rayPlayer([2, 0.9, -10], [0, 0, 1], 100, p);
    expect(head?.head).toBe(true);
    expect(body?.head).toBe(false);
    expect(miss).toBeNull();
  });
});

describe('simulation des déplacements', () => {
  it('marche à la bonne vitesse et sprinte plus vite', () => {
    const walk = run(-30, -13, -Math.PI / 2, 60, KEY.forward);
    const sprint = run(-30, -13, -Math.PI / 2, 60, KEY.forward | KEY.sprint);
    const walkDist = walk.s.x + 30;
    const sprintDist = sprint.s.x + 30;
    expect(walkDist).toBeGreaterThan(WALK_SPEED * 0.8);
    expect(walkDist).toBeLessThan(WALK_SPEED * 1.05);
    expect(sprintDist).toBeGreaterThan(walkDist);
    expect(sprintDist).toBeLessThan(SPRINT_SPEED * 1.05);
    expect(walk.s.grounded).toBe(true);
  });

  it('ne traverse pas les murs', () => {
    // Le mur de protection de l'apparition A est en x = -23.5 (épaisseur 1), à l'échelle 1.
    const r = run(-28 * K, 0, -Math.PI / 2, 180, KEY.forward | KEY.sprint);
    expect(r.s.x).toBeLessThan(-24 * K - 0.35);
    // Mur extérieur ouest
    const r2 = run(-28 * K, 0, Math.PI / 2, 180, KEY.forward | KEY.sprint);
    expect(r2.s.x).toBeGreaterThan(-32 * K);
  });

  it('saute puis retombe au sol', () => {
    const s = createSimState(-28 * K, 1, 0, 0);
    s.frozen = false;
    let maxY = 0;
    for (let i = 0; i < 20; i++) stepPlayer(s, { s: i, k: 0, y: 0, p: 0, w: 1 }, world.mover, SIM_DT);
    const groundY = s.y;
    for (let i = 0; i < 90; i++) {
      stepPlayer(s, { s: i, k: i < 3 ? KEY.jump : 0, y: 0, p: 0, w: 1 }, world.mover, SIM_DT);
      maxY = Math.max(maxY, s.y);
    }
    expect(maxY - groundY).toBeGreaterThan(0.9);
    expect(s.y).toBeCloseTo(groundY, 1);
    expect(s.grounded).toBe(true);
  });

  it('monte la rampe de la passerelle', () => {
    // Bas de la rampe en x = 4.2, z = -18.6, sommet en x = -4 (hauteur 3.6), à l'échelle 1.
    const s = createSimState(5 * K, 1, -18.6 * K, -Math.PI / 2 + Math.PI); // face à -X
    s.frozen = false;
    const yaw = Math.PI / 2; // avant = -X
    let topFrame = -1;
    for (let i = 0; i < 240; i++) {
      stepPlayer(s, { s: i, k: KEY.forward, y: yaw, p: 0, w: 1 }, world.mover, SIM_DT);
      if (topFrame < 0 && s.x < -4 * K) topFrame = i;
    }
    expect(s.x).toBeLessThan(-5 * K);
    expect(s.y - CENTER_TO_FEET).toBeGreaterThan(3.4 * K);
    // Pas d'effondrement de la vitesse en montée : la rampe (9 m × K) parcourue à vitesse de marche.
    expect(topFrame).toBeGreaterThan(0);
    expect(topFrame).toBeLessThan(150 * K);
  });

  it('est déterministe (prédiction client = autorité serveur)', () => {
    const inputs: InputCmd[] = [];
    for (let i = 0; i < 300; i++) {
      inputs.push({ s: i, k: (i % 50 < 30 ? KEY.forward : KEY.left) | (i % 40 === 0 ? KEY.jump : 0) | (i > 100 ? KEY.fire : 0), y: -1.2 + i * 0.01, p: 0.1, w: i > 200 ? 0 : 1 });
    }
    const a = createSimState(-20, 1, -5, 0);
    a.frozen = false;
    const b = cloneSimState(a);
    for (const c of inputs) stepPlayer(a, c, world.mover, SIM_DT);
    const other = new PhysicsWorld(MAPS['toy-factory']!);
    for (const c of inputs) stepPlayer(b, c, other.mover, SIM_DT);
    expect(b).toEqual(a);
    other.dispose();
  });

  it('gère munitions, cadence et rechargement', () => {
    const pistol = WEAPONS[0]!;
    const r = run(-28, 0, 0, 30, KEY.fire, 0);
    // Semi-automatique : un seul tir en maintenant la gâchette.
    expect(r.events.filter((e) => e.fired)).toHaveLength(1);
    const s = createSimState(-28, 1, 0, 0);
    s.frozen = false;
    s.weapon = 1;
    let shots = 0;
    for (let i = 0; i < 600; i++) {
      const e = stepPlayer(s, { s: i, k: KEY.fire, y: 0, p: 0, w: 1 }, world.mover, SIM_DT);
      if (e.fired) shots++;
    }
    const rifle = WEAPONS[1]!;
    // 10 s de tir continu : chargeur + rechargements, cadence respectée
    expect(shots).toBeLessThanOrEqual(Math.ceil((10 * rifle.rpm) / 60));
    expect(shots).toBeGreaterThan(rifle.magSize);
    expect(s.mag[1]! + s.reserve[1]!).toBe(rifle.magSize + rifle.reserve - shots);
    expect(pistol.automatic).toBe(false);
  });

  it('gèle le joueur pendant le compte à rebours', () => {
    const s = createSimState(-28, 1, 0, -Math.PI / 2);
    for (let i = 0; i < 60; i++) {
      const e = stepPlayer(s, { s: i, k: KEY.forward | KEY.fire, y: -Math.PI / 2, p: 0, w: 1 }, world.mover, SIM_DT);
      expect(e.fired).toBe(false);
    }
    expect(Math.abs(s.x + 28)).toBeLessThan(0.01);
  });
});

describe('dispersion des tirs', () => {
  it('est déterministe par numéro d’entrée et reste dans le cône', () => {
    const dir: [number, number, number] = [0, 0, -1];
    const pellets = (seq: number) => {
      const rand = shotRandom(seq);
      return Array.from({ length: 9 }, () => spreadDirection(dir, 6, rand));
    };
    const a = pellets(42);
    const b = pellets(42);
    const c = spreadDirection(dir, 6, shotRandom(43));
    expect(a).toEqual(b);
    expect(c).not.toEqual(a[0]);
    const cosMax = Math.cos((6 * Math.PI) / 180);
    for (const d of a) {
      expect(Math.hypot(d[0], d[1], d[2])).toBeCloseTo(1, 6);
      expect(-d[2]).toBeGreaterThanOrEqual(cosMax - 1e-9);
    }
    // Les plombs successifs d'un même tir sont différents.
    expect(a[0]).not.toEqual(a[1]);
  });
});
