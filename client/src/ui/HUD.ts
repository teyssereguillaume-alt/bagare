/**
 * Interface de combat : vie, munitions, arme, rechargement, viseur, scores,
 * chronomètre, manche, notifications, connexion de l'adversaire.
 */
import { VOID_NAME, VOID_WEAPON } from '@shared/constants/bedwars';
import { getClass, type ClassId } from '@shared/constants/classes';
import { GRENADE, MAX_HEALTH } from '@shared/constants/game';
import { getMode } from '@shared/constants/modes';
import { KNIFE } from '@shared/constants/knife';
import { MINE } from '@shared/constants/trapper';
import { WEAPONS } from '@shared/constants/weapons';
import { SLOTS, type KillFeedEvent, type RoomStateDTO } from '@shared/types/protocol';
import { h } from './dom';
import { ShopPanel } from './Shop';
import { keyLabel } from './keys';
import type { TouchButtons, TouchControls } from './TouchControls';

export interface HudFrame {
  hp: number;
  weapon: number;
  mag: number[];
  reserve: number[];
  reload: number; // progression 0..1, -1 inactif
  spreadPx: number;
  aiming: boolean;
  scoped: boolean;
  alive: boolean;
  serverNow: number;
  fps: number;
  ping: number;
  locked: boolean;
  /** Atout de classe et grenades du joueur local. */
  gear: HudGear | null;
  /** Piégeur : mines posées (à la place des munitions), null sinon. */
  mines?: { placed: number; max: number } | null;
  /** Corps à corps : couteau seul (ni munitions, ni armes, ni grenade). */
  knife?: boolean;
  /** Boutons tactiles à afficher (null hors mode tactile). */
  touch?: TouchButtons | null;
  /** Bedwars : armes possédées (masque), pièces et armure (null hors Bedwars). */
  owned?: number;
  coins?: number | null;
  armor?: number | null;
  /** Bedwars : blocs en réserve, bloc choisi (0 laine, 1 pierre) et mode construction. */
  blocks?: { wool: number; stone: number; type: number; on: boolean } | null;
}

export interface HudGear {
  cls: ClassId;
  /** Temps d'atout actif restant (s), 0 si inactif. */
  active: number;
  /** Temps de recharge restant (s). */
  cooldown: number;
  grenades: number;
  /** Temps avant la prochaine grenade (s ; 0 : réserve pleine). */
  grenadeCd: number;
  /** Mode Explosif : grenades à volonté (piégeur compris). */
  unlimited?: boolean;
  /** Pas de grenade dans ce mode (Corps à corps). */
  none?: boolean;
}

interface ScoreBoxEls {
  box: HTMLDivElement;
  /** Bedwars : état du lit du joueur (debout, détruit, éliminé). */
  bed: HTMLSpanElement;
  name: HTMLSpanElement;
  sc: HTMLSpanElement;
  conn: HTMLSpanElement;
  pips: HTMLDivElement;
  mid: HTMLDivElement;
}

const PING_COLORS = { step: 'step', shot: 'shot', grenade: 'grenade' } as const;

