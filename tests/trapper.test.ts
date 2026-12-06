/**
 * Classe « Piégeur » : pas d'arme, des mines posées au sol ou sur les murs
 * (5 au plus, la 6e remplace la plus ancienne), déclenchement à 1,5 m en vue
 * directe, explosion 0,25 s plus tard dans un rayon de 3,5 m, mines discrètes
 * pour les adversaires (envoyées seulement de près et en vue directe).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { classAllowed, effectiveClass } from '@shared/constants/classes';
import { CENTER_TO_FEET, MAX_HEALTH, SIM_DT } from '@shared/constants/game';
import { MODES, getMode } from '@shared/constants/modes';
import { MINE, NO_WEAPON } from '@shared/constants/trapper';
import { MAPS } from '@shared/maps';
import { initPhysics } from '@shared/sim/physicsWorld';
import { KEY, type ExplosionEvent, type PlayerSlot, type ShotEvent } from '@shared/types/protocol';
import { Arena, type DamageInfo } from '../server/src/game/Arena';

beforeAll(async () => {
  await initPhysics();
});

const STEP_MS = 1000 / 60;

/** Usine : A (piégeur) en (5, 4), B en (5, 10), zone dégagée, combat actif. */
function setup() {
  const log = { damage: [] as { info: DamageInfo; killed: boolean }[], explosions: [] as ExplosionEvent[], shots: [] as ShotEvent[] };
  const arena = new Arena(MAPS['toy-factory']!, {
    shot: (ev) => log.shots.push(ev),
    damage: (info, killed) => log.damage.push({ info, killed }),
    explosion: (ev) => log.explosions.push(ev),
    ability: () => undefined,
    ping: () => undefined,
    pickup: () => undefined,
  });
  arena.setRandom(() => 0);
  arena.setMedkitRandom(() => 0);
  const [a, b] = arena.players;
  a.cls = 'trapper';
  arena.resetForMatch();
  arena.resetForRound(0, false);
  arena.setFrozen(false);
  arena.damageEnabled = true;
  Object.assign(a.sim, { x: 5, y: CENTER_TO_FEET, z: 4, vx: 0, vy: 0, vz: 0, yaw: Math.PI, pitch: 0, grounded: true });
  Object.assign(b.sim, { x: 5, y: CENTER_TO_FEET, z: 16, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true });
  let now = 10_000;
  const seq = [0, 0];
  const look: [number, number] = [Math.PI, 0];
  const run = (seconds: number, ka = 0, kb = 0) => {
    const n = Math.max(1, Math.round(seconds / SIM_DT));
    for (let i = 0; i < n; i++) {
      arena.queueInputs(0, [{ s: seq[0]!++, k: ka, y: look[0], p: look[1], w: 1 }]);
      arena.queueInputs(1, [{ s: seq[1]!++, k: kb, y: b.sim.yaw, p: 0, w: 1 }]);
      now += STEP_MS;
      arena.tick(now, STEP_MS);
    }
  };
  /** Le piégeur regarde dans une direction puis pose une mine (touche G). */
  const place = (yaw = look[0], pitch = look[1]) => {
    look[0] = yaw;
    look[1] = pitch;
    run(SIM_DT, KEY.grenade);
    run(SIM_DT);
    run(MINE.placeCooldown);
  };
  const feetY = () => a.sim.y - CENTER_TO_FEET;
  return { arena, a, b, log, run, place, look, feetY, snap: (slot: PlayerSlot) => arena.snapshot(slot, now) };
}

