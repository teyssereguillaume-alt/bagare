/**
 * Mode Bedwars, étape 1 : l'Archipel (îles au-dessus du vide), un lit par
 * joueur, destruction en maintenant F 2 s, réapparition tant que le lit est
 * debout, élimination définitive ensuite, chute dans le vide créditée au
 * dernier attaquant, destruction de tous les lits à la fin du temps.
 * Étape 2 : pièces (forges, forge centrale, récompenses), marchand et boutique,
 * armure, achats perdus à la mort.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { BEDWARS, ECONOMY, SHOP_ITEMS, VOID_WEAPON, baseLayout } from '@shared/constants/bedwars';
import { DEFAULT_CLASS, effectiveClass } from '@shared/constants/classes';
import { WEAPONS } from '@shared/constants/weapons';
import { CENTER_TO_FEET, EYE_HEIGHT, SIM_DT } from '@shared/constants/game';
import { getMode } from '@shared/constants/modes';
import { MAPS, getMap } from '@shared/maps';
import { SKY_ISLANDS } from '@shared/maps/skyIslands';
import { PhysicsWorld, initPhysics } from '@shared/sim/physicsWorld';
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

/** Salle de test : `n` joueurs connectés, mode Bedwars, match lancé (durées accélérées). */
function setup(n = 2) {
  let now = 100_000;
  const room = new Room('BEDS01', 'toy-factory', now, TIME_SCALE);
  const slots = [0, 1, 2, 3, 4].slice(0, n) as PlayerSlot[];
  const states: (RoomStateDTO | null)[] = slots.map(() => null);
  const snaps: (Snapshot | null)[] = slots.map(() => null);
  const beds: BedEvent[] = [];
  const feed: KillFeedEvent[] = [];
  for (const slot of slots) {
    room.addMember(`jeton-${slot}`, NAMES[slot]!, {
      id: `s${slot}`,
      emit: ((ev: string, payload: unknown) => {
        if (ev === 'room:state') states[slot] = payload as RoomStateDTO;
        if (ev === 'snap') snaps[slot] = payload as Snapshot;
        if (slot === 0 && ev === 'bed') beds.push(payload as BedEvent);
        if (slot === 0 && ev === 'feed') feed.push(payload as KillFeedEvent);
        return true;
      }) as MemberSocket['emit'],
    }, now);
  }
  const arena = () => room.debugArena;
  expect(room.setMode(0, 'bedwars', now)).toBe(true);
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
  return { room, arena, states, snaps, beds, feed, tick, until, place, besideBed, hurt, slots, get now() { return now; } };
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
    expect(cands.length).toBeGreaterThan(20);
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

  it('catalogue : 8 articles, prix positifs, armes débloquées valides', () => {
    expect(SHOP_ITEMS).toHaveLength(8);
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
