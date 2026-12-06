// Test navigateur de la classe « Piégeur » : Alice choisit le piégeur dans le
// salon, Bob une autre classe. Vérifie, sur un vrai serveur et deux navigateurs :
// pas d'arme (le clic pose une mine, aucun tir), course permanente, pose au sol
// et sur un mur, 5 mines au plus (la 6e remplace la plus ancienne), mines bien
// visibles pour Alice et discrètes pour Bob (de près seulement), explosion quand
// Bob marche dessus (fil des éliminations « Mine »), mine d'Alice qui la blesse
// quand elle marche dessus, et le piégeur grisé dans
// les modes à arme imposée. Les joueurs sont placés côté serveur.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:trapper
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { CENTER_TO_FEET } from '@shared/constants/game';
import { MINE, NO_WEAPON } from '@shared/constants/trapper';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const SHOTS = process.argv[2] ?? 'e2e-screenshots';
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: boolean[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '✔' : '✘'} ${label}${detail ? ` (${detail})` : ''}`);
};
async function until<T>(fn: () => Promise<T> | T, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  return null;
}

const srv = await startServer({ port: 0, host: '127.0.0.1', logLevel: 'warn' });
const base = `http://127.0.0.1:${srv.port}`;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
type P = { p: any; errs: string[] };
const mk = async (opts: Record<string, unknown> = { viewport: { width: 960, height: 540 } }): Promise<P> => {
  const p = await (await browser.newContext(opts)).newPage();
  const errs: string[] = [];
  p.on('pageerror', (e: Error) => errs.push(e.message));
  await p.goto(base);
  await p.waitForSelector('#boot', { state: 'detached', timeout: 60000 });
  return { p, errs };
};
const info = (P: P) => P.p.evaluate(() => (window as any).__duelzone.info());
const text = async (P: P, sel: string) => ((await P.p.locator(sel).first().textContent().catch(() => '')) ?? '').trim();
const look = (P: P, pitch: number, yaw?: number) => P.p.evaluate(([p, y]: [number, number | undefined]) => (window as any).__duelzone.look(p, y), [pitch, yaw]);

