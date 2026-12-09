// Test navigateur du Bedwars en équipes (étape 4) : quatre joueurs (Alice,
// Bob, Chloé, Dan) sur un vrai serveur. Vérifie : format « Équipes » choisi
// dans le salon (synchronisé), répartition alternée, changement d'équipe avec
// avertissement de déséquilibre ; en jeu, une base et un lit par équipe,
// couleurs Rouge / Bleu (personnages, bras, lits, tableau des scores) ; pas de
// tir allié (la balle traverse le coéquipier et touche l'adversaire) ; pas
// d'invite sur le lit de son équipe ; le lit adverse tombe pour toute
// l'équipe ; victoire de la dernière équipe en jeu (écran de résultats).
// Les joueurs sont placés côté serveur.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:teams
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { CENTER_TO_FEET } from '@shared/constants/game';
import { BEDWARS, TEAMS } from '@shared/constants/bedwars';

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
// Quatre pages rendues par le processeur : les trois autres joueurs en petite
// fenêtre, pour garder assez d'images par seconde (et d'entrées) à chacun.
const mk = async (small = false): Promise<P> => {
  const p = await (await browser.newContext({ viewport: small ? { width: 640, height: 360 } : { width: 960, height: 540 } })).newPage();
  const errs: string[] = [];
  p.on('pageerror', (e: Error) => errs.push(e.message));
  await p.goto(base);
  await p.waitForSelector('#boot', { state: 'detached', timeout: 60000 });
  return { p, errs };
};
const info = (P: P) => P.p.evaluate(() => (window as any).__duelzone.info());
const text = async (P: P, sel: string) => ((await P.p.locator(sel).first().textContent().catch(() => '')) ?? '').trim();
const look = (P: P, pitch: number, yaw?: number) => P.p.evaluate(([p, y]: [number, number | undefined]) => (window as any).__duelzone.look(p, y), [pitch, yaw]);
const RED = TEAMS[0].color;
const BLUE = TEAMS[1].color;

