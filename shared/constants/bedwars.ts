/**
 * Mode Bedwars : chaque joueur a un lit dans sa base, sur une île flottante.
 * Tant que son lit est debout, il réapparaît après chaque mort ; une fois le
 * lit détruit, sa prochaine mort est définitive. Le dernier en jeu gagne.
 */
/** Bedwars en équipes : nom et couleur de chaque équipe. */
export const TEAMS = [
  { name: 'Rouge', color: 0xff4d4d, css: '#ff4d4d' },
  { name: 'Bleu', color: 0x2f8bff, css: '#2f8bff' },
] as const;
export const TEAM_COUNT = TEAMS.length;

export const BEDWARS = {
  /** Délai de réapparition tant que le lit est debout (s). */
  respawn: 5,
  /** Durée pendant laquelle il faut maintenir la touche sur un lit adverse pour le détruire (s). */
  breakTime: 2,
  /**
   * Touche F « maintenue » tant que les entrées du joueur arrivent avec moins
   * de … secondes d'écart (téléphone lent, réseau irrégulier : pas de remise à
   * zéro intempestive ; un joueur qui ne répond plus arrête la destruction).
   */
  holdGrace: 0.5,
  /** Distance maximale des yeux au lit pour le détruire (m). */
  breakRange: 2.5,
  /** Les lits encore debout sont détruits au bout de … secondes de combat. */
  bedsGoneAt: 420,
  /** Durée totale du match (s) : au-delà, le meilleur survivant l'emporte. */
  duration: 600,
  /** Une chute dans le vide compte pour le dernier joueur qui a touché la victime dans ce délai (s). */
  voidCredit: 10,
  /** Dimensions du lit (largeur, hauteur, longueur), dans son repère. */
  bedSize: [1.4, 0.65, 2.3] as const,
} as const;

/**
 * Bedwars, étape 2 : économie. Les pièces s'accumulent dans la forge de
 * chaque base (n'importe qui peut les ramasser en marchant dessus), au pied
 * du rocher central (revenu tant qu'on y reste) et à chaque exploit.
 */
export const ECONOMY = {
  /** Pièces au début de la partie. */
  start: 0,
  /** Forge d'une base occupée : une pièce toutes les … secondes. */
  forgeEvery: 3,
  /** Pièces au plus dans une forge (au-delà, elle ne produit plus). */
  forgeMax: 20,
  /** Distance (horizontale, m) à laquelle on ramasse le contenu d'une forge. */
  forgeRadius: 1.5,
  /** Forge centrale : une pièce toutes les … secondes, tant qu'on reste à moins de `centerRadius` du centre. */
  centerEvery: 1,
  centerRadius: 4.6,
  /** Récompenses. */
  kill: 4,
  finalKill: 8,
  bed: 12,
  /** Distance (horizontale, m) au marchand de sa base pour acheter. */
  merchantRange: 3,
  /** Armure : points de protection au plus (encaissent les dégâts avant la vie). */
  armorMax: 100,
  /** Grenades au plus (en Bedwars, elles s'achètent : pas de recharge). */
  grenadeMax: 3,
} as const;

export type ShopItemId = 'rifle' | 'shotgun' | 'sniper' | 'launcher' | 'armor' | 'grenade' | 'heal' | 'ammo' | 'wool' | 'stone';

export interface ShopItem {
  id: ShopItemId;
  name: string;
  icon: string;
  price: number;
  /** Description courte (boutique). */
  desc: string;
  /** Arme débloquée (index dans WEAPONS), sinon -1. */
  weapon: number;
  /** Blocs fournis : type (0 laine, 1 pierre) et nombre. */
  blocks?: [number, number];
}

/** Catalogue du marchand (dans l'ordre des touches 1 à 9, puis 0). */
export const SHOP_ITEMS: readonly ShopItem[] = [
  { id: 'rifle', name: 'Tornade', icon: '🔫', price: 12, desc: 'Fusil d’assaut automatique', weapon: 1 },
  { id: 'shotgun', name: 'Cracheur', icon: '💥', price: 14, desc: 'Fusil à pompe, ravageur de près', weapon: 2 },
  { id: 'sniper', name: 'Longue-vue', icon: '🎯', price: 20, desc: 'Fusil de précision', weapon: 3 },
  { id: 'launcher', name: 'Boum-boum', icon: '🚀', price: 32, desc: 'Lance-roquettes, dégâts de zone', weapon: 4 },
  { id: 'armor', name: 'Armure', icon: '🛡️', price: 10, desc: '+50 de protection (100 au plus)', weapon: -1 },
  { id: 'grenade', name: 'Grenade', icon: '💣', price: 6, desc: '+1 grenade (3 au plus)', weapon: -1 },
  { id: 'heal', name: 'Soin', icon: '❤️', price: 5, desc: 'Vie remise à 100', weapon: -1 },
  { id: 'ammo', name: 'Munitions', icon: '📦', price: 4, desc: 'Recharge les réserves de tes armes', weapon: -1 },
  { id: 'wool', name: 'Laine', icon: '🧶', price: 4, desc: '+16 blocs de laine (vite cassés)', weapon: -1, blocks: [0, 16] },
  { id: 'stone', name: 'Pierre', icon: '🪨', price: 8, desc: '+8 blocs de pierre (5 fois plus solides)', weapon: -1, blocks: [1, 8] },
];

export function shopItem(id: string): ShopItem | undefined {
  return SHOP_ITEMS.find((i) => i.id === id);
}

/** Armes possédées au départ (et après chaque mort) : le pistolet seul. */
export const BEDWARS_START_WEAPONS = 1 << 0;

/** « Arme » des éliminations par chute dans le vide (fil des éliminations). */
export const VOID_WEAPON = 8;
export const VOID_NAME = 'Vide';

/**
 * Répartition des joueurs sur les bases (6 îles en hexagone) : le plus
 * écartés possible. Index des bases pour `n` joueurs, en partant de la base 0.
 */
export function baseLayout(n: number): number[] {
  switch (n) {
    case 1:
      return [0];
    case 2:
      return [0, 3];
    case 3:
      return [0, 2, 4];
    case 4:
      return [0, 1, 3, 4];
    case 5:
      return [0, 1, 2, 3, 4];
    default:
      return [0, 1, 2, 3, 4, 5].slice(0, Math.max(0, n));
  }
}