export class HUD {
  readonly el: HTMLDivElement;
  /** Tableau des scores : une case par emplacement, réparties à gauche et à droite du chrono. */
  private readonly boxes: ScoreBoxEls[];
  private readonly hudTop: HTMLDivElement;
  private readonly sideL: HTMLDivElement;
  private readonly sideR: HTMLDivElement;
  private layoutKey = '';
  private readonly timerBox: HTMLDivElement;
  private readonly timer: HTMLSpanElement;
  private readonly roundLabel: HTMLSpanElement;
  private readonly hpNum: HTMLDivElement;
  private readonly hpFill: HTMLDivElement;
  private readonly heart: HTMLDivElement;
  private readonly mag: HTMLSpanElement;
  private readonly res: HTMLSpanElement;
  private readonly wname: HTMLDivElement;
  private readonly slots: HTMLDivElement[] = [];
  private readonly crosshair: HTMLDivElement;
  private readonly chParts: HTMLElement[];
  private readonly hitmarker: HTMLDivElement;
  private readonly reloadBox: HTMLDivElement;
  private readonly reloadFill: HTMLDivElement;
  private readonly center: HTMLDivElement;
  private readonly blindfold: HTMLDivElement;
  private readonly blindCount: HTMLDivElement;
  private readonly blindText: HTMLDivElement;
  private readonly killfeed: HTMLDivElement;
  private readonly notice: HTMLDivElement;
  private readonly vignette: HTMLDivElement;
  private readonly dmgDir: HTMLDivElement;
  private readonly scope: HTMLDivElement;
  private readonly fps: HTMLDivElement;
  private readonly clickToPlay: HTMLDivElement;
  private readonly dmgLayer: HTMLDivElement;
  private readonly pingDir: HTMLDivElement;
  private readonly hintArrow: HTMLDivElement;
  /** Cache-cache : écran blanc du chercheur aveuglé par la flashbang. */
  private readonly flashed: HTMLDivElement;
  private flashAlpha = 0;
  private readonly overlay: HTMLDivElement;
  private readonly healFlash: HTMLDivElement;
  private readonly ability: HTMLDivElement;
  private readonly abilityName: HTMLSpanElement;
  private readonly abilityState: HTMLSpanElement;
  private readonly abilityFill: HTMLDivElement;
  private readonly grenade: HTMLDivElement;
  private readonly grenadeCount: HTMLSpanElement;
  private readonly coins: HTMLDivElement;
  private readonly coinsCount: HTMLSpanElement;
  private readonly blocks: HTMLDivElement;
  private readonly woolCount: HTMLSpanElement;
  private readonly stoneCount: HTMLSpanElement;
  private blocksKey = '';
  private lastCoins = 0;
  private readonly armor: HTMLDivElement;
  private readonly armorFill: HTMLDivElement;
  private readonly armorNum: HTMLSpanElement;
  /** Bedwars : boutique du marchand. */
  readonly shop: ShopPanel;
  private gearKey = '';
  private readonly modeInfo: HTMLDivElement;
  /** Joueur KO qui suit un autre joueur (parties à 3 ou plus). */
  private readonly spectate: HTMLDivElement;
  private spectateKey = '';
  private modeInfoKey = '';
  private readonly zoneMarker: HTMLDivElement;
  private readonly zoneDist: HTMLSpanElement;
  /** Bedwars : invite à détruire un lit (touche F) et jauge de progression. */
  private readonly usePrompt: HTMLDivElement;
  private readonly useText: HTMLSpanElement;
  private readonly useFill: HTMLDivElement;
  private useKey = '';
  private bedsKey = '';
  private state: RoomStateDTO | null = null;
  private lastHp = MAX_HEALTH;
  private centerKey = '';
  private noticeTimer = 0;
  showFps = false;
  /** Commandes tactiles (téléphones, tablettes), placées sous le reste du HUD. */
  private touchUi: TouchControls | null = null;

