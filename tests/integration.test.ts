/**
 * Tests d'intégration multijoueur : vrai serveur HTTP + Socket.IO, deux (ou
 * plus) clients connectés simultanément.
 */
import { spawnCandidates } from '@shared/sim/spawnGrid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CENTER_TO_FEET } from '@shared/constants/game';
import { getMode } from '@shared/constants/modes';
const ROUNDS_TO_WIN = getMode('classic').target;
import { WEAPONS, effectiveSpread } from '@shared/constants/weapons';
import { MAPS } from '@shared/maps';
import { rayPlayer, type Vec3 } from '@shared/sim/hitbox';
import { PhysicsWorld } from '@shared/sim/physicsWorld';
import { shotRandom, spreadDirection } from '@shared/sim/spread';
import { aimDirection } from '@shared/sim/step';
import { KEY } from '@shared/types/protocol';
import { startServer, type RunningServer } from '../server/src/index';
import type { Room } from '../server/src/rooms/Room';
import { Bot, sleep, waitFor } from './bot';

let srv: RunningServer;
let url: string;
const bots: Bot[] = [];

async function bot(token?: string): Promise<Bot> {
  const b = new Bot(url, token);
  bots.push(b);
  await b.ready();
  return b;
}

function roomOf(code: string): Room {
  const r = srv.game.rooms.get(code);
  if (!r) throw new Error('salle introuvable');
  return r;
}

/** Place les deux joueurs face à face à 6 m dans une zone dégagée. */
function placeDuel(room: Room): void {
  const arena = room.debugArena;
  arena.setRandom(() => 0); // dispersion nulle : tests déterministes
  const [a, b] = arena.players;
  Object.assign(a.sim, { x: 5, y: CENTER_TO_FEET, z: 4, vx: 0, vy: 0, vz: 0 });
  Object.assign(b.sim, { x: 5, y: CENTER_TO_FEET, z: 10, vx: 0, vy: 0, vz: 0 });
}

beforeAll(async () => {
  srv = await startServer({ port: 0, host: '127.0.0.1', logLevel: 'warn', timeScale: 0.05, clientDist: '/nonexistent' });
  url = `http://127.0.0.1:${srv.port}`;
});

afterAll(async () => {
  for (const b of bots) b.close();
  await srv.close();
});

describe('serveur HTTP', () => {
  it('répond sur /health', async () => {
    const res = await fetch(`${url}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe('ok');
  });

  it('refuse une origine WebSocket non autorisée', async () => {
    const res = await fetch(`${url}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: 'https://pirate.example.com' } });
    expect(res.status).toBe(403);
  });
});

describe('salles privées', () => {
  it('crée, rejoint jusqu’à 5 joueurs, refuse le 6e et les codes invalides', async () => {
    const a = await bot();
    const b = await bot();
    const c = await bot();
    const d = await bot();
    const e = await bot();
    const f = await bot();

    const created = await a.create('Alice');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const code = created.state.code;
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    expect(created.state.phase).toBe('lobby');
    expect(created.state.players).toHaveLength(5);

    const bad = await f.join('ABC', 'Fanny');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe('INVALID_CODE');
    const missing = await f.join('ZZZZZZ', 'Fanny');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('ROOM_NOT_FOUND');

    const joined = await b.join(code.toLowerCase(), 'Bob');
    expect(joined.ok).toBe(true);
    await waitFor(() => a.state?.players[1]?.name === 'Bob', 2000, 'Alice voit Bob');
    expect(b.state?.you).toBe(1);
    for (const [x, name] of [[c, 'Charlie'], [d, 'Dana'], [e, 'Eli']] as const) {
      const r = await x.join(code, name);
      expect(r.ok).toBe(true);
    }
    await waitFor(() => a.state?.players.filter(Boolean).length === 5, 2000, 'Alice voit les 5 joueurs');
    expect([c.state?.you, d.state?.you, e.state?.you]).toEqual([2, 3, 4]);
    expect(e.state?.players.map((p) => p?.name)).toEqual(['Alice', 'Bob', 'Charlie', 'Dana', 'Eli']);

    const full = await f.join(code, 'Fanny');
    expect(full.ok).toBe(false);
    if (!full.ok) expect(full.code).toBe('ROOM_FULL');

    const again = await a.create('Alice');
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('ALREADY_IN_ROOM');

    // Isolation : une autre salle ne reçoit pas les événements de la première.
    const other = await f.create('Fanny');
    expect(other.ok).toBe(true);
    const before = f.stateCount;
    a.setReady(true);
    await waitFor(() => e.state?.players[0]?.ready === true, 2000, 'prêt diffusé');
    expect(f.stateCount).toBe(before);
    expect(f.state?.players[1]).toBeNull();

    for (const x of [a, b, c, d, e, f]) x.close();
  });
});

