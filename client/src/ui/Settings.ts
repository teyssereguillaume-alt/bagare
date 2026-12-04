/**
 * Paramètres du joueur (sensibilité, champ de vision, volumes, qualité…),
 * conservés dans le navigateur (localStorage, à défaut en mémoire).
 */
import { h } from './dom';

export type Quality = 'low' | 'medium' | 'high';
/** Commandes : choix automatique selon l'appareil, tactiles, ou clavier et souris. */
export type ControlsMode = 'auto' | 'touch' | 'mouse';

export interface GameSettings {
  name: string;
  sensitivity: number;
  fov: number;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  quality: Quality;
  invertY: boolean;
  showFps: boolean;
  controls: ControlsMode;
}

const KEY = 'duelzone.settings';

export const DEFAULT_SETTINGS: GameSettings = {
  name: '',
  sensitivity: 1,
  fov: 85,
  masterVolume: 0.8,
  sfxVolume: 0.9,
  musicVolume: 0.5,
  quality: 'medium',
  invertY: false,
  showFps: false,
  controls: 'auto',
};

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GameSettings>;
      const s = { ...DEFAULT_SETTINGS, ...parsed };
      s.sensitivity = Math.min(5, Math.max(0.1, Number(s.sensitivity) || 1));
      s.fov = Math.min(110, Math.max(60, Number(s.fov) || 85));
      if (!['low', 'medium', 'high'].includes(s.quality)) s.quality = 'medium';
      if (!['auto', 'touch', 'mouse'].includes(s.controls)) s.controls = 'auto';
      s.name = String(s.name ?? '').slice(0, 16);
      return s;
    }
  } catch {
    /* stockage indisponible */
  }
  // Première visite sur téléphone ou tablette : qualité basse (écran petit, puce moins puissante).
  return { ...DEFAULT_SETTINGS, quality: firstVisitQuality() };
}

function firstVisitQuality(): Quality {
  try {
    const coarse = window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(hover: none)').matches;
    return coarse ? 'low' : DEFAULT_SETTINGS.quality;
  } catch {
    return DEFAULT_SETTINGS.quality;
  }
}

export function saveSettings(s: GameSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* stockage indisponible : réglages valables pour cette session uniquement */
  }
}

/** Fenêtre de paramètres. */
export class SettingsDialog {
  readonly el: HTMLDivElement;

  constructor(
    private settings: GameSettings,
    private readonly onChange: (s: GameSettings, needsReload: boolean) => void,
    private readonly onClose: () => void,
  ) {
    this.el = h('div', { class: 'overlay hidden' });
    this.el.addEventListener('mousedown', (e) => {
      if (e.target === this.el) this.close();
    });
    this.render();
  }

  open(settings: GameSettings): void {
    this.settings = { ...settings };
    this.render();
    this.el.classList.remove('hidden');
  }

  close(): void {
    this.el.classList.add('hidden');
    this.onClose();
  }

  get isOpen(): boolean {
    return !this.el.classList.contains('hidden');
  }

  private slider(label: string, key: keyof GameSettings, min: number, max: number, step: number, fmt: (v: number) => string): HTMLElement {
    const value = this.settings[key] as number;
    const out = h('output', {}, fmt(value));
    const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label }) as HTMLInputElement;
    input.addEventListener('input', () => {
      const v = Number(input.value);
      (this.settings[key] as number) = v;
      out.textContent = fmt(v);
      this.onChange({ ...this.settings }, false);
    });
    return h('label', { class: 'setting' }, h('span', {}, label), input, out);
  }

  private check(label: string, key: 'invertY' | 'showFps'): HTMLElement {
    const input = h('input', { type: 'checkbox' }) as HTMLInputElement;
    input.checked = this.settings[key];
    input.addEventListener('change', () => {
      this.settings[key] = input.checked;
      this.onChange({ ...this.settings }, false);
    });
    return h('label', { class: 'setting' }, h('span', {}, label), input);
  }

  private render(): void {
    this.el.replaceChildren();
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    const quality = h('select', { 'aria-label': 'Qualité graphique' }) as HTMLSelectElement;
    for (const [v, l] of [
      ['low', 'Basse (ordinateurs modestes)'],
      ['medium', 'Moyenne (recommandée)'],
      ['high', 'Haute (ombres détaillées)'],
    ] as const) {
      const o = h('option', { value: v }, l) as HTMLOptionElement;
      o.selected = this.settings.quality === v;
      quality.append(o);
    }
    quality.addEventListener('change', () => {
      this.settings.quality = quality.value as Quality;
      this.onChange({ ...this.settings }, true);
    });
    const controls = h('select', { 'aria-label': 'Commandes' }) as HTMLSelectElement;
    for (const [v, l] of [
      ['auto', 'Automatique (selon l’appareil)'],
      ['touch', 'Tactiles (boutons à l’écran)'],
      ['mouse', 'Clavier et souris'],
    ] as const) {
      const o = h('option', { value: v }, l) as HTMLOptionElement;
      o.selected = this.settings.controls === v;
      controls.append(o);
    }
    controls.addEventListener('change', () => {
      this.settings.controls = controls.value as ControlsMode;
      this.onChange({ ...this.settings }, false);
    });
    const panel = h(
      'div',
      { class: 'panel settings', role: 'dialog', 'aria-label': 'Paramètres' },
      h('h2', {}, 'PARAMÈTRES'),
      h('h3', {}, 'Contrôles'),
      h('label', { class: 'setting' }, h('span', {}, 'Commandes'), controls),
      this.slider('Sensibilité (souris / doigt)', 'sensitivity', 0.1, 4, 0.05, (v) => v.toFixed(2)),
      this.slider('Champ de vision', 'fov', 60, 110, 1, (v) => `${v}°`),
      this.check('Inverser l’axe vertical', 'invertY'),
      h('h3', {}, 'Audio'),
      this.slider('Volume général', 'masterVolume', 0, 1, 0.01, pct),
      this.slider('Effets sonores', 'sfxVolume', 0, 1, 0.01, pct),
      this.slider('Musique', 'musicVolume', 0, 1, 0.01, pct),
      h('h3', {}, 'Graphismes'),
      h('label', { class: 'setting' }, h('span', {}, 'Qualité'), quality),
      this.check('Afficher les FPS', 'showFps'),
      h('p', { class: 'muted' }, 'Le changement de qualité est appliqué immédiatement.'),
      h('div', { class: 'row center' }, h('button', { class: 'btn teal', onclick: () => this.close() }, 'FERMER')),
    );
    this.el.append(panel);
  }
}
