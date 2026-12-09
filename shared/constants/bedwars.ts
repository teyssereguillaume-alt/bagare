/**
 * Mode Bedwars : chaque joueur a un lit dans sa base, sur une île flottante.
 * Tant que son lit est debout, il réapparaît après chaque mort ; une fois le
 * lit détruit, sa prochaine mort est définitive. Le dernier en jeu gagne.
 */
export const BEDWARS = {
  /** Délai de réapparition tant que le lit est debout (s). */
  respawn: 5,
  /** Durée pendant laquelle il faut maintenir la touche sur un lit adverse pour le détruire (s). */
  breakTime: 2,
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
