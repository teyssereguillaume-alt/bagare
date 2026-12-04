/**
 * Commandes tactiles → entrées du jeu. Le joystick virtuel produit les mêmes
 * touches (avancer, reculer, gauche, droite, courir) que le clavier : le
 * serveur ne fait aucune différence entre un joueur sur mobile et sur PC.
 */
import { KEY } from '@shared/types/protocol';

/** En dessous de cette inclinaison (0..1), le joystick ne fait rien. */
export const STICK_DEAD_ZONE = 0.22;
/** Au-delà de cette inclinaison vers l'avant, le joueur court. */
export const STICK_SPRINT = 0.92;
/** Rayon du joystick à l'écran (px). */
export const STICK_RADIUS = 58;
/** Glisser le doigt de 1 px équivaut à ce déplacement de souris (avant la sensibilité). */
export const TOUCH_LOOK_SCALE = 1.7;

// Composante (cosinus) au-delà de laquelle une direction est prise en compte :
// 8 secteurs de 45°, chaque diagonale combinant deux touches.
const AXIS = Math.cos((67.5 * Math.PI) / 180);
// Course : seulement si le joystick est poussé franchement vers l'avant (±25°).
const SPRINT_AXIS = Math.cos((25 * Math.PI) / 180);

/**
 * Inclinaison du joystick (x vers la droite, y vers le bas, en fraction du
 * rayon) → bits de déplacement.
 */
export function stickToKeys(x: number, y: number): number {
  const m = Math.hypot(x, y);
  if (!(m >= STICK_DEAD_ZONE)) return 0;
  const fwd = -y / m;
  const side = x / m;
  let bits = 0;
  if (fwd > AXIS) bits |= KEY.forward;
  else if (fwd < -AXIS) bits |= KEY.back;
  if (side > AXIS) bits |= KEY.right;
  else if (side < -AXIS) bits |= KEY.left;
  if (Math.min(1, m) >= STICK_SPRINT && fwd >= SPRINT_AXIS) bits |= KEY.sprint;
  return bits;
}

/** Position du doigt relative au centre du joystick → inclinaison bornée au rayon. */
export function stickVector(dx: number, dy: number, radius = STICK_RADIUS): { x: number; y: number } {
  const m = Math.hypot(dx, dy);
  const k = m > radius ? radius / m : 1;
  return { x: (dx * k) / radius, y: (dy * k) / radius };
}

/** Choix automatique : écran tactile comme pointeur principal (téléphones, tablettes). */
export function prefersTouch(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const noHover = typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;
  return coarse && (noHover || (navigator.maxTouchPoints ?? 0) > 0);
}
