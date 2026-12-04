/**
 * Classes de personnage : chacune possède un atout (touche E) à durée limitée,
 * déclenché et chronométré par le serveur (autorité).
 */

export type ClassId = 'stealth' | 'support' | 'action';

export interface ClassConfig {
  id: ClassId;
  /** Nom affiché de la classe. */
  name: string;
  /** Nom de l'atout. */
  ability: string;
  description: string;
  /** Durée de l'atout (s). */
  duration: number;
  /** Temps de recharge après la fin de l'atout (s). L'atout est prêt au début de chaque manche. */
  cooldown: number;
  /** Couleur d'interface. */
  color: string;
}

export const CLASSES: readonly ClassConfig[] = [
  {
    id: 'stealth',
    name: 'Discrète',
    ability: 'Camouflage',
    description: 'Invisible pendant 5 s : l’adversaire ne te voit plus et n’entend plus tes pas (tes tirs te trahissent).',
    duration: 5,
    cooldown: 25,
    color: '#8e5cf7',
  },
  {
    id: 'support',
    name: 'Support',
    ability: 'Radar sonore',
    description: 'Pendant 5 s, indique la direction des pas et des tirs de l’adversaire, même invisible.',
    duration: 5,
    cooldown: 20,
    color: '#22c7b8',
  },
  {
    id: 'action',
    name: 'Action',
    ability: 'Blindage',
    description: 'Pendant 3 s, encaisse les tirs : seulement 25 % des dégâts subis, et pas d’élimination en un coup en mort subite.',
    duration: 3,
    cooldown: 25,
    color: '#ff6b35',
  },
];

export const DEFAULT_CLASS: ClassId = 'action';

/** Part des dégâts subis pendant le Blindage. */
export const ARMOR_DAMAGE_FACTOR = 0.25;

/** Distance parcourue au sol entre deux bruits de pas signalés par le radar (m). */
export const RADAR_STEP_DISTANCE = 2.2;

export function isClassId(v: unknown): v is ClassId {
  return typeof v === 'string' && CLASSES.some((c) => c.id === v);
}

export function getClass(id: ClassId): ClassConfig {
  return CLASSES.find((c) => c.id === id) ?? CLASSES[2]!;
}

export function classIndex(id: ClassId): number {
  return Math.max(0, CLASSES.findIndex((c) => c.id === id));
}
