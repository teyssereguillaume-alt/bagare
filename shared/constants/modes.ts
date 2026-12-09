import { BEDWARS } from './bedwars';
import { HIDESEEK } from './hideseek';
import { HUNT } from './hunt';
import { KNIFE } from './knife';
import { EXPLOSIVE } from './trapper';

/**
 * Modes de jeu. Le mode est choisi dans le salon ; le serveur applique ses
 * règles (manches ou réapparitions, score, arme imposée, zone…).
 */

export type ModeId = 'classic' | 'deathmatch' | 'koth' | 'gungame' | 'snipers' | 'hunt' | 'hideseek' | 'explosive' | 'knife' | 'bedwars';

export interface ModeConfig {
  id: ModeId;
  name: string;
  /** Résumé d'une ligne (salon). */
  description: string;
  /**
   * `rounds` : manches, pas de réapparition (une élimination termine la manche).
   * `continuous` : une seule longue manche, réapparition après la mort.
   * `turns` : tour par tour (Chasse), sans dégâts ni élimination.
   */
  kind: 'rounds' | 'continuous' | 'turns';
  /** Score à atteindre (manches, éliminations ou points). */
  target: number;
  /** Ce que compte le score (affichage). */
  scoreUnit: 'manches' | 'éliminations' | 'points';
  /** Durée d'une manche (modes à manches) ou du match (modes continus), en secondes. */
  duration: number;
  /**
   * Prolongation à la fin du temps, en secondes (0 : aucune).
   * Modes à manches : mort subite (toute touche est fatale).
   * Modes continus en cas d'égalité : le prochain point gagne.
   */
  overtime: number;
  /** Délai de réapparition (modes continus), en secondes. */
  respawn: number;
  /** Arme imposée à tous (index dans WEAPONS), -1 : libre. */
  lockedWeapon: number;
  /** Course aux armes : ordre des armes et éliminations nécessaires par arme. */
  weaponOrder: readonly number[];
  killsPerWeapon: number;
  /** Toute touche est fatale pendant toute la manche. */
  oneHitKill: boolean;
  /** Trousses de soin présentes. */
  medkits: boolean;
  /** Réapparition d'une trousse ramassée (s), 0 : jamais dans la manche. */
  medkitRespawn: number;
  /** Roi de la colline. */
  zone: boolean;
  /** Chasse : terrain à murets destructibles, tours chasseur / proie (constants/hunt.ts). */
  hunt: boolean;
  /** Cache-cache : un chercheur, les autres déguisés en objets (constants/hideseek.ts). */
  hideSeek: boolean;
  /**
   * Explosif : tous piégeurs (classe imposée), mines sans limite, grenades à
   * volonté (constants/trapper.ts, EXPLOSIVE).
   */
  explosive: boolean;
  /**
   * Corps à corps : couteau seul pour tous (constants/knife.ts), pas de grenade ;
   * le piégeur (sans couteau) n'y est pas permis.
   */
  knife: boolean;
  /**
   * Bedwars (constants/bedwars.ts) : un lit par joueur sur les îles de
   * l'Archipel. Réapparition tant que le lit est debout, élimination ensuite ;
   * le dernier en jeu gagne. `duration` : temps avant la destruction de tous
   * les lits ; `overtime` : temps restant ensuite.
   */
  bedwars: boolean;
  /** Arène imposée par le mode (identifiant), sinon celle choisie dans le salon. */
  map?: string;
  /** Nombre maximal de joueurs dans ce mode (la Chasse se joue à deux). */
  maxPlayers: number;
}

/** Roi de la colline : zone de contrôle. */
export const ZONE = {
  /** Rayon horizontal de la zone (m). */
  radius: 3.5,
  /** Écart vertical maximal entre les pieds et le sol de la zone (m). */
  height: 2.5,
  /** La zone change d'emplacement toutes les … secondes. */
  moveEvery: 25,
  /** Points gagnés par seconde passée seul dans la zone. */
  pointsPerSecond: 1,
} as const;

const BASE = {
  maxPlayers: 5,
  overtime: 0,
  respawn: 3,
  lockedWeapon: -1,
  weaponOrder: [] as readonly number[],
  killsPerWeapon: 0,
  oneHitKill: false,
  medkits: true,
  medkitRespawn: 0,
  zone: false,
  hunt: false,
  hideSeek: false,
  explosive: false,
  knife: false,
  bedwars: false,
};