describe('match complet', () => {
  it('joue un match jusqu’à la victoire, puis une revanche, une déconnexion et un abandon', async () => {
    const a = await bot();
    const b = await bot();
    const created = await a.create('Alice');
    if (!created.ok) throw new Error('création');
    const code = created.state.code;
    await b.join(code, 'Bob');
    a.input = { k: 0, y: Math.PI, p: 0, w: 1 };
    b.input = { k: 0, y: 0, p: 0, w: 1 };
    a.startInputs();
    b.startInputs();
    a.setReady(true);
    b.setReady(true);
    await waitFor(() => a.state?.phase === 'countdown', 2000, 'compte à rebours');
    const room = roomOf(code);

    // ---- Manche 1 : Alice élimine Bob
    await waitFor(() => a.state?.phase === 'playing' && a.state.round === 1, 3000, 'manche 1');
    placeDuel(room);
    a.input = { ...a.input, k: KEY.fire };
    await waitFor(() => a.state?.scores[0] === 1, 5000, 'Alice gagne la manche 1');
    expect(a.state?.lastRoundReason).toBe('kill');
    expect(a.hits.some((h) => h.kind === 'dealt' && h.killed)).toBe(true);
    expect(b.hits.some((h) => h.kind === 'taken')).toBe(true);
    expect(b.shotsSeen.length).toBeGreaterThan(0);
    expect(a.feed.at(-1)?.victim).toBe(1);
    a.input = { ...a.input, k: 0 };

    // ---- Manche 2 : mort subite à la fin du temps réglementaire
    await waitFor(() => a.state?.phase === 'playing' && a.state.round === 2, 3000, 'manche 2');
    placeDuel(room);
    await waitFor(() => a.state?.phase === 'sudden', 8000, 'mort subite');
    a.input = { ...a.input, k: KEY.fire };
    await waitFor(() => a.state?.scores[0] === 2, 4000, 'Alice gagne en mort subite');
    expect(a.state?.lastRoundReason).toBe('suddenDeath');
    const last = a.hits.filter((h) => h.kind === 'dealt').at(-1)!;
    expect(last.killed).toBe(true);
    a.input = { ...a.input, k: 0 };

    // ---- Manche 3 : Bob élimine Alice
    await waitFor(() => a.state?.phase === 'playing' && a.state.round === 3, 3000, 'manche 3');
    placeDuel(room);
    b.input = { ...b.input, k: KEY.fire };
    await waitFor(() => a.state?.scores[1] === 1, 5000, 'Bob gagne la manche 3');
    b.input = { ...b.input, k: 0 };

    // ---- Manches suivantes : Alice gagne jusqu'à la victoire
    // Scores d’Alice attendus : 3, 4, 5
    for (let round = 4; round <= 6; round++) {
      await waitFor(() => a.state?.phase === 'playing' && a.state.round === round, 3000, `manche ${round}`);
      placeDuel(room);
      a.input = { ...a.input, k: KEY.fire };
      await waitFor(() => (a.state?.scores[0] ?? 0) === round - 1 || a.state?.phase === 'matchEnd', 5000, `victoire manche ${round}`);
      a.input = { ...a.input, k: 0 };
    }
    await waitFor(() => a.state?.phase === 'matchEnd', 3000, 'fin du match');
    expect(a.state?.matchWinner).toBe(0);
    expect(a.state?.scores?.slice(0, 2)).toEqual([ROUNDS_TO_WIN, 1]);
    expect(b.state?.matchWinner).toBe(0);
    expect(b.state?.matchEndReason).toBe('score');

    // ---- Revanche sans recréer la salle
    a.rematch();
    await waitFor(() => b.state?.players[0]?.wantsRematch === true, 2000, 'vote revanche');
    expect(b.state?.phase).toBe('matchEnd');
    b.rematch();
    await waitFor(() => a.state?.phase === 'countdown' && a.state.round === 1, 2000, 'revanche lancée');
    expect(a.state?.scores?.slice(0, 2)).toEqual([0, 0]);
    expect(a.state?.code).toBe(code);
    await waitFor(() => a.state?.phase === 'playing', 3000, 'revanche en jeu');

    // ---- Déconnexion et reconnexion avec le jeton de session
    const tokenB = b.token;
    b.close();
    await waitFor(() => (a.state?.pausedUntil ?? 0) > 0, 2000, 'pause sur déconnexion');
    expect(a.state?.players[1]?.connected).toBe(false);
    const b2 = await bot(tokenB);
    await waitFor(() => a.state?.pausedUntil === 0 && a.state.players[1]?.connected === true, 2000, 'reprise');
    await waitFor(() => b2.state?.code === code, 2000, 'Bob récupère sa salle');
    expect(b2.state?.you).toBe(1);

    // ---- Connexion multiple avec la même session : l'ancienne est remplacée
    const b3 = await bot(tokenB);
    await waitFor(() => b2.replaced, 2000, 'ancienne connexion remplacée');
    await waitFor(() => b3.state?.code === code, 2000, 'nouvelle connexion rattachée');

    // ---- Abandon : Bob quitte, Alice gagne par forfait
    const left = await b3.leave();
    expect(left.ok).toBe(true);
    await waitFor(() => a.state?.phase === 'matchEnd', 2000, 'forfait');
    expect(a.state?.matchEndReason).toBe('forfeit');
    expect(a.state?.matchWinner).toBe(0);
    expect(a.state?.players[1]).toBeNull();

    // Un nouveau joueur peut rejoindre la salle libérée
    const c = await bot();
    const joined = await c.join(code, 'Chloé');
    expect(joined.ok).toBe(true);
    await waitFor(() => a.state?.phase === 'lobby' && a.state.players[1]?.name === 'Chloé', 2000, 'retour au salon');
    a.close();
    c.close();
  }, 90_000);
});

