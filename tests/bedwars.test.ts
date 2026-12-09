/**
 * Mode Bedwars, étape 1 : l'Archipel (îles au-dessus du vide), un lit par
 * joueur, destruction en maintenant F 2 s, réapparition tant que le lit est
 * debout, élimination définitive ensuite, chute dans le vide créditée au
 * dernier attaquant, destruction de tous les lits à la fin du temps.
 * Étape 2 : pièces (forges, forge centrale, récompenses), marchand et boutique,
 * armure, achats perdus à la mort.
 * Étape 3 : blocs (pose sur la grille, ponts, casse par les armes et les
 * explosions, envoi des modifications aux clients).
 * Étape 4 : équipes (Rouge contre Bleu, équilibrées ; base, lit, forge et
 * marchand partagés ; pas de tir allié ; dernière équipe en jeu).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { BEDWARS, ECONOMY, SHOP_ITEMS, VOID_WEAPON, baseLayout } from '@shared/constants/bedwars';
import { DEFAULT_CLASS, effectiveClass } from '@shared/constants/classes';
import { WEAPONS } from '@shared/constants/weapons';
import { CENTER_TO_FEET, EYE_HEIGHT, GRENADE, SIM_DT } from '@shared/constants/game';
import { getMode } from '@shared/constants/modes';
import { MAPS, getMap } from '@shared/maps';
import { SKY_ISLANDS } from '@shared/maps/skyIslands';
import { PhysicsWorld, initPhysics } from '@shared/sim/physicsWorld';
import { BLOCK, BLOCK_TYPES, STONE, WOOL, applyBlockDelta, cellKey, findBlockCell, keyCell, unpackBlock } from '@shared/sim/blocks';
import { CENTER_APOTHEM } from '@shared/maps/skyIslands';
import { pointBoxDistance, spawnCandidates } from '@shared/sim/spawnGrid';
import { createSimState } from '@shared/sim/state';
import { stepPlayer } from '@shared/sim/step';
import { KEY, type BedEvent, type InputCmd, type KillFeedEvent, type PlayerSlot, type RoomStateDTO, type Snapshot } from '@shared/types/protocol';
import type { DamageInfo } from '../server/src/game/Arena';
import { Room, type MemberSocket } from '../server/src/rooms/Room';

beforeAll(async () => {
  await initPhysics();
});

const STEP_MS = 1000 / 60;
const TIME_SCALE = 0.05;
const NAMES = ['Alice', 'Bob', 'Chloé', 'Dan', 'Eve'];

/**
 * Salle de test : `n` joueurs connectés, mode Bedwars, match lancé (durées
 * accélérées). `teams` : format Équipes (répartition automatique, ou imposée).
 */
function setup(n = 2, teams: boolean | number[] = false) {
  let now = 100_000;
  const room = new Room('BEDS01', 'toy-factory', now, TIME_SCALE);
  const slots = [0, 1, 2, 3, 4].slice(0, n) as PlayerSlot[];
  const states: (RoomStateDTO | null)[] = slots.map(() => null);
  const snaps: (Snapshot | null)[] = slots.map(() => null);
  const beds: BedEvent[] = [];
  const feed: KillFeedEvent[] = [];
  /** Copie des blocs tenue par chaque client (comme le jeu : modifications appliquées à chaque instantané). */
  const seen = slots.map(() => ({ blocks: new Map<number, number>(), rev: -1, resyncs: 0 }));
  for (const slot of slots) {
    room.addMember(`jeton-${slot}`, NAMES[slot]!, {
      id: `s${slot}`,
      emit: ((ev: string, payload: unknown) => {
        if (ev === 'room:state') states[slot] = payload as RoomStateDTO;
        if (ev === 'snap') {
          snaps[slot] = payload as Snapshot;
          const bk = (payload as Snapshot).bw?.bk;
          const view = seen[slot]!;
          if (bk) {
            const r = applyBlockDelta(view.blocks, view.rev, bk);
            if (r === null) view.resyncs++;
            else view.rev = r;
          }
        }
        if (slot === 0 && ev === 'bed') beds.push(payload as BedEvent);
        if (slot === 0 && ev === 'feed') feed.push(payload as KillFeedEvent);
        return true;
      }) as MemberSocket['emit'],
    }, now);
  }
  const arena = () => room.debugArena;
  expect(room.setMode(0, 'bedwars', now)).toBe(true);
  if (teams) {
    expect(room.setTeams(0, true, now)).toBe(true);
    if (Array.isArray(teams)) for (const s of slots) room.setTeam(s, teams[s]!, now);
  }
  arena().spawnRandom = () => 0;
  for (const s of slots) room.setReady(s, true, now);
  const seq = slots.map(() => 0);
  const tick = (cmds: (Partial<InputCmd> | null)[] = []) => {
    for (const slot of slots) {
      const c = cmds[slot];
      if (!c) continue;
      const s = arena().players[slot].sim;
      room.queueInputs(slot, [{ s: seq[slot]!++, k: 0, y: s.yaw, p: s.pitch, w: s.weapon, ...c }], now);
    }
    now += STEP_MS;
    room.tick(now, true);
  };
  const until = (pred: () => boolean, maxSeconds = 30, cmds: (Partial<InputCmd> | null)[] = []) => {
    for (let i = 0; i < maxSeconds * 60 && !pred(); i++) tick(cmds);
    return pred();
  };
  /** Place un joueur debout à (x, z), immobile. */
  const place = (slot: PlayerSlot, x: number, z: number, yaw = 0) => {
    Object.assign(arena().players[slot].sim, { x, y: CENTER_TO_FEET, z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, grounded: true });
  };
  /** Place un joueur à côté du lit de `owner`, tourné vers lui. */
  const besideBed = (slot: PlayerSlot, owner: PlayerSlot) => {
    const bed = arena().bedBox(owner)!;
    const phi = Math.atan2(bed.pos[0], bed.pos[2]);
    // 1,6 m vers le centre de l'arène, regard vers le lit (vers l'extérieur).
    place(slot, bed.pos[0] - Math.sin(phi) * 1.6, bed.pos[2] - Math.cos(phi) * 1.6, phi + Math.PI);
  };
  /** Dégâts infligés par le serveur (comme une balle validée). */
  const hurt = (victim: PlayerSlot, attacker: PlayerSlot | null, damage: number) => {
    const info: DamageInfo = { attacker, victim, damage, headshot: false, weapon: 1, from: [0, 1, 0], at: [0, 1, 0] };
    (arena() as unknown as { applyDamage(i: DamageInfo): void }).applyDamage(info);
  };
  // Fin du compte à rebours : le combat commence.
  until(() => room.phase === 'playing');
  return { room, arena, states, snaps, beds, feed, seen, tick, until, place, besideBed, hurt, slots, get now() { return now; } };
}

