// Test navigateur du mode Cache-cache : deux navigateurs Chromium jouent sur un
// vrai serveur. Le tirage du premier chercheur est fixé (A cherche d'abord) ;
// pour ne pas attendre 20 s de cachette et 3 min de recherche, les échéances
// sont avancées côté serveur, et les joueurs sont placés face à face pour que
// le tir de A vise l'objet de B sans avoir à le chercher à la souris. Le
// déguisement, le bouton E, l'onde, la flashbang, les tirs (ratés et réussis) et les manches
// restent ceux du vrai jeu.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:cache
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { eyePosition } from '../server/src/game/Combat';
import { CENTER_TO_FEET } from '@shared/constants/game';
import { HIDESEEK } from '@shared/constants/hideseek';
import { STANCE } from '@shared/constants/hunt';
import { disguiseToWorld } from '@shared/sim/disguise';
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
  room.seekRandom = () => 0; // A cherche en premier

  // ------------------------------------------------------------ Salon
  await A.p.locator('.mode-card', { hasText: 'Cache-cache' }).click();
  const synced = await until(async () => (await text(B, '.mode-card.selected')).includes('Cache-cache'), 5000);
  const dimmed = await B.p.locator('.class-picker.dimmed').count();
  await B.p.locator('.mode-card.selected').scrollIntoViewIfNeeded();
  await sleep(300);
  await B.p.screenshot({ path: `${SHOTS}/22-salon-cache-cache.png` });
  check('Mode « Cache-cache » choisi par A, affiché chez B (classes désactivées)', !!synced && room.mode === 'hideseek' && dimmed === 1);

  const startRound = async (n: number) => {
    await until(() => room.round === n && room.phase === 'countdown', 15000);
    for (const P of [A, B]) await P.p.mouse.click(480, 270);
    await until(() => room.round === n && room.phase === 'playing', 10000);
    await sleep(600);
  };
  await A.p.getByRole('button', { name: 'PRÊT !' }).click();
  await B.p.getByRole('button', { name: 'PRÊT !' }).click();
  await startRound(1);
  const arena = room.debugArena;
  const [pa, pb] = arena.players;
  const hs = () => arena.hideSeek!;

  // ------------------------------------------------------------ Manche 1 : cachette
  const ia = await info(A);
  const ib = await info(B);
  check('A cherche : yeux bandés, ne voit ni B ni son objet', ia.blindfold === true && ia.otherVisible === false && ia.disguiseShown[1] === false && (ia.otherFlags & SNAP_FLAG.hidden) !== 0, JSON.stringify({ blind: ia.blindfold, d: ia.disguiseShown }));
  check('B se cache : déguisé en objet, vue à la 3ᵉ personne, sans arme', ib.thirdPerson === true && ib.disguiseShown[1] === true && ib.disguiseIndex[1] === hs().disguise[1]! && ib.viewModelVisible === false && pb.sim.stance === STANCE.prop, JSON.stringify({ tp: ib.thirdPerson, d: ib.disguiseShown, di: ib.disguiseIndex, hd: hs().disguise[1]!, vm: ib.viewModelVisible }));
  const modeB = await text(B, '.mode-info');
  check('HUD de B : déguisement et bouton E affichés', modeB.includes('Tu es') && modeB.includes('E'), modeB);
  await A.p.screenshot({ path: `${SHOTS}/23-cache-yeux-bandes.png` });
  await B.p.screenshot({ path: `${SHOTS}/24-cache-deguise-3e-personne.png` });

  const before = hs().disguise[1]!;
  await B.p.keyboard.press('KeyE');
  const changed = await until(async () => {
    const i = await info(B);
    return hs().disguise[1]! !== before && i.disguiseIndex[1] === hs().disguise[1]! ? i : null;
  }, 3000);
  const cdOk = await until(async () => {
    const i = await info(B);
    return i.hideSeek?.cooldown > HIDESEEK.disguiseCooldown - 3 ? i : null;
  }, 2000);
  await sleep(400);
  const notice = await text(B, '.notice');
  check('Touche E : nouvel objet au hasard, recharge de 30 s', !!changed && !!cdOk && notice.includes('Tu es maintenant'), `${before} → ${hs().disguise[1]!} • ${notice}`);
  await B.p.keyboard.press('KeyE');
  await sleep(500);
  check('Touche E pendant la recharge : refusée', hs().disguise[1]! === changed?.disguiseIndex[1]);
  const z0 = pb.sim.z;
  const x0 = pb.sim.x;
  await B.p.keyboard.down('KeyW');
  await sleep(600);
  await B.p.keyboard.up('KeyW');
  check('B se déplace déguisé ; A est bloqué', Math.hypot(pb.sim.x - x0, pb.sim.z - z0) > 0.5 && pa.sim.frozen);

  // ------------------------------------------------------------ Recherche
  room.phaseEndsAt = 1; // fin de la cachette
  await until(() => hs().step === 'seek', 3000);
  /** A et B face à face (5 m), A regarde B. */
  const faceOff = async () => {
    Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: 7, vx: 0, vy: 0, vz: 0 });
    Object.assign(pb.sim, { x: 5, y: CENTER_TO_FEET, z: 2, vx: 0, vy: 0, vz: 0 });
    await A.p.evaluate(() => (window as any).__duelzone.look(-0.12, 0));
    await sleep(700);
  };
  await faceOff();
  const ia2 = await until(async () => {
    const i = await info(A);
    return i.disguiseShown[1] && !i.blindfold ? i : null;
  }, 3000);
  check('Recherche : A voit l’objet de B (pas son personnage)', !!ia2 && ia2.otherVisible === false && ia2.disguiseIndex[1] === hs().disguise[1]!);
  await A.p.screenshot({ path: `${SHOTS}/25-cache-chercheur-voit-objet.png` });

  // A regarde sur le côté (vers -x) : B est devant lui à l'origine, donc à sa droite.
  await A.p.evaluate(() => (window as any).__duelzone.look(-0.05, Math.PI / 2));
  await sleep(400);
  const want = Math.atan2(-(pb.sim.x - pa.sim.x), -(pb.sim.z - pa.sim.z));
  hs().nextHint = 1; // indice immédiat
  const waved = await until(async () => {
    const [x, y] = [await info(A), await info(B)];
    return x.waves === 1 && y.waves === 1 ? x : null;
  }, 3000);
  await sleep(700);
  const noticeA = await text(A, '.notice');
  const noticeB = await text(B, '.notice');
  const [ia3, ib3] = [await info(A), await info(B)];
  await A.p.screenshot({ path: `${SHOTS}/26-cache-onde-direction.png` });
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  check(
    'Indice : le chercheur ne reçoit que la direction de B (le joueur caché : rien)',
    !!waved && ia3.lastHintDir !== null && Math.abs(wrap(ia3.lastHintDir - want)) < 0.02 && ib3.lastHintDir === null && noticeA.includes('direction') && noticeB.includes('direction'),
    `dir ${ia3.lastHintDir} / attendu ${want.toFixed(3)} • ${noticeA} • ${noticeB}`,
  );
  const rel = wrap(ia3.yaw - (ia3.lastHintDir ?? 0));
  check('Flèche de l’onde autour du viseur : à droite quand A regarde ailleurs', ia3.hintArrow && Math.abs(rel - Math.PI / 2) < 0.15, `rel ${rel.toFixed(2)}`);
  const ia4 = await until(async () => {
    const i = await info(A);
    return !i.hintArrow ? i : null;
  }, 6000);
  check('La flèche disparaît après quelques secondes', !!ia4);
  await A.p.evaluate(() => (window as any).__duelzone.look(-0.12, 0));
  await sleep(300);

  // ------------------------------------------------------------ Flashbang
  // B se tourne vers A et lance sa flashbang (G) vers le sol, entre eux deux.
  await B.p.evaluate(() => (window as any).__duelzone.look(-1.0, Math.PI));
  await sleep(300);
  await B.p.keyboard.press('KeyG');
  const blindAt = Date.now();
  // Tout est relevé dès que l'écran blanc est vu (le navigateur de test est lent).
  const blinded = await until(async () => {
    const i = await info(A);
    return i.flashed === 1 ? { i, srv: arena.seekerBlind(), b: await info(B), modeB: await text(B, '.mode-info') } : null;
  }, 4000);
  const blindStart = Date.now();
  const ia5 = blinded?.i ?? (await info(A));
  const ib5 = blinded?.b ?? (await info(B));
  const noticeFlA = await text(A, '.notice');
  const noticeFlB = await text(B, '.notice');
  await A.p.screenshot({ path: `${SHOTS}/26b-cache-flash-aveugle.png` });
  await B.p.screenshot({ path: `${SHOTS}/26c-cache-flash-lanceur.png` });
  check(
    'Flashbang (G) de B : A est aveuglé (écran blanc), B ne l’est pas',
    !!blinded && ib5.flashed === 0 && ia5.flashes === 1 && ib5.flashes === 1 && noticeFlA.includes('aveuglé') && noticeFlB.includes('aveuglé'),
    `${Date.now() - blindAt} ms • ${noticeFlA} • ${noticeFlB}`,
  );
  check('Aveuglé : A ne reçoit plus la position ni l’objet de B', !!blinded?.srv && ia5.disguiseShown[1] === false && ia5.otherVisible === false);
  const modeFlB = blinded?.modeB ?? '';
  const flCd = Number(/G dans (\d+) s/.exec(modeFlB)?.[1] ?? -1);
  check('Recharge de la flashbang affichée chez B (15 s)', flCd > 8 && flCd <= HIDESEEK.flashCooldown, modeFlB);
  const cleared = await until(async () => {
    const i = await info(A);
    return i.flashed === 0 && i.disguiseShown[1] ? i : null;
  }, 6000);
  const blindFor = Date.now() - blindStart;
  check('Au bout de 4 s, A voit de nouveau (et l’objet de B réapparaît)', !!cleared && hs().blindMs === HIDESEEK.flashBlind * 1000 && blindFor < 6000, `${hs().blindMs} ms côté serveur • vu de nouveau ${blindFor} ms après la détection`);
  await B.p.evaluate(() => (window as any).__duelzone.look(0, 0));
  await sleep(200);

  /** A tire avec la Tornade dans une direction. */
  const fire = async (pitch: number, yaw: number) => {
    await A.p.keyboard.press('Digit2');
    await sleep(500);
    await A.p.evaluate(([pt, yw]: number[]) => (window as any).__duelzone.look(pt, yw), [pitch, yaw]);
    await sleep(150);
    await A.p.mouse.down();
    await sleep(80);
    await A.p.mouse.up();
    await sleep(500);
  };
  await fire(0, Math.PI / 2); // vers le côté : raté
  const penal = await until(() => (pa.hp === 100 - HIDESEEK.missPenalty ? true : null), 2000);
  const noticeMiss = await text(A, '.notice');
  check('Tir raté : le chercheur perd 4 PV', !!penal && pb.hp === 100 && noticeMiss.includes('Raté'), `${pa.hp} PV • B ${pb.hp} • ${noticeMiss}`);

  await faceOff();
  pb.hp = 1;
  const def = arena.disguises[hs().disguise[1]!]!;
  const eye = eyePosition(pa.sim);
  const tgt = disguiseToWorld([pb.sim.x, pb.sim.y - CENTER_TO_FEET, pb.sim.z], pb.sim.yaw, def.parts[0]!.c);
  const d = [tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]];
  await fire(Math.atan2(d[1]!, Math.hypot(d[0]!, d[2]!)), Math.atan2(-d[0]!, -d[2]!));
  const found = await until(() => room.phase === 'roundEnd', 3000);
  await sleep(400);
  const banner = await text(A, '.banner');
  await A.p.screenshot({ path: `${SHOTS}/27-cache-trouve.png` });
  check(`Tir sur l’objet (${def.name}) : B est trouvé, A gagne la manche`, !!found && room.lastRoundReason === 'found' && room.scores[0] === 1 && banner.includes('Cachette trouvée'), `${banner} • ${room.phase} • B ${pb.hp} PV • A ${pa.hp} PV • ${JSON.stringify({ a: [pa.sim.x, pa.sim.z, pa.sim.yaw, pa.sim.weapon, pa.sim.mag[1]], b: [pb.sim.x, pb.sim.z, pb.sim.yaw], tgt })}`);

  // ------------------------------------------------------------ Manche 2 : rôles échangés
  await startRound(2);
  const [ja, jb] = [await info(A), await info(B)];
  check('Manche 2 : A se cache (déguisé, 3ᵉ personne), B a les yeux bandés', ja.thirdPerson === true && pa.sim.stance === STANCE.prop && jb.blindfold === true && hs().seeker === 1, JSON.stringify({ thirdPerson: ja.thirdPerson, stance: pa.sim.stance, blindfold: jb.blindfold, seeker: hs().seeker, phase: room.phase }));
  room.phaseEndsAt = 1;
  await until(() => hs().step === 'seek', 3000);
  room.phaseEndsAt = 1; // 3 minutes écoulées
  const escaped = await until(() => room.phase === 'roundEnd', 3000);
  check('Introuvable jusqu’à la fin du temps : A gagne la manche', !!escaped && room.lastRoundReason === 'escaped' && room.scores[0] === 2 && room.scores[1] === 0, room.scores.join('-'));

  // ------------------------------------------------------------ Manche 3 : victoire
  await startRound(3);
  room.phaseEndsAt = 1;
  await until(() => hs().step === 'seek', 3000);
  await faceOff();
  pb.hp = 1;
  const def3 = arena.disguises[hs().disguise[1]!]!;
  const eye3 = eyePosition(pa.sim);
  const t3 = disguiseToWorld([pb.sim.x, pb.sim.y - CENTER_TO_FEET, pb.sim.z], pb.sim.yaw, def3.parts[0]!.c);
  const d3 = [t3[0] - eye3[0], t3[1] - eye3[1], t3[2] - eye3[2]];
  await fire(Math.atan2(d3[1]!, Math.hypot(d3[0]!, d3[2]!)), Math.atan2(-d3[0]!, -d3[2]!));
  const end = await until(() => room.phase === 'matchEnd', 5000);
  await A.p.waitForSelector('.results:not(.hidden) .verdict', { timeout: 10000 });
  await sleep(800);
  const verdict = await text(A, '.results .verdict');
  const tag = await text(A, '.results .mode-tag');
  await A.p.screenshot({ path: `${SHOTS}/28-cache-victoire.png` });
  check('3 manches à 0 : victoire de A', !!end && room.matchWinner === 0 && verdict.includes('VICTOIRE') && tag.includes('Cache-cache'), `${verdict} • ${tag} • ${room.scores.join('-')}`);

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
