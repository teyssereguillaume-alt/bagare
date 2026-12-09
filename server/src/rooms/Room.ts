/**
 * Salle privée (2 à 5 joueurs, chacun pour soi) : gestion des membres, du
 * lobby, des manches, du score, des déconnexions et de la revanche. La
 * simulation est déléguée à Arena.
 */
import { COUNTDOWN_S, MAX_PLAYERS, MIN_PLAYERS, RECONNECT_GRACE_S, RESUME_DELAY_S, ROUND_END_S } from '@shared/constants/game';
import { DEFAULT_CLASS, effectiveClass, getClass, isClassId, type ClassId } from '@shared/constants/classes';
import { HIDESEEK } from '@shared/constants/hideseek';
import { TEAMS, TEAM_COUNT } from '@shared/constants/bedwars';
import { HUNT, HUNT_PART_NAMES } from '@shared/constants/hunt';
import { DEFAULT_MODE, ZONE, getMode, gunGameWeapon, isModeId, type ModeConfig, type ModeId } from '@shared/constants/modes';
import type { Vec3 } from '@shared/sim/hitbox';
import { DEFAULT_MAP_ID, getMap, isMapId, mapForMode } from '@shared/maps';
import {
  SLOTS,
  type InputCmd,
  type LobbyPlayer,
  type MatchEndReason,
  type PlayerSlot,
  type RoomPhase,
  type RoomStateDTO,
  type RoundEndReason,
  type ServerToClientEvents,
  type ShopResult,
} from '@shared/types/protocol';
import { Arena, type DamageInfo, type HuntShotResult } from '../game/Arena';
import { log } from '../logger';

/** Sous-ensemble d'une socket nécessaire à la salle (facilite les tests). */
export interface MemberSocket {
  id: string;
  emit<E extends keyof ServerToClientEvents>(ev: E, ...args: Parameters<ServerToClientEvents[E]>): unknown;
}

export interface Member {
  sessionToken: string;
  name: string;
  socket: MemberSocket | null;
  ready: boolean;
  wantsRematch: boolean;
  disconnectedAt: number;
  cls: ClassId;
}

/** Tableau d'une valeur par emplacement. */
const perSlot = <T>(v: T): T[] => SLOTS.map(() => v);

export class Room {
  /** Un membre par emplacement (null : place libre). */
  readonly members: (Member | null)[] = perSlot<Member | null>(null);
  phase: RoomPhase = 'lobby';
  scores: number[] = perSlot(0);
  /** Cache-cache : points gagnés par chacun pendant la manche en cours / la dernière manche. */
  roundPoints: number[] = perSlot(0);
  round = 0;
  phaseEndsAt = 0;
  pausedUntil = 0;
  frozenUntil = 0;
  lastRoundWinner: PlayerSlot | -1 | null = null;
  lastRoundReason: RoundEndReason | null = null;
  matchWinner: PlayerSlot | -1 | null = null;
  matchEndReason: MatchEndReason | null = null;
  lastActivity: number;
  /** Mode de jeu choisi dans le salon. */
  mode: ModeId = DEFAULT_MODE;
  /** Dégâts infligés aux adversaires pendant le match (départage). */
  damageDealt: number[] = perSlot(0);
  /** Modes continus : heure de réapparition de chaque joueur (0 : vivant). */
  respawnAt: number[] = perSlot(0);
  /** Bedwars : joueurs éliminés pour de bon (morts sans lit). */
  eliminated: boolean[] = perSlot(false);
  /** Bedwars : format Équipes (Rouge contre Bleu) choisi dans le salon. */
  teamMode = false;
  /** Équipe de chaque membre (0 : Rouge, 1 : Bleu ; -1 : place libre). */
  team: number[] = perSlot(-1);
  /** Le match en cours (ou terminé) se joue-t-il en équipes ? */
  private matchTeams = false;
  matchWinnerTeam: number | null = null;
  /** Joueurs du match en cours (emplacements occupés au départ, moins ceux qui sont partis). */
  participants: PlayerSlot[] = [];
  /** Auteur de la dernière élimination de chaque joueur (null : chute, auto-élimination). */
  private lastKiller: (PlayerSlot | null)[] = perSlot<PlayerSlot | null>(null);
  /** Roi de la colline : emplacements de la zone et temps passé seul dedans (ms). */
  private zoneSpots: Vec3[] = [];
  private zoneIndex = 0;
  private zoneHold: number[] = perSlot(0);
  /** Tirage de l'ordre des zones (remplaçable dans les tests). */
  zoneRandom: () => number = Math.random;
  /** Chasse (à deux) : premier chasseur du match (tiré au sort, remplaçable dans les tests). */
  private huntFirst: PlayerSlot = 0;
  huntRandom: () => number = Math.random;
  /** Cache-cache : ordre de passage des chercheurs (le premier est tiré au sort, remplaçable dans les tests). */
  private seekOrder: PlayerSlot[] = [];
  seekRandom: () => number = Math.random;
  private pausedAt = 0;
  private pausedRemaining = 0;
  private arena: Arena;
  private currentMapId: string;
  private lastTick: number;
  private closed = false;

  /**
   * @param timeScale facteur appliqué aux durées des phases (1 en production ;
   * réduit dans les tests automatisés pour accélérer les manches).
   */
  constructor(
    readonly code: string,
    mapId: string,
    nowMs: number,
    private readonly timeScale = 1,
  ) {
    this.lastActivity = nowMs;
    this.lastTick = nowMs;
    this.currentMapId = getMap(mapId).id;
    this.arena = this.createArena();
  }

  get mapId(): string {
    return this.currentMapId;
  }

  get modeConfig(): ModeConfig {
    return getMode(this.mode);
  }

  /** Emplacements occupés. */
  get occupied(): PlayerSlot[] {
    return SLOTS.filter((s) => this.members[s] !== null);
  }

  /** Format Équipes actif (seulement en Bedwars). */
  get teamsOn(): boolean {
    return this.teamMode && this.modeConfig.bedwars;
  }

  private teamSize(t: number, except: PlayerSlot | null = null): number {
    return this.occupied.filter((s) => s !== except && this.team[s] === t).length;
  }

  /** Équipe la moins nombreuse (Rouge en cas d'égalité). */
  private smallerTeam(except: PlayerSlot | null = null): number {
    let best = 0;
    for (let t = 1; t < TEAM_COUNT; t++) if (this.teamSize(t, except) < this.teamSize(best, except)) best = t;
    return best;
  }

  /** Rééquilibre les équipes : jamais plus d'un joueur d'écart (les derniers arrivés changent de camp). */
  private balanceTeams(): void {
    for (const s of this.occupied) if (this.team[s]! < 0 || this.team[s]! >= TEAM_COUNT) this.team[s] = this.smallerTeam(s);
    for (let guard = 0; guard < 8; guard++) {
      const sizes = Array.from({ length: TEAM_COUNT }, (_, t) => this.teamSize(t));
      const big = sizes.indexOf(Math.max(...sizes));
      const small = sizes.indexOf(Math.min(...sizes));
      if (sizes[big]! - sizes[small]! <= 1) return;
      const mover = this.occupied.filter((s) => this.team[s] === big).pop()!;
      this.team[mover] = small;
    }
  }

