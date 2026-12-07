/**
 * Mode « Corps à corps » : couteau seul, dans le pénitencier. Coup validé par
 * le serveur (portée, cône du regard, mur), trois coups pour éliminer, un seul
 * dans le dos ; pas d'arme à feu, pas de grenade ; arène imposée dans le salon.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { classAllowed, effectiveClass } from '@shared/constants/classes';
import { CENTER_TO_FEET, SIM_DT } from '@shared/constants/game';
import { KNIFE, KNIFE_WEAPON } from '@shared/constants/knife';
import { getMode } from '@shared/constants/modes';
import { MAPS } from '@shared/maps';
import type { Vec3 } from '@shared/sim/hitbox';
import { isBehind, resolveMelee, type MeleeTarget } from '@shared/sim/melee';
import { initPhysics } from '@shared/sim/physicsWorld';
import { createSimState } from '@shared/sim/state';
import { aimDirection, stepPlayer, type Mover } from '@shared/sim/step';
import { KEY, type SlashEvent } from '@shared/types/protocol';
import { Arena } from '../server/src/game/Arena';
import { Room, type MemberSocket } from '../server/src/rooms/Room';

beforeAll(async () => {
  await initPhysics();
});

const STEP_MS = 1000 / 60;
const EYE = 1.58;

/** Joueur à (x, z) regardant selon `yaw` (0 : vers -z). */
const at = (x: number, z: number): Vec3 => [x, CENTER_TO_FEET, z];
const eyeOf = (p: Vec3): Vec3 => [p[0], p[1] - CENTER_TO_FEET + EYE, p[2]];
const open = () => true;

describe('couteau : choix de la cible (shared/sim/melee.ts)', () => {
  const me = at(0, 0);
  const aim = aimDirection(0, 0) as Vec3;
  const target = (x: number, z: number, yaw = Math.PI, slot = 1): MeleeTarget => ({ slot, pos: at(x, z), yaw });

  it('touche une cible en face, à portée de bras (34 dégâts)', () => {
    const hit = resolveMelee(eyeOf(me), aim, me, [target(0, -1.6)], open);
    expect(hit?.slot).toBe(1);
    expect(hit?.backstab).toBe(false);
    expect(hit?.damage).toBe(KNIFE.damage);
    expect(Math.ceil(100 / KNIFE.damage)).toBe(3);
  });

  it('rate une cible hors de portée', () => {
    // Surface du corps à 2,3 m (centre à 2,75 m) : au-delà des 1,8 m.
    expect(resolveMelee(eyeOf(me), aim, me, [target(0, -2.75)], open)).toBeNull();
  });

  it('rate une cible sur le côté ou derrière l’attaquant', () => {
    expect(resolveMelee(eyeOf(me), aim, me, [target(1.6, 0)], open)).toBeNull();
    expect(resolveMelee(eyeOf(me), aim, me, [target(0, 1.4)], open)).toBeNull();
  });

  it('une cible collée compte même hors du cône', () => {
    expect(resolveMelee(eyeOf(me), aim, me, [target(0.7, 0.3)], open)?.slot).toBe(1);
  });

  it('un mur entre les deux arrête le coup', () => {
    expect(resolveMelee(eyeOf(me), aim, me, [target(0, -1.6)], () => false)).toBeNull();
  });

  it('frappe la cible la plus proche', () => {
    const hit = resolveMelee(eyeOf(me), aim, me, [target(0.3, -1.9, Math.PI, 1), target(-0.2, -1.2, Math.PI, 2)], open);
    expect(hit?.slot).toBe(2);
  });

  it('dans le dos : un seul coup (100 dégâts) ; de face ou de côté : non', () => {
    // La cible regarde vers -z (yaw 0), l'attaquant arrive par derrière (+z).
    const back = resolveMelee(eyeOf(me), aim, me, [target(0, -1.5, 0)], open);
    expect(back?.backstab).toBe(true);
    expect(back?.damage).toBe(KNIFE.backstabDamage);
    // Elle se retourne vers l'attaquant : coup normal.
    expect(resolveMelee(eyeOf(me), aim, me, [target(0, -1.5, Math.PI)], open)?.backstab).toBe(false);
    // De profil (regard vers +x) : pas dans le dos.
    expect(isBehind(target(0, -1.5, -Math.PI / 2), me)).toBe(false);
    // Derrière, de biais (55° de l'arrière) : encore dans le dos.
    expect(isBehind({ slot: 1, pos: at(0, 0), yaw: 0 }, at(Math.sin((55 * Math.PI) / 180), Math.cos((55 * Math.PI) / 180)))).toBe(true);
  });
});