describe('piégeur : classe et armes', () => {
  it('seulement dans les modes où chacun choisit ses armes', () => {
    for (const id of ['classic', 'deathmatch', 'koth'] as const) expect(classAllowed(getMode(id), 'trapper')).toBe(true);
    for (const id of ['gungame', 'snipers', 'hunt', 'hideseek'] as const) {
      expect(classAllowed(getMode(id), 'trapper')).toBe(false);
      expect(effectiveClass(getMode(id), 'trapper')).toBe('action');
    }
    // Mode Explosif : l'inverse, le piégeur est imposé à tous.
    for (const m of MODES) expect(effectiveClass(m, 'support')).toBe(m.explosive ? 'trapper' : 'support');
    expect(classAllowed(getMode('explosive'), 'trapper')).toBe(true);
  });

  it('aucune arme : ni tir, ni visée, ni rechargement, ni grenade', () => {
    const { a, log, run, snap } = setup();
    expect(a.sim.lockedWeapon).toBe(NO_WEAPON);
    const mag = a.sim.mag.slice();
    run(0.5, KEY.fire | KEY.aim);
    expect(log.shots).toHaveLength(0);
    expect(a.sim.aiming).toBe(false);
    expect(a.sim.mag).toEqual(mag);
    run(0.2, KEY.reload);
    expect(a.sim.reload).toBe(0);
    expect(a.grenades).toBe(0);
    expect(snap(0).gear?.g).toBe(0);
    expect(snap(0).pr).toHaveLength(0);
  });

  it('court dès qu’il avance, sans touche de course', () => {
    const { a, b, run } = setup();
    run(0.6, KEY.forward, KEY.forward);
    expect(a.sim.sprinting).toBe(true);
    expect(b.sim.sprinting).toBe(false);
    expect(Math.hypot(a.sim.vx, a.sim.vz)).toBeGreaterThan(Math.hypot(b.sim.vx, b.sim.vz) * 1.3);
  });
});

describe('piégeur : pose des mines', () => {
  it('au sol (regard vers le bas)', () => {
    const { arena, a, place, feetY } = setup();
    place(Math.PI, -1.2);
    const [m] = arena.minesDebug;
    expect(m).toBeDefined();
    expect(m!.owner).toBe(0);
    expect(m!.normal[1]).toBeGreaterThan(0.9);
    expect(m!.pos[1]).toBeCloseTo(feetY() + MINE.surfaceOffset, 1);
    // Devant le joueur (vers +z), à moins de 3 m.
    const d = Math.hypot(m!.pos[0] - a.sim.x, m!.pos[2] - a.sim.z);
    expect(d).toBeGreaterThan(0.2);
    expect(d).toBeLessThan(MINE.placeRange);
  });

  it('sur un mur (regard droit vers un mur proche)', () => {
    const { arena, a, place } = setup();
    // Face au mur ouest, à 2 m.
    Object.assign(a.sim, { x: -arena.map.halfSize[0] + 2, z: -13 * (arena.map.scale ?? 1) });
    place(Math.PI / 2, 0);
    const [m] = arena.minesDebug;
    expect(m).toBeDefined();
    expect(Math.abs(m!.normal[1])).toBeLessThan(0.2);
    expect(m!.normal[0]).toBeGreaterThan(0.9); // le mur fait face à l'est
    expect(m!.pos[0]).toBeCloseTo(-arena.map.halfSize[0] + MINE.surfaceOffset, 1);
    expect(m!.pos[1]).toBeGreaterThan(1);
  });

  it('rien à portée devant soi : la mine est posée sous ses pieds', () => {
    const { arena, a, place, feetY } = setup();
    place(Math.PI, 0.3);
    const [m] = arena.minesDebug;
    expect(m).toBeDefined();
    expect(m!.normal[1]).toBeGreaterThan(0.9);
    expect(Math.hypot(m!.pos[0] - a.sim.x, m!.pos[2] - a.sim.z)).toBeLessThan(0.1);
    expect(m!.pos[1]).toBeCloseTo(feetY() + MINE.surfaceOffset, 1);
  });

  it('5 mines au plus : la 6e fait disparaître la première posée', () => {
    const { arena, a, place } = setup();
    // Mines espacées de 2,5 m : le piégeur ne repasse pas sur une mine armée (il la déclencherait).
    for (let i = 0; i < 5; i++) {
      a.sim.x = -4 + i * 2.5;
      place(Math.PI, -1.5);
    }
    const first = arena.minesDebug.map((m) => m.id);
    expect(first).toHaveLength(MINE.max);
    a.sim.x = 8.5;
    place(Math.PI, -1.5);
    const after = arena.minesDebug.map((m) => m.id);
    expect(after).toHaveLength(MINE.max);
    expect(after).not.toContain(first[0]);
    expect(after.slice(0, 4)).toEqual(first.slice(1));
  });

  it('pas plus d’une pose toutes les 0,8 s', () => {
    const { arena, run, look } = setup();
    look[1] = -1.5;
    run(SIM_DT, KEY.grenade);
    run(SIM_DT);
    run(SIM_DT, KEY.grenade);
    run(SIM_DT);
    expect(arena.minesDebug).toHaveLength(1);
  });

  it('pas de pose pendant le compte à rebours', () => {
    const { arena, run, look } = setup();
    arena.setFrozen(true);
    look[1] = -1.5;
    run(SIM_DT, KEY.grenade);
    run(SIM_DT);
    expect(arena.minesDebug).toHaveLength(0);
  });
});

