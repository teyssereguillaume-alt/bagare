/**
 * Commandes tactiles (téléphones, tablettes) : joystick à gauche (il apparaît
 * sous le pouce), visée en glissant le doigt à droite, boutons tir / viser /
 * sauter / recharger / atout / grenade / pause. Les commandes alimentent
 * l'InputManager comme le clavier et la souris : mêmes entrées envoyées au
 * serveur, aucune règle propre au mobile.
 *
 * Plusieurs doigts à la fois (événements « pointer ») : on peut se déplacer,
 * viser et tirer en même temps. Le bouton de tir sert aussi à viser : en
 * gardant le doigt dessus, on peut le faire glisser pour suivre la cible.
 */
import { KEY } from '@shared/types/protocol';
import type { InputManager } from '../game/Input';
import { STICK_RADIUS, TOUCH_LOOK_SCALE, stickToKeys, stickVector } from '../game/touchMapping';
import { h } from './dom';

/** Boutons utiles à l'instant (selon le mode, le rôle, l'état du joueur). */
export interface TouchButtons {
  fire: boolean;
  /** Bouton de tir détourné (piégeur : « MINE ») ; absent : « TIR ». */
  fireLabel?: { icon: string; label: string };
  aim: boolean;
  reload: boolean;
  jump: boolean;
  /** Atout (ou « changer d'objet » au cache-cache) : icône, ou null si absent. */
  ability: { icon: string; label: string; ready: boolean; fill: number } | null;
  /** Grenade (ou flashbang) : nombre restant (null : illimité), ou null si absent. */
  grenade: { icon: string; count: number | null; ready: boolean; label?: string } | null;
  /**
   * Bedwars : bouton « LIT » (à maintenir) quand un lit adverse est à portée,
   * ou « BOUTIQUE » (un appui ouvre ou ferme) à côté de son marchand.
   */
  use?: false | 'bed' | 'shop';
  /**
   * Bedwars : bouton « BLOCS » (mode construction) ; en construction, le tir pose
   * un bloc et le bouton de visée change de bloc (`type` : icône du bloc choisi).
   */
  build?: { on: boolean; type: string } | null;
}

type Btn = 'fire' | 'aim' | 'jump' | 'reload' | 'ability' | 'grenade' | 'use' | 'build';

export class TouchControls {
  readonly el: HTMLDivElement;
  private readonly moveZone: HTMLDivElement;
  private readonly lookZone: HTMLDivElement;
  private readonly stickBase: HTMLDivElement;
  private readonly stickKnob: HTMLDivElement;
  private readonly buttons: Record<Btn, HTMLDivElement>;
  private readonly abilityFill: HTMLDivElement;
  private readonly abilityIcon: HTMLSpanElement;
  private readonly abilityLabel: HTMLSpanElement;
  private readonly grenadeIcon: HTMLSpanElement;
  private readonly grenadeCount: HTMLSpanElement;
  private fireIcon!: HTMLSpanElement;
  private fireLabel!: HTMLSpanElement;
  private enabled = false;
  private stickId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private stick = { x: 0, y: 0 };
  /** Doigts qui orientent la caméra (zone de droite ou bouton de tir) : dernière position. */
  private readonly lookers = new Map<number, { x: number; y: number }>();
  private readonly firing = new Set<number>();
  /** Bedwars : doigts posés sur le bouton « LIT ». */
  private readonly using = new Set<number>();
  /** Bedwars : rôle actuel du bouton (lit ou boutique) et appui sur « BOUTIQUE » en attente. */
  private useMode: false | 'bed' | 'shop' = false;
  private shopTap = false;
  private useIcon!: HTMLSpanElement;
  private useLabel!: HTMLSpanElement;
  private buildIcon!: HTMLSpanElement;
  private buildLabel!: HTMLSpanElement;
  private aimIcon!: HTMLSpanElement;
  private aimLabel!: HTMLSpanElement;
  /** Bedwars : mode construction affiché (le bouton de visée change de bloc). */
  private buildOn = false;
  private aimOn = false;
  private layoutKey = '';
  /** Nombre d'appuis (diagnostic des tests). */
  readonly taps: Record<string, number> = {};

