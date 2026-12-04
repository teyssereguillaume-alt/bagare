/**
 * Mode « Cache-cache » : à chaque manche, un joueur se cache, déguisé en objet
 * de l'arène, l'autre le cherche et doit lui tirer dessus. Les rôles
 * s'échangent à chaque manche.
 *
 * Toutes ces valeurs sont partagées par le client et le serveur.
 */
export const HIDESEEK = {
  /** Temps laissé au joueur caché pour se cacher (le chercheur a les yeux bandés), en s. */
  hideTime: 20,
  /** Temps du chercheur pour trouver le joueur caché, en s. */
  seekTime: 180,
  /** Recharge du bouton de déguisement (touche E), en s. */
  disguiseCooldown: 30,
  /** Un indice (onde) part du joueur caché toutes les … secondes de recherche. */
  hintEvery: 20,
  /** Rayon final de l'onde de l'indice (m). */
  hintRadius: 6,
  /**
   * Vie perdue par le chercheur à chaque tir qui ne touche pas le joueur caché
   * (on ne peut pas arroser tous les objets de l'arène).
   */
  missPenalty: 4,
  /**
   * Flashbang du joueur caché (touche G, pendant la recherche) : lancée comme
   * une grenade, elle éclate au bout de `flashFuse` s et aveugle le chercheur
   * `flashBlind` s s'il voit l'éclair (pas de mur entre eux, à moins de
   * `flashRange` m). Recharge : `flashCooldown` s.
   */
  flashBlind: 4,
  flashCooldown: 15,
  flashFuse: 1.2,
  flashRange: 30,
  /** Part finale de l'aveuglement pendant laquelle la vue revient (fondu). */
  flashFade: 0.15,
  /** Manches gagnées pour remporter le match. */
  target: 3,
  /** Nombre maximal de manches (ensuite : meilleur score, ou match nul). */
  maxRounds: 10,
  /** Arme interdite au chercheur (le lance-roquettes : ses éclats trouveraient tout). */
  bannedWeapon: 4,
} as const;