describe('anti-triche', () => {
  it('borne la vitesse de simulation et la cadence de tir', async () => {
    const a = await bot();
    const b = await bot();
    const created = await a.create('Rapide');
    if (!created.ok) throw new Error('création');
    await b.join(created.state.code, 'Cible');
    a.setReady(true);
    b.setReady(true);
    await waitFor(() => a.state?.phase === 'playing', 3000, 'en jeu');
    const room = roomOf(created.state.code);
    const sim = room.debugArena.players[0].sim;
    Object.assign(sim, { x: 5, y: CENTER_TO_FEET, z: 4 });
    await sleep(120);
    const start = { x: sim.x, z: sim.z };
    // Envoi massif de 30 paquets de 8 entrées de sprint en une fois (≈ 4 s de jeu).
    let seq = 10_000;
    for (let i = 0; i < 30; i++) {
      const cmds = [];
      for (let j = 0; j < 8; j++) cmds.push({ s: seq++, k: KEY.forward | KEY.sprint, y: Math.PI, p: 0, w: 1 });
      a.socket.emit('input', cmds);
    }
    await sleep(300);
    const dist = Math.hypot(sim.x - start.x, sim.z - start.z);
    // Budget : rafale de 20 pas + 60 pas/s ≈ 38 pas max => ~5.3 m au sprint
    expect(dist).toBeLessThan(6.5);

    // Cadence : 60 pressions de gâchette en 1 s avec le pistolet
    Object.assign(room.debugArena.players[0].sim, { x: 5, y: CENTER_TO_FEET, z: 4 });
    Object.assign(room.debugArena.players[1].sim, { x: 5, y: CENTER_TO_FEET, z: 20 });
    // Changement d'arme puis attente de la sortie de l'arme
    for (let i = 0; i < 40; i++) {
      a.socket.emit('input', [{ s: seq++, k: 0, y: Math.PI, p: 0.3, w: 0 }]);
      await sleep(16);
    }
    const before = b.shotsSeen.length;
    for (let i = 0; i < 60; i++) {
      a.socket.emit('input', [{ s: seq++, k: i % 2 === 0 ? KEY.fire : 0, y: Math.PI, p: 0.3, w: 0 }]);
      await sleep(16);
    }
    await sleep(150);
    const shots = b.shotsSeen.length - before;
    expect(shots).toBeGreaterThan(0);
    expect(shots).toBeLessThanOrEqual(7); // 330 coups/min => 5,5 tirs/s
    a.close();
    b.close();
  }, 30_000);
});