describe('piégeur : déclenchement et dégâts', () => {
  /** Mine posée au sol en (5, ~6), armée. */
  const armed = () => {
    const t = setup();
    t.a.sim.z = 6;
    t.place(Math.PI, -1.5);
    t.a.sim.z = -8; // le piégeur s'éloigne
    t.run(MINE.armTime);
    expect(t.arena.minesDebug[0]!.armed).toBe(true);
    return t;
  };

  it('ne se déclenche pas avant d’être armée', () => {
    const { arena, a, b, run, place, log } = setup();
    a.sim.z = 6;
    place(Math.PI, -1.5);
    const m = arena.minesDebug[0]!;
    expect(m.armed).toBe(false);
    Object.assign(b.sim, { x: m.pos[0], z: m.pos[2] });
    run(0.3);
    expect(log.explosions).toHaveLength(0);
    expect(arena.minesDebug[0]!.triggered).toBe(false);
  });

  it('le piégeur déclenche aussi ses propres mines (une fois armées) et en subit les dégâts', () => {
    const { arena, a, run, place, log } = setup();
    a.sim.z = 6;
    // Mine posée sous ses pieds : rien pendant l'armement…
    place(Math.PI, -1.5);
    run(MINE.armTime - MINE.placeCooldown - 0.2);
    expect(arena.minesDebug[0]!.triggered).toBe(false);
    expect(a.hp).toBe(MAX_HEALTH);
    // … puis, armée, elle se déclenche sous lui et le blesse gravement.
    run(0.5);
    run(MINE.fuse + 0.1);
    expect(log.explosions).toHaveLength(1);
    expect(log.damage.some((d) => d.info.victim === 0 && d.info.attacker === null)).toBe(true);
    expect(a.hp).toBeLessThan(MAX_HEALTH / 2);
  });

  it('en passant près d’une de ses mines armées, le piégeur la déclenche', () => {
    const { arena, a, run, place, log } = setup();
    a.sim.z = 6;
    place(Math.PI, -1.5);
    a.sim.z = 12;
    run(MINE.armTime);
    expect(log.explosions).toHaveLength(0);
    a.sim.z = 6.8;
    run(SIM_DT * 2);
    expect(arena.minesDebug[0]!.triggered).toBe(true);
  });

  it('un adversaire à plus de 1,5 m ne la déclenche pas', () => {
    const { arena, b, run } = armed();
    const m = arena.minesDebug[0]!;
    Object.assign(b.sim, { x: m.pos[0] + MINE.triggerRadius + 0.6, z: m.pos[2] });
    run(0.5);
    expect(arena.minesDebug[0]!.triggered).toBe(false);
  });

  it('marcher dessus : explosion après un court délai, quasi mortelle', () => {
    const { arena, a, b, run, log } = armed();
    const m = arena.minesDebug[0]!;
    Object.assign(b.sim, { x: m.pos[0], z: m.pos[2] });
    run(SIM_DT * 2);
    expect(arena.minesDebug[0]!.triggered).toBe(true);
    expect(log.explosions).toHaveLength(0);
    run(MINE.fuse);
    expect(log.explosions).toHaveLength(1);
    expect(arena.minesDebug).toHaveLength(0);
    const hit = log.damage.find((d) => d.info.victim === 1)!;
    expect(hit.info.weapon).toBe(MINE.weaponId);
    expect(hit.info.attacker).toBe(0);
    expect(hit.info.damage).toBeGreaterThanOrEqual(90);
    // Le piégeur, loin, n'est pas touché.
    expect(a.hp).toBe(MAX_HEALTH);
  });

  it('dégâts décroissants avec la distance, nuls au-delà de 3,5 m', () => {
    const { arena, b, run, log } = armed();
    const m = arena.minesDebug[0]!;
    // B la déclenche en passant à 1,4 m puis s'éloigne à ~3 m avant l'explosion.
    Object.assign(b.sim, { x: m.pos[0] + 1.4 + 0.35, z: m.pos[2] });
    run(SIM_DT * 2);
    expect(arena.minesDebug[0]!.triggered).toBe(true);
    Object.assign(b.sim, { x: m.pos[0] + 3 + 0.35 });
    run(MINE.fuse);
    const far = log.damage.find((d) => d.info.victim === 1);
    expect(far).toBeDefined();
    expect(far!.info.damage).toBeGreaterThan(0);
    expect(far!.info.damage).toBeLessThan(25);
    expect(b.hp).toBeGreaterThan(MAX_HEALTH - 25);
  });

  it('atout Détonation : toutes ses mines armées explosent ; sans mine, rien (atout gardé)', () => {
    const t = setup();
    // Sans mine : l'atout ne part pas.
    t.run(SIM_DT, KEY.ability);
    t.run(SIM_DT);
    expect(t.a.abilityT).toBe(0);
    expect(t.a.abilityCd).toBe(0);
    for (let i = 0; i < 3; i++) {
      t.a.sim.x = 2 + i * 2;
      t.place(Math.PI, -1.5);
    }
    // Il s'éloigne avant l'armement (sinon il déclencherait lui-même ses mines).
    t.a.sim.z = 14;
    t.run(MINE.armTime);
    t.run(SIM_DT, KEY.ability);
    t.run(SIM_DT * 3);
    expect(t.log.explosions).toHaveLength(3);
    expect(t.arena.minesDebug).toHaveLength(0);
    t.run(0.3);
    expect(t.a.abilityCd).toBeGreaterThan(15);
    // Le piégeur, loin de ses mines, n'a rien.
    expect(t.a.hp).toBe(MAX_HEALTH);
  });
});