describe('Archipel (arène du Bedwars)', () => {
  const map = SKY_ISLANDS;

  it('six bases équivalentes (rotation de 60°), chacune avec un lit et une apparition', () => {
    expect(map.bases).toHaveLength(6);
    const r0 = Math.hypot(map.bases![0]!.bed.pos[0], map.bases![0]!.bed.pos[2]);
    map.bases!.forEach((b, k) => {
      const phi = (k * Math.PI) / 3;
      expect(Math.hypot(b.bed.pos[0], b.bed.pos[2])).toBeCloseTo(r0, 2);
      expect(Math.atan2(b.bed.pos[0], b.bed.pos[2])).toBeCloseTo(Math.atan2(Math.sin(phi), Math.cos(phi)), 2);
      // L'apparition fait face au centre de l'arène.
      expect(b.spawn.yaw).toBeCloseTo(phi, 2);
    });
    expect(map.modeOnly).toBe('bedwars');
    expect(getMode('bedwars').map).toBe(map.id);
  });

  it('apparitions au sol, lit posé sur la même île, chacun loin des autres', () => {
    const world = new PhysicsWorld(map);
    for (const b of map.bases!) {
      const sp = b.spawn;
      const s = createSimState(sp.pos[0], sp.pos[1], sp.pos[2], sp.yaw);
      s.frozen = false;
      for (let i = 0; i < 40; i++) stepPlayer(s, { s: i, k: 0, y: sp.yaw, p: 0, w: 1 }, world.mover, SIM_DT);
      expect(s.grounded).toBe(true);
      expect(Math.abs(s.y - CENTER_TO_FEET)).toBeLessThan(0.1);
      // Sol sous le lit (l'île), à quelques mètres de l'apparition.
      const down = world.raycast([b.bed.pos[0], 1, b.bed.pos[2]], [0, -1, 0], 2);
      expect(down).not.toBeNull();
      expect(Math.hypot(b.bed.pos[0] - sp.pos[0], b.bed.pos[2] - sp.pos[2])).toBeLessThan(6);
    }
    // Bases voisines : au moins 25 m entre les lits.
    const [a, b] = map.bases!;
    expect(Math.hypot(a!.bed.pos[0] - b!.bed.pos[0], a!.bed.pos[2] - b!.bed.pos[2])).toBeGreaterThan(25);
    world.dispose();
  });

  it('tomber de l’île, c’est passer sous la limite (vide)', () => {
    const world = new PhysicsWorld(map);
    const sp = map.bases![0]!.spawn;
    // Marche vers l'extérieur (dos au centre) jusqu'à tomber.
    const s = createSimState(sp.pos[0], sp.pos[1], sp.pos[2], sp.yaw + Math.PI);
    s.frozen = false;
    for (let i = 0; i < 60 * 8 && s.y > map.killY; i++) stepPlayer(s, { s: i, k: KEY.forward, y: sp.yaw + Math.PI, p: 0, w: 1 }, world.mover, SIM_DT);
    expect(s.y).toBeLessThan(map.killY);
    world.dispose();
  });

  it('apparitions aléatoires seulement au-dessus du sol (jamais dans le vide)', () => {
    const world = new PhysicsWorld(map);
    const cands = spawnCandidates(map);
    expect(cands.length).toBeGreaterThanOrEqual(12);
    for (const c of cands) {
      const down = world.raycast([c[0], c[1], c[2]], [0, -1, 0], 3);
      expect(down, `(${c[0]}, ${c[2]})`).not.toBeNull();
    }
    world.dispose();
  });

  it('répartition des bases : le plus écartées possible', () => {
    expect(baseLayout(2)).toEqual([0, 3]);
    expect(baseLayout(3)).toEqual([0, 2, 4]);
    expect(new Set(baseLayout(5)).size).toBe(5);
  });
});

describe('Bedwars : salon', () => {
  it('le mode impose l’Archipel ; l’Archipel est refusé aux autres modes', () => {
    const now = 1000;
    const room = new Room('BEDS02', 'toy-factory', now);
    const notices: string[] = [];
    for (const slot of [0, 1] as const) {
      room.addMember(`j${slot}`, NAMES[slot]!, {
        id: `x${slot}`,
        emit: ((ev: string, p: unknown) => {
          if (ev === 'notice' && slot === 0) notices.push((p as { message: string }).message);
          return true;
        }) as MemberSocket['emit'],
      }, now);
    }
    expect(room.setMap(0, 'sky-islands', now)).toBe(false);
    expect(notices.at(-1)).toContain('réservée');
    expect(room.setMode(0, 'bedwars', now)).toBe(true);
    expect(room.mapId).toBe('sky-islands');
    expect(room.debugArena.map.id).toBe('sky-islands');
    expect(room.setMap(0, 'prison', now)).toBe(false);
    // Autre mode : retour à une arène ordinaire.
    expect(room.setMode(0, 'deathmatch', now)).toBe(true);
    expect(getMap(room.mapId).modeOnly).toBeUndefined();
    expect(MAPS[room.mapId]).toBeDefined();
  });
});