describe('couteau : simulation partagée', () => {
  const still: Mover = { move: (from) => ({ ...from, grounded: true }) };
  const knifer = () => {
    const s = createSimState(0, CENTER_TO_FEET, 0, 0);
    s.frozen = false;
    s.grounded = true;
    s.lockedWeapon = KNIFE_WEAPON;
    return s;
  };

  it('le clic donne un coup, au rythme du couteau (0,5 s), sans toucher aux munitions', () => {
    const s = knifer();
    const mag = s.mag.slice();
    let slashes = 0;
    for (let i = 0; i < Math.round(1.6 / SIM_DT); i++) {
      if (stepPlayer(s, { s: i, k: KEY.fire, y: 0, p: 0, w: 1 }, still, SIM_DT).slashed) slashes++;
    }
    expect(slashes).toBe(4); // 0 ; 0,5 ; 1,0 ; 1,5 s
    expect(s.mag).toEqual(mag);
  });

  it('ni visée, ni rechargement, ni changement d’arme ; la course reste permise', () => {
    const s = knifer();
    stepPlayer(s, { s: 0, k: KEY.aim | KEY.reload, y: 0, p: 0, w: 3 }, still, SIM_DT);
    expect(s.aiming).toBe(false);
    expect(s.reload).toBe(0);
    expect(s.weapon).not.toBe(3);
    stepPlayer(s, { s: 1, k: KEY.forward | KEY.sprint, y: 0, p: 0, w: 1 }, still, SIM_DT);
    expect(s.sprinting).toBe(true);
  });
});

const noEvents = {
  shot: () => undefined,
  damage: () => undefined,
  explosion: () => undefined,
  ability: () => undefined,
  ping: () => undefined,
  pickup: () => undefined,
};

/** Pénitencier, mode Corps à corps : A et B face à face dans le hall, combat actif. */
function setup() {
  const slashes: SlashEvent[] = [];
  const kills: number[] = [];
  const shots: number[] = [];
  const arena = new Arena(MAPS['prison']!, {
    ...noEvents,
    shot: (ev) => shots.push(ev.shooter),
    damage: (info, killed) => {
      if (killed) kills.push(info.victim);
    },
    slash: (ev) => slashes.push(ev),
  });
  arena.mode = getMode('knife');
  arena.setActive([0, 1]);
  arena.setRandom(() => 0);
  arena.setMedkitRandom(() => 0);
  arena.resetForMatch();
  arena.resetForRound(0, false);
  arena.setFrozen(false);
  arena.damageEnabled = true;
  const [a, b] = arena.players;
  // Hall ouest, sol dégagé : A regarde vers -z, B à 1,5 m devant lui.
  const place = (p: typeof a, x: number, z: number, yaw: number) =>
    Object.assign(p.sim, { x, y: CENTER_TO_FEET, z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, grounded: true });
  place(a, -24, 10, 0);
  place(b, -24, 8.5, Math.PI);
  let now = 10_000;
  const seq = [0, 0];
  /** Un pas ; `rt` : image vue par A (compensation de latence). */
  const step = (ka = 0, kb = 0, rt?: number) => {
    arena.queueInputs(0, [{ s: seq[0]!++, k: ka, y: a.sim.yaw, p: a.sim.pitch, w: 1, ...(rt !== undefined ? { rt } : {}) }]);
    arena.queueInputs(1, [{ s: seq[1]!++, k: kb, y: b.sim.yaw, p: b.sim.pitch, w: 1 }]);
    now += STEP_MS;
    arena.tick(now, STEP_MS);
  };
  const run = (seconds: number, ka = 0, kb = 0) => {
    const steps = Math.max(1, Math.round(seconds / SIM_DT));
    for (let i = 0; i < steps; i++) {
      arena.queueInputs(0, [{ s: seq[0]!++, k: ka, y: a.sim.yaw, p: a.sim.pitch, w: 1 }]);
      arena.queueInputs(1, [{ s: seq[1]!++, k: kb, y: b.sim.yaw, p: b.sim.pitch, w: 1 }]);
      now += STEP_MS;
      arena.tick(now, STEP_MS);
    }
  };
  const stab = () => {
    run(SIM_DT, KEY.fire);
    run(KNIFE.cooldown);
  };
  return { arena, a, b, run, step, stab, place, slashes, kills, shots, now: () => now };
}

describe('mode Corps à corps : règles', () => {
  it('existe, à manches, dans le pénitencier, sans grenade ; le piégeur n’y est pas permis', () => {
    const mode = getMode('knife');
    expect(mode.knife).toBe(true);
    expect(mode.kind).toBe('rounds');
    expect(mode.map).toBe('prison');
    expect(classAllowed(mode, 'trapper')).toBe(false);
    expect(effectiveClass(mode, 'trapper')).not.toBe('trapper');
    for (const c of ['stealth', 'support', 'action'] as const) expect(classAllowed(mode, c)).toBe(true);
  });

  it('tout le monde a le couteau en main, aucune grenade', () => {
    const { arena } = setup();
    for (const p of arena.inGame) {
      expect(p.sim.lockedWeapon).toBe(KNIFE_WEAPON);
      expect(p.grenades).toBe(0);
    }
    const snap = arena.snapshot(0, 20_000);
    expect(snap.players.every((p) => p.w === KNIFE_WEAPON)).toBe(true);
    expect(snap.gear?.g).toBe(0);
  });

  it('G ne lance rien, le clic ne tire pas de balle', () => {
    const { run, shots, arena } = setup();
    run(SIM_DT, KEY.grenade);
    run(SIM_DT, KEY.fire);
    expect((arena as unknown as { grenades: unknown[] }).grenades.length).toBe(0);
    expect(shots).toEqual([]);
  });
});