  constructor(
    private readonly input: InputManager,
    private readonly onPause: () => void,
  ) {
    this.moveZone = h('div', { class: 't-zone t-move' });
    this.lookZone = h('div', { class: 't-zone t-look' });
    this.stickKnob = h('div', { class: 't-knob' });
    this.stickBase = h('div', { class: 't-stick idle' }, this.stickKnob);
    const btn = (cls: string, ...children: (Node | string)[]) => h('div', { class: `t-btn ${cls}`, role: 'button' }, ...children);
    this.abilityFill = h('div', { class: 't-fill' });
    this.abilityIcon = h('span', { class: 't-ico' }, '⚡');
    this.abilityLabel = h('span', { class: 't-lbl' }, 'ATOUT');
    this.grenadeIcon = h('span', { class: 't-ico' }, '💣');
    this.grenadeCount = h('span', { class: 't-count' }, '');
    this.buttons = {
      fire: btn('fire', (this.fireIcon = h('span', { class: 't-ico' }, '🎯')), (this.fireLabel = h('span', { class: 't-lbl' }, 'TIR'))),
      aim: btn('aim', (this.aimIcon = h('span', { class: 't-ico' }, '🔍')), (this.aimLabel = h('span', { class: 't-lbl' }, 'VISER'))),
      jump: btn('jump', h('span', { class: 't-ico' }, '⤒'), h('span', { class: 't-lbl' }, 'SAUT')),
      reload: btn('reload', h('span', { class: 't-ico' }, '↻')),
      ability: btn('ability', this.abilityFill, this.abilityIcon, this.abilityLabel),
      grenade: btn('grenade', this.grenadeIcon, this.grenadeCount),
      use: btn('use off', (this.useIcon = h('span', { class: 't-ico' }, '🛏️')), (this.useLabel = h('span', { class: 't-lbl' }, 'LIT'))),
      build: btn('build off', (this.buildIcon = h('span', { class: 't-ico' }, '🧱')), (this.buildLabel = h('span', { class: 't-lbl' }, 'BLOCS'))),
    };
    const pause = h('div', { class: 't-btn pause', role: 'button', 'aria-label': 'Pause' }, h('span', { class: 't-ico' }, 'II'));
    this.el = h('div', { class: 'touch-ui hidden' }, this.moveZone, this.lookZone, this.stickBase, ...Object.values(this.buttons), pause);

    // Joystick : il se place sous le pouce, n'importe où dans la moitié gauche.
    this.moveZone.addEventListener('pointerdown', (e) => {
      if (this.stickId !== null) return;
      this.capture(this.moveZone, e);
      this.stickId = e.pointerId;
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.stick = { x: 0, y: 0 };
      this.placeStick();
      this.sync();
    });
    // Visée : glisser le doigt dans la moitié droite.
    this.lookZone.addEventListener('pointerdown', (e) => {
      this.capture(this.lookZone, e);
      this.lookers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    // Tir : appui maintenu ; le doigt peut glisser pour viser en même temps.
    this.buttons.fire.addEventListener('pointerdown', (e) => {
      this.capture(this.buttons.fire, e);
      this.firing.add(e.pointerId);
      this.lookers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.count('fire');
      this.sync();
    });
    // Viser : bascule (un appui pour viser, un autre pour arrêter) ; en construction : change de bloc.
    this.press(this.buttons.aim, () => {
      if (this.buildOn) {
        this.count('blockType');
        this.input.tap('blockType');
        return;
      }
      this.aimOn = !this.aimOn;
      this.count('aim');
      this.sync();
    });
    // Bedwars : détruire un lit en gardant le doigt sur « LIT ».
    this.buttons.use.addEventListener('pointerdown', (e) => {
      if (this.buttons.use.classList.contains('off')) return;
      if (this.useMode === 'shop') {
        // Boutique : un simple appui (le jeu ouvre ou ferme le panneau).
        e.preventDefault();
        e.stopPropagation();
        this.shopTap = true;
        this.count('shop');
        return;
      }
      this.capture(this.buttons.use, e);
      e.stopPropagation();
      this.using.add(e.pointerId);
      this.count('use');
      this.sync();
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.buttons.use.addEventListener(ev, (e) => {
        this.using.delete(e.pointerId);
        this.sync();
      });
    }
    this.press(this.buttons.jump, () => this.tap('jump'));
    this.press(this.buttons.reload, () => this.tap('reload'));
    this.press(this.buttons.ability, () => this.tap('ability'));
    this.press(this.buttons.grenade, () => this.tap('grenade'));
    this.press(this.buttons.build, () => this.tap('build'));
    this.press(pause, () => {
      this.count('pause');
      this.onPause();
    });

    for (const el of [this.moveZone, this.lookZone, this.buttons.fire]) {
      el.addEventListener('pointermove', (e) => this.onMove(e));
      el.addEventListener('pointerup', (e) => this.onUp(e));
      el.addEventListener('pointercancel', (e) => this.onUp(e));
      el.addEventListener('lostpointercapture', (e) => this.onUp(e));
    }
    // Pas de menu contextuel, de loupe ni de sélection de texte sur un appui long.
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', () => this.reset());
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.el.classList.toggle('hidden', !on);
    if (!on) this.reset();
  }

  /** Bedwars : appui sur « BOUTIQUE » depuis le dernier appel. */
  consumeShopTap(): boolean {
    const t = this.shopTap;
    this.shopTap = false;
    return t;
  }

  /** Relâche tout (pause, fin de match, perte de focus). */
  reset(): void {
    this.stickId = null;
    this.stick = { x: 0, y: 0 };
    this.lookers.clear();
    this.firing.clear();
    this.using.clear();
    this.aimOn = false;
    this.placeStick();
    this.sync();
  }

  /** Choix d'une arme en touchant son emplacement (barre des armes du HUD). */
  selectWeapon(i: number): void {
    if (!this.enabled) return;
    this.count('weapon');
    this.input.selectWeapon(i);
  }

  /** Boutons affichés et état de l'atout / de la grenade (chaque image). */
  update(b: TouchButtons): void {
    if (!this.enabled) return;
    const key = JSON.stringify(b);
    if (key === this.layoutKey) return;
    this.layoutKey = key;
    this.buttons.fire.classList.toggle('off', !b.fire);
    this.fireIcon.textContent = b.fireLabel?.icon ?? '🎯';
    this.fireLabel.textContent = b.fireLabel?.label ?? 'TIR';
    this.buttons.fire.classList.toggle('mine', b.fireLabel?.icon === '🧨');
    this.buttons.fire.classList.toggle('knife', b.fireLabel?.icon === '🔪');
    this.buttons.aim.classList.toggle('off', !b.aim);
    this.buttons.reload.classList.toggle('off', !b.reload);
    this.buttons.jump.classList.toggle('off', !b.jump);
    if (!b.aim && this.aimOn) {
      this.aimOn = false;
      this.sync();
    }
    if (!b.fire && this.firing.size > 0) {
      this.firing.clear();
      this.sync();
    }
    this.buttons.use.classList.toggle('off', !b.use);
    const mode = b.use || false;
    if (mode !== this.useMode) {
      this.useMode = mode;
      this.useIcon.textContent = mode === 'shop' ? '🛒' : '🛏️';
      this.useLabel.textContent = mode === 'shop' ? 'BOUTIQUE' : 'LIT';
      this.buttons.use.classList.toggle('shop', mode === 'shop');
    }
    if (b.use !== 'bed' && this.using.size > 0) {
      this.using.clear();
      this.sync();
    }
    this.buttons.build.classList.toggle('off', !b.build);
    const building = !!b.build?.on;
    this.buildOn = building;
    this.buttons.build.classList.toggle('on', building);
    this.buildIcon.textContent = building ? '🔫' : '🧱';
    this.buildLabel.textContent = building ? 'ARMES' : 'BLOCS';
    this.buttons.aim.classList.toggle('block', building);
    this.aimIcon.textContent = building ? (b.build?.type ?? '🧶') : '🔍';
    this.aimLabel.textContent = building ? 'BLOC' : 'VISER';
    if (building && this.aimOn) {
      this.aimOn = false;
      this.sync();
    }
    this.buttons.ability.classList.toggle('off', !b.ability);
    if (b.ability) {
      this.abilityIcon.textContent = b.ability.icon;
      this.abilityLabel.textContent = b.ability.label;
      this.buttons.ability.classList.toggle('wait', !b.ability.ready);
      this.abilityFill.style.transform = `scaleY(${Math.max(0, Math.min(1, b.ability.fill))})`;
    }
    this.buttons.grenade.classList.toggle('off', !b.grenade);
    if (b.grenade) {
      this.grenadeIcon.textContent = b.grenade.icon;
      this.grenadeCount.textContent = b.grenade.label ?? (b.grenade.count === null ? '' : `×${b.grenade.count}`);
      this.buttons.grenade.classList.toggle('wait', !b.grenade.ready);
    }
  }

  /** État interne (tests de bout en bout). */
  debug(): { stick: { x: number; y: number }; lookers: number; firing: boolean; using: boolean; aim: boolean; taps: Record<string, number> } {
    return { stick: { ...this.stick }, lookers: this.lookers.size, firing: this.firing.size > 0, using: this.using.size > 0, aim: this.aimOn, taps: { ...this.taps } };
  }

  // ------------------------------------------------------------------ interne
  private capture(el: HTMLElement, e: PointerEvent): void {
    e.preventDefault();
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* déjà relâché : sans conséquence */
    }
  }

  private press(el: HTMLElement, fn: () => void): void {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (el.classList.contains('off')) return;
      el.classList.add('down');
      fn();
    });
    const up = () => el.classList.remove('down');
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
  }

