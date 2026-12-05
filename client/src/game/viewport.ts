/**
 * Écran en hauteur (téléphone en portrait) : le champ de vision de Three.js est
 * vertical. Le garder tel quel en portrait réduit le champ horizontal à une
 * fente étroite (≈ 46° au lieu de 105° en 16:9) : l'image paraît écrasée et
 * zoomée. On élargit donc le champ vertical en portrait (« zoom » < 1 de la
 * caméra) pour garder une vue horizontale correcte, sans aller jusqu'à la
 * déformation fisheye d'un champ vertical extrême.
 */

/** En dessous de ce zoom, la vue serait trop déformée en haut et en bas. */
export const MIN_PORTRAIT_ZOOM = 0.6;

/** Zoom de la caméra selon le rapport largeur / hauteur (1 en paysage). */
export function portraitZoom(aspect: number): number {
  if (!(aspect > 0) || aspect >= 1) return 1;
  return Math.max(MIN_PORTRAIT_ZOOM, Math.sqrt(aspect));
}

/** Champs de vision réels (degrés) pour un champ vertical nominal, un rapport et un zoom. */
export function effectiveFov(fovDeg: number, aspect: number, zoom = portraitZoom(aspect)): { v: number; h: number } {
  const t = Math.tan((fovDeg * Math.PI) / 360) / zoom;
  const deg = (x: number) => (Math.atan(x) * 360) / Math.PI;
  return { v: deg(t), h: deg(t * aspect) };
}
