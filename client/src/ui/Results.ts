/**
 * Résultats : bandeau de fin de manche, écrans de victoire / défaite avec
 * statistiques et bouton REVANCHE.
 */
import { getMode } from '@shared/constants/modes';
import { TEAMS } from '@shared/constants/bedwars';
import { SLOTS, type MatchEndReason, type RoomStateDTO, type RoundEndReason } from '@shared/types/protocol';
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

/** Bedwars en équipes : dernière équipe en jeu. */
const TEAM_LAST: [string, string] = ['Dernière équipe encore en jeu', 'Ton équipe est éliminée : plus de lit ni de vie'];

const MATCH_REASONS: Partial<Record<MatchEndReason, [string, string]>> = {
  timeout: ['Meilleur score à la fin du temps', 'Score inférieur à la fin du temps'],
  damage: ['Égalité au score : départagé aux dégâts infligés', 'Égalité au score : départagé aux dégâts infligés'],
  forfeit: ['Victoire par abandon des adversaires', 'Défaite par abandon'],
  lastStanding: ['Dernier joueur encore en jeu', 'Éliminé : plus de lit ni de vie'],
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
  /** Derniers noms connus (un adversaire peut avoir quitté la salle). */
  private readonly names: string[] = SLOTS.map((i) => `Joueur ${i + 1}`);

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
    for (const i of SLOTS) {
      const p = s.players[i];
      if (p) this.names[i] = p.name;
    }
  }

  /** Emplacements à afficher : les participants du match, sinon les présents. */
  private slots(s: RoomStateDTO): number[] {
    return s.participants.length > 0 ? s.participants.slice() : SLOTS.filter((i) => s.players[i]);
  }

  /** Scores : « A 2 – 1 B » à deux, sinon classement « A 3 • B 2 • C 0 ». */
  private scoreLine(s: RoomStateDTO): string {
    const slots = this.slots(s);
    if (slots.length === 2) {
      const [a, b] = slots as [number, number];
      return `${this.names[a]}  ${s.scores[a]} – ${s.scores[b]}  ${this.names[b]}`;
    }
    return slots
      .sort((a, b) => (s.scores[b] ?? 0) - (s.scores[a] ?? 0))
      .map((i) => `${this.names[i]} ${s.scores[i] ?? 0}`)
      .join(' • ');
  }

  showRound(s: RoomStateDTO): void {
    const w = s.lastRoundWinner;
    const mode = getMode(s.mode);
    // Cache-cache : chaque manche rapporte des points à plusieurs joueurs.
    const gained = mode.hideSeek ? this.slots(s).filter((i) => (s.roundPoints[i] ?? 0) > 0) : [];
    const myPts = s.roundPoints[s.you] ?? 0;
    const draw = (w === -1 || w === null) && gained.length === 0;
    const won = mode.hideSeek ? myPts > 0 : !draw && w === s.you;
    const scores = this.scoreLine(s);
    let title: string;
    let reason: string;
    if (mode.hideSeek && gained.length > 0) {
      title = myPts > 0 ? `+${myPts} POINT${myPts > 1 ? 'S' : ''} !` : 'MANCHE PERDUE';
      const who = gained.map((i) => `${this.names[i]} +${s.roundPoints[i]}`).join(', ');
      reason = `${REASONS[s.lastRoundReason ?? 'found']} • ${who} • ${scores}`;
    } else {
      title = draw ? 'ÉGALITÉ !' : won ? 'MANCHE GAGNÉE !' : 'MANCHE PERDUE';
      reason = draw ? `${REASONS.draw} • ${scores}` : `${this.names[w as number]} • ${REASONS[s.lastRoundReason ?? 'kill']} • ${scores}`;
    }
    this.banner.className = `banner${won || draw ? '' : ' lose'}`;
    this.banner.replaceChildren(h('div', { class: 'title' }, title), h('div', { class: 'reason' }, reason));
  }

  hideRound(): void {
    this.banner.classList.add('hidden');
  }

  showMatch(s: RoomStateDTO, stats: MatchStats): void {
    const teamWin = s.matchWinnerTeam ?? null;
    const won = teamWin !== null ? s.team[s.you] === teamWin : s.matchWinner === s.you;
    const draw = s.matchWinner === -1;
    const mode = getMode(s.mode);
    const reason = s.matchEndReason ? (s.teams && s.matchEndReason === 'lastStanding' ? TEAM_LAST : MATCH_REASONS[s.matchEndReason]) : undefined;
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
    this.screen.className = `results ${won ? 'win' : draw ? 'draw' : 'lose'}${s.teams ? ' teams' : ''}`;
    this.screen.replaceChildren(
      h('div', { class: 'verdict' }, won ? 'VICTOIRE !' : draw ? 'MATCH NUL' : 'DÉFAITE…'),
      teamWin !== null ? h('div', { class: `team-verdict team${teamWin}` }, `L’ÉQUIPE ${TEAMS[teamWin]!.name.toUpperCase()} GAGNE`) : '',
      h('div', { class: 'mode-tag' }, `${mode.name}${s.teams ? ' en équipes' : ''} • ${mode.scoreUnit}`),
      s.teams ? h('div', { class: 'final-score' }, this.teamLine(s)) : '',
      this.slots(s).length <= 2 && !s.teams ? h('div', { class: 'final-score' }, this.scoreLine(s)) : this.ranking(s),
      draw
        ? h('div', { class: 'tagline' }, mode.hunt ? 'Égalité au nombre maximal de tours' : mode.hideSeek ? 'Égalité après la dernière manche' : 'Égalité parfaite, même aux dégâts infligés')
        : mode.hideSeek && s.matchEndReason === 'timeout'
          ? h('div', { class: 'tagline' }, won ? 'Meilleur score après la dernière manche' : 'Score inférieur après la dernière manche')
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

  /** Équipes : total des éliminations de chaque camp (« Rouge 5 – 3 Bleu »). */
  private teamLine(s: RoomStateDTO): string {
    const total = (t: number) => this.slots(s).filter((i) => s.team[i] === t).reduce((a, i) => a + (s.scores[i] ?? 0), 0);
    return `${TEAMS[0].name}  ${total(0)} – ${total(1)}  ${TEAMS[1].name}`;
  }

  /** Classement final (3 joueurs et plus, ou équipes). */
  private ranking(s: RoomStateDTO): HTMLElement {
    const slots = this.slots(s).sort((a, b) => (s.scores[b] ?? 0) - (s.scores[a] ?? 0));
    let rank = 0;
    let prev = Number.NaN;
    const rows = slots.map((i, k) => {
      const v = s.scores[i] ?? 0;
      if (v !== prev) rank = k + 1;
      prev = v;
      const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `${rank}.`;
      return h(
        'li',
        {
          class: `rank-row p${i}${i === s.you ? ' me' : ''}${(s.matchWinnerTeam ?? null) !== null ? (s.team[i] === s.matchWinnerTeam ? ' winner' : '') : i === s.matchWinner ? ' winner' : ''}${s.teams && (s.team[i] ?? -1) >= 0 ? ` team${s.team[i]}` : ''}`,
        },
        h('span', { class: 'rk' }, medal),
        h('span', { class: 'rn' }, this.names[i] + (i === s.you ? ' (toi)' : '')),
        h('span', { class: 'rs' }, String(v)),
      );
    });
    if (s.teams) {
      // Équipes : deux colonnes (Rouge, Bleu), chacune dans l'ordre du classement.
      const col = (t: number) => h('ol', { class: `ranking team${t}` }, ...rows.filter((_, k) => s.team[slots[k]!] === t));
      return h('div', { class: 'team-ranking' }, col(0), col(1));
    }
    return h('ol', { class: 'ranking' }, ...rows);
  }

  updateRematch(s: RoomStateDTO): void {
    const me = s.players[s.you];
    const others = SLOTS.filter((i) => i !== s.you && s.players[i]).map((i) => s.players[i]!);
    const offline = others.filter((p) => !p.connected);
    const waiting = others.filter((p) => !p.wantsRematch);
    const max = getMode(s.mode).maxPlayers;
    if (others.length === 0) {
      this.rematchBtn.disabled = true;
      this.rematchInfo.textContent = 'Tes adversaires ont quitté la salle. Partage le code pour qu’un nouveau joueur te rejoigne.';
    } else if (offline.length > 0) {
      this.rematchBtn.disabled = true;
      this.rematchInfo.textContent = `${offline.map((p) => p.name).join(', ')} ${offline.length > 1 ? 'sont déconnectés' : 'est déconnecté'}…`;
    } else if (others.length + 1 > max) {
      this.rematchBtn.disabled = true;
      this.rematchInfo.textContent = `Le mode ${getMode(s.mode).name} se joue à ${max} joueurs maximum : choisis un autre mode (MODE / ARÈNE).`;
    } else {
      this.rematchBtn.disabled = !!me?.wantsRematch;
      this.rematchBtn.textContent = me?.wantsRematch ? 'EN ATTENTE…' : 'REVANCHE';
      const keen = others.filter((p) => p.wantsRematch);
      this.rematchInfo.textContent = me?.wantsRematch
        ? `En attente de ${waiting.map((p) => p.name).join(', ')}…`
        : keen.length > 0
          ? `${keen.map((p) => p.name).join(', ')} ${keen.length > 1 ? 'veulent' : 'veut'} une revanche !`
          : 'Une revanche se lance dans la même salle, sans nouveau code.';
    }
    this.rematchInfo.style.color = '#fff';
    this.rematchInfo.style.textShadow = '0 2px 0 #1d1b3a';
  }

  hideMatch(): void {
    this.screen.classList.add('hidden');
  }
}
