// Test navigateur des parties à plusieurs : quatre navigateurs Chromium jouent
// sur un vrai serveur (Alice, Bob, Charlie, David).
// - Salon à 4 : grille des joueurs, Chasse (2 joueurs max) grisée.
// - Classique à 4 : tableau des scores à 4, adversaires affichés, une
//   élimination ne termine pas la manche, fil des éliminations chez les autres.
// - David ferme son onglet : pause pour tous ; l'expiration du délai de
//   reconnexion (30 s) est déclenchée côté serveur pour ne pas l'attendre,
//   puis le match reprend à trois sans lui.
// - Fin de match : classement à trois et scène de victoire.
// - Cache-cache à 3 : un chercheur contre deux joueurs cachés, deux ondes,
//   un joueur trouvé (la manche continue), le survivant marque 1 point.
// Les joueurs sont placés face à face côté serveur pour que les tirs (réels,
// à la souris) visent sans chercher ; les échéances sont avancées côté serveur.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:multi
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { eyePosition } from '../server/src/game/Combat';
import { CENTER_TO_FEET } from '@shared/constants/game';
import { getMode } from '@shared/constants/modes';
import { disguiseToWorld } from '@shared/sim/disguise';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.argv[2] ?? 'e2e-screenshots';
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: boolean[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '✔' : '✘'} ${label}${detail ? ` (${detail})` : ''}`);
};

const srv = await startServer({ port: 0, host: '127.0.0.1', logLevel: 'warn' });
const base = `http://127.0.0.1:${srv.port}`;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
type P = { p: any; ctx: any; errs: string[]; name: string };
const W = 960;
const H = 540;
const mk = async (name: string): Promise<P> => {
  const ctx = await browser.newContext({ viewport: { width: W, height: H } });
  const p = await ctx.newPage();
  const errs: string[] = [];
  p.on('pageerror', (e: Error) => errs.push(e.message));
  return { p, ctx, errs, name };
};
const info = (P: P) => P.p.evaluate(() => (window as any).__duelzone.info());
const text = async (P: P, sel: string) => ((await P.p.locator(sel).first().textContent().catch(() => '')) ?? '').trim();
const count = (P: P, sel: string) => P.p.evaluate((s: string) => document.querySelectorAll(s).length, sel);
async function until<T>(fn: () => Promise<T> | T, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  return null;
}