  private tap(k: 'jump' | 'reload' | 'ability' | 'grenade' | 'build'): void {
    this.count(k);
    this.input.tap(k);
  }

  private count(k: string): void {
    this.taps[k] = (this.taps[k] ?? 0) + 1;
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      this.stick = stickVector(e.clientX - this.stickOrigin.x, e.clientY - this.stickOrigin.y);
      this.placeStick();
      this.sync();
      return;
    }
    const last = this.lookers.get(e.pointerId);
    if (!last) return;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    last.x = e.clientX;
    last.y = e.clientY;
    this.input.addLook(dx * TOUCH_LOOK_SCALE, dy * TOUCH_LOOK_SCALE);
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      this.stickId = null;
      this.stick = { x: 0, y: 0 };
      this.placeStick();
    }
    this.lookers.delete(e.pointerId);
    this.firing.delete(e.pointerId);
    this.sync();
  }

  private placeStick(): void {
    const active = this.stickId !== null;
    this.stickBase.classList.toggle('idle', !active);
    if (active) {
      this.stickBase.style.left = `${this.stickOrigin.x}px`;
      this.stickBase.style.top = `${this.stickOrigin.y}px`;
    } else {
      this.stickBase.style.left = '';
      this.stickBase.style.top = '';
    }
    this.stickKnob.style.transform = `translate(${this.stick.x * STICK_RADIUS}px, ${this.stick.y * STICK_RADIUS}px)`;
  }

  /** Touches maintenues transmises à l'InputManager. */
  private sync(): void {
    let bits = stickToKeys(this.stick.x, this.stick.y);
    if (this.firing.size > 0) bits |= KEY.fire;
    if (this.aimOn) bits |= KEY.aim;
    if (this.using.size > 0) bits |= KEY.use;
    this.input.setTouchHeld(bits);
    this.buttons.fire.classList.toggle('down', this.firing.size > 0);
    this.buttons.use.classList.toggle('down', this.using.size > 0);
    this.buttons.aim.classList.toggle('on', this.aimOn);
  }
}