describe('prédiction des tirs', () => {
  it('le client calcule exactement les mêmes plombs que le serveur', async () => {
    const a = await bot();
    const b = await bot();
    const created = await a.create('Tireur');
    if (!created.ok) throw new Error('création');
    await b.join(created.state.code, 'Cible');
    a.setReady(true);
    b.setReady(true);
    await waitFor(() => a.state?.phase === 'playing', 3000, 'en jeu');
    const arena = roomOf(created.state.code).debugArena; // pas de setRandom : dispersion réelle
    const [pa, pb] = arena.players;
    Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: 4, vx: 0, vy: 0, vz: 0 });
    Object.assign(pb.sim, { x: 5.3, y: CENTER_TO_FEET, z: 12, vx: 0, vy: 0, vz: 0 });
    const shotgun = WEAPONS.findIndex((w) => w.id === 'shotgun');
    let seq = 0;
    for (let i = 0; i < 40; i++) {
      a.socket.emit('input', [{ s: seq++, k: 0, y: Math.PI, p: 0, w: shotgun }]);
      b.socket.emit('input', [{ s: i, k: 0, y: 0, p: 0, w: 1 }]);
      await sleep(16);
    }
    const fireSeq = seq++;
    const before = b.shotsSeen.length;
    a.socket.emit('input', [{ s: fireSeq, k: KEY.fire, y: Math.PI, p: 0, w: shotgun }]);
    await waitFor(() => b.shotsSeen.length > before, 2000, 'tir reçu');
    const shot = b.shotsSeen.at(-1)!;

    // Calcul « client » : uniquement avec le code partagé et le numéro d'entrée.
    const world = new PhysicsWorld(MAPS['toy-factory']!);
    const w = WEAPONS[shotgun]!;
    const origin = shot.origin as Vec3;
    const target: Vec3 = [pb.sim.x, pb.sim.y, pb.sim.z];
    const rand = shotRandom(fireSeq);
    const spread = effectiveSpread(w, false, 0, true);
    const aim = aimDirection(Math.PI, 0) as Vec3;
    expect(shot.ends.length).toBe(w.pellets);
    let hits = 0;
    for (let i = 0; i < w.pellets; i++) {
      const dir = spreadDirection(aim, spread, rand);
      const wall = world.raycast(origin, dir, w.rangeMax);
      const maxD = wall ? wall.dist : w.rangeMax;
      const ph = rayPlayer(origin, dir, maxD, target);
      const d = ph ? ph.dist : maxD;
      const end = [origin[0] + dir[0] * d, origin[1] + dir[1] * d, origin[2] + dir[2] * d];
      for (let c = 0; c < 3; c++) expect(shot.ends[i]![c]).toBeCloseTo(end[c]!, 3);
      expect(shot.hits[i]).toBe(!!ph);
      if (ph) hits++;
    }
    // Le cas est significatif : certains plombs touchent, d'autres non.
    expect(hits).toBeGreaterThan(0);
    expect(hits).toBeLessThan(w.pellets);
    world.dispose();
    a.close();
    b.close();
  }, 30_000);
});

