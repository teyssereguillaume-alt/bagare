/**
 * Grenades, atouts de classe et trousses de soin : tests de la simulation
 * autoritaire du serveur (Arena), avec une horloge contrôlée.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ARMOR_DAMAGE_FACTOR, CLASSES, getClass } from '@shared/constants/classes';
import { CENTER_TO_FEET, GRENADE, MAX_HEALTH, MEDKIT, SIM_DT } from '@shared/constants/game';
import { WEAPONS } from '@shared/constants/weapons';
import { MAPS, MAP_LIST } from '@shared/maps';
import { initPhysics } from '@shared/sim/physicsWorld';
import { KEY, SNAP_FLAG, type AbilityEvent, type ExplosionEvent, type PickupEvent, type PingEvent, type PlayerSlot } from '@shared/types/protocol';
import { Arena, type DamageInfo } from '../server/src/game/Arena';

beforeAll(async () => {
  await initPhysics();
});

interface Log {
  damage: { info: DamageInfo; killed: boolean }[];
  explosions: ExplosionEvent[];
  abilities: AbilityEvent[];
  pings: { to: PlayerSlot; ev: PingEvent }[];
  pickups: PickupEvent[];
}

const STEP_MS = 1000 / 60;

/** Arène de l'usine, deux joueurs face à face à 6 m dans une zone dégagée, combat actif. */
function setup(mapId = 'toy-factory') {
  const log: Log = { damage: [], explosions: [], abilities: [], pings: [], pickups: [] };
  const arena = new Arena(MAPS[mapId]!, {
    shot: () => undefined,
    damage: (info, killed) => log.damage.push({ info, killed }),
    explosion: (ev) => log.explosions.push(ev),
    ability: (ev) => log.abilities.push(ev),
    ping: (to, ev) => log.pings.push({ to, ev }),
    pickup: (ev) => log.pickups.push(ev),
  });
  arena.setRandom(() => 0);
  arena.setMedkitRandom(() => 0);
  arena.resetForMatch();
  arena.resetForRound(0, false);
  arena.setFrozen(false);
  arena.damageEnabled = true;
  const [a, b] = arena.players;
  // A en (5, 4) regarde vers +z (B) ; B en (5, 10) regarde vers -z.
  Object.assign(a.sim, { x: 5, y: CENTER_TO_FEET, z: 4, vx: 0, vy: 0, vz: 0, yaw: Math.PI, grounded: true });
  Object.assign(b.sim, { x: 5, y: CENTER_TO_FEET, z: 10, vx: 0, vy: 0, vz: 0, yaw: 0, grounded: true });
  let now = 10_000;
  let seq = [0, 0];
  const inputs: [number, number][] = [
    [0, 0],
    [0, 0],
  ];
  /** Fait avancer le temps ; `keys` et `yaw/pitch` : entrées envoyées par chaque joueur (null : aucune entrée). */
  const run = (seconds: number, ka: number | null = 0, kb: number | null = 0, look: { a?: [number, number]; b?: [number, number] } = {}) => {
    if (look.a) inputs[0] = look.a;
    if (look.b) inputs[1] = look.b;
    const n = Math.round(seconds / SIM_DT);
    for (let i = 0; i < n; i++) {
      if (ka !== null) arena.queueInputs(0, [{ s: seq[0]!++, k: ka, y: inputs[0][0] || a.sim.yaw, p: inputs[0][1], w: a.sim.weapon }]);
      if (kb !== null) arena.queueInputs(1, [{ s: seq[1]!++, k: kb, y: inputs[1][0] || b.sim.yaw, p: inputs[1][1], w: b.sim.weapon }]);
      now += STEP_MS;
      arena.tick(now, STEP_MS);
    }
  };
  const press = (slot: PlayerSlot, key: number) => {
    // Un appui = une image enfoncée puis relâchée.
    if (slot === 0) {
      run(SIM_DT, key, 0);
      run(SIM_DT, 0, 0);
    } else {
      run(SIM_DT, 0, key);
      run(SIM_DT, 0, 0);
    }
  };
  return { arena, a, b, log, run, press, snap: (slot: PlayerSlot) => arena.snapshot(slot, now) };
}

