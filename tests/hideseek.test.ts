/**
 * Mode Cache-cache : catalogue des déguisements, hitbox du déguisement,
 * manche (cachette puis recherche), indices, bouton de déguisement, tirs
 * ratés pénalisés, flashbang, échange des rôles et victoire.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { CENTER_TO_FEET, SIM_DT } from '@shared/constants/game';
import { HIDESEEK } from '@shared/constants/hideseek';
import { STANCE } from '@shared/constants/hunt';
import { getMode } from '@shared/constants/modes';
import { MAP_LIST, getMap } from '@shared/maps';
import { disguiseToWorld, disguisesFor, rayDisguise } from '@shared/sim/disguise';
import type { Vec3 } from '@shared/sim/hitbox';
import { initPhysics, PhysicsWorld } from '@shared/sim/physicsWorld';
import { createSimState } from '@shared/sim/state';
import { stepPlayer } from '@shared/sim/step';
import { KEY, SNAP_FLAG, type FlashEvent, type HintEvent, type InputCmd, type RoomStateDTO, type Snapshot } from '@shared/types/protocol';
import { eyePosition } from '../server/src/game/Combat';
import { Room, type MemberSocket } from '../server/src/rooms/Room';

beforeAll(async () => {
  await initPhysics();
});

const STEP_MS = 1000 / 60;
const TIME_SCALE = 0.05;

function setup(mapId = 'toy-factory') {
  let now = 100_000;
  const room = new Room('CACHE1', mapId, now, TIME_SCALE);
  room.seekRandom = () => 0; // A (emplacement 0) cherche en premier
  const states: (RoomStateDTO | null)[] = [null, null];
  const snaps: (Snapshot | null)[] = [null, null];
  const hints: HintEvent[][] = [[], []];
  const flashes: FlashEvent[][] = [[], []];
  for (const slot of [0, 1] as const) {
    room.addMember(`jeton-${slot}`, slot === 0 ? 'Alice' : 'Bob', {
      id: `s${slot}`,
      emit: ((ev: string, payload: unknown) => {
        if (ev === 'room:state') states[slot] = payload as RoomStateDTO;
        if (ev === 'snap') snaps[slot] = payload as Snapshot;
        if (ev === 'hint') hints[slot]!.push(payload as HintEvent);
        if (ev === 'flash') flashes[slot]!.push(payload as FlashEvent);
        return true;
      }) as MemberSocket['emit'],
    }, now);
  }
  room.setMode(0, 'hideseek', now);
  const arena = () => room.debugArena;
  arena().setRandom(() => 0); // tirs sans dispersion
  let dr = 0;
  arena().disguiseRandom = () => (dr = (dr + 0.37) % 1);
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
  const until = (pred: () => boolean, maxSeconds = 30) => {
    for (let i = 0; i < maxSeconds * 60 && !pred(); i++) tick();
    return pred();
  };
  const hs = () => arena().hideSeek!;
  const seeker = () => hs().seeker;
  const hider = () => (hs().seeker === 0 ? 1 : 0) as 0 | 1;
  /** Joue jusqu'à la recherche de la manche `round`. */
  const toSeek = (round: number) => until(() => room.phase === 'playing' && room.round === round && hs().step === 'seek');
  /** Place les deux joueurs face à face, 6 m d'écart, dans une allée dégagée. */
  const faceOff = () => {
    const sk = arena().players[seeker()].sim;
    const hd = arena().players[hider()].sim;
    Object.assign(sk, { x: 5, y: CENTER_TO_FEET, z: 7, vx: 0, vy: 0, vz: 0, yaw: 0 });
    Object.assign(hd, { x: 5, y: CENTER_TO_FEET, z: 1, vx: 0, vy: 0, vz: 0, yaw: 0.6 });
    tick();
  };
  /** Point visé sur le déguisement (centre de sa première boîte). */
  const disguisePoint = (): Vec3 => {
    const h = arena().players[hider()].sim;
    const def = arena().disguises[hs().disguise[hider()]!]!;
    return disguiseToWorld([h.x, h.y - CENTER_TO_FEET, h.z], h.yaw, def.parts[0]!.c);
  };
  const anglesTo = (slot: 0 | 1, target: Vec3) => {
    const eye = eyePosition(arena().players[slot].sim);
    const dx = target[0] - eye[0];
    const dy = target[1] - eye[1];
    const dz = target[2] - eye[2];
    return { y: Math.atan2(-dx, -dz), p: Math.atan2(dy, Math.hypot(dx, dz)) };
  };
  /** Le chercheur tire une balle de fusil (Tornade) dans la direction donnée. */
  const shoot = (a: { y: number; p: number }) => {
    const slot = seeker();
    const cmd = (k: number) => (slot === 0 ? [{ k, w: 1, ...a }, null] : [null, { k, w: 1, ...a }]) as [Partial<InputCmd> | null, Partial<InputCmd> | null];
    for (let i = 0; i < 40; i++) tick(cmd(0)); // changement d'arme
    tick(cmd(KEY.fire));
    tick(cmd(0));
  };
  const press = (slot: number, k: number) => {
    tick(slot === 0 ? [{ k }, null] : [null, { k }]);
    tick(slot === 0 ? [{ k: 0 }, null] : [null, { k: 0 }]);
  };
  return { room, arena, states, snaps, hints, flashes, tick, until, hs, seeker, hider, toSeek, faceOff, disguisePoint, anglesTo, shoot, press, get now() { return now; } };
}

