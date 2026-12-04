/**
 * Mode « Chasse » : duel au tour par tour. Chaque joueur a son enclos derrière
 * un muret destructible. Le chasseur, debout, tire une balle de sniper ; la
 * proie, à quatre pattes, se cache derrière son muret. Les balles traversent
 * le muret et y percent un trou (bien réel : la vue et la visibilité côté
 * serveur en tiennent compte). Les parties du corps rapportent plus ou moins.
 *
 * Toutes ces valeurs sont partagées par le client et le serveur.
 */

/** Posture imposée par le mode (SimState.stance). */
export const STANCE = {
  /** Modes classiques : posture libre. */
  free: 0,
  /** Chasseur : debout, ni course ni saut. */
  hunter: 1,
  /** Proie : à quatre pattes, lente, ne peut pas tirer. */
  prone: 2,
  /** Cache-cache : joueur déguisé en objet, se déplace normalement mais ne peut pas tirer. */
  prop: 3,
} as const;

export type HuntPart = 'head' | 'torso' | 'arm' | 'leg';

export const HUNT_PART_NAMES: Record<HuntPart, string> = {
  head: 'à la tête',
  torso: 'au torse',
  arm: 'au bras',
  leg: 'à la jambe',
};

export const HUNT = {
  // ---- Murets destructibles (un par enclos) -------------------------------
  /** Demi-largeur des murets (X). */
  wallHalfWidth: 7,
  wallHeight: 1.3,
  wallThickness: 0.3,
  /** Plan central du muret du joueur A (+z) ; celui de B est en -z. */
  wallZ: 9,
  /** Taille d'une case de la grille de destruction (m). */
  cell: 0.05,
  /** Rayon moyen d'un trou de balle (bords irréguliers). */
  holeRadius: 0.26,

  // ---- Enclos ----------------------------------------------------------------
  /** Barrières latérales (|x|) et du fond (|z|) de l'enclos. */
  penSide: 6,
  penBack: 13,
  /**
   * Distance minimale entre le centre du joueur et le plan du muret : à quatre
   * pattes, rien ne dépasse du muret (tête comprise).
   */
  wallGap: 1.3,

  // ---- Déplacements ------------------------------------------------------------
  crawlSpeed: 1.7,
  hunterSpeed: 3.2,
  /** Hauteur des yeux à quatre pattes. */
  proneEye: 0.62,

  // ---- Tours -------------------------------------------------------------------
  /** La proie a quelques secondes pour se déplacer avant que le chasseur puisse tirer. */
  hideTime: 3,
  /** Temps pour viser et tirer (une seule balle). */
  aimTime: 15,
  /** Affichage du résultat avant d'échanger les rôles. */
  resultTime: 3,
  /** Nombre maximal de tours (pair : autant de tirs pour chacun). */
  maxTurns: 40,

  /** Points par partie du corps touchée. */
  points: { head: 40, torso: 25, arm: 15, leg: 10 } as Record<HuntPart, number>,
} as const;

/** Hauteur des yeux selon la posture. */
export function eyeHeightFor(stance: number, standing: number): number {
  return stance === STANCE.prone ? HUNT.proneEye : standing;
}
