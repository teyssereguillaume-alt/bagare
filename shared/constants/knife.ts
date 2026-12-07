/**
 * Mode « Corps à corps » : couteau seul. Le coup part au clic (front montant
 * ou bouton maintenu, au rythme du couteau) ; le serveur cherche l'adversaire
 * le plus proche devant le joueur, à portée de bras et sans mur entre eux
 * (positions remontées dans le temps comme pour les tirs). Trois coups
 * éliminent ; un coup porté dans le dos élimine d'un coup.
 */
export const KNIFE = {
  /** Portée (m) : des yeux de l'attaquant à la surface du corps visé. */
  range: 1.8,
  /** Demi-angle du cône de frappe autour du regard (degrés). */
  halfAngle: 50,
  /** En deçà de cette distance (m), le cône ne compte plus (cible collée). */
  closeRange: 0.45,
  /** Dégâts d'un coup de face ou de côté. */
  damage: 34,
  /** Dégâts d'un coup dans le dos (mortel, sauf Blindage). */
  backstabDamage: 100,
  /**
   * Dans le dos : l'attaquant est derrière la cible, dans un cône de
   * ± … degrés autour de l'arrière de son regard (orientation de la cible).
   */
  backstabHalfAngle: 60,
  /** Délai entre deux coups (s). */
  cooldown: 0.5,
  /** Identifiant d'arme (fil des éliminations, coups reçus). */
  weaponId: 7,
  name: 'Couteau',
} as const;

/** Valeur de `SimState.lockedWeapon` (et de l'arme affichée) : couteau en main, aucune arme à feu. */
export const KNIFE_WEAPON = -3;
