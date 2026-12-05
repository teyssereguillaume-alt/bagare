// Test navigateur sur mobile : Alice joue sur ordinateur (clavier / souris),
// Bob sur un téléphone émulé (iPhone à l'horizontale, écran tactile, plusieurs
// doigts à la fois). Chaque commande tactile est vérifiée par son effet sur le
// serveur : déplacement au joystick (et course à fond), caméra au doigt, tir
// (en se déplaçant en même temps), visée, saut, rechargement, choix d'une arme,
// atout, grenade, pause, écran « tourne ton téléphone » ; puis cache-cache :
// Bob, caché, change d'objet (🔄) et lance sa flashbang (✨) au doigt.
// Les joueurs sont placés côté serveur pour viser sans chercher.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:mobile
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { CENTER_TO_FEET } from '@shared/constants/game';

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
type P = { p: any; ctx: any; errs: string[] };
const open = async (opts: Record<string, unknown>): Promise<P> => {
  const ctx = await browser.newContext(opts);
  const p = await ctx.newPage();
  const errs: string[] = [];
  p.on('pageerror', (e: Error) => errs.push(e.message));
  await p.goto(base);
  await p.waitForSelector('#boot', { state: 'detached', timeout: 90000 });
  return { p, ctx, errs };
};
const info = (P: P) => P.p.evaluate(() => (window as any).__duelzone.info());
const touchState = (P: P) => P.p.evaluate(() => (window as any).__duelzone.touch());
const text = async (P: P, sel: string) => ((await P.p.locator(sel).first().textContent().catch(() => '')) ?? '').trim();
/** Élément entièrement visible dans la fenêtre (sans défilement). */
const inView = (P: P, sel: string) =>
  P.p.evaluate((s: string) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight + 0.5 && r.right <= window.innerWidth + 0.5;
  }, sel);

