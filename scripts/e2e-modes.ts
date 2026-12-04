// Test navigateur des modes de jeu : deux navigateurs Chromium jouent un match
// à mort, une course aux armes et un roi de la colline sur un vrai serveur.
// Les positions des joueurs sont imposées côté serveur (comme dans le test de
// latence) pour que les tirs touchent sans avoir à viser à la souris ; les
// tirs, éliminations, scores et réapparitions restent ceux du vrai jeu.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:modes
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { CENTER_TO_FEET } from '@shared/constants/game';
import { getMode } from '@shared/constants/modes';
import { WEAPONS } from '@shared/constants/weapons';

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
type P = { p: any; errs: string[] };
const mk = async (): Promise<P> => {
  const p = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
  const errs: string[] = [];
  p.on('pageerror', (e: Error) => errs.push(e.message));
  return { p, errs };
};
const info = (P: P) => P.p.evaluate(() => (window as any).__duelzone.info());
const text = async (P: P, sel: string) => ((await P.p.locator(sel).first().textContent().catch(() => '')) ?? '').trim();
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
  const A = await mk();
  const B = await mk();
  for (const P of [A, B]) {
    await P.p.goto(base);
    await P.p.waitForSelector('#boot', { state: 'detached', timeout: 60000 });
  }
  await A.p.getByRole('button', { name: 'CRÉER UNE SALLE' }).first().click();
  await A.p.locator('.dialog input[type=text]').fill('Alice');
  await A.p.getByRole('button', { name: 'CRÉER', exact: true }).click();
  await A.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const code = (await A.p.locator('.lobby .code').textContent())!.trim();
  await B.p.getByRole('button', { name: 'REJOINDRE UNE SALLE' }).click();
  await B.p.locator('.code-input').fill(code);
  await B.p.locator('.dialog input[type=text]').nth(1).fill('Bob');
  await B.p.getByRole('button', { name: 'REJOINDRE', exact: true }).click();
  await B.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const room = srv.game.rooms.get(code)!;

  /** Choisit le mode (A), vérifie la synchronisation chez B, lance le match. */
  const startMode = async (name: string, id: string) => {
    await A.p.locator('.mode-card', { hasText: name }).click();
    const synced = await until(async () => (await text(B, '.mode-card.selected')).includes(name), 5000);
    if (id === 'deathmatch') await B.p.screenshot({ path: `${SHOTS}/09-salon-modes.png` });
    check(`Mode « ${name} » choisi par A, affiché chez B`, !!synced && room.mode === id);
    await A.p.getByRole('button', { name: 'PRÊT !' }).click();
    await B.p.getByRole('button', { name: 'PRÊT !' }).click();
    await until(() => room.phase === 'countdown', 5000);
    for (const P of [A, B]) await P.p.mouse.click(480, 270);
    await until(() => room.phase === 'playing', 10000);
    await sleep(500);
  };

  /** B est placé 5 m devant A (dans l'axe de sa visée), très affaibli, puis A tire. */
  const killB = async (): Promise<boolean> => {
    const [pa, pb] = room.debugArena.players;
    await until(() => pb.sim.alive, 6000);
    const { yaw } = await info(A);
    for (let attempt = 0; attempt < 6; attempt++) {
      pa.hp = 100;
      Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: 7, vx: 0, vy: 0, vz: 0 });
      Object.assign(pb.sim, { x: 5 - Math.sin(yaw) * 5, y: CENTER_TO_FEET, z: 7 - Math.cos(yaw) * 5, vx: 0, vy: 0, vz: 0 });
      pb.hp = 1;
      // Le recul relève la visée à chaque tir (le joueur doit compenser) : on la redescend à l'horizontale.
      await A.p.evaluate(() => (window as any).__duelzone.look(0));
      // Laisse passer le changement d'arme et l'historique de compensation de latence.
      // Visée (clic droit maintenu) : dispersion réduite, comme un joueur qui ajuste son tir.
      await A.p.mouse.down({ button: 'right' });
      await sleep(1300);
      await A.p.mouse.down();
      await sleep(60);
      await A.p.mouse.up();
      const dead = await until(() => !pb.sim.alive, 2500);
      await A.p.mouse.up({ button: 'right' });
      if (dead) return true;
    }
    return false;
  };

  // ------------------------------------------------------------ Match à mort
  await startMode('Match à mort', 'deathmatch');
  const label = await text(A, '.timer-box .rd');
  const goal = await text(A, '.mode-info');
  check('HUD : mode et objectif affichés', label.includes('Match à mort') && goal.includes('10'), `${label} • ${goal}`);
  check('Première élimination', await killB());
  await sleep(300);
  const center = await text(B, '.center-msg');
  await B.p.screenshot({ path: `${SHOTS}/10-mam-reapparition.png` });
  check('Chez B : « K.O. » et compte à rebours de réapparition', center.includes('Réapparition dans'), center);
  const scoreA = await until(async () => ((await text(A, '.score-box.p0 .sc')) === '1' ? '1' : null), 3000);
  check('Le score de A passe à 1', scoreA === '1');
  const respawned = await until(async () => {
    const i = await info(B);
    return i.alive && i.respawnAt === 0 ? i : null;
  }, 6000);
  check('B réapparaît (pleine vie) au bout de 3 s', !!respawned && respawned.hp === 100, respawned ? `${respawned.hp} PV` : 'non');
  await sleep(600);
  const otherSeen = (await info(A)).otherVisible;
  check('A voit à nouveau B après sa réapparition', otherSeen === true);
  for (let k = 2; k <= 10; k++) {
    if (!(await killB())) {
      const [qa, qb] = room.debugArena.players;
      const ia = await info(A);
      check(`Élimination n°${k}`, false, `phase ${room.phase}, score ${room.scores.join('-')}, PV B ${qb.hp}, A ${JSON.stringify({ alive: qa.sim.alive, w: qa.sim.weapon, mag: qa.sim.mag, rel: qa.sim.reload, pos: [qa.sim.x, qa.sim.y, qa.sim.z], yaw: qa.sim.yaw, cyaw: ia.yaw })}, B ${JSON.stringify([qb.sim.x, qb.sim.y, qb.sim.z, qb.sim.alive])}`);
      break;
    }
  }
  await until(() => room.phase === 'matchEnd', 5000);
  await A.p.waitForSelector('.results:not(.hidden) .verdict', { timeout: 10000 });
  await sleep(800);
  const verdict = await text(A, '.results .verdict');
  const tag = await text(A, '.results .mode-tag');
  await A.p.screenshot({ path: `${SHOTS}/11-mam-victoire.png` });
  check('Victoire de A à 10 éliminations', verdict.includes('VICTOIRE') && tag.includes('Match à mort') && room.scores[0] === 10, `${verdict} • ${tag} • ${room.scores.join('-')}`);

  // ------------------------------------------------------------ Course aux armes
  await A.p.getByRole('button', { name: 'MODE / ARÈNE' }).click();
  await A.p.waitForSelector('.lobby:not(.hidden) .mode-card', { timeout: 10000 }).catch(() => null);
  await B.p.waitForSelector('.lobby .mode-card', { timeout: 10000 });
  await startMode('Course aux armes', 'gungame');
  const gg = getMode('gungame');
  const w0 = await info(A);
  check('Arme imposée au départ (Tornade)', w0.lockedWeapon === gg.weaponOrder[0] && w0.weapon === gg.weaponOrder[0], `arme ${w0.weapon}`);
  await A.p.keyboard.press('Digit1');
  await sleep(800);
  const notice = await text(A, '.notice');
  check('Changer d’arme est refusé (arme imposée)', (await info(A)).weapon === gg.weaponOrder[0] && notice.includes('imposée'), notice);
  await killB();
  await killB();
  const w1 = await until(async () => {
    const i = await info(A);
    return i.weapon === gg.weaponOrder[1] ? i : null;
  }, 3000);
  const modeInfo = await text(A, '.mode-info');
  await A.p.screenshot({ path: `${SHOTS}/12-course-aux-armes.png` });
  check('Après 2 éliminations : nouvelle arme (Cracheur) et progression affichée', !!w1 && modeInfo.includes('ARME 2/5'), modeInfo);
  for (let k = 3; k <= 10; k++) {
    if (!(await killB())) {
      check(`Élimination n°${k} avec ${WEAPONS[(await info(A)).weapon]!.name}`, false);
      break;
    }
  }
  const ggEnd = await until(() => room.phase === 'matchEnd', 5000);
  check('Victoire après 2 éliminations avec chacune des 5 armes', !!ggEnd && room.matchWinner === 0 && room.scores[0] === 10, room.scores.join('-'));

  // ------------------------------------------------------------ Roi de la colline
  await A.p.waitForSelector('.results:not(.hidden) .verdict', { timeout: 10000 });
  await A.p.getByRole('button', { name: 'MODE / ARÈNE' }).click();
  await B.p.waitForSelector('.lobby:not(.hidden) .mode-card', { timeout: 10000 }).catch(() => null);
  await sleep(500);
  await startMode('Roi de la colline', 'koth');
  const zoneOk = await until(async () => {
    const [ia, ib] = [await info(A), await info(B)];
    return ia.zone && ia.zoneVisible && ib.zoneVisible ? ia.zone : null;
  }, 3000);
  check('La zone est affichée chez les deux joueurs', !!zoneOk);
  const z = room.debugArena.zone!;
  const [pa, pb] = room.debugArena.players;
  Object.assign(pa.sim, { x: z.pos[0], y: z.pos[1] + CENTER_TO_FEET, z: z.pos[2], vx: 0, vy: 0, vz: 0 });
  Object.assign(pb.sim, { x: -z.pos[0], y: z.pos[1] + CENTER_TO_FEET, z: -z.pos[2], vx: 0, vy: 0, vz: 0 });
  // A regarde le sol autour de lui : l'anneau et la paroi de la zone sont visibles.
  await A.p.evaluate(() => (window as any).__duelzone.look(-0.75));
  await sleep(3500);
  const infoA = await text(A, '.mode-info');
  const infoB = await text(B, '.mode-info');
  await A.p.screenshot({ path: `${SHOTS}/13-colline-A.png` });
  await B.p.screenshot({ path: `${SHOTS}/14-colline-B.png` });
  check('A seul dans la zone marque des points', room.scores[0] >= 2 && room.scores[1] === 0, room.scores.join('-'));
  check('HUD : « tu tiens la zone » chez A, « l’adversaire tient la zone » chez B', infoA.includes('TU TIENS') && infoB.includes('ADVERSAIRE TIENT'), `${infoA} | ${infoB}`);
  const marker = await B.p.locator('.zone-marker:not(.hidden)').count();
  check('Repère de la zone affiché à l’écran', marker === 1);
  Object.assign(pb.sim, { x: z.pos[0] + 1, y: z.pos[1] + CENTER_TO_FEET, z: z.pos[2], vx: 0, vy: 0, vz: 0 });
  const before = room.scores[0];
  await sleep(2500);
  const contested = await text(A, '.mode-info');
  check('Zone contestée : plus aucun point', room.scores[0] === before && contested.includes('CONTESTÉE'), `${contested} • ${room.scores.join('-')}`);
  await A.p.screenshot({ path: `${SHOTS}/15-colline-contestee.png` });

  const errors = [...A.errs, ...B.errs].filter((e) => !e.includes('deprecated'));
  check('Aucune erreur JavaScript dans les navigateurs', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  console.error('✘ Échec du scénario :', e);
  exitCode = 1;
} finally {
  await browser.close();
  await srv.close();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} vérifications réussies.`);
process.exit(exitCode || (failed ? 1 : 0));