describe('déguisements', () => {
  it('chaque arène a son propre catalogue, tiré de ses décors, identique à chaque appel', () => {
    for (const map of MAP_LIST) {
      const list = disguisesFor(map);
      expect(list.length, map.id).toBeGreaterThanOrEqual(4);
      expect(disguisesFor(map)).toBe(list);
      expect(new Set(list.map((d) => d.id)).size).toBe(list.length);
      for (const d of list) {
        // Le déguisement reprend un vrai objet de l'arène.
        if (d.prop) expect(map.props.some((p) => p.type === d.prop!.type), d.id).toBe(true);
        if (d.box) expect(map.boxes.some((b) => b.kind === d.box!.kind), d.id).toBe(true);
        // Encombrement borné (2 m × 4,6 m à l'échelle 1), agrandi comme l'arène.
        const k = map.scale ?? 1;
        expect(d.height).toBeLessThanOrEqual(4.7 * k);
        for (const part of d.parts) {
          expect(Math.max(Math.abs(part.c[0]) * 2 + part.s[0], Math.abs(part.c[2]) * 2 + part.s[2])).toBeLessThanOrEqual(2.31 * k);
          expect(part.c[1] - part.s[1] / 2).toBeGreaterThanOrEqual(-0.01);
        }
      }
    }
    const factory = disguisesFor(getMap('toy-factory')).map((d) => d.id);
    expect(factory).toEqual(expect.arrayContaining(['box:crate', 'prop:teddy', 'prop:duck', 'prop:barrel']));
    expect(disguisesFor(getMap('desert-arena')).map((d) => d.id)).toEqual(expect.arrayContaining(['prop:cactus', 'prop:skull']));
  });

  it('hitbox : le tir touche l’objet dessiné, tourné comme le joueur', () => {
    const bench = disguisesFor(getMap('mini-city')).find((d) => d.id === 'prop:bench')!;
    expect(bench).toBeDefined();
    // Le banc a la taille de ceux de l'arène (agrandie) : k = son échelle.
    const k = bench.prop!.scale!;
    expect(k).toBeCloseTo(getMap('mini-city').scale ?? 1, 2);
    const feet: Vec3 = [0, 0, 0];
    // Banc de 1,9 m de long (à l'échelle 1) : vu de face (lacet 0 → banc orienté selon X).
    const at = (x: number, yaw: number) => rayDisguise([x, 0.5 * k, 10], [0, 0, -1], 50, feet, yaw, bench);
    expect(at(0.8 * k, 0)).toBeGreaterThan(0);
    expect(at(1.2 * k, 0)).toBe(-1);
    // Tourné d'un quart de tour : il ne fait plus que 0,55 m de large.
    expect(at(0.8 * k, Math.PI / 2)).toBe(-1);
    expect(at(0.1, Math.PI / 2)).toBeGreaterThan(0);
    // Au-dessus du banc : raté.
    expect(rayDisguise([0, 1.3 * k, 10], [0, 0, -1], 50, feet, 0, bench)).toBe(-1);
    // Distance : la face avant du banc (profondeur 0,55 m).
    expect(at(0, 0)).toBeCloseTo(10 - 0.305 * k, 2);
  });

  it('prédiction client : déguisé, on se déplace et on saute, mais sans arme', () => {
    const world = new PhysicsWorld(getMap('toy-factory'));
    const s = createSimState(5, CENTER_TO_FEET + 0.05, 4, 0);
    s.frozen = false;
    s.stance = STANCE.prop;
    let jumped = false;
    for (let i = 0; i < 90; i++) {
      const r = stepPlayer(s, { s: i, k: KEY.forward | KEY.fire | KEY.aim | (i === 30 ? KEY.jump : 0), y: 0, p: 0, w: 1 }, world.mover, SIM_DT);
      expect(r.fired).toBe(false);
      jumped ||= r.jumped;
    }
    expect(jumped).toBe(true);
    expect(s.aiming).toBe(false);
    expect(s.z).toBeLessThan(2);
    world.dispose();
  });
});

