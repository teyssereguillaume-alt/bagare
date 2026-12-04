/**
 * Menu principal : logo animé, JOUER, CRÉER / REJOINDRE UNE SALLE, PARAMÈTRES,
 * état de la connexion au serveur.
 */
import { PLAYER_NAME_MAX, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@shared/constants/game';
import type { ConnectionStatus } from '../network/SocketClient';
import { h } from './dom';

export interface MainMenuActions {
  create(name: string): Promise<string | null>;
  join(code: string, name: string): Promise<string | null>;
  settings(): void;
  click(): void;
}

const STATUS_TEXT: Record<ConnectionStatus, string> = {
  connecting: 'Connexion au serveur…',
  connected: 'Serveur connecté',
  disconnected: 'Serveur injoignable',
};

const FOOTER_PC = 'ZQSD : se déplacer • Souris : viser / tirer • Espace : sauter • Maj : courir • R : recharger • 1-5 : armes';
const FOOTER_TOUCH = 'Joystick à gauche : se déplacer (à fond vers l’avant : courir) • Glisser à droite : regarder • 🎯 : tirer • 🔍 : viser • ⤒ : sauter';

export class MainMenu {
  readonly el: HTMLDivElement;
  private readonly statusDot: HTMLSpanElement;
  private readonly statusText: HTMLSpanElement;
  private readonly dialog: HTMLDivElement;
  private readonly nameLabel: HTMLDivElement;
  private status: ConnectionStatus = 'connecting';
  private readonly footer: HTMLDivElement;
  private busy = false;

  constructor(
    private name: string,
    private readonly actions: MainMenuActions,
    private prefillCode = '',
  ) {
    this.statusDot = h('span', { class: 'dot wait' });
    this.statusText = h('span', {}, STATUS_TEXT.connecting);
    this.dialog = h('div', { class: 'overlay hidden' });
    this.dialog.addEventListener('mousedown', (e) => {
      if (e.target === this.dialog && !this.busy) this.closeDialog();
    });
    this.nameLabel = h('div', { class: 'menu-name' });
    this.updateName();
    const btn = (label: string, cls: string, fn: () => void) =>
      h('button', {
        class: `btn ${cls}`,
        onclick: () => {
          this.actions.click();
          fn();
        },
      }, label);
    this.el = h(
      'div',
      { class: 'menu' },
      h('div', { class: 'status-pill', 'aria-live': 'polite' }, this.statusDot, this.statusText),
      this.nameLabel,
      h('div', { class: 'logo', 'aria-label': 'DUEL ZONE' }, h('span', { class: 'l1' }, 'DUEL'), h('span', { class: 'l2' }, 'ZONE')),
      h('div', { class: 'tagline' }, 'FPS de 2 à 5 joueurs • sur ordinateur et mobile'),
      h(
        'div',
        { class: 'menu-buttons' },
        btn('JOUER', 'big', () => this.openPlay()),
        btn('CRÉER UNE SALLE', 'teal', () => this.openCreate()),
        btn('REJOINDRE UNE SALLE', 'blue', () => this.openJoin()),
        btn('PARAMÈTRES', 'ghost', () => this.actions.settings()),
      ),
      (this.footer = h('div', { class: 'menu-footer' }, FOOTER_PC)),
      this.dialog,
    );
    if (prefillCode) queueMicrotask(() => this.openJoin());
  }

  /** Aide des commandes : clavier / souris ou écran tactile. */
  setTouch(on: boolean): void {
    this.footer.textContent = on ? FOOTER_TOUCH : FOOTER_PC;
  }

  setName(name: string): void {
    this.name = name;
    this.updateName();
  }

  private updateName(): void {
    this.nameLabel.textContent = `👤 ${this.name || 'Pseudo non défini'}`;
  }

  setStatus(s: ConnectionStatus): void {
    this.status = s;
    this.statusDot.className = `dot ${s === 'connected' ? 'ok' : s === 'connecting' ? 'wait' : 'bad'}`;
    this.statusText.textContent = STATUS_TEXT[s];
  }

  show(): void {
    this.el.classList.remove('hidden');
  }

  hide(): void {
    this.el.classList.add('hidden');
    this.closeDialog();
  }

  private closeDialog(): void {
    this.dialog.classList.add('hidden');
    this.dialog.replaceChildren();
  }

  private nameField(): HTMLInputElement {
    const input = h('input', { type: 'text', maxlength: PLAYER_NAME_MAX, placeholder: 'Ton pseudo', value: this.name, autocomplete: 'nickname', spellcheck: 'false' }) as HTMLInputElement;
    return input;
  }

  private openDialog(title: string, ...content: (Node | string)[]): void {
    this.dialog.replaceChildren(h('div', { class: 'panel dialog' }, h('h2', {}, title), ...content));
    this.dialog.classList.remove('hidden');
  }

  private async run(btn: HTMLButtonElement, err: HTMLElement, fn: () => Promise<string | null>): Promise<void> {
    if (this.busy) return;
    if (this.status !== 'connected') {
      err.textContent = 'Le serveur est injoignable pour le moment. Nouvelle tentative automatique…';
      return;
    }
    this.busy = true;
    btn.disabled = true;
    err.textContent = '';
    try {
      const e = await fn();
      if (e) err.textContent = e;
      else this.closeDialog();
    } catch (ex) {
      err.textContent = ex instanceof Error ? ex.message : 'Erreur inattendue.';
    } finally {
      this.busy = false;
      btn.disabled = false;
    }
  }

  /** JOUER : choix rapide entre créer et rejoindre. */
  private openPlay(): void {
    const name = this.nameField();
    const err = h('div', { class: 'error-text' });
    const create = h('button', { class: 'btn teal' }, 'CRÉER UNE SALLE') as HTMLButtonElement;
    create.addEventListener('click', () => {
      this.actions.click();
      void this.run(create, err, () => this.actions.create(name.value));
    });
    const join = h('button', { class: 'btn blue' }, "J'AI UN CODE") as HTMLButtonElement;
    join.addEventListener('click', () => {
      this.actions.click();
      this.name = name.value;
      this.openJoin();
    });
    this.openDialog(
      'PRÊT À JOUER ?',
      h('p', { class: 'muted' }, 'Les parties se jouent en salle privée : crée une salle et envoie le code à tes adversaires (2 à 5 joueurs), ou rejoins leur salle.'),
      h('label', { class: 'field' }, 'Pseudo', name),
      h('div', { class: 'row center' }, create, join),
      err,
    );
    name.focus();
  }

  private openCreate(): void {
    const name = this.nameField();
    const err = h('div', { class: 'error-text' });
    const go = h('button', { class: 'btn teal', type: 'submit' }, 'CRÉER') as HTMLButtonElement;
    const form = h('form', {}, h('label', { class: 'field' }, 'Pseudo', name), h('div', { class: 'row center' }, go), err);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.actions.click();
      void this.run(go, err, () => this.actions.create(name.value));
    });
    this.openDialog('CRÉER UNE SALLE', h('p', { class: 'muted' }, 'Un code de 6 caractères sera généré : communique-le à tes adversaires (jusqu’à 4).'), form);
    name.focus();
  }

  private openJoin(): void {
    const name = this.nameField();
    const code = h('input', {
      type: 'text',
      class: 'code-input',
      maxlength: ROOM_CODE_LENGTH,
      placeholder: 'ABC123',
      value: this.prefillCode,
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Code de la salle',
    }) as HTMLInputElement;
    this.prefillCode = '';
    code.addEventListener('input', () => {
      const clean = code.value
        .toUpperCase()
        .split('')
        .filter((c) => ROOM_CODE_ALPHABET.includes(c))
        .join('')
        .slice(0, ROOM_CODE_LENGTH);
      if (clean !== code.value) code.value = clean;
    });
    const err = h('div', { class: 'error-text' });
    const go = h('button', { class: 'btn blue', type: 'submit' }, 'REJOINDRE') as HTMLButtonElement;
    const form = h('form', {}, h('label', { class: 'field' }, 'Code de la salle', code), h('label', { class: 'field' }, 'Pseudo', name), h('div', { class: 'row center' }, go), err);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.actions.click();
      if (code.value.length !== ROOM_CODE_LENGTH) {
        err.textContent = 'Le code doit contenir 6 caractères.';
        return;
      }
      void this.run(go, err, () => this.actions.join(code.value, name.value));
    });
    this.openDialog('REJOINDRE UNE SALLE', form);
    (code.value ? name : code).focus();
  }
}