let exitCode = 0;
try {
  const A = await mk();
  await A.p.getByRole('button', { name: 'CRÉER UNE SALLE' }).first().click();
  await A.p.locator('.dialog input[type=text]').fill('Alice');
  await A.p.getByRole('button', { name: 'CRÉER', exact: true }).click();
  await A.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const code = (await A.p.locator('.lobby .code').textContent())!.trim();
  const others: P[] = [];
  for (const name of ['Bob', 'Chloé', 'Dan']) {
    const X = await mk(true);
    await X.p.getByRole('button', { name: 'REJOINDRE UNE SALLE' }).click();
    await X.p.locator('.code-input').fill(code);
    await X.p.locator('.dialog input[type=text]').nth(1).fill(name);
    await X.p.getByRole('button', { name: 'REJOINDRE', exact: true }).click();
    await X.p.waitForSelector('.lobby .code', { timeout: 10000 });
    others.push(X);
  }
  const [B, C, D] = others as [P, P, P];
  const all = [A, B, C, D];
  const room = srv.game.rooms.get(code)!;

  // ------------------------------------------------------------ Salon : format et équipes
  const formatHidden = await A.p.locator('.format-box').evaluate((e: Element) => e.classList.contains('hidden'));
  await A.p.locator('.mode-card', { hasText: 'Bedwars' }).click();
  await until(() => (room.mode === 'bedwars' ? true : null), 5000);
  const formatShown = await until(async () => ((await A.p.locator('.format-box').evaluate((e: Element) => !e.classList.contains('hidden'))) ? true : null), 3000);
  check('Salon : le choix Solo / Équipes n’apparaît qu’en Bedwars (Solo par défaut)', formatHidden && !!formatShown && (await text(A, '.format-card.selected')).includes('SOLO'));

  await B.p.locator('.format-card', { hasText: 'ÉQUIPES' }).click();
  const cols = async (P: P) =>
    P.p.evaluate(() =>
      Array.from(document.querySelectorAll('.team-col')).map((c) => Array.from(c.querySelectorAll('.pname')).map((n) => (n.textContent ?? '').replace(' (toi)', ''))),
    );
  const split = await until(async () => {
    const lists = await Promise.all(all.map(cols));
    return lists.every((l) => JSON.stringify(l) === JSON.stringify([['Alice', 'Chloé'], ['Bob', 'Dan']])) ? lists[0] : null;
  }, 5000);
  const note = await text(A, '.lobby .muted.small');
  check(
    'Format « Équipes » choisi par Bob : les quatre salons montrent Rouge (Alice, Chloé) contre Bleu (Bob, Dan), règles d’équipe affichées',
    !!split && (await text(D, '.format-card.selected')).includes('ÉQUIPES') && note.includes('Rouge contre Bleu') && note.includes('pas de tir allié'),
    JSON.stringify(split),
  );

  // Dan passe Rouge (3 contre 1 : avertissement), puis Chloé passe Bleu (2 contre 2).
  await D.p.locator('.team-join.team0').click();
  const warn = await until(async () => {
    const h = await text(A, '.lobby-hint');
    return h.includes('déséquilibrées') ? h : null;
  }, 3000);
  await A.p.locator('.lobby-players').scrollIntoViewIfNeeded();
  await A.p.screenshot({ path: `${SHOTS}/110-equipes-desequilibrees.png` });
  await C.p.locator('.team-join.team1').click();
  const swapped = await until(async () => {
    const l = await cols(A);
    return JSON.stringify(l) === JSON.stringify([['Alice', 'Dan'], ['Bob', 'Chloé']]) ? l : null;
  }, 3000);
  const warnGone = !(await text(A, '.lobby-hint')).includes('déséquilibrées');
  await A.p.locator('.lobby-players').scrollIntoViewIfNeeded();
  await A.p.screenshot({ path: `${SHOTS}/111-equipes-salon.png` });
  check(
    'Changement d’équipe : Dan rejoint Rouge (avertissement 3 contre 1), Chloé rejoint Bleu (2 contre 2, avertissement levé)',
    !!warn && !!swapped && warnGone && JSON.stringify(room.team.slice(0, 4)) === '[0,1,1,0]',
    `${warn ?? 'pas d’avertissement'} • ${JSON.stringify(swapped)} • ${room.team.slice(0, 4).join('')} • levé ${warnGone}`,
  );

  // ------------------------------------------------------------ Lancement
  for (const X of all) {
    await sleep(300);
    const btn = X.p.getByRole('button', { name: 'PRÊT !' });
    await btn.scrollIntoViewIfNeeded();
    await btn.click();
  }
  await until(() => room.phase === 'countdown', 6000);
  for (const X of all) await X.p.mouse.click(X === A ? 480 : 320, X === A ? 270 : 180);
  await until(() => room.phase === 'playing', 10000);
  await until(() => room.frozenUntil < Date.now() - 200, 6000);
  const arena = room.debugArena as any;
  const [pa, pb, pc, pd] = arena.players;
  const hurt = (victim: number, attacker: number | null, damage: number) =>
    arena.applyDamage({ attacker, victim, damage, headshot: false, weapon: 1, from: [0, 1, 0], at: [0, 1, 0] });

  const ia = await until(async () => {
    const i = await info(A);
    return i.bedViews === 2 && i.bedwars ? i : null;
  }, 5000);
  const sameBase = arena.bases[0] === arena.bases[3] && arena.bases[1] === arena.bases[2] && Math.abs(arena.bases[0] - arena.bases[1]) === 3;
  const views = await Promise.all(all.map(info));
  const colorsOk = views.every((v: any) => v.bedViews === 2 && JSON.stringify([...v.bedColors].sort()) === JSON.stringify([RED, BLUE].sort()));
  const av = ia?.avatarColors ?? [];
  const avatarsOk = av[1] === BLUE && av[2] === BLUE && av[3] === RED && ia?.armColor === RED && views[1].armColor === BLUE;
  const boxes = await A.p.evaluate(() => ({
    red: document.querySelectorAll('.score-side.left .score-box.team0').length,
    blue: document.querySelectorAll('.score-side.right .score-box.team1').length,
  }));
  const modeInfo = await text(A, '.mode-info');
  check(
    'En jeu : une base par équipe (face à face), deux lits affichés (rouge et bleu) chez tous ; tableau Rouge à gauche, Bleu à droite',
    !!ia && sameBase && colorsOk && boxes.red === 2 && boxes.blue === 2 && modeInfo.includes('Rouge') && modeInfo.includes('lit de ton équipe'),
    `bases ${arena.bases.slice(0, 4).join('/')} • ${modeInfo.slice(0, 70)}`,
  );
  check(
    'Couleurs d’équipe : personnages (Dan rouge, Bob et Chloé bleus) et bras en vue subjective',
    avatarsOk,
    av.map((c: number) => c.toString(16)).join(' '),
  );

  // Le rendu par le processeur de quatre pages fait tomber Alice sous 4 images/s :
  // ses entrées arrivent espacées et sa vue des autres joueurs a du retard. Les trois
  // autres pages sont gelées le temps de l'action (comme des onglets en arrière-plan).
  const freeze = async (P: P, on: boolean) => {
    const cdp = await P.p.context().newCDPSession(P.p);
    await cdp.send('Page.setWebLifecycleState', { state: on ? 'frozen' : 'active' });
  };

  // ------------------------------------------------------------ Pas de tir allié
  // Alice tire vers l'est : Dan (coéquipier) devant elle, Bob (adversaire) derrière Dan.
  const at = (p: any, x: number, z: number) => Object.assign(p.sim, { x, y: CENTER_TO_FEET, z, vx: 0, vy: 0, vz: 0 });
  at(pa, -4, -7);
  at(pd, -1, -7);
  at(pb, 2, -7);
  at(pc, 0, 7);
  await look(A, 0, -Math.PI / 2);
  for (const X of [B, C, D]) await freeze(X, true);
  // Le tireur doit voir Bob à sa nouvelle place (compensation de latence).
  await until(async () => {
    const f = ((await info(A)).foes ?? []) as { slot: number; pos: number[] | null }[];
    return f.some((o) => o.slot === 1 && !!o.pos && Math.abs(o.pos[0]! - 2) < 0.3 && Math.abs(o.pos[2]! + 7) < 0.3) ? true : null;
  }, 3000);
  await sleep(400);
  await A.p.screenshot({ path: `${SHOTS}/112-equipes-tir-allie.png` });
  const hpD = pd.hp;
  const hpB = pb.hp;
  const magBefore = pa.sim.mag[0];
  const synced = await info(A);
  // Tir sans viser : la dispersion peut faire rater Bob ; jusqu'à trois balles, toutes à travers Dan.
  let hitBob: boolean | null = null;
  for (let shot = 0; shot < 3 && !hitBob; shot++) {
    await A.p.mouse.down();
    await sleep(60);
    await A.p.mouse.up();
    hitBob = await until(() => (pb.hp < hpB ? true : null), 1500);
  }
  for (const X of [B, C, D]) await freeze(X, false);
  check('Pas de tir allié : les balles d’Alice traversent Dan (indemne) et touchent Bob derrière lui', !!hitBob && pd.hp === hpD, `Dan ${pd.hp} • Bob ${pb.hp} • chargeur ${magBefore}→${pa.sim.mag[0]} • arme ${pa.sim.weapon} • lacet ${pa.sim.yaw.toFixed(2)} • Alice ${pa.sim.x.toFixed(1)},${pa.sim.z.toFixed(1)} • vue ${JSON.stringify(synced.foes?.find((o: any) => o.slot === 1)?.pos?.map((v: number) => +v.toFixed(1)))} • ${synced.fps} i/s • verrou ${synced.locked ?? '?'}`);

  // ------------------------------------------------------------ Lits
  const besideBed = (p: any, owner: number) => {
    const bed = arena.bedBox(owner);
    const phi = Math.atan2(bed.pos[0], bed.pos[2]);
    Object.assign(p.sim, { x: bed.pos[0] - Math.sin(phi) * 1.6, y: CENTER_TO_FEET, z: bed.pos[2] - Math.cos(phi) * 1.6, vx: 0, vy: 0, vz: 0 });
    return phi + Math.PI;
  };
  at(pb, 0, -6);
  at(pc, 0, 6);
  await look(D, -0.45, besideBed(pd, 0));
  await sleep(800);
  const dInfo = await info(D);
  await D.p.keyboard.down('KeyF');
  await sleep(BEDWARS.breakTime * 1000 * 1.2);
  await D.p.keyboard.up('KeyF');
  check(
    'Dan, à côté du lit de son équipe : aucune invite, F maintenu ne casse rien',
    dInfo.bedwars?.target === -1 && !(dInfo.usePrompt ?? '').includes('détruire') && arena.beds[0] && arena.beds[3],
    dInfo.usePrompt ?? 'pas d’invite',
  );

  at(pd, 0, -6);
  await look(A, -0.45, besideBed(pa, 1));
  const prompt = await until(async () => {
    const i = await info(A);
    return i.usePrompt && i.bedwars?.target >= 0 ? i.usePrompt : null;
  }, 3000);
  for (const X of [B, C, D]) await freeze(X, true);
  await sleep(300);
  const fpsHold = (await info(A)).fps;
  await A.p.keyboard.down('KeyF');
  const broken = await until(() => (!arena.beds[1] ? true : null), BEDWARS.breakTime * 1000 + 2000);
  await A.p.keyboard.up('KeyF');
  for (const X of [B, C, D]) await freeze(X, false);
  const oneBed = await until(async () => ((await Promise.all(all.map(info))).every((v: any) => v.bedViews === 1) ? true : null), 8000);
  const bobInfo = await until(async () => {
    const m = await text(B, '.mode-info');
    return m.includes('détruit') ? m : null;
  }, 5000);
  await sleep(200);
  await C.p.screenshot({ path: `${SHOTS}/113-equipes-lit-detruit.png` });
  check(
    'Alice, près du lit bleu : « détruire le lit de l’équipe Bleu » ; F maintenu le détruit pour Bob et Chloé à la fois, un seul lit reste affiché',
    !!prompt && prompt.includes('équipe Bleu') && !!broken && !arena.beds[2] && arena.beds[0] && arena.beds[3] && !!oneBed && !!bobInfo,
    `${prompt} • ${fpsHold} i/s • cassé ${!!broken} • lits ${arena.beds.slice(0, 4).map(Number).join('')} • un lit ${!!oneBed} • Bob : ${bobInfo ?? (await text(B, '.mode-info'))}`,
  );

  // ------------------------------------------------------------ Dernière équipe en jeu
  hurt(1, 0, 300);
  await sleep(300);
  const still = room.phase;
  hurt(2, 3, 300);
  const over = await until(() => (room.phase === 'matchEnd' ? true : null), 4000);
  const res = async (P: P) =>
    (await until(async () => {
      const t = await text(P, '.results');
      return t.includes('GAGNE') ? t : null;
    }, 6000)) ?? '';
  const [ra, rb, rd] = [await res(A), await res(B), await res(D)];
  await sleep(400);
  await A.p.screenshot({ path: `${SHOTS}/114-equipes-victoire.png` });
  await B.p.screenshot({ path: `${SHOTS}/115-equipes-defaite.png` });
  check(
    'Bob éliminé : la partie continue (Chloé reste) ; Chloé éliminée : l’équipe Rouge gagne',
    still === 'playing' && !!over && room.matchWinnerTeam === 0,
    `${room.matchEndReason} • gagnant ${room.matchWinner}`,
  );
  check(
    'Résultats : VICTOIRE pour Alice et Dan, DÉFAITE pour Bob, bandeau « L’ÉQUIPE ROUGE GAGNE », total d’équipe affiché',
    ra.includes('VICTOIRE') && rd.includes('VICTOIRE') && rb.includes('DÉFAITE') && ra.includes('ÉQUIPE ROUGE GAGNE') && ra.includes('Dernière équipe') && /Rouge\s+\d+\s+–\s+\d+\s+Bleu/.test(ra),
    ra.slice(0, 90),
  );

  const errs = all.flatMap((X) => X.errs);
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