describe('Bedwars : lits et réapparitions', () => {
  it('chacun apparaît dans sa base (bases opposées à deux), lits debout', () => {
    const t = setup(2);
    const a = t.arena();
    expect(a.bases.slice(0, 2)).toEqual([0, 3]);
    expect(a.beds.slice(0, 2)).toEqual([true, true]);
    for (const slot of [0, 1] as const) {
      const sp = SKY_ISLANDS.bases![a.bases[slot]!]!.spawn;
      const s = a.players[slot].sim;
      expect(Math.hypot(s.x - sp.pos[0], s.z - sp.pos[2])).toBeLessThan(0.5);
    }
    const bw = t.snaps[0]!.bw!;
    expect(bw.b.slice(0, 2)).toEqual([0, 3]);
    expect(bw.a.slice(0, 2)).toEqual([1, 1]);
  });

  it('F maintenu 2 s près d’un lit adverse le détruit ; tout le monde est prévenu', () => {
    const t = setup(2);
    t.besideBed(0, 1);
    t.tick([{ k: 0 }, null]);
    expect(t.snaps[0]!.bw!.t).toBe(1);
    const yaw = t.arena().players[0].sim.yaw;
    // À mi-chemin : progression visible, lit toujours debout.
    for (let i = 0; i < Math.round((BEDWARS.breakTime * TIME_SCALE * 0.5) / SIM_DT); i++) t.tick([{ k: KEY.use, y: yaw }, null]);
    expect(t.arena().beds[1]).toBe(true);
    expect(t.snaps[0]!.bw!.p).toBeGreaterThan(0.2);
    expect(t.until(() => !t.arena().beds[1], 2, [{ k: KEY.use, y: yaw }, null])).toBe(true);
    expect(t.beds).toEqual([{ owner: 1, by: 0 }]);
    expect(t.snaps[1]!.bw!.a[1]).toBe(0);
  });

  it('relâcher remet le compteur à zéro ; son propre lit et un lit trop loin ne se cassent pas', () => {
    const t = setup(2);
    t.besideBed(0, 1);
    const yaw = t.arena().players[0].sim.yaw;
    const hold = (frames: number) => {
      for (let i = 0; i < frames; i++) t.tick([{ k: KEY.use, y: yaw }, null]);
    };
    const almost = Math.round((BEDWARS.breakTime * TIME_SCALE * 0.7) / SIM_DT);
    hold(almost);
    t.tick([{ k: 0, y: yaw }, null]);
    hold(almost);
    t.tick([{ k: 0, y: yaw }, null]);
    expect(t.arena().beds[1]).toBe(true);
    // Son propre lit : rien à casser.
    t.besideBed(1, 1);
    t.tick([null, { k: 0 }]);
    expect(t.snaps[1]!.bw!.t).toBe(-1);
    for (let i = 0; i < 60; i++) t.tick([null, { k: KEY.use, y: t.arena().players[1].sim.yaw }]);
    expect(t.arena().beds[1]).toBe(true);
    // Trop loin (4 m) : rien.
    const bed = t.arena().bedBox(0)!;
    const phi = Math.atan2(bed.pos[0], bed.pos[2]);
    t.place(1, bed.pos[0] - Math.sin(phi) * 4.5, bed.pos[2] - Math.cos(phi) * 4.5, phi + Math.PI);
    expect(pointBoxDistance([t.arena().players[1].sim.x, EYE_HEIGHT, t.arena().players[1].sim.z], bed)).toBeGreaterThan(BEDWARS.breakRange);
    for (let i = 0; i < 60; i++) t.tick([null, { k: KEY.use, y: phi + Math.PI }]);
    expect(t.arena().beds[0]).toBe(true);
  });

  it('entrées irrégulières : un trou de moins de 0,5 s ne remet pas à zéro, un joueur muet arrête', () => {
    const t = setup(2);
    const a = t.arena();
    a.timeScale = 1; // durée réelle : 2 s
    t.besideBed(0, 1);
    const yaw = a.players[0].sim.yaw;
    const hold = (sec: number) => {
      for (let i = 0; i < Math.round(sec / SIM_DT); i++) t.tick([{ k: KEY.use, y: yaw }, null]);
    };
    const silent = (sec: number) => {
      for (let i = 0; i < Math.round(sec / SIM_DT); i++) t.tick();
    };
    hold(1);
    const before = a.players[0].breakT;
    silent(BEDWARS.holdGrace * 0.8);
    expect(a.players[0].breakT).toBeGreaterThan(before);
    expect(t.until(() => !a.beds[1], 1.2, [{ k: KEY.use, y: yaw }, null])).toBe(true);
    // Deuxième partie : plus aucune entrée pendant 0,7 s, le compteur retombe.
    const u = setup(2);
    const b = u.arena();
    b.timeScale = 1;
    u.besideBed(0, 1);
    const y2 = b.players[0].sim.yaw;
    for (let i = 0; i < Math.round(0.5 / SIM_DT); i++) u.tick([{ k: KEY.use, y: y2 }, null]);
    expect(b.players[0].breakT).toBeGreaterThan(0.3);
    for (let i = 0; i < Math.round((BEDWARS.holdGrace + 0.2) / SIM_DT); i++) u.tick();
    expect(b.players[0].breakT).toBe(0);
    expect(b.beds[1]).toBe(true);
  });

  it('être touché interrompt la destruction', () => {
    const t = setup(2);
    t.besideBed(0, 1);
    const yaw = t.arena().players[0].sim.yaw;
    const frames = Math.round((BEDWARS.breakTime * TIME_SCALE * 0.8) / SIM_DT);
    for (let i = 0; i < frames; i++) t.tick([{ k: KEY.use, y: yaw }, null]);
    t.hurt(0, 1, 10);
    for (let i = 0; i < frames; i++) t.tick([{ k: KEY.use, y: yaw }, null]);
    expect(t.arena().beds[1]).toBe(true);
    expect(t.until(() => !t.arena().beds[1], 2, [{ k: KEY.use, y: yaw }, null])).toBe(true);
  });

  it('mort avec un lit : réapparition dans sa base après 5 s ; sans lit : élimination et victoire de l’autre', () => {
    const t = setup(2);
    const a = t.arena();
    // Bob meurt, son lit est debout : il réapparaît chez lui.
    t.place(1, 0, 0);
    t.hurt(1, 0, 100);
    t.tick();
    expect(a.players[1].sim.alive).toBe(false);
    expect(t.room.respawnAt[1]).toBeGreaterThan(0);
    expect(t.room.scores[0]).toBe(1);
    expect(t.until(() => a.players[1].sim.alive, BEDWARS.respawn * TIME_SCALE + 1)).toBe(true);
    const sp = SKY_ISLANDS.bases![a.bases[1]!]!.spawn;
    expect(Math.hypot(a.players[1].sim.x - sp.pos[0], a.players[1].sim.z - sp.pos[2])).toBeLessThan(0.5);
    expect(t.feed.at(-1)?.final).toBeUndefined();
    // Son lit tombe, puis il meurt : élimination définitive, Alice gagne.
    a.destroyBed(1, 0);
    t.hurt(1, 0, 100);
    t.tick();
    expect(t.room.eliminated[1]).toBe(true);
    expect(t.feed.at(-1)?.final).toBe(true);
    expect(t.room.phase).toBe('matchEnd');
    expect(t.room.matchWinner).toBe(0);
    expect(t.room.matchEndReason).toBe('lastStanding');
    expect(t.states[1]!.eliminated).toEqual([1]);
  });

  it('à trois : un éliminé regarde la suite, les deux autres continuent', () => {
    const t = setup(3);
    const a = t.arena();
    expect(a.bases.slice(0, 3)).toEqual([0, 2, 4]);
    a.destroyBed(2, 1);
    t.hurt(2, 1, 100);
    t.tick();
    expect(t.room.eliminated[2]).toBe(true);
    expect(t.room.phase).toBe('playing');
    // Pas de réapparition pour l'éliminé.
    for (let i = 0; i < 60; i++) t.tick();
    expect(a.players[2].sim.alive).toBe(false);
    expect(t.room.respawnAt[2]).toBe(0);
    // Le lit d'Alice tombe et Bob l'élimine : Bob gagne.
    a.destroyBed(0, 1);
    t.hurt(0, 1, 100);
    t.tick();
    expect(t.room.matchWinner).toBe(1);
    expect(t.room.scores[1]).toBe(2);
  });

  it('poussé dans le vide : l’élimination revient au dernier attaquant', () => {
    const t = setup(2);
    const a = t.arena();
    t.hurt(1, 0, 20);
    // Bob tombe de l'île (sous la limite).
    Object.assign(a.players[1].sim, { y: SKY_ISLANDS.killY - 1, vy: -10 });
    t.tick();
    expect(a.players[1].sim.alive).toBe(false);
    expect(t.feed.at(-1)).toMatchObject({ killer: 0, victim: 1, weapon: VOID_WEAPON });
    expect(t.room.scores[0]).toBe(1);
    // Chute sans avoir été touché récemment : personne n'est crédité.
    expect(t.until(() => a.players[1].sim.alive, 2)).toBe(true);
    for (let i = 0; i < Math.ceil((BEDWARS.voidCredit * TIME_SCALE + 0.2) / SIM_DT); i++) t.tick();
    Object.assign(a.players[1].sim, { y: SKY_ISLANDS.killY - 1, vy: -10 });
    t.tick();
    expect(t.feed.at(-1)).toMatchObject({ killer: null, victim: 1 });
    expect(t.room.scores[0]).toBe(1);
  });

  it('à la fin du temps des lits, tous tombent ; ensuite chaque mort est définitive', () => {
    const t = setup(3);
    const a = t.arena();
    expect(t.until(() => t.room.phase === 'sudden', BEDWARS.bedsGoneAt * TIME_SCALE + 1)).toBe(true);
    expect(a.beds.slice(0, 3)).toEqual([false, false, false]);
    expect(t.beds.map((b) => b.by)).toEqual([null, null, null]);
    t.hurt(2, 0, 100);
    t.tick();
    expect(t.room.eliminated[2]).toBe(true);
    // Fin du match au temps : Alice (1 élimination) l'emporte sur Bob.
    expect(t.until(() => t.room.phase === 'matchEnd', (BEDWARS.duration - BEDWARS.bedsGoneAt) * TIME_SCALE + 1)).toBe(true);
    expect(t.room.matchWinner).toBe(0);
    expect(t.room.matchEndReason).toBe('timeout');
  });

  it('un joueur qui quitte la partie perd son lit ; seul restant : victoire', () => {
    const t = setup(3);
    t.room.removeMember(2, t.now, 'leave');
    expect(t.arena().beds[2]).toBe(false);
    expect(t.room.phase).toBe('playing');
    t.room.removeMember(1, t.now, 'leave');
    expect(t.room.phase).toBe('matchEnd');
    expect(t.room.matchWinner).toBe(0);
  });
});

