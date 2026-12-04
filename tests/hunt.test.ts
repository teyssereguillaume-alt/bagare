/**
 * Mode Chasse : muret destructible, silhouette à quatre pattes, tours
 * chasseur / proie, points par partie du corps, visibilité côté serveur.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { CENTER_TO_FEET, SIM_DT } from '@shared/constants/game';
import { HUNT, STANCE } from '@shared/constants/hunt';
import { getMode } from '@shared/constants/modes';
import { getMap, mapForMode } from '@shared/maps';
import { PRONE_PARTS, proneSamples, proneToWorld, rayProne, type Vec3 } from '@shared/sim/hitbox';
import { HuntWall, applyHoles, createHuntWalls, type HuntHole } from '@shared/sim/huntWall';
import { initPhysics, PhysicsWorld } from '@shared/sim/physicsWorld';
import { createSimState } from '@shared/sim/state';
import { stepPlayer } from '@shared/sim/step';
import { KEY, SNAP_FLAG, type HuntEvent, type InputCmd, type RoomStateDTO, type Snapshot } from '@shared/types/protocol';
import { eyePosition } from '../server/src/game/Combat';
import { Room, type MemberSocket } from '../server/src/rooms/Room';

beforeAll(async () => {
  await initPhysics();
});

const STEP_MS = 1000 / 60;
const TIME_SCALE = 0.05;

function setup() {
  let now = 100_000;
  const room = new Room('CHASSE', 'toy-factory', now, TIME_SCALE);
  room.huntRandom = () => 0; // A (emplacement 0) tire en premier
  const states: (RoomStateDTO | null)[] = [null, null];
  const snaps: (Snapshot | null)[] = [null, null];
  const hunts: HuntEvent[][] = [[], []];
  const shots: number[] = [0, 0];
  for (const slot of [0, 1] as const) {
    room.addMember(`jeton-${slot}`, slot === 0 ? 'Alice' : 'Bob', {
      id: `s${slot}`,
      emit: ((ev: string, payload: unknown) => {
        if (ev === 'room:state') states[slot] = payload as RoomStateDTO;
        if (ev === 'snap') snaps[slot] = payload as Snapshot;
        if (ev === 'hunt') hunts[slot]!.push(payload as HuntEvent);
        if (ev === 'shot') shots[slot]!++;
        return true;
      }) as MemberSocket['emit'],
    }, now);
  }
  room.setMode(0, 'hunt', now);
  const arena = () => room.debugArena;
  arena().setRandom(() => 0);
  room.setReady(0, true, now);
  room.setReady(1, true, now);
  const seq = [0, 0];
  const tick = (cmds: [Partial<InputCmd> | null, Partial<InputCmd> | null] = [null, null]) => {
    for (const slot of [0, 1] as const) {
      const c = cmds[slot];
      if (!c) continue;
      const s = arena().players[slot].sim;
      room.queueInputs(slot, [{ s: seq[slot]!++, k: 0, y: s.yaw, p: s.pitch, w: s.weapon, ...c }], now);
    }
    now += STEP_MS;
    room.tick(now, true);
  };
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds / SIM_DT); i++) tick();
  };
  const until = (pred: () => boolean, maxSeconds = 30) => {
    for (let i = 0; i < maxSeconds * 60 && !pred(); i++) tick();
    return pred();
  };
  const step = () => arena().hunt!.step;
  /** Angles pour viser un point depuis les yeux du joueur. */
  const anglesTo = (slot: 0 | 1, target: Vec3) => {
    const eye = eyePosition(arena().players[slot].sim);
    const dx = target[0] - eye[0];
    const dy = target[1] - eye[1];
    const dz = target[2] - eye[2];
    return { y: Math.atan2(-dx, -dz), p: Math.atan2(dy, Math.hypot(dx, dz)) };
  };
  /** Le chasseur vise (lunette) puis tire sur un point. */
  const shootAt = (slot: 0 | 1, target: Vec3) => {
    const a = anglesTo(slot, target);
    const aim = { k: KEY.aim, ...a };
    for (let i = 0; i < 10; i++) tick(slot === 0 ? [aim, null] : [null, aim]);
    const fire = { k: KEY.aim | KEY.fire, ...a };
    tick(slot === 0 ? [fire, null] : [null, fire]);
    tick(slot === 0 ? [aim, null] : [null, aim]);
  };
  /** Joue jusqu'à l'étape « aim » du tour `turn`. */
  const toAim = (turn: number) => until(() => room.phase === 'playing' && arena().hunt!.turn === turn && step() === 'aim');
  const preyPart = (slot: 0 | 1, part: string): Vec3 => {
    const s = arena().players[slot].sim;
    const def = PRONE_PARTS.find((p) => p.part === part)!;
    const mid: Vec3 = [(def.a[0] + def.b[0]) / 2, (def.a[1] + def.b[1]) / 2, (def.a[2] + def.b[2]) / 2];
    return proneToWorld([s.x, s.y, s.z], s.yaw, mid);
  };
  return { room, arena, states, snaps, hunts, shots, tick, run, until, step, shootAt, toAim, preyPart, anglesTo, get now() { return now; } };
}

