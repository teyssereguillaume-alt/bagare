/**
 * Modes de jeu : règles appliquées par la salle (Room) et l'arène, avec une
 * horloge contrôlée et des durées accélérées (timeScale).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { CENTER_TO_FEET, MAX_HEALTH, SIM_DT } from '@shared/constants/game';
import { MODES, ZONE, getMode, type ModeId } from '@shared/constants/modes';
import { WEAPONS } from '@shared/constants/weapons';
import { MAPS } from '@shared/maps';
import { initPhysics, PhysicsWorld } from '@shared/sim/physicsWorld';
import { createSimState } from '@shared/sim/state';
import { stepPlayer } from '@shared/sim/step';
import { KEY, type InputCmd, type PlayerSlot, type RoomStateDTO, type Snapshot } from '@shared/types/protocol';
import { Room, type MemberSocket } from '../server/src/rooms/Room';

beforeAll(async () => {
  await initPhysics();
});

const STEP_MS = 1000 / 60;
const TIME_SCALE = 0.05;

/** Salle de test : deux joueurs connectés (sockets factices), mode choisi, match lancé. */
function setup(mode: ModeId, mapId = 'toy-factory') {
  let now = 100_000;
  const room = new Room('MODES1', mapId, now, TIME_SCALE);
  room.zoneRandom = () => 0;
  const states: (RoomStateDTO | null)[] = [null, null];
  const snaps: (Snapshot | null)[] = [null, null];
  const notices: string[][] = [[], []];
  for (const slot of [0, 1] as const) {
    room.addMember(`jeton-${slot}`, slot === 0 ? 'Alice' : 'Bob', {
      id: `s${slot}`,
      emit: ((ev: string, payload: unknown) => {
        if (ev === 'room:state') states[slot] = payload as RoomStateDTO;
        if (ev === 'snap') snaps[slot] = payload as Snapshot;
        if (ev === 'notice') notices[slot]!.push((payload as { message: string }).message);
        return true;
      }) as MemberSocket['emit'],
    }, now);
  }
  const arena = () => room.debugArena;
  arena().setRandom(() => 0);
  arena().setMedkitRandom(() => 0);
  room.setMode(0, mode, now);
  room.setReady(0, true, now);
  room.setReady(1, true, now);
  const seq = [0, 0];
  const tick = (cmds: [Partial<InputCmd> | null, Partial<InputCmd> | null] = [null, null]) => {
    for (const slot of [0, 1] as const) {
      const c = cmds[slot];
      if (!c) continue;
      const s = arena().players[slot].sim;
      room.queueInputs(slot, [{ s: seq[slot]!++, k: 0, y: s.yaw, p: 0, w: s.weapon, ...c }], now);
    }
    now += STEP_MS;
    room.tick(now, true);
  };
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds / SIM_DT); i++) tick();
  };
  /** Avance jusqu'à ce que la condition soit vraie (temps maximal en secondes simulées). */
  const until = (pred: () => boolean, maxSeconds = 30) => {
    for (let i = 0; i < maxSeconds * 60 && !pred(); i++) tick();
    return pred();
  };
  /** A (5, 4) face à B (5, 10), à 6 m dans une zone dégagée de l'usine. */
  const face = () => {
    const [a, b] = arena().players;
    Object.assign(a.sim, { x: 5, y: CENTER_TO_FEET, z: 4, vx: 0, vy: 0, vz: 0, yaw: Math.PI, pitch: 0, grounded: true });
    Object.assign(b.sim, { x: 5, y: CENTER_TO_FEET, z: 10, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true });
  };
  /** A élimine B (B affaibli puis touché par un tir réel validé par le serveur). */
  const kill = (killer: PlayerSlot = 0) => {
    face();
    const victim = arena().players[killer === 0 ? 1 : 0];
    victim.hp = 1;
    const shooter = arena().players[killer];
    const yaw = killer === 0 ? Math.PI : 0;
    // Attendre que l'arme soit prête (changement d'arme, cadence).
    for (let i = 0; i < 120 && (shooter.sim.switchT > 0 || shooter.sim.cooldown > 0 || shooter.sim.reload > 0); i++) {
      tick(killer === 0 ? [{ y: yaw }, null] : [null, { y: yaw }]);
    }
    for (let i = 0; i < 6 && victim.sim.alive; i++) {
      const fire = { k: KEY.fire, y: yaw };
      const rel = { k: 0, y: yaw };
      tick(killer === 0 ? [fire, null] : [null, fire]);
      tick(killer === 0 ? [rel, null] : [null, rel]);
    }
    return !victim.sim.alive;
  };
  return { room, arena, states, snaps, notices, tick, run, until, face, kill, get now() { return now; } };
}

