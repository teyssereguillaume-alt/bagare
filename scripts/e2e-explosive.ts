// Test navigateur du mode « Explosif » : Alice (ordinateur) crée la salle et
// choisit le mode, Bob la rejoint sur un téléphone. Vérifie, sur un vrai serveur :
// tout le monde est piégeur (autres classes grisées), mines sans limite au clic
// (HUD « / ∞ »), grenades à volonté à la touche G (« ×∞ », une par seconde au
// plus), bouton grenade et bouton MINE sur téléphone, dégâts d'une grenade et
// mines retirées à la manche suivante. Les joueurs sont placés côté serveur.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:explosive
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { CENTER_TO_FEET } from '@shared/constants/game';
import { EXPLOSIVE, MINE } from '@shared/constants/trapper';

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
  await A.p.locator('.mode-card', { hasText: 'Explosif' }).click();
  const synced = await until(async () => ((await text(B, '.mode-card.selected')).includes('Explosif') ? true : null), 5000);
  // Bob garde sa classe (Action par défaut) : le mode la remplace par le piégeur.
  const grey = async (P: P) =>
    P.p.evaluate(() =>
      Array.from(document.querySelectorAll('.class-card')).map((c) => `${(c as HTMLElement).dataset.class}:${c.classList.contains('unavailable') ? 'off' : 'on'}`).join(' '),
    );
  const ga = await grey(A);
  const gb = await grey(B);
  const note = await text(A, '.lobby .muted.small');
  await A.p.locator('.mode-card', { hasText: 'Explosif' }).scrollIntoViewIfNeeded();
  await A.p.screenshot({ path: `${SHOTS}/70-explosif-salon.png` });
  const onlyTrapper = (g: string) => g.includes('trapper:on') && !/(stealth|support|action):on/.test(g);
  check(
    'Salon : mode « Explosif » choisi (synchronisé), seule la classe piégeur reste disponible, règles affichées',
    !!synced && onlyTrapper(ga) && onlyTrapper(gb) && note.includes('Mode Explosif') && note.includes('sans limite'),
    note.slice(0, 80),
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

  // Compteur des grenades lancées (par joueur), sans changer le jeu.
  const launches = [0, 0];
  const origLaunch = arena.launchGrenade.bind(arena);
  arena.launchGrenade = (p: any, flash: boolean) => {
    if (!flash) launches[p.slot]!++;
    return origLaunch(p, flash);
  };

  // ------------------------------------------------------------ Tous piégeurs
  const ia = await until(async () => {
    const i = await info(A);
    return i.trapper && i.explosive ? i : null;
  }, 3000);
  const ib = await info(B);
  await sleep(300);
  const hudA = `${await text(A, '.weapon-name')} ${await text(A, '.ammo-mag')} ${await text(A, '.ammo-res')}`;
  const grenadeChip = (await A.p.locator('.gear-chip.grenade').isVisible()) ? await text(A, '.gear-chip.grenade') : 'masquée';
  check(
    'En jeu : Alice et Bob sont piégeurs (Bob avait choisi une autre classe), sans arme',
    !!ia && ib.trapper && arena.isTrapper(pa) && arena.isTrapper(pb) && pb.cls === 'trapper',
    `classes ${pa.cls} / ${pb.cls}`,
  );
  check('HUD : « MINES POSÉES 0 / ∞ » et grenades « ×∞ »', hudA === 'MINES POSÉES 0 / ∞' && grenadeChip.includes('×∞'), `${hudA} — grenade ${grenadeChip}`);

  // ------------------------------------------------------------ Mines sans limite (clic)
  Object.assign(pb.sim, { x: -8, y: CENTER_TO_FEET, z: 14, vx: 0, vy: 0, vz: 0 });
  const placeAt = async (x: number, z: number) => {
    Object.assign(pa.sim, { x, y: CENTER_TO_FEET, z, vx: 0, vy: 0, vz: 0 });
    await look(A, -1.25, Math.PI);
    await sleep(250);
    const before = arena.minesDebug.length;
    await A.p.mouse.down();
    await sleep(80);
    await A.p.mouse.up();
    await until(() => (arena.minesDebug.length !== before ? true : null), 2000);
    // S'écarte tout de suite : ses mines la visent aussi une fois armées (1,5 s), et
    // une machine chargée pourrait la laisser à côté au-delà de ce délai.
    Object.assign(pa.sim, { x, y: CENTER_TO_FEET, z: z - 3.5, vx: 0, vy: 0, vz: 0 });
    await sleep(MINE.placeCooldown * 1000 + 80);
  };
  for (let i = 0; i < 7; i++) await placeAt(-6 + i * 2, 2);
  const mineCount = arena.minesDebug.filter((m: any) => m.owner === 0).length;
  const hud7 = `${await text(A, '.ammo-mag')} ${await text(A, '.ammo-res')}`;
  await A.p.screenshot({ path: `${SHOTS}/71-explosif-mines.png` });
  check('Clic : 7 mines posées, toutes gardées (pas de limite à 5)', mineCount === 7 && hud7 === '7 / ∞', `${mineCount} mines, HUD ${hud7}`);

  // ------------------------------------------------------------ Grenades à volonté (G)
  Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: -10, vx: 0, vy: 0, vz: 0 });
  await look(A, 0.2, Math.PI);
  await sleep(300);
  const minesBefore = arena.minesDebug.length;
  await A.p.keyboard.press('KeyG');
  const first = await until(() => (launches[0] === 1 ? true : null), 2000);
  check('Touche G : une grenade lancée (et aucune mine posée)', !!first && arena.minesDebug.length === minesBefore, `${launches[0]} lancer(s)`);
  await A.p.keyboard.press('KeyG');
  await sleep(250);
  check('Pas plus d’une grenade par seconde', launches[0] === 1, `${launches[0]} lancer(s)`);
  for (let i = 0; i < 5; i++) {
    await sleep(EXPLOSIVE.grenadeDelay * 1000 + 150);
    await A.p.keyboard.press('KeyG');
  }
  await until(() => (launches[0] === 6 ? true : null), 2000);
  await sleep(200);
  const chipAfter = await text(A, '.gear-chip.grenade');
  await A.p.screenshot({ path: `${SHOTS}/72-explosif-grenades.png` });
  check('Grenades à volonté : 6 lancers d’affilée (une par seconde), réserve toujours « ×∞ »', launches[0] === 6 && chipAfter.includes('×∞'), `${launches[0]} lancers, ${chipAfter}`);

  // ------------------------------------------------------------ Téléphone : MINE et grenade
  Object.assign(pb.sim, { x: -8, y: CENTER_TO_FEET, z: 14, vx: 0, vy: 0, vz: 0 });
  await look(B, -1.2, 0);
  await sleep(600);
  const label = await text(B, '.t-btn.fire .t-lbl');
  const states = await B.p.evaluate(() =>
    Object.fromEntries(['aim', 'reload', 'grenade'].map((k) => [k, !document.querySelector(`.t-btn.${k}`)!.classList.contains('off')])),
  );
  const grenadeLabelB = await text(B, '.t-btn.grenade');
  const cdp = await B.p.context().newCDPSession(B.p);
  const tapBtn = async (sel: string) => {
    const box = (await B.p.locator(sel).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await sleep(100);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await tapBtn('.t-btn.fire');
  const bMine = await until(() => (arena.minesDebug.some((m: any) => m.owner === 1) ? true : null), 2000);
  await sleep(MINE.placeCooldown * 1000 + 100);
  await look(B, 0.2, 0);
  await sleep(200);
  await tapBtn('.t-btn.grenade');
  const bGren = await until(() => (launches[1] >= 1 ? true : null), 2000);
  await sleep(300);
  await B.p.screenshot({ path: `${SHOTS}/73-explosif-mobile.png` });
  check(
    'Téléphone : bouton « MINE » (un appui pose une mine) et bouton grenade « ×∞ » (un appui la lance) ; ni visée ni rechargement',
    label === 'MINE' && states.grenade && !states.aim && !states.reload && !!bMine && !!bGren && grenadeLabelB.includes('∞'),
    `${label}, grenade « ${grenadeLabelB} », mine ${!!bMine}, lancer ${!!bGren}`,
  );

  // ------------------------------------------------------------ Dégâts d'une grenade, manche suivante
  // Bob à 2 m devant Alice, loin des mines ; Alice lance une grenade à ses pieds.
  await sleep(EXPLOSIVE.grenadeDelay * 1000);
  Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: -10, vx: 0, vy: 0, vz: 0 });
  Object.assign(pb.sim, { x: 5, y: CENTER_TO_FEET, z: -7.5, vx: 0, vy: 0, vz: 0 });
  await look(A, -0.9, Math.PI);
  await sleep(300);
  const hpB = pb.hp;
  const roundBefore = room.round;
  const thrownBefore = launches[0];
  await A.p.keyboard.press('KeyG');
  const hurt = await until(() => (pb.hp < hpB || !pb.sim.alive ? true : null), 4000);
  check('Une grenade d’Alice blesse Bob', !!hurt, `PV ${hpB} → ${pb.hp}, ${launches[0] - thrownBefore} lancer`);
  if (pb.sim.alive) pb.hp = 1;
  if (pb.sim.alive) {
    // Bob achevé par une seconde grenade pour finir la manche.
    await sleep(EXPLOSIVE.grenadeDelay * 1000 + 100);
    Object.assign(pb.sim, { x: 5, y: CENTER_TO_FEET, z: -7.5, vx: 0, vy: 0, vz: 0 });
    await A.p.keyboard.press('KeyG');
  }
  await until(() => (room.round !== roundBefore && room.phase === 'playing' ? true : null), 20000);
  await sleep(500);
  check('Manche suivante : toutes les mines ont disparu', room.round !== roundBefore && arena.minesDebug.length === 0, `manche ${room.round}, ${arena.minesDebug.length} mines`);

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
