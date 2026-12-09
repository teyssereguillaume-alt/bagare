/**
 * Contrat réseau entre le client et le serveur (Socket.IO).
 * Le client n'envoie JAMAIS d'identifiant de joueur : son identité est
 * déterminée par le serveur à partir de la connexion et du jeton de session.
 */
import type { ClassId } from '../constants/classes';
import type { HuntPart } from '../constants/hunt';
import type { ModeId } from '../constants/modes';
import type { SimState } from '../sim/state';

/** Emplacement d'un joueur dans la salle (0 à MAX_PLAYERS - 1). */
export type PlayerSlot = 0 | 1 | 2 | 3 | 4;
export const SLOTS: readonly PlayerSlot[] = [0, 1, 2, 3, 4];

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
  /** Lancer de grenade (touche G). */
  grenade: 512,
  /** Atout de la classe (touche E). */
  ability: 1024,
  /** Piégeur : pose d'une mine (clic ou bouton MINE, converti par le client). */
  mine: 2048,
  /** Bedwars : détruire le lit visé (touche F, maintenue). */
  use: 4096,
  /** Bedwars : mode construction (le tir pose un bloc au lieu de tirer). */
  build: 8192,
  /** Bedwars : type de bloc choisi (absent : laine, présent : pierre). */
  stone: 16384,
} as const;
export const KEY_MASK = 32767;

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
  cls: ClassId;
}

export interface RoomStateDTO {
  code: string;
  mapId: string;
  phase: RoomPhase;
  /** Emplacement du destinataire. */
  you: PlayerSlot;
  /** Un élément par emplacement (MAX_PLAYERS), null : place libre. */
  players: (LobbyPlayer | null)[];
  /** Score de chaque emplacement. */
  scores: number[];
  /** Emplacements engagés dans le match en cours (vide au salon). */
  participants: PlayerSlot[];
  /** Points gagnés par chacun pendant la dernière manche (cache-cache). */
  roundPoints: number[];
  round: number;
  /** Mode de jeu choisi dans le salon. */
  mode: ModeId;
  /** Score à atteindre (manches, éliminations ou points selon le mode). */
  target: number;
  /** Heure serveur (ms) de fin de la phase courante, 0 si indéfinie. */
  phaseEndsAt: number;
  /** Partie en pause (adversaire déconnecté) : heure limite de reconnexion. */
  pausedUntil: number;
  /** Les joueurs sont gelés jusqu'à cette heure serveur (reprise). */
  frozenUntil: number;
  lastRoundWinner: PlayerSlot | -1 | null;
  lastRoundReason: RoundEndReason | null;
  /** Vainqueur du match ; -1 : match nul. */
  matchWinner: PlayerSlot | -1 | null;
  matchEndReason: MatchEndReason | null;
  /** Bedwars : joueurs éliminés pour de bon (lit détruit puis mort). */
  eliminated: PlayerSlot[];
  /** Bedwars en équipes (Rouge contre Bleu) : vrai si le format « Équipes » est choisi. */
  teams: boolean;
  /** Équipe de chaque emplacement (0 : Rouge, 1 : Bleu ; -1 : aucune). */
  team: number[];
  /** Équipe gagnante du match (format Équipes), null sinon. */
  matchWinnerTeam: number | null;
  serverTime: number;
}

/**
 * score : score atteint ; timeout : meilleur score à la fin du temps ; damage : départage aux dégâts infligés ;
 * lastStanding : dernier joueur en jeu (Bedwars).
 */
export type MatchEndReason = 'score' | 'timeout' | 'damage' | 'draw' | 'forfeit' | 'lastStanding';

/**
 * Cache-cache : `found` le chercheur a trouvé le joueur caché ; `escaped` le
 * temps est écoulé ; `exhausted` le chercheur a épuisé sa vie en tirs ratés.
 */
export type RoundEndReason = 'kill' | 'suicide' | 'timeout' | 'suddenDeath' | 'draw' | 'forfeit' | 'found' | 'escaped' | 'exhausted';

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
  /** Cache-cache : index du déguisement (catalogue de l'arène), absent si aucun. */
  d?: number;
}

export const SNAP_FLAG = {
  alive: 1,
  grounded: 2,
  aiming: 4,
  reloading: 8,
  sprinting: 16,
  switching: 32,
  /** Atout « Camouflage » actif (le joueur n'est pas dessiné chez l'adversaire). */
  invisible: 64,
  /** Atout « Blindage » actif. */
  armored: 128,
  /** Chasse : à quatre pattes. */
  prone: 256,
  /**
   * Chasse : la proie est cachée derrière le muret. La vraie position n'est
   * pas envoyée (le joueur n'est pas dessiné) : pas de triche possible.
   */
  hidden: 512,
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
  /** 1 : grenade (sinon roquette). */
  g?: 1;
  /** 1 : flashbang du cache-cache (avec g = 1). */
  fl?: 1;
}

/**
 * Mine du piégeur. Le poseur reçoit toutes ses mines ; un adversaire ne reçoit
 * que celles qu'il a en vue directe et à courte distance (elles sont discrètes).
 */