  /** Bedwars : choix du format Solo ou Équipes (par n'importe quel joueur, dans le salon). */
  setTeams(slot: PlayerSlot, on: boolean, nowMs: number): boolean {
    const m = this.members[slot];
    if (!m || this.phase !== 'lobby') return false;
    this.lastActivity = nowMs;
    if (!this.modeConfig.bedwars) {
      this.sendTo(slot, 'notice', { message: 'Le format Équipes est réservé au mode Bedwars.' });
      return false;
    }
    if (on === this.teamMode) return true;
    this.teamMode = on;
    if (on) {
      // Répartition automatique, en alternance : Rouge, Bleu, Rouge…
      this.occupied.forEach((s, i) => (this.team[s] = i % TEAM_COUNT));
    }
    for (const mm of this.members) if (mm) mm.ready = false;
    this.noticeOthers(slot, `${m.name} a choisi le format « ${on ? 'Équipes' : 'Solo'} ».`);
    log.info(`Salle ${this.code} : format ${on ? 'équipes' : 'solo'}`);
    this.broadcastState(nowMs);
    return true;
  }

  /**
   * Bedwars en équipes : changer d'équipe. Refusé si l'écart dépasse deux
   * joueurs ; un écart de deux (le temps d'un échange) est corrigé au lancement.
   */
  setTeam(slot: PlayerSlot, team: number, nowMs: number): boolean {
    const m = this.members[slot];
    if (!m || this.phase !== 'lobby' || !this.teamsOn) return false;
    if (!Number.isInteger(team) || team < 0 || team >= TEAM_COUNT) return false;
    this.lastActivity = nowMs;
    if (this.team[slot] === team) return true;
    // Écart de deux permis le temps d'un échange (2 contre 2 : l'un passe, puis l'autre) ;
    // au lancement, les équipes sont rééquilibrées s'il le faut.
    const after = Array.from({ length: TEAM_COUNT }, (_, t) => this.teamSize(t, slot) + (t === team ? 1 : 0));
    if (Math.max(...after) - Math.min(...after) > 2) {
      this.sendTo(slot, 'notice', { message: `Équipe ${TEAMS[team]!.name} déjà au complet : les équipes seraient déséquilibrées.` });
      this.broadcastState(nowMs);
      return false;
    }
    this.team[slot] = team;
    for (const mm of this.members) if (mm) mm.ready = false;
    log.info(`Salle ${this.code} : joueur ${slot} -> équipe ${TEAMS[team]!.name}`);
    this.broadcastState(nowMs);
    return true;
  }

  /** Message à tous les membres sauf `except`. */
  private noticeOthers(except: PlayerSlot, message: string): void {
    for (const s of this.occupied) if (s !== except) this.sendTo(s, 'notice', { message });
  }

  /**
   * Choix du mode de jeu dans le salon (par n'importe quel joueur). Comme pour
   * l'arène, tout le monde repasse « pas prêt ». Un mode limité (Chasse : à
   * deux) est refusé s'il y a trop de monde dans la salle.
   */
  setMode(slot: PlayerSlot, mode: string, nowMs: number): boolean {
    const m = this.members[slot];
    if (!m || this.phase !== 'lobby' || !isModeId(mode)) return false;
    this.lastActivity = nowMs;
    if (mode === this.mode) return true;
    const cfg = getMode(mode);
    if (this.memberCount > cfg.maxPlayers) {
      this.sendTo(slot, 'notice', { message: `Le mode « ${cfg.name} » se joue à ${cfg.maxPlayers} joueurs maximum.` });
      return false;
    }
    this.applyMode(mode);
    this.noticeOthers(slot, `${m.name} a choisi le mode « ${cfg.name} ».`);
    log.info(`Salle ${this.code} : mode ${mode}`);
    this.broadcastState(nowMs);
    return true;
  }

  private applyMode(mode: ModeId): void {
    this.mode = mode;
    // Mode lié à une arène (Corps à corps : le pénitencier) : elle est choisie d'office.
    const fixed = getMode(mode).map;
    if (fixed && isMapId(fixed)) this.currentMapId = fixed;
    // Arène réservée à un autre mode (l'Archipel du Bedwars) : retour à l'arène par défaut.
    else if (getMap(this.currentMapId).modeOnly && getMap(this.currentMapId).modeOnly !== mode) this.currentMapId = DEFAULT_MAP_ID;
    // Le mode Chasse se joue sur un terrain dédié (habillé comme l'arène choisie).
    if (mapForMode(this.currentMapId, mode).id !== this.arena.map.id) {
      this.arena.dispose();
      this.arena = this.createArena();
    }
    for (const mm of this.members) if (mm) mm.ready = false;
  }

  private createArena(): Arena {
    return new Arena(mapForMode(this.currentMapId, this.mode), {
      shot: (ev) => {
        for (const s of this.occupied) if (s !== ev.shooter) this.sendTo(s, 'shot', ev);
      },
      damage: (info, killed) => this.onDamage(info, killed),
      explosion: (ev) => this.broadcast('explosion', ev),
      ability: (ev) => this.broadcast('ability', ev),
      ping: (to, ev) => this.sendTo(to, 'ping', ev),
      pickup: (ev) => this.broadcast('pickup', ev),
      huntShot: (r) => this.onHuntShot(r, this.lastTick),
      flash: (ev) => this.broadcast('flash', ev),
      slash: (ev) => {
        for (const s of this.occupied) if (s !== ev.by) this.sendTo(s, 'slash', ev);
      },
      bed: (ev) => this.onBedDestroyed(ev.owner, ev.by),
    });
  }

  /** Choix de sa classe (dans le salon uniquement). */
  setClass(slot: PlayerSlot, cls: string, nowMs: number): boolean {
    const m = this.members[slot];
    if (!m || this.phase !== 'lobby' || !isClassId(cls)) return false;
    this.lastActivity = nowMs;
    if (m.cls === cls) return true;
    m.cls = cls;
    log.info(`Salle ${this.code} : joueur ${slot} -> classe ${getClass(cls).name}`);
    this.broadcastState(nowMs);
    return true;
  }

  /**
   * Choix de l'arène dans le salon (par n'importe quel joueur). Tout le monde
   * repasse « pas prêt » pour éviter de lancer une carte par surprise.
   */
  setMap(slot: PlayerSlot, mapId: string, nowMs: number): boolean {
    const m = this.members[slot];
    if (!m || this.phase !== 'lobby' || !isMapId(mapId)) return false;
    this.lastActivity = nowMs;
    if (mapId === this.currentMapId) return true;
    const fixed = this.modeConfig.map;
    if (fixed && fixed !== mapId) {
      this.sendTo(slot, 'notice', { message: `Le mode « ${this.modeConfig.name} » se joue dans l'arène « ${getMap(fixed).name} ».` });
      return false;
    }
    const only = getMap(mapId).modeOnly;
    if (only && only !== this.mode) {
      const m = isModeId(only) ? getMode(only).name : only;
      this.sendTo(slot, 'notice', { message: `L'arène « ${getMap(mapId).name} » est réservée au mode « ${m} ».` });
      return false;
    }
    this.arena.dispose();
    this.currentMapId = mapId;
    this.arena = this.createArena();
    for (const mm of this.members) if (mm) mm.ready = false;
    this.noticeOthers(slot, `${m.name} a choisi l'arène « ${getMap(mapId).name} ».`);
    log.info(`Salle ${this.code} : arène ${mapId}`);
    this.broadcastState(nowMs);
    return true;
  }