describe('mode Cache-cache', () => {
  it('réglages du mode', () => {
    const m = getMode('hideseek');
    expect(m.name).toBe('Cache-cache');
    expect(m.kind).toBe('rounds');
    expect(m.duration).toBe(180);
    expect(m.medkits).toBe(false);
    const t = setup();
    expect(t.states[0]?.mode).toBe('hideseek');
    expect(t.arena().map.id).toBe('toy-factory'); // l'arène normale
  });

  it('cachette : le chercheur a les yeux bandés, le joueur caché se déguise et se cache', () => {
    const t = setup();
    t.until(() => t.room.phase === 'playing');
    const [a, b] = t.arena().players;
    expect(t.hs().step).toBe('hide');
    expect(t.seeker()).toBe(0);
    expect(b.sim.stance).toBe(STANCE.prop);
    expect(a.sim.stance).toBe(STANCE.free);
    expect(a.sim.frozen).toBe(true);
    expect(b.sim.frozen).toBe(false);
    // Pas de lance-roquettes ni de grenade pour le chercheur, pas de trousses.
    expect(a.sim.mag[HIDESEEK.bannedWeapon]).toBe(0);
    expect(a.sim.reserve[HIDESEEK.bannedWeapon]).toBe(0);
    expect(a.grenades).toBe(0);
    expect(t.snaps[0]!.mk).toHaveLength(0);
    const ax = a.sim.x;
    const [bx0, bz0] = [b.sim.x, b.sim.z];
    for (let i = 0; i < 20; i++) t.tick([{ k: KEY.forward }, { k: KEY.forward }]);
    expect(a.sim.x).toBeCloseTo(ax, 3);
    expect(Math.hypot(b.sim.x - bx0, b.sim.z - bz0)).toBeGreaterThan(0.3);
    // Le chercheur ne reçoit ni la position ni le déguisement du joueur caché.
    const seen = t.snaps[0]!.players[1]!;
    expect(seen.f & SNAP_FLAG.hidden).not.toBe(0);
    expect([seen.x, seen.z]).toEqual([0, 0]);
    expect(seen.d).toBeUndefined();
    expect(t.snaps[0]!.hs!.d).toBe(-1);
    // Le joueur caché connaît son déguisement.
    expect(t.snaps[1]!.hs!.d).toBe(t.hs().disguise[t.hider()]);
    expect(t.snaps[1]!.players[1]!.d).toBe(t.hs().disguise[t.hider()]);
  });

  it('le joueur caché ne peut pas tirer', () => {
    const t = setup();
    t.until(() => t.room.phase === 'playing');
    const b = t.arena().players[1];
    const mag = b.sim.mag.slice();
    for (let i = 0; i < 30; i++) t.tick([null, { k: KEY.fire, w: 1 }]);
    expect(b.sim.mag).toEqual(mag);
  });

  it('recherche : 3 minutes, toutes les 20 s une onde donne au chercheur la direction (pas la position) du joueur caché', () => {
    const t = setup();
    expect(t.toSeek(1)).toBe(true);
    const [a, b] = t.arena().players;
    expect(a.sim.frozen).toBe(false);
    expect(t.room.phaseEndsAt - t.now).toBeCloseTo(HIDESEEK.seekTime * 1000 * TIME_SCALE, -2);
    t.tick();
    const seen = t.snaps[0]!.players[1]!;
    expect(seen.f & SNAP_FLAG.hidden).toBe(0);
    expect(seen.d).toBe(t.hs().disguise[t.hider()]);
    expect(t.hints[0]).toHaveLength(0);
    // 20 s (accélérées) plus tard : premier indice chez les deux joueurs.
    expect(t.until(() => t.hints[0]!.length === 1, 3)).toBe(true);
    expect(t.hints[1]).toHaveLength(1);
    const h = t.hints[0]![0]!;
    expect(h.n).toBe(1);
    // Chercheur : seulement le lacet vers le joueur caché, ni position ni distance.
    expect(Object.keys(h).sort()).toEqual(['dirs', 'n']);
    const want = Math.atan2(-(b.sim.x - a.sim.x), -(b.sim.z - a.sim.z));
    expect(h.dirs).toHaveLength(1);
    expect(Math.abs(Math.atan2(Math.sin(h.dirs![0]! - want), Math.cos(h.dirs![0]! - want)))).toBeLessThan(0.01);
    // Le joueur caché sait juste qu'un indice a été donné.
    expect(t.hints[1]![0]).toEqual({ n: 1, dirs: null });
    expect(t.until(() => t.hints[0]!.length === 2, 3)).toBe(true);
    const gap = HIDESEEK.hintEvery * 1000 * TIME_SCALE;
    expect(t.snaps[0]!.hs!.nh - t.now).toBeGreaterThan(gap * 0.8);
    expect(t.snaps[0]!.hs!.nh - t.now).toBeLessThanOrEqual(gap);
  });

  it('bouton de déguisement (E) : objet au hasard, puis recharge de 30 s', () => {
    const t = setup();
    t.until(() => t.room.phase === 'playing');
    const first = t.hs().disguise[t.hider()];
    t.press(1, KEY.ability);
    const second = t.hs().disguise[t.hider()];
    expect(second).not.toBe(first);
    expect(t.snaps[1]!.hs!.cd).toBeGreaterThan(HIDESEEK.disguiseCooldown - 1);
    expect(t.snaps[1]!.hs!.cd).toBeLessThanOrEqual(HIDESEEK.disguiseCooldown);
    expect(t.snaps[0]!.hs!.cd).toBe(0); // rien n'est envoyé au chercheur
    // Pendant la recharge : refusé.
    t.press(1, KEY.ability);
    expect(t.hs().disguise[t.hider()]).toBe(second);
    // Le chercheur n'a pas d'atout : E ne fait rien.
    t.press(0, KEY.ability);
    expect(t.hs().disguise[t.hider()]).toBe(second);
    // Après 30 s (accélérées) : de nouveau disponible.
    t.until(() => t.snaps[1]!.hs!.cd === 0, 5);
    t.press(1, KEY.ability);
    expect(t.hs().disguise[t.hider()]).not.toBe(second);
  });

  it('touché : le tir sur le déguisement blesse ; à mort, le chercheur gagne la manche et les rôles s’échangent', () => {
    const t = setup();
    t.toSeek(1);
    t.faceOff();
    const [, b] = t.arena().players;
    t.shoot(t.anglesTo(0, t.disguisePoint()));
    expect(b.hp).toBeLessThan(100);
    expect(t.arena().players[0].hp).toBe(100); // pas de pénalité pour un tir réussi
    let guard = 0;
    while (b.sim.alive && guard++ < 20) {
      t.faceOff();
      t.shoot(t.anglesTo(0, t.disguisePoint()));
      t.tick();
    }
    expect(t.room.phase).toBe('roundEnd');
    expect(t.room.lastRoundWinner).toBe(0);
    expect(t.room.lastRoundReason).toBe('found');
    expect(t.room.scores?.slice(0, 2)).toEqual([1, 0]);
    // Manche 2 : B cherche, A se cache.
    t.until(() => t.room.round === 2 && t.room.phase === 'playing');
    expect(t.seeker()).toBe(1);
    expect(t.arena().players[0].sim.stance).toBe(STANCE.prop);
    expect(t.arena().players[1].sim.stance).toBe(STANCE.free);
    expect(t.arena().players[1].sim.frozen).toBe(true);
  });

  it('un tir à côté coûte de la vie au chercheur ; à bout de vie, le joueur caché gagne', () => {
    const t = setup();
    t.toSeek(1);
    t.faceOff();
    const a = t.arena().players[0];
    t.shoot({ y: Math.PI / 2, p: 0 }); // vers le mur, loin du déguisement
    expect(a.hp).toBe(100 - HIDESEEK.missPenalty);
    expect(t.arena().players[1].hp).toBe(100);
    a.hp = HIDESEEK.missPenalty;
    t.shoot({ y: Math.PI / 2, p: 0 });
    t.tick();
    expect(t.room.phase).toBe('roundEnd');
    expect(t.room.lastRoundWinner).toBe(1);
    expect(t.room.lastRoundReason).toBe('exhausted');
  });

  it('le joueur caché qui tient 3 minutes gagne la manche', () => {
    const t = setup();
    t.toSeek(1);
    expect(t.until(() => t.room.phase === 'roundEnd', 15)).toBe(true);
    expect(t.room.lastRoundWinner).toBe(1);
    expect(t.room.lastRoundReason).toBe('escaped');
    expect(t.room.scores?.slice(0, 2)).toEqual([0, 1]);
  });

  it('victoire : chacun cherche autant de fois, sauf retard impossible à combler', () => {
    const t = setup();
    // Manche 1 : 3 manches d'avance impossibles, on simule la fin de manches par le temps.
    const finish = () => {
      t.until(() => t.room.phase === 'roundEnd' || t.room.phase === 'matchEnd', 20);
    };
    // Scores forcés avant la fin de la manche 5 (A cherche) : 2-1, le joueur caché (B) tient → 2-2, on continue.
    t.until(() => t.room.round === 1 && t.room.phase === 'playing');
    (t.room as unknown as { round: number }).round = 5;
    t.room.scores = [2, 1];
    finish();
    expect(t.room.scores?.slice(0, 2)).toEqual([2, 2]);
    expect(t.room.phase).toBe('roundEnd');
    // Manche 6 (B cherche) : A tient → 3-2 après une paire complète : A gagne.
    finish();
    t.until(() => t.room.round === 6 && t.room.phase === 'playing');
    finish();
    expect(t.room.phase).toBe('matchEnd');
    expect(t.room.matchWinner).toBe(0);
    expect(t.room.scores?.slice(0, 2)).toEqual([3, 2]);
  });

  it('victoire anticipée et match nul au bout de 10 manches', () => {
    const t = setup();
    t.until(() => t.room.round === 1 && t.room.phase === 'playing');
    // Manche 5 : B (caché) mène 2-1 et tient → 3-1, A ne peut plus égaler en une manche.
    (t.room as unknown as { round: number }).round = 5;
    t.room.scores = [1, 2];
    t.until(() => t.room.phase === 'matchEnd', 20);
    expect(t.room.matchWinner).toBe(1);
    expect(t.room.scores?.slice(0, 2)).toEqual([1, 3]);

    const u = setup();
    u.until(() => u.room.round === 1 && u.room.phase === 'playing');
    (u.room as unknown as { round: number }).round = HIDESEEK.maxRounds;
    u.room.scores = [1, 0]; // B tient → 1-1 à la dernière manche : match nul
    u.until(() => u.room.phase === 'matchEnd', 20);
    expect(u.room.matchWinner).toBe(-1);
    expect(u.room.matchEndReason).toBe('draw');
  });

  it('pause pendant la recherche : les échéances sont décalées', () => {
    const t = setup();
    t.toSeek(1);
    const nh = t.hs().nextHint;
    t.room.onDisconnect(1, t.now);
    for (let i = 0; i < 60; i++) t.tick();
    expect(t.arena().players[0].sim.frozen).toBe(true);
    t.room.onReconnect(1, { id: 'x', emit: (() => true) as MemberSocket['emit'] }, t.now);
    expect(t.hs().nextHint).toBeGreaterThan(nh + 900);
    t.until(() => t.room.frozenUntil === 0, 5);
    t.tick();
    expect(t.arena().players[0].sim.frozen).toBe(false);
    expect(t.arena().players[1].sim.stance).toBe(STANCE.prop);
  });
});

