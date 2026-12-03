/**
 * Salon d'attente d'une salle privée : code à partager, joueurs, choix de
 * l'arène, bouton PRÊT.
 */
import { MAP_LIST } from '@shared/maps';
import type { LobbyPlayer, RoomStateDTO } from '@shared/types/protocol';
import { h } from './dom';

export interface LobbyActions {
  ready(ready: boolean): void;
  selectMap(mapId: string): void;
  leave(): void;
  copied(ok: boolean): void;
  click(): void;
}

export class Lobby {
  readonly el: HTMLDivElement;
  private readonly codeEl: HTMLDivElement;
  private readonly players: HTMLDivElement;
  private readonly readyBtn: HTMLButtonElement;
  private readonly hint: HTMLParagraphElement;
  private readonly mapCards = new Map<string, HTMLButtonElement>();
  private state: RoomStateDTO | null = null;

  constructor(private readonly actions: LobbyActions) {
    this.codeEl = h('div', { class: 'code', 'aria-label': 'Code de la salle' });
    this.players = h('div', { class: 'lobby-players' });
    this.readyBtn = h('button', { class: 'btn green big' }, 'PRÊT !') as HTMLButtonElement;
    this.readyBtn.addEventListener('click', () => {
      this.actions.click();
      const me = this.state?.players[this.state.you];
      this.actions.ready(!me?.ready);
    });
    this.hint = h('p', { class: 'muted' });
    const maps = h('div', { class: 'map-picker', role: 'radiogroup', 'aria-label': 'Arène' });
    for (const m of MAP_LIST) {
      const card = h(
        'button',
        { class: `map-card style-${m.style}`, role: 'radio', 'aria-checked': 'false', title: m.description },
        h('span', { class: 'map-swatch' }),
        h('span', { class: 'map-name' }, m.name),
        h('span', { class: 'map-desc' }, m.description),
      ) as HTMLButtonElement;
      card.addEventListener('click', () => {
        if (this.state?.mapId === m.id) return;
        this.actions.click();
        this.actions.selectMap(m.id);
      });
      this.mapCards.set(m.id, card);
      maps.append(card);
    }
    const copyCode = h('button', { class: 'btn yellow small' }, 'COPIER LE CODE');
    copyCode.addEventListener('click', () => this.copy(this.state?.code ?? ''));
    const copyLink = h('button', { class: 'btn ghost small' }, 'COPIER LE LIEN');
    copyLink.addEventListener('click', () => {
      const url = new URL(window.location.href);
      url.search = `?salle=${this.state?.code ?? ''}`;
      url.hash = '';
      this.copy(url.toString());
    });
    const leave = h('button', { class: 'btn pink small' }, 'QUITTER LA SALLE');
    leave.addEventListener('click', () => {
      this.actions.click();
      this.actions.leave();
    });
    const key = (k: string, label: string) => h('div', {}, h('kbd', {}, k), label);
    this.el = h(
      'div',
      { class: 'overlay hidden' },
      h(
        'div',
        { class: 'panel lobby' },
        h('h2', {}, 'SALLE PRIVÉE'),
        h('div', { class: 'lobby-code' }, this.codeEl, h('div', { class: 'row' }, copyCode, copyLink)),
        h('p', { class: 'muted' }, "Envoie ce code à ton adversaire. Il pourra rejoindre avec « REJOINDRE UNE SALLE »."),
        this.players,
        h('h3', { class: 'map-title' }, 'ARÈNE'),
        maps,
        h('div', { class: 'row center' }, this.readyBtn),
        this.hint,
        h(
          'div',
          { class: 'controls-help' },
          key('Z Q S D', ' Se déplacer'),
          key('Souris', ' Regarder'),
          key('Clic G.', ' Tirer'),
          key('Clic D.', ' Viser'),
          key('Espace', ' Sauter'),
          key('Maj', ' Courir'),
          key('R', ' Recharger'),
          key('1-5 / Molette', ' Armes'),
          key('Échap', ' Pause'),
        ),
        h('div', { class: 'row center' }, leave),
      ),
    );
  }

  private copy(text: string): void {
    this.actions.click();
    if (!text) return;
    const done = (ok: boolean) => this.actions.copied(ok);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => done(true), () => done(false));
    else done(false);
  }

  show(): void {
    this.el.classList.remove('hidden');
  }

  hide(): void {
    this.el.classList.add('hidden');
  }

  update(s: RoomStateDTO): void {
    this.state = s;
    this.codeEl.textContent = s.code;
    const card = (p: LobbyPlayer | null, slot: 0 | 1) => {
      if (!p) return h('div', { class: `pcard empty p${slot}` }, 'En attente d’un adversaire…', h('span', { class: 'dot wait' }));
      const you = slot === s.you ? ' (toi)' : '';
      return h(
        'div',
        { class: `pcard p${slot}` },
        h('div', { class: 'avatar' }),
        h('div', { class: 'pname' }, p.name + you),
        !p.connected
          ? h('span', { class: 'badge off' }, 'DÉCONNECTÉ')
          : p.ready
            ? h('span', { class: 'badge ready' }, 'PRÊT')
            : h('span', { class: 'badge' }, 'PAS PRÊT'),
      );
    };
    for (const [id, card] of this.mapCards) {
      const on = id === s.mapId;
      card.classList.toggle('selected', on);
      card.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    this.players.replaceChildren(card(s.players[0], 0), h('div', { class: 'vs' }, 'VS'), card(s.players[1], 1));
    const me = s.players[s.you];
    const other = s.players[s.you === 0 ? 1 : 0];
    this.readyBtn.textContent = me?.ready ? 'ANNULER' : 'PRÊT !';
    this.readyBtn.className = `btn big ${me?.ready ? 'ghost' : 'green'}`;
    this.hint.textContent = !other
      ? 'La partie commencera quand les deux joueurs seront prêts.'
      : me?.ready && !other.ready
        ? `En attente de ${other.name}…`
        : !me?.ready
          ? 'Clique sur PRÊT quand tu veux commencer !'
          : 'C’est parti !';
  }
}
