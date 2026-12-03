// Test navigateur : retour de touche immédiat malgré 250 ms de latence simulée.
// Prérequis : npm run build, puis Playwright (voir README, section Tests).
// Lancement : npm run test:latence
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer } from '../server/src/index';
import { CENTER_TO_FEET } from '@shared/constants/game';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.argv[2] ?? 'e2e-screenshots';
mkdirSync(SHOTS, { recursive: true });
const DELAY = 250;
const srv = await startServer({ port: 0, host: '127.0.0.1', logLevel: 'warn' });
// Latence simulée : chaque message du serveur part 250 ms plus tard.
srv.game.io.on('connection', (s) => {
  const orig = s.emit.bind(s) as (...a: unknown[]) => boolean;
  (s as unknown as { emit: unknown }).emit = (...args: unknown[]) => (setTimeout(() => orig(...args), DELAY), true);
});
const base = `http://127.0.0.1:${srv.port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const mk = async () => { const p = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage(); const errs: string[] = []; p.on('pageerror', (e: Error) => errs.push(e.message)); return { p, errs }; };
const A = await mk(), B = await mk();
for (const P of [A, B]) { await P.p.goto(base); await P.p.waitForSelector('#boot', { state: 'detached', timeout: 60000 }); }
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
await A.p.getByRole('button', { name: 'PRÊT !' }).click();
await B.p.getByRole('button', { name: 'PRÊT !' }).click();
for (const P of [A, B]) await P.p.mouse.click(480, 270);
const room = srv.game.rooms.get(code)!;
for (let i = 0; i < 100 && room.phase !== 'playing'; i++) await sleep(100);
await sleep(500);
const info = await A.p.evaluate(() => (window as any).__duelzone.info());
const [pa, pb] = room.debugArena.players;
// A en zone dégagée ; B 5 m devant A, dans l'axe de sa visée.
Object.assign(pa.sim, { x: 5, y: CENTER_TO_FEET, z: 7, vx: 0, vy: 0, vz: 0 });
Object.assign(pb.sim, { x: 5 - Math.sin(info.yaw) * 5, y: CENTER_TO_FEET, z: 7 - Math.cos(info.yaw) * 5, vx: 0, vy: 0, vz: 0 });
await sleep(2500);
await A.p.evaluate(() => {
  const w = window as any; w.__t = {};
  const hm = document.querySelector('.hitmarker')!;
  new MutationObserver(() => { if (hm.classList.contains('show') && !w.__t.marker) w.__t.marker = performance.now(); }).observe(hm, { attributes: true });
  new MutationObserver(() => { if (document.querySelector('.damage-num') && !w.__t.confirm) w.__t.confirm = performance.now(); }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('mousedown', () => { w.__t.click ??= performance.now(); }, { capture: true });
});
const hpBefore = pb.hp;
await A.p.keyboard.press('Digit2'); // fusil d'assaut
await sleep(1200);
await A.p.mouse.down(); await sleep(150); await A.p.mouse.up();
await sleep(2500);
const t = await A.p.evaluate(() => (window as any).__t);
console.log(`PV de B : ${hpBefore} -> ${pb.hp}`);
console.log(`marqueur de touche : +${(t.marker - t.click).toFixed(0)} ms après le clic`);
console.log(`confirmation serveur (chiffre de dégâts) : +${(t.confirm - t.click).toFixed(0)} ms après le clic`);
console.log(`FPS (rendu logiciel) : ${(await A.p.evaluate(() => (window as any).__duelzone.info())).fps}`);
console.log('erreurs JS :', [...A.errs, ...B.errs].filter((e) => !e.includes('deprecated')));
await A.p.screenshot({ path: `${SHOTS}/08-touche-latence.png` });
const errors = [...A.errs, ...B.errs].filter((e) => !e.includes('deprecated'));
const ok = pb.hp < hpBefore && t.marker > 0 && t.confirm > 0 && t.confirm - t.marker > DELAY * 0.8 && errors.length === 0;
console.log(ok ? '✔ Le marqueur de touche précède la confirmation du serveur' : '✘ Échec du test de latence');
await browser.close(); await srv.close(); process.exit(ok ? 0 : 1);
