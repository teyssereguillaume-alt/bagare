// Test navigateur du mode « Bedwars » (étapes 1 à 3 : îles, lits,
// réapparition, élimination ; pièces, forges, marchand et boutique ; blocs). Alice (ordinateur) crée la salle, Bob la rejoint sur un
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
import { CENTER_TO_FEET, EYE_HEIGHT } from '@shared/constants/game';
import { BEDWARS, ECONOMY } from '@shared/constants/bedwars';
import { BLOCK, STONE, WOOL, cellKey, keyCell } from '@shared/sim/blocks';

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

  // ------------------------------------------------------------ Étape 2 : pièces et boutique
  const merchantOf = (slot: number) => (srv.game.rooms.get(code)!.debugArena as any).map.bases[arena.bases[slot]].merchant;
  const atMerchant = (p: any, slot: number) => {
    const m = merchantOf(slot).pos;
    const phi = Math.atan2(m[0], m[2]);
    Object.assign(p.sim, { x: m[0] + Math.sin(phi) * 1.5, y: CENTER_TO_FEET, z: m[2] + Math.cos(phi) * 1.5, vx: 0, vy: 0, vz: 0 });
    // Regard vers le comptoir (vers le centre de l'arène).
    return phi;
  };
  const slotsState = () =>
    A.p.evaluate(() => Array.from(document.querySelectorAll('.weapon-slots .wslot')).map((e) => (e.classList.contains('locked') ? 'L' : e.classList.contains('active') ? 'A' : 'o')).join(''));
  const start = await info(A);
  const slots0 = await slotsState();
  await A.p.keyboard.press('Digit2');
  const lockedNotice = await until(async () => {
    const t = await text(A, '.notice');
    return t.includes('marchand') ? t : null;
  }, 1500);
  const coinChip = await visible(A, '.gear-chip.coins');
  check(
    'Départ : pistolet seul (armes 2 à 5 verrouillées 🔒, touche 2 refusée « à acheter chez le marchand »), bourse affichée',
    start.owned === 1 && start.weapon === 0 && slots0 === 'ALLLL' && !!lockedNotice && coinChip && start.coins === ECONOMY.kill,
    `${slots0} • ${lockedNotice ?? ''} • pièces ${start.coins} (élimination de Bob)`,
  );

  // Forge centrale : Alice au pied du rocher.
  Object.assign(pa.sim, { x: 2.6, y: CENTER_TO_FEET, z: 2.6, vx: 0, vy: 0, vz: 0 });
  const centerCoins = await until(async () => {
    const i = await info(A);
    return i.coins >= 2 ? i.coins : null;
  }, 4000);
  const chip = await text(A, '.gear-chip.coins');
  check('Forge centrale : des pièces arrivent au pied du rocher (bourse du HUD à jour)', !!centerCoins && Number(chip.replace(/\D/g, '')) >= 2, `${centerCoins} pièces • « ${chip} »`);

  // Forge de la base de Bob : pleine au bout d'un moment, visible chez Alice ; Alice la pille.
  const bBase = arena.bases[1];
  arena.forges[bBase] = 7;
  const seen = await until(async () => ((await info(A)).forges?.[bBase] === 7 ? true : null), 2000);
  const forge = (srv.game.rooms.get(code)!.debugArena as any).map.bases[bBase].forge;
  const before = pa.coins;
  Object.assign(pa.sim, { x: forge[0], y: CENTER_TO_FEET, z: forge[2], vx: 0, vy: 0, vz: 0 });
  const stolen = await until(() => (arena.forges[bBase] === 0 && pa.coins >= before + 7 ? true : null), 2000);
  check('Forge de Bob : pièces visibles sur l’île, Alice les pille en marchant dessus', !!seen && !!stolen, `${before} → ${pa.coins}`);

  // Boutique d'Alice (clavier) : F ouvre, 1 achète la Tornade, 5 l'armure.
  pa.coins = 40;
  await look(A, -0.2, atMerchant(pa, 0));
  const shopPrompt = await until(async () => {
    const i = await info(A);
    return i.usePrompt?.includes('boutique') ? i.usePrompt : null;
  }, 3000);
  await A.p.screenshot({ path: `${SHOTS}/99-bedwars-marchand.png` });
  await A.p.keyboard.press('KeyF');
  const opened = await until(async () => ((await visible(A, '.shop')) ? true : null), 2000);
  await A.p.keyboard.press('Digit1');
  const rifle = await until(async () => {
    const i = await info(A);
    return i.purchases === 1 && i.owned === 3 && i.weapon === 1 ? i : null;
  }, 3000);
  await A.p.keyboard.press('Digit5');
  const armored = await until(async () => {
    const i = await info(A);
    return i.armor === 50 ? i : null;
  }, 3000);
  await sleep(300);
  const shopRows = await A.p.evaluate(() => Array.from(document.querySelectorAll('.shop-item')).map((e) => `${(e as HTMLElement).dataset.item}:${e.querySelector('.shop-state')!.textContent}`));
  await A.p.screenshot({ path: `${SHOTS}/100-bedwars-boutique.png` });
  await A.p.keyboard.press('Digit1');
  await sleep(400);
  const again = await info(A);
  check(
    'Boutique au clavier : invite près du marchand, F ouvre ; 1 achète la Tornade (en main aussitôt), 5 l’armure ; la Tornade passe « POSSÉDÉ »',
    !!shopPrompt && !!opened && !!rifle && !!armored && again.purchases === 2 && pa.coins === 40 - 12 - 10 && shopRows.includes('rifle:POSSÉDÉ') && (await visible(A, '.armor-row')),
    `${shopPrompt} • pièces ${pa.coins} • ${shopRows.join(' ')}`,
  );
  await A.p.keyboard.press('KeyF');
  const closed = await until(async () => ((await visible(A, '.shop')) ? null : true), 2000);
  await A.p.keyboard.press('Digit3');
  await sleep(300);
  const wname = await text(A, '.weapon-name');
  check('F referme la boutique ; ensuite les chiffres rechangent d’arme (3 : pas achetée, la Tornade reste)', !!closed && (await info(A)).weapon === 1 && wname === 'TORNADE', wname);

  // Boutique de Bob (téléphone) : bouton 🛒 BOUTIQUE, toucher un article.
  pb.coins = 10;
  await look(B, -0.2, atMerchant(pb, 1));
  const shopBtn = await until(async () => {
    const lbl = await text(B, '.t-btn.use .t-lbl');
    const off = await B.p.locator('.t-btn.use').evaluate((e: Element) => e.classList.contains('off'));
    return !off && lbl === 'BOUTIQUE' ? lbl : null;
  }, 3000);
  await B.p.locator('.t-btn.use').tap();
  const bOpen = await until(async () => ((await visible(B, '.shop')) ? true : null), 2000);
  await B.p.locator('.shop-item[data-item="grenade"]').tap();
  const bGren = await until(() => (pb.grenades === 1 ? true : null), 3000);
  await sleep(300);
  await B.p.screenshot({ path: `${SHOTS}/101-bedwars-boutique-mobile.png` });
  // Trop cher : la Longue-vue (20) est refusée sans rien dépenser.
  await B.p.locator('.shop-item[data-item="sniper"]').tap();
  await sleep(400);
  const bCoins = pb.coins;
  // S'éloigner du marchand ferme la boutique (Bob retourne à son point d'apparition, hors des forges).
  const bSpawn = (srv.game.rooms.get(code)!.debugArena as any).map.bases[arena.bases[1]].spawn.pos;
  Object.assign(pb.sim, { x: bSpawn[0], y: CENTER_TO_FEET, z: bSpawn[2], vx: 0, vy: 0, vz: 0 });
  const bClosed = await until(async () => ((await visible(B, '.shop')) ? null : true), 3000);
  check(
    'Téléphone : bouton « 🛒 BOUTIQUE » près du marchand, un appui ouvre ; toucher « Grenade » l’achète, la Longue-vue trop chère est refusée ; s’éloigner ferme',
    !!shopBtn && !!bOpen && !!bGren && bCoins === 4 && !!bClosed,
    `grenades ${pb.grenades}, pièces ${bCoins}`,
  );

  // Mort : achats perdus, pièces gardées (Alice tuée, lit debout).
  const coinsBefore = pa.coins;
  hurt(0, 1, 500);
  await until(() => (!pa.sim.alive ? true : null), 2000);
  await until(() => (pa.sim.alive ? true : null), (BEDWARS.respawn + 3) * 1000);
  const after = await until(async () => {
    const i = await info(A);
    return i.owned === 1 && i.weapon === 0 ? i : null;
  }, 3000);
  check('Après une mort : retour au pistolet seul, armure perdue, pièces gardées (+4 pour Bob)', !!after && pa.armor === 0 && pa.coins === coinsBefore && pb.coins === bCoins + 4, `pièces Alice ${pa.coins}, Bob ${pb.coins}`);

  // ------------------------------------------------------------ Étape 3 : blocs
  // Pierre achetée au clavier (touche 0 : dixième article).
  pa.coins = 20;
  await look(A, -0.2, atMerchant(pa, 0));
  await until(async () => ((await info(A)).usePrompt?.includes('boutique') ? true : null), 3000);
  await A.p.keyboard.press('KeyF');
  await until(async () => ((await visible(A, '.shop')) ? true : null), 2000);
  const rows = await A.p.evaluate(() => Array.from(document.querySelectorAll('.shop-item')).map((e) => `${e.querySelector('kbd')!.textContent}:${(e as HTMLElement).dataset.item}`));
  await A.p.keyboard.press('Digit0');
  const stoneBought = await until(() => (pa.stone === 8 ? true : null), 3000);
  await A.p.keyboard.press('KeyF');
  await until(async () => ((await visible(A, '.shop')) ? null : true), 2000);
  check(
    'Boutique : 10 articles (laine en 9, pierre en 0) ; la touche 0 achète 8 blocs de pierre',
    rows.length === 10 && rows[8] === '9:wool' && rows[9] === '0:stone' && !!stoneBought && pa.coins === 12,
    rows.slice(8).join(' '),
  );

  // Au bord intérieur de son île, regard vers le bas, face au centre.
  const sp0 = arena.map.bases[arena.bases[0]].spawn;
  const edgeR = 30 - 5.5 + 0.6;
  Object.assign(pa.sim, { x: Math.sin(sp0.yaw) * edgeR, y: CENTER_TO_FEET, z: Math.cos(sp0.yaw) * edgeR, vx: 0, vy: 0, vz: 0 });
  await look(A, -0.95, sp0.yaw);
  await sleep(500);
  const kit = await text(A, '.gear-chip.blocks .bk.wool');
  await A.p.keyboard.press('KeyB');
  const ghost = await until(async () => {
    const i = await info(A);
    return i.buildMode && i.ghost ? i : null;
  }, 2000);
  await sleep(200);
  await A.p.screenshot({ path: `${SHOTS}/102-bedwars-construction.png` });
  check(
    'B : mode construction (arme rangée), cube fantôme au-dessus du vide devant l’île ; 24 laines au départ (HUD)',
    !!ghost && ghost.ghost[1] === -1 && kit.includes(String(BLOCK.startWool)) && (await visible(A, '.gear-chip.blocks.building')),
    `${kit} • case ${ghost?.ghost}`,
  );

  // Un clic : un bloc de laine dans la case montrée, chez les deux joueurs (rendu et physique).
  await A.p.mouse.down();
  await sleep(60);
  await A.p.mouse.up();
  const placed = await until(() => (arena.blocks.size === 1 ? true : null), 2000);
  const firstKey = [...arena.blocks.keys()][0] as number;
  const cell = keyCell(firstKey);
  const blockSynced = await until(async () => {
    const [x, y] = [await info(A), await info(B)];
    return x.blocks === 1 && y.blocks === 1 && x.physicsBlocks === 1 && y.physicsBlocks === 1 && x.blocksDrawn === 1 && y.blocksDrawn === 1 ? true : null;
  }, 3000);
  const chipAfter = await until(async () => {
    const t = await text(A, '.gear-chip.blocks .bk.wool');
    return t.includes(String(BLOCK.startWool - 1)) ? t : null;
  }, 2000);
  check(
    'Clic : un bloc de laine posé dans la case montrée ; réserve 23 ; vu par Alice et Bob (rendu + physique)',
    !!placed && !!blockSynced && !!chipAfter && JSON.stringify(cell) === JSON.stringify(ghost?.ghost) && pa.wool === BLOCK.startWool - 1 && arena.blocks.get(firstKey).type === WOOL,
    `case ${cell} (aperçu ${ghost?.ghost})`,
  );

  // Clic droit : pierre ; un clic pose un bloc de pierre.
  await A.p.mouse.down({ button: 'right' });
  await sleep(60);
  await A.p.mouse.up({ button: 'right' });
  const stoneSel = await until(async () => ((await info(A)).buildType === STONE && (await visible(A, '.gear-chip.blocks .bk.stone.sel')) ? true : null), 2000);
  await A.p.mouse.down();
  await sleep(60);
  await A.p.mouse.up();
  const stonePlaced = await until(() => ([...arena.blocks.values()].some((b: any) => b.type === STONE) ? true : null), 2000);
  check('Clic droit : la pierre est choisie (HUD) ; un clic pose un bloc de pierre, réserve 7', !!stoneSel && !!stonePlaced && pa.stone === 7, `${arena.blocks.size} blocs`);

  // Debout sur le bloc de laine, au-dessus du vide : la prédiction locale le porte comme le serveur.
  await A.p.keyboard.press('KeyB');
  const top = cell[1] + 1 + CENTER_TO_FEET;
  for (const k of [...arena.blocks.keys()]) if (k !== firstKey) arena.damageBlock(k, 1000);
  Object.assign(pa.sim, { x: cell[0] + 0.5, y: top, z: cell[2] + 0.5, vx: 0, vy: 0, vz: 0 });
  await sleep(1200);
  const heights: number[] = [];
  for (let n = 0; n < 6; n++) {
    heights.push((await info(A)).pos[1]);
    await sleep(120);
  }
  await A.p.screenshot({ path: `${SHOTS}/103-bedwars-sur-le-bloc.png` });
  check(
    'Debout sur un bloc au-dessus du vide : ni chute ni à-coups (prédiction du client = serveur)',
    pa.sim.alive && Math.abs(pa.sim.y - top) < 0.1 && heights.every((y) => Math.abs(y - top) < 0.1) && !(await info(A)).buildMode,
    heights.map((y) => y.toFixed(2)).join(' '),
  );

  // Les balles cassent les blocs : deux balles de pistolet brisent la laine (éclats chez Bob aussi).
  Object.assign(pa.sim, { x: sp0.pos[0], y: CENTER_TO_FEET, z: sp0.pos[2], vx: 0, vy: 0, vz: 0 });
  arena.damageBlock(firstKey, 1000);
  await sleep(500);
  const eyeY = CENTER_TO_FEET + EYE_HEIGHT - CENTER_TO_FEET;
  const bx = Math.floor(sp0.pos[0] - Math.sin(sp0.yaw) * 3.5);
  const bz = Math.floor(sp0.pos[2] - Math.cos(sp0.yaw) * 3.5);
  const target = cellKey(bx, Math.floor(eyeY), bz);
  arena.addBlockAt(target, 1, WOOL);
  const dx = bx + 0.5 - pa.sim.x;
  const dy = Math.floor(eyeY) + 0.5 - (pa.sim.y - CENTER_TO_FEET + EYE_HEIGHT);
  const dz = bz + 0.5 - pa.sim.z;
  await A.p.keyboard.press('Digit1');
  await look(A, Math.atan2(dy, Math.hypot(dx, dz)), Math.atan2(-dx, -dz));
  const brokenBefore = (await info(B)).blocksSeenBroken;
  await sleep(600);
  for (let n = 0; n < 2; n++) {
    await A.p.mouse.down();
    await sleep(60);
    await A.p.mouse.up();
    await sleep(350);
  }
  const shotDown = await until(() => (!arena.blocks.has(target) ? true : null), 2000);
  const bSaw = await until(async () => {
    const i = await info(B);
    return i.blocks === 0 && i.physicsBlocks === 0 && i.blocksSeenBroken > brokenBefore ? i : null;
  }, 3000);
  check('Deux balles de pistolet brisent un bloc de laine ; il disparaît chez Bob (rendu, physique, éclats)', !!shotDown && !!bSaw, `${arena.blocks.size} bloc(s) restant(s)`);

  // Téléphone : bouton 🧱 BLOCS ; en construction, TIR devient POSER et VISER change de bloc.
  const bBuildBtn = await until(async () => ((await visible(B, '.t-btn.build')) ? true : null), 3000);
  await B.p.locator('.t-btn.build').tap();
  const bBuilding = await until(async () => ((await info(B)).buildMode ? true : null), 2000);
  const fireLbl = await text(B, '.t-btn.fire .t-lbl');
  const aimLbl = await text(B, '.t-btn.aim .t-lbl');
  await B.p.screenshot({ path: `${SHOTS}/104-bedwars-construction-mobile.png` });
  await B.p.locator('.t-btn.aim').tap();
  const bStone = await until(async () => ((await info(B)).buildType === STONE ? true : null), 2000);
  await B.p.locator('.t-btn.build').tap();
  const bOff = await until(async () => (!(await info(B)).buildMode ? true : null), 2000);
  check(
    'Téléphone : bouton « 🧱 BLOCS » ; en construction TIR devient « POSER », VISER devient « BLOC » (laine ↔ pierre) ; nouvel appui : retour aux armes',
    !!bBuildBtn && !!bBuilding && fireLbl === 'POSER' && aimLbl === 'BLOC' && !!bStone && !!bOff,
    `${fireLbl} / ${aimLbl}`,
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
