/**
 * Constantes de gameplay partagées entre le client et le serveur.
 * Toute valeur ayant un impact sur la simulation DOIT être ici pour que la
 * prédiction client et l'autorité serveur restent strictement identiques.
 */

export const GAME_NAME = 'DUEL ZONE';
export const PROTOCOL_VERSION = 12;

// ---- Réseau / simulation -------------------------------------------------
/** Fréquence d'envoi des instantanés réseau (ticks / seconde). */
export const SERVER_TICK_RATE = 20;
export const SERVER_TICK_MS = 1000 / SERVER_TICK_RATE;
/**
 * Fréquence de la boucle de simulation du serveur : les entrées et les tirs
 * sont traités 60 fois par seconde (confirmation de touche plus rapide), les
 * instantanés partent toutes les SNAPSHOT_EVERY boucles (20 / s).
 */
export const SERVER_LOOP_RATE = 60;
export const SERVER_LOOP_MS = 1000 / SERVER_LOOP_RATE;
export const SNAPSHOT_EVERY = SERVER_LOOP_RATE / SERVER_TICK_RATE;
/** Fréquence de la simulation des joueurs (entrées / seconde). */
export const SIM_RATE = 60;
export const SIM_DT = 1 / SIM_RATE;
/** Retard d'interpolation appliqué à l'adversaire côté client (ms). */
export const INTERP_DELAY_MS = 100;
/** Remontée maximale dans le temps pour la compensation de latence (ms). */
export const LAG_COMP_MAX_MS = 300;
/** Nombre maximal d'entrées en attente par joueur côté serveur. */
export const MAX_INPUT_QUEUE = 40;
/** Rafale maximale d'entrées autorisée (budget anti-accélération). */
export const INPUT_BURST = 20;
/** Nombre maximal d'entrées par message réseau. */
export const MAX_INPUTS_PER_PACKET = 8;

// ---- Salles ---------------------------------------------------------------
/** Joueurs par salle (2 à 5, chacun pour soi). */
export const MAX_PLAYERS = 5;
export const MIN_PLAYERS = 2;
export const ROOM_CODE_LENGTH = 6;
/** Alphabet sans caractères ambigus (0/O, 1/I/L). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PLAYER_NAME_MAX = 16;

// ---- Manches ---------------------------------------------------------------
// Score à atteindre, durées et prolongations : voir constants/modes.ts.
export const COUNTDOWN_S = 3;
export const ROUND_END_S = 4;
/** Délai de reprise après la reconnexion d'un joueur. */
export const RESUME_DELAY_S = 3;

// ---- Joueur -----------------------------------------------------------------
export const MAX_HEALTH = 100;
/** Demi-hauteur de la partie cylindrique de la capsule. */
export const PLAYER_HALF_HEIGHT = 0.5;
export const PLAYER_RADIUS = 0.4;
/** Marge du contrôleur de personnage Rapier. */
export const CONTROLLER_OFFSET = 0.02;
/** Distance entre le centre de la capsule et les pieds. */
export const CENTER_TO_FEET = PLAYER_HALF_HEIGHT + PLAYER_RADIUS + CONTROLLER_OFFSET;
/** Hauteur des yeux au-dessus des pieds. */
export const EYE_HEIGHT = 1.58;

// ---- Déplacements -----------------------------------------------------------
export const WALK_SPEED = 5.6;
export const SPRINT_SPEED = 8.4;
export const AIM_SPEED = 3.4;
export const GROUND_ACCEL = 60;
export const GROUND_DECEL = 45;
export const AIR_ACCEL = 14;
export const JUMP_VELOCITY = 7.2;
export const GRAVITY = 22;
export const MAX_FALL_SPEED = 40;
export const MAX_PITCH = Math.PI / 2 - 0.02;
export const AUTOSTEP_HEIGHT = 0.45;
export const MAX_SLOPE_DEG = 50;
export const SNAP_TO_GROUND = 0.3;
/** Vitesse horizontale théorique maximale (contrôle anti-triche). */
export const MAX_HORIZONTAL_SPEED = SPRINT_SPEED * 1.05;

// ---- Grenade ------------------------------------------------------------------
/**
 * Grenade à main (touche G) : rebondit sur le décor, explose après le délai.
 * `perMatch` : nombre de grenades pour tout le match (non rechargées entre les
 * manches, sauf si `refillEachRound` vaut true).
 */
export const GRENADE = {
  /** Grenades en réserve au plus (une prête au début de chaque manche). */
  max: 1,
  /** Une grenade de plus toutes les 20 s (tant que la réserve n'est pas pleine). */
  cooldown: 20,
  /** Identifiant d'arme utilisé dans les événements (fil des éliminations). */
  weaponId: 5,
  name: 'Grenade',
  throwSpeed: 15,
  throwLift: 3.5,
  gravity: 20,
  fuse: 2.2,
  radius: 0.12,
  /** Rebond (part de la vitesse normale conservée) et frottement (part de la vitesse tangentielle). */
  bounce: 0.42,
  friction: 0.72,
  splashRadius: 6,
  splashDamage: 100,
  selfDamageFactor: 0.5,
} as const;

// ---- Trousses de soin ----------------------------------------------------------
export const MEDKIT = {
  /** Trousses présentes à chaque manche (tirées au sort parmi les emplacements de la carte). */
  perRound: 4,
  heal: 50,
  /** Distance horizontale de ramassage (m). */
  pickupRadius: 1.1,
} as const;

// ---- Hitbox (relatives aux pieds) ----------------------------------------------
export const HITBOX = {
  bodyBottom: 0.35,
  bodyTop: 1.25,
  bodyRadius: 0.45,
  headCenter: 1.6,
  headRadius: 0.3,
} as const;

// ---- Groupes de collision Rapier (appartenance << 16 | filtre) -------------------
export const GROUP_WORLD = 0x0001ffff;
export const GROUP_PLAYER_BODY = 0x00020000;
/** Les déplacements heurtent le décor ET les barrières (bit 0x0008). */
export const GROUP_QUERY_MOVE = 0x00020009;
/**
 * Barrière invisible qui n'arrête que les déplacements (pas les balles ni la
 * vue) : mode Chasse, devant les murets destructibles.
 */
export const GROUP_MOVE_ONLY = 0x0008ffff;
export const GROUP_QUERY_RAY = 0x00040001;

// ---- Limites de fréquence (messages / seconde, rafale) ----------------------------
export const RATE_LIMITS = {
  input: { perSecond: 75, burst: 120 },
  room: { perSecond: 4, burst: 8 },
  ping: { perSecond: 3, burst: 6 },
  shop: { perSecond: 6, burst: 10 },
  resync: { perSecond: 1, burst: 3 },
} as const;

// ---- Délais de session -------------------------------------------------------------
export const RECONNECT_GRACE_S = 30;
export const EMPTY_ROOM_TTL_S = 60;
export const IDLE_ROOM_TTL_S = 15 * 60;
