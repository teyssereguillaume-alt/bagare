/**
 * Configuration centralisée des armes. Le serveur utilise ces valeurs pour
 * valider les tirs, les munitions, les rechargements et les dégâts ; le client
 * les utilise pour la prédiction et l'affichage.
 */

export type WeaponId = 'pistol' | 'rifle' | 'shotgun' | 'sniper' | 'launcher';

export interface ProjectileConfig {
  /** Vitesse initiale (m/s). */
  speed: number;
  /** Gravité appliquée au projectile (m/s²). */
  gravity: number;
  /** Rayon de collision du projectile (m). */
  radius: number;
  /** Dégâts bonus en cas d'impact direct. */
  directDamage: number;
  /** Dégâts maximum de l'explosion (au centre). */
  splashDamage: number;
  /** Rayon de l'explosion (m). */
  splashRadius: number;
  /** Multiplicateur des dégâts infligés à soi-même. */
  selfDamageFactor: number;
  /** Durée de vie maximale (s). */
  lifetime: number;
}

export interface WeaponConfig {
  id: WeaponId;
  slot: number;
  name: string;
  family: string;
  description: string;
  kind: 'hitscan' | 'projectile';
  /** Dégâts par balle / plomb à courte portée. */
  damage: number;
  /** Multiplicateur tir en tête. */
  headMultiplier: number;
  /** Nombre de projectiles par tir (plombs). */
  pellets: number;
  /** Cadence en coups par minute. */
  rpm: number;
  automatic: boolean;
  magSize: number;
  /** Munitions de réserve au début de chaque manche. */
  reserve: number;
  /** Temps de rechargement (s). */
  reloadTime: number;
  /** Distance jusqu'à laquelle les dégâts sont maximaux (m). */
  rangeFull: number;
  /** Portée maximale (m) ; au-delà aucun dégât. */
  rangeMax: number;
  /** Facteur de dégâts à portée maximale. */
  minDamageFactor: number;
  /** Dispersion en degrés (demi-angle) sans viser. */
  spreadHip: number;
  /** Dispersion en degrés en visant. */
  spreadAim: number;
  /** Pénalité de dispersion en mouvement (multiplicateur à vitesse de marche). */
  movePenalty: number;
  /** Champ de vision en visée (degrés). */
  aimFov: number;
  /** Multiplicateur de vitesse de déplacement en visée. */
  aimMoveFactor: number;
  /** Recul vertical appliqué à la caméra (radians). */
  recoil: number;
  /** Temps pour sortir l'arme (s). */
  switchTime: number;
  /** Couleur principale de l'arme (hexadécimal). */
  color: number;
  projectile?: ProjectileConfig;
}