export interface MineSnap {
  i: number;
  /** Poseur. */
  o: PlayerSlot;
  x: number;
  y: number;
  z: number;
  /** Normale de la surface (sol, mur…). */
  nx: number;
  ny: number;
  nz: number;
  /** 0 : en cours d'armement ; 1 : armée ; 2 : déclenchée (explose dans un instant). */
  s: 0 | 1 | 2;
}

/** État de l'atout et des grenades du destinataire. */
export interface GearSnap {
  /** Index de la classe dans CLASSES. */
  c: number;
  /** Temps d'atout actif restant (s). */
  a: number;
  /** Temps de recharge restant (s). */
  cd: number;
  /** Grenades en réserve. */
  g: number;
  /** Temps avant la prochaine grenade (s ; 0 : réserve pleine). */
  gc: number;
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
  /** Atout et grenades du destinataire. */
  gear: GearSnap | null;
  /** Mines visibles par le destinataire (absent : aucune). */
  mn?: MineSnap[];
  /** Trousses de soin disponibles : [id, x, y (sol), z]. */
  mk: [number, number, number, number][];
  /** Roi de la colline : zone de contrôle (null dans les autres modes). */
  zone: ZoneSnap | null;
  /** Heure serveur de réapparition du destinataire (0 : vivant ou pas de réapparition). */
  ra: number;
  /**
   * Dernière apparition du destinataire : [numéro, orientation choisie par le
   * serveur (vers le côté dégagé)]. Le client tourne la caméra quand le numéro change.
   */
  sp?: [number, number];
  /** Mode Chasse (null dans les autres modes). */
  hunt: HuntSnap | null;
  /** Bedwars (absent dans les autres modes). */
  bw?: BedwarsSnap;
  /** Cache-cache (null dans les autres modes). */
  hs: HideSeekSnap | null;
}

/** Étape d'une manche de cache-cache. */
export type HideSeekStep = 'hide' | 'seek';

export interface HideSeekSnap {
  /** Chercheur de la manche. */
  sk: PlayerSlot;
  st: HideSeekStep;
  /** Déguisement du joueur caché (index dans le catalogue de l'arène). */
  d: number;
  /** Recharge restante du bouton de déguisement (s) ; envoyée au joueur caché seulement. */
  cd: number;
  /** Heure serveur du prochain indice (0 : aucun). */
  nh: number;
  /** Recharge restante de la flashbang (s) ; envoyée au joueur caché seulement. */
  fc: number;
  /** Joueurs cachés encore à trouver. */
  hl: number;
  /** Aveuglement du chercheur : temps restant et durée totale (s réelles ; 0 : pas aveuglé). */
  bl: number;
  bd: number;
}

/** Corps à corps : un joueur a donné un coup de couteau (son et geste chez les autres). */
export interface SlashEvent {
  by: PlayerSlot;
  /** Le coup a-t-il touché quelqu'un ? */
  hit: boolean;
  /** Coup dans le dos (élimination). */
  backstab: boolean;
}

/** Cache-cache : une flashbang vient d'éclater. */
export interface FlashEvent {
  /** Lanceur de la flashbang. */
  by: PlayerSlot;
  pos: [number, number, number];
  /** Le chercheur a-t-il vu l'éclair (donc est-il aveuglé) ? */
  blinded: boolean;
  /** Durée de l'aveuglement (s réelles). */
  dur: number;
}

/**
 * Indice du cache-cache : une onde arrive vers le chercheur depuis la direction
 * du joueur caché. Seule la direction est donnée (ni position, ni distance).
 */
export interface HintEvent {
  /** Numéro de l'indice dans la manche (à partir de 1). */
  n: number;
  /**
   * Chercheur : direction horizontale (lacet, même convention que la caméra)
   * vers chaque joueur caché encore en jeu. Joueur caché : null (il est
   * seulement prévenu).
   */
  dirs: number[] | null;
}

/** Étape d'un tour de chasse. */
export type HuntStep = 'hide' | 'aim' | 'result';

/** État du tour de chasse. */
export interface HuntSnap {
  /** Chasseur de ce tour. */
  sh: PlayerSlot;
  st: HuntStep;
  /** Numéro du tour (à partir de 0) et nombre maximal de tours. */
  n: number;
  m: number;
  /** Trous dans les murets, à plat : [muret, x, y, muret, x, y, …] dans l'ordre. */
  h: number[];
}

/** Résultat d'un tour de chasse (diffusé aux deux joueurs). */
export interface HuntEvent {
  turn: number;
  shooter: PlayerSlot;
  /** Partie touchée (null : manqué ou temps écoulé). */
  part: HuntPart | null;
  points: number;
  /** Point d'impact sur la proie. */
  at: [number, number, number] | null;
  /** Le chasseur n'a pas tiré à temps. */
  timeout: boolean;
}

/** Zone de contrôle : centre (sol), rayon, occupation et prochain déplacement. */
export interface ZoneSnap {
  x: number;
  y: number;
  z: number;
  r: number;
  /** -1 : libre, -2 : contestée (plusieurs joueurs), sinon emplacement du joueur seul dedans. */
  s: number;
  /** Heure serveur du prochain déplacement. */
  n: number;
}