describe('grenade', () => {
  it('une grenade à la fois : lancer, rebonds, explosion retardée', () => {
    const { arena, b, log, run, press, snap } = setup();
    expect(snap(0).gear?.g).toBe(GRENADE.max);
    expect(snap(0).gear?.gc).toBe(0);
    // Lancée vers le bas, en direction de B (à 3 m) : elle rebondit au sol avant d'exploser.
    b.sim.z = 7;
    run(SIM_DT, 0, 0, { a: [Math.PI, -1.0] });
    press(0, KEY.grenade);
    const g0 = snap(0).pr.find((p) => p.g === 1);
    expect(g0).toBeDefined();
    expect(snap(0).gear?.g).toBe(0);
    expect(snap(0).gear?.gc).toBeGreaterThan(GRENADE.cooldown - 0.5);
    // Un second appui ne lance rien.
    press(0, KEY.grenade);
    expect(snap(0).pr.filter((p) => p.g === 1)).toHaveLength(1);
    // Pas d'explosion avant le délai…
    run(GRENADE.fuse - 0.3);
    expect(log.explosions).toHaveLength(0);
    const g1 = snap(1).pr.find((p) => p.g === 1)!;
    // … la grenade a rebondi : elle est au sol (pas sous le sol), toujours dans l'arène.
    expect(g1.y).toBeGreaterThan(0);
    expect(g1.y).toBeLessThan(1);
    run(0.4);
    expect(log.explosions).toHaveLength(1);
    expect(snap(0).pr.filter((p) => p.g === 1)).toHaveLength(0);
    // B, à quelques mètres, est touché par l'explosion (arme = grenade).
    const toB = log.damage.find((d) => d.info.victim === 1);
    expect(toB?.info.weapon).toBe(GRENADE.weaponId);
    expect(b.hp).toBeLessThan(MAX_HEALTH);
    void arena;
  });

  it('rebondit sur les murs au lieu de les traverser', () => {
    const { arena, a, run, press, snap } = setup();
    void arena;
    // Face au mur ouest à 3 m : lancer horizontal.
    Object.assign(a.sim, { x: -arena.map.halfSize[0] + 3, z: -13 * (arena.map.scale ?? 1), yaw: Math.PI / 2 });
    run(SIM_DT, 0, 0, { a: [Math.PI / 2, 0] });
    press(0, KEY.grenade);
    for (let i = 0; i < 20; i++) {
      run(0.05);
      const g = snap(0).pr.find((p) => p.g === 1);
      if (!g) break;
      expect(g.x).toBeGreaterThan(-arena.map.halfSize[0]);
    }
    const g = snap(0).pr.find((p) => p.g === 1)!;
    expect(g.vx).toBeGreaterThanOrEqual(0); // repartie vers l'intérieur
  });

  it('une nouvelle grenade toutes les 20 s, et une prête à chaque manche', () => {
    const { arena, a, run, press, snap } = setup();
    expect(GRENADE.cooldown).toBe(20);
    press(0, KEY.grenade);
    expect(a.grenades).toBe(0);
    // Pas avant 20 s…
    run(GRENADE.cooldown - 1);
    expect(a.grenades).toBe(0);
    expect(snap(0).gear?.gc).toBeGreaterThan(0.5);
    expect(snap(0).gear?.gc).toBeLessThan(1.5);
    press(0, KEY.grenade);
    expect(snap(0).pr.filter((p) => p.g === 1)).toHaveLength(0);
    // … puis une de plus, la réserve ne dépasse pas le maximum.
    run(1.2);
    expect(a.grenades).toBe(GRENADE.max);
    expect(snap(0).gear?.gc).toBe(0);
    run(GRENADE.cooldown + 1);
    expect(a.grenades).toBe(GRENADE.max);
    // Et elle se relance aussitôt.
    press(0, KEY.grenade);
    expect(a.grenades).toBe(0);
    // Nouvelle manche, nouveau match : grenade prête.
    arena.resetForRound(1, true);
    expect(a.grenades).toBe(GRENADE.max);
    expect(a.grenadeCd).toBe(0);
    press(0, KEY.grenade);
    arena.resetForMatch();
    expect(a.grenades).toBe(GRENADE.max);
  });

  it('ne se lance pas pendant le compte à rebours', () => {
    const { arena, a, press } = setup();
    arena.setFrozen(true);
    press(0, KEY.grenade);
    expect(a.grenades).toBe(GRENADE.max);
  });
});