describe('muret destructible', () => {
  it('trou déterministe, bords irréguliers, reconstruction identique', () => {
    const w = new HuntWall(HUNT.wallZ);
    expect(w.solidAt(0, 0.6)).toBe(true);
    const n = w.punch(0, 0.6);
    // Environ π r² / case² cases (bords irréguliers).
    const expected = (Math.PI * HUNT.holeRadius ** 2) / HUNT.cell ** 2;
    expect(n).toBeGreaterThan(expected * 0.6);
    expect(n).toBeLessThan(expected * 1.5);
    expect(w.solidAt(0, 0.6)).toBe(false);
    expect(w.solidAt(1, 0.6)).toBe(true);
    // Un second tir au même endroit ne détruit presque plus rien.
    expect(w.punch(0, 0.6)).toBeLessThan(n * 0.3);
    // Reconstruction (client) à partir de la liste des trous : même grille.
    const holes: HuntHole[] = [[0, 0, 0.6], [0, 0, 0.6], [1, -3.217, 0.15], [1, 6.98, 1.25]];
    const a = createHuntWalls();
    const b = createHuntWalls();
    applyHoles(a, holes);
    applyHoles(b, holes.slice(0, 2));
    applyHoles(b, holes, 2);
    expect(Buffer.from(a[0].cells).equals(Buffer.from(b[0].cells))).toBe(true);
    expect(Buffer.from(a[1].cells).equals(Buffer.from(b[1].cells))).toBe(true);
    expect(Buffer.from(a[0].cells).equals(Buffer.from(w.cells))).toBe(true);
  });

  it('les bandes du maillage couvrent exactement les cases intactes', () => {
    const w = new HuntWall(-HUNT.wallZ);
    for (const [x, y] of [[-6.9, 0.1], [0, 1.25], [2, 0.6], [2.3, 0.7]]) w.punch(x!, y!);
    const covered = new Uint8Array(w.cells.length);
    for (const [c0, c1, r0, nr] of w.runs()) {
      for (let r = r0; r < r0 + nr; r++) for (let c = c0; c < c1; c++) covered[r * w.cols + c]! += 1;
    }
    expect(Buffer.from(covered).equals(Buffer.from(w.cells))).toBe(true);
  });

  it('segment arrêté par le muret intact, pas par un trou ni au-dessus', () => {
    const w = new HuntWall(0);
    expect(w.blocks([0, 0.5, 5], [0, 0.5, -5])).toBe(true);
    expect(w.blocks([0, 2, 5], [0, 2, -5])).toBe(false);
    w.punch(0, 0.5);
    expect(w.blocks([0, 0.5, 5], [0, 0.5, -5])).toBe(false);
    expect(w.blocks([0, 0.5, 5], [0, 0.5, 1])).toBe(false); // ne traverse pas le plan
  });
});

