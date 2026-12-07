// Test de bout en bout dans deux navigateurs (Playwright + Chromium).
// Prérequis : build de production (npm run build) et Playwright disponible
// (npm i -D playwright && npx playwright install chromium).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright est introuvable. Installez-le : npm i -D playwright && npx playwright install chromium');
  process.exit(1);
}

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.E2E_PORT ?? 4321);
const base = `http://127.0.0.1:${port}`;
const shots = process.env.E2E_SCREENSHOTS ?? `${root}e2e-screenshots`;
mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`${ok ? '✔' : '✘'} ${label}${detail ? ` (${detail})` : ''}`);
};

const server = spawn(process.execPath, ['server/dist/index.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', LOG_LEVEL: 'warn' },
  stdio: ['ignore', 'inherit', 'inherit'],
});

async function waitHealth() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${base}/health`);
      if (r.ok) return;
    } catch {
      /* pas encore prêt */
    }
    await sleep(100);
  }
  throw new Error('Le serveur ne démarre pas');
}

async function until(page, fn, timeout = 15000, label = '') {
  const start = Date.now();
  for (;;) {
    const v = await page.evaluate(fn).catch(() => null);
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error(`Délai dépassé : ${label}`);
    await sleep(100);
  }
}

let browser;
let exitCode = 0;
try {
  await waitHealth();
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const mk = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`);
    });
    return { page, errors };
  };
  const A = await mk('A');
  const B = await mk('B');

  // ---- Menu
  await A.page.goto(base);
  await A.page.waitForSelector('#boot', { state: 'detached', timeout: 30000 });
  await until(A.page, () => document.querySelector('.status-pill')?.textContent?.includes('connecté'), 10000, 'connexion');
  await sleep(800);
  await A.page.screenshot({ path: `${shots}/01-menu.png` });
  check('Menu principal affiché et serveur connecté', true);

  // ---- Création de salle
  await A.page.getByRole('button', { name: 'CRÉER UNE SALLE' }).first().click();
  await A.page.locator('.dialog input[type=text]').fill('Alice');
  await A.page.getByRole('button', { name: 'CRÉER', exact: true }).click();
  await A.page.waitForSelector('.lobby .code');
  const code = (await A.page.locator('.lobby .code').textContent())?.trim() ?? '';
  check('Salle créée avec un code de 6 caractères', /^[A-Z0-9]{6}$/.test(code), code);

  // ---- Rejoindre avec un code invalide puis valide
  await B.page.goto(base);
  await B.page.waitForSelector('#boot', { state: 'detached', timeout: 30000 });
  await until(B.page, () => document.querySelector('.status-pill')?.textContent?.includes('connecté'), 10000, 'connexion B');
  await B.page.getByRole('button', { name: 'REJOINDRE UNE SALLE' }).click();
  await B.page.locator('.code-input').fill('ZZZZZZ');
  await B.page.locator('.dialog input[type=text]').nth(1).fill('Bob');
  await B.page.getByRole('button', { name: 'REJOINDRE', exact: true }).click();
  await B.page.waitForFunction(() => document.querySelector('.dialog .error-text')?.textContent?.length > 0);
  const err = await B.page.locator('.dialog .error-text').textContent();
  check('Code inexistant refusé avec un message clair', !!err && err.includes("n'existe pas"), err ?? '');
  await B.page.locator('.code-input').fill(code);
  await B.page.getByRole('button', { name: 'REJOINDRE', exact: true }).click();
  await B.page.waitForSelector('.lobby .code');
  await until(A.page, () => document.querySelectorAll('.lobby .pcard:not(.empty)').length === 2, 5000, 'deux joueurs');
  await A.page.screenshot({ path: `${shots}/02-lobby.png` });
  check('Le second joueur rejoint le salon', true);

  // ---- Choix des classes : A Discrète, B Support
  await A.page.locator('.class-card', { hasText: 'Discrète' }).click();
  await B.page.locator('.class-card', { hasText: 'Support' }).click();
  await until(A.page, () => { const r = window.__duelzone.room(); return r?.players[0]?.cls === 'stealth' && r?.players[1]?.cls === 'support'; }, 5000, 'classes');
  const selClassA = await A.page.locator('.class-card.selected').textContent();
  const badgesB = await B.page.locator('.lobby .badge.cls').allTextContents();
  check('Choix de la classe synchronisé dans le salon', (selClassA ?? '').includes('Discrète') && badgesB.join('|').includes('DISCRÈTE') && badgesB.join('|').includes('SUPPORT'), badgesB.join(' / '));
  await A.page.screenshot({ path: `${shots}/02a-lobby-classes.png` });

  // ---- Troisième joueur : accepté (jusqu'à 5), la Chasse (2 joueurs) se grise, puis il repart
  const C = await mk('C');
  await C.page.goto(`${base}/?salle=${code}`);
  await C.page.waitForSelector('#boot', { state: 'detached', timeout: 30000 });
  await until(C.page, () => document.querySelector('.status-pill')?.textContent?.includes('connecté'), 10000, 'connexion C');
  await C.page.locator('.dialog input[type=text]').nth(1).fill('Charlie');
  await C.page.getByRole('button', { name: 'REJOINDRE', exact: true }).click();
  await C.page.waitForSelector('.lobby .code');
  await until(A.page, () => document.querySelectorAll('.lobby .pcard:not(.empty)').length === 3, 5000, 'trois joueurs');
  const huntLocked = await A.page.evaluate(() => {
    const c = document.querySelector('.mode-card.mode-hunt');
    return !!c && c.classList.contains('locked') && c.disabled;
  });
  await A.page.screenshot({ path: `${shots}/02b-lobby-3-joueurs.png` });
  check('Un troisième joueur rejoint le salon ; la Chasse (2 joueurs) est grisée', huntLocked);
  await C.page.getByRole('button', { name: 'QUITTER LA SALLE' }).click();
  await until(A.page, () => document.querySelectorAll('.lobby .pcard:not(.empty)').length === 2 && !document.querySelector('.mode-card.mode-hunt')?.classList.contains('locked'), 5000, 'C reparti');
  check('Il quitte la salle : retour à deux, Chasse de nouveau disponible', true);
  await C.page.context().close();

  // ---- Choix de l'arène : B est prêt, A choisit la ville miniature
  await B.page.getByRole('button', { name: 'PRÊT !' }).click();
  await until(A.page, () => window.__duelzone.room()?.players?.[1]?.ready === true, 5000, 'B prêt');
  await A.page.locator('.map-card', { hasText: 'Ville miniature' }).click();
  await until(A.page, () => window.__duelzone.info()?.map === 'mini-city', 20000, 'arène chargée chez A');
  await until(B.page, () => window.__duelzone.info()?.map === 'mini-city', 20000, 'arène chargée chez B');
  const selB = await B.page.locator('.map-card.selected').textContent();
  const bReady = await A.page.evaluate(() => window.__duelzone.room().players[1].ready);
  check("Choix de l'arène synchronisé (ville miniature chez les deux joueurs)", (selB ?? '').includes('Ville miniature'), selB ?? '');
  check("Changer d'arène annule le « prêt » des joueurs", bReady === false);
  await A.page.screenshot({ path: `${shots}/02b-lobby-arene.png` });

  // ---- Prêts -> compte à rebours -> combat
  await A.page.getByRole('button', { name: 'PRÊT !' }).click();
  await B.page.getByRole('button', { name: 'PRÊT !' }).click();
  await until(A.page, () => window.__duelzone?.room()?.phase === 'countdown', 5000, 'compte à rebours');
  const arena = await B.page.evaluate(() => window.__duelzone.room()?.mapId);
  check('Le match démarre quand les deux joueurs sont prêts', arena === 'mini-city', `arène ${arena}`);
  for (const P of [A, B]) {
    await P.page.mouse.click(640, 360);
  }
  await sleep(300);
  const lockA = await A.page.evaluate(() => document.pointerLockElement?.id ?? null);
  check('Verrouillage du pointeur (Pointer Lock)', lockA === 'game-canvas', String(lockA));
  await A.page.screenshot({ path: `${shots}/03-countdown.png` });
  await until(A.page, () => window.__duelzone?.room()?.phase === 'playing', 6000, 'combat');

  // ---- Déplacements synchronisés
  const a0 = await A.page.evaluate(() => window.__duelzone.info());
  const b0 = await B.page.evaluate(() => window.__duelzone.info());
  const yawGap = (u, v) => Math.abs(Math.atan2(Math.sin(u - v), Math.cos(u - v)));
  check(
    "Chaque joueur commence tourné vers le côté dégagé choisi par le serveur",
    [a0, b0].every((i) => i.spawn[0] >= 1 && yawGap(i.yaw, i.spawn[1]) < 1e-3),
    [a0, b0].map((i) => `n°${i.spawn[0]} caméra ${i.yaw.toFixed(2)} / serveur ${i.spawn[1].toFixed(2)}`).join(' ; '),
  );
  await A.page.keyboard.down('KeyW');
  await A.page.keyboard.down('ShiftLeft');
  await sleep(1200);
  await A.page.keyboard.up('ShiftLeft');
  await A.page.keyboard.up('KeyW');
  await sleep(500);
  const a1 = await A.page.evaluate(() => window.__duelzone.info());
  const b1 = await B.page.evaluate(() => window.__duelzone.info());
  const movedA = Math.hypot(a1.pos[0] - a0.pos[0], a1.pos[2] - a0.pos[2]);
  const seenByB = b1.other && b0.other ? Math.hypot(b1.other[0] - b0.other[0], b1.other[2] - b0.other[2]) : 0;
  const syncErr = b1.other ? Math.hypot(b1.other[0] - a1.pos[0], b1.other[2] - a1.pos[2]) : 99;
  // Plus de 1 m : l'apparition étant tirée au sort, A peut buter sur un décor pendant
  // sa course de 1,2 s (de 1,4 à 10 m selon le point de départ) ; immobile, il ne bouge pas du tout.
  check('Le joueur A se déplace (prédiction locale)', movedA > 1, `${movedA.toFixed(2)} m`);
  check("Le déplacement de A est visible chez B", seenByB > 1, `${seenByB.toFixed(2)} m`);
  check('Positions synchronisées (écart < 0,5 m)', syncErr < 0.5, `${syncErr.toFixed(3)} m`);

  // ---- Saut et changement d'arme
  await A.page.keyboard.press('Space');
  await A.page.keyboard.press('Digit1');
  await sleep(600);
  const a2 = await A.page.evaluate(() => window.__duelzone.info());
  check("Changement d'arme (touche 1 → pistolet)", a2.weapon === 0, `arme ${a2.weapon}`);

  // ---- Tir
  const magBefore = a2.mag[0];
  await A.page.mouse.down();
  await sleep(80);
  await A.page.mouse.up();
  await sleep(400);
  const a3 = await A.page.evaluate(() => window.__duelzone.info());
  check('Le tir consomme une munition (validé par le serveur)', a3.mag[0] === magBefore - 1, `${magBefore} → ${a3.mag[0]}`);
  await A.page.keyboard.press('KeyR');
  const started = await until(A.page, () => window.__duelzone.info().reloading, 3000, 'début du rechargement').catch(() => false);
  // Rendu logiciel très lent ici : on attend la fin plutôt qu'un délai fixe.
  const a4 = await until(A.page, () => { const i = window.__duelzone.info(); return i.mag[0] === 12 ? i : null; }, 8000, 'fin du rechargement').catch(() => null);
  check('Rechargement (touche R, chargeur et réserve validés par le serveur)', !!started && !!a4 && a4.reserve[0] === 47, a4 ? `12 / ${a4.reserve[0]}` : 'non terminé');

  // ---- Trousses de soin : 4 par manche, affichées chez les deux joueurs
  const mkA = await A.page.evaluate(() => window.__duelzone.info().medkits);
  const mkB = await B.page.evaluate(() => window.__duelzone.info().medkits);
  check('4 trousses de soin affichées sur la carte', mkA === 4 && mkB === 4, `A=${mkA} B=${mkB}`);

  // ---- Atout Support (B) : radar sonore sur les pas de A
  await B.page.keyboard.press('KeyE');
  const radarOn = await until(B.page, () => (window.__duelzone.info().gear?.a ?? 0) > 0, 3000, 'radar actif').catch(() => false);
  await A.page.keyboard.down('KeyW');
  await sleep(1200);
  await A.page.keyboard.up('KeyW');
  const pingsB = await until(B.page, () => { const n = window.__duelzone.info().pings; return n > 0 ? n : null; }, 3000, 'signal radar').catch(() => 0);
  await B.page.screenshot({ path: `${shots}/04a-radar-B.png` });
  check('Atout Support : radar actif (E) et direction des pas de l’adversaire signalée', !!radarOn && pingsB > 0, `${pingsB} signal(aux)`);

  // ---- Atout Discrète (A) : invisible pour B pendant 5 s
  await A.page.keyboard.press('KeyE');
  const hidden = await until(B.page, () => { const i = window.__duelzone.info(); return (i.otherFlags & 64) !== 0 && i.otherVisible === false; }, 3000, 'A invisible').catch(() => false);
  const t0 = Date.now();
  await A.page.screenshot({ path: `${shots}/04b-camouflage-A.png` });
  await B.page.screenshot({ path: `${shots}/04c-camouflage-vu-par-B.png` });
  check('Atout Discrète : A devient invisible chez B', !!hidden);
  const back = await until(B.page, () => window.__duelzone.info().otherVisible === true, 9000, 'A visible').catch(() => false);
  const dur = (Date.now() - t0) / 1000;
  check('Le camouflage se termine après ~5 s', !!back && dur > 3.5 && dur < 8, `${dur.toFixed(1)} s`);
  const cdA = await A.page.evaluate(() => window.__duelzone.info().gear?.cd ?? 0);
  check('Recharge de l’atout après utilisation', cdA > 15, `${cdA.toFixed(1)} s`);

  // ---- Grenade (une toutes les 20 s)
  await A.page.keyboard.press('KeyG');
  const chip = await A.page.locator('.gr-count').textContent();
  const flying = await until(B.page, () => window.__duelzone.info().grenadesInFlight > 0, 3000, 'grenade vue par B').catch(() => false);
  await A.page.screenshot({ path: `${shots}/04d-grenade.png` });
  const gLeft = await until(A.page, () => { const g = window.__duelzone.info().gear; return g && g.g === 0 ? 'ok' : null; }, 3000, 'grenade décomptée').catch(() => null);
  await A.page.keyboard.press('KeyG');
  await sleep(500);
  const gAfter = await A.page.evaluate(() => window.__duelzone.info().gear);
  check(
    'Grenade lancée (G), visible chez l’adversaire ; la suivante dans 20 s (compte à rebours affiché)',
    /^(19|20) s$/.test(chip ?? '') && !!flying && gLeft === 'ok' && gAfter?.g === 0 && gAfter.gc > 15 && gAfter.gc <= 20,
    `HUD ${chip}, restantes ${gAfter?.g}, prochaine dans ${gAfter?.gc?.toFixed(1)} s`,
  );
  await until(B.page, () => window.__duelzone.info().grenadesInFlight === 0, 5000, 'explosion').catch(() => null);

  // Rapproche B de A pour une capture en jeu
  await B.page.keyboard.down('KeyW');
  await sleep(900);
  await B.page.keyboard.up('KeyW');
  await A.page.mouse.down({ button: 'right' });
  await sleep(400);
  await A.page.screenshot({ path: `${shots}/04-ingame-A.png` });
  await A.page.mouse.up({ button: 'right' });
  await B.page.screenshot({ path: `${shots}/05-ingame-B.png` });
  const perf = await A.page.evaluate(() => window.__duelzone.info());
  console.log(`   Rendu (SwiftShader, sans GPU) : ${perf.fps} FPS, ${perf.drawCalls} appels de rendu, ${perf.triangles} triangles, corrections=${perf.corrections}`);

  // ---- Pause puis abandon de B -> victoire de A
  await B.page.keyboard.press('Escape');
  await B.page.waitForSelector('.overlay:not(.hidden) >> text=PAUSE');
  await B.page.screenshot({ path: `${shots}/06-pause.png` });
  check('Échap libère la souris et ouvre le menu pause', true);
  await B.page.getByRole('button', { name: 'QUITTER LA PARTIE' }).click();
  await until(A.page, () => window.__duelzone?.room()?.phase === 'matchEnd', 5000, 'fin de match');
  await A.page.waitForSelector('.results:not(.hidden) .verdict');
  await sleep(1500);
  await A.page.screenshot({ path: `${shots}/07-victory.png` });
  const verdict = await A.page.locator('.results .verdict').textContent();
  check("Écran de victoire après l'abandon de l'adversaire", verdict?.includes('VICTOIRE') ?? false, verdict ?? '');
  await until(B.page, () => document.querySelector('.menu') && !document.querySelector('.menu').classList.contains('hidden'), 5000, 'retour menu B');
  check('Le joueur qui quitte revient au menu principal', true);

  // ---- Après le match : retour au salon pour choisir une autre arène
  await A.page.getByRole('button', { name: 'MODE / ARÈNE' }).click();
  await A.page.waitForSelector('.lobby .map-card.selected', { timeout: 5000 });
  await A.page.locator('.map-card', { hasText: 'Arène désertique' }).click();
  await until(A.page, () => window.__duelzone.info()?.map === 'desert-arena' && window.__duelzone.room()?.phase === 'lobby', 20000, 'désert');
  await sleep(800);
  await A.page.screenshot({ path: `${shots}/08-retour-salon.png` });
  check("« MODE / ARÈNE » ramène au salon et permet de choisir une autre arène", true);

  const errors = [...A.errors, ...B.errors].filter((e) => !e.includes('deprecated parameters'));
  check('Aucune erreur JavaScript dans les navigateurs', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  console.error('✘ Échec du scénario :', e);
  exitCode = 1;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} vérifications réussies. Captures : ${shots}`);
process.exit(exitCode || (failed ? 1 : 0));