describe('classes et atouts', () => {
  it('définit les quatre classes (dont le piégeur)', () => {
    expect(CLASSES.map((c) => c.id)).toEqual(['stealth', 'support', 'action', 'trapper']);
    expect(getClass('stealth').duration).toBe(5);
    expect(getClass('support').duration).toBe(5);
    expect(getClass('action').duration).toBe(3);
  });

  it("Discrète : invisible 5 s, sans que l'adversaire reçoive sa vraie position", () => {
    const { a, log, run, press, snap } = setup();
    a.cls = 'stealth';
    press(0, KEY.ability);
    expect(log.abilities[0]).toMatchObject({ slot: 0, cls: 'stealth', ended: false });
    const ghost = snap(1).players[0]!;
    // A se déplace pendant 2 s (avance vers +z)
    run(2, KEY.left);
    const seenByB = snap(1).players[0]!;
    const seenByA = snap(0).players[0]!;
    expect(seenByB.f & SNAP_FLAG.invisible).toBeTruthy();
    expect(seenByB.x).toBeCloseTo(ghost.x, 5);
    expect(seenByB.z).toBeCloseTo(ghost.z, 5);
    expect(Math.hypot(seenByA.x - seenByB.x, seenByA.z - seenByB.z)).toBeGreaterThan(3);
    // Fin au bout de 5 s
    run(3.1, 0);
    const after = snap(1).players[0]!;
    expect(after.f & SNAP_FLAG.invisible).toBe(0);
    expect(after.x).toBeCloseTo(a.sim.x, 5);
    expect(log.abilities.some((e) => e.ended && e.slot === 0)).toBe(true);
    // Recharge : nouvel appui sans effet
    press(0, KEY.ability);
    expect(log.abilities.filter((e) => !e.ended)).toHaveLength(1);
    expect(snap(0).gear?.cd).toBeGreaterThan(getClass('stealth').cooldown - 1);
  });

  it("la durée est comptée par le serveur, même si le joueur n'envoie plus d'entrées", () => {
    const { a, run, press, snap } = setup();
    a.cls = 'stealth';
    press(0, KEY.ability);
    run(5.2, null, 0); // A n'envoie plus rien
    expect(snap(1).players[0]!.f & SNAP_FLAG.invisible).toBe(0);
  });

  it('Action : le Blindage réduit les dégâts pendant 3 s, même en mort subite', () => {
    const { arena, a, b, log, run, press } = setup();
    b.cls = 'action';
    press(1, KEY.ability);
    // A tire au fusil d'assaut sur B
    run(SIM_DT, KEY.fire, 0);
    const d = log.damage.at(-1)!;
    expect(d.info.armored).toBe(true);
    // (tir à hauteur des yeux : touche à la tête)
    expect(d.info.damage).toBeLessThanOrEqual(Math.ceil(WEAPONS[1]!.damage * WEAPONS[1]!.headMultiplier * ARMOR_DAMAGE_FACTOR));
    // Mort subite : une touche ne tue pas un joueur blindé
    arena.oneHitKill = true;
    run(0.2, KEY.fire, 0);
    expect(b.sim.alive).toBe(true);
    expect(b.hp).toBeGreaterThan(0);
    // Après 3 s, plus de protection : la touche suivante est fatale en mort subite
    run(3, 0, 0);
    run(0.12, KEY.fire, 0);
    run(SIM_DT, 0, 0);
    expect(b.sim.alive).toBe(false);
    expect(log.damage.at(-1)!.info.armored).toBeFalsy();
    void a;
  });

  it("Support : 5 s d'indications sur les pas et les tirs de l'adversaire", () => {
    const { a, b, log, run, press } = setup();
    b.cls = 'support';
    // Avant l'atout : aucun signal
    run(1, KEY.left, 0);
    expect(log.pings).toHaveLength(0);
    press(1, KEY.ability);
    run(1.5, KEY.left, 0);
    const steps = log.pings.filter((p) => p.to === 1 && p.ev.kind === 'step');
    expect(steps.length).toBeGreaterThanOrEqual(2);
    // Position signalée = position réelle de A (au sol)
    const last = steps.at(-1)!.ev.pos;
    expect(Math.hypot(last[0] - a.sim.x, last[2] - a.sim.z)).toBeLessThan(2.5);
    expect(last[1]).toBeCloseTo(a.sim.y - CENTER_TO_FEET, 1);
    run(SIM_DT, KEY.fire, 0);
    expect(log.pings.some((p) => p.ev.kind === 'shot')).toBe(true);
    // Fin du radar
    run(4, 0, 0);
    const count = log.pings.length;
    run(1, KEY.left, 0);
    expect(log.pings.length).toBe(count);
    void b;
  });

  it("Support : le radar repère aussi un adversaire invisible", () => {
    const { a, b, log, run, press } = setup();
    a.cls = 'stealth';
    b.cls = 'support';
    press(0, KEY.ability);
    press(1, KEY.ability);
    run(1.5, KEY.left, 0);
    expect(log.pings.filter((p) => p.ev.kind === 'step').length).toBeGreaterThanOrEqual(2);
    void a;
    void b;
  });

  it("l'atout ne se déclenche pas pendant le compte à rebours", () => {
    const { arena, a, log, press } = setup();
    a.cls = 'action';
    arena.setFrozen(true);
    press(0, KEY.ability);
    expect(log.abilities).toHaveLength(0);
  });
});