describe('mode Corps à corps : combat', () => {
  it('trois coups de face éliminent ; chaque coup est signalé aux autres', () => {
    const { stab, b, slashes, kills } = setup();
    stab();
    expect(b.hp).toBe(100 - KNIFE.damage);
    stab();
    expect(b.hp).toBe(100 - 2 * KNIFE.damage);
    expect(b.sim.alive).toBe(true);
    stab();
    expect(b.hp).toBeLessThanOrEqual(0);
    expect(kills).toEqual([1]);
    expect(slashes).toHaveLength(3);
    expect(slashes.every((e) => e.by === 0 && e.hit && !e.backstab)).toBe(true);
  });

  it('un coup dans le dos élimine d’un coup', () => {
    const { stab, b, place, kills, slashes } = setup();
    place(b, -24, 8.5, 0); // B tourne le dos à A
    stab();
    expect(kills).toEqual([1]);
    expect(slashes[0]?.backstab).toBe(true);
  });

  it('dans le vide : le coup part (son, geste) mais ne blesse personne', () => {
    const { stab, b, place, slashes } = setup();
    place(b, -24, 5, Math.PI); // 5 m : hors de portée
    stab();
    expect(b.hp).toBe(100);
    expect(slashes).toEqual([{ by: 0, hit: false, backstab: false }]);
  });

  it('un mur arrête le couteau ; les barreaux d’une cellule, non', () => {
    const { stab, a, b, place } = setup();
    // Mur du parloir (x = -32,9 ; 1,4 m d'épaisseur) entre A (côté est) et B (côté ouest).
    place(a, -31.3, 0, Math.PI / 2);
    place(b, -34.6, 0, -Math.PI / 2);
    stab();
    expect(b.hp).toBe(100);
    // Barreaux de la première cellule (z = -20,3) : A dans le couloir, B dans la cellule.
    place(a, -40, -19.2, 0);
    place(b, -40, -21, Math.PI);
    expect(a.sim.alive && b.sim.alive).toBe(true);
    stab();
    expect(b.hp).toBe(100 - KNIFE.damage);
  });

  it('compensation de latence : le coup vise la cible là où l’attaquant la voyait', () => {
    const { a, b, run, step, place, now } = setup();
    run(0.2);
    const seen = now(); // image vue par A : B à 1,5 m devant lui
    // B s'éloigne ensuite hors de portée (4 m) avant que le coup n'arrive au serveur.
    place(b, -24, 6, Math.PI);
    run(0.1);
    step(KEY.fire, 0, seen);
    expect(b.hp).toBe(100 - KNIFE.damage);
    // Sans image annoncée (ou trop ancienne) : position actuelle, hors de portée.
    run(KNIFE.cooldown);
    step(KEY.fire, 0, seen - 5_000);
    expect(b.hp).toBe(100 - KNIFE.damage);
    expect(a.sim.alive).toBe(true);
  });

  it('blindage (Action) : le coup dans le dos ne tue pas', () => {
    const { arena, b, stab, place } = setup();
    b.cls = 'action';
    place(b, -24, 8.5, 0);
    (arena as unknown as { tryAbility(p: unknown): void }).tryAbility(b);
    stab();
    expect(b.sim.alive).toBe(true);
    expect(b.hp).toBeGreaterThan(0);
  });
});

describe('mode Corps à corps : salon', () => {
  it('choisir le mode impose le pénitencier ; une autre arène est refusée', () => {
    const now = 100_000;
    const room = new Room('KNIFE1', 'toy-factory', now);
    const notices: string[] = [];
    for (const slot of [0, 1] as const) {
      room.addMember(`jeton-${slot}`, slot === 0 ? 'Alice' : 'Bob', {
        id: `s${slot}`,
        emit: ((ev: string, payload: unknown) => {
          if (ev === 'notice' && slot === 0) notices.push((payload as { message: string }).message);
          return true;
        }) as MemberSocket['emit'],
      }, now);
    }
    expect(room.setMode(0, 'knife', now)).toBe(true);
    expect(room.mapId).toBe('prison');
    expect(room.debugArena.map.id).toBe('prison');
    expect(room.setMap(0, 'mini-city', now)).toBe(false);
    expect(room.mapId).toBe('prison');
    expect(notices.at(-1)).toContain('Pénitencier');
    // Retour à un autre mode : l'arène redevient libre.
    expect(room.setMode(0, 'classic', now)).toBe(true);
    expect(room.setMap(0, 'mini-city', now)).toBe(true);
  });
});