let exitCode = 0;
try {
  const A = await mk('Alice');
  const B = await mk('Bob');
  const C = await mk('Charlie');
  const D = await mk('David');
  const all = [A, B, C, D];
  for (const P of all) {
    await P.p.goto(base);
    await P.p.waitForSelector('#boot', { state: 'detached', timeout: 90000 });
  }
  await A.p.getByRole('button', { name: 'CRÉER UNE SALLE' }).first().click();
  await A.p.locator('.dialog input[type=text]').fill('Alice');
  await A.p.getByRole('button', { name: 'CRÉER', exact: true }).click();
  await A.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const code = (await A.p.locator('.lobby .code').textContent())!.trim();
  for (const P of [B, C, D]) {
    await P.p.getByRole('button', { name: 'REJOINDRE UNE SALLE' }).click();
    await P.p.locator('.code-input').fill(code);
    await P.p.locator('.dialog input[type=text]').nth(1).fill(P.name);
    await P.p.getByRole('button', { name: 'REJOINDRE', exact: true }).click();
    await P.p.waitForSelector('.lobby .code', { timeout: 10000 });
  }
  const room = srv.game.rooms.get(code)!;

  // ------------------------------------------------------------ Salon à 4
  const lobby4 = await until(async () => ((await count(A, '.lobby-players.multi .pcard:not(.empty)')) === 4 ? true : null), 5000);
  const huntLocked = await A.p.evaluate(() => {
    const c = document.querySelector('.mode-card.mode-hunt') as HTMLButtonElement | null;
    return !!c && c.disabled && c.classList.contains('locked');
  });
  const hintA = await text(A, '.lobby .hint, .lobby p.muted');
  await A.p.screenshot({ path: `${SHOTS}/40-salon-4-joueurs.png` });
  check('Salon : quatre joueurs dans la même salle (grille), Chasse grisée', !!lobby4 && huntLocked && room.memberCount === 4, hintA);
  check('Le mode par défaut (Classique) accepte 5 joueurs', getMode(room.mode).maxPlayers === 5);

  // ------------------------------------------------------------ Classique à 4
  for (const P of all) await P.p.getByRole('button', { name: 'PRÊT !' }).click();
  await until(() => room.phase === 'countdown', 10000);
  for (const P of all) await P.p.mouse.click(W / 2, H / 2);
  await until(() => room.phase === 'playing', 10000);
  const arena = room.debugArena;
  const [pa, pb, pc, pd] = arena.players;
  const seen = await until(async () => {
    const i = await info(A);
    return i.visibleAvatars?.length === 3 && i.foes.every((f: any) => f.pos) ? i : null;
  }, 8000);
  const boxes = await count(A, '.hud-top.multi .score-side .score-box');
  check('Match à 4 : chacun voit ses trois adversaires', !!seen && JSON.stringify(seen.participants) === '[0,1,2,3]' && JSON.stringify(seen.visibleAvatars) === '[1,2,3]', JSON.stringify(seen?.visibleAvatars));
  check('Tableau des scores à 4 cases', boxes === 4, `${boxes} cases`);
  await A.p.screenshot({ path: `${SHOTS}/41-match-4-joueurs.png` });

  /**
   * A élimine `victim` : A en (5, 7), la victime 5 m devant lui dans la direction
   * où il regarde, les autres à l'écart ; tir visé (clic droit), recommencé si la
   * dispersion le fait rater (comme dans test:modes).
   */
  const killBy = async (victim: typeof pb): Promise<boolean> => {
    const { yaw } = await info(A);
    for (let attempt = 0; attempt < 6; attempt++) {
      for (const p of [pb, pc, pd]) if (p !== victim && p.sim.alive) Object.assign(p.sim, { x: -15 + p.slot * 3, y: CENTER_TO_FEET, z: -15, vx: 0, vz: 0 });
      pa.hp = 100;
      Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: 7, vx: 0, vy: 0, vz: 0 });
      Object.assign(victim.sim, { x: 5 - Math.sin(yaw) * 5, y: CENTER_TO_FEET, z: 7 - Math.cos(yaw) * 5, vx: 0, vy: 0, vz: 0 });
      victim.hp = 1;
      await A.p.evaluate(() => (window as any).__duelzone.look(0));
      await A.p.mouse.down({ button: 'right' });
      await sleep(1300);
      await A.p.mouse.down();
      await sleep(60);
      await A.p.mouse.up();
      const dead = await until(() => !victim.sim.alive, 2500);
      await A.p.mouse.up({ button: 'right' });
      if (dead) return true;
    }
    return false;
  };
  const bDown = await killBy(pb);
  const feedC = await until(async () => {
    const t = await text(C, '.kf');
    return t.includes('Alice') && t.includes('Bob') ? t : null;
  }, 3000);
  // « Attends la fin de la manche » au centre, puis dans le bandeau du spectateur.
  const koB = await until(async () => {
    const t = await text(B, '.center-msg');
    const sp = await text(B, '.spectate');
    return t.includes('fin de la manche') ? t : sp.includes('manche suivante') ? sp : null;
  }, 3000);
  await C.p.screenshot({ path: `${SHOTS}/42-fil-eliminations.png` });
  check('A élimine B : la manche continue (3 joueurs debout)', !!bDown && room.phase === 'playing' && pc.sim.alive && pd.sim.alive);
  check('Fil des éliminations chez C ; B attend la fin de la manche', !!feedC && !!koB, `${feedC} • ${koB}`);

  // ------------------------------------------------------------ B, KO, suit un autre joueur
  const camNear = async (slot: number) => {
    const i = await info(B);
    const p = arena.players[slot]!.sim;
    const [cx, cy, cz] = i.camPos as number[];
    return { i, d: Math.hypot(cx! - p.x, cz! - p.z), above: cy! - (p.y - CENTER_TO_FEET) };
  };
  const followA = await until(async () => {
    const c = await camNear(0);
    const banner = await text(B, '.spectate');
    return c.i.spectating === 0 && c.d < 6 && c.above > 0.8 && banner.includes('Alice') ? { ...c, banner } : null;
  }, 4000);
  await sleep(2000); // le « K.O. » central s'efface
  await B.p.screenshot({ path: `${SHOTS}/42b-spectateur-suit-alice.png` });
  check(
    'B, éliminé, suit à la 3ᵉ personne celui qui l’a éliminé (A)',
    !!followA && JSON.stringify(followA.i.spectateCandidates) === '[0,2,3]',
    followA ? `caméra à ${followA.d.toFixed(1)} m de A • ${followA.banner}` : 'pas de caméra spectateur',
  );
  await B.p.keyboard.down('Space');
  await sleep(120);
  await B.p.keyboard.up('Space');
  const followC = await until(async () => {
    const c = await camNear(2);
    const banner = await text(B, '.spectate');
    return c.i.spectating === 2 && c.d < 6 && banner.includes('Charlie') ? { ...c, banner } : null;
  }, 3000);
  await B.p.mouse.down();
  await sleep(80);
  await B.p.mouse.up();
  const followD = await until(async () => ((await info(B)).spectating === 3 ? true : null), 3000);
  await B.p.screenshot({ path: `${SHOTS}/42c-spectateur-joueur-suivant.png` });
  check('Espace puis clic : B passe au joueur suivant (C, puis D)', !!followC && !!followD, followC?.banner ?? '');

  // ------------------------------------------------------------ Départ de D
  await D.ctx.close();
  const paused = await until(async () => {
    const t = await text(A, '.notice');
    return room.pausedUntil > 0 && t.includes('David') ? t : null;
  }, 5000);
  await A.p.screenshot({ path: `${SHOTS}/43-pause-deconnexion.png` });
  check('D ferme son onglet : partie en pause pour tous', !!paused, paused ?? '');
  room.removeMember(3, Date.now(), 'timeout'); // délai de reconnexion écoulé
  const resumed = await until(async () => {
    const i = await info(A);
    return room.pausedUntil === 0 && i.participants.length === 3 && !i.visibleAvatars.includes(3) ? i : null;
  }, 5000);
  const boxes3 = await until(async () => ((await count(A, '.hud-top.multi .score-side .score-box')) === 3 ? true : null), 3000);
  check('Délai écoulé : D retiré, le match reprend à trois', !!resumed && room.phase === 'playing' && JSON.stringify(room.participants) === '[0,1,2]' && !!boxes3);
  await until(() => room.frozenUntil < Date.now() - 200, 6000);

  // ------------------------------------------------------------ Fin de match à 3
  const target = getMode(room.mode).target;
  room.scores[0] = target - 1;
  room.scores[2] = 2;
  await killBy(pc);
  const ended = await until(() => room.phase === 'matchEnd', 4000);
  const verdictA = await until(async () => {
    const t = await text(A, '.results .verdict');
    return t ? t : null;
  }, 4000);
  const verdictB = await text(B, '.results .verdict');
  const ranking = await B.p.locator('.ranking .rank-row').allTextContents();
  const scene = await until(async () => {
    const i = await info(A);
    return i.visibleAvatars.length === 3 ? i : null;
  }, 3000);
  await sleep(800);
  await B.p.screenshot({ path: `${SHOTS}/44-classement-3-joueurs.png` });
  check('C éliminé : A gagne la manche et le match', !!ended && room.matchWinner === 0, `${room.phase} ${room.matchWinner}`);
  check('Écrans de fin : VICTOIRE chez A, DÉFAITE chez B', (verdictA ?? '').includes('VICTOIRE') && verdictB.includes('DÉFAITE'), `${verdictA} / ${verdictB}`);
  check(
    'Classement à trois lignes, dans l’ordre des scores',
    ranking.length === 3 && ranking[0]!.includes('Alice') && ranking[1]!.includes('Charlie') && ranking[2]!.includes('Bob'),
    ranking.join(' | '),
  );
  check('Scène de victoire avec les trois personnages', !!scene);

  // ------------------------------------------------------------ Cache-cache à 3
  room.seekRandom = () => 0; // A cherche en premier
  await A.p.getByRole('button', { name: 'MODE / ARÈNE' }).click();
  await until(() => room.phase === 'lobby', 5000);
  await A.p.locator('.mode-card', { hasText: 'Cache-cache' }).click();
  await until(() => room.mode === 'hideseek', 5000);
  for (const P of [A, B, C]) {
    await P.p.waitForSelector('.lobby:not(.hidden)', { timeout: 5000 });
    await P.p.getByRole('button', { name: 'PRÊT !' }).click();
  }
  await until(() => room.phase === 'countdown', 10000);
  for (const P of [A, B, C]) await P.p.mouse.click(W / 2, H / 2);
  await until(() => room.phase === 'playing', 10000);
  const hs = () => arena.hideSeek!;
  const blind = await until(async () => {
    const t = await text(A, '.blindfold');
    return t.includes('2 autres joueurs') ? t : null;
  }, 4000);
  const tp = await until(async () => {
    const [b, c] = [await info(B), await info(C)];
    return b.thirdPerson && c.thirdPerson ? true : null;
  }, 4000);
  await A.p.screenshot({ path: `${SHOTS}/45-cache-3-yeux-bandes.png` });
  check('Cache-cache à 3 : A cherche, yeux bandés pendant que les deux autres se cachent', hs().seeker === 0 && !!blind, blind ?? '');
  check('B et C déguisés (vue à la 3ᵉ personne), chacun son objet', !!tp && hs().disguise[1]! >= 0 && hs().disguise[2]! >= 0);

  room.phaseEndsAt = 1; // fin de la cachette
  await until(() => hs().step === 'seek', 3000);
  Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: 7, vx: 0, vy: 0, vz: 0 });
  Object.assign(pb.sim, { x: 5, y: CENTER_TO_FEET, z: 2, vx: 0, vy: 0, vz: 0 });
  Object.assign(pc.sim, { x: 12, y: CENTER_TO_FEET, z: 9, vx: 0, vy: 0, vz: 0 });
  await A.p.evaluate(() => (window as any).__duelzone.look(-0.05, Math.PI));
  await sleep(500);
  hs().nextHint = 1; // indice immédiat
  const waved = await until(async () => {
    const i = await info(A);
    const arrows = await count(A, '.hint-arrows:not(.hidden) .hint-arrow');
    return i.lastHintDirs?.length === 2 && arrows === 2 ? { i, arrows } : null;
  }, 3000);
  const noticeHint = await text(A, '.notice');
  await A.p.screenshot({ path: `${SHOTS}/46-cache-deux-ondes.png` });
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const want = [pb, pc].map((p) => Math.atan2(-(p.sim.x - pa.sim.x), -(p.sim.z - pa.sim.z)));
  const dirsOk = !!waved && want.every((w) => waved.i.lastHintDirs.some((d: number) => Math.abs(wrap(d - w)) < 0.05));
  check('Onde : deux directions pour le chercheur, deux flèches autour du viseur', dirsOk && waved!.arrows === 2 && noticeHint.includes('2 ondes'), `${JSON.stringify(waved?.i.lastHintDirs)} • ${noticeHint}`);

  // A tire sur l'objet de B.
  pb.hp = 1;
  const def = arena.disguises[hs().disguise[1]!]!;
  const eye = eyePosition(pa.sim);
  const tgt = disguiseToWorld([pb.sim.x, pb.sim.y - CENTER_TO_FEET, pb.sim.z], pb.sim.yaw, def.parts[0]!.c);
  const d = [tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]];
  await A.p.keyboard.press('Digit2');
  await sleep(600);
  await A.p.evaluate(([pt, yw]: number[]) => (window as any).__duelzone.look(pt, yw), [Math.atan2(d[1]!, Math.hypot(d[0]!, d[2]!)), Math.atan2(-d[0]!, -d[2]!)]);
  await sleep(200);
  await A.p.mouse.down();
  await sleep(80);
  await A.p.mouse.up();
  const foundB = await until(() => (!pb.sim.alive ? true : null), 3000);
  const centerB = await until(async () => {
    const t = await text(B, '.center-msg');
    return t.includes('TROUVÉ') ? t : null;
  }, 3000);
  // B, trouvé, suit un autre joueur (le chercheur qui l'a trouvé).
  const specHs = await until(async () => {
    const i = await info(B);
    const sp = await text(B, '.spectate');
    const c = await text(B, '.center-msg');
    return i.spectating === 0 && sp.includes('Alice') && c === '' ? sp : null;
  }, 4000);
  await B.p.screenshot({ path: `${SHOTS}/47-cache-trouve-attend.png` });
  check('Cache-cache : B, trouvé, suit le chercheur en attendant la fin de la manche', !!specHs, specHs ?? '');
  check('B trouvé : +1 pour A, la manche continue (C encore caché)', !!foundB && room.phase === 'playing' && room.scores[0] === 1 && hs().seeker === 0, `scores ${room.scores.slice(0, 3)}`);
  check('B voit « TROUVÉ ! » et le nombre de joueurs encore cachés', !!centerB, centerB ?? '');

  room.phaseEndsAt = 1; // fin des 3 minutes de recherche
  const escaped = await until(() => room.phase === 'roundEnd', 3000);
  const bannerC = await until(async () => {
    const t = await text(C, '.banner');
    return t.includes('POINT') ? t : null;
  }, 3000);
  await C.p.screenshot({ path: `${SHOTS}/48-cache-survivant-point.png` });
  check('Temps écoulé : C, jamais trouvé, marque 1 point', !!escaped && room.lastRoundReason === 'escaped' && room.scores[2] === 1 && room.scores[1] === 0, `scores ${room.scores.slice(0, 3)}`);
  check('Bandeau de manche : points gagnés par chacun', (bannerC ?? '').includes('Charlie +1') && (bannerC ?? '').includes('Alice +1'), bannerC ?? '');
  const next = await until(() => (room.round === 2 && room.phase === 'playing' ? true : null), 15000);
  check('Manche 2 : le rôle de chercheur passe à B', !!next && hs().seeker === 1);

  const errs = [A, B, C].flatMap((P) => P.errs.map((e) => `${P.name}: ${e}`));
  check('Aucune erreur JavaScript dans les navigateurs', errs.length === 0 && D.errs.length === 0, errs.join(' | '));
} catch (err) {
  console.error('✘ Échec du scénario :', err);
  exitCode = 1;
} finally {
  await browser.close();
  await srv.close();
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} vérifications réussies. Captures : ${SHOTS}`);
process.exit(exitCode || ok !== results.length ? 1 : 0);