describe('trousses de soin', () => {
  it.each(MAP_LIST.map((m) => [m.name, m.id] as const))('« %s » : 4 trousses symétriques tirées au sort', (_n, id) => {
    const { arena } = setup(id);
    const seen = new Set<string>();
    for (let r = 0; r < 12; r++) {
      arena.setMedkitRandom(() => Math.random());
      arena.resetForRound(r, false);
      const kits = arena.medkitPositions;
      expect(kits).toHaveLength(MEDKIT.perRound);
      for (const k of kits) {
        expect(kits.some((o) => o[0] === -k[0] && o[2] === -k[2])).toBe(true);
        seen.add(k.join(','));
      }
    }
    // Les emplacements changent d'une manche à l'autre.
    expect(seen.size).toBeGreaterThan(MEDKIT.perRound);
  });

  it('soigne de 50 PV (sans dépasser 100) et disparaît une fois ramassée', () => {
    const { arena, a, log, run, snap } = setup();
    const kit = arena.medkitPositions[0]!;
    // Joueur en pleine santé : ne ramasse pas
    Object.assign(a.sim, { x: kit[0], y: kit[1] + CENTER_TO_FEET, z: kit[2] });
    run(0.1, 0, 0);
    expect(log.pickups).toHaveLength(0);
    // Blessé : ramasse
    a.hp = 30;
    run(0.1, 0, 0);
    expect(a.hp).toBe(80);
    expect(log.pickups[0]).toMatchObject({ slot: 0, heal: 50 });
    expect(snap(0).mk).toHaveLength(MEDKIT.perRound - 1);
    // Soin plafonné à 100 PV
    const kit2 = arena.medkitPositions[0]!;
    Object.assign(a.sim, { x: kit2[0], y: kit2[1] + CENTER_TO_FEET, z: kit2[2] });
    run(0.1, 0, 0);
    expect(a.hp).toBe(MAX_HEALTH);
    expect(log.pickups[1]!.heal).toBe(20);
  });
});