describe('piégeur : mines discrètes', () => {
  it('le poseur reçoit toutes ses mines ; un adversaire seulement de près et en vue directe', () => {
    const { arena, a, b, place, snap } = setup();
    a.sim.z = 6;
    place(Math.PI, -1.5);
    const m = arena.minesDebug[0]!;
    // Poseur : toujours, même loin.
    a.sim.z = -14;
    expect(snap(0).mn?.map((x) => x.i)).toEqual([m.id]);
    expect(snap(0).mn?.[0]?.o).toBe(0);
    // Adversaire loin (> 9 m) : rien.
    Object.assign(b.sim, { x: m.pos[0], z: m.pos[2] + MINE.foeSightRange + 3 });
    expect(snap(1).mn).toBeUndefined();
    // Adversaire à 5 m, en vue directe : il la reçoit.
    Object.assign(b.sim, { x: m.pos[0], z: m.pos[2] + 5 });
    expect(snap(1).mn?.map((x) => x.i)).toEqual([m.id]);
  });

  it('une nouvelle manche retire toutes les mines', () => {
    const { arena, place } = setup();
    place(Math.PI, -1.5);
    expect(arena.minesDebug).toHaveLength(1);
    arena.resetForRound(1, true);
    expect(arena.minesDebug).toHaveLength(0);
  });
});