describe('choix du mode', () => {
  it('dix modes définis, cohérents', () => {
    expect(MODES.map((m) => m.id)).toEqual(['classic', 'deathmatch', 'koth', 'gungame', 'snipers', 'hunt', 'hideseek', 'explosive', 'knife', 'bedwars']);
    for (const m of MODES) {
      // Bedwars : pas de score à atteindre (le dernier en jeu gagne).
      if (!m.bedwars) expect(m.target).toBeGreaterThan(0);
      expect(m.duration).toBeGreaterThan(0);
      if (m.weaponOrder.length) expect(m.target).toBe(m.weaponOrder.length * m.killsPerWeapon);
    }
  });

  it('dans le salon uniquement ; valeur inconnue ignorée ; « prêt » annulé', () => {
    let now = 1000;
    const room = new Room('MODES2', 'toy-factory', now, TIME_SCALE);
    const states: (RoomStateDTO | null)[] = [null, null];
    for (const slot of [0, 1] as const) {
      room.addMember(`j${slot}`, `P${slot}`, { id: `x${slot}`, emit: ((ev: string, p: unknown) => (ev === 'room:state' ? (states[slot] = p as RoomStateDTO) : null)) as MemberSocket['emit'] }, now);
    }
    room.setReady(1, true, now);
    expect(room.setMode(0, 'pirate', now)).toBe(false);
    expect(room.setMode(0, 'koth', now)).toBe(true);
    expect(states[1]?.mode).toBe('koth');
    expect(states[1]?.target).toBe(getMode('koth').target);
    expect(states[1]?.players[1]?.ready).toBe(false);
    room.setReady(0, true, now);
    room.setReady(1, true, now);
    expect(room.phase).toBe('countdown');
    expect(room.setMode(1, 'classic', ++now)).toBe(false);
    expect(room.mode).toBe('koth');
  });
});

describe('match à mort', () => {
  it('réapparition loin de l’adversaire, point au tueur, victoire à 10', () => {
    const t = setup('deathmatch');
    expect(t.until(() => t.room.phase === 'playing')).toBe(true);
    expect(t.kill(0)).toBe(true);
    expect(t.room.scores?.slice(0, 2)).toEqual([1, 0]);
    expect(t.room.phase).toBe('playing');
    expect(t.room.respawnAt[1]).toBeGreaterThan(t.now);
    t.tick();
    expect(t.snaps[1]?.ra).toBeGreaterThan(0);
    // Réapparition après le délai, pleine vie, loin de A.
    const [a, b] = t.arena().players;
    expect(t.until(() => b.sim.alive, 1)).toBe(true);
    expect(b.hp).toBe(MAX_HEALTH);
    expect(Math.hypot(b.sim.x - a.sim.x, b.sim.z - a.sim.z)).toBeGreaterThan(15);
    expect(t.snaps[1]?.ra).toBe(0);
    for (let k = 2; k <= 10; k++) {
      t.until(() => b.sim.alive, 1);
      expect(t.kill(0)).toBe(true);
    }
    expect(t.room.phase).toBe('matchEnd');
    expect(t.room.matchWinner).toBe(0);
    expect(t.room.matchEndReason).toBe('score');
    expect(t.states[1]?.scores?.slice(0, 2)).toEqual([10, 0]);
  });

  it('égalité à la fin du temps : prolongation, la prochaine élimination gagne', () => {
    const t = setup('deathmatch');
    t.until(() => t.room.phase === 'playing');
    expect(t.until(() => t.room.phase === 'sudden', getMode('deathmatch').duration * TIME_SCALE + 1)).toBe(true);
    expect(t.kill(1)).toBe(true);
    expect(t.room.phase).toBe('matchEnd');
    expect(t.room.matchWinner).toBe(1);
  });

  it('égalité parfaite après la prolongation : départage aux dégâts, sinon match nul', () => {
    const t = setup('deathmatch');
    t.until(() => t.room.phase === 'playing');
    t.room.damageDealt = [0, 0];
    expect(t.until(() => t.room.phase === 'matchEnd', (getMode('deathmatch').duration + getMode('deathmatch').overtime) * TIME_SCALE + 2)).toBe(true);
    expect(t.room.matchWinner).toBe(-1);
    expect(t.room.matchEndReason).toBe('draw');

    const u = setup('deathmatch');
    u.until(() => u.room.phase === 'sudden', 20);
    u.room.damageDealt = [12, 40];
    u.until(() => u.room.phase === 'matchEnd', 10);
    expect(u.room.matchWinner).toBe(1);
    expect(u.room.matchEndReason).toBe('damage');
  });

  it('les trousses de soin réapparaissent après leur ramassage', () => {
    const t = setup('deathmatch');
    t.until(() => t.room.phase === 'playing');
    const before = t.arena().medkitPositions;
    expect(before).toHaveLength(4);
    const a = t.arena().players[0];
    const kit = before[0]!;
    a.hp = 40;
    Object.assign(a.sim, { x: kit[0], y: kit[1] + CENTER_TO_FEET, z: kit[2] });
    t.tick();
    expect(a.hp).toBe(90);
    expect(t.arena().medkitPositions).toHaveLength(3);
    expect(t.snaps[0]?.mk).toHaveLength(3);
    Object.assign(a.sim, { x: 5, z: 4 });
    t.run(getMode('deathmatch').medkitRespawn * TIME_SCALE + 0.1);
    expect(t.arena().medkitPositions).toHaveLength(4);
  });
});

