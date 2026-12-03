/**
 * Résultats : bandeau de fin de manche, écrans de victoire / défaite avec
 * statistiques et bouton REVANCHE.
 */
import type { RoomStateDTO, RoundEndReason } from '@shared/types/protocol';
import { h } from './dom';

export interface MatchStats {
  shots: number;
  hits: number;
  headshots: number;
  damage: number;
  kills: number;
}

export function emptyStats(): MatchStats {
  return { shots: 0, hits: 0, headshots: 0, damage: 0, kills: 0 };
}

const REASONS: Record<RoundEndReason, string> = {
  kill: 'Élimination',
  suicide: 'Auto-élimination',
  timeout: 'Temps écoulé : victoire aux points de vie',
  suddenDeath: 'Mort subite',
  draw: 'Égalité : aucun point attribué',
  forfeit: 'Abandon',
};

export interface ResultsActions {
  rematch(): void;
  changeMap(): void;
  quit(): void;
  click(): void;
}

export class Results {
  readonly banner: HTMLDivElement;
  readonly screen: HTMLDivElement;
  private readonly rematchBtn: HTMLButtonElement;
  private readonly rematchInfo: HTMLParagraphElement;
  /** Derniers noms connus (l'adversaire peut avoir quitté la salle). */
  private readonly names: [string, string] = ['Joueur 1', 'Joueur 2'];

  constructor(private readonly actions: ResultsActions) {
    this.banner = h('div', { class: 'banner hidden' });
    this.rematchBtn = h('button', { class: 'btn big green' }, 'REVANCHE') as HTMLButtonElement;
    this.rematchBtn.addEventListener('click', () => {
      this.actions.click();
      this.actions.rematch();
    });
    this.rematchInfo = h('p', { class: 'muted' });
    this.screen = h('div', { class: 'results hidden' });
  }

  /** Mémorise les noms des joueurs à chaque état de salle reçu. */
  track(s: RoomStateDTO): void {
    for (const i of [0, 1] as const) {
      const p = s.players[i];
      if (p) this.names[i] = p.name;
    }
  }

  showRound(s: RoomStateDTO): void {
    const w = s.lastRoundWinner;
    const draw = w === -1 || w === null;
    const won = !draw && w === s.you;
    const winnerName = !draw ? this.names[w as 0 | 1] : '';
    this.banner.className = `banner${won || draw ? '' : ' lose'}`;
    this.banner.replaceChildren(
      h('div', { class: 'title' }, draw ? 'ÉGALITÉ !' : won ? 'MANCHE GAGNÉE !' : 'MANCHE PERDUE'),
      h('div', { class: 'reason' }, draw ? REASONS.draw : `${winnerName} • ${REASONS[s.lastRoundReason ?? 'kill']} • ${s.scores[0]} - ${s.scores[1]}`),
    );
  }

  hideRound(): void {
    this.banner.classList.add('hidden');
  }

  showMatch(s: RoomStateDTO, stats: MatchStats): void {
    const won = s.matchWinner === s.you;
    const acc = stats.shots > 0 ? Math.round((stats.hits / stats.shots) * 100) : 0;
    const stat = (v: string | number, label: string) => h('div', { class: 'stat' }, h('b', {}, String(v)), h('span', {}, label));
    const quit = h('button', { class: 'btn ghost' }, 'QUITTER');
    quit.addEventListener('click', () => {
      this.actions.click();
      this.actions.quit();
    });
    const change = h('button', { class: 'btn yellow' }, 'CHANGER D’ARÈNE');
    change.addEventListener('click', () => {
      this.actions.click();
      this.actions.changeMap();
    });
    this.screen.className = `results ${won ? 'win' : 'lose'}`;
    this.screen.replaceChildren(
      h('div', { class: 'verdict' }, won ? 'VICTOIRE !' : 'DÉFAITE…'),
      h('div', { class: 'final-score' }, `${this.names[0]}  ${s.scores[0]} – ${s.scores[1]}  ${this.names[1]}`),
      s.matchEndReason === 'forfeit' ? h('div', { class: 'tagline' }, won ? 'Victoire par abandon de l’adversaire' : 'Défaite par abandon') : '',
      h(
        'div',
        { class: 'stats' },
        stat(stats.kills, 'Éliminations'),
        stat(stats.damage, 'Dégâts infligés'),
        stat(`${acc} %`, 'Précision'),
        stat(stats.headshots, 'Tirs en tête'),
      ),
      h('div', { class: 'row center' }, this.rematchBtn, change, quit),
      this.rematchInfo,
    );
    this.updateRematch(s);
  }

  updateRematch(s: RoomStateDTO): void {
    const me = s.players[s.you];
    const other = s.players[s.you === 0 ? 1 : 0];
    if (!other) {
      this.rematchBtn.disabled = true;
      this.rematchInfo.textContent = 'Ton adversaire a quitté la salle. Partage le code pour qu’un nouveau joueur te rejoigne.';
    } else if (!other.connected) {
      this.rematchBtn.disabled = true;
      this.rematchInfo.textContent = `${other.name} est déconnecté…`;
    } else {
      this.rematchBtn.disabled = !!me?.wantsRematch;
      this.rematchBtn.textContent = me?.wantsRematch ? 'EN ATTENTE…' : 'REVANCHE';
      this.rematchInfo.textContent = other.wantsRematch
        ? `${other.name} veut sa revanche !`
        : me?.wantsRematch
          ? `En attente de ${other.name}…`
          : 'Une revanche se lance dans la même salle, sans nouveau code.';
    }
    this.rematchInfo.style.color = '#fff';
    this.rematchInfo.style.textShadow = '0 2px 0 #1d1b3a';
  }

  hideMatch(): void {
    this.screen.classList.add('hidden');
  }
}
