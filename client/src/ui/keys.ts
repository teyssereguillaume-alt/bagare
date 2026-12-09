/**
 * Textes des commandes, selon l'appareil : touches du clavier sur ordinateur,
 * boutons à l'écran sur téléphone ou tablette.
 */
let touch = false;

export function setTouchLabels(on: boolean): void {
  touch = on;
}

export function isTouchLabels(): boolean {
  return touch;
}

/** Libellés des commandes (« E » sur ordinateur, « ⚡ » sur mobile…). */
export const keyLabel = {
  ability: () => (touch ? '⚡' : 'E'),
  grenade: () => (touch ? '💣' : 'G'),
  /** Cache-cache : changer d'objet, flashbang. */
  swap: () => (touch ? '🔄' : 'E'),
  flash: () => (touch ? '✨' : 'G'),
  aim: () => (touch ? 'bouton 🔍' : 'clic droit'),
  move: () => (touch ? 'joystick' : 'ZQSD'),
  next: () => (touch ? 'bouton SAUT' : 'clic ou Espace'),
  /** Piégeur : poser une mine. */
  mine: () => (touch ? 'Le bouton MINE' : 'Clic gauche ou G'),
  /** Mode Explosif : la touche G lance une grenade, la mine reste au clic. */
  mineExplosive: () => (touch ? 'Le bouton MINE' : 'Clic gauche'),
  /** Corps à corps : coup de couteau. */
  fire: () => (touch ? 'Bouton 🔪' : 'Clic gauche'),
  /** Bedwars : détruire un lit (maintenu). */
  use: () => (touch ? '🛏️ LIT' : 'F'),
  /** Bedwars : ouvrir la boutique à côté du marchand. */
  shop: () => (touch ? 'bouton 🛒 BOUTIQUE' : 'touche F'),
  /** Bedwars : mode construction, pose et changement de bloc. */
  build: () => (touch ? 'bouton 🧱 BLOCS' : 'B (ou 6)'),
  place: () => (touch ? 'POSER' : 'clic gauche'),
  blockType: () => (touch ? 'BLOC' : 'clic droit ou molette'),
  resume: () => (touch ? 'Touche l’écran pour reprendre' : 'Clique pour reprendre le contrôle'),
};