describe('Bedwars : pièces et boutique', () => {
  /** Place un joueur à côté du marchand de sa base. */
  const atMerchant = (t: ReturnType<typeof setup>, slot: PlayerSlot) => {
    const def = SKY_ISLANDS.bases![t.arena().bases[slot]!]!;
    const m = def.merchant.pos;
    const phi = Math.atan2(m[0], m[2]);
    // 1,5 m plus loin du centre que le comptoir (côté lit).
    t.place(slot, m[0] + Math.sin(phi) * 1.5, m[2] + Math.cos(phi) * 1.5);
  };
  const forgeOf = (t: ReturnType<typeof setup>, slot: PlayerSlot) => SKY_ISLANDS.bases![t.arena().bases[slot]!]!.forge;

  it('catalogue : 10 articles, prix positifs, armes débloquées valides', () => {
    expect(SHOP_ITEMS).toHaveLength(10);
    for (const i of SHOP_ITEMS) {
      expect(i.price).toBeGreaterThan(0);
      expect(i.weapon).toBeLessThan(WEAPONS.length);
    }
    expect(SHOP_ITEMS.filter((i) => i.weapon >= 0).map((i) => i.weapon)).toEqual([1, 2, 3, 4]);
    // Le piégeur (sans arme) n'est pas permis : il ne pourrait rien acheter.
    expect(effectiveClass(getMode('bedwars'), 'trapper')).toBe(DEFAULT_CLASS);
    // Marchand et forge sur chaque île, au sol.
    const world = new PhysicsWorld(SKY_ISLANDS);
    for (const b of SKY_ISLANDS.bases!) {
      expect(world.raycast([b.forge[0], 1, b.forge[2]], [0, -1, 0], 2)).not.toBeNull();
      expect(Math.hypot(b.merchant.pos[0] - b.spawn.pos[0], b.merchant.pos[2] - b.spawn.pos[2])).toBeLessThan(7);
    }
    world.dispose();
  });

  it('départ : pistolet seul (les autres armes refusées), ni grenade, ni armure, ni pièce', () => {
    const t = setup();
    const p = t.arena().players[0];
    expect(p.sim.owned).toBe(1);
    expect(p.sim.weapon).toBe(0);
    expect([p.grenades, p.armor, p.coins]).toEqual([0, 0, 0]);
    t.tick([{ w: 1 }]);
    t.tick([{ w: 3 }]);
    expect(p.sim.weapon).toBe(0);
    // Pas de grenade qui revient avec le temps.
    t.until(() => false, 2, [{}]);
    expect(p.grenades).toBe(0);
  });

  it('forge de base : une pièce toutes les 3 s jusqu’à 20 ; n’importe qui la vide en marchant dessus', () => {
    const t = setup();
    const a = t.arena();
    const base0 = a.bases[0]!;
    t.until(() => false, ECONOMY.forgeEvery * TIME_SCALE * 3.5);
    expect(a.forges[base0]).toBe(3);
    t.until(() => false, ECONOMY.forgeEvery * ECONOMY.forgeMax * TIME_SCALE + 0.5);
    expect(a.forges[base0]).toBe(ECONOMY.forgeMax);
    // Bob pille la forge d'Alice.
    const f = forgeOf(t, 0);
    t.place(1, f[0], f[2]);
    t.tick();
    expect(a.players[1].coins).toBe(ECONOMY.forgeMax);
    expect(a.forges[base0]).toBe(0);
    // Les bases inoccupées ne produisent rien.
    expect(a.forges.filter((_, i) => i !== base0 && i !== a.bases[1]).every((v) => v === 0)).toBe(true);
  });

  it('forge centrale : une pièce par seconde au pied du rocher', () => {
    const t = setup();
    const a = t.arena();
    t.place(0, 2.6, 2.6);
    t.until(() => false, ECONOMY.centerEvery * TIME_SCALE * 5.5, [{}]);
    expect(a.players[0].coins).toBe(5);
    // À l'écart du centre : plus rien.
    t.place(0, 0, 7);
    t.until(() => false, ECONOMY.centerEvery * TIME_SCALE * 3, [{}]);
    expect(a.players[0].coins).toBe(5);
  });

  it('achat : près du marchand seulement, avec assez de pièces ; arme débloquée puis utilisable', () => {
    const t = setup();
    const a = t.arena();
    const p = a.players[0];
    expect(t.room.buy(0, 'rifle')).toEqual({ ok: false, msg: 'Trop loin du marchand' });
    atMerchant(t, 0);
    t.tick();
    expect(t.snaps[0]!.bw!.m).toBe(1);
    expect(t.room.buy(0, 'rifle')).toEqual({ ok: false, msg: 'Il te manque 12 pièces' });
    p.coins = 30;
    expect(t.room.buy(0, 'rifle')).toEqual({ ok: true, coins: 18 });
    expect(p.sim.owned).toBe(0b11);
    expect(t.room.buy(0, 'rifle')).toMatchObject({ ok: false, msg: 'Tu as déjà cette arme' });
    expect(t.room.buy(0, 'nimporte')).toMatchObject({ ok: false });
    t.tick([{ w: 1 }]);
    expect(p.sim.weapon).toBe(1);
    // Le marchand d'un autre ne vend rien : Alice chez Bob.
    const def = SKY_ISLANDS.bases![a.bases[1]!]!;
    t.place(0, def.merchant.pos[0] * 1.05, def.merchant.pos[2] * 1.05);
    t.tick();
    expect(t.room.buy(0, 'armor')).toEqual({ ok: false, msg: 'Trop loin du marchand' });
    expect(t.snaps[0]!.bw!.c).toBe(18);
  });

  it('armure, grenades, soin, munitions : bornés, et l’armure encaisse avant la vie', () => {
    const t = setup();
    const a = t.arena();
    const p = a.players[0];
    atMerchant(t, 0);
    t.tick();
    p.coins = 200;
    expect(t.room.buy(0, 'armor').ok).toBe(true);
    expect(t.room.buy(0, 'armor').ok).toBe(true);
    expect(p.armor).toBe(100);
    t.tick();
    expect(t.snaps[0]!.bw!.ar).toBe(100);
    expect(t.room.buy(0, 'armor')).toMatchObject({ ok: false, msg: 'Armure déjà au maximum' });
    for (let i = 0; i < 3; i++) expect(t.room.buy(0, 'grenade').ok).toBe(true);
    expect(p.grenades).toBe(3);
    expect(t.room.buy(0, 'grenade').ok).toBe(false);
    expect(t.room.buy(0, 'heal')).toMatchObject({ ok: false, msg: 'Ta vie est déjà pleine' });
    expect(t.room.buy(0, 'ammo')).toMatchObject({ ok: false, msg: 'Tes réserves sont pleines' });
    // 130 dégâts : 100 pour l'armure, 30 pour la vie.
    t.hurt(0, 1, 70);
    expect([p.armor, p.hp]).toEqual([30, 100]);
    t.hurt(0, 1, 60);
    expect([p.armor, p.hp]).toEqual([0, 70]);
    expect(t.room.buy(0, 'heal').ok).toBe(true);
    expect(p.hp).toBe(100);
    p.sim.reserve[0] = 0;
    expect(t.room.buy(0, 'ammo').ok).toBe(true);
    expect(p.sim.reserve[0]).toBe(WEAPONS[0]!.reserve);
    expect(p.coins).toBe(200 - 2 * 10 - 3 * 6 - 5 - 4);
  });

  it('récompenses (élimination, lit, élimination définitive) ; achats perdus à la mort, pièces gardées', () => {
    const t = setup();
    const a = t.arena();
    const [alice, bob] = a.players;
    atMerchant(t, 1);
    t.tick();
    bob.coins = 40;
    expect(t.room.buy(1, 'shotgun').ok).toBe(true);
    expect(t.room.buy(1, 'armor').ok).toBe(true);
    expect(t.room.buy(1, 'grenade').ok).toBe(true);
    // Alice élimine Bob (lit debout) : +4.
    t.hurt(1, 0, 200);
    t.tick();
    expect(alice.coins).toBe(ECONOMY.kill);
    expect(t.until(() => bob.sim.alive, BEDWARS.respawn * TIME_SCALE + 1)).toBe(true);
    expect([bob.sim.owned, bob.sim.weapon, bob.armor, bob.grenades, bob.coins]).toEqual([1, 0, 0, 0, 40 - 14 - 10 - 6]);
    // Elle détruit son lit (+12), puis l'élimine pour de bon (+8).
    a.destroyBed(1, 0);
    expect(alice.coins).toBe(ECONOMY.kill + ECONOMY.bed);
    t.hurt(1, 0, 200);
    t.tick();
    expect(alice.coins).toBe(ECONOMY.kill + ECONOMY.bed + ECONOMY.finalKill);
    expect(t.room.phase).toBe('matchEnd');
    // Plus de partie : boutique fermée.
    expect(t.room.buy(0, 'heal')).toMatchObject({ ok: false, msg: 'Boutique fermée pour le moment' });
  });

  it('la forge d’un joueur éliminé ne produit plus', () => {
    const t = setup(3);
    const a = t.arena();
    a.destroyBed(2, 0);
    t.hurt(2, 0, 200);
    t.tick();
    expect(t.room.eliminated[2]).toBe(true);
    const b2 = a.bases[2]!;
    a.forges[b2] = 0;
    t.until(() => false, ECONOMY.forgeEvery * TIME_SCALE * 4);
    expect(a.forges[b2]).toBe(0);
    expect(a.forges[a.bases[0]!]).toBeGreaterThan(0);
  });
});