describe('choix de la classe', () => {
  it('change la classe dans le salon uniquement, et la transmet à la simulation', async () => {
    const a = await bot();
    const b = await bot();
    const created = await a.create('Furtif');
    if (!created.ok) throw new Error('création');
    const code = created.state.code;
    await b.join(code, 'Toubib');
    expect(a.state?.players[0]?.cls).toBe('action');
    a.socket.emit('room:class', { cls: 'stealth' });
    b.socket.emit('room:class', { cls: 'support' });
    await waitFor(() => a.state?.players[0]?.cls === 'stealth' && a.state.players[1]?.cls === 'support', 2000, 'classes');
    // Valeurs invalides ignorées
    a.socket.emit('room:class', { cls: 'ninja' } as never);
    a.socket.emit('room:class', null as never);
    await sleep(150);
    expect(b.state?.players[0]?.cls).toBe('stealth');
    a.setReady(true);
    b.setReady(true);
    await waitFor(() => a.state?.phase === 'countdown', 3000, 'compte à rebours');
    const arena = roomOf(code).debugArena;
    expect(arena.players[0].cls).toBe('stealth');
    expect(arena.players[1].cls).toBe('support');
    // Plus de changement pendant le match
    a.socket.emit('room:class', { cls: 'action' });
    await sleep(150);
    expect(arena.players[0].cls).toBe('stealth');
    expect(a.state?.players[0]?.cls).toBe('stealth');
    // L'instantané transmet l'atout et les grenades au joueur concerné uniquement
    await waitFor(() => a.lastSnap?.gear?.c === 0 && b.lastSnap?.gear?.c === 1, 2000, 'équipement');
    expect(a.lastSnap?.gear?.g).toBe(1);
    expect(a.lastSnap?.mk.length).toBe(4);
    a.close();
    b.close();
  }, 30_000);
});

describe('Bedwars en équipes (réseau)', () => {
  it('format et équipe choisis par messages, valeurs invalides ignorées, refus hors du salon', async () => {
    const a = await bot();
    const b = await bot();
    const created = await a.create('Rouge');
    if (!created.ok) throw new Error('création');
    const code = created.state.code;
    await b.join(code, 'Bleu');
    a.socket.emit('room:mode', { mode: 'bedwars' });
    await waitFor(() => a.state?.mode === 'bedwars', 2000, 'mode');
    expect(a.state?.teams).toBe(false);
    b.socket.emit('room:teams', { on: true });
    await waitFor(() => a.state?.teams === true, 2000, 'format');
    expect(a.state?.team.slice(0, 2)).toEqual([0, 1]);
    // Charges utiles invalides : rien ne change.
    a.socket.emit('room:teams', { on: 'oui' } as never);
    a.socket.emit('room:teams', null as never);
    a.socket.emit('room:team', { team: 'bleu' } as never);
    a.socket.emit('room:team', { team: 1.5 } as never);
    a.socket.emit('room:team', { team: 7 } as never);
    await sleep(150);
    expect(b.state?.teams).toBe(true);
    expect(b.state?.team.slice(0, 2)).toEqual([0, 1]);
    // Changement valide (1 contre 1 -> 0 contre 2 : écart de deux permis, corrigé au lancement).
    a.socket.emit('room:team', { team: 1 });
    await waitFor(() => b.state?.team[0] === 1, 2000, 'équipe');
    // Laisse se recharger la limite anti-flood des messages de salon.
    await sleep(2200);
    a.setReady(true);
    b.setReady(true);
    await waitFor(() => a.state?.phase === 'countdown', 3000, 'compte à rebours');
    // Rééquilibré au lancement : un de chaque côté.
    expect([...(a.state?.team.slice(0, 2) ?? [])].sort()).toEqual([0, 1]);
    const arena = roomOf(code).debugArena;
    expect(arena.teams.slice(0, 2)).toEqual(a.state!.team.slice(0, 2));
    // Plus de changement pendant le match.
    const before = a.state!.team.slice(0, 2);
    a.socket.emit('room:team', { team: before[1]! });
    a.socket.emit('room:teams', { on: false });
    await sleep(150);
    expect(a.state?.team.slice(0, 2)).toEqual(before);
    expect(a.state?.teams).toBe(true);
    a.close();
    b.close();
  }, 30_000);
});

