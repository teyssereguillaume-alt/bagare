/**
 * Salle privée : gestion des membres, du lobby, des manches, du score, des
 * déconnexions et de la revanche. La simulation est déléguée à Arena.
 */
import { COUNTDOWN_S, RECONNECT_GRACE_S, RESUME_DELAY_S, ROUND_END_S } from '@shared/constants/game';
import { DEFAULT_CLASS, getClass, isClassId, type ClassId } from '@shared/constants/classes';
import { HIDESEEK } from '@shared/constants/hideseek';
import { HUNT, HUNT_PART_NAMES } from '@shared/constants/hunt';
import { DEFAULT_MODE, ZONE, getMode, gunGameWeapon, isModeId, type ModeConfig, type ModeId } from '@shared/constants/modes';
import type { Vec3 } from '@shared/sim/hitbox';
import { getMap, isMapId, mapForMode } from '@shared/maps';
import type {
  InputCmd,
  LobbyPlayer,
  MatchEndReason,
  PlayerSlot,
  RoomPhase,
  RoomStateDTO,
  RoundEndReason,
  ServerToClientEvents,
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

const OTHER: Record<PlayerSlot, PlayerSlot> = { 0: 1, 1: 0 };

export class Room {
  readonly members: [Member | null, Member | null] = [null, null];
  phase: RoomPhase = 'lobby';
  scores: [number, number] = [0, 0];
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
  /** Dégâts infligés à l'adversaire pendant le match (départage). */
  damageDealt: [number, number] = [0, 0];
  /** Modes continus : heure de réapparition de chaque joueur (0 : vivant). */
  respawnAt: [number, number] = [0, 0];
  /** Auteur de la dernière élimination de chaque joueur (null : chute, auto-élimination). */
  private lastKiller: [PlayerSlot | null, PlayerSlot | null] = [null, null];
  /** Roi de la colline : emplacements de la zone et temps passé seul dedans (ms). */
  private zoneSpots: Vec3[] = [];
  private zoneIndex = 0;
  private zoneHold: [number, number] = [0, 0];
  /** Tirage de l'ordre des zones (remplaçable dans les tests). */
  zoneRandom: () => number = Math.random;
  /** Chasse : premier chasseur du match (tiré au sort, remplaçable dans les tests). */
  private huntFirst: PlayerSlot = 0;
  huntRandom: () => number = Math.random;
  /** Cache-cache : premier chercheur du match (tiré au sort, remplaçable dans les tests). */
  private seekFirst: PlayerSlot = 0;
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

  /**
   * Choix du mode de jeu dans le salon (par l'un ou l'autre joueur). Comme pour
   * l'arène, les deux joueurs repassent « pas prêt ».
   */
  setMode(slot: PlayerSlot, mode: string, nowMs: number): boolean {
    const m = this.members[slot];
    if (!m || this.phase !== 'lobby' || !isModeId(mode)) return false;
    this.lastActivity = nowMs;
    if (mode === this.mode) return true;
    this.mode = mode;
    // Le mode Chasse se joue sur un terrain dédié (habillé comme l'arène choisie).
    if (mapForMode(this.currentMapId, mode).id !== this.arena.map.id) {
      this.arena.dispose();
      this.arena = this.createArena();
    }
    for (const mm of this.members) if (mm) mm.ready = false;
    if (this.members[OTHER[slot]]) this.sendTo(OTHER[slot], 'notice', { message: `${m.name} a choisi le mode « ${getMode(mode).name} ».` });
    log.info(`Salle ${this.code} : mode ${mode}`);
    this.broadcastState(nowMs);
    return true;
  }

  private createArena(): Arena {
    return new Arena(mapForMode(this.currentMapId, this.mode), {
      shot: (ev) => this.sendTo(OTHER[ev.shooter], 'shot', ev),
      damage: (info, killed) => this.onDamage(info, killed),
      explosion: (ev) => this.broadcast('explosion', ev),
      ability: (ev) => this.broadcast('ability', ev),
      ping: (to, ev) => this.sendTo(to, 'ping', ev),
      pickup: (ev) => this.broadcast('pickup', ev),
      huntShot: (r) => this.onHuntShot(r, this.lastTick),
      flash: (ev) => this.broadcast('flash', ev),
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
   * Choix de l'arène dans le salon (par l'un ou l'autre joueur). Les deux
   * joueurs repassent « pas prêt » pour éviter de lancer une carte par surprise.
   */
  setMap(slot: PlayerSlot, mapId: string, nowMs: number): boolean {
    const m = this.members[slot];
    if (!m || this.phase !== 'lobby' || !isMapId(mapId)) return false;
    this.lastActivity = nowMs;
    if (mapId === this.currentMapId) return true;
    this.arena.dispose();
    this.currentMapId = mapId;
    this.arena = this.createArena();
    for (const mm of this.members) if (mm) mm.ready = false;
    const other = this.members[OTHER[slot]];
    if (other) this.sendTo(OTHER[slot], 'notice', { message: `${m.name} a choisi l'arène « ${getMap(mapId).name} ».` });
    log.info(`Salle ${this.code} : arène ${mapId}`);
    this.broadcastState(nowMs);
    return true;
  }

  // ------------------------------------------------------------------ Membres
  get memberCount(): number {
    return (this.members[0] ? 1 : 0) + (this.members[1] ? 1 : 0);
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
    if (this.members[0]?.sessionToken === sessionToken) return 0;
    if (this.members[1]?.sessionToken === sessionToken) return 1;
    return null;
  }

  canJoin(): 'ok' | 'ROOM_FULL' | 'MATCH_IN_PROGRESS' {
    if (this.memberCount >= 2) return 'ROOM_FULL';
    if (this.inMatch) return 'MATCH_IN_PROGRESS';
    return 'ok';
  }

  addMember(sessionToken: string, name: string, socket: MemberSocket, nowMs: number): PlayerSlot {
    const slot: PlayerSlot = this.members[0] === null ? 0 : 1;
    this.members[slot] = { sessionToken, name, socket, ready: false, wantsRematch: false, disconnectedAt: 0, cls: DEFAULT_CLASS };
    this.lastActivity = nowMs;
    if (this.phase === 'matchEnd') this.resetToLobby();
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
    const other = this.members[OTHER[slot]];
    if (this.inMatch || this.pausedUntil > 0) {
      this.pausedUntil = 0;
      if (other) {
        this.endMatch(OTHER[slot], 'forfeit', nowMs);
        this.sendTo(OTHER[slot], 'notice', {
          message: reason === 'leave' ? `${m.name} a quitté la partie.` : `${m.name} ne s'est pas reconnecté.`,
        });
      } else {
        this.resetToLobby();
      }
    } else {
      if (this.phase === 'matchEnd') {
        for (const mm of this.members) if (mm) mm.wantsRematch = false;
        if (other) this.sendTo(OTHER[slot], 'notice', { message: `${m.name} a quitté la salle.` });
      }
      for (const mm of this.members) if (mm) mm.ready = false;
    }
    this.broadcastState(nowMs);
  }

  /** La connexion d'un membre est perdue (il peut revenir). */
  onDisconnect(slot: PlayerSlot, nowMs: number): void {
    const m = this.members[slot];
    if (!m) return;
    m.socket = null;
    m.disconnectedAt = nowMs;
    m.ready = false;
    log.info(`Salle ${this.code} : ${m.name} déconnecté`);
    if (this.inMatch && this.pausedUntil === 0) {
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
    this.arena.players[slot].clearQueue();
    this.arena.players[slot].lastQueuedSeq = -1;
    if (this.pausedUntil > 0 && this.members[0]?.socket && this.members[1]?.socket) {
      this.pausedUntil = 0;
      this.frozenUntil = nowMs + RESUME_DELAY_S * 1000 * this.timeScale;
      if (this.phaseEndsAt > 0) this.phaseEndsAt = this.frozenUntil + this.pausedRemaining;
      // Les autres échéances (réapparitions, zone) sont décalées de la durée de la pause.
      const shift = this.frozenUntil - this.pausedAt;
      for (const i of [0, 1] as const) if (this.respawnAt[i] > 0) this.respawnAt[i] += shift;
      const zone = this.arena.zone;
      if (zone) zone.next += shift;
      this.arena.shiftHideSeek(shift);
    }
    this.broadcastState(nowMs);
  }

  /** Remplace la socket d'un membre connecté (connexion multiple). */
  replaceSocket(slot: PlayerSlot, socket: MemberSocket, nowMs: number): void {
    const m = this.members[slot];
    if (!m) return;
    m.socket = socket;
    this.arena.players[slot].clearQueue();
    this.arena.players[slot].lastQueuedSeq = -1;
    this.broadcastState(nowMs);
  }

  setReady(slot: PlayerSlot, ready: boolean, nowMs: number): void {
    const m = this.members[slot];
    if (!m || this.phase !== 'lobby') return;
    m.ready = ready;
    this.lastActivity = nowMs;
    if (this.members[0]?.ready && this.members[1]?.ready && this.connectedCount === 2) {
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
    const a = this.members[0];
    const b = this.members[1];
    if (a?.wantsRematch && b?.wantsRematch && a.socket && b.socket) {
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
    const other = this.members[OTHER[slot]];
    if (other) this.sendTo(OTHER[slot], 'notice', { message: `${m.name} est revenu au salon pour choisir une arène.` });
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
    this.scores = [0, 0];
    this.round = 0;
    this.matchWinner = null;
    this.matchEndReason = null;
    this.lastRoundWinner = null;
    this.lastRoundReason = null;
    this.damageDealt = [0, 0];
    this.respawnAt = [0, 0];
    this.lastKiller = [null, null];
    for (const m of this.members) {
      if (m) {
        m.ready = false;
        m.wantsRematch = false;
      }
    }
    const mode = this.modeConfig;
    this.arena.mode = mode;
    this.arena.timeScale = this.timeScale;
    this.arena.resetForMatch();
    for (const slot of [0, 1] as const) this.arena.players[slot].cls = this.members[slot]?.cls ?? DEFAULT_CLASS;
    this.prepareZones();
    if (mode.hunt) this.huntFirst = this.huntRandom() < 0.5 ? 0 : 1;
    if (mode.hideSeek) this.seekFirst = this.seekRandom() < 0.5 ? 0 : 1;
    log.info(`Salle ${this.code} : début du match (${mode.name})`);
    this.startRound(nowMs);
  }

  private startRound(nowMs: number): void {
    this.round++;
    const pairs = this.arena.map.spawns.length;
    this.arena.resetForRound((this.round - 1) % pairs, this.round % 2 === 0);
    if (this.modeConfig.hunt) this.arena.setHuntTurn(0, this.huntFirst);
    if (this.modeConfig.hideSeek) this.arena.setHideSeekRound(this.seekerOf(this.round), nowMs);
    this.arena.damageEnabled = false;
    this.arena.setFrozen(true);
    this.phase = 'countdown';
    this.phaseEndsAt = nowMs + COUNTDOWN_S * 1000 * this.timeScale;
    this.frozenUntil = 0;
    this.respawnAt = [0, 0];
    this.zoneHold = [0, 0];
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
    this.zoneHold = [0, 0];
  }

  /** Points de zone : 1 par seconde passée seul dans la zone (vivant). */
  private updateZone(nowMs: number, elapsed: number): void {
    const zone = this.arena.zone;
    if (!zone) return;
    if (nowMs >= zone.next) this.moveZone(nowMs);
    const holder = this.arena.zoneHolder();
    const period = (1000 * this.timeScale) / ZONE.pointsPerSecond;
    for (const i of [0, 1] as const) {
      if (holder !== i) {
        this.zoneHold[i] = 0;
        continue;
      }
      this.zoneHold[i] += elapsed;
      while (this.zoneHold[i] >= period && this.phase !== 'matchEnd') {
        this.zoneHold[i] -= period;
        this.addScore(i, nowMs);
      }
    }
  }

  // ------------------------------------------------------------------ Cache-cache
  /** Chercheur d'une manche (à partir de 1) : les rôles s'échangent à chaque manche. */
  private seekerOf(round: number): PlayerSlot {
    return round % 2 === 1 ? this.seekFirst : OTHER[this.seekFirst];
  }

  /** Fin de l'étape en cours : la recherche commence, ou le joueur caché a tenu 3 minutes. */
  private hideSeekTimeout(nowMs: number): void {
    const hs = this.arena.hideSeek!;
    if (hs.step === 'hide') {
      this.arena.setHideSeekStep('seek', nowMs);
      this.phaseEndsAt = nowMs + HIDESEEK.seekTime * 1000 * this.timeScale;
      this.broadcastState(nowMs);
    } else {
      this.endRound(OTHER[hs.seeker], 'escaped', nowMs);
    }
  }

  /** Indices : toutes les 20 s de recherche, une onde indique au chercheur la direction du joueur caché. */
  private updateHints(nowMs: number): void {
    const hs = this.arena.hideSeek;
    if (!hs || hs.step !== 'seek' || hs.nextHint <= 0 || nowMs < hs.nextHint) return;
    const h = this.arena.players[OTHER[hs.seeker]].sim;
    const sk = this.arena.players[hs.seeker].sim;
    if (!h.alive) return;
    hs.hints++;
    // Prochain indice 20 s plus tard (sans rattrapage si le serveur a pris du retard).
    hs.nextHint = nowMs + HIDESEEK.hintEvery * 1000 * this.timeScale;
    // Seule la direction est envoyée au chercheur : ni la position, ni la distance.
    const dir = Math.round(Math.atan2(-(h.x - sk.x), -(h.z - sk.z)) * 1000) / 1000;
    this.sendTo(hs.seeker, 'hint', { n: hs.hints, dir });
    this.sendTo(OTHER[hs.seeker], 'hint', { n: hs.hints, dir: null });
  }

  /**
   * Victoire au cache-cache. Pour l'équité, chacun cherche autant de fois que
   * l'autre : la victoire se décide après une paire de manches, sauf si le
   * premier chercheur ne peut plus être rattrapé.
   */
  private hideSeekMatchOver(nowMs: number): boolean {
    const target = this.modeConfig.target;
    const [a, b] = this.scores;
    const lead: PlayerSlot = a > b ? 0 : 1;
    const top = Math.max(a, b);
    const diff = Math.abs(a - b);
    if (this.round % 2 === 1) {
      if (top >= target && diff >= 2) {
        this.endMatch(lead, 'score', nowMs);
        return true;
      }
    } else if (top >= target && diff > 0) {
      this.endMatch(lead, 'score', nowMs);
      return true;
    }
    if (this.round >= HIDESEEK.maxRounds) {
      if (diff > 0) this.endMatch(lead, 'timeout', nowMs);
      else this.endMatch(-1, 'draw', nowMs);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ Chasse
  private huntShooter(turn: number): PlayerSlot {
    return turn % 2 === 0 ? this.huntFirst : OTHER[this.huntFirst];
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
    this.scores[r.shooter] += r.points;
    if (r.points > 0) this.damageDealt[r.shooter] += r.points;
    this.broadcast('hunt', { turn: h.turn, shooter: r.shooter, part: r.part, points: r.points, at: r.at, timeout });
    log.info(
      `Salle ${this.code} : tour ${h.turn + 1}, joueur ${r.shooter} ${timeout ? 'n’a pas tiré' : r.part ? `touche ${HUNT_PART_NAMES[r.part]} (+${r.points})` : 'manque'} ${this.scores.join('-')}`,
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
    const second = OTHER[first];
    const sf = this.scores[first];
    const ss = this.scores[second];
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
    this.scores[slot]++;
    const mode = this.modeConfig;
    if (mode.weaponOrder.length > 0) {
      const w = gunGameWeapon(mode, this.scores[slot]);
      if (w !== this.arena.players[slot].sim.lockedWeapon) this.arena.setLockedWeapon(slot, w);
    }
    if (this.scores[slot] >= mode.target || this.phase === 'sudden') {
      this.endMatch(slot, 'score', nowMs);
      return;
    }
    this.broadcastState(nowMs);
  }

  /** Mort d'un joueur en mode continu : point à l'adversaire et réapparition programmée. */
  private onContinuousDeath(victim: PlayerSlot, nowMs: number): void {
    const mode = this.modeConfig;
    this.respawnAt[victim] = nowMs + mode.respawn * 1000 * this.timeScale;
    const killer = this.lastKiller[victim];
    this.lastKiller[victim] = null;
    // Roi de la colline : les éliminations ne rapportent pas de points.
    if (killer !== null && killer !== victim && !mode.zone) this.addScore(killer, nowMs);
    else this.broadcastState(nowMs);
  }

  /** Fin du temps (modes continus) : meilleur score, sinon prolongation puis départage. */
  private continuousTimeout(nowMs: number): void {
    const [a, b] = this.scores;
    if (a !== b) {
      this.endMatch(a > b ? 0 : 1, 'timeout', nowMs);
      return;
    }
    const mode = this.modeConfig;
    if (this.phase === 'playing' && mode.overtime > 0) {
      this.phase = 'sudden';
      this.phaseEndsAt = nowMs + mode.overtime * 1000 * this.timeScale;
      this.broadcastState(nowMs);
      return;
    }
    const [da, db] = this.damageDealt;
    if (da !== db) this.endMatch(da > db ? 0 : 1, 'damage', nowMs);
    else this.endMatch(-1, 'draw', nowMs);
  }

  private onDamage(info: DamageInfo, killed: boolean): void {
    if (info.attacker !== null && info.attacker !== info.victim) this.damageDealt[info.attacker] += info.damage;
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
      this.broadcast('feed', { killer: info.attacker, victim: info.victim, weapon: info.weapon, headshot: info.headshot });
    }
  }

  private endRound(winner: PlayerSlot | -1, reason: RoundEndReason, nowMs: number): void {
    this.arena.damageEnabled = false;
    this.arena.setFrozen(true);
    this.lastRoundWinner = winner;
    this.lastRoundReason = reason;
    if (winner !== -1) this.scores[winner]++;
    log.info(`Salle ${this.code} : manche ${this.round} -> ${winner === -1 ? 'égalité' : `joueur ${winner}`} (${reason}) ${this.scores.join('-')}`);
    if (this.modeConfig.hideSeek) {
      if (this.hideSeekMatchOver(nowMs)) return;
    } else if (winner !== -1 && this.scores[winner] >= this.modeConfig.target) {
      this.endMatch(winner, 'score', nowMs);
      return;
    }
    this.phase = 'roundEnd';
    this.phaseEndsAt = nowMs + ROUND_END_S * 1000 * this.timeScale;
    this.broadcastState(nowMs);
  }

  private endMatch(winner: PlayerSlot | -1, reason: MatchEndReason, nowMs: number): void {
    this.phase = 'matchEnd';
    this.phaseEndsAt = 0;
    this.pausedUntil = 0;
    this.frozenUntil = 0;
    this.matchWinner = winner;
    this.matchEndReason = reason;
    this.arena.damageEnabled = false;
    this.arena.setFrozen(true);
    this.arena.zone = null;
    this.respawnAt = [0, 0];
    for (const m of this.members) if (m) m.wantsRematch = false;
    log.info(`Salle ${this.code} : fin du match, vainqueur ${winner} (${reason})`);
    this.broadcastState(nowMs);
  }

  private resetToLobby(): void {
    this.phase = 'lobby';
    this.scores = [0, 0];
    this.round = 0;
    this.phaseEndsAt = 0;
    this.pausedUntil = 0;
    this.frozenUntil = 0;
    this.matchWinner = null;
    this.matchEndReason = null;
    this.lastRoundWinner = null;
    this.lastRoundReason = null;
    this.respawnAt = [0, 0];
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
    for (const slot of [0, 1] as const) {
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
      } else {
        const [p0, p1] = this.arena.players;
        const hs = this.arena.hideSeek;
        if (hs) {
          // Cache-cache : le joueur caché touché à mort est trouvé ; le chercheur à court de vie a perdu.
          const hider = OTHER[hs.seeker];
          if (!this.arena.players[hider].sim.alive) this.endRound(hs.seeker, 'found', nowMs);
          else this.endRound(hider, 'exhausted', nowMs);
        } else if (!p0.sim.alive && !p1.sim.alive) this.endRound(-1, 'draw', nowMs);
        else {
          const loser = dead[0]!;
          const winner = OTHER[loser];
          this.endRound(winner, this.phase === 'sudden' ? 'suddenDeath' : 'kill', nowMs);
        }
      }
    }

    // Modes continus : réapparitions et zone (hors pause et gel).
    const running = (this.phase === 'playing' || this.phase === 'sudden') && !paused && this.frozenUntil === 0;
    if (running) this.updateHints(nowMs);
    if (continuous && running) {
      for (const slot of [0, 1] as const) {
        if (this.respawnAt[slot] > 0 && nowMs >= this.respawnAt[slot]) {
          this.respawnAt[slot] = 0;
          this.arena.respawn(slot);
        }
      }
      if (this.modeConfig.zone) this.updateZone(nowMs, elapsed);
    }

    if (!sendSnapshots) return;
    for (const slot of [0, 1] as const) {
      const sock = this.members[slot]?.socket;
      if (sock) {
        const snap = this.arena.snapshot(slot, nowMs);
        snap.ra = this.respawnAt[slot];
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
          // Cache-cache : le joueur caché a 20 s pour se cacher, le chercheur a les yeux bandés.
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
        if (this.modeConfig.kind === 'continuous') this.continuousTimeout(nowMs);
        else this.roundTimeout(nowMs);
        break;
      case 'roundEnd':
        this.startRound(nowMs);
        break;
      default:
        this.phaseEndsAt = 0;
    }
  }

  /** Fin du temps d'une manche : le joueur avec le plus de vie l'emporte. */
  private roundTimeout(nowMs: number): void {
    const [a, b] = this.arena.players;
    if (a.hp === b.hp) this.endRound(-1, 'draw', nowMs);
    else this.endRound(a.hp > b.hp ? 0 : 1, 'timeout', nowMs);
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
      players: [lobby(0), lobby(1)],
      scores: [this.scores[0], this.scores[1]],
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
      serverTime: nowMs,
    };
  }

  broadcastState(nowMs: number): void {
    for (const slot of [0, 1] as const) {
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

  get healthOf(): [number, number] {
    return [this.arena.players[0].hp, this.arena.players[1].hp];
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.arena.dispose();
  }
}