export const MODES: readonly ModeConfig[] = [
  {
    ...BASE,
    id: 'classic',
    name: 'Duel classique',
    description: 'Une vie par manche. Premier à 5 manches gagnées, mort subite à la fin du temps.',
    kind: 'rounds',
    target: 5,
    scoreUnit: 'manches',
    duration: 90,
    overtime: 30,
  },
  {
    ...BASE,
    id: 'deathmatch',
    name: 'Match à mort',
    description: 'Réapparition en 3 s. Premier à 10 éliminations (5 min). Les trousses réapparaissent.',
    kind: 'continuous',
    target: 10,
    scoreUnit: 'éliminations',
    duration: 300,
    overtime: 60,
    medkitRespawn: 20,
  },
  {
    ...BASE,
    id: 'koth',
    name: 'Roi de la colline',
    description: 'Reste seul dans la zone pour marquer 1 point par seconde. Elle se déplace toutes les 25 s. Premier à 60.',
    kind: 'continuous',
    target: 60,
    scoreUnit: 'points',
    duration: 300,
    overtime: 60,
    medkitRespawn: 20,
    zone: true,
  },
  {
    ...BASE,
    id: 'gungame',
    name: 'Course aux armes',
    description: 'Arme imposée, qui change toutes les 2 éliminations : fusil, pompe, sniper, roquettes, pistolet.',
    kind: 'continuous',
    target: 10,
    scoreUnit: 'éliminations',
    duration: 300,
    overtime: 60,
    weaponOrder: [1, 2, 3, 4, 0],
    killsPerWeapon: 2,
    medkitRespawn: 20,
  },
  {
    ...BASE,
    id: 'snipers',
    name: 'Duel de snipers',
    description: 'Longue-vue pour tous, toute touche est fatale. Premier à 5 manches de 60 s. Pas de trousses.',
    kind: 'rounds',
    target: 5,
    scoreUnit: 'manches',
    duration: 60,
    lockedWeapon: 3,
    oneHitKill: true,
    medkits: false,
  },
  {
    ...BASE,
    id: 'hunt',
    name: 'Chasse',
    description:
      `Tour par tour, chacun derrière son muret : l’un vise au sniper, l’autre se cache à quatre pattes. Les balles traversent et trouent le muret. Tête ${HUNT.points.head}, torse ${HUNT.points.torso}, bras ${HUNT.points.arm}, jambe ${HUNT.points.leg} : premier à 100 points.`,
    kind: 'turns',
    target: 100,
    scoreUnit: 'points',
    duration: HUNT.aimTime,
    lockedWeapon: 3,
    medkits: false,
    hunt: true,
    maxPlayers: 2,
  },
  {
    ...BASE,
    id: 'hideseek',
    name: 'Cache-cache',
    description: `Un chercheur contre tous : les autres se déguisent en objets de l’arène (E : nouveau déguisement toutes les ${HIDESEEK.disguiseCooldown} s) et il a ${HIDESEEK.seekTime / 60} min pour les trouver et leur tirer dessus. Toutes les ${HIDESEEK.hintEvery} s, une onde donne au chercheur la direction de chaque joueur caché ; G : flashbang qui l’aveugle ${HIDESEEK.flashBlind} s (recharge ${HIDESEEK.flashCooldown} s). +1 point par joueur trouvé pour le chercheur, +1 pour chaque joueur jamais trouvé ; le rôle de chercheur tourne à chaque manche, premier à ${HIDESEEK.target} points.`,
    kind: 'rounds',
    target: HIDESEEK.target,
    scoreUnit: 'points',
    duration: HIDESEEK.seekTime,
    medkits: false,
    hideSeek: true,
  },
  {
    ...BASE,
    id: 'explosive',
    name: 'Explosif',
    description: `Tout le monde est piégeur : pas d’arme, mines sans limite et grenades à volonté (${EXPLOSIVE.grenadeDelay} s entre deux lancers). Une vie par manche, premier à 5 manches.`,
    kind: 'rounds',
    target: 5,
    scoreUnit: 'manches',
    duration: 90,
    overtime: 30,
    explosive: true,
  },
  {
    ...BASE,
    id: 'knife',
    name: 'Corps à corps',
    description: `Couteau seulement, dans le pénitencier. Clic : coup de couteau (portée ${KNIFE.range} m) ; ${Math.ceil(100 / KNIFE.damage)} coups éliminent, un seul dans le dos. Pas de grenade. Une vie par manche, premier à 5 manches.`,
    kind: 'rounds',
    target: 5,
    scoreUnit: 'manches',
    duration: 90,
    overtime: 30,
    knife: true,
    map: 'prison',
  },
  {
    ...BASE,
    id: 'bedwars',
    name: 'Bedwars',
    description: `Chacun son île et son lit, au-dessus du vide. Tant que ton lit est debout, tu réapparais (${BEDWARS.respawn} s) ; détruis ceux des autres en restant ${BEDWARS.breakTime} s dessus (F). Sans lit, ta prochaine mort est définitive. Pièces à gagner, armes et armure à acheter au marchand de ton île ; pas de pont : pose des blocs (B) pour traverser le vide. Tous les lits tombent à ${BEDWARS.bedsGoneAt / 60} min ; le dernier en jeu gagne.`,
    kind: 'continuous',
    target: 0,
    scoreUnit: 'éliminations',
    duration: BEDWARS.bedsGoneAt,
    overtime: BEDWARS.duration - BEDWARS.bedsGoneAt,
    respawn: BEDWARS.respawn,
    medkitRespawn: 30,
    bedwars: true,
    map: 'sky-islands',
  },
];

export const DEFAULT_MODE: ModeId = 'classic';

export function isModeId(v: unknown): v is ModeId {
  return typeof v === 'string' && MODES.some((m) => m.id === v);
}

export function getMode(id: ModeId): ModeConfig {
  return MODES.find((m) => m.id === id) ?? MODES[0]!;
}

/** Course aux armes : arme correspondant à un nombre d'éliminations. */
export function gunGameWeapon(mode: ModeConfig, kills: number): number {
  if (mode.weaponOrder.length === 0) return -1;
  const level = Math.min(mode.weaponOrder.length - 1, Math.floor(kills / Math.max(1, mode.killsPerWeapon)));
  return mode.weaponOrder[level]!;
}

/** Arme imposée au départ d'un match (-1 : libre). */
export function startWeapon(mode: ModeConfig): number {
  if (mode.weaponOrder.length > 0) return mode.weaponOrder[0]!;
  return mode.lockedWeapon;
}
