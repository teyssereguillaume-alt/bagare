/**
 * Salon d'attente d'une salle privée : code à partager, joueurs, choix de
 * l'arène, bouton PRÊT.
 */
import { CLASSES, classAllowed, effectiveClass, getClass, type ClassId } from '@shared/constants/classes';
import { KNIFE } from '@shared/constants/knife';
import { EXPLOSIVE, MINE } from '@shared/constants/trapper';
import { GRENADE } from '@shared/constants/game';
import { keyLabel } from './keys';
import { MODES, getMode, type ModeId } from '@shared/constants/modes';
import { LOBBY_MAPS, MAPS } from '@shared/maps';
import { BEDWARS, ECONOMY, TEAMS } from '@shared/constants/bedwars';
import { BLOCK } from '@shared/sim/blocks';
import type { LobbyPlayer, RoomStateDTO } from '@shared/types/protocol';
import { SLOTS } from '@shared/types/protocol';
import { h } from './dom';

export interface LobbyActions {
  ready(ready: boolean): void;
  selectMap(mapId: string): void;
  selectClass(cls: ClassId): void;
  selectMode(mode: ModeId): void;
  /** Bedwars : format Solo (false) ou Équipes (true). */
  selectTeams(on: boolean): void;
  /** Bedwars en équipes : rejoindre une équipe. */
  selectTeam(team: number): void;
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
  private readonly help: HTMLDivElement;
  private readonly mapCards = new Map<string, HTMLButtonElement>();
  private readonly classCards = new Map<ClassId, HTMLButtonElement>();
  private readonly modeCards = new Map<ModeId, HTMLButtonElement>();
  private readonly gearNote: HTMLParagraphElement;
  private readonly classPicker: HTMLDivElement;
  /** Bedwars : choix du format (Solo / Équipes), visible seulement dans ce mode. */
  private readonly formatBox: HTMLDivElement;
  private readonly formatBtns: HTMLButtonElement[] = [];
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
    this.hint = h('p', { class: 'muted lobby-hint' });
    const maps = h('div', { class: 'map-picker', role: 'radiogroup', 'aria-label': 'Arène' });
    for (const m of LOBBY_MAPS) {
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
    const modes = h('div', { class: 'mode-picker', role: 'radiogroup', 'aria-label': 'Mode de jeu' });
    for (const m of MODES) {
      const card = h(
        'button',
        { class: `mode-card mode-${m.id}`, role: 'radio', 'aria-checked': 'false', 'data-mode': m.id },
        h('span', { class: 'mode-icon' }, MODE_ICON[m.id]),
        h('span', { class: 'mode-name' }, m.name),
        h('span', { class: 'mode-desc' }, m.description),
        m.maxPlayers < 5 ? h('span', { class: 'mode-cap' }, `${m.maxPlayers} joueurs max`) : null,
      ) as HTMLButtonElement;
      card.addEventListener('click', () => {
        if (this.state?.mode === m.id) return;
        this.actions.click();
        this.actions.selectMode(m.id);
      });
      this.modeCards.set(m.id, card);
      modes.append(card);
    }
    const formats = h('div', { class: 'format-picker', role: 'radiogroup', 'aria-label': 'Format' });
    for (const [on, icon, name, desc] of [
      [false, '👤', 'SOLO', 'Chacun pour soi : une île et un lit par joueur'],
      [true, '👥', 'ÉQUIPES', 'Rouge contre Bleu : île, lit, forge et marchand partagés'],
    ] as const) {
      const b = h(
        'button',
        { class: `format-card${on ? ' teams' : ' solo'}`, role: 'radio', 'aria-checked': 'false', 'data-format': on ? 'teams' : 'solo' },
        h('span', { class: 'format-icon' }, icon),
        h('span', { class: 'format-name' }, name),
        h('span', { class: 'format-desc' }, desc),
      ) as HTMLButtonElement;
      b.addEventListener('click', () => {
        if (!this.state || this.state.teams === on) return;
        this.actions.click();
        this.actions.selectTeams(on);
      });
      this.formatBtns.push(b);
      formats.append(b);
    }
    this.formatBox = h('div', { class: 'format-box hidden' }, h('h3', { class: 'map-title' }, 'FORMAT'), formats);
    const classes = h('div', { class: 'class-picker', role: 'radiogroup', 'aria-label': 'Classe' });
    this.classPicker = classes;
    this.gearNote = h('p', { class: 'muted small' });
    for (const c of CLASSES) {
      const card = h(
        'button',
        { class: `class-card cls-${c.id}`, role: 'radio', 'aria-checked': 'false', 'data-class': c.id },
        h('span', { class: 'class-icon' }, CLASS_ICON[c.id]),
        h('span', { class: 'class-name' }, c.name),
        h('span', { class: 'class-ability' }, c.id === 'trapper' ? `[E] ${c.ability}` : `[E] ${c.ability} • ${c.duration} s`),
        h('span', { class: 'class-desc' }, c.description),
        h('span', { class: 'class-cd' }, `Recharge : ${c.cooldown} s`),
      ) as HTMLButtonElement;
      card.style.setProperty('--cls', c.color);
      card.addEventListener('click', () => {
        const me = this.state?.players[this.state.you];
        if (me?.cls === c.id) return;
        this.actions.click();
        this.actions.selectClass(c.id);
      });
      this.classCards.set(c.id, card);
      classes.append(card);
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
    this.help = h('div', { class: 'controls-help' });
    this.setTouch(false);
    this.el = h(
      'div',
      { class: 'overlay hidden' },
      h(
        'div',
        { class: 'panel lobby' },
        h('h2', {}, 'SALLE PRIVÉE'),
        h('div', { class: 'lobby-code' }, this.codeEl, h('div', { class: 'row' }, copyCode, copyLink)),
        h('p', { class: 'muted' }, "Envoie ce code à tes adversaires (jusqu’à 4) : ils rejoignent avec « REJOINDRE UNE SALLE »."),
        this.players,
        h('h3', { class: 'map-title' }, 'MODE DE JEU'),
        modes,
        this.formatBox,
        h('h3', { class: 'map-title' }, 'TA CLASSE'),
        classes,
        this.gearNote,
        h('h3', { class: 'map-title' }, 'ARÈNE'),
        maps,
        h('div', { class: 'row center' }, this.readyBtn),
        this.hint,
        this.help,
        h('div', { class: 'row center' }, leave),
      ),
    );
  }

  /** Aide des commandes : clavier / souris ou écran tactile. */
  setTouch(on: boolean): void {
    const key = (k: string, label: string) => h('div', {}, h('kbd', {}, k), label);
    this.help.replaceChildren(
      ...(on
        ? [
            key('Joystick', ' Se déplacer (à fond : courir)'),
            key('Glisser', ' Regarder (moitié droite)'),
            key('🎯', ' Tirer (glisser pour viser)'),
            key('🔍', ' Viser'),
            key('⤒', ' Sauter'),
            key('↻', ' Recharger'),
            key('1-5', ' Toucher une arme'),
            key('⚡', ' Atout de classe'),
            key('💣', ' Grenade'),
            key('II', ' Pause'),
          ]
        : [
            key('Z Q S D', ' Se déplacer'),
            key('Souris', ' Regarder'),
            key('Clic G.', ' Tirer'),
            key('Clic D.', ' Viser'),
            key('Espace', ' Sauter'),
            key('Maj', ' Courir'),
            key('R', ' Recharger'),
            key('1-5 / Molette', ' Armes'),
            key('E', ' Atout de classe'),
            key('G', ' Grenade'),
            key('Échap', ' Pause'),
          ]),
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
    const teams = getMode(s.mode).bedwars && s.teams;
    const card = (p: LobbyPlayer | null, slot: number) => {
      if (!p) return h('div', { class: `pcard empty p${slot}` }, 'En attente d’un adversaire…', h('span', { class: 'dot wait' }));
      const you = slot === s.you ? ' (toi)' : '';
      const team = teams ? (s.team[slot] ?? -1) : -1;
      return h(
        'div',
        { class: `pcard p${slot}${slot === s.you ? ' me' : ''}${team >= 0 ? ` team${team}` : ''}`, 'data-slot': String(slot), ...(team >= 0 ? { 'data-team': String(team) } : {}) },
        h('div', { class: 'avatar' }),
        h('div', { class: 'pname' }, p.name + you),
        classBadge(p.cls),
        !p.connected
          ? h('span', { class: 'badge off' }, 'DÉCONNECTÉ')
          : p.ready
            ? h('span', { class: 'badge ready' }, 'PRÊT')
            : h('span', { class: 'badge' }, 'PAS PRÊT'),
      );
    };
    // Mode lié à une arène (Corps à corps : le pénitencier) : les autres arènes sont grisées.
    const fixedMap = getMode(s.mode).map;
    for (const [id, card] of this.mapCards) {
      const on = id === s.mapId;
      card.classList.toggle('selected', on);
      card.setAttribute('aria-checked', on ? 'true' : 'false');
      // Arène réservée à un mode (Archipel : Bedwars) : grisée dans les autres modes.
      const only = MAPS[id]?.modeOnly;
      const reserved = !!only && only !== s.mode;
      const off = (!!fixedMap && id !== fixedMap) || reserved;
      card.classList.toggle('locked', off);
      card.disabled = off;
      card.title = reserved
        ? `Arène réservée au mode « ${getMode(only as ModeId).name} »`
        : off
          ? `Le mode « ${getMode(s.mode).name} » se joue dans l’arène imposée`
          : '';
    }
    const members = SLOTS.filter((i) => s.players[i]);
    const count = members.length;
    for (const [id, card] of this.modeCards) {
      const on = id === s.mode;
      card.classList.toggle('selected', on);
      card.setAttribute('aria-checked', on ? 'true' : 'false');
      // Mode limité (Chasse : 2 joueurs) : grisé quand le salon compte trop de monde.
      const max = getMode(id).maxPlayers;
      const tooMany = count > max;
      card.classList.toggle('locked', tooMany);
      card.disabled = tooMany;
      card.title = tooMany ? `Se joue à ${max} joueurs maximum` : '';
    }
    const hunt = getMode(s.mode).hunt;
    const hide = getMode(s.mode).hideSeek;
    this.classPicker.classList.toggle('dimmed', hunt || hide);
    this.gearNote.textContent = hunt
      ? 'Mode Chasse : ni atout de classe, ni grenade, ni trousse de soin. L’arène choisie habille le terrain de chasse (deux enclos face à face).'
      : hide
        ? `Cache-cache : ni atout de classe, ni grenade, ni trousse (seulement la flashbang du joueur caché, touche G ou bouton ✨). Le joueur caché prend l’apparence des objets de l’arène choisie ; le chercheur a toutes les armes sauf le lance-roquettes.`
        : `Chaque joueur a aussi une grenade toutes les ${GRENADE.cooldown} s [${keyLabel.grenade()}], et des trousses de soin apparaissent à des endroits aléatoires.`;
    const myCls = s.players[s.you]?.cls;
    const mode = getMode(s.mode);
    for (const [id, card] of this.classCards) {
      const on = id === myCls;
      card.classList.toggle('selected', on);
      card.setAttribute('aria-checked', on ? 'true' : 'false');
      // Piégeur (sans arme) : pas dans les modes à arme imposée ; il joue alors « Action ».
      // Mode Explosif : l'inverse, tout le monde joue le piégeur.
      const off = !classAllowed(mode, id) && !mode.hunt && !mode.hideSeek;
      card.classList.toggle('unavailable', off);
      card.title = !off
        ? ''
        : mode.explosive
          ? 'Mode Explosif : tout le monde joue le piégeur'
          : mode.bedwars
            ? `Bedwars : il faut une arme pour commencer ; tu joueras ${getClass(effectiveClass(mode, id)).name}`
          : `Pas dans ce mode (arme imposée) : tu joueras ${getClass(effectiveClass(mode, id)).name}`;
    }
    this.formatBox.classList.toggle('hidden', !mode.bedwars);
    this.formatBtns.forEach((b, i) => {
      const on = (i === 1) === s.teams;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if (mode.bedwars) {
      const intro = teams
        ? `Bedwars en équipes, dans l’Archipel (arène imposée) : ${TEAMS[0].name} contre ${TEAMS[1].name}. Chaque équipe partage une île, un lit, une forge et un marchand ; pas de tir allié, et on ne peut pas casser le lit de son équipe. La dernière équipe en jeu gagne.`
        : 'Bedwars, dans l’Archipel (arène imposée) : chacun a son île et son lit.';
      this.gearNote.textContent = `${intro} Tant que ton lit est debout, tu réapparais ${BEDWARS.respawn} s après chaque mort ; sinon, la mort est définitive. Pour détruire un lit adverse, approche-toi et maintiens ${keyLabel.use()} pendant ${BEDWARS.breakTime} s (un dégât reçu interrompt). Gare au vide : une chute compte pour le dernier joueur qui t’a touché. À ${Math.round(BEDWARS.bedsGoneAt / 60)} min, tous les lits tombent ; le dernier en jeu gagne. Pièces 🪙 : la forge de ton île (une toutes les ${ECONOMY.forgeEvery} s, pillable), le pied du rocher central (une par seconde), les éliminations et les lits. Tu commences au pistolet : achète armes, armure, grenades, soin et munitions chez le marchand de ton île (${keyLabel.shop()} à côté de lui) ; tes achats sont perdus à ta mort, tes pièces restent. Pas de pont : construis-les ! ${keyLabel.build()} passe en construction (${keyLabel.place()} pose un bloc là où se montre le cube fantôme, ${keyLabel.blockType()} choisit laine ou pierre) ; tu as ${BLOCK.startWool} laines à chaque vie, d’autres blocs s’achètent. Les balles et les explosions cassent les blocs (la pierre tient bien plus longtemps) ; pas de bloc tout près d’un lit adverse.${myCls === 'trapper' ? ` Le piégeur n’y est pas permis : tu joueras ${getClass(effectiveClass(mode, 'trapper')).name}.` : ''}`;
    } else if (mode.knife) {
      this.gearNote.textContent = `Corps à corps : couteau seulement, dans le pénitencier (arène imposée). ${keyLabel.fire()} : coup de couteau (portée ${fr(KNIFE.range)} m, ${fr(KNIFE.cooldown)} s entre deux coups) ; ${Math.ceil(100 / KNIFE.damage)} coups éliminent, un seul dans le dos. Pas de grenade ; les trousses de soin restent. Atouts de classe permis, sauf le piégeur (il n’a pas de couteau) : tu joueras ${getClass(effectiveClass(mode, 'trapper')).name}.`;
    } else if (mode.explosive) {
      this.gearNote.textContent = `Mode Explosif : tout le monde joue le piégeur, sans arme. ${keyLabel.mineExplosive()} pose une mine (sans limite, au sol ou sur un mur) ; ${keyLabel.grenade()} lance une grenade, à volonté (${fr(EXPLOSIVE.grenadeDelay)} s entre deux lancers). Les mines s’arment en ${fr(MINE.armTime)} s, se déclenchent à ${fr(MINE.triggerRadius)} m (toi compris) et disparaissent à chaque manche. Atout ${keyLabel.ability()} : Détonation de toutes tes mines.`;
    } else if (myCls === 'trapper' && !classAllowed(mode, 'trapper') && !mode.hunt && !mode.hideSeek) {
      this.gearNote.textContent = `Le piégeur n’a pas d’arme : dans ce mode (arme imposée), tu joueras la classe ${getClass(effectiveClass(mode, 'trapper')).name}. ${this.gearNote.textContent}`;
    } else if (myCls === 'trapper' && classAllowed(mode, 'trapper')) {
      this.gearNote.textContent = `Piégeur : pas d’arme ni de grenade. ${keyLabel.mine()} pose une mine (au sol ou sur un mur, 3 m devant toi au plus), 5 à la fois. Elles s’arment en ${fr(MINE.armTime)} s, se déclenchent à ${fr(MINE.triggerRadius)} m (toi compris : elles te blessent aussi) et blessent jusqu’à ${fr(MINE.splashRadius)} m. Des trousses de soin apparaissent à des endroits aléatoires.`;
    }
    // Équipes : deux colonnes (Rouge, Bleu), chacune avec son bouton « rejoindre ».
    // Deux joueurs : face-à-face avec « VS » ; au-delà : grille de toutes les places.
    if (teams) {
      this.players.classList.remove('multi');
      const myTeam = s.team[s.you] ?? -1;
      const col = (t: number) => {
        const list = members.filter((i) => s.team[i] === t);
        const join = h('button', { class: `btn small team-join team${t}`, 'data-team': String(t) }, `REJOINDRE ${TEAMS[t]!.name.toUpperCase()}`) as HTMLButtonElement;
        join.addEventListener('click', () => {
          this.actions.click();
          this.actions.selectTeam(t);
        });
        return h(
          'div',
          { class: `team-col team${t}`, 'data-team': String(t) },
          h('div', { class: 'team-head' }, `ÉQUIPE ${TEAMS[t]!.name.toUpperCase()} (${list.length})`),
          ...list.map((i) => card(s.players[i]!, i)),
          myTeam === t ? null : join,
        );
      };
      this.players.classList.add('teams');
      this.players.replaceChildren(col(0), h('div', { class: 'vs' }, 'VS'), col(1));
    } else if (count <= 2) {
      this.players.classList.remove('teams');
      const a = members[0] ?? s.you;
      const b = members[1] ?? SLOTS.find((i) => i !== a)!;
      this.players.classList.remove('multi');
      this.players.replaceChildren(card(s.players[a] ?? null, a), h('div', { class: 'vs' }, 'VS'), card(s.players[b] ?? null, b));
    } else {
      this.players.classList.remove('teams');
      this.players.classList.add('multi');
      this.players.replaceChildren(...members.map((i) => card(s.players[i]!, i)));
    }
    const me = s.players[s.you];
    const others = members.filter((i) => i !== s.you).map((i) => s.players[i]!);
    const notReady = others.filter((p) => !p.ready);
    const max = getMode(s.mode).maxPlayers;
    this.readyBtn.textContent = me?.ready ? 'ANNULER' : 'PRÊT !';
    this.readyBtn.className = `btn big ${me?.ready ? 'ghost' : 'green'}`;
    const room = count < max ? ` (${count}/${max} joueurs : partage le code pour inviter d’autres joueurs)` : ` (${count}/${max} joueurs)`;
    const sizes = [0, 1].map((t) => members.filter((i) => s.team[i] === t).length);
    const unbalanced = teams && Math.abs(sizes[0]! - sizes[1]!) > 1;
    this.hint.textContent = unbalanced
      ? `Équipes déséquilibrées (${sizes[0]} contre ${sizes[1]}) : un joueur doit changer de camp, sinon les derniers arrivés seront déplacés au lancement.`
      : others.length === 0
        ? `La partie commencera quand tout le monde sera prêt (2 à ${max} joueurs).`
        : !me?.ready
          ? `Clique sur PRÊT quand tu veux commencer !${room}`
          : notReady.length > 0
            ? `En attente de ${notReady.map((p) => p.name).join(', ')}…`
            : 'C’est parti !';
  }
}

const MODE_ICON: Record<ModeId, string> = { classic: '⚔️', deathmatch: '💀', koth: '👑', gungame: '🔫', snipers: '🎯', hunt: '🦌', hideseek: '🙈', explosive: '💥', knife: '🔪', bedwars: '🛏️' };

const CLASS_ICON: Record<ClassId, string> = { stealth: '👻', support: '📡', action: '🛡️', trapper: '🧨' };

function classBadge(cls: ClassId): HTMLElement {
  const c = getClass(cls);
  const el = h('span', { class: 'badge cls', title: `${c.ability} : ${c.description}` }, `${CLASS_ICON[cls]} ${c.name.toUpperCase()}`);
  el.style.setProperty('--cls', c.color);
  return el;
}

/** Nombre décimal à la française (1,5). */
function fr(n: number): string {
  return String(n).replace('.', ',');
}