/** Écran tactile piloté par le protocole Chrome : plusieurs doigts à la fois. */
class Fingers {
  private readonly pts = new Map<number, { x: number; y: number }>();
  constructor(private readonly cdp: any) {}
  private list() {
    return [...this.pts].map(([id, p]) => ({ x: p.x, y: p.y, id, radiusX: 8, radiusY: 8, force: 1 }));
  }
  async down(id: number, x: number, y: number) {
    this.pts.set(id, { x, y });
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: this.list() });
  }
  async move(id: number, x: number, y: number, steps = 6) {
    const from = this.pts.get(id)!;
    for (let i = 1; i <= steps; i++) {
      this.pts.set(id, { x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps });
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: this.list() });
      await sleep(16);
    }
  }
  async up(id: number) {
    this.pts.delete(id);
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: this.list() });
  }
  async tap(x: number, y: number, holdMs = 80, id = 9) {
    await this.down(id, x, y);
    await sleep(holdMs);
    await this.up(id);
  }
}
const center = async (P: P, sel: string) => {
  const b = await P.p.locator(sel).first().boundingBox();
  if (!b) throw new Error(`introuvable : ${sel}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

let exitCode = 0;
try {
  // Alice : ordinateur. Bob : iPhone à l'horizontale (écran tactile, sans souris).
  const A = await open({ viewport: { width: 960, height: 540 } });
  const phone = { ...devices['iPhone 13 landscape'], deviceScaleFactor: 1 };
  delete (phone as Record<string, unknown>).defaultBrowserType;
  const B = await open(phone);
  const vw = phone.viewport.width as number;
  const vh = phone.viewport.height as number;

  // ------------------------------------------------------------ Menus sur téléphone
  const tB = await touchState(B);
  const tA = await touchState(A);
  const footer = await text(B, '.menu-footer');
  const menuFits = (await inView(B, '.menu-buttons')) && (await inView(B, '.logo'));
  await B.p.screenshot({ path: `${SHOTS}/50-mobile-menu.png` });
  const manifest = await B.p.evaluate(async () => {
    const href = document.querySelector('link[rel=manifest]')?.getAttribute('href');
    if (!href) return null;
    const r = await fetch(href);
    return { type: r.headers.get('content-type'), body: await r.json(), fit: document.querySelector('meta[name=viewport]')!.getAttribute('content') };
  });
  check(
    'Ajout à l’écran d’accueil : manifeste (plein écran, horizontal, icônes) et encoche prise en compte',
    !!manifest && manifest.type!.includes('manifest+json') && manifest.body.display === 'fullscreen' && manifest.body.orientation === 'landscape' && manifest.body.icons.length === 2 && manifest.fit!.includes('viewport-fit=cover'),
  );
  check('Téléphone détecté : commandes tactiles ; ordinateur : clavier et souris', tB.on && !tA.on, `aide : ${footer.slice(0, 40)}…`);
  check('Menu principal entièrement visible à l’horizontale (844 × 390)', menuFits && footer.includes('Joystick'));

  await A.p.getByRole('button', { name: 'CRÉER UNE SALLE' }).first().click();
  await A.p.locator('.dialog input[type=text]').fill('Alice');
  await A.p.getByRole('button', { name: 'CRÉER', exact: true }).click();
  await A.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const code = (await A.p.locator('.lobby .code').textContent())!.trim();

  await B.p.getByRole('button', { name: 'REJOINDRE UNE SALLE' }).tap();
  await B.p.locator('.code-input').fill(code);
  await B.p.locator('.dialog input[type=text]').nth(1).fill('Bob');
  const joinBtn = B.p.getByRole('button', { name: 'REJOINDRE', exact: true });
  await joinBtn.scrollIntoViewIfNeeded();
  await B.p.screenshot({ path: `${SHOTS}/51-mobile-rejoindre.png` });
  await joinBtn.tap();
  await B.p.waitForSelector('.lobby .code', { timeout: 10000 });
  const room = srv.game.rooms.get(code)!;
  const helpB = await text(B, '.controls-help');
  const lobbyScroll = await B.p.evaluate(() => {
    const l = document.querySelector('.panel.lobby') as HTMLElement;
    const r = l.getBoundingClientRect();
    return { fits: r.top >= 0 && r.bottom <= window.innerHeight + 0.5, scrolls: l.scrollHeight > l.clientHeight };
  });
  await B.p.screenshot({ path: `${SHOTS}/52-mobile-salon.png` });
  check('Salon sur téléphone : panneau dans l’écran (défilant), aide tactile', lobbyScroll.fits && helpB.includes('Joystick') && helpB.includes('⚡'), JSON.stringify(lobbyScroll));

  // ------------------------------------------------------------ Match : PC contre mobile
  await A.p.getByRole('button', { name: 'PRÊT !' }).click();
  const ready = B.p.getByRole('button', { name: 'PRÊT !' });
  await ready.scrollIntoViewIfNeeded();
  await ready.tap();
  await until(() => room.phase === 'countdown', 10000);
  await A.p.mouse.click(480, 270);
  await until(() => room.phase === 'playing', 10000);
  await until(() => room.frozenUntil < Date.now() - 200, 6000);
  const arena = room.debugArena;
  const [pa, pb] = arena.players;
  // Ni capture de souris ni clic nécessaires : le téléphone a la main dès le début.
  const lockedB = await until(async () => ((await touchState(B)).locked ? true : null), 3000);
  const uiVisible = (await inView(B, '.t-btn.fire')) && (await inView(B, '.t-btn.jump')) && (await inView(B, '.t-btn.pause')) && (await inView(B, '.t-stick'));
  await sleep(600);
  await B.p.screenshot({ path: `${SHOTS}/53-mobile-match.png` });
  check('Match lancé sur le téléphone sans clic : boutons tactiles affichés', !!lockedB && uiVisible);
  const overlap = await B.p.evaluate(() => {
    const boxes = Array.from(document.querySelectorAll('.t-btn:not(.off), .hud-top, .hud-ammo, .hud-health'))
      .filter((e) => (e as HTMLElement).offsetParent !== null)
      .map((e) => ({ c: (e as HTMLElement).className, r: e.getBoundingClientRect() }));
    const hits: string[] = [];
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!.r;
        const b = boxes[j]!.r;
        if (a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2) hits.push(`${boxes[i]!.c} / ${boxes[j]!.c}`);
      }
    return hits;
  });
  check('Aucun bouton ne recouvre un autre élément du HUD', overlap.length === 0, overlap.join(' • '));

  const cdp = await B.ctx.newCDPSession(B.p);
  const f = new Fingers(cdp);
  // Bob en (5, 7) regarde vers -z ; Alice loin derrière lui.
  const placeB = (yaw = 0) => Object.assign(pb.sim, { x: 5, y: CENTER_TO_FEET, z: 7, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, grounded: true });
  const placeA = (x: number, z: number) => Object.assign(pa.sim, { x, y: CENTER_TO_FEET, z, vx: 0, vy: 0, vz: 0 });
  placeA(-20, -20);
  placeB(0);
  await B.p.evaluate(() => (window as any).__duelzone.look(0, 0));
  await sleep(300);

  // Joystick : pousser vers le haut = avancer (vers -z quand on regarde au yaw 0).
  // Vitesse lue sur le serveur (m/s), après une demi-seconde de mise en route.
  const sx = 150;
  const sy = vh - 110;
  const speedOver = async (ms: number) => {
    let best = 0;
    const end = Date.now() + ms;
    while (Date.now() < end) {
      best = Math.max(best, Math.hypot(pb.sim.vx, pb.sim.vz));
      await sleep(30);
    }
    return best;
  };
  placeB(0);
  await sleep(200);
  let z0 = pb.sim.z;
  await f.down(1, sx, sy);
  await f.move(1, sx, sy - 34);
  const half = await touchState(B);
  await sleep(300);
  const walk = await speedOver(500);
  const walkSprint = pb.sim.sprinting;
  const walkedForward = z0 - pb.sim.z;
  await f.up(1);
  await sleep(300);
  placeB(0);
  await sleep(200);
  z0 = pb.sim.z;
  await f.down(1, sx, sy);
  await f.move(1, sx, sy - 90);
  await sleep(300);
  const run = await speedOver(500);
  const runSprint = pb.sim.sprinting;
  const ranForward = z0 - pb.sim.z;
  await f.up(1);
  await sleep(400);
  const zStop = pb.sim.z;
  await sleep(400);
  check(
    'Joystick : Bob avance ; poussé à fond, il court (plus vite) ; relâché, il s’arrête',
    half.stick.y < -0.4 && walkedForward > 1.5 && ranForward > 1.5 && !walkSprint && runSprint && run > walk * 1.25 && Math.abs(pb.sim.z - zStop) < 0.05,
    `marche ${walk.toFixed(1)} m/s, course ${run.toFixed(1)} m/s`,
  );

  // Caméra : glisser le doigt vers la droite dans la moitié droite = tourner à droite.
  placeB(0);
  await B.p.evaluate(() => (window as any).__duelzone.look(0, 0));
  await sleep(200);
  const yaw0 = (await info(B)).yaw as number;
  await f.down(2, vw * 0.62, vh * 0.4);
  await f.move(2, vw * 0.62 + 100, vh * 0.4, 8);
  await f.up(2);
  await sleep(300);
  const yaw1 = (await info(B)).yaw as number;
  const turned = Math.atan2(Math.sin(yaw0 - yaw1), Math.cos(yaw0 - yaw1));
  check('Glisser le doigt à droite : la caméra tourne vers la droite (serveur à jour)', turned > 0.2 && turned < 0.7 && Math.abs(pb.sim.yaw - yaw1) < 0.05, `${turned.toFixed(2)} rad`);

  // Tir en se déplaçant (deux doigts) : Bob avance vers Alice, 10 m devant lui, en tirant.
  placeB(0);
  placeA(5, -3);
  pa.hp = 100;
  await B.p.evaluate(() => (window as any).__duelzone.look(0, 0));
  await sleep(300);
  const fire = await center(B, '.t-btn.fire');
  const magBefore = pb.sim.mag[pb.sim.weapon]!;
  const zFire = pb.sim.z;
  await f.down(1, sx, sy);
  await f.move(1, sx, sy - 34, 3);
  await f.down(3, fire.x, fire.y);
  await sleep(450);
  await f.up(3);
  await f.up(1);
  await sleep(300);
  const shot = magBefore - pb.sim.mag[pb.sim.weapon]!;
  check('Deux doigts : Bob tire (bouton 🎯) tout en avançant, et touche Alice', shot > 0 && zFire - pb.sim.z > 0.5 && (pa.hp < 100 || !pa.sim.alive), `${shot} balles, Alice ${pa.hp} PV`);
  placeA(-20, -20);
  pa.hp = 100;

  // Viser (bascule).
  const aimBtn = await center(B, '.t-btn.aim');
  await f.tap(aimBtn.x, aimBtn.y);
  const aimOn = await until(() => (pb.sim.aiming ? true : null), 2000);
  await f.tap(aimBtn.x, aimBtn.y);
  const aimOff = await until(() => (!pb.sim.aiming ? true : null), 2000);
  check('Bouton 🔍 : Bob vise, puis arrête de viser', !!aimOn && !!aimOff);

  // Saut.
  placeB(0);
  await sleep(200);
  const jumpBtn = await center(B, '.t-btn.jump');
  let topY = pb.sim.y;
  await f.tap(jumpBtn.x, jumpBtn.y);
  for (let i = 0; i < 20; i++) {
    topY = Math.max(topY, pb.sim.y);
    await sleep(25);
  }
  check('Bouton ⤒ : Bob saute', topY - CENTER_TO_FEET > 0.5, `${(topY - CENTER_TO_FEET).toFixed(2)} m`);

  // Rechargement.
  await sleep(500);
  const reloadBtn = await center(B, '.t-btn.reload');
  await f.tap(reloadBtn.x, reloadBtn.y);
  const reloading = await until(() => (pb.sim.reload > 0 ? true : null), 2000);
  check('Bouton ↻ : Bob recharge', !!reloading);
  await sleep(2500);

  // Choix d'une arme en touchant son emplacement.
  const slot3 = await center(B, '.weapon-slots .wslot:nth-child(3)');
  await f.tap(slot3.x, slot3.y);
  const switched = await until(() => (pb.sim.weapon === 2 ? true : null), 2500);
  check('Toucher l’emplacement 3 : Bob prend la 3ᵉ arme', !!switched, `arme ${pb.sim.weapon}`);

  // Lunette du sniper : les boutons restent visibles et utilisables par-dessus.
  const slot4 = await center(B, '.weapon-slots .wslot:nth-child(4)');
  await f.tap(slot4.x, slot4.y);
  await until(() => (pb.sim.weapon === 3 ? true : null), 2500);
  await sleep(700);
  await f.tap(aimBtn.x, aimBtn.y);
  const scoped = await until(async () => ((await B.p.locator('.scope').isVisible()) ? true : null), 3000);
  // La lunette ne capte pas les doigts : on la rend « touchable » le temps du
  // test pour savoir si elle est dessinée par-dessus un bouton.
  const onTop = await B.p.evaluate(() => {
    const scope = document.querySelector('.scope') as HTMLElement;
    scope.style.setProperty('pointer-events', 'auto', 'important');
    const res = Array.from(document.querySelectorAll('.t-btn:not(.off)')).map((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { c: (b as HTMLElement).className, ok: !!hit && b.contains(hit) };
    });
    scope.style.removeProperty('pointer-events');
    return res;
  });
  await B.p.screenshot({ path: `${SHOTS}/59-mobile-lunette.png` });
  await f.tap(aimBtn.x, aimBtn.y);
  const unscoped = await until(() => (!pb.sim.aiming ? true : null), 2000);
  const hidden = (onTop as { c: string; ok: boolean }[]).filter((b) => !b.ok).map((b) => b.c);
  check('Lunette du sniper : tous les boutons tactiles restent au premier plan', !!scoped && onTop.length >= 6 && hidden.length === 0 && !!unscoped, hidden.join(', ') || `${onTop.length} boutons`);

  // Atout de classe et grenade.
  const abilityBtn = await center(B, '.t-btn.ability');
  await f.tap(abilityBtn.x, abilityBtn.y);
  const ability = await until(() => (pb.abilityT > 0 ? true : null), 2000);
  const grenadesBefore = pb.grenades;
  const grenadeBtn = await center(B, '.t-btn.grenade');
  await f.tap(grenadeBtn.x, grenadeBtn.y);
  const thrown = await until(() => (pb.grenades < grenadesBefore ? true : null), 2000);
  await sleep(400);
  const grLabel = await text(B, '.t-btn.grenade .t-count');
  const grBox = (await B.p.locator('.t-btn.grenade').boundingBox())!;
  await B.p.screenshot({ path: `${SHOTS}/54-mobile-atout-grenade.png` });
  check(
    'Boutons ⚡ et 💣 : atout activé, grenade lancée, recharge de 20 s affichée ; 💣 en haut à droite',
    !!ability && !!thrown && /^(19|20) s$/.test(grLabel) && grBox.y < 80 && grBox.x + grBox.width > vw - 80,
    `${grLabel} • bouton en (${Math.round(grBox.x)}, ${Math.round(grBox.y)})`,
  );

  // Pause.
  const pauseBtn = await center(B, '.t-btn.pause');
  await f.tap(pauseBtn.x, pauseBtn.y);
  const paused = await until(async () => {
    const t = await touchState(B);
    const vis = await B.p.getByRole('button', { name: /REPRENDRE/ }).isVisible().catch(() => false);
    return !t.locked && vis ? true : null;
  }, 2000);
  await B.p.screenshot({ path: `${SHOTS}/55-mobile-pause.png` });
  await B.p.getByRole('button', { name: /REPRENDRE/ }).tap();
  const resumed = await until(async () => ((await touchState(B)).locked ? true : null), 2000);
  check('Bouton II : menu pause ; REPRENDRE rend la main', !!paused && !!resumed);

  // Téléphone tenu à la verticale : écran « tourne ton téléphone ».
  await B.p.evaluate(() => (document.fullscreenElement ? document.exitFullscreen() : undefined));
  await sleep(300);
  await B.p.setViewportSize({ width: vh, height: vw });
  await sleep(500);
  const rot = await B.p.locator('.rotate-hint').isVisible();
  await B.p.screenshot({ path: `${SHOTS}/56-mobile-vertical.png` });
  // Image 3D à la verticale : rapport largeur / hauteur suivi, champ vertical
  // élargi (sinon la vue horizontale se réduit à une fente et paraît écrasée).
  const canvasRatio = () =>
    B.p.evaluate(() => {
      const c = document.getElementById('game-canvas') as HTMLCanvasElement;
      return { css: c.clientWidth / c.clientHeight, buf: c.width / c.height };
    });
  const viewV = (await info(B)).view;
  const cvV = await canvasRatio();
  await B.p.addStyleTag({ content: '.rotate-hint{opacity:0 !important}' });
  await sleep(200);
  await B.p.screenshot({ path: `${SHOTS}/58-mobile-vertical-3d.png` });
  await B.p.setViewportSize({ width: vw, height: vh });
  await sleep(400);
  const rotGone = !(await B.p.locator('.rotate-hint').isVisible());
  const viewH = (await info(B)).view;
  const cvH = await canvasRatio();
  check('À la verticale : « TOURNE TON TÉLÉPHONE » ; à l’horizontale : le jeu', rot && rotGone);
  const near = (a: number, b: number) => Math.abs(a - b) < 0.02;
  check(
    'Rotation : image 3D sans déformation (rapport suivi, champ élargi à la verticale, normal à l’horizontale)',
    near(viewV.aspect, vh / vw) && near(cvV.css, vh / vw) && near(cvV.buf, vh / vw) && near(viewV.zoom, Math.sqrt(vh / vw)) && near(viewV.vmZoom, viewV.zoom) &&
      near(viewH.aspect, vw / vh) && near(cvH.buf, vw / vh) && viewH.zoom === 1 && viewH.vmZoom === 1,
    `verticale ${viewV.aspect.toFixed(2)} zoom ${viewV.zoom.toFixed(2)} • horizontale ${viewH.aspect.toFixed(2)} zoom ${viewH.zoom}`,
  );

  // ------------------------------------------------------------ Cache-cache sur mobile
  // Bob quitte la partie (menu pause), Alice gagne par abandon, Bob revient dans la
  // salle et se cache pendant qu'Alice cherche.
  await f.tap(pauseBtn.x, pauseBtn.y);
  await B.p.getByRole('button', { name: /QUITTER LA PARTIE/ }).tap();
  const quitOk = await until(() => (room.phase === 'matchEnd' ? true : null), 5000);
  await B.p.waitForSelector('.menu:not(.hidden)', { timeout: 5000 });
  await A.p.getByRole('button', { name: 'MODE / ARÈNE' }).click();
  await until(() => room.phase === 'lobby', 5000);
  await B.p.getByRole('button', { name: 'REJOINDRE UNE SALLE' }).tap();
  await B.p.locator('.code-input').fill(code);
  const join2 = B.p.getByRole('button', { name: 'REJOINDRE', exact: true });
  await join2.scrollIntoViewIfNeeded();
  await join2.tap();
  await B.p.waitForSelector('.lobby .code', { timeout: 10000 });
  room.seekRandom = () => 0; // Alice cherche
  await A.p.locator('.mode-card', { hasText: 'Cache-cache' }).click();
  await until(() => room.mode === 'hideseek', 5000);
  await A.p.getByRole('button', { name: 'PRÊT !' }).click();
  const ready2 = B.p.getByRole('button', { name: 'PRÊT !' });
  await ready2.scrollIntoViewIfNeeded();
  await ready2.tap();
  await until(() => room.phase === 'countdown', 10000);
  await A.p.mouse.click(480, 270);
  await until(() => room.phase === 'playing', 10000);
  const hsState = () => room.debugArena.hideSeek!;
  const offs = async () =>
    B.p.evaluate(() =>
      Object.fromEntries(['fire', 'aim', 'reload', 'ability', 'grenade'].map((k) => [k, document.querySelector(`.t-btn.${k}`)!.classList.contains('off')])),
    );
  const hiding = await until(async () => {
    const o = await offs();
    return o.fire && o.aim && o.reload && !o.ability && o.grenade ? o : null;
  }, 4000);
  const swapIcon = await text(B, '.t-btn.ability .t-ico');
  const modeInfo = await text(B, '.mode-info');
  const d0 = hsState().disguise[1];
  const swapBtn = await center(B, '.t-btn.ability');
  await f.tap(swapBtn.x, swapBtn.y);
  const swapped = await until(() => (hsState().disguise[1] !== d0 ? true : null), 2500);
  await sleep(500);
  await B.p.screenshot({ path: `${SHOTS}/57-mobile-cache-cache.png` });
  check(
    'Cache-cache, Bob caché sur mobile : ni tir ni visée ; bouton 🔄 pour changer d’objet',
    !!quitOk && !!hiding && swapIcon === '🔄' && modeInfo.includes('🔄') && !!swapped,
    `${modeInfo} • objet ${d0} → ${hsState().disguise[1]}`,
  );
  room.phaseEndsAt = 1; // fin de la cachette
  await until(() => hsState().step === 'seek', 3000);
  const flashShown = await until(async () => ((await offs()).grenade === false ? true : null), 3000);
  const flashIcon = await text(B, '.t-btn.grenade .t-ico');
  const readyAt = hsState().flashReadyAt[1]!;
  const flashBtn = await center(B, '.t-btn.grenade');
  await f.tap(flashBtn.x, flashBtn.y);
  const flashed = await until(() => (hsState().flashReadyAt[1]! > readyAt ? true : null), 2500);
  check('Pendant la recherche : bouton ✨, la flashbang part', !!flashShown && flashIcon === '✨' && !!flashed);

  check('Aucune erreur JavaScript (ordinateur et téléphone)', A.errs.length === 0 && B.errs.length === 0, [...A.errs, ...B.errs].join(' | '));
} catch (err) {
  console.error(err);
  exitCode = 1;
} finally {
  await browser.close();
  await srv.close();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} vérifications réussies. Captures : ${SHOTS}`);
  if (ok !== results.length) exitCode = 1;
  process.exit(exitCode);
}