describe('Bedwars : blocs', () => {
  /** Joueur au bord intérieur de sa base, face à l'île centrale. */
  const atInnerEdge = (t: ReturnType<typeof setup>, slot: PlayerSlot, back = 0.6) => {
    const def = SKY_ISLANDS.bases![t.arena().bases[slot]!]!;
    const phi = def.spawn.yaw;
    const r = 30 - 11 / 2 + back;
    t.place(slot, Math.sin(phi) * r, Math.cos(phi) * r, phi);
  };
  /** Commandes : rien pour les autres, `k` pour `slot`. */
  const only = (slot: PlayerSlot, c: Partial<InputCmd>) => [0, 1, 2].map((s) => (s === slot ? c : null));

  it('clés de case, paliers de fissures, modifications manquées', () => {
    for (const c of [[0, 0, 0], [-64, -8, 63], [63, 14, -64], [5, -1, -17]] as const) {
      expect(keyCell(cellKey(c[0], c[1], c[2]))).toEqual([...c]);
    }
    expect(BLOCK_TYPES[WOOL]!.hp).toBeLessThan(BLOCK_TYPES[STONE]!.hp);
    const m = new Map<number, number>();
    expect(applyBlockDelta(m, -1, { from: -1, r: 3, full: 1, o: [10, 0, 11, 4] })).toBe(3);
    expect([...m.keys()]).toEqual([10, 11]);
    expect(applyBlockDelta(m, 3, { from: 3, r: 4, o: [10, -1] })).toBe(4);
    expect(m.has(10)).toBe(false);
    // Révision sautée : le client doit redemander la liste complète.
    expect(applyBlockDelta(m, 4, { from: 6, r: 7, o: [12, 0] })).toBeNull();
    expect(m.has(12)).toBe(false);
  });

  it('un bloc arrête les balles et porte un joueur ; retiré, il ne bloque plus rien', () => {
    const world = new PhysicsWorld(SKY_ISLANDS);
    const key = cellKey(0, -1, 16);
    // Dans le vide entre une base et l'île centrale.
    expect(world.raycast([0.5, 3, 16.5], [0, -1, 0], 6)).toBeNull();
    world.addBlock(key);
    const hit = world.raycast([0.5, 3, 16.5], [0, -1, 0], 6);
    expect(hit?.block).toBe(key);
    expect(hit?.dist).toBeCloseTo(3, 3);
    expect(world.pointInside([0.5, -0.5, 16.5])).toBe(true);
    expect(world.lineOfSight([0.5, -0.5, 14], [0.5, -0.5, 19])).toBe(false);
    const s = createSimState(0.5, 2, 16.5, 0);
    s.frozen = false;
    for (let i = 0; i < 90; i++) stepPlayer(s, { s: i, k: 0, y: 0, p: 0, w: 0 }, world.mover, SIM_DT);
    expect(s.grounded).toBe(true);
    expect(s.y).toBeCloseTo(CENTER_TO_FEET, 1);
    world.removeBlock(key);
    expect(world.raycast([0.5, 3, 16.5], [0, -1, 0], 6)).toBeNull();
    for (let i = 0; i < 30; i++) stepPlayer(s, { s: i, k: 0, y: 0, p: 0, w: 0 }, world.mover, SIM_DT);
    expect(s.y).toBeLessThan(CENTER_TO_FEET - 0.5);
    world.dispose();
  });

  it('pose sur la grille devant soi : réserve décomptée, tous les clients voient le bloc', () => {
    const t = setup();
    const a = t.arena();
    const alice = a.players[0];
    expect([alice.wool, alice.stone]).toEqual([BLOCK.startWool, 0]);
    expect(t.snaps[0]!.bw!.bl).toEqual([BLOCK.startWool, 0]);
    const sp = SKY_ISLANDS.bases![a.bases[0]!]!.spawn;
    t.place(0, sp.pos[0], sp.pos[2], sp.yaw);
    // Regard vers le sol, à 2 m devant : un bloc de laine, puis (touche pierre) sans pierre : rien.
    alice.sim.pitch = -Math.atan2(EYE_HEIGHT, 2);
    t.tick(only(0, { k: KEY.build | KEY.fire, p: alice.sim.pitch }));
    expect(a.blocks.size).toBe(1);
    expect(alice.wool).toBe(BLOCK.startWool - 1);
    const [key] = [...a.blocks.keys()];
    const [, j] = keyCell(key!);
    expect(j).toBe(0);
    t.tick();
    for (const v of [t.seen[0]!, t.seen[1]!]) {
      expect([...v.blocks.keys()]).toEqual([key]);
      expect(unpackBlock(v.blocks.get(key!)!)).toEqual({ owner: 0, type: WOOL, stage: 0 });
    }
    expect(t.snaps[0]!.bw!.bl).toEqual([BLOCK.startWool - 1, 0]);
    // Sans le mode construction, le tir ne pose rien (il tire).
    t.tick(only(0, { k: KEY.fire | KEY.stone, p: alice.sim.pitch }));
    expect(a.blocks.size).toBe(1);
    // Pierre choisie mais aucune en réserve : refus.
    for (let i = 0; i < 20; i++) t.tick(only(0, { k: KEY.build | KEY.fire | KEY.stone, p: alice.sim.pitch }));
    expect(a.blocks.size).toBe(1);
    // Bouton maintenu : un bloc toutes les `placeDelay` s, jusqu'à épuisement.
    alice.wool = 3;
    for (let i = 0; i < 120; i++) t.tick(only(0, { k: KEY.build | KEY.fire, p: alice.sim.pitch }));
    expect(alice.wool).toBe(0);
    expect(a.blocks.size).toBe(4);
    expect(a.placeBlock(alice, WOOL)).toBe('stock');
  });

  it('construire un pont jusqu’à l’île centrale (base alignée sur la grille et base en biais)', () => {
    const t = setup(3);
    const a = t.arena();
    for (const slot of [0, 1] as PlayerSlot[]) {
      const p = a.players[slot];
      atInnerEdge(t, slot);
      const phi = p.sim.yaw;
      const pitch = -0.95;
      let reached = false;
      for (let i = 0; i < 60 * 25 && !reached && p.sim.alive; i++) {
        // Prudent : n'avance que si le sol est solide 0,9 m devant ; sinon pose un bloc,
        // quand l'aperçu (même calcul que le serveur) montre une case sous ses pieds.
        const s = p.sim;
        const ground = (d: number) => a.physics.raycast([s.x - Math.sin(phi) * d, s.y - CENTER_TO_FEET + 0.3, s.z - Math.cos(phi) * d], [0, -1, 0], 0.6) !== null;
        // (Un petit jour entre la grille et le bord en biais de l'île se franchit en marchant.)
        const safe = ground(0.9) || ground(1.3);
        const feet: [number, number, number] = [s.x, s.y - CENTER_TO_FEET, s.z];
        const eye: [number, number, number] = [s.x, s.y - CENTER_TO_FEET + EYE_HEIGHT, s.z];
        const cell = findBlockCell(a.physics, eye, [-Math.sin(phi) * Math.cos(pitch), Math.sin(pitch), -Math.cos(phi) * Math.cos(pitch)], feet);
        const build = !safe && cell !== null && cell[1] < 0;
        t.tick(only(slot, { k: KEY.build | (safe ? KEY.forward : 0) | (build ? KEY.fire : 0), y: phi, p: pitch }));
        reached = Math.hypot(s.x, s.z) < CENTER_APOTHEM - 1 && s.grounded;
      }
      expect(reached, `joueur ${slot}`).toBe(true);
      expect(p.sim.alive).toBe(true);
      expect(Math.abs(p.sim.y - CENTER_TO_FEET)).toBeLessThan(0.15);
      const used = BLOCK.startWool - p.wool;
      // Le vide fait ~16 m : un bloc par mètre (en biais, les blocs se touchent par les arêtes).
      expect(used).toBeGreaterThanOrEqual(14);
      expect(used).toBeLessThanOrEqual(BLOCK.startWool);
      a.players[slot].wool = BLOCK.startWool;
    }
    // Base en biais pour le deuxième joueur (60° ou 120°).
    expect(Math.round((a.players[1].sim.yaw * 3) / Math.PI) % 3).not.toBe(0);
  });

  it('pas de bloc dans un joueur, dans un lit, ni près d’un lit adverse (le sien : oui)', () => {
    const t = setup();
    const a = t.arena();
    const [alice, bob] = a.players;
    const sp = SKY_ISLANDS.bases![a.bases[0]!]!.spawn;
    t.place(0, sp.pos[0], sp.pos[2], sp.yaw);
    // Bob se tient 2 m devant Alice qui vise ses pieds.
    t.place(1, sp.pos[0] - Math.sin(sp.yaw) * 2, sp.pos[2] - Math.cos(sp.yaw) * 2);
    alice.sim.pitch = -Math.atan2(EYE_HEIGHT, 2);
    expect(a.placeBlock(alice, WOOL)).toBe('player');
    // Près du lit de Bob (à 1,9 m de son centre, au sol) : refusé.
    const bedPos = (slot: PlayerSlot) => a.bedBox(slot)!.pos;
    const towardCenter = (slot: PlayerSlot, d: number) => {
      const b = bedPos(slot);
      const phi = Math.atan2(b[0], b[2]);
      return { x: b[0] - Math.sin(phi) * d, z: b[2] - Math.cos(phi) * d, yaw: phi + Math.PI };
    };
    const look = (slot: PlayerSlot, who: PlayerSlot) => {
      const at = towardCenter(slot, 3.5);
      t.place(who, at.x, at.z, at.yaw);
      // Regard vers le sol à 1,6 m devant (à 1,9 m du centre du lit).
      a.players[who].sim.pitch = -Math.atan2(EYE_HEIGHT, 1.6);
    };
    t.place(1, 0, 0);
    look(1, 0);
    expect(a.placeBlock(alice, WOOL)).toBe('bed');
    look(0, 0);
    expect(a.placeBlock(alice, WOOL)).toBeNull();
    // Dans le lit lui-même : jamais, même le sien (regard sur le lit, 1 m devant).
    const at = towardCenter(0, 1.6);
    t.place(0, at.x, at.z, at.yaw);
    alice.sim.pitch = -Math.atan2(EYE_HEIGHT - 0.3, 1.6);
    expect(a.placeBlock(alice, WOOL)).toBe('bed');
    // Lit de Bob détruit : plus de zone interdite autour.
    a.destroyBed(1, 0);
    look(1, 0);
    expect(a.placeBlock(alice, WOOL)).toBeNull();
    void bob;
  });

  it('les balles cassent les blocs (laine vite, pierre lentement), fissures visibles des clients', () => {
    const t = setup();
    const a = t.arena();
    const alice = a.players[0];
    const sp = SKY_ISLANDS.bases![a.bases[0]!]!.spawn;
    t.place(0, sp.pos[0], sp.pos[2], sp.yaw);
    t.place(1, 0, 0);
    t.tick();
    // Bloc à hauteur des yeux, 3 m devant.
    const eyeY = CENTER_TO_FEET + 0.01 + EYE_HEIGHT - CENTER_TO_FEET;
    const cx = Math.floor(sp.pos[0] - Math.sin(sp.yaw) * 3.5);
    const cz = Math.floor(sp.pos[2] - Math.cos(sp.yaw) * 3.5);
    const key = cellKey(cx, Math.floor(eyeY), cz);
    a.addBlockAt(key, 1, WOOL);
    // Visée sur le centre du bloc.
    const eye = [alice.sim.x, alice.sim.y - CENTER_TO_FEET + EYE_HEIGHT, alice.sim.z];
    const dx = cx + 0.5 - eye[0]!;
    const dy = Math.floor(eyeY) + 0.5 - eye[1]!;
    const dz = cz + 0.5 - eye[2]!;
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    const shoot = () => {
      // Pistolet semi-automatique : appui, relâche.
      t.tick(only(0, { k: KEY.fire, y: yaw, p: pitch, w: 0 }));
      for (let i = 0; i < 14; i++) t.tick(only(0, { k: 0, y: yaw, p: pitch, w: 0 }));
    };
    shoot();
    // 24 dégâts sur 30 : fissuré, vu par Bob.
    expect(a.blocks.get(key)?.hp).toBeCloseTo(BLOCK_TYPES[WOOL]!.hp - 24, 5);
    expect(unpackBlock(t.seen[1]!.blocks.get(key)!).stage).toBeGreaterThan(0);
    shoot();
    expect(a.blocks.has(key)).toBe(false);
    expect(a.physics.hasBlock(key)).toBe(false);
    expect(t.seen[1]!.blocks.has(key)).toBe(false);
    // La pierre encaisse 150 : 7 balles de pistolet.
    a.addBlockAt(key, 1, STONE);
    let shots = 0;
    while (a.blocks.has(key) && shots < 12) {
      shoot();
      shots++;
    }
    expect(shots).toBe(Math.ceil(BLOCK_TYPES[STONE]!.hp / 24));
    expect(t.seen[0]!.resyncs + t.seen[1]!.resyncs).toBe(0);
  });

  it('explosion : la laine proche vole en éclats, la pierre résiste', () => {
    const t = setup();
    const a = t.arena();
    t.place(0, 0, -6);
    t.place(1, 0, 6);
    const wool = cellKey(20, 0, 0);
    const far = cellKey(26, 0, 0);
    const stone = cellKey(20, 0, 1);
    a.addBlockAt(wool, 0, WOOL);
    a.addBlockAt(far, 0, WOOL);
    a.addBlockAt(stone, 0, STONE);
    const blast = (a as unknown as { blast(o: PlayerSlot, id: number, w: number, c: number[], cfg: object, d: null): void }).blast.bind(a);
    blast(0, 99, GRENADE.weaponId, [20.5, 1.5, 0.5], { ...GRENADE, directDamage: 0 }, null);
    expect(a.blocks.has(wool)).toBe(false);
    expect(a.blocks.has(far)).toBe(true);
    expect(a.blocks.get(stone)!.hp).toBeGreaterThan(0);
    expect(a.blocks.get(stone)!.hp).toBeLessThan(BLOCK_TYPES[STONE]!.hp);
  });

  it('boutique : laine et pierre, réserve plafonnée ; la mort rend le kit de blocs', () => {
    const t = setup();
    const a = t.arena();
    const bob = a.players[1];
    const def = SKY_ISLANDS.bases![a.bases[1]!]!;
    const m = def.merchant.pos;
    const phi = Math.atan2(m[0], m[2]);
    t.place(1, m[0] + Math.sin(phi) * 1.5, m[2] + Math.cos(phi) * 1.5);
    t.tick();
    bob.coins = 100;
    expect(t.room.buy(1, 'wool')).toMatchObject({ ok: true });
    expect(t.room.buy(1, 'stone')).toMatchObject({ ok: true });
    expect([bob.wool, bob.stone]).toEqual([BLOCK.startWool + 16, 8]);
    bob.wool = BLOCK.carry[WOOL]!;
    expect(t.room.buy(1, 'wool')).toEqual({ ok: false, msg: `Réserve pleine (${BLOCK.carry[WOOL]} au plus)` });
    t.hurt(1, 0, 200);
    t.tick();
    expect(t.until(() => bob.sim.alive, BEDWARS.respawn * TIME_SCALE + 1)).toBe(true);
    expect([bob.wool, bob.stone]).toEqual([BLOCK.startWool, 0]);
  });

  it('client en retard : liste complète sur demande ; nouvelle partie : arène vidée', () => {
    const t = setup();
    const a = t.arena();
    a.addBlockAt(cellKey(1, 0, 20), 0, WOOL);
    a.addBlockAt(cellKey(2, 0, 20), 1, STONE);
    t.tick();
    // Bob a « manqué » des modifications : il le voit et redemande la liste.
    t.seen[1]!.rev = 12345;
    a.addBlockAt(cellKey(3, 0, 20), 1, WOOL);
    t.tick();
    expect(t.seen[1]!.resyncs).toBe(1);
    t.room.resyncBlocks(1);
    t.tick();
    expect([...t.seen[1]!.blocks.keys()].sort()).toEqual([...a.blocks.keys()].sort());
    expect(t.seen[1]!.rev).toBe(a.blockRev);
    // Fin de partie puis revanche : plus aucun bloc, chez le serveur comme chez les clients.
    a.destroyBed(1, 0);
    t.hurt(1, 0, 200);
    t.tick();
    expect(t.room.phase).toBe('matchEnd');
    a.resetForMatch();
    t.tick();
    expect(a.blocks.size).toBe(0);
    expect(a.physics.blockCount).toBe(0);
    expect(t.seen[0]!.blocks.size).toBe(0);
  });
});