/** Tir d'un joueur, diffusé aux autres joueurs pour les effets visuels. */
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
  /** La cible avait son Blindage actif (dégâts réduits). */
  armored?: boolean;
}

/** Déclenchement d'un atout (diffusé aux deux joueurs). */
export interface AbilityEvent {
  slot: PlayerSlot;
  cls: ClassId;
  pos: [number, number, number];
  /** Fin de l'atout (false au déclenchement). */
  ended: boolean;
}

/** Signal du radar sonore (envoyé uniquement au joueur Support dont l'atout est actif). */
export interface PingEvent {
  kind: 'step' | 'shot' | 'grenade';
  pos: [number, number, number];
}

export interface PickupEvent {
  slot: PlayerSlot;
  id: number;
  pos: [number, number, number];
  heal: number;
}

export interface ExplosionEvent {
  owner: PlayerSlot;
  projectileId: number;
  pos: [number, number, number];
  radius: number;
}

/** Bedwars : état des lits, envoyé à chaque joueur. */
export interface BedwarsSnap {
  /** Base (index dans `map.bases`) de chaque emplacement, -1 : aucune. */
  b: number[];
  /** Lit de chaque emplacement : 1 debout, 0 détruit (ou pas de base). */
  a: number[];
  /** Destinataire : avancement de la destruction du lit qu'il vise (0 à 1). */
  p: number;
  /** Emplacement du lit visé par le destinataire (-1 : aucun lit adverse à portée). */
  t: number;
  /** Mes pièces et mon armure. */
  c: number;
  ar: number;
  /** Pièces en attente dans la forge de chaque base (index des bases de l'arène). */
  f: number[];
  /** 1 : je suis à côté du marchand de ma base (achat possible). */
  m: number;
  /** Mes blocs en réserve : [laine, pierre]. */
  bl: [number, number];
  /** Blocs de l'arène : modifications depuis le dernier instantané reçu (absent : aucune). */
  bk?: BlockDelta;
}

/**
 * Bedwars : blocs posés. `o` liste des paires [clé de case, état] (voir
 * `shared/sim/blocks.ts`) ; état -1 : bloc retiré. `full` : liste complète
 * (le client efface tout avant de l'appliquer). `from` : révision attendue
 * côté client (sinon il redemande la liste complète) ; `r` : nouvelle révision.
 */
export interface BlockDelta {
  from: number;
  r: number;
  full?: 1;
  o: number[];
}

/** Bedwars : un lit vient d'être détruit (`by` null : tous les lits tombent à la fin du temps). */
export interface BedEvent {
  owner: PlayerSlot;
  by: PlayerSlot | null;
}

export interface KillFeedEvent {
  killer: PlayerSlot | null;
  victim: PlayerSlot;
  weapon: number;
  headshot: boolean;
  /** Bedwars : élimination définitive (la victime n'avait plus de lit). */
  final?: boolean;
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

/** Réponse du serveur à un achat (Bedwars). */
export type ShopResult = { ok: true; coins: number } | { ok: false; msg: string };

export interface ClientToServerEvents {
  'room:create': (payload: { name: string }, ack: (res: AckResult<{ state: RoomStateDTO }>) => void) => void;
  'room:join': (payload: { code: string; name: string }, ack: (res: AckResult<{ state: RoomStateDTO }>) => void) => void;
  'room:leave': (ack?: (res: AckResult) => void) => void;
  'room:ready': (payload: { ready: boolean }) => void;
  'room:map': (payload: { mapId: string }) => void;
  /** Choix de sa classe (dans le salon). */
  'room:class': (payload: { cls: ClassId }) => void;
  'room:mode': (payload: { mode: ModeId }) => void;
  /** Bedwars : format Solo (false) ou Équipes (true), dans le salon. */
  'room:teams': (payload: { on: boolean }) => void;
  /** Bedwars en équipes : changer d'équipe (0 : Rouge, 1 : Bleu), dans le salon. */
  'room:team': (payload: { team: number }) => void;
  'room:rematch': () => void;
  /** Après un match : retour au salon de tous les joueurs (pour changer d'arène). */
  'room:lobby': () => void;
  input: (cmds: InputCmd[]) => void;
  /** Bedwars : achat chez le marchand (identifiant d'article, voir SHOP_ITEMS). */
  'shop:buy': (payload: { item: string }, ack: (res: ShopResult) => void) => void;
  /** Bedwars : le client a manqué des modifications de blocs, il redemande la liste complète. */
  'blocks:resync': () => void;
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
  ability: (ev: AbilityEvent) => void;
  ping: (ev: PingEvent) => void;
  pickup: (ev: PickupEvent) => void;
  notice: (payload: { message: string }) => void;
  hunt: (ev: HuntEvent) => void;
  hint: (ev: HintEvent) => void;
  flash: (ev: FlashEvent) => void;
  slash: (ev: SlashEvent) => void;
  bed: (ev: BedEvent) => void;
}