describe('Cache-cache : flashbang', () => {
  /** Le joueur caché lance sa flashbang (touche G) vers le sol, 3 m devant lui, en direction du chercheur. */
  const throwFlash = (t: ReturnType<typeof setup>) => {
    const hd = t.hider();
    const s = t.arena().players[hd].sim;
    const sk = t.arena().players[t.seeker()].sim;
    const yaw = Math.atan2(-(sk.x - s.x), -(sk.z - s.z));
    const a = t.anglesTo(hd, [s.x - Math.sin(yaw) * 3, 0, s.z - Math.cos(yaw) * 3]);
    const c = (k: number) => (hd === 0 ? [{ k, ...a }, null] : [null, { k, ...a }]) as [Partial<InputCmd> | null, Partial<InputCmd> | null];
    t.tick(c(KEY.grenade));
    t.tick(c(0));
  };
  const flashInFlight = (t: ReturnType<typeof setup>) => t.snaps[0]!.pr.filter((p) => p.fl === 1).length;

  it('pas de flashbang pendant la cachette, ni pour le chercheur', () => {
    const t = setup();
    t.until(() => t.room.phase === 'playing');
    expect(t.hs().step).toBe('hide');
    throwFlash(t);
    expect(flashInFlight(t)).toBe(0);
    t.toSeek(1);
    t.press(t.seeker(), KEY.grenade);
    t.tick();
    expect(t.snaps[0]!.pr).toHaveLength(0);
  });

  it('G : la flashbang aveugle 4 s le chercheur qui voit l’éclair ; sa position ne lui est plus envoyée ; recharge de 15 s', () => {
    const t = setup();
    t.toSeek(1);
    t.faceOff();
    const hd = t.arena().players[t.hider()].sim;
    throwFlash(t);
    expect(flashInFlight(t)).toBe(1);
    expect(t.snaps[1]!.hs!.fc).toBeCloseTo(HIDESEEK.flashCooldown, 0);
    expect(t.snaps[0]!.hs!.fc).toBe(0); // la recharge n'est envoyée qu'au joueur caché
    // Une deuxième pression pendant la recharge : rien.
    throwFlash(t);
    expect(flashInFlight(t)).toBe(1);
    expect(t.until(() => t.flashes[0]!.length > 0, 3)).toBe(true);
    const ev = t.flashes[0]![0]!;
    expect(t.flashes[1]).toHaveLength(1);
    expect(ev.blinded).toBe(true);
    expect(ev.dur).toBeCloseTo((HIDESEEK.flashBlind * TIME_SCALE), 3);
    expect(t.arena().seekerBlind()).toBe(true);
    expect(t.arena().players[t.hider()].sim.alive).toBe(true); // aucun dégât
    expect(t.arena().players[t.seeker()].hp).toBe(100);
    // Le joueur caché se déplace : le chercheur garde la dernière image (ni position, ni objet).
    const seen = { x: hd.x, z: hd.z };
    Object.assign(hd, { x: hd.x + 3, z: hd.z - 2 });
    t.tick();
    const other = t.snaps[0]!.players[t.hider()]!;
    expect(other.f & SNAP_FLAG.hidden).not.toBe(0);
    expect(other.d).toBeUndefined();
    expect(other.x).toBeCloseTo(seen.x, 3);
    expect(other.z).toBeCloseTo(seen.z, 3);
    expect(t.snaps[0]!.hs!.bl).toBeGreaterThan(0);
    expect(t.snaps[0]!.hs!.bd).toBeCloseTo(HIDESEEK.flashBlind * TIME_SCALE, 3);
    // Le joueur caché, lui, voit tout normalement.
    expect(t.snaps[1]!.players[t.hider()]!.x).toBeCloseTo(hd.x, 3);
    // Fin de l'aveuglement (le fondu final rend la vue) : la vraie position revient.
    expect(t.until(() => !t.arena().seekerBlind(), 1)).toBe(true);
    t.tick();
    const back = t.snaps[0]!.players[t.hider()]!;
    expect(back.f & SNAP_FLAG.hidden).toBe(0);
    expect(back.x).toBeCloseTo(hd.x, 3);
    expect(back.d).toBe(t.hs().disguise[t.hider()]);
    // Recharge terminée : une nouvelle flashbang part.
    expect(t.until(() => t.snaps[1]!.hs!.fc === 0, 2)).toBe(true);
    throwFlash(t);
    expect(flashInFlight(t)).toBe(1);
  });

  it('pas d’aveuglement si un mur cache l’éclair ou s’il est trop loin', () => {
    const t = setup();
    t.toSeek(1);
    t.faceOff();
    const a = t.arena();
    const eye = eyePosition(a.players[t.seeker()].sim);
    // Un point proche que le chercheur ne voit pas (derrière un décor).
    let hidden: Vec3 | null = null;
    for (let r = 2; r <= 12 && !hidden; r += 0.5) {
      for (let k = 0; k < 32 && !hidden; k++) {
        const c: Vec3 = [eye[0] + Math.cos((k / 32) * 2 * Math.PI) * r, 0.4, eye[2] + Math.sin((k / 32) * 2 * Math.PI) * r];
        if (!a.physics.lineOfSight(c, eye)) hidden = c;
      }
    }
    expect(hidden).not.toBeNull();
    (a as unknown as { flashBang(c: Vec3): void }).flashBang(hidden!);
    expect(t.flashes[0]!.at(-1)!.blinded).toBe(false);
    expect(a.seekerBlind()).toBe(false);
    // Trop loin (en vue, mais au-delà de la portée).
    let far: Vec3 | null = null;
    for (let k = 0; k < 64 && !far; k++) {
      const c: Vec3 = [eye[0] + Math.cos((k / 64) * 2 * Math.PI) * (HIDESEEK.flashRange + 1), eye[1], eye[2] + Math.sin((k / 64) * 2 * Math.PI) * (HIDESEEK.flashRange + 1)];
      if (a.physics.lineOfSight(c, eye)) far = c;
    }
    expect(far).not.toBeNull();
    (a as unknown as { flashBang(c: Vec3): void }).flashBang(far!);
    expect(t.flashes[0]!.at(-1)!.blinded).toBe(false);
    // À portée et en vue : aveuglé.
    (a as unknown as { flashBang(c: Vec3): void }).flashBang([eye[0], eye[1] + 3, eye[2]]);
    expect(t.flashes[0]!.at(-1)!.blinded).toBe(true);
    expect(a.seekerBlind()).toBe(true);
  });
});
