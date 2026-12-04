/**
 * Parties à plusieurs (3 à 5 joueurs) : salon, chacun pour soi, tir qui
 * s'arrête sur la première cible, zone contestée, cache-cache à un chercheur
 * contre tous, départs en cours de match, pauses et limite du mode Chasse.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { CENTER_TO_FEET, MAX_PLAYERS, SIM_DT } from '@shared/constants/game';
import { HIDESEEK } from '@shared/constants/hideseek';
import { DEFAULT_MODE, getMode, type ModeId } from '@shared/constants/modes';
import { disguiseToWorld } from '@shared/sim/disguise';
import type { Vec3 } from '@shared/sim/hitbox';
import { initPhysics } from '@shared/sim/physicsWorld';
import { KEY, type HintEvent, type InputCmd, type PlayerSlot, type RoomStateDTO, type Snapshot } from '@shared/types/protocol';
import { eyePosition } from '../server/src/game/Combat';
import { Room, type MemberSocket } from '../server/src/rooms/Room';

beforeAll(async () => {
  await initPhysics();
});

const STEP_MS = 1000 / 60;
const TIME_SCALE = 0.05;
const NAMES = ['Alice', 'Bob', 'Chloé', 'David', 'Emma'];

interface Inbox {
  state: RoomStateDTO | null;
  snap: Snapshot | null;
  hints: HintEvent[];
  notices: string[];
}

function socketFor(slot: number, box: Inbox): MemberSocket {
  return {
    id: `s${slot}-${Math.random()}`,
    emit: ((ev: string, payload: unknown) => {
      if (ev === 'room:state') box.state = payload as RoomStateDTO;
      if (ev === 'snap') box.snap = payload as Snapshot;
      if (ev === 'hint') box.hints.push(payload as HintEvent);
      if (ev === 'notice') box.notices.push((payload as { message: string }).message);
      return true;
    }) as MemberSocket['emit'],
  };
}

/** Salle de `n` joueurs connectés ; `start` : mode choisi et tout le monde prêt. */
function setup(n: number, mode: ModeId = 'classic', start = true) {
  let now = 100_000;
  const room = new Room('MULTI1', 'toy-factory', now, TIME_SCALE);
  room.zoneRandom = () => 0;
  room.seekRandom = () => 0; // le joueur 0 cherche en premier
  const inbox: Inbox[] = [];
  for (let i = 0; i < n; i++) {
    const box: Inbox = { state: null, snap: null, hints: [], notices: [] };
    inbox.push(box);
    const slot = room.addMember(`jeton-${i}`, NAMES[i]!, socketFor(i, box), now);
    expect(slot).toBe(i);
  }
  const arena = () => room.debugArena;
  arena().setRandom(() => 0);
  arena().setMedkitRandom(() => 0);
  let dr = 0;
  arena().disguiseRandom = () => (dr = (dr + 0.37) % 1);
  if (start) {
    expect(room.setMode(0, mode, now) || room.mode === mode).toBe(true);
    for (let i = 0; i < n; i++) room.setReady(i as PlayerSlot, true, now);
  }
  const seq = Array.from({ length: MAX_PLAYERS }, () => 0);
  const tick = (cmds: Partial<Record<number, Partial<InputCmd>>> = {}) => {
    for (const [k, c] of Object.entries(cmds)) {
      const slot = Number(k) as PlayerSlot;
      const s = arena().players[slot]!.sim;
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
  const place = (slot: number, x: number, z: number, yaw = 0) => {
    Object.assign(arena().players[slot]!.sim, { x, y: CENTER_TO_FEET, z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, grounded: true });
  };
  /** `shooter` tire au fusil (Tornade) dans la direction donnée, une fois l'arme prête. */
  const shoot = (shooter: number, yaw: number, pitch = 0) => {
    const p = arena().players[shooter]!.sim;
    for (let i = 0; i < 120 && (p.weapon !== 1 || p.switchT > 0 || p.cooldown > 0 || p.reload > 0); i++) tick({ [shooter]: { w: 1, y: yaw, p: pitch } });
    tick({ [shooter]: { k: KEY.fire, w: 1, y: yaw, p: pitch } });
    tick({ [shooter]: { k: 0, w: 1, y: yaw, p: pitch } });
  };
  return { room, arena, inbox, tick, run, until, place, shoot, get now() { return now; }, advance(ms: number) { now += ms; } };
}

describe('salon à plusieurs', () => {
  it('jusqu’à 5 joueurs ; le match attend que tout le monde soit prêt ; tous y participent', () => {
    const t = setup(4, 'classic', false);
    const st = t.inbox[2]!.state!;
    expect(st.players.filter(Boolean)).toHaveLength(4);
    expect(st.you).toBe(2);
    expect(st.participants).toEqual([]);
    for (let i = 0; i < 3; i++) t.room.setReady(i as PlayerSlot, true, t.now);
    t.run(1);
    expect(t.room.phase).toBe('lobby');
    t.room.setReady(3, true, t.now);
    expect(t.room.phase).toBe('countdown');
    expect(t.inbox[0]!.state!.participants).toEqual([0, 1, 2, 3]);
    expect(t.arena().activeSlots).toEqual([0, 1, 2, 3]);
    // Personne ne rejoint un match en cours.
    expect(t.room.canJoin()).toBe('MATCH_IN_PROGRESS');
    // Les instantanés ne décrivent que les participants, chacun avec son emplacement.
    t.until(() => t.room.phase === 'playing');
    t.tick();
    const snap = t.inbox[0]!.snap!;
    expect(snap.players.map((p) => p.i).sort()).toEqual([0, 1, 2, 3]);
    // Points d'apparition distincts.
    const spots = t.arena().inGame.map((p) => `${Math.round(p.sim.x)},${Math.round(p.sim.z)}`);
    expect(new Set(spots).size).toBe(4);
  });

  it('salle pleine à 5', () => {
    const t = setup(5, 'classic', false);
    expect(t.room.memberCount).toBe(5);
    expect(t.room.canJoin()).toBe('ROOM_FULL');
  });
});

describe('Chasse : deux joueurs seulement', () => {
  it('refusée à 3 ; un 3ᵉ arrivant ramène le salon au mode par défaut', () => {
    const t3 = setup(3, 'classic', false);
    expect(t3.room.setMode(0, 'hunt', t3.now)).toBe(false);
    expect(t3.room.mode).toBe('classic');
    expect(t3.inbox[0]!.notices.some((m) => m.includes('2 joueurs maximum'))).toBe(true);

    const t2 = setup(2, 'classic', false);
    expect(t2.room.setMode(0, 'hunt', t2.now)).toBe(true);
    t2.room.addMember('jeton-x', 'Chloé', socketFor(2, { state: null, snap: null, hints: [], notices: [] }), t2.now);
    expect(t2.room.mode).toBe(DEFAULT_MODE);
    expect(getMode('hunt').maxPlayers).toBe(2);
  });
});

describe('chacun pour soi', () => {
  it('chaque balle s’arrête sur le premier joueur rencontré', () => {
    const t = setup(3);
    t.until(() => t.room.phase === 'playing');
    t.place(0, 5, 4, Math.PI);
    t.place(1, 5, 8);
    t.place(2, 5, 12);
    t.arena().players[1]!.hp = 1;
    t.arena().players[2]!.hp = 1;
    t.shoot(0, Math.PI);
    expect(t.arena().players[1]!.sim.alive).toBe(false);
    expect(t.arena().players[2]!.sim.alive).toBe(true);
    // Il reste deux joueurs debout : la manche continue.
    expect(t.room.phase).toBe('playing');
  });

  it('classique à 3 : la manche revient au dernier debout', () => {
    const t = setup(3);
    t.until(() => t.room.phase === 'playing');
    t.place(0, 5, 4, Math.PI);
    t.place(2, -20, -20);
    t.place(1, 5, 9);
    t.arena().players[1]!.hp = 1;
    t.shoot(0, Math.PI);
    expect(t.arena().players[1]!.sim.alive).toBe(false);
    expect(t.room.phase).toBe('playing');
    t.place(2, 5, 9);
    t.arena().players[2]!.hp = 1;
    t.shoot(0, Math.PI);
    expect(t.arena().players[2]!.sim.alive).toBe(false);
    expect(t.room.phase).toBe('roundEnd');
    expect(t.room.lastRoundWinner).toBe(0);
    expect(t.room.scores.slice(0, 3)).toEqual([1, 0, 0]);
  });

  it('match à mort à 4 : chaque élimination compte pour son auteur', () => {
    const t = setup(4, 'deathmatch');
    t.until(() => t.room.phase === 'playing');
    t.place(3, -20, -20);
    t.place(0, -20, 20);
    t.place(2, 5, 4, Math.PI);
    t.place(1, 5, 9);
    t.arena().players[1]!.hp = 1;
    t.shoot(2, Math.PI);
    expect(t.room.scores.slice(0, 4)).toEqual([0, 0, 1, 0]);
    expect(t.inbox[3]!.state!.scores[2]).toBe(1);
    // L'éliminé réapparaît, les autres continuent.
    t.until(() => t.arena().players[1]!.sim.alive, 10);
    expect(t.arena().players[1]!.sim.alive).toBe(true);
  });

  it('roi de la colline à 3 : zone contestée dès que deux joueurs s’y trouvent', () => {
    const t = setup(3, 'koth');
    t.until(() => t.room.phase === 'playing');
    expect(t.until(() => t.arena().zone !== null, 5)).toBe(true);
    const [zx, , zz] = t.arena().zone!.pos;
    t.place(0, -30, -30);
    t.place(1, zx, zz);
    t.place(2, zx + 0.5, zz + 0.5);
    t.tick();
    expect(t.arena().zoneHolder()).toBe(-2);
    t.place(1, -30, 30);
    t.tick();
    expect(t.arena().zoneHolder()).toBe(2);
  });
});

describe('départs et déconnexions', () => {
  it('un joueur quitte : le match continue sans lui ; le dernier restant gagne par abandon', () => {
    const t = setup(3);
    t.until(() => t.room.phase === 'playing');
    t.room.removeMember(2, t.now, 'leave');
    expect(t.room.phase).toBe('playing');
    expect(t.inbox[0]!.state!.participants).toEqual([0, 1]);
    expect(t.arena().activeSlots).toEqual([0, 1]);
    t.tick();
    expect(t.inbox[0]!.snap!.players.map((p) => p.i).sort()).toEqual([0, 1]);
    t.room.removeMember(1, t.now, 'leave');
    expect(t.room.phase).toBe('matchEnd');
    expect(t.room.matchWinner).toBe(0);
    expect(t.room.matchEndReason).toBe('forfeit');
  });

  it('une déconnexion met tout le monde en pause ; reprise quand tous sont revenus', () => {
    const t = setup(3);
    t.until(() => t.room.phase === 'playing');
    t.room.onDisconnect(1, t.now);
    t.room.onDisconnect(2, t.now);
    expect(t.room.pausedUntil).toBeGreaterThan(0);
    t.room.onReconnect(1, socketFor(1, t.inbox[1]!), t.now);
    expect(t.room.pausedUntil).toBeGreaterThan(0);
    t.room.onReconnect(2, socketFor(2, t.inbox[2]!), t.now);
    expect(t.room.pausedUntil).toBe(0);
    expect(t.room.frozenUntil).toBeGreaterThan(t.now);
  });
});

describe('cache-cache : un chercheur contre tous', () => {
  const setupHs = (n: number) => {
    const t = setup(n, 'hideseek');
    const hs = () => t.arena().hideSeek!;
    const toSeek = (round: number) => t.until(() => t.room.phase === 'playing' && t.room.round === round && hs().step === 'seek', 60);
    /** Le chercheur (en z = 7) vise le déguisement du joueur caché `slot`, placé en (x, 1). */
    const findHider = (slot: number, x: number) => {
      const sk = hs().seeker;
      t.place(sk, 5, 7);
      t.place(slot, x, 1, 0.6);
      t.arena().players[slot]!.hp = 1;
      t.tick();
      const h = t.arena().players[slot]!.sim;
      const def = t.arena().disguises[hs().disguise[slot]!]!;
      const tgt: Vec3 = disguiseToWorld([h.x, h.y - CENTER_TO_FEET, h.z], h.yaw, def.parts[0]!.c);
      const eye = eyePosition(t.arena().players[sk]!.sim);
      const d = [tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]] as const;
      t.shoot(sk, Math.atan2(-d[0], -d[2]), Math.atan2(d[1], Math.hypot(d[0], d[2])));
    };
    return { ...t, hs, toSeek, findHider };
  };

  it('chaque joueur caché a son déguisement ; l’onde donne au chercheur une direction par joueur caché', () => {
    const t = setupHs(3);
    expect(t.toSeek(1)).toBe(true);
    expect(t.hs().seeker).toBe(0);
    expect(t.hs().disguise[0]).toBe(-1);
    expect(t.hs().disguise[1]).toBeGreaterThanOrEqual(0);
    expect(t.hs().disguise[2]).toBeGreaterThanOrEqual(0);
    expect(t.arena().hidersLeft.map((p) => p.slot)).toEqual([1, 2]);
    t.until(() => t.inbox[0]!.hints.length > 0, 60);
    const h0 = t.inbox[0]!.hints.at(-1)!;
    expect(h0.dirs).toHaveLength(2);
    for (const d of h0.dirs!) expect(Number.isFinite(d)).toBe(true);
    // Les joueurs cachés savent seulement qu'une onde est partie.
    expect(t.inbox[1]!.hints.at(-1)!.dirs).toBeNull();
    expect(t.inbox[2]!.hints.at(-1)!.dirs).toBeNull();
    // Le chercheur ne reçoit que des objets (aucune position de personnage déguisé en clair).
    t.tick();
    expect(t.inbox[0]!.snap!.hs!.hl).toBe(2);
  });

  it('trouver un joueur rapporte 1 point au chercheur ; la manche continue tant qu’il en reste ; le survivant marque 1 point', () => {
    const t = setupHs(3);
    expect(t.toSeek(1)).toBe(true);
    t.place(2, -25, -25);
    t.findHider(1, 5);
    expect(t.arena().players[1]!.sim.alive).toBe(false);
    expect(t.room.scores.slice(0, 3)).toEqual([1, 0, 0]);
    expect(t.room.phase).toBe('playing');
    t.tick();
    expect(t.inbox[0]!.snap!.hs!.hl).toBe(1);
    // Fin du temps : le joueur encore caché marque 1 point.
    t.until(() => t.room.phase === 'roundEnd', HIDESEEK.seekTime * TIME_SCALE + 5);
    expect(t.room.phase).toBe('roundEnd');
    expect(t.room.lastRoundReason).toBe('escaped');
    expect(t.room.scores.slice(0, 3)).toEqual([1, 0, 1]);
    expect(t.inbox[2]!.state!.roundPoints.slice(0, 3)).toEqual([1, 0, 1]);
  });

  it('tous trouvés : fin de manche ; le rôle de chercheur tourne dans l’ordre', () => {
    const t = setupHs(3);
    expect(t.toSeek(1)).toBe(true);
    t.place(2, -25, -25);
    t.findHider(1, 5);
    t.findHider(2, 5);
    expect(t.room.phase).toBe('roundEnd');
    expect(t.room.lastRoundReason).toBe('found');
    expect(t.room.lastRoundWinner).toBe(0);
    expect(t.room.scores.slice(0, 3)).toEqual([2, 0, 0]);
    expect(t.toSeek(2)).toBe(true);
    expect(t.hs().seeker).toBe(1);
    expect(t.hs().disguise[0]).toBeGreaterThanOrEqual(0);
    expect(t.toSeek(3)).toBe(true);
    expect(t.hs().seeker).toBe(2);
  });

  it('victoire seulement quand plus personne ne peut rattraper le meneur dans le tour', () => {
    const t = setupHs(3);
    const over = (round: number, scores: number[]) => {
      t.room.round = round;
      t.room.scores = [...scores, 0, 0].slice(0, MAX_PLAYERS);
      t.room.participants = [0, 1, 2];
      return (t.room as unknown as { hideSeekMatchOver(now: number): boolean }).hideSeekMatchOver(t.now);
    };
    // Manche 1 sur 3 : chacun peut encore gagner 2 (recherche) + 1 (caché) = 3 points.
    expect(over(1, [3, 0, 0])).toBe(false);
    expect(over(1, [4, 0, 0])).toBe(true);
    expect(t.room.matchWinner).toBe(0);
    // Fin du tour (3 manches) : le meneur à 3 l'emporte.
    t.room.phase = 'playing';
    t.room.matchWinner = null;
    expect(over(3, [1, 3, 2])).toBe(true);
    expect(t.room.matchWinner).toBe(1);
  });
});