describe('Bedwars : équipes', () => {
  /** Salon sans match (pour les règles de répartition). */
  function lobby(n: number) {
    const now = 100_000;
    const room = new Room('TEAM01', 'toy-factory', now, TIME_SCALE);
    const states: (RoomStateDTO | null)[] = [];
    const notices: string[] = [];
    for (let s = 0; s < n; s++) {
      room.addMember(`jeton-${s}`, NAMES[s]!, {
        id: `s${s}`,
        emit: ((ev: string, payload: unknown) => {
          if (ev === 'room:state') states[s] = payload as RoomStateDTO;
          if (ev === 'notice') notices.push((payload as { message: string }).message);
          return true;
        }) as MemberSocket['emit'],
      }, now);
    }
    return { room, states, notices, now };
  }
  const only4 = (slot: PlayerSlot, c: Partial<InputCmd>) => [0, 1, 2, 3].map((s) => (s === slot ? c : null));

  it('salon : format réservé au Bedwars, répartition alternée, nouveaux venus dans l’équipe la moins nombreuse', () => {
    const l = lobby(3);
    expect(l.room.setTeams(0, true, l.now)).toBe(false);
    expect(l.notices.at(-1)).toMatch(/réservé au mode Bedwars/);
    l.room.setMode(0, 'bedwars', l.now);
    l.room.setReady(1, true, l.now);
    expect(l.room.setTeams(1, true, l.now)).toBe(true);
    expect(l.states[0]!.teams).toBe(true);
    expect(l.states[0]!.team.slice(0, 3)).toEqual([0, 1, 0]);
    // Changer de format remet tout le monde « pas prêt ».
    expect(l.states[0]!.players[1]!.ready).toBe(false);
    // Le quatrième joueur rejoint l'équipe la moins nombreuse (Bleu).
    l.room.addMember('jeton-3', 'Dan', { id: 's3', emit: (() => true) as MemberSocket['emit'] }, l.now);
    expect(l.states[0]!.team.slice(0, 4)).toEqual([0, 1, 0, 1]);
    // Autre mode : le format n'apparaît plus (mais reste mémorisé).
    l.room.setMode(0, 'classic', l.now);
    expect(l.states[0]!.teams).toBe(false);
    l.room.setMode(0, 'bedwars', l.now);
    expect(l.states[0]!.teams).toBe(true);
  });

  it('salon : changer d’équipe (échange à 2 contre 2 possible), refusé au-delà de deux d’écart', () => {
    const l = lobby(3);
    l.room.setMode(0, 'bedwars', l.now);
    l.room.setTeams(0, true, l.now);
    // 2 contre 1 : le seul Bleu ne peut pas passer Rouge (3 contre 0).
    expect(l.room.setTeam(1, 0, l.now)).toBe(false);
    expect(l.notices.at(-1)).toMatch(/déséquilibrées/);
    // Un Rouge peut passer Bleu (1 contre 2).
    expect(l.room.setTeam(2, 1, l.now)).toBe(true);
    expect(l.states[0]!.team.slice(0, 3)).toEqual([0, 1, 1]);
    // Valeurs invalides ignorées.
    expect(l.room.setTeam(0, 2, l.now)).toBe(false);
    expect(l.room.setTeam(0, -1, l.now)).toBe(false);
    expect(l.room.setTeam(0, 0.5, l.now)).toBe(false);
    // À quatre (0,1,1,1 puis 0,1,0,1) : un échange passe par un écart de deux.
    l.room.addMember('jeton-3', 'Dan', { id: 's3', emit: (() => true) as MemberSocket['emit'] }, l.now);
    expect(l.states[0]!.team.slice(0, 4)).toEqual([0, 1, 1, 0]);
    expect(l.room.setTeam(0, 1, l.now)).toBe(true); // 1 contre 3 le temps de l'échange
    expect(l.room.setTeam(1, 0, l.now)).toBe(true);
    expect(l.states[0]!.team.slice(0, 4)).toEqual([1, 0, 1, 0]);
  });

  it('au lancement, des équipes déséquilibrées sont rééquilibrées (au plus un d’écart)', () => {
    const t = setup(4, [1, 1, 1, 0]);
    // Les choix 1-1-1-0 laissent 1 contre 3 : le dernier Bleu arrivé passe Rouge.
    const team = t.states[0]!.team.slice(0, 4);
    expect(team.filter((x) => x === 0)).toHaveLength(2);
    expect(team.filter((x) => x === 1)).toHaveLength(2);
    expect(t.arena().teams.slice(0, 4)).toEqual(team);
  });

  it('une base par équipe (face à face) : coéquipiers côte à côte, lit, forge et marchand partagés', () => {
    const t = setup(4, true);
    const a = t.arena();
    expect(a.teams.slice(0, 4)).toEqual([0, 1, 0, 1]);
    expect(a.bases.slice(0, 4)).toEqual([0, 3, 0, 3]);
    expect(a.beds.slice(0, 4)).toEqual([true, true, true, true]);
    // Coéquipiers sur la même île, à plus d'un mètre l'un de l'autre.
    const p0 = a.players[0].sim;
    const p2 = a.players[2].sim;
    expect(Math.hypot(p0.x - p2.x, p0.z - p2.z)).toBeGreaterThan(1.2);
    for (const s of [0, 2] as const) {
      const sp = SKY_ISLANDS.bases![0]!.spawn.pos;
      expect(Math.hypot(a.players[s].sim.x - sp[0], a.players[s].sim.z - sp[2])).toBeLessThan(3);
    }
    // Tout le monde est au sol, sur son île (personne ne tombe).
    t.tick();
    for (let i = 0; i < 60; i++) t.tick();
    for (const s of [0, 1, 2, 3] as const) expect(Math.abs(a.players[s].sim.y - CENTER_TO_FEET)).toBeLessThan(0.1);
    // Forge partagée : elle ne produit pas deux fois plus vite pour deux joueurs.
    // Tout le monde au centre (loin des forges de base).
    for (const s of [0, 1, 2, 3] as const) t.place(s, 4 * Math.cos(s * 1.5), 4 * Math.sin(s * 1.5));
    t.tick();
    a.forges.fill(0);
    (a as unknown as { forgeT: number[] }).forgeT.fill(0);
    const every = ECONOMY.forgeEvery * TIME_SCALE;
    for (let i = 0; i < Math.round((every * 3.5) / (STEP_MS / 1000)); i++) t.tick();
    expect(a.forges[0]).toBe(3);
    expect(a.forges[3]).toBe(3);
    // Les deux coéquipiers achètent chez le même marchand.
    const m = SKY_ISLANDS.bases![0]!.merchant.pos;
    a.players[2].coins = 10;
    t.place(2, m[0] + 1, m[2]);
    expect(a.nearMerchant(a.players[2])).toBe(true);
    expect(a.buy(2, 'wool').ok).toBe(true);
  });

  it('pas de tir allié : balles, couteau, explosions et dégâts directs épargnent les coéquipiers', () => {
    const t = setup(4, true);
    const a = t.arena();
    // Alice (Rouge) tire vers l'est : Chloé (Rouge) devant elle, Bob (Bleu) derrière Chloé.
    t.place(0, 0, -6, -Math.PI / 2);
    t.place(2, 3, -6);
    t.place(1, 6, -6);
    t.place(3, -20, 20);
    t.tick();
    t.tick(only4(0, { k: KEY.fire, y: -Math.PI / 2, p: 0, w: 0 }));
    for (let i = 0; i < 5; i++) t.tick();
    expect(a.players[2].hp).toBe(100);
    // La balle a traversé la coéquipière et touché l'adversaire derrière elle.
    expect(a.players[1].hp).toBeLessThan(100);
    // Dégâts validés d'un coéquipier : refusés ; d'un adversaire : appliqués.
    t.hurt(2, 0, 50);
    expect(a.players[2].hp).toBe(100);
    expect(a.players[2].lastHitBy).toBeNull();
    t.hurt(2, 1, 30);
    expect(a.players[2].hp).toBe(70);
    // Grenade d'Alice : ni dégât ni souffle pour Chloé, Bob touché.
    t.place(2, 0, 10);
    t.place(1, 1.5, 10);
    t.tick();
    const blast = (a as unknown as { blast(o: PlayerSlot, id: number, w: number, c: number[], cfg: object, d: null): void }).blast.bind(a);
    const hpBob = a.players[1].hp;
    blast(0, 99, GRENADE.weaponId, [0.7, 1, 10], { ...GRENADE }, null);
    expect(a.players[2].hp).toBe(70);
    expect(a.players[2].sim.vy).toBeLessThanOrEqual(0);
    expect(a.players[1].hp).toBeLessThan(hpBob);
  });

  it('pas de destruction du lit de son équipe ; le lit adverse tombe pour toute l’équipe', () => {
    const t = setup(4, true);
    const a = t.arena();
    // Chloé à côté du lit de son équipe (celui d'Alice) : rien à détruire.
    t.besideBed(2, 0);
    t.tick();
    expect(t.snaps[2]!.bw!.t).toBe(-1);
    const yaw2 = a.players[2].sim.yaw;
    for (let i = 0; i < Math.round((BEDWARS.breakTime * TIME_SCALE * 1.5) / SIM_DT); i++) t.tick(only4(2, { k: KEY.use, y: yaw2 }));
    expect(a.beds.slice(0, 4)).toEqual([true, true, true, true]);
    // Pas de bloc posé dans le lit de son équipe non plus, mais à côté : oui (pas un lit adverse).
    // Chloé près du lit bleu : elle le détruit, pour Bob et Dan à la fois, en un seul événement.
    t.besideBed(2, 1);
    t.tick();
    expect(t.snaps[2]!.bw!.t).toBe(1);
    const yaw = a.players[2].sim.yaw;
    expect(t.until(() => !a.beds[1], 2, only4(2, { k: KEY.use, y: yaw }))).toBe(true);
    expect(a.beds.slice(0, 4)).toEqual([true, false, true, false]);
    expect(t.beds).toEqual([{ owner: 1, by: 2 }]);
    expect(a.players[2].coins).toBe(ECONOMY.bed);
    // Le client dessine un seul lit par base : les deux entrées bleues sont tombées.
    expect(t.snaps[0]!.bw!.a.slice(0, 4)).toEqual([1, 0, 1, 0]);
  });

  it('dernière équipe en jeu : victoire de toute l’équipe, même si l’un des siens est éliminé', () => {
    const t = setup(4, true);
    const a = t.arena();
    a.destroyBed(1, 0);
    a.destroyBed(0, 1);
    expect(a.beds.slice(0, 4)).toEqual([false, false, false, false]);
    // Alice (Rouge) meurt sans lit : éliminée ; la partie continue (Chloé reste).
    t.hurt(0, 1, 200);
    t.tick();
    expect(t.room.eliminated[0]).toBe(true);
    expect(t.room.phase).toBe('playing');
    // Bob puis Dan (Bleu) tombent sous les coups de Chloé.
    t.hurt(1, 2, 200);
    t.tick();
    expect(t.room.phase).toBe('playing');
    t.hurt(3, 2, 200);
    t.tick();
    expect(t.room.phase).toBe('matchEnd');
    const st = t.states[0]!;
    expect(st.matchEndReason).toBe('lastStanding');
    expect(st.matchWinnerTeam).toBe(0);
    expect(st.matchWinner).toBe(2);
    expect(st.teams).toBe(true);
    expect(st.scores[2]).toBe(2);
  });

  it('fin du temps : l’équipe en jeu qui a le plus d’éliminations gagne', () => {
    const t = setup(4, true);
    const a = t.arena();
    // Bleu marque deux éliminations, Rouge une.
    t.hurt(0, 1, 200);
    t.tick();
    t.hurt(2, 3, 200);
    t.tick();
    t.hurt(1, 0, 200);
    t.tick();
    expect(t.room.scores.slice(0, 4)).toEqual([1, 1, 0, 1]);
    expect(t.until(() => t.room.phase === 'matchEnd', 400)).toBe(true);
    expect(t.states[0]!.matchWinnerTeam).toBe(1);
    expect(t.states[0]!.matchEndReason).toBe('timeout');
    expect(a.teams[t.states[0]!.matchWinner as number]).toBe(1);
  });

  it('départ en cours de partie : l’équipe continue ; une équipe vide perd', () => {
    const t = setup(4, true);
    t.room.removeMember(1, t.now, 'leave');
    t.tick();
    expect(t.room.phase).toBe('playing');
    // Le lit bleu reste debout pour Dan.
    expect(t.arena().beds[3]).toBe(true);
    t.room.removeMember(3, t.now, 'leave');
    t.tick();
    expect(t.room.phase).toBe('matchEnd');
    expect(t.states[0]!.matchWinnerTeam).toBe(0);
  });

  it('chacun pour soi par défaut : aucune équipe, tir sur tout le monde', () => {
    const t = setup(3);
    const a = t.arena();
    expect(a.teams.slice(0, 3)).toEqual([-1, -1, -1]);
    expect(a.bases.slice(0, 3)).toEqual([0, 2, 4]);
    expect(t.states[0]!.teams).toBe(false);
    t.hurt(2, 0, 30);
    expect(a.players[2].hp).toBe(70);
  });
});
