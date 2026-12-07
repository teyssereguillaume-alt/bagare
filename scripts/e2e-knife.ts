// Test navigateur du mode « Corps à corps » : Alice (ordinateur) crée la salle et
// choisit le mode, Bob la rejoint sur un téléphone. Vérifie, sur un vrai serveur :
// arène imposée (pénitencier, autres arènes grisées), piégeur grisé, couteau en
// main (HUD « COUTEAU », pas de grenade), trois coups de face pour éliminer, un
// seul dans le dos, geste du couteau vu par l'adversaire, bouton « COUP » sur
// téléphone, touche G sans effet. Les joueurs sont placés côté serveur.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:knife
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { CENTER_TO_FEET } from '@shared/constants/game';
import { KNIFE } from '@shared/constants/knife';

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
  // Alice part de la ville miniature : le mode doit imposer le pénitencier.
  await A.p.locator('.map-card', { hasText: 'Ville' }).click();
  await until(() => (room.mapId === 'mini-city' ? true : null), 5000);
  await A.p.locator('.mode-card', { hasText: 'Corps à corps' }).click();
  const synced = await until(async () => ((await text(B, '.mode-card.selected')).includes('Corps à corps') ? true : null), 5000);
  const mapsOf = (P: P) =>
    P.p.evaluate(() =>
      Array.from(document.querySelectorAll('.map-card')).map((c) => `${c.querySelector('.map-name')!.textContent}:${c.classList.contains('selected') ? 'sel' : (c as HTMLButtonElement).disabled ? 'off' : 'on'}`),
    );
  const mapsA = await until(async () => {
    const m: string[] = await mapsOf(A);
    return m.some((x) => x === 'Pénitencier:sel') ? m : null;
  }, 5000);
  const mapsB: string[] = await mapsOf(B);
  const lockedOk = (m: string[] | null) => !!m && m.filter((x) => x.endsWith(':off')).length === 4 && m.includes('Pénitencier:sel');
  const trapperOff = await A.p.evaluate(() => document.querySelector('.class-card[data-class="trapper"]')!.classList.contains('unavailable'));
  const note = await text(A, '.lobby .muted.small');
  await A.p.locator('.map-card', { hasText: 'Pénitencier' }).scrollIntoViewIfNeeded();
  await A.p.screenshot({ path: `${SHOTS}/80-couteau-salon.png` });
  check(
    'Salon : « Corps à corps » choisi (synchronisé), arène imposée : pénitencier, les 4 autres grisées ; piégeur grisé ; règles affichées',
    !!synced && room.mapId === 'prison' && lockedOk(mapsA) && lockedOk(mapsB) && trapperOff && note.includes('Corps à corps') && note.includes('dans le dos'),
    `${room.mapId} • ${mapsA?.join(' ')} • ${note.slice(0, 60)}`,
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

  // ------------------------------------------------------------ Couteau en main
  const ia = await until(async () => {
    const i = await info(A);
    return i.knife && i.map === 'prison' ? i : null;
  }, 3000);
  const ib = await info(B);
  await sleep(300);
  const hudA = `${await text(A, '.weapon-name')} ${await text(A, '.ammo-mag')}`;
  const grenadeHidden = !(await A.p.locator('.gear-chip.grenade').isVisible());
  const slotsHidden = !(await A.p.locator('.weapon-slots').isVisible());
  await A.p.screenshot({ path: `${SHOTS}/81-couteau-en-main.png` });
  check(
    'En jeu (pénitencier) : couteau en main pour les deux, HUD « COUTEAU », ni armes ni grenade',
    !!ia && ib.knife && hudA.startsWith('COUTEAU') && grenadeHidden && slotsHidden,
    `${hudA}, grenade ${grenadeHidden ? 'masquée' : 'visible'}`,
  );

  // ------------------------------------------------------------ Trois coups de face
  // Hall ouest : Alice regarde vers -z, Bob 1,5 m devant elle, face à elle.
  const face = () => {
    Object.assign(pa.sim, { x: -24, y: CENTER_TO_FEET, z: 10, vx: 0, vy: 0, vz: 0 });
    Object.assign(pb.sim, { x: -24, y: CENTER_TO_FEET, z: 8.5, vx: 0, vy: 0, vz: 0 });
  };
  face();
  await look(A, -0.15, 0);
  await look(B, 0, Math.PI);
  await sleep(400);
  const stab = async () => {
    await A.p.mouse.down();
    await sleep(60);
    await A.p.mouse.up();
  };
  const slashesBefore = (await info(B)).seenSlashes;
  await stab();
  const hit1 = await until(() => (pb.hp === 100 - KNIFE.damage ? true : null), 2000);
  await sleep(70);
  await A.p.screenshot({ path: `${SHOTS}/82-couteau-coup.png` });
  const seenB = await until(async () => ((await info(B)).seenSlashes > slashesBefore ? true : null), 2000);
  await B.p.screenshot({ path: `${SHOTS}/83-couteau-vu-par-bob.png` });
  const ia1 = await info(A);
  check(
    'Clic : coup de couteau (geste à l’écran d’Alice) qui blesse Bob de 34 PV ; Bob voit le geste',
    !!hit1 && ia1.slashes >= 1 && !!seenB,
    `PV ${pb.hp}, coups ${ia1.slashes}`,
  );
  await sleep(KNIFE.cooldown * 1000 + 100);
  face();
  await stab();
  await until(() => (pb.hp === 100 - 2 * KNIFE.damage ? true : null), 2000);
  await sleep(KNIFE.cooldown * 1000 + 100);
  const round1 = room.round;
  face();
  await stab();
  const dead = await until(() => (!pb.sim.alive ? true : null), 2000);
  const feed = await until(async () => {
    const f = await text(A, '.killfeed');
    return f.includes('Couteau') ? f : null;
  }, 2000);
  check('Trois coups de face éliminent Bob ; fil des éliminations « [Couteau] »', !!dead && !!feed && !feed.includes('DOS'), feed ?? '');

  // ------------------------------------------------------------ Dans le dos
  await until(() => (room.round !== round1 && room.phase === 'playing' ? true : null), 20000);
  await until(() => room.frozenUntil < Date.now() - 200, 6000);
  Object.assign(pa.sim, { x: -24, y: CENTER_TO_FEET, z: 10, vx: 0, vy: 0, vz: 0 });
  Object.assign(pb.sim, { x: -24, y: CENTER_TO_FEET, z: 8.5, vx: 0, vy: 0, vz: 0 });
  await look(A, -0.15, 0);
  await look(B, 0, 0); // Bob tourne le dos à Alice
  await sleep(400);
  const round2 = room.round;
  await stab();
  const backstab = await until(() => (!pb.sim.alive ? true : null), 2000);
  const feed2 = await until(async () => {
    const f = await text(A, '.killfeed');
    return f.includes('DANS LE DOS') ? f : null;
  }, 2000);
  check('Un seul coup dans le dos élimine Bob (« DANS LE DOS »)', !!backstab && !!feed2, feed2 ?? `PV ${pb.hp}`);

  // ------------------------------------------------------------ Téléphone : bouton COUP, touche G
  await until(() => (room.round !== round2 && room.phase === 'playing' ? true : null), 20000);
  await until(() => room.frozenUntil < Date.now() - 200, 6000);
  // Bob regarde vers +z, Alice 1,5 m devant lui.
  Object.assign(pb.sim, { x: -24, y: CENTER_TO_FEET, z: 8.5, vx: 0, vy: 0, vz: 0 });
  Object.assign(pa.sim, { x: -24, y: CENTER_TO_FEET, z: 10, vx: 0, vy: 0, vz: 0 });
  await look(B, -0.15, Math.PI);
  await look(A, 0, 0);
  await sleep(500);
  const label = await text(B, '.t-btn.fire .t-lbl');
  const states = await B.p.evaluate(() =>
    Object.fromEntries(['aim', 'reload', 'grenade'].map((k) => [k, !document.querySelector(`.t-btn.${k}`)!.classList.contains('off')])),
  );
  const cdp = await B.p.context().newCDPSession(B.p);
  const box = (await B.p.locator('.t-btn.fire').boundingBox())!;
  const hpA = pa.hp;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 }] });
  await sleep(90);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const bHit = await until(() => (pa.hp < hpA ? true : null), 2000);
  await sleep(60);
  await B.p.screenshot({ path: `${SHOTS}/84-couteau-mobile.png` });
  check(
    'Téléphone : bouton « COUP » (un appui blesse Alice) ; ni visée, ni rechargement, ni grenade',
    label === 'COUP' && !states.aim && !states.reload && !states.grenade && !!bHit,
    `${label}, PV Alice ${hpA} → ${pa.hp}`,
  );
  await A.p.keyboard.press('KeyG');
  await sleep(400);
  check('Touche G : aucune grenade lancée', arena.grenades.length === 0 && pa.grenades === 0, `${arena.grenades.length} grenade(s)`);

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