describe('course aux armes', () => {
  it('arme imposée qui change toutes les 2 éliminations ; victoire à 10', () => {
    const mode = getMode('gungame');
    const t = setup('gungame');
    t.until(() => t.room.phase === 'playing');
    const [a, b] = t.arena().players;
    expect(a.sim.lockedWeapon).toBe(mode.weaponOrder[0]);
    expect(b.sim.weapon).toBe(mode.weaponOrder[0]);
    // Le choix d'arme du joueur est ignoré.
    t.tick([{ w: 0 }, { w: 4 }]);
    t.run(0.3);
    expect(a.sim.weapon).toBe(mode.weaponOrder[0]);
    expect(b.sim.weapon).toBe(mode.weaponOrder[0]);
    for (let k = 1; k <= mode.target; k++) {
      t.until(() => b.sim.alive, 1);
      expect(t.kill(0)).toBe(true);
      if (k < mode.target) {
        const expected = mode.weaponOrder[Math.floor(k / mode.killsPerWeapon)]!;
        expect(a.sim.lockedWeapon).toBe(expected);
        expect(a.sim.weapon).toBe(expected);
        // Nouvelle arme : chargeur plein.
        if (k % mode.killsPerWeapon === 0) expect(a.sim.mag[expected]).toBe(WEAPONS[expected]!.magSize);
      }
    }
    // B n'a pas progressé ; A a gagné avec la dernière arme.
    expect(b.sim.lockedWeapon).toBe(mode.weaponOrder[0]);
    expect(t.room.phase).toBe('matchEnd');
    expect(t.room.matchWinner).toBe(0);
  });

  it('la prédiction client ignore aussi le choix d’arme quand l’arme est imposée', () => {
    const physics = new PhysicsWorld(MAPS['toy-factory']!);
    const s = createSimState(5, CENTER_TO_FEET, 4, 0);
    s.frozen = false;
    s.lockedWeapon = 3;
    s.weapon = 3;
    stepPlayer(s, { s: 0, k: 0, y: 0, p: 0, w: 0 }, physics.mover, SIM_DT);
    expect(s.weapon).toBe(3);
    s.lockedWeapon = -1;
    stepPlayer(s, { s: 1, k: 0, y: 0, p: 0, w: 0 }, physics.mover, SIM_DT);
    expect(s.weapon).toBe(0);
    physics.dispose();
  });
});