describe("choix de l'arène", () => {
  it('change la carte dans le salon, refuse les cartes inconnues et pendant un match', async () => {
    const a = await bot();
    const b = await bot();
    const created = await a.create('Cartographe');
    if (!created.ok) throw new Error('création');
    const code = created.state.code;
    await b.join(code, 'Invité');
    expect(a.state?.mapId).toBe('toy-factory');

    b.setReady(true);
    await waitFor(() => a.state?.players[1]?.ready === true, 2000, 'B prêt');
    a.socket.emit('room:map', { mapId: 'space-base' });
    await waitFor(() => a.state?.mapId === 'space-base' && b.state?.mapId === 'space-base', 2000, 'carte changée');
    // Changer de carte annule les « prêt » et prévient l'adversaire.
    expect(a.state?.players[1]?.ready).toBe(false);
    await waitFor(() => b.notices.some((n) => n.includes('Base spatiale')), 2000, 'notification');

    // Cartes inconnues ou messages invalides : ignorés.
    a.socket.emit('room:map', { mapId: 'inexistante' });
    a.socket.emit('room:map', { mapId: 42 } as never);
    a.socket.emit('room:map', null as never);
    await sleep(200);
    expect(a.state?.mapId).toBe('space-base');

    // Le match se joue bien sur la carte choisie (apparitions de la base spatiale).
    a.setReady(true);
    b.setReady(true);
    await waitFor(() => a.state?.phase === 'countdown', 3000, 'compte à rebours');
    const arena = roomOf(code).debugArena;
    expect(arena.map.id).toBe('space-base');
    // Apparitions tirées au sort parmi les points au sol de la base spatiale.
    const cands = spawnCandidates(MAPS['space-base']!);
    for (const p of [arena.players[0].sim, arena.players[1].sim]) {
      const d = Math.min(...cands.map((c) => Math.hypot(p.x - c[0], p.z - c[2])));
      expect(d).toBeLessThan(0.1);
    }

    // Pendant un match, la carte ne peut plus changer.
    b.socket.emit('room:map', { mapId: 'mini-city' });
    await sleep(200);
    expect(a.state?.mapId).toBe('space-base');
    // Retour au salon refusé tant que le match n'est pas terminé.
    b.socket.emit('room:lobby');
    await sleep(200);
    expect(a.state?.phase).not.toBe('lobby');

    // Fin de match (forcée) : « MODE / ARÈNE » ramène les deux joueurs au salon.
    (roomOf(code) as unknown as { endMatch(w: number, r: string, t: number): void }).endMatch(0, 'score', Date.now());
    await waitFor(() => a.state?.phase === 'matchEnd' && b.state?.phase === 'matchEnd', 2000, 'fin de match');
    b.socket.emit('room:lobby');
    await waitFor(() => a.state?.phase === 'lobby' && b.state?.phase === 'lobby', 2000, 'retour au salon');
    await waitFor(() => a.notices.some((n) => n.includes('revenu au salon')), 2000, 'notification retour');
    expect(a.state?.scores?.slice(0, 2)).toEqual([0, 0]);
    expect(a.state?.players[0]?.ready).toBe(false);
    expect(a.state?.players[1]?.ready).toBe(false);
    a.socket.emit('room:map', { mapId: 'desert-arena' });
    await waitFor(() => b.state?.mapId === 'desert-arena', 2000, 'nouvelle arène après le match');
    a.close();
    b.close();
  }, 30_000);
});
