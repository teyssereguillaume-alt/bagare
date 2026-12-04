/**
 * Résultats : bandeau de fin de manche, écrans de victoire / défaite avec
 * statistiques et bouton REVANCHE.
 */
import { getMode } from '@shared/constants/modes';
import type { MatchEndReason, RoomStateDTO, RoundEndReason } from '@shared/types/protocol';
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
  found: 'Cachette trouvée',
  escaped: 'Introuvable pendant 3 minutes',
  exhausted: 'Le chercheur a épuisé sa vie en tirs ratés',
};

const MATCH_REASONS: Partial<Record<MatchEndReason, [string, string]>> = {
  timeout: ['Meilleur score à la fin du temps', 'Score inférieur à la fin du temps'],
  damage: ['Égalité au score : départagé aux dégâts infligés', 'Égalité au score : départagé aux dégâts infligés'],
  forfeit: ['Victoire par abandon de l’adversaire', 'Défaite par abandon'],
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
    const draw = s.matchWinner === -1;
    const mode = getMode(s.mode);
    const reason = s.matchEndReason ? MATCH_REASONS[s.matchEndReason] : undefined;
    const acc = stats.shots > 0 ? Math.round((stats.hits / stats.shots) * 100) : 0;
    const stat = (v: string | number, label: string) => h('div', { class: 'stat' }, h('b', {}, String(v)), h('span', {}, label));
    const quit = h('button', { class: 'btn ghost' }, 'QUITTER');
    quit.addEventListener('click', () => {
      this.actions.click();
      this.actions.quit();
    });
    const change = h('button', { class: 'btn yellow' }, 'MODE / ARÈNE');
    change.addEventListener('click', () => {
      this.actions.click();
      this.actions.changeMap();
    });
    this.screen.className = `results ${won ? 'win' : draw ? 'draw' : 'lose'}`;
    this.screen.replaceChildren(
      h('div', { class: 'verdict' }, won ? 'VICTOIRE !' : draw ? 'MATCH NUL' : 'DÉFAITE…'),
      h('div', { class: 'mode-tag' }, `${mode.name} • ${mode.scoreUnit}`),
      h('div', { class: 'final-score' }, `${this.names[0]}  ${s.scores[0]} – ${s.scores[1]}  ${this.names[1]}`),
      draw
        ? h('div', { class: 'tagline' }, mode.hunt ? 'Égalité au nombre maximal de tours' : mode.hideSeek ? 'Égalité après la dernière manche' : 'Égalité parfaite, même aux dégâts infligés')
        : mode.hideSeek && s.matchEndReason === 'timeout'
          ? h('div', { class: 'tagline' }, won ? 'Plus de manches gagnées après la dernière manche' : 'Moins de manches gagnées après la dernière manche')
        : mode.hunt && s.matchEndReason === 'timeout'
          ? h('div', { class: 'tagline' }, won ? 'Meilleur score après le dernier tour' : 'Score inférieur après le dernier tour')
          : reason
          ? h('div', { class: 'tagline' }, won ? reason[0] : reason[1])
          : '',
      h(
        'div',
        { class: 'stats' },
        mode.hunt ? stat(stats.hits, 'Proies touchées') : mode.hideSeek ? stat(stats.kills, 'Cachettes trouvées') : stat(stats.kills, 'Éliminations'),
        mode.hunt ? stat(stats.damage, 'Points de chasse') : stat(stats.damage, 'Dégâts infligés'),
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