  constructor() {
    this.boxes = SLOTS.map((slot) => {
      const name = h('span', { class: 'nm' });
      const sc = h('span', { class: 'sc' }, '0');
      const conn = h('span', { class: 'conn', title: 'Connexion' });
      const pips = h('div', { class: 'pips' });
      const bed = h('span', { class: 'bed-state hidden' });
      const mid = h('div', {}, h('div', { class: 'nm-row' }, bed, name), pips);
      const box = h('div', { class: `score-box p${slot}` }, conn, mid, sc);
      return { box, bed, name, sc, conn, pips, mid };
    });
    this.sideL = h('div', { class: 'score-side left' });
    this.sideR = h('div', { class: 'score-side right' });
    this.timer = h('span', { class: 'tm' }, '1:30');
    this.roundLabel = h('span', { class: 'rd' }, 'Manche 1');
    this.timerBox = h('div', { class: 'timer-box' }, this.timer, this.roundLabel);

    this.hpNum = h('div', { class: 'hp-num' }, '100');
    this.hpFill = h('div', { class: 'hp-fill' });
    this.heart = h('div', { class: 'hp-heart' }, '♥');

    this.mag = h('span', { class: 'ammo-mag' }, '30');
    this.res = h('span', { class: 'ammo-res' }, '/ 90');
    this.wname = h('div', { class: 'weapon-name' });
    const slotsBox = h('div', { class: 'weapon-slots' });
    for (const w of WEAPONS) {
      const sw = h('span', { class: 'sw' });
      sw.style.background = `#${w.color.toString(16).padStart(6, '0')}`;
      const slot = h('div', { class: 'wslot', title: `${w.family} : ${w.name}` }, h('span', { class: 'n' }, String(w.slot + 1)), sw);
      // Mode tactile : toucher un emplacement choisit l'arme.
      slot.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.touchUi?.selectWeapon(this.slots.indexOf(slot));
      });
      this.slots.push(slot);
      slotsBox.append(slot);
    }

    this.chParts = ['ch-t', 'ch-b', 'ch-l', 'ch-r'].map((c) => h('i', { class: c }));
    this.crosshair = h('div', { class: 'crosshair' }, ...this.chParts, h('i', { class: 'ch-d' }));
    this.hitmarker = h('div', { class: 'hitmarker' });
    this.reloadFill = h('div', {});
    this.reloadBox = h('div', { class: 'reload-ring hidden' }, 'RECHARGEMENT', h('div', { class: 'reload-bar' }, this.reloadFill));
    this.center = h('div', { class: 'center-msg' });
    this.blindCount = h('div', { class: 'bf-count' });
    this.blindText = h('div', { class: 'bf-text' });
    this.blindfold = h('div', { class: 'blindfold hidden' }, h('div', { class: 'bf-icon' }, '🙈'), h('div', { class: 'bf-title' }, 'YEUX BANDÉS'), this.blindCount, this.blindText);
    this.flashed = h('div', { class: 'flashed' }, h('div', { class: 'fl-title' }, 'AVEUGLÉ !'));
    this.killfeed = h('div', { class: 'killfeed' });
    this.notice = h('div', { class: 'notice hidden' });
    this.vignette = h('div', { class: 'vignette' });
    this.dmgDir = h('div', { class: 'dmg-dir' });
    this.scope = h('div', { class: 'scope hidden' });
    this.fps = h('div', { class: 'fps hidden' });
    this.clickToPlay = h('div', { class: 'click-to-play hidden' }, 'Clique pour reprendre le contrôle');
    this.dmgLayer = h('div', {});
    this.pingDir = h('div', { class: 'ping-dir' });
    this.hintArrow = h('div', { class: 'hint-arrows hidden' });
    this.modeInfo = h('div', { class: 'mode-info hidden' });
    this.spectate = h('div', { class: 'spectate hidden' });
    this.zoneDist = h('span', { class: 'zm-dist' });
    this.zoneMarker = h('div', { class: 'zone-marker hidden' }, h('span', { class: 'zm-icon' }, '👑'), this.zoneDist);
    this.useText = h('span', { class: 'use-text' });
    this.useFill = h('div', { class: 'use-fill' });
    this.usePrompt = h('div', { class: 'use-prompt hidden' }, this.useText, h('div', { class: 'use-bar' }, this.useFill));
    this.overlay = h('div', { class: 'ability-overlay' });
    this.healFlash = h('div', { class: 'heal-flash' });
    this.abilityName = h('span', { class: 'ab-name' });
    this.abilityState = h('span', { class: 'ab-state' });
    this.abilityFill = h('div', { class: 'ab-fill' });
    this.ability = h('div', { class: 'gear-chip ability' }, this.abilityFill, h('kbd', {}, 'E'), h('div', { class: 'ab-text' }, this.abilityName, this.abilityState));
    this.coinsCount = h('span', { class: 'co-count' }, '0');
    this.coins = h('div', { class: 'gear-chip coins hidden', title: 'Pièces (Bedwars)' }, h('span', { class: 'co-icon' }, '🪙'), this.coinsCount);
    this.woolCount = h('span', { class: 'bk-n' }, '0');
    this.stoneCount = h('span', { class: 'bk-n' }, '0');
    this.blocks = h(
      'div',
      { class: 'gear-chip blocks hidden', title: 'Blocs (Bedwars) : B pour construire, clic droit pour changer de bloc' },
      h('kbd', {}, 'B'),
      h('span', { class: 'bk wool' }, h('span', { class: 'bk-ico' }, '🧶'), this.woolCount),
      h('span', { class: 'bk stone' }, h('span', { class: 'bk-ico' }, '🪨'), this.stoneCount),
    );
    this.armorFill = h('div', { class: 'ar-fill' });
    this.armorNum = h('span', { class: 'ar-num' });
    this.armor = h('div', { class: 'armor-row hidden' }, h('span', { class: 'ar-icon' }, '🛡️'), h('div', { class: 'ar-bar' }, this.armorFill), this.armorNum);
    this.shop = new ShopPanel();
    this.grenadeCount = h('span', { class: 'gr-count' }, `×${GRENADE.max}`);
    this.grenade = h('div', { class: 'gear-chip grenade', title: `Grenade (une toutes les ${GRENADE.cooldown} s)` }, h('kbd', {}, 'G'), h('span', { class: 'gr-icon' }), this.grenadeCount);

    this.el = h(
      'div',
      { class: 'hud hidden' },
      this.scope,
      this.overlay,
      this.healFlash,
      this.vignette,
      this.dmgDir,
      this.pingDir,
      this.hintArrow,
      this.dmgLayer,
      this.zoneMarker,
      this.crosshair,
      this.hitmarker,
      this.reloadBox,
      this.usePrompt,
      this.blindfold,
      this.flashed,
      (this.hudTop = h('div', { class: 'hud-top' }, this.sideL, this.timerBox, this.sideR)),
      this.modeInfo,
      this.spectate,
      this.notice,
      this.killfeed,
      this.center,
      h('div', { class: 'hud-health' }, this.heart, h('div', {}, this.hpNum, h('div', { class: 'hp-bar' }, this.hpFill), this.armor)),
      h('div', { class: 'hud-gear' }, this.ability, this.grenade, this.coins, this.blocks),
      h('div', { class: 'hud-ammo' }, this.wname, h('div', { class: 'ammo-main' }, this.mag, this.res), slotsBox),
      this.fps,
      this.clickToPlay,
      this.shop.el,
    );
  }

  show(): void {
    this.el.classList.remove('hidden');
  }

  /** Bedwars : appui sur le bouton tactile « BOUTIQUE ». */
  consumeShopTap(): boolean {
    return this.touchUi?.consumeShopTap() ?? false;
  }

  /** Branche les commandes tactiles (sous les autres éléments du HUD). */
  attachTouch(t: TouchControls): void {
    this.touchUi = t;
    this.el.prepend(t.el);
    // La lunette du sniper passe sous les commandes tactiles (sinon elle masque
    // les boutons de tir, de visée… pendant qu'on vise).
    this.el.prepend(this.scope);
  }

  /** Disposition tactile (boutons à l'écran, HUD réorganisé). */
  setTouch(on: boolean): void {
    this.el.classList.toggle('touch', on);
    this.touchUi?.setEnabled(on);
    this.clickToPlay.textContent = keyLabel.resume();
    this.spectateKey = '';
  }

  hide(): void {
    this.el.classList.add('hidden');
  }

  /** Cache-cache : écran noir du chercheur pendant que l'adversaire se cache (null : retiré). */
  setBlindfold(count: string | null, text = ''): void {
    const on = count !== null;
    if (this.blindfold.classList.contains('hidden') === on) this.blindfold.classList.toggle('hidden', !on);
    if (on && this.blindCount.textContent !== count) this.blindCount.textContent = count;
    if (on && this.blindText.textContent !== text) this.blindText.textContent = text;
  }

  /** Écran blanc de la flashbang : 1 = aveuglé, 0 = rien. */
  setFlashed(alpha: number): void {
    const a = Math.round(Math.max(0, Math.min(1, alpha)) * 100) / 100;
    if (a === this.flashAlpha) return;
    this.flashAlpha = a;
    this.flashed.style.opacity = String(a);
    this.flashed.classList.toggle('on', a > 0);
  }

  get flashedAlpha(): number {
    return this.flashAlpha;
  }

  get blindfolded(): boolean {
    return !this.blindfold.classList.contains('hidden');
  }

  /** Chasse : à quatre pattes, ni viseur ni munitions (la proie ne tire pas). */
  setProne(on: boolean): void {
    if (this.el.classList.contains('prone') !== on) this.el.classList.toggle('prone', on);
  }

  setRoom(s: RoomStateDTO): void {
    this.state = s;
    // Chasse : ni vie, ni atout, ni grenade, une seule arme (masqués).
    this.el.classList.toggle('hunt', getMode(s.mode).hunt);
    // Emplacements occupés : la moitié à gauche du chrono, le reste à droite.
    // Bedwars en équipes : Rouge à gauche, Bleu à droite.
    const slots = SLOTS.filter((i) => s.players[i]);
    const teams = !!s.teams;
    const half = Math.ceil(slots.length / 2);
    const left = teams ? slots.filter((i) => s.team[i] === 0) : slots.slice(0, half);
    const right = teams ? slots.filter((i) => s.team[i] !== 0) : slots.slice(half);
    const key = `${left.join(',')}|${right.join(',')}|${teams}`;
    if (key !== this.layoutKey) {
      this.layoutKey = key;
      const place = (side: HTMLDivElement, list: readonly number[], isLeft: boolean) => {
        side.replaceChildren(
          ...list.map((i) => {
            const b = this.boxes[i]!;
            // Côté gauche : connexion, nom, score ; côté droit : en miroir.
            if (isLeft) b.box.replaceChildren(b.conn, b.mid, b.sc);
            else b.box.replaceChildren(b.sc, b.mid, b.conn);
            return b.box;
          }),
        );
      };
      place(this.sideL, left, true);
      place(this.sideR, right, false);
      this.hudTop.classList.toggle('multi', slots.length > 2);
    }
    for (const i of slots) {
      const p = s.players[i]!;
      const b = this.boxes[i]!;
      const score = s.scores[i] ?? 0;
      b.name.textContent = p.name + (s.you === i ? ' (toi)' : '');
      b.sc.textContent = String(score);
      b.conn.classList.toggle('off', !p.connected);
      b.box.classList.toggle('me', s.you === i);
      b.box.classList.toggle('team0', teams && s.team[i] === 0);
      b.box.classList.toggle('team1', teams && s.team[i] === 1);
      // Pastilles pour les petits scores ; au-delà, le score affiché suffit.
      b.pips.replaceChildren(...(s.target <= 10 && slots.length <= 2 ? Array.from({ length: s.target }, (_, k) => h('span', { class: `pip${k < score ? ' on' : ''}` })) : []));
    }
    const mode = getMode(s.mode);
    if (mode.kind === 'rounds') this.roundLabel.textContent = s.phase === 'sudden' ? 'MORT SUBITE' : `Manche ${Math.max(1, s.round)}`;
    else if (mode.bedwars) this.roundLabel.textContent = s.phase === 'sudden' ? 'PLUS DE LITS' : 'Lits debout';
    else this.roundLabel.textContent = s.phase === 'sudden' ? 'PROLONGATION' : mode.name;
    this.timerBox.classList.toggle('sudden', s.phase === 'sudden');
  }

  frame(f: HudFrame): void {
    const s = this.state;
    if (f.touch && this.touchUi) this.touchUi.update(f.touch);
    // Chronomètre
    if (s) {
      let remaining = 0;
      if (s.pausedUntil > 0) remaining = s.phaseEndsAt - s.serverTime;
      else if (s.phase === 'playing' || s.phase === 'sudden') remaining = s.phaseEndsAt - Math.max(f.serverNow, s.frozenUntil);
      else if (s.phase === 'countdown') remaining = getMode(s.mode).duration * 1000;
      remaining = Math.max(0, remaining);
      const sec = Math.ceil(remaining / 1000);
      this.timer.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      this.timerBox.classList.toggle('low', s.phase === 'playing' && sec <= 10);
    }
    // Vie
    const hp = Math.max(0, Math.round(f.hp));
    this.hpNum.textContent = String(hp);
    this.hpFill.style.width = `${(hp / MAX_HEALTH) * 100}%`;
    this.hpFill.className = `hp-fill${hp <= 30 ? ' low' : hp <= 60 ? ' mid' : ''}`;
    if (hp < this.lastHp) {
      this.heart.classList.remove('hurt');
      void this.heart.offsetWidth;
      this.heart.classList.add('hurt');
    }
    this.lastHp = hp;
    this.vignette.style.opacity = hp > 0 && hp <= 30 ? String(0.35 + (30 - hp) / 60) : '0';

    // Munitions (piégeur : mines posées / maximum)
    const w = WEAPONS[f.weapon]!;
    const mag = f.mag[f.weapon] ?? 0;
    this.el.classList.toggle('trapper', !!f.mines);
    this.el.classList.toggle('knife', !!f.knife);
    const building = !!f.blocks?.on;
    this.el.classList.toggle('building', building);
    if (building && f.blocks) {
      // Bedwars, mode construction : le bloc choisi et sa réserve.
      const n = f.blocks.type === 1 ? f.blocks.stone : f.blocks.wool;
      this.mag.textContent = String(n);
      this.mag.classList.toggle('low', n === 0);
      this.res.textContent = f.blocks.type === 1 ? '🪨' : '🧶';
      this.wname.textContent = f.blocks.type === 1 ? 'PIERRE' : 'LAINE';
    } else if (f.knife) {
      this.mag.textContent = '🔪';
      this.mag.classList.remove('low');
      this.res.textContent = '';
      this.wname.textContent = KNIFE.name.toUpperCase();
    } else if (f.mines) {
      this.mag.textContent = String(f.mines.placed);
      this.mag.classList.remove('low');
      this.res.textContent = Number.isFinite(f.mines.max) ? `/ ${f.mines.max}` : '/ ∞';
      this.wname.textContent = 'MINES POSÉES';
    } else {
      this.mag.textContent = String(mag);
      this.mag.classList.toggle('low', mag <= Math.ceil(w.magSize * 0.25));
      this.res.textContent = `/ ${f.reserve[f.weapon] ?? 0}`;
      this.wname.textContent = w.name;
    }
    const owned = f.owned ?? -1;
    this.slots.forEach((el, i) => {
      el.classList.toggle('active', i === f.weapon);
      el.classList.toggle('locked', (owned & (1 << i)) === 0);
      el.classList.toggle('empty', (f.mag[i] ?? 0) + (f.reserve[i] ?? 0) === 0);
    });
    this.reloadBox.classList.toggle('hidden', f.reload < 0 || !f.alive);
    if (f.reload >= 0) this.reloadFill.style.width = `${Math.round(f.reload * 100)}%`;

    // Viseur
    const gap = 6 + f.spreadPx;
    const [t, b, l, r] = this.chParts as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    t.style.top = `${-gap - 12}px`;
    b.style.top = `${gap}px`;
    l.style.left = `${-gap - 12}px`;
    r.style.left = `${gap}px`;
    this.crosshair.classList.toggle('hidden', f.scoped || !f.alive);
    this.scope.classList.toggle('hidden', !f.scoped || !f.alive);

    this.updateGear(f.gear, f.alive);

    // Bedwars : pièces et armure.
    const coins = f.coins ?? null;
    this.coins.classList.toggle('hidden', coins === null);
    if (coins !== null && this.coinsCount.textContent !== String(coins)) {
      if (coins > this.lastCoins) {
        this.coins.classList.remove('gain');
        void this.coins.offsetWidth;
        this.coins.classList.add('gain');
      }
      this.coinsCount.textContent = String(coins);
    }
    this.lastCoins = coins ?? 0;
    const bk = f.blocks ?? null;
    const bkKey = bk ? `${bk.wool}|${bk.stone}|${bk.type}|${bk.on}` : '';
    if (bkKey !== this.blocksKey) {
      this.blocksKey = bkKey;
      this.blocks.classList.toggle('hidden', !bk);
      if (bk) {
        this.woolCount.textContent = String(bk.wool);
        this.stoneCount.textContent = String(bk.stone);
        this.blocks.classList.toggle('building', bk.on);
        this.blocks.querySelector('.bk.wool')!.classList.toggle('sel', bk.type === 0);
        this.blocks.querySelector('.bk.stone')!.classList.toggle('sel', bk.type === 1);
      }
    }
    const armor = f.armor ?? 0;
    this.armor.classList.toggle('hidden', armor <= 0 || !f.alive);
    if (armor > 0) {
      this.armorFill.style.transform = `scaleX(${Math.min(1, armor / 100)})`;
      this.armorNum.textContent = String(Math.round(armor));
    }

    this.fps.classList.toggle('hidden', !this.showFps);
    if (this.showFps) this.fps.textContent = `${Math.round(f.fps)} FPS • ${Math.round(f.ping)} ms`;
    this.clickToPlay.classList.toggle('hidden', f.locked || !s || s.phase === 'matchEnd');
  }

  private updateGear(g: HudGear | null, alive: boolean): void {
    this.ability.classList.toggle('hidden', !g);
    // Le piégeur n'a pas de grenade (sauf en mode Explosif).
    this.grenade.classList.toggle('hidden', !g || !!g.none || (g.cls === 'trapper' && !g.unlimited));
    if (!g) {
      this.gearKey = '';
      return;
    }
    const c = getClass(g.cls);
    const st = g.active > 0 ? 'active' : g.cooldown > 0 ? 'cooldown' : 'ready';
    const label = st === 'active' ? `${g.active.toFixed(1)} s` : st === 'cooldown' ? `${Math.ceil(g.cooldown)} s` : 'PRÊT';
    const grLabel = grenadeLabel(g);
    const key = `${g.cls}|${st}|${label}|${grLabel}|${alive}`;
    if (key !== this.gearKey) {
      this.gearKey = key;
      this.ability.style.setProperty('--cls', c.color);
      this.ability.className = `gear-chip ability ${st}${alive ? '' : ' off'}`;
      this.abilityName.textContent = c.ability.toUpperCase();
      this.abilityState.textContent = label;
      this.grenadeCount.textContent = grLabel;
      this.grenade.classList.toggle('empty', g.grenades <= 0);
      this.overlay.className = `ability-overlay${st === 'active' ? ` on cls-${g.cls}` : ''}`;
    }
    const fill = st === 'active' ? g.active / c.duration : st === 'cooldown' ? 1 - g.cooldown / c.cooldown : 1;
    this.abilityFill.style.transform = `scaleX(${Math.max(0, Math.min(1, fill))})`;
  }

  /**
   * Ligne d'information du mode sous le score (zone, progression des armes…).
   * `tone` : couleur (neutre, à toi, adversaire, alerte).
   */
  setModeInfo(text: string | null, tone: 'neutral' | 'mine' | 'foe' | 'alert' = 'neutral'): void {
    const key = `${text}|${tone}`;
    if (key === this.modeInfoKey) return;
    this.modeInfoKey = key;
    this.modeInfo.className = `mode-info ${tone}${text ? '' : ' hidden'}`;
    this.modeInfo.textContent = text ?? '';
  }

  /**
   * Bedwars : invite sous le viseur quand un lit adverse est à portée (null :
   * masquée) et jauge de destruction (0 à 1).
   */
  /** Invite sous le viseur ; `progress` négatif : sans jauge (simple consigne). */
  setUsePrompt(text: string | null, progress = 0, color = ''): void {
    this.usePrompt.classList.toggle('nobar', progress < 0);
    const p = Math.round(Math.max(0, Math.min(1, progress)) * 100);
    const key = `${text}|${p}|${color}`;
    if (key === this.useKey) return;
    this.useKey = key;
    this.usePrompt.classList.toggle('hidden', text === null);
    this.usePrompt.classList.toggle('active', p > 0);
    if (text === null) return;
    this.useText.textContent = text;
    this.useFill.style.transform = `scaleX(${p / 100})`;
    this.usePrompt.style.setProperty('--bed', color);
  }

  get usePromptText(): string | null {
    return this.usePrompt.classList.contains('hidden') ? null : this.useText.textContent;
  }

  /**
   * Bedwars : état du lit de chaque joueur dans le tableau des scores (null :
   * pas de Bedwars). `beds[i]` : 1 debout, 0 détruit ; `out` : éliminés.
   */
  setBeds(beds: readonly number[] | null, out: readonly number[] = []): void {
    const key = beds ? `${beds.join(',')}|${out.join(',')}` : '';
    if (key === this.bedsKey) return;
    this.bedsKey = key;
    this.boxes.forEach((b, i) => {
      b.bed.classList.toggle('hidden', !beds);
      if (!beds) return;
      const gone = out.includes(i);
      const up = beds[i] === 1;
      b.bed.textContent = gone ? '💀' : up ? '🛏️' : '❌';
      b.bed.title = gone ? 'Éliminé' : up ? 'Lit debout : réapparaît' : 'Lit détruit : prochaine mort définitive';
      b.bed.className = `bed-state${gone ? ' out' : up ? ' up' : ' broken'}`;
      b.box.classList.toggle('eliminated', gone);
    });
  }

  /** Repère de la zone à l'écran (coordonnées en pixels), bord de l'écran si elle est hors champ. */
  setZoneMarker(pos: { x: number; y: number; edge: boolean } | null, dist = 0, tone: 'neutral' | 'mine' | 'foe' | 'alert' = 'neutral'): void {
    if (!pos) {
      this.zoneMarker.classList.add('hidden');
      return;
    }
    this.zoneMarker.className = `zone-marker ${tone}${pos.edge ? ' edge' : ''}`;
    this.zoneMarker.style.transform = `translate(${Math.round(pos.x)}px, ${Math.round(pos.y)}px)`;
    this.zoneDist.textContent = dist < 1 ? '' : `${Math.round(dist)} m`;
  }

  /**
   * Cache-cache : flèche de l'indice autour du viseur (angle relatif à la
   * caméra, 0 = devant ; null : retirée). Elle ne donne qu'une direction.
   */
  /** Flèches de l'onde (une par joueur caché), angles relatifs au regard ; null : retirées. */
  setHintArrow(angles: readonly number[] | null): void {
    const on = angles !== null && angles.length > 0;
    if (this.hintArrow.classList.contains('hidden') === on) this.hintArrow.classList.toggle('hidden', !on);
    if (!on) return;
    while (this.hintArrow.children.length < angles.length) this.hintArrow.append(h('div', { class: 'hint-arrow' }, h('i'), h('span', {}, 'ONDE')));
    while (this.hintArrow.children.length > angles.length) this.hintArrow.lastElementChild!.remove();
    angles.forEach((a, k) => ((this.hintArrow.children[k] as HTMLElement).style.transform = `rotate(${a.toFixed(3)}rad)`));
  }

  get hintArrowShown(): boolean {
    return !this.hintArrow.classList.contains('hidden');
  }

  /** Signal du radar sonore : flèche autour du viseur (angle relatif, 0 = devant). */
  ping(angle: number, kind: keyof typeof PING_COLORS): void {
    const i = h('i', { class: PING_COLORS[kind] });
    i.style.transform = `rotate(${angle}rad)`;
    this.pingDir.append(i);
    while (this.pingDir.children.length > 8) this.pingDir.firstElementChild?.remove();
    setTimeout(() => i.remove(), 1400);
  }

  /** Flash vert et « +50 » lors d'un soin. */
  healed(amount: number): void {
    this.healFlash.classList.remove('show');
    void this.healFlash.offsetWidth;
    this.healFlash.classList.add('show');
    const el = h('div', { class: 'heal-num' }, `+${amount}`);
    this.dmgLayer.append(el);
    setTimeout(() => el.remove(), 1100);
  }

  /** Bandeau du spectateur : joueur suivi (emplacement pour la couleur), ou null pour le masquer. */
  setSpectating(target: { slot: number; name: string; others: number; waitRound: boolean } | null): void {
    const key = target ? `${target.slot}|${target.name}|${target.others}|${target.waitRound}` : '';
    if (key === this.spectateKey) return;
    this.spectateKey = key;
    this.spectate.replaceChildren();
    this.spectate.classList.toggle('hidden', !target);
    // Le spectateur n'a ni vie, ni arme, ni atout à surveiller.
    this.el.classList.toggle('spectating', !!target);
    if (!target) return;
    this.spectate.append(
      h('span', { class: 'eye' }, '👁'),
      h('span', {}, 'Tu suis '),
      h('b', { class: `a${target.slot}` }, target.name),
      h('span', { class: 'next' }, target.others > 0 ? `${keyLabel.next()} : joueur suivant` : 'dernier joueur en jeu'),
    );
    if (target.waitRound) this.spectate.append(h('span', { class: 'next' }, '• retour à la manche suivante'));
  }

  /** Message central (compte à rebours, mort subite…). Ne relance l'animation que si le texte change. */
  setCenter(big: string, sub = '', pop = true): void {
    const key = `${big}|${sub}`;
    if (key === this.centerKey) return;
    this.centerKey = key;
    this.center.className = `center-msg${pop ? ' pop' : ''}`;
    this.center.replaceChildren();
    if (big) this.center.append(h('span', { class: 'big' }, big));
    if (sub) this.center.append(h('span', { class: 'sub' }, sub));
  }

  showNotice(text: string, warn = false, ms = 3000): void {
    this.notice.textContent = text;
    this.notice.className = `notice${warn ? ' warn' : ''}`;
    window.clearTimeout(this.noticeTimer);
    if (ms > 0) this.noticeTimer = window.setTimeout(() => this.notice.classList.add('hidden'), ms);
  }

  hideNotice(): void {
    this.notice.classList.add('hidden');
  }

  hit(headshot: boolean, kill: boolean): void {
    this.hitmarker.className = `hitmarker${headshot ? ' head' : ''}${kill ? ' kill' : ''}`;
    void this.hitmarker.offsetWidth;
    this.hitmarker.classList.add('show');
  }

  damageNumber(x: number, y: number, dmg: number, head: boolean): void {
    const el = h('div', { class: `damage-num${head ? ' head' : ''}` }, String(dmg));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    this.dmgLayer.append(el);
    setTimeout(() => el.remove(), 900);
  }

  /** Indicateur de direction des dégâts (angle relatif en radians, 0 = devant). */
  damageFrom(angle: number): void {
    const i = h('i', {});
    i.style.transform = `rotate(${angle}rad)`;
    this.dmgDir.append(i);
    setTimeout(() => i.remove(), 1200);
  }

  feed(ev: KillFeedEvent, names: readonly string[]): void {
    const knife = ev.weapon === KNIFE.weaponId;
    const wp = knife
      ? KNIFE.name
      : ev.weapon === GRENADE.weaponId
        ? GRENADE.name
        : ev.weapon === MINE.weaponId
          ? MINE.name
          : ev.weapon === VOID_WEAPON
            ? VOID_NAME
            : (WEAPONS[ev.weapon]?.name ?? '');
    // Couteau : le drapeau « tête » signale un coup dans le dos. Bedwars : élimination définitive.
    const special = (ev.headshot ? (knife ? ' • DANS LE DOS' : ' • TÊTE') : '') + (ev.final ? ' • FINAL' : '');
    const victim = h('span', { class: `a${ev.victim}` }, names[ev.victim] ?? '?');
    const alone = ev.weapon === VOID_WEAPON ? `est tombé dans le vide${ev.final ? ' • FINAL' : ''}` : `s’est auto-éliminé${ev.final ? ' • FINAL' : ''}`;
    const row =
      ev.killer === null || ev.killer === ev.victim
        ? h('div', { class: `kf${ev.final ? ' final' : ''}` }, victim, h('span', { class: 'wp' }, alone))
        : h('div', { class: `kf${ev.final ? ' final' : ''}` }, h('span', { class: `a${ev.killer}` }, names[ev.killer] ?? '?'), h('span', { class: 'wp' }, `[${wp}${special}]`), victim);
    this.killfeed.prepend(row);
    while (this.killfeed.children.length > 4) this.killfeed.lastElementChild?.remove();
    setTimeout(() => row.remove(), 6000);
  }

  clearTransient(): void {
    this.killfeed.replaceChildren();
    this.dmgDir.replaceChildren();
    this.pingDir.replaceChildren();
    this.setHintArrow(null);
    this.setFlashed(0);
    this.healFlash.classList.remove('show');
    this.setModeInfo(null);
    this.setZoneMarker(null);
    this.dmgLayer.replaceChildren();
    this.setCenter('', '', false);
    this.setBlindfold(null);
    this.setSpectating(null);
    this.setUsePrompt(null);
  }
}

/** Grenades en réserve (« ×1 »), ou temps avant la prochaine (« 12 s ») ; « ×∞ » en mode Explosif. */
export function grenadeLabel(g: { grenades: number; grenadeCd: number; unlimited?: boolean }): string {
  if (g.unlimited) return '×∞';
  return g.grenades > 0 || g.grenadeCd <= 0 ? `×${g.grenades}` : `${Math.ceil(g.grenadeCd)} s`;
}