  // ------------------------------------------------------------------ Membres
  get memberCount(): number {
    return this.occupied.length;
  }

  get connectedCount(): number {
    return this.members.filter((m) => m?.socket).length;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  get inMatch(): boolean {
    return this.phase === 'countdown' || this.phase === 'playing' || this.phase === 'sudden' || this.phase === 'roundEnd';
  }

  slotOf(sessionToken: string): PlayerSlot | null {
    for (const s of SLOTS) if (this.members[s]?.sessionToken === sessionToken) return s;
    return null;
  }

  canJoin(): 'ok' | 'ROOM_FULL' | 'MATCH_IN_PROGRESS' {
    if (this.memberCount >= MAX_PLAYERS) return 'ROOM_FULL';
    if (this.inMatch) return 'MATCH_IN_PROGRESS';
    return 'ok';
  }

  addMember(sessionToken: string, name: string, socket: MemberSocket, nowMs: number): PlayerSlot {
    const slot = SLOTS.find((s) => this.members[s] === null) ?? 0;
    this.members[slot] = { sessionToken, name, socket, ready: false, wantsRematch: false, disconnectedAt: 0, cls: DEFAULT_CLASS };
    this.team[slot] = this.smallerTeam(slot);
    this.lastActivity = nowMs;
    this.arena.resyncBlocks(slot);
    if (this.phase === 'matchEnd') this.resetToLobby();
    // Trop de monde pour le mode choisi (Chasse : à deux) : retour au mode par défaut.
    if (this.memberCount > this.modeConfig.maxPlayers) {
      const was = this.modeConfig.name;
      this.applyMode(DEFAULT_MODE);
      this.broadcast('notice', { message: `« ${was} » se joue à deux : mode « ${this.modeConfig.name} » choisi.` });
    }
    log.info(`Salle ${this.code} : ${name} a rejoint (emplacement ${slot})`);
    this.broadcastState(nowMs);
    return slot;
  }

  /** Départ volontaire (ou expiration de la reconnexion). */
  removeMember(slot: PlayerSlot, nowMs: number, reason: 'leave' | 'timeout'): void {
    const m = this.members[slot];
    if (!m) return;
    this.members[slot] = null;
    this.lastActivity = nowMs;
    log.info(`Salle ${this.code} : ${m.name} est parti (${reason})`);
    const message = reason === 'leave' ? `${m.name} a quitté la partie.` : `${m.name} ne s'est pas reconnecté.`;
    if ((this.inMatch || this.pausedUntil > 0) && this.participants.includes(slot)) {
      this.leaveMatch(slot, message, nowMs);
    } else {
      if (this.phase === 'matchEnd') {
        for (const mm of this.members) if (mm) mm.wantsRematch = false;
        this.noticeOthers(slot, `${m.name} a quitté la salle.`);
      }
      for (const mm of this.members) if (mm) mm.ready = false;
      if (this.memberCount === 0) this.resetToLobby();
    }
    this.team[slot] = -1;
    if (!this.inMatch) this.balanceTeams();
    this.broadcastState(nowMs);
  }

  /**
   * Un joueur quitte un match en cours. À deux, l'autre gagne par forfait ;
   * à plus de deux, la partie continue sans lui.
   */
  private leaveMatch(slot: PlayerSlot, message: string, nowMs: number): void {
    this.participants = this.participants.filter((s) => s !== slot);
    this.arena.deactivate(slot);
    this.respawnAt[slot] = 0;
    this.noticeOthers(slot, message);
    const left = this.participants.filter((s) => this.members[s]);
    if (left.length < MIN_PLAYERS) {
      this.pausedUntil = 0;
      if (left.length === 1) this.endMatch(left[0]!, 'forfeit', nowMs);
      else this.resetToLobby();
      return;
    }
    // La pause attendait peut-être ce joueur : reprise si tous les autres sont là.
    if (this.pausedUntil > 0) this.resumeIfAllConnected(nowMs);
    if (this.phase !== 'playing' && this.phase !== 'sudden') return;
    const hs = this.arena.hideSeek;
    if (hs) {
      if (hs.seeker === slot) this.endHideSeekRound('forfeit', nowMs);
      else if (this.arena.hidersLeft.length === 0) this.endHideSeekRound('found', nowMs);
    } else if (this.modeConfig.kind === 'rounds') {
      this.checkLastStanding(nowMs);
    } else if (this.modeConfig.bedwars) {
      this.checkBedwarsWinner(nowMs);
    }
  }

  /** La connexion d'un membre est perdue (il peut revenir). */
  onDisconnect(slot: PlayerSlot, nowMs: number): void {
    const m = this.members[slot];
    if (!m) return;
    m.socket = null;
    m.disconnectedAt = nowMs;
    m.ready = false;
    log.info(`Salle ${this.code} : ${m.name} déconnecté`);
    if (this.inMatch && this.pausedUntil === 0 && this.participants.includes(slot)) {
      this.pausedRemaining = Math.max(0, this.phaseEndsAt - nowMs);
      this.pausedAt = nowMs;
      this.pausedUntil = nowMs + RECONNECT_GRACE_S * 1000;
      this.arena.setFrozen(true);
      this.arena.damageEnabled = false;
    }
    this.broadcastState(nowMs);
  }

  /** Reconnexion d'un membre avec son jeton de session. */
  onReconnect(slot: PlayerSlot, socket: MemberSocket, nowMs: number): void {
    const m = this.members[slot];
    if (!m) return;
    m.socket = socket;
    m.disconnectedAt = 0;
    this.lastActivity = nowMs;
    log.info(`Salle ${this.code} : ${m.name} reconnecté`);
    this.arena.resyncBlocks(slot);
    this.arena.players[slot]!.clearQueue();
    this.arena.players[slot]!.lastQueuedSeq = -1;
    this.resumeIfAllConnected(nowMs);
    this.broadcastState(nowMs);
  }

  /** Fin de la pause quand tous les joueurs du match sont de nouveau connectés. */
  private resumeIfAllConnected(nowMs: number): void {
    if (this.pausedUntil === 0) return;
    if (!this.participants.every((s) => this.members[s]?.socket)) return;
    this.pausedUntil = 0;
    this.frozenUntil = nowMs + RESUME_DELAY_S * 1000 * this.timeScale;
    if (this.phaseEndsAt > 0) this.phaseEndsAt = this.frozenUntil + this.pausedRemaining;
    // Les autres échéances (réapparitions, zone) sont décalées de la durée de la pause.
    const shift = this.frozenUntil - this.pausedAt;
    for (const i of SLOTS) if (this.respawnAt[i]! > 0) this.respawnAt[i]! += shift;
    const zone = this.arena.zone;
    if (zone) zone.next += shift;
    this.arena.shiftHideSeek(shift);
  }

  /** Remplace la socket d'un membre connecté (connexion multiple). */
  replaceSocket(slot: PlayerSlot, socket: MemberSocket, nowMs: number): void {
    const m = this.members[slot];
    if (!m) return;
    m.socket = socket;
    this.arena.resyncBlocks(slot);
    this.arena.players[slot]!.clearQueue();
    this.arena.players[slot]!.lastQueuedSeq = -1;
    this.broadcastState(nowMs);
  }

  /** Le match démarre quand tous les membres (2 à 5, connectés) sont prêts. */
  setReady(slot: PlayerSlot, ready: boolean, nowMs: number): void {
    const m = this.members[slot];
    if (!m || this.phase !== 'lobby') return;
    m.ready = ready;
    this.lastActivity = nowMs;
    const all = this.occupied.map((s) => this.members[s]!);
    const n = all.length;
    if (n >= MIN_PLAYERS && n <= this.modeConfig.maxPlayers && all.every((x) => x.ready && x.socket)) {
      this.startMatch(nowMs);
    } else {
      this.broadcastState(nowMs);
    }
  }

  requestRematch(slot: PlayerSlot, nowMs: number): void {
    const m = this.members[slot];
    if (!m || this.phase !== 'matchEnd') return;
    m.wantsRematch = true;
    this.lastActivity = nowMs;
    const all = this.occupied.map((s) => this.members[s]!);
    if (all.length >= MIN_PLAYERS && all.length <= this.modeConfig.maxPlayers && all.every((x) => x.wantsRematch && x.socket)) {
      this.startMatch(nowMs);
    } else {
      this.broadcastState(nowMs);
    }
  }

  /** Après un match : ramène la salle au salon (choix d'une autre arène). */
  backToLobby(slot: PlayerSlot, nowMs: number): boolean {
    const m = this.members[slot];
    if (!m || this.phase !== 'matchEnd') return false;
    this.lastActivity = nowMs;
    this.resetToLobby();
    this.noticeOthers(slot, `${m.name} est revenu au salon pour choisir une arène.`);
    log.info(`Salle ${this.code} : retour au salon`);
    this.broadcastState(nowMs);
    return true;
  }

  queueInputs(slot: PlayerSlot, cmds: InputCmd[], nowMs: number): void {
    this.arena.queueInputs(slot, cmds);
    this.lastActivity = nowMs;
  }

  // ------------------------------------------------------------------ Match
  private startMatch(nowMs: number): void {
    this.participants = this.occupied;
    this.scores = perSlot(0);
    this.roundPoints = perSlot(0);
    this.round = 0;
    this.matchWinner = null;
    this.matchEndReason = null;
    this.lastRoundWinner = null;
    this.lastRoundReason = null;
    this.damageDealt = perSlot(0);
    this.respawnAt = perSlot(0);
    this.eliminated = perSlot(false);
    this.lastKiller = perSlot<PlayerSlot | null>(null);
    this.matchWinnerTeam = null;
    this.matchTeams = this.teamsOn;
    if (this.matchTeams) this.balanceTeams();
    this.arena.teams = SLOTS.map((s) => (this.matchTeams && this.participants.includes(s) ? this.team[s]! : -1));
    for (const m of this.members) {
      if (m) {
        m.ready = false;
        m.wantsRematch = false;
      }
    }
    const mode = this.modeConfig;
    this.arena.mode = mode;
    this.arena.timeScale = this.timeScale;
    this.arena.setActive(this.participants);
    // Classe jouée : celle choisie, sauf si le mode ne la permet pas (piégeur sans arme).
    for (const slot of this.participants) this.arena.players[slot]!.cls = effectiveClass(mode, this.members[slot]?.cls ?? DEFAULT_CLASS);
    this.arena.resetForMatch();
    this.prepareZones();
    const pick = (r: number) => this.participants[Math.min(this.participants.length - 1, Math.floor(r * this.participants.length))]!;
    if (mode.hunt) this.huntFirst = pick(this.huntRandom());
    if (mode.hideSeek) {
      // Chacun cherche à son tour, en partant d'un joueur tiré au sort.
      const first = this.participants.indexOf(pick(this.seekRandom()));
      this.seekOrder = this.participants.map((_, i) => this.participants[(first + i) % this.participants.length]!);
    }
    log.info(`Salle ${this.code} : début du match (${mode.name}, ${this.participants.length} joueurs)`);
    this.startRound(nowMs);
  }

  private startRound(nowMs: number): void {
    this.round++;
    const pairs = this.arena.map.spawns.length;
    this.arena.resetForRound((this.round - 1) % pairs, this.round % 2 === 0);
    if (this.modeConfig.hunt) this.arena.setHuntTurn(0, this.huntFirst);
    if (this.modeConfig.hideSeek) {
      this.roundPoints = perSlot(0);
      this.arena.setHideSeekRound(this.seekerOf(this.round), nowMs);
    }
    this.arena.damageEnabled = false;
    this.arena.setFrozen(true);
    this.phase = 'countdown';
    this.phaseEndsAt = nowMs + COUNTDOWN_S * 1000 * this.timeScale;
    this.frozenUntil = 0;
    this.respawnAt = perSlot(0);
    this.zoneHold = perSlot(0);
    this.arena.zone = null;
    this.broadcastState(nowMs);
  }

  // ------------------------------------------------------------------ Roi de la colline
  /**
   * Emplacements de la zone : ceux des trousses de soin au sol (accessibles à
   * pied, vérifiés par les tests), dans un ordre tiré au sort. La zone alterne
   * entre un emplacement et son symétrique : aucun camp n'est avantagé.
   */
  private prepareZones(): void {
    this.zoneSpots = [];
    this.zoneIndex = 0;
    if (!this.modeConfig.zone) return;
    const ground = this.arena.map.medkitSpots.filter((p) => p[1] === 0);
    const spots = (ground.length > 0 ? ground : this.arena.map.medkitSpots).slice();
    for (let i = spots.length - 1; i > 0; i--) {
      const j = Math.floor(this.zoneRandom() * (i + 1));
      [spots[i], spots[j]] = [spots[j]!, spots[i]!];
    }
    const flip = this.zoneRandom() < 0.5;
    for (const sp of spots) {
      const a: Vec3 = [sp[0], sp[1], sp[2]];
      const b: Vec3 = [-sp[0], sp[1], -sp[2]];
      this.zoneSpots.push(...(flip ? [b, a] : [a, b]));
    }
  }

  private moveZone(nowMs: number): void {
    if (this.zoneSpots.length === 0) return;
    const pos = this.zoneSpots[this.zoneIndex % this.zoneSpots.length]!;
    this.zoneIndex++;
    this.arena.zone = { pos: [pos[0], pos[1], pos[2]], next: nowMs + ZONE.moveEvery * 1000 * this.timeScale };
    this.zoneHold = perSlot(0);
  }

  /** Points de zone : 1 par seconde passée seul dans la zone (vivant). */
  private updateZone(nowMs: number, elapsed: number): void {
    const zone = this.arena.zone;
    if (!zone) return;
    if (nowMs >= zone.next) this.moveZone(nowMs);
    const holder = this.arena.zoneHolder();
    const period = (1000 * this.timeScale) / ZONE.pointsPerSecond;
    for (const i of this.participants) {
      if (holder !== i) {
        this.zoneHold[i] = 0;
        continue;
      }
      this.zoneHold[i]! += elapsed;
      while (this.zoneHold[i]! >= period && this.phase !== 'matchEnd') {
        this.zoneHold[i]! -= period;
        this.addScore(i, nowMs);
      }
    }
  }

  // ------------------------------------------------------------------ Cache-cache
  /** Chercheur d'une manche (à partir de 1) : chacun cherche à tour de rôle. */
  private seekerOf(round: number): PlayerSlot {
    const order = this.seekOrder.filter((s) => this.participants.includes(s));
    if (order.length === 0) return this.participants[0] ?? 0;
    return order[(round - 1) % order.length]!;
  }

  /** Fin de l'étape en cours : la recherche commence, ou les joueurs cachés ont tenu 3 minutes. */
  private hideSeekTimeout(nowMs: number): void {
    const hs = this.arena.hideSeek!;
    if (hs.step === 'hide') {
      this.arena.setHideSeekStep('seek', nowMs);
      this.phaseEndsAt = nowMs + HIDESEEK.seekTime * 1000 * this.timeScale;
      this.broadcastState(nowMs);
    } else {
      this.endHideSeekRound('escaped', nowMs);
    }
  }

  /** Indices : toutes les 20 s de recherche, une onde indique au chercheur la direction de chaque joueur caché. */
  private updateHints(nowMs: number): void {
    const hs = this.arena.hideSeek;
    if (!hs || hs.step !== 'seek' || hs.nextHint <= 0 || nowMs < hs.nextHint) return;
    const hiders = this.arena.hidersLeft;
    if (hiders.length === 0) return;
    const sk = this.arena.players[hs.seeker]!.sim;
    hs.hints++;
    // Prochain indice 20 s plus tard (sans rattrapage si le serveur a pris du retard).
    hs.nextHint = nowMs + HIDESEEK.hintEvery * 1000 * this.timeScale;
    // Seules les directions sont envoyées au chercheur : ni les positions, ni les distances.
    const dirs = hiders.map((h) => Math.round(Math.atan2(-(h.sim.x - sk.x), -(h.sim.z - sk.z)) * 1000) / 1000);
    this.sendTo(hs.seeker, 'hint', { n: hs.hints, dirs });
    for (const h of this.arena.hiders) this.sendTo(h.slot, 'hint', { n: hs.hints, dirs: null });
  }

  /**
   * Fin d'une manche de cache-cache. Le chercheur a déjà gagné 1 point par
   * joueur trouvé ; chaque joueur caché encore introuvable gagne 1 point.
   */
  private endHideSeekRound(reason: 'found' | 'escaped' | 'exhausted' | 'forfeit', nowMs: number): void {
    const hs = this.arena.hideSeek!;
    const survivors = this.arena.hidersLeft.map((p) => p.slot);
    if (reason !== 'forfeit') {
      for (const s of survivors) {
        this.scores[s]!++;
        this.roundPoints[s]!++;
      }
    }
    let winner: PlayerSlot | -1 = -1;
    if (reason === 'found') winner = hs.seeker;
    else if (reason !== 'forfeit' && survivors.length === 1) winner = survivors[0]!;
    this.endRound(winner, reason, nowMs, false);
  }

  /**
   * Victoire au cache-cache. Pour l'équité, chacun cherche autant de fois que
   * les autres : la victoire se décide quand tout le monde a cherché, sauf si
   * le meneur ne peut plus être rattrapé dans les manches restantes du tour.
   */
  private hideSeekMatchOver(nowMs: number): boolean {
    const n = this.participants.length;
    const target = this.modeConfig.target;
    const ranked = this.participants.map((s) => ({ s, v: this.scores[s]! })).sort((a, b) => b.v - a.v);
    const top = ranked[0]!;
    const second = ranked[1]?.v ?? 0;
    const k = (n - (this.round % n)) % n;
    // Gain maximal d'un poursuivant pendant ces k manches : une recherche (n - 1 trouvés), puis 1 par manche caché.
    const maxGain = k === 0 ? 0 : n - 1 + (k - 1);
    if (top.v >= target && top.v - second > maxGain) {
      this.endMatch(top.s, 'score', nowMs);
      return true;
    }
    const maxRounds = Math.ceil(HIDESEEK.maxRounds / n) * n;
    if (this.round >= maxRounds) {
      if (top.v > second) this.endMatch(top.s, 'timeout', nowMs);
      else this.endMatch(-1, 'draw', nowMs);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ Chasse (à deux)
  private huntSecond(): PlayerSlot {
    return this.participants.find((s) => s !== this.huntFirst) ?? this.huntFirst;
  }

  private huntShooter(turn: number): PlayerSlot {
    return turn % 2 === 0 ? this.huntFirst : this.huntSecond();
  }

  /** Fin d'une étape du tour de chasse. */
  private huntTimeout(nowMs: number): void {
    const h = this.arena.hunt;
    if (!h) return;
    if (h.step === 'hide') {
      this.arena.setHuntStep('aim');
      this.phaseEndsAt = nowMs + HUNT.aimTime * 1000 * this.timeScale;
      this.broadcastState(nowMs);
    } else if (h.step === 'aim') {
      this.huntResult({ shooter: h.shooter, part: null, points: 0, at: null, holes: [] }, true, nowMs);
    } else {
      this.nextHuntTurn(nowMs);
    }
  }

  private onHuntShot(r: HuntShotResult, nowMs: number): void {
    if (this.phase !== 'playing' || this.arena.hunt?.step !== 'aim') return;
    this.huntResult(r, false, nowMs);
  }

  private huntResult(r: HuntShotResult, timeout: boolean, nowMs: number): void {
    const h = this.arena.hunt!;
    this.scores[r.shooter]! += r.points;
    if (r.points > 0) this.damageDealt[r.shooter]! += r.points;
    this.broadcast('hunt', { turn: h.turn, shooter: r.shooter, part: r.part, points: r.points, at: r.at, timeout });
    log.info(
      `Salle ${this.code} : tour ${h.turn + 1}, joueur ${r.shooter} ${timeout ? 'n’a pas tiré' : r.part ? `touche ${HUNT_PART_NAMES[r.part]} (+${r.points})` : 'manque'} ${this.scoreLine()}`,
    );
    this.arena.setHuntStep('result');
    this.phaseEndsAt = nowMs + HUNT.resultTime * 1000 * this.timeScale;
    this.broadcastState(nowMs);
  }

  /**
   * Après le résultat : fin du match ou échange des rôles. Pour l'équité, la
   * victoire se décide quand les deux joueurs ont tiré autant de fois (comme
   * une séance de tirs au but), sauf si le second ne peut plus rattraper son retard.
   */
  private nextHuntTurn(nowMs: number): void {
    const h = this.arena.hunt!;
    const t = h.turn;
    const first = this.huntFirst;
    const second = this.huntSecond();
    const sf = this.scores[first]!;
    const ss = this.scores[second]!;
    const target = this.modeConfig.target;
    if (t % 2 === 0) {
      if (sf >= target && sf - ss > HUNT.points.head) {
        this.endMatch(first, 'score', nowMs);
        return;
      }
    } else if ((sf >= target || ss >= target) && sf !== ss) {
      this.endMatch(sf > ss ? first : second, 'score', nowMs);
      return;
    } else if (t + 1 >= HUNT.maxTurns) {
      if (sf !== ss) this.endMatch(sf > ss ? first : second, 'timeout', nowMs);
      else this.endMatch(-1, 'draw', nowMs);
      return;
    }
    this.arena.setHuntTurn(t + 1, this.huntShooter(t + 1));
    this.phaseEndsAt = nowMs + HUNT.hideTime * 1000 * this.timeScale;
    this.broadcastState(nowMs);
  }

  // ------------------------------------------------------------------ Modes continus
  /** Ajoute un point ; vérifie la victoire (score atteint, ou prolongation). */
  private addScore(slot: PlayerSlot, nowMs: number): void {
    this.scores[slot]!++;
    const mode = this.modeConfig;
    if (mode.weaponOrder.length > 0) {
      const w = gunGameWeapon(mode, this.scores[slot]!);
      if (w !== this.arena.players[slot]!.sim.lockedWeapon) this.arena.setLockedWeapon(slot, w);
    }
    if (this.scores[slot]! >= mode.target || this.phase === 'sudden') {
      this.endMatch(slot, 'score', nowMs);
      return;
    }
    this.broadcastState(nowMs);
  }

  /** Mort d'un joueur en mode continu : point à son tueur et réapparition programmée. */
  private onContinuousDeath(victim: PlayerSlot, nowMs: number): void {
    const mode = this.modeConfig;
    if (mode.bedwars) {
      this.onBedwarsDeath(victim, nowMs);
      return;
    }
    this.respawnAt[victim] = nowMs + mode.respawn * 1000 * this.timeScale;
    const killer = this.lastKiller[victim] ?? null;
    this.lastKiller[victim] = null;
    // Roi de la colline : les éliminations ne rapportent pas de points.
    if (killer !== null && killer !== victim && !mode.zone) this.addScore(killer, nowMs);
    else this.broadcastState(nowMs);
  }

  // ------------------------------------------------------------------ Bedwars
  /** Joueurs encore en jeu (pas éliminés pour de bon). */
  private get bedwarsAlive(): PlayerSlot[] {
    return this.participants.filter((s) => !this.eliminated[s]);
  }

  /**
   * Mort en Bedwars : 1 point (élimination) au tueur ; réapparition si le lit
   * de la victime est debout, sinon élimination définitive.
   */
  private onBedwarsDeath(victim: PlayerSlot, nowMs: number): void {
    const killer = this.lastKiller[victim] ?? null;
    this.lastKiller[victim] = null;
    const final = !this.arena.beds[victim];
    if (killer !== null && killer !== victim) {
      this.scores[killer]!++;
      this.arena.rewardKill(killer, final);
    }
    if (!final) {
      this.respawnAt[victim] = nowMs + this.modeConfig.respawn * 1000 * this.timeScale;
    } else {
      this.eliminated[victim] = true;
      this.arena.markOut(victim);
      this.respawnAt[victim] = 0;
      log.info(`Salle ${this.code} : joueur ${victim} éliminé (${this.scoreLine()})`);
    }
    if (!this.checkBedwarsWinner(nowMs)) this.broadcastState(nowMs);
  }

  /** Bedwars : achat chez le marchand (vérifié par l'arène). */
  buy(slot: PlayerSlot, item: string): ShopResult {
    if (!this.modeConfig.bedwars || (this.phase !== 'playing' && this.phase !== 'sudden')) return { ok: false, msg: 'Boutique fermée pour le moment' };
    const res = this.arena.buy(slot, item);
    if (res.ok) log.debug(`Salle ${this.code} : joueur ${slot} achète « ${item} »`);
    return res;
  }

  /** Le client a manqué des modifications de blocs : liste complète au prochain instantané. */
  resyncBlocks(slot: PlayerSlot): void {
    this.arena.resyncBlocks(slot);
  }

  /** Un lit est détruit : tout le monde est prévenu. */
  private onBedDestroyed(owner: PlayerSlot, by: PlayerSlot | null): void {
    log.info(`Salle ${this.code} : lit du joueur ${owner} détruit${by !== null ? ` par le joueur ${by}` : ''}`);
    this.broadcast('bed', { owner, by });
  }

  /** Équipes encore en jeu (format Équipes) et leurs survivants. */
  private teamsAlive(): Map<number, PlayerSlot[]> {
    const out = new Map<number, PlayerSlot[]>();
    for (const s of this.bedwarsAlive.filter((x) => this.members[x])) {
      const t = this.team[s]!;
      out.set(t, [...(out.get(t) ?? []), s]);
    }
    return out;
  }

  /**
   * Fin du match quand il ne reste qu'un joueur en jeu (ou une seule équipe).
   * Renvoie vrai si le match est fini.
   */
  private checkBedwarsWinner(nowMs: number): boolean {
    if (this.phase !== 'playing' && this.phase !== 'sudden') return false;
    if (this.matchTeams) {
      const alive = this.teamsAlive();
      if (alive.size > 1) return false;
      const [survivors] = [...alive.values()];
      if (survivors) this.endMatch(survivors[0]!, 'lastStanding', nowMs);
      else this.endMatch(-1, 'draw', nowMs);
      return true;
    }
    const left = this.bedwarsAlive.filter((s) => this.members[s]);
    if (left.length > 1) return false;
    if (left.length === 1) this.endMatch(left[0]!, 'lastStanding', nowMs);
    else this.endMatch(-1, 'draw', nowMs);
    return true;
  }

  /** Fin du temps des lits : tous tombent, la partie continue sans réapparition. */
  private bedwarsBedsGone(nowMs: number): void {
    this.phase = 'sudden';
    this.phaseEndsAt = nowMs + this.modeConfig.overtime * 1000 * this.timeScale;
    this.arena.destroyAllBeds();
    this.broadcastState(nowMs);
  }

  /** Fin du match au temps : le survivant avec le plus d'éliminations, puis de dégâts, l'emporte. */
  private bedwarsTimeout(nowMs: number): void {
    if (this.matchTeams) {
      // Équipes : celle qui a encore des survivants et le plus d'éliminations (puis de dégâts) l'emporte.
      const alive = this.teamsAlive();
      const teams = [...alive.keys()];
      const sum = (t: number, of: number[]) => this.participants.filter((s) => this.team[s] === t).reduce<number>((a, s) => a + of[s]!, 0);
      const top = this.leaders((t) => sum(t, this.scores), teams as PlayerSlot[]);
      const byDamage = top.length === 1 ? top : this.leaders((t) => sum(t, this.damageDealt), top);
      if (byDamage.length === 1) this.endMatch(alive.get(byDamage[0]!)![0]!, top.length === 1 ? 'timeout' : 'damage', nowMs);
      else this.endMatch(-1, 'draw', nowMs);
      return;
    }
    const alive = this.bedwarsAlive;
    const top = this.leaders((s) => this.scores[s]!, alive);
    if (top.length === 1) {
      this.endMatch(top[0]!, 'timeout', nowMs);
      return;
    }
    const byDamage = this.leaders((s) => this.damageDealt[s]!, top);
    if (byDamage.length === 1) this.endMatch(byDamage[0]!, 'damage', nowMs);
    else this.endMatch(-1, 'draw', nowMs);
  }

  /** Meneurs (ex æquo) parmi les joueurs du match selon `value`. */
  private leaders(value: (s: PlayerSlot) => number, among: PlayerSlot[] = this.participants): PlayerSlot[] {
    if (among.length === 0) return [];
    const best = Math.max(...among.map(value));
    return among.filter((s) => value(s) === best);
  }

  /** Fin du temps (modes continus) : meilleur score, sinon prolongation puis départage aux dégâts. */
  private continuousTimeout(nowMs: number): void {
    const top = this.leaders((s) => this.scores[s]!);
    if (top.length === 1) {
      this.endMatch(top[0]!, 'timeout', nowMs);
      return;
    }
    const mode = this.modeConfig;
    if (this.phase === 'playing' && mode.overtime > 0) {
      this.phase = 'sudden';
      this.phaseEndsAt = nowMs + mode.overtime * 1000 * this.timeScale;
      this.broadcastState(nowMs);
      return;
    }
    const byDamage = this.leaders((s) => this.damageDealt[s]!, top);
    if (byDamage.length === 1) this.endMatch(byDamage[0]!, 'damage', nowMs);
    else this.endMatch(-1, 'draw', nowMs);
  }

  private onDamage(info: DamageInfo, killed: boolean): void {
    if (info.attacker !== null && info.attacker !== info.victim) this.damageDealt[info.attacker]! += info.damage;
    if (killed) this.lastKiller[info.victim] = info.attacker;
    const victimSocket = this.members[info.victim]?.socket;
    victimSocket?.emit('hit', {
      kind: 'taken',
      damage: info.damage,
      headshot: info.headshot,
      killed,
      from: info.from,
      at: info.at,
      weapon: info.weapon,
    });
    if (info.attacker !== null && info.attacker !== info.victim) {
      this.members[info.attacker]?.socket?.emit('hit', {
        kind: 'dealt',
        damage: info.damage,
        headshot: info.headshot,
        killed,
        from: info.from,
        at: info.at,
        weapon: info.weapon,
      });
    }
    if (killed) {
      // Bedwars : sans lit, c'est une élimination définitive.
      const final = this.modeConfig.bedwars && !this.arena.beds[info.victim];
      this.broadcast('feed', { killer: info.attacker, victim: info.victim, weapon: info.weapon, headshot: info.headshot, ...(final ? { final: true } : {}) });
    }
  }

  /** Modes à manches : la manche se termine quand il ne reste qu'un joueur debout (ou aucun). */
  private checkLastStanding(nowMs: number): void {
    const alive = this.participants.filter((s) => this.arena.players[s]!.sim.alive);
    if (alive.length > 1) return;
    if (alive.length === 0) this.endRound(-1, 'draw', nowMs);
    else this.endRound(alive[0]!, this.phase === 'sudden' ? 'suddenDeath' : 'kill', nowMs);
  }

  /** Cache-cache : un joueur est mort pendant la recherche. */
  private onHideSeekDeath(dead: PlayerSlot[], nowMs: number): void {
    const hs = this.arena.hideSeek!;
    // Chaque joueur caché trouvé rapporte 1 point au chercheur.
    for (const s of dead) {
      if (s === hs.seeker) continue;
      this.scores[hs.seeker]!++;
      this.roundPoints[hs.seeker]!++;
    }
    if (!this.arena.players[hs.seeker]!.sim.alive) this.endHideSeekRound('exhausted', nowMs);
    else if (this.arena.hidersLeft.length === 0) this.endHideSeekRound('found', nowMs);
    else this.broadcastState(nowMs);
  }

  /** `award` : le vainqueur gagne une manche (le cache-cache compte ses points lui-même). */
  private endRound(winner: PlayerSlot | -1, reason: RoundEndReason, nowMs: number, award = true): void {
    this.arena.damageEnabled = false;
    this.arena.setFrozen(true);
    this.lastRoundWinner = winner;
    this.lastRoundReason = reason;
    if (award && winner !== -1) this.scores[winner]!++;
    log.info(`Salle ${this.code} : manche ${this.round} -> ${winner === -1 ? 'personne' : `joueur ${winner}`} (${reason}) ${this.scoreLine()}`);
    if (this.modeConfig.hideSeek) {
      if (this.hideSeekMatchOver(nowMs)) return;
    } else if (winner !== -1 && this.scores[winner]! >= this.modeConfig.target) {
      this.endMatch(winner, 'score', nowMs);
      return;
    }
    this.phase = 'roundEnd';
    this.phaseEndsAt = nowMs + ROUND_END_S * 1000 * this.timeScale;
    this.broadcastState(nowMs);
  }

  private scoreLine(): string {
    return this.participants.map((s) => this.scores[s]).join('-');
  }

  private endMatch(winner: PlayerSlot | -1, reason: MatchEndReason, nowMs: number): void {
    this.phase = 'matchEnd';
    this.phaseEndsAt = 0;
    this.pausedUntil = 0;
    this.frozenUntil = 0;
    this.matchWinner = winner;
    this.matchEndReason = reason;
    this.matchWinnerTeam = this.matchTeams && winner !== -1 ? this.team[winner]! : null;
    this.arena.damageEnabled = false;
    this.arena.setFrozen(true);
    this.arena.zone = null;
    this.respawnAt = perSlot(0);
    for (const m of this.members) if (m) m.wantsRematch = false;
    log.info(`Salle ${this.code} : fin du match, vainqueur ${winner} (${reason})`);
    this.broadcastState(nowMs);
  }

  private resetToLobby(): void {
    this.phase = 'lobby';
    this.scores = perSlot(0);
    this.roundPoints = perSlot(0);
    this.round = 0;
    this.phaseEndsAt = 0;
    this.pausedUntil = 0;
    this.frozenUntil = 0;
    this.matchWinner = null;
    this.matchEndReason = null;
    this.matchWinnerTeam = null;
    this.matchTeams = false;
    this.lastRoundWinner = null;
    this.lastRoundReason = null;
    this.respawnAt = perSlot(0);
    this.eliminated = perSlot(false);
    this.participants = [];
    this.balanceTeams();
    this.arena.zone = null;
    this.arena.damageEnabled = false;
    this.arena.setFrozen(true);
    for (const m of this.members) {
      if (m) {
        m.ready = false;
        m.wantsRematch = false;
      }
    }
  }

  // ------------------------------------------------------------------ Boucle
  /** Une boucle de simulation ; `sendSnapshots` : envoyer l'instantané réseau. */
  tick(nowMs: number, sendSnapshots = true): void {
    const elapsed = Math.min(250, Math.max(0, nowMs - this.lastTick));
    this.lastTick = nowMs;

    // Expiration des reconnexions.
    for (const slot of SLOTS) {
      const m = this.members[slot];
      if (m && !m.socket && m.disconnectedAt > 0 && nowMs - m.disconnectedAt > RECONNECT_GRACE_S * 1000) {
        this.removeMember(slot, nowMs, 'timeout');
      }
    }

    const paused = this.pausedUntil > 0;
    if (!paused && this.frozenUntil > 0 && nowMs >= this.frozenUntil) {
      this.frozenUntil = 0;
      if (this.phase === 'playing' || this.phase === 'sudden') {
        if (this.arena.hunt) {
          this.arena.applyHuntStep();
        } else if (this.arena.hideSeek) {
          this.arena.applyHideSeekStep();
        } else {
          this.arena.setFrozen(false);
          this.arena.damageEnabled = true;
        }
      }
      this.broadcastState(nowMs);
    }

    if (!paused && this.frozenUntil === 0 && this.phaseEndsAt > 0 && nowMs >= this.phaseEndsAt) {
      this.onPhaseTimeout(nowMs);
    }

    const dead = this.arena.tick(nowMs, elapsed);
    const fighting = this.phase === 'playing' || this.phase === 'sudden';
    const continuous = this.modeConfig.kind === 'continuous';
    if (dead.length > 0 && fighting && this.modeConfig.kind !== 'turns') {
      if (continuous) {
        for (const slot of dead) if (this.inMatch && this.phase !== 'roundEnd') this.onContinuousDeath(slot, nowMs);
      } else if (this.arena.hideSeek) {
        this.onHideSeekDeath(dead, nowMs);
      } else {
        this.checkLastStanding(nowMs);
      }
    }

    // Modes continus : réapparitions et zone (hors pause et gel).
    const running = (this.phase === 'playing' || this.phase === 'sudden') && !paused && this.frozenUntil === 0;
    if (running) this.updateHints(nowMs);
    if (continuous && running) {
      for (const slot of this.participants) {
        if (this.respawnAt[slot]! > 0 && nowMs >= this.respawnAt[slot]!) {
          this.respawnAt[slot] = 0;
          this.arena.respawn(slot);
        }
      }
      if (this.modeConfig.zone) this.updateZone(nowMs, elapsed);
    }

    if (!sendSnapshots) return;
    for (const slot of SLOTS) {
      const sock = this.members[slot]?.socket;
      if (sock) {
        const snap = this.arena.snapshot(slot, nowMs);
        snap.ra = this.respawnAt[slot]!;
        sock.emit('snap', snap);
      }
    }
  }

  private onPhaseTimeout(nowMs: number): void {
    switch (this.phase) {
      case 'countdown':
        if (this.arena.hunt) {
          // Chasse : le premier tour commence (la proie se cache).
          this.phase = 'playing';
          this.arena.setHuntTurn(0, this.huntShooter(0));
          this.phaseEndsAt = nowMs + HUNT.hideTime * 1000 * this.timeScale;
          this.broadcastState(nowMs);
          break;
        }
        if (this.arena.hideSeek) {
          // Cache-cache : les joueurs cachés ont 20 s pour se cacher, le chercheur a les yeux bandés.
          this.phase = 'playing';
          this.arena.setHideSeekStep('hide', nowMs);
          this.phaseEndsAt = nowMs + HIDESEEK.hideTime * 1000 * this.timeScale;
          this.broadcastState(nowMs);
          break;
        }
        this.phase = 'playing';
        this.phaseEndsAt = nowMs + this.modeConfig.duration * 1000 * this.timeScale;
        this.arena.setFrozen(false);
        this.arena.damageEnabled = true;
        if (this.modeConfig.zone) this.moveZone(nowMs);
        this.broadcastState(nowMs);
        break;
      case 'playing':
        if (this.arena.hunt) {
          this.huntTimeout(nowMs);
          break;
        }
        if (this.arena.hideSeek) {
          this.hideSeekTimeout(nowMs);
          break;
        }
        if (this.modeConfig.bedwars) {
          this.bedwarsBedsGone(nowMs);
          break;
        }
        if (this.modeConfig.kind === 'continuous') {
          this.continuousTimeout(nowMs);
          break;
        }
        if (this.modeConfig.overtime > 0) {
          this.phase = 'sudden';
          this.phaseEndsAt = nowMs + this.modeConfig.overtime * 1000 * this.timeScale;
          this.arena.oneHitKill = true;
          this.broadcastState(nowMs);
          break;
        }
        this.roundTimeout(nowMs);
        break;
      case 'sudden':
        if (this.modeConfig.bedwars) this.bedwarsTimeout(nowMs);
        else if (this.modeConfig.kind === 'continuous') this.continuousTimeout(nowMs);
        else this.roundTimeout(nowMs);
        break;
      case 'roundEnd':
        this.startRound(nowMs);
        break;
      default:
        this.phaseEndsAt = 0;
    }
  }

  /** Fin du temps d'une manche : le survivant avec le plus de vie l'emporte (égalité : personne). */
  private roundTimeout(nowMs: number): void {
    const alive = this.participants.filter((s) => this.arena.players[s]!.sim.alive);
    const top = this.leaders((s) => this.arena.players[s]!.hp, alive);
    if (top.length === 1) this.endRound(top[0]!, 'timeout', nowMs);
    else this.endRound(-1, 'draw', nowMs);
  }

  // ------------------------------------------------------------------ Diffusion
  stateFor(slot: PlayerSlot, nowMs: number): RoomStateDTO {
    const lobby = (s: PlayerSlot): LobbyPlayer | null => {
      const m = this.members[s];
      return m ? { slot: s, name: m.name, ready: m.ready, connected: m.socket !== null, wantsRematch: m.wantsRematch, cls: m.cls } : null;
    };
    return {
      code: this.code,
      mapId: this.mapId,
      phase: this.phase,
      you: slot,
      players: SLOTS.map(lobby),
      scores: this.scores.slice(),
      participants: this.participants.slice(),
      roundPoints: this.roundPoints.slice(),
      round: this.round,
      mode: this.mode,
      target: this.modeConfig.target,
      phaseEndsAt: this.phaseEndsAt,
      pausedUntil: this.pausedUntil,
      frozenUntil: this.frozenUntil,
      lastRoundWinner: this.lastRoundWinner,
      lastRoundReason: this.lastRoundReason,
      matchWinner: this.matchWinner,
      matchEndReason: this.matchEndReason,
      eliminated: SLOTS.filter((s) => this.eliminated[s]),
      teams: this.inMatch || this.phase === 'matchEnd' ? this.matchTeams : this.teamsOn,
      team: SLOTS.map((s) => (this.members[s] ? this.team[s]! : -1)),
      matchWinnerTeam: this.matchWinnerTeam,
      serverTime: nowMs,
    };
  }

  broadcastState(nowMs: number): void {
    for (const slot of SLOTS) {
      this.members[slot]?.socket?.emit('room:state', this.stateFor(slot, nowMs));
    }
  }

  private sendTo<E extends keyof ServerToClientEvents>(
    slot: PlayerSlot,
    ev: E,
    ...args: Parameters<ServerToClientEvents[E]>
  ): void {
    this.members[slot]?.socket?.emit(ev, ...args);
  }

  private broadcast<E extends keyof ServerToClientEvents>(ev: E, ...args: Parameters<ServerToClientEvents[E]>): void {
    for (const m of this.members) m?.socket?.emit(ev, ...args);
  }

  /** Accès en lecture pour les tests et la supervision. */
  get debugArena(): Arena {
    return this.arena;
  }

  /** Vie de chaque emplacement. */
  get healthOf(): number[] {
    return this.arena.players.map((p) => p.hp);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.arena.dispose();
  }
}
