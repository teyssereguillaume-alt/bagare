// Test navigateur du mode Chasse : deux navigateurs Chromium jouent sur un vrai
// serveur. Le tirage du premier chasseur est fixé (A commence) et la visée de A
// est calculée à partir de la position réelle de B côté serveur (comme un
// joueur qui aurait deviné où se cache la proie) : le tir, la traversée du
// muret, le trou, les points et l'échange des rôles sont ceux du vrai jeu.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:hunt
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { eyePosition } from '../server/src/game/Combat';
import { HUNT, STANCE } from '@shared/constants/hunt';
import { proneToWorld, PRONE_PARTS, type Vec3 } from '@shared/sim/hitbox';
import { SNAP_FLAG } from '@shared/types/protocol';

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
  room.huntRandom = () => 0; // A chasse en premier

  // ------------------------------------------------------------ Salon
  await A.p.locator('.mode-card', { hasText: 'Chasse' }).click();
  const synced = await until(async () => (await text(B, '.mode-card.selected')).includes('Chasse'), 5000);
  const dimmed = await B.p.locator('.class-picker.dimmed').count();
  await B.p.screenshot({ path: `${SHOTS}/16-salon-chasse.png` });
  check('Mode « Chasse » choisi par A, affiché chez B (classes désactivées)', !!synced && room.mode === 'hunt' && dimmed === 1);
  await A.p.getByRole('button', { name: 'PRÊT !' }).click();
  await B.p.getByRole('button', { name: 'PRÊT !' }).click();
  await until(() => room.phase === 'countdown', 5000);
  for (const P of [A, B]) await P.p.mouse.click(480, 270);
  await until(() => room.phase === 'playing', 10000);
  const arena = room.debugArena;
  const [pa, pb] = arena.players;

  // ------------------------------------------------------------ Tour 1 : A chasse, B se cache
  const ia0 = await info(A);
  const ib0 = await until(async () => {
    const i = await info(B);
    return i.stance === STANCE.prone && i.hunt?.step === 'hide' ? i : null;
  }, 3000);
  check('Les deux joueurs sont sur le terrain de chasse', String(ia0.map).endsWith('@chasse') && String(ib0?.map).endsWith('@chasse'), `${ia0.map}`);
  check('A est le chasseur (debout, sniper)', ia0.stance === STANCE.hunter && ia0.weapon === 3 && ia0.hunt?.shooter === 0);
  const centerB = (await until(async () => { const t = await text(B, '.center-msg'); return t.includes('CACHE-TOI') ? t : null; }, 3000)) ?? (await text(B, '.center-msg'));
  check('B est à quatre pattes : regard bas, pas d’arme en main, « CACHE-TOI »', !!ib0 && ib0.eyeY < 1 && ib0.viewModelVisible === false && centerB.includes('CACHE-TOI'), `œil ${ib0?.eyeY?.toFixed(2)} m • ${centerB}`);
  await B.p.screenshot({ path: `${SHOTS}/17-chasse-proie.png` });
  // La cachette ne dure que 3 s : on la prolonge pour laisser au navigateur (lent) le temps d'appuyer.
  if (arena.hunt!.step === 'hide') room.phaseEndsAt += 4000;
  const x0 = pb.sim.x;
  const xA = pa.sim.x;
  const aFrozen = pa.sim.frozen && arena.hunt!.step === 'hide';
  await A.p.keyboard.down('KeyD');
  await B.p.keyboard.down('KeyD');
  await sleep(700);
  await B.p.keyboard.up('KeyD');
  await A.p.keyboard.up('KeyD');
  await sleep(200);
  check('B rampe derrière le muret', Math.abs(pb.sim.x - x0) > 0.4 && pb.sim.stance === STANCE.prone, `${x0.toFixed(2)} → ${pb.sim.x.toFixed(2)}`);
  check('A ne peut pas bouger pendant que B se cache', aFrozen && Math.abs(pa.sim.x - xA) < 0.01, `${xA.toFixed(2)} → ${pa.sim.x.toFixed(2)}`);

  await until(() => arena.hunt!.step === 'aim', 5000);
  await sleep(400);
  const ia1 = await info(A);
  check('A ne voit pas B caché derrière le muret (position non transmise)', ia1.otherVisible === false && (ia1.otherFlags & SNAP_FLAG.hidden) !== 0);
  await A.p.screenshot({ path: `${SHOTS}/18-chasse-chasseur.png` });

  /** Vise un point de la silhouette de la proie (repère local) et tire. */
  const shoot = async (Sh: P, shooter: typeof pa, prey: typeof pb, local: Vec3 | null) => {
    const eye = eyePosition(shooter.sim);
    let yaw = 0;
    let pitch = 0.4; // tir manqué : vers le ciel
    if (local) {
      const t = proneToWorld([prey.sim.x, prey.sim.y, prey.sim.z], prey.sim.yaw, local);
      const d = [t[0] - eye[0], t[1] - eye[1], t[2] - eye[2]];
      const len = Math.hypot(d[0]!, d[1]!, d[2]!);
      yaw = Math.atan2(-d[0]!, -d[2]!);
      pitch = Math.asin(d[1]! / len);
    } else {
      yaw = Math.atan2(-(prey.sim.x - eye[0]), -(prey.sim.z - eye[2]));
    }
    await Sh.p.evaluate(([pt, yw]: number[]) => (window as any).__duelzone.look(pt, yw), [pitch, yaw]);
    await Sh.p.mouse.down({ button: 'right' });
    await sleep(900);
    await Sh.p.evaluate(([pt, yw]: number[]) => (window as any).__duelzone.look(pt, yw), [pitch, yaw]);
    await sleep(200);
    await Sh.p.mouse.down();
    await sleep(60);
    await Sh.p.mouse.up();
    await sleep(100);
    await Sh.p.mouse.up({ button: 'right' });
  };
  const HEAD = PRONE_PARTS[0]!.a;

  await shoot(A, pa, pb, HEAD);
  const res1 = await until(async () => (await info(A)).huntResult, 3000);
  await sleep(300);
  const [ra, rb] = [await info(A), await info(B)];
  const msgA = await text(A, '.center-msg');
  check('Balle dans la tête à travers le muret : +40 points', res1?.part === 'head' && res1?.points === HUNT.points.head && room.scores[0] === 40, `${JSON.stringify(res1)} • ${room.scores.join('-')} • ${msgA}`);
  check('Le muret de B est percé, chez les deux joueurs', ra.wallHoles === 1 && rb.wallHoles === 1 && ra.wallDamage[1] > 0, `trous A ${ra.wallHoles}, B ${rb.wallHoles}`);
  check('Par le trou, A voit maintenant B', ra.otherVisible === true && (ra.otherFlags & SNAP_FLAG.hidden) === 0);
  await A.p.screenshot({ path: `${SHOTS}/19-chasse-touche-trou.png` });

  // ------------------------------------------------------------ Tour 2 : rôles échangés, B manque
  const swapped = await until(async () => {
    const [x, y] = [await info(A), await info(B)];
    return x.hunt?.turn === 1 && x.stance === STANCE.prone && y.stance === STANCE.hunter ? true : null;
  }, 6000);
  check('Tour 2 : les rôles sont échangés (B chasse, A se cache)', !!swapped && arena.hunt!.shooter === 1);
  await until(() => arena.hunt!.step === 'aim', 5000);
  await sleep(300);
  await B.p.screenshot({ path: `${SHOTS}/20-chasse-tour2-B.png` });
  await shoot(B, pb, pa, null);
  const res2 = await until(async () => {
    const r = (await info(B)).huntResult;
    return r && r.turn === 1 ? r : null;
  }, 3000);
  const msgB = await text(B, '.center-msg');
  check('Tir raté : aucun point', !!res2 && res2.part === null && res2.points === 0 && room.scores[1] === 0 && msgB.includes('RATÉ') && msgB.includes('indemne'), msgB);

  // ------------------------------------------------------------ Tour 3 : A atteint 100 points
  await until(() => arena.hunt!.turn === 2 && arena.hunt!.step === 'aim', 9000);
  await sleep(300);
  room.scores[0] = 70; // raccourci : A a déjà 70 points
  await shoot(A, pa, pb, HEAD);
  const end = await until(() => room.phase === 'matchEnd', 7000);
  await A.p.waitForSelector('.results:not(.hidden) .verdict', { timeout: 10000 });
  await sleep(800);
  const verdict = await text(A, '.results .verdict');
  const tag = await text(A, '.results .mode-tag');
  await A.p.screenshot({ path: `${SHOTS}/21-chasse-victoire.png` });
  check('A atteint 100 points avec plus de 40 d’avance : victoire', !!end && room.matchWinner === 0 && verdict.includes('VICTOIRE') && tag.includes('Chasse'), `${verdict} • ${tag} • ${room.scores.join('-')}`);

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