export const WEAPONS: readonly WeaponConfig[] = [
  {
    id: 'pistol',
    slot: 0,
    name: 'PÉTOIRE',
    family: 'Pistolet',
    description: 'Polyvalent, précis et rapide à recharger.',
    kind: 'hitscan',
    damage: 24,
    headMultiplier: 1.75,
    pellets: 1,
    rpm: 330,
    automatic: false,
    magSize: 12,
    reserve: 48,
    reloadTime: 1.3,
    rangeFull: 18,
    rangeMax: 60,
    minDamageFactor: 0.55,
    spreadHip: 1.1,
    spreadAim: 0.25,
    movePenalty: 0.8,
    aimFov: 58,
    aimMoveFactor: 1,
    recoil: 0.025,
    switchTime: 0.35,
    color: 0xff8a1f,
  },
  {
    id: 'rifle',
    slot: 1,
    name: 'TORNADE',
    family: "Fusil d'assaut",
    description: 'Cadence élevée, idéal à moyenne portée.',
    kind: 'hitscan',
    damage: 13,
    headMultiplier: 1.6,
    pellets: 1,
    rpm: 620,
    automatic: true,
    magSize: 30,
    reserve: 90,
    reloadTime: 2.0,
    rangeFull: 25,
    rangeMax: 80,
    minDamageFactor: 0.5,
    spreadHip: 2.2,
    spreadAim: 0.6,
    movePenalty: 1.0,
    aimFov: 52,
    aimMoveFactor: 0.9,
    recoil: 0.014,
    switchTime: 0.45,
    color: 0x22c7b8,
  },
  {
    id: 'shotgun',
    slot: 2,
    name: 'CRACHEUR',
    family: 'Fusil à pompe',
    description: 'Dévastateur à courte portée, inutile de loin.',
    kind: 'hitscan',
    damage: 11,
    headMultiplier: 1.3,
    pellets: 9,
    rpm: 72,
    automatic: false,
    magSize: 6,
    reserve: 18,
    reloadTime: 2.3,
    rangeFull: 6,
    rangeMax: 24,
    minDamageFactor: 0.15,
    spreadHip: 6.5,
    spreadAim: 5,
    movePenalty: 0.25,
    aimFov: 62,
    aimMoveFactor: 0.9,
    recoil: 0.07,
    switchTime: 0.5,
    color: 0xe8423f,
  },
  {
    id: 'sniper',
    slot: 3,
    name: 'LONGUE-VUE',
    family: 'Fusil de précision',
    description: 'Un tir en tête suffit. Visez avec le clic droit !',
    kind: 'hitscan',
    damage: 85,
    headMultiplier: 2,
    pellets: 1,
    rpm: 42,
    automatic: false,
    magSize: 4,
    reserve: 12,
    reloadTime: 2.7,
    rangeFull: 150,
    rangeMax: 250,
    minDamageFactor: 0.9,
    spreadHip: 5,
    spreadAim: 0,
    movePenalty: 1.6,
    aimFov: 22,
    aimMoveFactor: 0.6,
    recoil: 0.09,
    switchTime: 0.6,
    color: 0x8e5cf7,
  },
  {
    id: 'launcher',
    slot: 4,
    name: 'BOUM-BOUM',
    family: 'Lance-projectiles',
    description: 'Projectile lent qui explose : dégâts de zone.',
    kind: 'projectile',
    damage: 0,
    headMultiplier: 1,
    pellets: 1,
    rpm: 55,
    automatic: false,
    magSize: 3,
    reserve: 6,
    reloadTime: 2.6,
    rangeFull: 0,
    rangeMax: 120,
    minDamageFactor: 1,
    spreadHip: 0.6,
    spreadAim: 0.2,
    movePenalty: 0.2,
    aimFov: 60,
    aimMoveFactor: 0.85,
    recoil: 0.06,
    switchTime: 0.6,
    color: 0x5bd13a,
    projectile: {
      speed: 24,
      gravity: 4,
      radius: 0.18,
      directDamage: 35,
      splashDamage: 75,
      splashRadius: 4.5,
      selfDamageFactor: 0.4,
      lifetime: 5,
    },
  },
];

export const WEAPON_COUNT = WEAPONS.length;

export function weaponBySlot(slot: number): WeaponConfig {
  return WEAPONS[Math.max(0, Math.min(WEAPON_COUNT - 1, slot | 0))]!;
}

/** Intervalle minimal entre deux tirs (s). */
export function fireInterval(w: WeaponConfig): number {
  return 60 / w.rpm;
}

/** Dégâts par plomb en fonction de la distance (avant multiplicateur tête). */
export function damageAtDistance(w: WeaponConfig, dist: number): number {
  if (dist > w.rangeMax) return 0;
  if (dist <= w.rangeFull) return w.damage;
  const t = (dist - w.rangeFull) / Math.max(0.001, w.rangeMax - w.rangeFull);
  return w.damage * (1 - t * (1 - w.minDamageFactor));
}

/** Dispersion effective (degrés) selon la visée, la vitesse et l'état au sol. */
export function effectiveSpread(
  w: WeaponConfig,
  aiming: boolean,
  horizontalSpeed: number,
  grounded: boolean,
): number {
  const base = aiming ? w.spreadAim : w.spreadHip;
  const moveFactor = 1 + w.movePenalty * Math.min(1.5, horizontalSpeed / 5.6);
  const air = grounded ? 1 : 1.8;
  // Le sniper visé reste parfait à l'arrêt, mais se dégrade en mouvement.
  const floor = aiming && base === 0 ? Math.min(1.5, horizontalSpeed / 5.6) + (grounded ? 0 : 1.5) : 0;
  return base * moveFactor * air + floor;
}
