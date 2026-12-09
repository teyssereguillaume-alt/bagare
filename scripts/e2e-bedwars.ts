// Test navigateur du mode « Bedwars » (étape 1 : îles, lits, réapparition,
// élimination). Alice (ordinateur) crée la salle, Bob la rejoint sur un
// téléphone. Vérifie, sur un vrai serveur : Archipel grisé hors Bedwars, imposé
// en Bedwars ; deux lits affichés ; réapparition tant que le lit est debout ;
// lit adverse détruit en maintenant F (invite + jauge) ; bouton « 🛏️ LIT » sur
// téléphone ; mort définitive sans lit (« ÉLIMINÉ ») ; chute dans le vide
// créditée au dernier tireur ; victoire « dernier joueur en jeu ».
// Les joueurs sont placés côté serveur.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:bedwars
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { CENTER_TO_FEET } from '@shared/constants/game';
import { BEDWARS } from '@shared/constants/bedwars';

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
const visible = (P: P, sel: string) => P.p.locator(sel).first().isVisible().catch(() => false);

let exitCode = 0;
try {
  const phone = { ...devices['iPhone 13 landscape'], deviceScaleFactor: 1 };
  delete (phone as Record<string, unknown>).defaultBrowserType;
  const A = await mk();
  const B = await mk(phone);
  await A.p.getByRole('button', { name: 'CRÉER UNE SALLE' }).first().click();
  await A.p.locator('.dialog input[type=text]').fill('Alice');
  await A.p.getByRole('button', { name: 'CRÉER', exact: true }).click();
  await A.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const code = (await A.p.locator('.lobby .code').textContent())!.trim();
  await B.p.getByRole('button', { name: 'REJOINDRE UNE SALLE' }).tap();
  await B.p.locator('.code-input').fill(code);
  await B.p.locator('.dialog input[type=text]').nth(1).fill('Bob');
  const join = B.p.getByRole('button', { name: 'REJOINDRE', exact: true });
  await join.scrollIntoViewIfNeeded();
  await join.tap();
  await B.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const room = srv.game.rooms.get(code)!;

  // ------------------------------------------------------------ Salon
  const mapsOf = (P: P) =>
    P.p.evaluate(() =>
      Array.from(document.querySelectorAll('.map-card')).map((c) => `${c.querySelector('.map-name')!.textContent}:${c.classList.contains('selected') ? 'sel' : (c as HTMLButtonElement).disabled ? 'off' : 'on'}`),
    );
  const classic: string[] = await mapsOf(A);
  check(
    'Salon (mode Classique) : l’Archipel est présent mais grisé (réservé au Bedwars)',
    classic.includes('Archipel:off') && classic.filter((x) => x.endsWith(':off')).length === 1,
    classic.join(' '),
  );
  await A.p.locator('.mode-card', { hasText: 'Bedwars' }).click();
  const synced = await until(async () => ((await text(B, '.mode-card.selected')).includes('Bedwars') ? true : null), 5000);
  const mapsA = await until(async () => {
    const m: string[] = await mapsOf(A);
    return m.includes('Archipel:sel') ? m : null;
  }, 5000);
  const mapsB: string[] = await mapsOf(B);
  const lockedOk = (m: string[] | null) => !!m && m.filter((x) => x.endsWith(':on')).length === 0 && m.includes('Archipel:sel');
  const note = await text(A, '.lobby .muted.small');
  await A.p.locator('.map-card', { hasText: 'Archipel' }).scrollIntoViewIfNeeded();
  await A.p.screenshot({ path: `${SHOTS}/90-bedwars-salon.png` });
  check(
    'Salon : « Bedwars » choisi (synchronisé), Archipel imposé, autres arènes grisées ; règles affichées (F, 7 min)',
    !!synced && room.mapId === 'sky-islands' && lockedOk(mapsA) && lockedOk(mapsB) && note.includes('Bedwars') && note.includes('F ') && note.includes('7 min'),
    `${room.mapId} • ${note.slice(0, 70)}`,
  );

  await A.p.getByRole('button', { name: 'PRÊT !' }).click();
  const ready = B.p.getByRole('button', { name: 'PRÊT !' });
  await ready.scrollIntoViewIfNeeded();
  await ready.tap();
  await until(() => room.phase === 'countdown', 5000);
  await A.p.mouse.click(480, 270);
  await until(() => room.phase === 'playing', 10000);
  await until(() => room.frozenUntil < Date.now() - 200, 6000);
  const arena = room.debugArena as any;
  const [pa, pb] = arena.players;

  // ------------------------------------------------------------ Îles et lits
  const ia = await until(async () => {
    const i = await info(A);
    return i.map === 'sky-islands' && i.bedViews === 2 && i.bedwars ? i : null;
  }, 5000);
  const ib = await info(B);
  const bases = arena.bases.slice(0, 2);
  // Chacun apparaît sur son île : à moins de 6 m de son propre lit.
  const nearOwn = (p: any, slot: number) => {
    const b = arena.bedBox(slot);
    return Math.hypot(p.sim.x - b.pos[0], p.sim.z - b.pos[2]) < 6;
  };
  await sleep(500);
  const modeInfo = await text(A, '.mode-info');
  const bedIcons = await A.p.evaluate(() => Array.from(document.querySelectorAll('.bed-state')).filter((e) => !e.classList.contains('hidden')).map((e) => e.className));
  await A.p.screenshot({ path: `${SHOTS}/91-bedwars-depart.png` });
  check(
    'En jeu dans l’Archipel : deux lits affichés, bases opposées, chacun sur son île ; HUD « Ton lit est debout » ; deux lits ✔ au tableau',
    !!ia && ib.bedViews === 2 && Math.abs(bases[0] - bases[1]) === 3 && nearOwn(pa, 0) && nearOwn(pb, 1) && modeInfo.includes('Ton lit est debout') && bedIcons.filter((c: string) => c.includes(' up')).length === 2,
    `bases ${bases.join('/')} • ${modeInfo.slice(0, 60)} • ${bedIcons.length} icônes`,
  );

  // Vue d'ensemble : Alice en hauteur, regard vers le centre.
  Object.assign(pa.sim, { x: 0, y: 9, z: 0, vx: 0, vy: 0, vz: 0 });
  await look(A, -0.35, Math.atan2(-arena.bedBox(1).pos[0], -arena.bedBox(1).pos[2]) + Math.PI);
  await sleep(250);
  await A.p.screenshot({ path: `${SHOTS}/92-bedwars-archipel.png` });
  await sleep(1500);

  // ------------------------------------------------------------ Réapparition (lit debout)
  const hurt = (victim: number, attacker: number | null, damage: number) =>
    arena.applyDamage({ attacker, victim, damage, headshot: false, weapon: 1, from: [0, 1, 0], at: [0, 1, 0] });
  hurt(1, 0, 200);
  const bDead = await until(() => (!pb.sim.alive ? true : null), 2000);
  const respawnMsg = await until(async () => {
    const t = await text(B, '.center-msg');
    return /\d/.test(t) ? t : null;
  }, 2000);
  await B.p.screenshot({ path: `${SHOTS}/93-bedwars-reapparition.png` });
  const back = await until(() => (pb.sim.alive ? true : null), (BEDWARS.respawn + 3) * 1000);
  check(
    `Bob tué alors que son lit est debout : compte à rebours puis réapparition au bout de ${BEDWARS.respawn} s, sur son île`,
    !!bDead && !!respawnMsg && !!back && nearOwn(pb, 1) && !room.eliminated[1],
    respawnMsg ?? '',
  );

  // ------------------------------------------------------------ Alice détruit le lit de Bob (F maintenu)
  const besideBed = (p: any, owner: number) => {
    const bed = arena.bedBox(owner);
    const phi = Math.atan2(bed.pos[0], bed.pos[2]);
    Object.assign(p.sim, { x: bed.pos[0] - Math.sin(phi) * 1.6, y: CENTER_TO_FEET, z: bed.pos[2] - Math.cos(phi) * 1.6, vx: 0, vy: 0, vz: 0 });
    return phi + Math.PI;
  };
  // Bob, loin de son lit (au centre), ne gêne pas.
  Object.assign(pb.sim, { x: 0, y: CENTER_TO_FEET, z: 0, vx: 0, vy: 0, vz: 0 });
  await look(A, -0.45, besideBed(pa, 1));
  const prompt = await until(async () => {
    const i = await info(A);
    return i.usePrompt && i.bedwars?.target === 1 ? i.usePrompt : null;
  }, 3000);
  await A.p.keyboard.down('KeyF');
  await sleep(BEDWARS.breakTime * 500);
  const mid = await info(A);
  const barW = await A.p.evaluate(() => (document.querySelector('.use-fill') as HTMLElement).style.transform);
  await A.p.screenshot({ path: `${SHOTS}/94-bedwars-destruction.png` });
  const broken = await until(() => (!arena.beds[1] ? true : null), BEDWARS.breakTime * 1000 + 1500);
  await A.p.keyboard.up('KeyF');
  const viewsA = await until(async () => {
    const i = await info(A);
    return i.bedViews === 1 && i.bedsBroken === 1 ? i : null;
  }, 2000);
  const bNotice = await until(async () => {
    const i = await info(B);
    const m = await text(B, '.mode-info');
    return i.bedViews === 1 && m.includes('détruit') ? m : null;
  }, 2000);
  await sleep(200);
  await B.p.screenshot({ path: `${SHOTS}/95-bedwars-lit-detruit-bob.png` });
  check(
    `Alice, près du lit de Bob : invite « F : détruire le lit de Bob » ; F maintenu ${BEDWARS.breakTime} s (jauge qui monte) détruit le lit`,
    !!prompt && prompt.includes('F') && prompt.includes('Bob') && mid.bedwars.progress > 0.2 && mid.bedwars.progress < 0.9 && barW !== '' && barW !== 'scaleX(0)' && !!broken,
    `${prompt} • jauge ${Math.round(mid.bedwars.progress * 100)} % (${barW})`,
  );
  check('Le lit disparaît chez les deux joueurs ; Bob est prévenu (« Ton lit est détruit »)', !!viewsA && !!bNotice, bNotice ?? '');

  // ------------------------------------------------------------ Bob détruit le lit d'Alice au téléphone
  Object.assign(pa.sim, { x: 0, y: CENTER_TO_FEET, z: 0, vx: 0, vy: 0, vz: 0 });
  await look(B, -0.45, besideBed(pb, 0));
  const btnOn = await until(async () => ((await visible(B, '.t-btn.use')) && !(await B.p.locator('.t-btn.use').evaluate((e: Element) => e.classList.contains('off'))) ? true : null), 3000);
  const cdp = await B.p.context().newCDPSession(B.p);
  const box = (await B.p.locator('.t-btn.use').boundingBox())!;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 7 }] });
  await sleep(BEDWARS.breakTime * 500);
  await B.p.screenshot({ path: `${SHOTS}/96-bedwars-mobile.png` });
  const brokenA = await until(() => (!arena.beds[0] ? true : null), BEDWARS.breakTime * 1000 + 1500);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('Téléphone : bouton « 🛏️ LIT » affiché près du lit d’Alice ; le maintenir détruit le lit', !!btnOn && !!brokenA, `lit d’Alice ${arena.beds[0] ? 'debout' : 'détruit'}`);
  await sleep(600);

  // ------------------------------------------------------------ Chute dans le vide : élimination de Bob
  // Alice touche Bob, puis Bob tombe de son île : la chute est pour Alice.
  hurt(1, 0, 10);
  Object.assign(pb.sim, { x: 0, y: -20, z: 0, vx: 0, vy: -10, vz: 0 });
  const over = await until(() => (room.phase === 'matchEnd' ? true : null), 4000);
  const feed = await until(async () => {
    const f = await text(A, '.killfeed');
    return f.includes('FINAL') ? f : null;
  }, 2000);
  const elim = await until(async () => {
    const t = await text(B, '.center-msg');
    return t.includes('ÉLIMINÉ') ? t : null;
  }, 1500);
  check(
    'Bob, sans lit, tombe dans le vide juste après un tir d’Alice : chute créditée à Alice, élimination « FINAL »',
    !!feed && room.scores[0] === 2 && room.eliminated[1] === true,
    `${feed ?? ''} • score Alice ${room.scores[0]}`,
  );
  const reason = await until(async () => {
    const t = await text(A, '.results');
    return t.includes('Dernier joueur') ? t : null;
  }, 6000);
  await A.p.screenshot({ path: `${SHOTS}/97-bedwars-victoire.png` });
  await B.p.screenshot({ path: `${SHOTS}/98-bedwars-defaite.png` });
  check(
    'Fin de partie : Alice gagne (« Dernier joueur encore en jeu »)',
    !!over && room.matchWinner === 0 && !!reason,
    `${room.phase} • gagnant ${room.matchWinner} • ${elim ?? 'pas de message ÉLIMINÉ vu'}`,
  );

  const errs = [...A.errs, ...B.errs];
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
