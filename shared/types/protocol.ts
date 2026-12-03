/**
 * Contrat réseau entre le client et le serveur (Socket.IO).
 * Le client n'envoie JAMAIS d'identifiant de joueur : son identité est
 * déterminée par le serveur à partir de la connexion et du jeton de session.
 */
import type { SimState } from '../sim/state';

export type PlayerSlot = 0 | 1;

export type RoomPhase =
  | 'lobby' // attente des joueurs / des « prêt »
  | 'countdown' // compte à rebours de début de manche
  | 'playing' // manche en cours (temps réglementaire)
  | 'sudden' // mort subite
  | 'roundEnd' // résultat de la manche
  | 'matchEnd'; // fin du match (victoire / défaite, revanche)

/** Bits du champ `k` des entrées. */
export const KEY = {
  forward: 1,
  back: 2,
  left: 4,
  right: 8,
  jump: 16,
  sprint: 32,
  fire: 64,
  aim: 128,
  reload: 256,
} as const;
export const KEY_MASK = 511;

/** Commande d'entrée produite à chaque pas de simulation (60 Hz). */
export interface InputCmd {
  /** Numéro de séquence croissant. */
  s: number;
  /** Touches enfoncées (bits KEY). */
  k: number;
  /** Lacet (radians). */
  y: number;
  /** Tangage (radians). */
  p: number;
  /** Emplacement d'arme souhaité (0-4). */
  w: number;
  /** Temps serveur estimé de l'image affichée (compensation de latence), uniquement lors d'un tir. */
  rt?: number;
}

export interface LobbyPlayer {
  slot: PlayerSlot;
  name: string;
  ready: boolean;
  connected: boolean;
  wantsRematch: boolean;
}

export interface RoomStateDTO {
  code: string;
  mapId: string;
  phase: RoomPhase;
  /** Emplacement du destinataire. */
  you: PlayerSlot;
  players: [LobbyPlayer | null, LobbyPlayer | null];
  scores: [number, number];
  round: number;
  roundsToWin: number;
  /** Heure serveur (ms) de fin de la phase courante, 0 si indéfinie. */
  phaseEndsAt: number;
  /** Partie en pause (adversaire déconnecté) : heure limite de reconnexion. */
  pausedUntil: number;
  /** Les joueurs sont gelés jusqu'à cette heure serveur (reprise). */
  frozenUntil: number;
  lastRoundWinner: PlayerSlot | -1 | null;
  lastRoundReason: RoundEndReason | null;
  matchWinner: PlayerSlot | null;
  matchEndReason: 'score' | 'forfeit' | null;
  serverTime: number;
}

export type RoundEndReason = 'kill' | 'suicide' | 'timeout' | 'suddenDeath' | 'draw' | 'forfeit';

/** État public d'un joueur dans un instantané. */
export interface PlayerSnap {
  i: PlayerSlot;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  w: number;
  /** Indicateurs (bits SNAP_FLAG). */
  f: number;
  /** Vitesse horizontale (animation). */
  v: number;
}

export const SNAP_FLAG = {
  alive: 1,
  grounded: 2,
  aiming: 4,
  reloading: 8,
  sprinting: 16,
  switching: 32,
} as const;

export interface ProjectileSnap {
  id: number;
  o: PlayerSlot;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface Snapshot {
  t: number;
  players: PlayerSnap[];
  pr: ProjectileSnap[];
  /** État complet du destinataire pour la réconciliation. */
  me: SimState | null;
  /** Dernière entrée traitée par le serveur pour le destinataire. */
  ack: number;
  hp: number;
}

/** Tir d'un joueur, diffusé à l'adversaire pour les effets visuels. */
export interface ShotEvent {
  shooter: PlayerSlot;
  weapon: number;
  origin: [number, number, number];
  /** Points d'impact (un par plomb). */
  ends: [number, number, number][];
  /** Indique pour chaque plomb s'il a touché un joueur. */
  hits: boolean[];
}

export interface HitEvent {
  /** 'dealt' : vous avez touché ; 'taken' : vous avez été touché. */
  kind: 'dealt' | 'taken';
  damage: number;
  headshot: boolean;
  killed: boolean;
  /** Position de la source des dégâts (indicateur de direction). */
  from: [number, number, number];
  /** Point d'impact sur la cible. */
  at: [number, number, number];
  weapon: number;
}

export interface ExplosionEvent {
  owner: PlayerSlot;
  projectileId: number;
  pos: [number, number, number];
  radius: number;
}

export interface KillFeedEvent {
  killer: PlayerSlot | null;
  victim: PlayerSlot;
  weapon: number;
  headshot: boolean;
}

export type AckResult<T = unknown> =
  | ({ ok: true } & T)
  | { ok: false; error: string; code: ErrorCode };

export type ErrorCode =
  | 'INVALID_PAYLOAD'
  | 'INVALID_CODE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ALREADY_IN_ROOM'
  | 'NOT_IN_ROOM'
  | 'RATE_LIMITED'
  | 'SERVER_FULL'
  | 'MATCH_IN_PROGRESS';

export interface ClientToServerEvents {
  'room:create': (payload: { name: string }, ack: (res: AckResult<{ state: RoomStateDTO }>) => void) => void;
  'room:join': (payload: { code: string; name: string }, ack: (res: AckResult<{ state: RoomStateDTO }>) => void) => void;
  'room:leave': (ack?: (res: AckResult) => void) => void;
  'room:ready': (payload: { ready: boolean }) => void;
  'room:map': (payload: { mapId: string }) => void;
  'room:rematch': () => void;
  /** Après un match : retour au salon des deux joueurs (pour changer d'arène). */
  'room:lobby': () => void;
  input: (cmds: InputCmd[]) => void;
  'time:ping': (clientTime: number, ack: (serverTime: number) => void) => void;
}

export interface ServerToClientEvents {
  session: (payload: { token: string; protocol: number; resumed: boolean }) => void;
  'session:replaced': () => void;
  'room:state': (state: RoomStateDTO) => void;
  'room:closed': (payload: { reason: string }) => void;
  snap: (snap: Snapshot) => void;
  shot: (ev: ShotEvent) => void;
  hit: (ev: HitEvent) => void;
  explosion: (ev: ExplosionEvent) => void;
  feed: (ev: KillFeedEvent) => void;
  notice: (payload: { message: string }) => void;
}