describe('silhouette à quatre pattes', () => {
  const p: Vec3 = [0, CENTER_TO_FEET, 0];
  // Vue de côté (proie tournée vers -z, tir horizontal venant de +x).
  const side = (l: Vec3) => {
    const w = proneToWorld(p, 0, l);
    return rayProne([10, w[1], w[2]], [-1, 0, 0], 50, p, 0);
  };
  it('tête, torse, bras, jambe selon la partie visée', () => {
    expect(side([0.62, 0, 0.62])?.part).toBe('head');
    expect(side([0.05, 0, 0.6])?.part).toBe('torso');
    expect(side([0.23, 0.42, 0.3])?.part).toBe('arm');
    expect(side([-0.6, 0.17, 0.33])?.part).toBe('leg');
    expect(side([0.2, 0, 1.2])).toBeNull();
  });
  it('rien ne dépasse 1 m de hauteur : caché par le muret de 1,30 m', () => {
    for (const sp of proneSamples(p, 0.7)) expect(sp[1] - (p[1] - CENTER_TO_FEET)).toBeLessThan(1);
  });
  it('prédiction client : à quatre pattes on rampe sans tirer ni sauter', async () => {
    const world = new PhysicsWorld(getMap('toy-factory'));
    const s = createSimState(5, CENTER_TO_FEET + 0.05, 4, 0);
    s.frozen = false;
    s.stance = STANCE.prone;
    s.weapon = 3;
    for (let i = 0; i < 120; i++) {
      const r = stepPlayer(s, { s: i, k: KEY.forward | KEY.sprint | KEY.fire | KEY.jump | KEY.aim, y: 0, p: 0, w: 3 }, world.mover, SIM_DT);
      expect(r.fired).toBe(false);
      expect(r.jumped).toBe(false);
    }
    expect(Math.hypot(s.vx, s.vz)).toBeLessThanOrEqual(HUNT.crawlSpeed + 1e-6);
    expect(s.aiming).toBe(false);
    world.dispose();
  });
});