describe('roi de la colline', () => {
  it('1 point par seconde seul dans la zone, rien si elle est contestée, victoire à 60', () => {
    const t = setup('koth');
    t.until(() => t.room.phase === 'playing');
    t.tick();
    const zone = t.snaps[0]?.zone;
    expect(zone).toBeTruthy();
    expect(zone!.r).toBe(ZONE.radius);
    const [a, b] = t.arena().players;
    // A seul dans la zone pendant 2 s (accélérées).
    Object.assign(a.sim, { x: zone!.x, y: zone!.y + CENTER_TO_FEET, z: zone!.z });
    t.run(2 * TIME_SCALE + SIM_DT);
    expect(t.room.scores[0]).toBe(2);
    t.tick();
    expect(t.snaps[1]?.zone?.s).toBe(0);
    // Zone contestée : aucun point.
    Object.assign(b.sim, { x: zone!.x + 1, y: zone!.y + CENTER_TO_FEET, z: zone!.z });
    t.run(2 * TIME_SCALE);
    expect(t.room.scores?.slice(0, 2)).toEqual([2, 0]);
    t.tick();
    expect(t.snaps[0]?.zone?.s).toBe(-2);
    // Une élimination ne rapporte pas de point.
    expect(t.kill(0)).toBe(true);
    expect(t.room.scores?.slice(0, 2)).toEqual([2, 0]);
  });

  it('la zone se déplace et alterne avec son symétrique', () => {
    const t = setup('koth');
    t.until(() => t.room.phase === 'playing');
    t.tick();
    const z1 = t.snaps[0]!.zone!;
    expect(t.until(() => t.snaps[0]!.zone!.x !== z1.x || t.snaps[0]!.zone!.z !== z1.z, ZONE.moveEvery * TIME_SCALE + 1)).toBe(true);
    const z2 = t.snaps[0]!.zone!;
    expect(z2.x).toBeCloseTo(-z1.x);
    expect(z2.z).toBeCloseTo(-z1.z);
  });

  it('victoire au score : le premier à 60 points', () => {
    const t = setup('koth');
    t.until(() => t.room.phase === 'playing');
    const a = t.arena().players[0];
    const hold = () => {
      if ((t.room.phase as string) === 'matchEnd') return true;
      const z = t.arena().zone!;
      Object.assign(a.sim, { x: z.pos[0], y: z.pos[1] + CENTER_TO_FEET, z: z.pos[2] });
      return t.room.phase === 'matchEnd';
    };
    for (let i = 0; i < 60 * 70 && !hold(); i++) t.tick();
    expect(t.room.phase).toBe('matchEnd');
    expect(t.room.matchWinner).toBe(0);
    expect(t.room.scores[0]).toBe(getMode('koth').target);
  });
});

describe('duel de snipers', () => {
  it('Longue-vue imposée, toute touche est fatale, pas de trousses', () => {
    const t = setup('snipers');
    t.until(() => t.room.phase === 'playing');
    const [a, b] = t.arena().players;
    expect(a.sim.weapon).toBe(3);
    expect(b.sim.lockedWeapon).toBe(3);
    expect(t.arena().medkitPositions).toHaveLength(0);
    expect(t.arena().oneHitKill).toBe(true);
    t.face();
    t.run(0.6);
    // Un tir au corps, pleine vie : élimination.
    expect(b.hp).toBe(MAX_HEALTH);
    t.tick([{ k: KEY.fire, y: Math.PI }, null]);
    t.tick([{ k: 0, y: Math.PI }, null]);
    expect(b.sim.alive).toBe(false);
    expect(t.room.phase).toBe('roundEnd');
    expect(t.room.scores?.slice(0, 2)).toEqual([1, 0]);
    // Manche suivante : toujours la Longue-vue, toujours fatale.
    t.until(() => t.room.phase === 'playing');
    expect(a.sim.weapon).toBe(3);
    expect(t.arena().oneHitKill).toBe(true);
  });
});

describe('duel classique (inchangé)', () => {
  it('manches, pas de réapparition, arme libre', () => {
    const t = setup('classic');
    t.until(() => t.room.phase === 'playing');
    expect(t.arena().players[0].sim.lockedWeapon).toBe(-1);
    expect(t.kill(0)).toBe(true);
    expect(t.room.phase).toBe('roundEnd');
    t.run(0.1);
    expect(t.arena().players[1].sim.alive).toBe(false);
    expect(t.room.respawnAt?.slice(0, 2)).toEqual([0, 0]);
  });
});
