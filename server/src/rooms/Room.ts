/**
 * Salle privée : gestion des membres, du lobby, des manches, du score, des
 * déconnexions et de la revanche. La simulation est déléguée à Arena.
 */
import {
  COUNTDOWN_S,
  RECONNECT_GRACE_S,
  RESUME_DELAY_S,
  ROUND_DURATION_S,
  ROUND_END_S,
  ROUNDS_TO_WIN,
  SUDDEN_DEATH_S,
} from '@shared/constants/game';
import { getMap, isMapId } from '@shared/maps';
import type {
  InputCmd,
  LobbyPlayer,
  PlayerSlot,
  RoomPhase,
  RoomStateDTO,
  RoundEndReason,
  ServerToClientEvents,
} from '@shared/types/protocol';
import { Arena, type DamageInfo } from '../game/Arena';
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
  matchWinner: PlayerSlot | null = null;
  matchEndReason: 'score' | 'forfeit' | null = null;
  lastActivity: number;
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

  private createArena(): Arena {
    return new Arena(getMap(this.currentMapId), {
      shot: (ev) => this.sendTo(OTHER[ev.shooter], 'shot', ev),
      damage: (info, killed) => this.onDamage(info, killed),
      explosion: (ev) => this.broadcast('explosion', ev),
    });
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
    this.members[slot] = { sessionToken, name, socket, ready: false, wantsRematch: false, disconnectedAt: 0 };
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
    for (const m of this.members) {
      if (m) {
        m.ready = false;
        m.wantsRematch = false;
      }
    }
    log.info(`Salle ${this.code} : début du match`);
    this.startRound(nowMs);
  }

  private startRound(nowMs: number): void {
    this.round++;
    const pairs = this.arena.map.spawns.length;
    this.arena.resetForRound((this.round - 1) % pairs, this.round % 2 === 0);
    this.arena.damageEnabled = false;
    this.arena.setFrozen(true);
    this.phase = 'countdown';
    this.phaseEndsAt = nowMs + COUNTDOWN_S * 1000 * this.timeScale;
    this.frozenUntil = 0;
    this.broadcastState(nowMs);
  }

  private onDamage(info: DamageInfo, killed: boolean): void {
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
    this.arena.oneHitKill = false;
    this.lastRoundWinner = winner;
    this.lastRoundReason = reason;
    if (winner !== -1) this.scores[winner]++;
    log.info(`Salle ${this.code} : manche ${this.round} -> ${winner === -1 ? 'égalité' : `joueur ${winner}`} (${reason}) ${this.scores.join('-')}`);
    if (winner !== -1 && this.scores[winner] >= ROUNDS_TO_WIN) {
      this.endMatch(winner, 'score', nowMs);
      return;
    }
    this.phase = 'roundEnd';
    this.phaseEndsAt = nowMs + ROUND_END_S * 1000 * this.timeScale;
    this.broadcastState(nowMs);
  }

  private endMatch(winner: PlayerSlot, reason: 'score' | 'forfeit', nowMs: number): void {
    this.phase = 'matchEnd';
    this.phaseEndsAt = 0;
    this.pausedUntil = 0;
    this.frozenUntil = 0;
    this.matchWinner = winner;
    this.matchEndReason = reason;
    this.arena.damageEnabled = false;
    this.arena.setFrozen(true);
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
        this.arena.setFrozen(false);
        this.arena.damageEnabled = true;
      }
      this.broadcastState(nowMs);
    }

    if (!paused && this.frozenUntil === 0 && this.phaseEndsAt > 0 && nowMs >= this.phaseEndsAt) {
      this.onPhaseTimeout(nowMs);
    }

    const dead = this.arena.tick(nowMs, elapsed);
    if (dead.length > 0 && (this.phase === 'playing' || this.phase === 'sudden')) {
      const [p0, p1] = this.arena.players;
      if (!p0.sim.alive && !p1.sim.alive) this.endRound(-1, 'draw', nowMs);
      else {
        const loser = dead[0]!;
        const winner = OTHER[loser];
        this.endRound(winner, this.phase === 'sudden' ? 'suddenDeath' : 'kill', nowMs);
      }
    }

    if (!sendSnapshots) return;
    for (const slot of [0, 1] as const) {
      const sock = this.members[slot]?.socket;
      if (sock) sock.emit('snap', this.arena.snapshot(slot, nowMs));
    }
  }

  private onPhaseTimeout(nowMs: number): void {
    switch (this.phase) {
      case 'countdown':
        this.phase = 'playing';
        this.phaseEndsAt = nowMs + ROUND_DURATION_S * 1000 * this.timeScale;
        this.arena.setFrozen(false);
        this.arena.damageEnabled = true;
        this.broadcastState(nowMs);
        break;
      case 'playing':
        this.phase = 'sudden';
        this.phaseEndsAt = nowMs + SUDDEN_DEATH_S * 1000 * this.timeScale;
        this.arena.oneHitKill = true;
        this.broadcastState(nowMs);
        break;
      case 'sudden': {
        const [a, b] = this.arena.players;
        if (a.hp === b.hp) this.endRound(-1, 'draw', nowMs);
        else this.endRound(a.hp > b.hp ? 0 : 1, 'timeout', nowMs);
        break;
      }
      case 'roundEnd':
        this.startRound(nowMs);
        break;
      default:
        this.phaseEndsAt = 0;
    }
  }

  // ------------------------------------------------------------------ Diffusion
  stateFor(slot: PlayerSlot, nowMs: number): RoomStateDTO {
    const lobby = (s: PlayerSlot): LobbyPlayer | null => {
      const m = this.members[s];
      return m ? { slot: s, name: m.name, ready: m.ready, connected: m.socket !== null, wantsRematch: m.wantsRematch } : null;
    };
    return {
      code: this.code,
      mapId: this.mapId,
      phase: this.phase,
      you: slot,
      players: [lobby(0), lobby(1)],
      scores: [this.scores[0], this.scores[1]],
      round: this.round,
      roundsToWin: ROUNDS_TO_WIN,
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