describe('mode Chasse', () => {
  it('terrain dédié, habillé comme l’arène choisie', () => {
    const t = setup();
    expect(t.arena().map.id).toBe('toy-factory@chasse');
    expect(t.arena().map.style).toBe('factory');
    expect(mapForMode('desert-arena', 'hunt').style).toBe('desert');
    expect(mapForMode('toy-factory', 'classic').id).toBe('toy-factory');
    expect(t.states[0]?.mode).toBe('hunt');
    expect(t.states[0]?.target).toBe(100);
  });

  it('tour 1 : la proie se cache à quatre pattes, le chasseur attend puis vise avec une seule balle', () => {
    const t = setup();
    t.until(() => t.room.phase === 'playing');
    const [a, b] = t.arena().players;
    expect(t.step()).toBe('hide');
    expect(a.sim.stance).toBe(STANCE.hunter);
    expect(b.sim.stance).toBe(STANCE.prone);
    expect(a.sim.frozen).toBe(true);
    expect(b.sim.frozen).toBe(false);
    // La proie rampe pendant que le chasseur ne peut pas bouger.
    const ax = a.sim.x;
    const bx = b.sim.x;
    // (étape « hide » accélérée : 3 s × 0,05 = 9 boucles)
    for (let i = 0; i < 6; i++) t.tick([{ k: KEY.left }, { k: KEY.left | KEY.sprint }]);
    expect(t.step()).toBe('hide');
    expect(a.sim.x).toBeCloseTo(ax, 3);
    expect(Math.abs(b.sim.x - bx)).toBeGreaterThan(0.08);
    expect(Math.hypot(b.sim.vx, b.sim.vz)).toBeLessThanOrEqual(HUNT.crawlSpeed + 1e-6);
    t.toAim(0);
    expect(a.sim.frozen).toBe(false);
    expect(a.sim.weapon).toBe(3);
    expect(a.sim.mag[3]).toBe(1);
    expect(a.sim.reserve[3]).toBe(0);
    expect(t.snaps[0]?.hunt?.st).toBe('aim');
    expect(t.snaps[0]?.hunt?.sh).toBe(0);
  });

  it('la proie ne peut pas passer la tête au-dessus ni à travers le muret', () => {
    const t = setup();
    t.until(() => t.room.phase === 'playing');
    const b = t.arena().players[1];
    // B regarde vers son muret (+z) et avance longuement, en biais.
    for (let i = 0; i < 240; i++) t.tick([null, { k: KEY.forward | KEY.left, y: Math.PI }]);
    const s = b.sim;
    expect(s.z).toBeLessThan(-HUNT.wallZ - HUNT.wallGap + 0.05);
    for (const sp of proneSamples([s.x, s.y, s.z], s.yaw)) {
      expect(sp[2]).toBeLessThan(-HUNT.wallZ - HUNT.wallThickness / 2);
      expect(Math.abs(sp[0])).toBeLessThan(HUNT.wallHalfWidth);
    }
  });

  it('balle à travers le muret : tête 40 points, trou dans le muret, rôles échangés', () => {
    const t = setup();
    t.toAim(0);
    const head = t.preyPart(1, 'head');
    t.shootAt(0, head);
    const ev = t.hunts[0]!.at(-1)!;
    expect(ev).toMatchObject({ shooter: 0, part: 'head', points: HUNT.points.head, timeout: false });
    expect(t.hunts[1]!.at(-1)).toEqual(ev);
    expect(t.room.scores?.slice(0, 2)).toEqual([40, 0]);
    expect(t.step()).toBe('result');
    // Trou dans le muret de B (index 1), pas dans celui de A (la balle passe au-dessus).
    const holes = t.arena().hunt!.holes;
    expect(holes).toHaveLength(1);
    expect(holes[0]![0]).toBe(1);
    expect(t.arena().hunt!.walls[1].damage).toBeGreaterThan(0);
    // La proie a « entendu » le tir (effets).
    expect(t.shots[1]).toBeGreaterThan(0);
    // Une seule balle : plus rien à tirer.
    expect(t.arena().players[0].sim.mag[3]).toBe(0);
    // Tour suivant : B chasse, A se cache.
    t.until(() => t.arena().hunt!.turn === 1);
    expect(t.arena().hunt!.shooter).toBe(1);
    expect(t.arena().players[0].sim.stance).toBe(STANCE.prone);
    expect(t.arena().players[1].sim.stance).toBe(STANCE.hunter);
    expect(t.arena().players[1].sim.mag[3]).toBe(1);
    // Le trou est transmis aux deux joueurs.
    expect(t.snaps[1]?.hunt?.h).toEqual(holes.flat());
  });

  it('points par partie : torse 25, bras 15, jambe 10, raté 0', () => {
    const parts = [
      ['torso', HUNT.points.torso],
      ['arm', HUNT.points.arm],
      ['leg', HUNT.points.leg],
    ] as const;
    for (const [part, pts] of parts) {
      const t = setup();
      t.toAim(0);
      // B de profil (tourné vers -x) pour viser chaque partie sans que la tête la cache.
      t.arena().players[1].sim.yaw = Math.PI / 2;
      t.tick();
      const target = t.preyPart(1, part);
      t.shootAt(0, target);
      const ev = t.hunts[0]!.at(-1)!;
      expect(ev.part).toBe(part);
      expect(ev.points).toBe(pts);
      expect(t.room.scores[0]).toBe(pts);
    }
    // Raté : dans le muret, loin de la proie -> trou, 0 point.
    const t = setup();
    t.toAim(0);
    t.shootAt(0, [-5, 0.5, -HUNT.wallZ]);
    expect(t.hunts[0]!.at(-1)).toMatchObject({ part: null, points: 0 });
    expect(t.arena().hunt!.holes).toHaveLength(1);
    expect(t.room.scores?.slice(0, 2)).toEqual([0, 0]);
  });

  it('la proie cachée n’est jamais transmise au chasseur ; un trou la rend visible', () => {
    const t = setup();
    t.until(() => t.room.phase === 'playing');
    const b = t.arena().players[1];
    // B rampe vers la gauche : derrière le muret intact.
    for (let i = 0; i < 60; i++) t.tick([null, { k: KEY.right, y: Math.PI }]);
    t.tick();
    const seen = t.snaps[0]!.players[1]!;
    expect(seen.f & SNAP_FLAG.hidden).not.toBe(0);
    expect(seen.f & SNAP_FLAG.prone).not.toBe(0);
    expect(Math.abs(seen.x - b.sim.x)).toBeGreaterThan(0.5); // ancienne position, pas la vraie
    // B se voit lui-même et voit le chasseur.
    expect(t.snaps[1]!.players[0]!.f & SNAP_FLAG.hidden).toBe(0);
    // Trou dans le muret sur la ligne de vue vers la tête de B : visible.
    const eye = eyePosition(t.arena().players[0].sim);
    const head = t.preyPart(1, 'head');
    const wall = t.arena().hunt!.walls[1];
    const k = (wall.z - eye[2]) / (head[2] - eye[2]);
    wall.punch(eye[0] + (head[0] - eye[0]) * k, eye[1] + (head[1] - eye[1]) * k);
    t.tick();
    const now = t.snaps[0]!.players[1]!;
    expect(now.f & SNAP_FLAG.hidden).toBe(0);
    expect(now.x).toBeCloseTo(b.sim.x, 5);
  });

  it('la proie ne peut pas tirer ; temps écoulé sans tir : 0 point et rôles échangés', () => {
    const t = setup();
    t.toAim(0);
    for (let i = 0; i < 20; i++) t.tick([null, { k: i % 2 ? KEY.fire : 0, y: Math.PI }]);
    expect(t.hunts[0]).toHaveLength(0);
    expect(t.shots[0]).toBe(0);
    t.until(() => t.step() === 'result');
    expect(t.hunts[0]!.at(-1)).toMatchObject({ shooter: 0, timeout: true, points: 0, part: null });
    t.until(() => t.arena().hunt!.turn === 1);
    expect(t.arena().hunt!.shooter).toBe(1);
  });

  it('victoire à 100 : le second chasseur a toujours sa dernière chance', () => {
    const t = setup();
    t.toAim(0);
    t.room.scores = [70, 40];
    t.shootAt(0, t.preyPart(1, 'head')); // A : 110
    expect(t.room.scores[0]).toBe(110);
    // 110 - 40 = 70 > 40 : B ne peut plus rattraper, mais l'écart doit dépasser une tête.
    t.until(() => t.room.phase === 'matchEnd' || t.arena().hunt!.turn === 1);
    expect(t.room.phase).toBe('matchEnd');
    expect(t.room.matchWinner).toBe(0);

    const u = setup();
    u.toAim(0);
    u.room.scores = [70, 70];
    u.shootAt(0, u.preyPart(1, 'head')); // A : 110, B peut encore égaliser ou dépasser
    u.until(() => u.room.phase === 'matchEnd' || u.arena().hunt!.turn === 1);
    expect(u.room.phase).toBe('playing');
    u.toAim(1);
    u.until(() => u.step() === 'result'); // B ne tire pas
    u.until(() => u.room.phase === 'matchEnd');
    expect(u.room.matchWinner).toBe(0);
    expect(u.room.matchEndReason).toBe('score');
  });

  it('nombre maximal de tours : égalité -> match nul', () => {
    const t = setup();
    t.toAim(0);
    const h = t.arena().hunt!;
    h.turn = HUNT.maxTurns - 1;
    t.room.scores = [30, 30];
    t.until(() => t.room.phase === 'matchEnd');
    expect(t.room.matchWinner).toBe(-1);
    expect(t.room.matchEndReason).toBe('draw');
  });

  it('pause pendant « cacher » : à la reprise le chasseur reste immobile', () => {
    const t = setup();
    t.until(() => t.room.phase === 'playing' && t.step() === 'hide');
    t.room.onDisconnect(1, t.now);
    t.run(0.2);
    t.room.onReconnect(1, { id: 'x', emit: (() => true) as MemberSocket['emit'] }, t.now);
    t.until(() => t.room.frozenUntil === 0);
    expect(t.step()).toBe('hide');
    expect(t.arena().players[0].sim.frozen).toBe(true);
    expect(t.arena().players[1].sim.frozen).toBe(false);
    t.toAim(0);
    expect(t.arena().players[0].sim.frozen).toBe(false);
  });

  it('pas d’atout ni de grenade, pas de trousses', () => {
    const t = setup();
    t.toAim(0);
    expect(t.arena().players[0].grenades).toBe(0);
    t.tick([{ k: KEY.ability | KEY.grenade }, null]);
    expect(t.arena().players[0].abilityT).toBe(0);
    expect(t.snaps[0]!.pr).toHaveLength(0);
    expect(t.arena().medkitPositions).toHaveLength(0);
    expect(getMode('hunt').medkits).toBe(false);
  });
});