let exitCode = 0;
try {
  const A = await mk();
  const B = await mk();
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

  // ------------------------------------------------------------ Salon
  await A.p.locator('.class-card[data-class=trapper]').click();
  const chosen = await until(async () => ((await text(B, '.lobby')).includes('PIÉGEUR') ? true : null), 5000);
  const note = await text(A, '.lobby .muted.small');
  await A.p.locator('.class-card[data-class=trapper]').scrollIntoViewIfNeeded();
  await A.p.screenshot({ path: `${SHOTS}/60-piegeur-salon.png` });
  check('Salon : carte « Piégeur » ; choisie par Alice, visible chez Bob', !!chosen && note.includes('mine'), note.slice(0, 70));
  await A.p.locator('.mode-card', { hasText: 'Course aux armes' }).click();
  const grey = await until(async () => ((await A.p.locator('.class-card[data-class=trapper].unavailable').count()) === 1 ? true : null), 5000);
  const greyNote = await text(A, '.lobby .muted.small');
  check('Mode à arme imposée : piégeur grisé (on jouerait « Action »)', !!grey && greyNote.includes('Action'), greyNote.slice(0, 60));
  await A.p.locator('.mode-card', { hasText: 'Duel classique' }).click();
  await until(async () => ((await A.p.locator('.class-card[data-class=trapper].unavailable').count()) === 0 ? true : null), 5000);

  await A.p.getByRole('button', { name: 'PRÊT !' }).click();
  await B.p.getByRole('button', { name: 'PRÊT !' }).click();
  await until(() => room.phase === 'countdown', 5000);
  for (const P of [A, B]) await P.p.mouse.click(480, 270);
  await until(() => room.phase === 'playing', 10000);
  await until(() => room.frozenUntil < Date.now() - 200, 6000);
  const arena = room.debugArena;
  const [pa, pb] = arena.players;
  const mapHalf = arena.map.halfSize as [number, number];
  const scale = arena.map.scale ?? 1;

  // ------------------------------------------------------------ Sans arme, course
  const ia = await until(async () => {
    const i = await info(A);
    return i.trapper ? i : null;
  }, 3000);
  const slotsHidden = !(await A.p.locator('.weapon-slots').isVisible());
  const wname = await text(A, '.weapon-name');
  const grenadeHidden = !(await A.p.locator('.gear-chip.grenade').isVisible());
  check(
    'Piégeur en jeu : aucune arme (ni emplacements d’armes, ni grenade), « MINES POSÉES 0 / 5 »',
    !!ia && ia.viewWeapon === NO_WEAPON && pa.sim.lockedWeapon === NO_WEAPON && slotsHidden && grenadeHidden && wname === 'MINES POSÉES' && (await text(A, '.ammo-res')) === '/ 5',
    `${wname} ${await text(A, '.ammo-mag')} ${await text(A, '.ammo-res')}`,
  );
  Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: -6, vx: 0, vy: 0, vz: 0 });
  Object.assign(pb.sim, { x: -8, y: CENTER_TO_FEET, z: 14, vx: 0, vy: 0, vz: 0 });
  await look(A, 0, Math.PI);
  await sleep(300);
  await A.p.keyboard.down('KeyW');
  const ran = await until(() => (pa.sim.sprinting && Math.hypot(pa.sim.vx, pa.sim.vz) > 7 ? Math.hypot(pa.sim.vx, pa.sim.vz) : null), 2000);
  await A.p.keyboard.up('KeyW');
  check('Il court dès qu’il avance (sans Maj)', !!ran, ran ? `${ran.toFixed(1)} m/s` : 'non');

  // ------------------------------------------------------------ Pose au sol (clic)
  const placeAt = async (x: number, z: number, pitch: number, yaw: number, how: 'click' | 'g' = 'click') => {
    Object.assign(pa.sim, { x, y: CENTER_TO_FEET, z, vx: 0, vy: 0, vz: 0 });
    await look(A, pitch, yaw);
    await sleep(350);
    const before = arena.minesDebug.length;
    const lastIds = arena.minesDebug.map((m: any) => m.id).join();
    if (how === 'click') {
      await A.p.mouse.down();
      await sleep(80);
      await A.p.mouse.up();
    } else await A.p.keyboard.press('KeyG');
    await until(() => (arena.minesDebug.length !== before || arena.minesDebug.map((m: any) => m.id).join() !== lastIds ? true : null), 2000);
    await sleep(MINE.placeCooldown * 1000 + 100);
  };
  const shotsBefore = pa.sim.mag.slice();
  await placeAt(5, -6, -1.2, Math.PI);
  const m1 = arena.minesDebug[0];
  check(
    'Clic : une mine posée au sol devant lui (aucun tir, munitions intactes)',
    !!m1 && m1.normal[1] > 0.9 && JSON.stringify(pa.sim.mag) === JSON.stringify(shotsBefore),
    m1 ? `sol à y=${m1.pos[1].toFixed(2)}, ${Math.hypot(m1.pos[0] - 5, m1.pos[2] + 6).toFixed(1)} m` : 'aucune',
  );
  const preview = (await info(A)).minePreview;
  check('Fantôme de pose affiché là où ira la prochaine mine', preview === true);

  // ------------------------------------------------------------ Pose sur un mur (G)
  await placeAt(-mapHalf[0] + 2, -13 * scale, 0, Math.PI / 2, 'g');
  const wall = arena.minesDebug.find((m: any) => Math.abs(m.normal[1]) < 0.2);
  check('Touche G face à un mur : mine posée sur le mur', !!wall && wall.pos[1] > 1, wall ? `normale (${wall.normal.map((v: number) => v.toFixed(1)).join(', ')}), hauteur ${(wall.pos[1]).toFixed(1)} m` : 'aucune');
  await sleep(300);
  await A.p.screenshot({ path: `${SHOTS}/61-piegeur-mine-murale.png` });

  // ------------------------------------------------------------ 5 au plus
  for (let i = 0; i < 4; i++) await placeAt(-4 + i * 2.5, 2, -1.3, Math.PI);
  const five = arena.minesDebug.map((m: any) => m.id);
  await placeAt(7, 2, -1.3, Math.PI);
  const six = arena.minesDebug.map((m: any) => m.id);
  const hud = `${await text(A, '.ammo-mag')} ${await text(A, '.ammo-res')}`;
  check(
    '5 mines au plus : la 6e fait disparaître la première posée',
    five.length === 5 && six.length === 5 && !six.includes(five[0]) && six.includes(five[1]) && hud === '5 / 5',
    `${five.length} → ${six.length}, HUD ${hud}`,
  );

  // ------------------------------------------------------------ Visibilité
  const target = arena.minesDebug.find((m: any) => m.normal[1] > 0.9 && m.pos[2] > 0)!;
  // Alice s'éloigne avant l'armement (ses mines la blessent aussi) et recule pour les voir ; Bob est loin.
  Object.assign(pa.sim, { x: target.pos[0], y: CENTER_TO_FEET, z: target.pos[2] - 6, vx: 0, vy: 0, vz: 0 });
  await sleep(MINE.armTime * 1000);
  Object.assign(pb.sim, { x: target.pos[0], y: CENTER_TO_FEET, z: target.pos[2] + MINE.foeSightRange + 4, vx: 0, vy: 0, vz: 0 });
  await look(A, -0.35, Math.PI);
  await sleep(800);
  const aSees = (await info(A)).mines as { own: boolean; outline: boolean; ring: boolean; state: number; beacon: boolean; body: boolean }[];
  const bFar = (await info(B)).mines as unknown[];
  await A.p.screenshot({ path: `${SHOTS}/62-piegeur-ses-mines.png` });
  check(
    'Alice voit toutes ses mines, très visibles (contour, repère lumineux vu à travers les murs, cercle de déclenchement une fois armées)',
    aSees.length === 5 && aSees.every((m) => m.own && m.body && m.outline && m.beacon) && aSees.some((m) => m.ring && m.state === 1),
    `${aSees.length} mines`,
  );
  check('Bob, loin, ne reçoit aucune mine', bFar.length === 0);
  Object.assign(pb.sim, { x: target.pos[0], y: CENTER_TO_FEET, z: target.pos[2] + 4.5, vx: 0, vy: 0, vz: 0 });
  await look(B, -0.45, 0);
  const bNear = await until(async () => {
    const l = (await info(B)).mines as { own: boolean; outline: boolean; scale: number; redDot: boolean; faint: boolean; beacon: boolean; body: boolean }[];
    return l.length > 0 ? l : null;
  }, 3000);
  await sleep(400);
  await B.p.screenshot({ path: `${SHOTS}/63-piegeur-mine-discrete.png` });
  check(
    'Bob, à 4,5 m et en vue directe : il ne voit pas la mine, seulement un petit point rouge léger',
    !!bNear && bNear.every((m) => !m.own && !m.body && !m.outline && !m.beacon && m.redDot && m.faint),
    bNear ? `${bNear.length} mine(s)` : 'aucune',
  );

  // ------------------------------------------------------------ Explosion
  const hpBefore = pb.hp;
  Object.assign(pb.sim, { x: target.pos[0], y: CENTER_TO_FEET, z: target.pos[2], vx: 0, vy: 0, vz: 0 });
  const boom = await until(() => (!pb.sim.alive || pb.hp < hpBefore ? true : null), 3000);
  await sleep(500);
  const feed = await text(A, '.killfeed');
  await B.p.screenshot({ path: `${SHOTS}/64-piegeur-explosion.png` });
  check('Bob marche sur une mine : elle explose et l’élimine (fil : « Mine »)', !!boom && !pb.sim.alive && feed.includes('Mine'), `PV ${pb.hp}, fil « ${feed.slice(0, 40)} »`);
  const win = await until(() => (room.lastRoundWinner === 0 ? true : null), 4000);
  check('Manche gagnée par Alice (piégeur)', !!win, `vainqueur ${room.lastRoundWinner}`);

  // ------------------------------------------------------------ Détonation (manche suivante)
  await until(() => room.phase === 'playing' && room.frozenUntil < Date.now() - 200, 15000);
  check('Nouvelle manche : toutes les mines ont disparu', arena.minesDebug.length === 0 && ((await info(A)).mines as unknown[]).length === 0);
  await placeAt(5, -6, -1.3, Math.PI);
  const dm = arena.minesDebug[0]!;
  // Bob à ~2,4 m de la mine : hors de portée de déclenchement (1,5 m), dans le rayon des dégâts (3,5 m).
  Object.assign(pb.sim, { x: dm.pos[0], y: CENTER_TO_FEET, z: dm.pos[2] - 2.4, vx: 0, vy: 0, vz: 0 });
  Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: 6, vx: 0, vy: 0, vz: 0 });
  await sleep(MINE.armTime * 1000 + 200);
  const hpB = pb.hp;
  await A.p.keyboard.press('KeyE');
  const det = await until(() => (arena.minesDebug.length === 0 ? true : null), 2000);
  await sleep(300);
  check('Atout (E) « Détonation » : la mine explose à distance et blesse Bob à côté', !!det && pb.hp < hpB, `PV ${hpB} → ${pb.hp}`);

  // ------------------------------------------------------------ Ses propres mines
  // Alice pose une mine, s'éloigne pendant l'armement, puis revient marcher dessus.
  await sleep(MINE.placeCooldown * 1000);
  Object.assign(pb.sim, { x: -8, y: CENTER_TO_FEET, z: 14, vx: 0, vy: 0, vz: 0 });
  await placeAt(5, -6, -1.3, Math.PI);
  const own = arena.minesDebug[0]!;
  Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: -12, vx: 0, vy: 0, vz: 0 });
  await sleep(MINE.armTime * 1000 + 200);
  const hpA = pa.hp;
  const stillThere = arena.minesDebug.length === 1;
  Object.assign(pa.sim, { x: own.pos[0], y: CENTER_TO_FEET, z: own.pos[2] - 0.5, vx: 0, vy: 0, vz: 0 });
  const selfBoom = await until(() => (arena.minesDebug.length === 0 && (pa.hp < hpA || !pa.sim.alive) ? true : null), 3000);
  check('Alice marche sur sa propre mine armée : elle la déclenche et en est blessée', stillThere && !!selfBoom, `PV ${hpA} → ${pa.sim.alive ? pa.hp : 0}`);

  // ------------------------------------------------------------ Piégeur sur téléphone
  // Nouvelle salle : Alice (ordinateur) contre Chloé, piégeuse sur un téléphone.
  const phone = { ...devices['iPhone 13 landscape'], deviceScaleFactor: 1 };
  delete (phone as Record<string, unknown>).defaultBrowserType;
  const C = await mk(phone);
  const D = await mk();
  await D.p.getByRole('button', { name: 'CRÉER UNE SALLE' }).first().click();
  await D.p.locator('.dialog input[type=text]').fill('David');
  await D.p.getByRole('button', { name: 'CRÉER', exact: true }).click();
  await D.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const code2 = (await D.p.locator('.lobby .code').textContent())!.trim();
  await C.p.getByRole('button', { name: 'REJOINDRE UNE SALLE' }).tap();
  await C.p.locator('.code-input').fill(code2);
  await C.p.locator('.dialog input[type=text]').nth(1).fill('Chloé');
  const join = C.p.getByRole('button', { name: 'REJOINDRE', exact: true });
  await join.scrollIntoViewIfNeeded();
  await join.tap();
  await C.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const card = C.p.locator('.class-card[data-class=trapper]');
  await card.scrollIntoViewIfNeeded();
  await card.tap();
  const room2 = srv.game.rooms.get(code2)!;
  await until(() => (room2.members[1]?.cls === 'trapper' ? true : null), 3000);
  await D.p.getByRole('button', { name: 'PRÊT !' }).click();
  const ready = C.p.getByRole('button', { name: 'PRÊT !' });
  await ready.scrollIntoViewIfNeeded();
  await ready.tap();
  await until(() => room2.phase === 'countdown', 5000);
  await D.p.mouse.click(480, 270);
  await until(() => room2.phase === 'playing', 10000);
  await until(() => room2.frozenUntil < Date.now() - 200, 6000);
  const arena2 = room2.debugArena;
  Object.assign(arena2.players[1].sim, { x: 5, y: CENTER_TO_FEET, z: -6, vx: 0, vy: 0, vz: 0 });
  await look(C, -1.2, Math.PI);
  await sleep(500);
  const fireBtn = (await C.p.locator('.t-btn.fire').boundingBox())!;
  const label = await text(C, '.t-btn.fire .t-lbl');
  const off = await C.p.evaluate(() => ['aim', 'reload', 'grenade'].every((k) => document.querySelector(`.t-btn.${k}`)!.classList.contains('off')));
  const cdp = await C.p.context().newCDPSession(C.p);
  const fx = fireBtn.x + fireBtn.width / 2;
  const fy = fireBtn.y + fireBtn.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fx, y: fy, id: 1 }] });
  await sleep(100);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const placed = await until(() => (arena2.minesDebug.length === 1 && arena2.minesDebug[0].owner === 1 ? true : null), 2000);
  await sleep(300);
  await C.p.screenshot({ path: `${SHOTS}/65-piegeur-mobile.png` });
  check('Sur téléphone : bouton « MINE » à la place du tir (ni visée, ni rechargement, ni grenade) ; un appui pose une mine', label === 'MINE' && off && !!placed, label);

  const errs = [...A.errs, ...B.errs, ...C.errs, ...D.errs];
  check('Aucune erreur JavaScript', errs.length === 0, errs.slice(0, 2).join(' | '));
} catch (e) {
  console.error(e);
  exitCode = 1;
} finally {
  await browser.close();
  await srv.close();
}
const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} vérifications réussies. Captures : ${SHOTS}`);
process.exit(exitCode || ok !== results.length ? 1 : 0);
