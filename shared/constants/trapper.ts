/**
 * Classe « Piégeur » : pas d'arme, seulement des mines posées au sol ou sur
 * les murs. Rayons choisis pour qu'une mine soit dangereuse sans être
 * imparable : on la déclenche en passant à moins de 1,5 m, elle explose
 * 0,25 s plus tard (bip d'alerte) et blesse dans un rayon de 3,5 m.
 * Marcher dessus est mortel ou presque ; la frôler en courant blesse.
 */
export const MINE = {
  /** Mines posées en même temps au plus : la suivante remplace la plus ancienne. */
  max: 5,
  /** Distance de pose (m) depuis les yeux, dans la direction du regard. */
  placeRange: 3,
  /** Délai entre deux poses (s). */
  placeCooldown: 0.8,
  /** Délai d'armement après la pose (s) : pas de mine posée sous les pieds d'un adversaire. */
  armTime: 1.5,
  /** Rayon de déclenchement (m), mesuré jusqu'au corps de l'adversaire, en vue directe. */
  triggerRadius: 1.5,
  /** Délai entre le déclenchement et l'explosion (s). */
  fuse: 0.25,
  /** Rayon des dégâts (m) et dégâts maximaux (au contact, décroissance linéaire). */
  splashRadius: 3.5,
  splashDamage: 100,
  /**
   * Part des dégâts subis par le poseur : ses mines le blessent comme n'importe
   * qui (il les déclenche aussi en passant trop près, une fois armées).
   */
  selfDamageFactor: 1,
  /** Les adversaires ne voient une mine (discrète) qu'en vue directe, à moins de … m. */
  foeSightRange: 9,
  /** Décalage le long de la normale de la surface (m). */
  surfaceOffset: 0.04,
  /** Hauteur du centre de détection / d'explosion au-dessus de la surface (m). */
  probeOffset: 0.15,
  /** Identifiant d'arme (fil des éliminations). */
  weaponId: 6,
  name: 'Mine',
} as const;

/**
 * Mode Explosif : tout le monde joue le piégeur, mines sans limite et grenades
 * à volonté (un court délai entre deux lancers évite le mitraillage).
 */
export const EXPLOSIVE = {
  /** Délai minimal entre deux grenades (s). */
  grenadeDelay: 1,
} as const;

/** Valeur de `SimState.lockedWeapon` du piégeur : aucune arme (ni tir, ni visée, ni rechargement). */
export const NO_WEAPON = -2;
