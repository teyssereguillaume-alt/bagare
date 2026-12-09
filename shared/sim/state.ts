import { WEAPONS } from '../constants/weapons';

/**
 * État simulé d'un joueur. Identique côté client (prédiction) et serveur
 * (autorité). Sérialisable en JSON pour la réconciliation.
 */
export interface SimState {
  /** Position du centre de la capsule. */
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  grounded: boolean;
  /** Le joueur ne peut ni bouger ni tirer (compte à rebours, fin de manche…). */
  frozen: boolean;
  alive: boolean;
  aiming: boolean;
  sprinting: boolean;
  /** Bouton de saut maintenu au pas précédent (saut sur front montant). */
  jumpHeld: boolean;
  /** Gâchette maintenue au pas précédent (armes semi-automatiques). */
  trigger: boolean;
  weapon: number;
  mag: number[];
  reserve: number[];
  /** Temps avant le prochain tir possible (s). */
  cooldown: number;
  /** Temps de rechargement restant (s), 0 si inactif. */
  reload: number;
  /** Temps de changement d'arme restant (s). */
  switchT: number;
  /** Arme imposée par le mode de jeu (-1 : choix libre). */
  lockedWeapon: number;
  /** Armes possédées (bit i : WEAPONS[i]) ; toutes, sauf en Bedwars (achetées au marchand). */
  owned: number;
  /** Posture imposée par le mode (STANCE : 0 libre, 1 chasseur, 2 à quatre pattes). */
  stance: number;
}

/** Toutes les armes possédées. */
export const ALL_WEAPONS = (1 << WEAPONS.length) - 1;

/** L'arme `i` est-elle possédée ? */
export function ownsWeapon(s: SimState, i: number): boolean {
  return (s.owned & (1 << i)) !== 0;
}

export function createSimState(x: number, y: number, z: number, yaw: number): SimState {
  return {
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw,
    pitch: 0,
    grounded: false,
    frozen: true,
    alive: true,
    aiming: false,
    sprinting: false,
    jumpHeld: false,
    trigger: false,
    weapon: 1,
    mag: WEAPONS.map((w) => w.magSize),
    reserve: WEAPONS.map((w) => w.reserve),
    cooldown: 0,
    reload: 0,
    switchT: 0,
    lockedWeapon: -1,
    owned: ALL_WEAPONS,
    stance: 0,
  };
}

export function cloneSimState(s: SimState): SimState {
  return { ...s, mag: s.mag.slice(), reserve: s.reserve.slice() };
}

/** Recharge complètement les munitions (début de manche). */
export function refillAmmo(s: SimState): void {
  s.mag = WEAPONS.map((w) => w.magSize);
  s.reserve = WEAPONS.map((w) => w.reserve);
  s.cooldown = 0;
  s.reload = 0;
  s.switchT = 0;
}
