/**
 * Description déclarative d'une arène. La géométrie de collision (boîtes) est
 * partagée par le client et le serveur ; le client ajoute les décors visuels.
 */

export type BoxKind =
  | 'floor'
  | 'wall'
  | 'crate'
  | 'block'
  | 'platform'
  | 'ramp'
  | 'pillar'
  | 'machine'
  | 'conveyor'
  | 'container'
  | 'rail'
  | 'invisible'
  /** Invisible, n'arrête que les déplacements (ni les balles, ni la vue). */
  | 'barrier'
  // Ville miniature
  | 'building'
  | 'car'
  | 'planter'
  // Base spatiale
  | 'reactor'
  | 'console'
  // Arène désertique
  | 'rock'
  // Pénitencier
  /** Barreaux de cellule : arrêtent les déplacements, pas les balles ni la vue. */
  | 'bars'
  /** Grillage de la cour : arrêtent les déplacements, pas les balles ni la vue. */
  | 'fence'
  /** Mirador (fût de béton ; cabine et projecteur dessinés par le client). */
  | 'tower'
  // Archipel (Bedwars)
  /** Île flottante (herbe dessus, roche dessous). */
  | 'island'
  /** Pont de planches entre deux îles. */
  | 'bridge';

export interface BoxDef {
  /** Centre de la boîte. */
  pos: [number, number, number];
  /** Dimensions complètes (largeur X, hauteur Y, profondeur Z). */
  size: [number, number, number];
  /** Rotation optionnelle autour d'un seul axe (radians). */
  rot?: { axis: 'x' | 'y' | 'z'; angle: number };
  kind: BoxKind;
  color?: number;
  /** Lettre pour les cubes de jouet géants, enseigne pour les bâtiments. */
  label?: string;
}

/** Marquage au sol purement visuel (route, passage piéton, eau…). */
export type DecalType = 'road' | 'crosswalk' | 'sidewalk' | 'grass' | 'water' | 'helipad' | 'stripes' | 'sand' | 'court';

export interface DecalDef {
  type: DecalType;
  /** Centre (X, Z). */
  pos: [number, number];
  /** Dimensions (X, Z). */
  size: [number, number];
}

/** Habillage visuel général d'une arène (textures, ciel, toit). */
export type MapStyle = 'factory' | 'city' | 'space' | 'desert' | 'prison' | 'sky';

/** Point de vue des écrans de menu, de salon et de fin de match. */
export interface Showcase {
  /** Position (X, Z) où se tiennent les personnages, dans une zone dégagée. */
  pos: [number, number];
  /** Direction (lacet) depuis les personnages vers la caméra. */
  angle: number;
  /** Rayon et hauteur de la caméra tournante du menu. */
  orbitRadius: number;
  orbitHeight: number;
}

export interface SpawnPoint {
  pos: [number, number, number];
  yaw: number;
}

/** Paire de points d'apparition opposés sans ligne de vue directe. */
export interface SpawnPair {
  a: SpawnPoint;
  b: SpawnPoint;
}

export type PropType =
  | 'teddy'
  | 'duck'
  | 'robot'
  | 'ball'
  | 'gear'
  | 'lamp'
  | 'poster'
  | 'barrel'
  | 'train'
  | 'rocket'
  | 'pipe'
  | 'sign'
  // Ville miniature
  | 'tree'
  | 'streetlamp'
  | 'hydrant'
  | 'bench'
  | 'clock'
  // Base spatiale
  | 'antenna'
  | 'dish'
  | 'flag'
  // Arène désertique
  | 'cactus'
  | 'palm'
  | 'tent'
  | 'skull'
  // Pénitencier
  | 'bunk'
  | 'toilet'
  | 'hoop'
  | 'weights'
  | 'laundry'
  | 'camera';

/** Décor purement visuel (sans collision, ou collision déjà couverte par une boîte). */
/** Base d'un joueur (Bedwars) : point d'apparition et lit à défendre. */
export interface BaseDef {
  spawn: SpawnPoint;
  /** Centre du lit (posé au sol) et orientation (lacet) de sa longueur. */
  bed: { pos: [number, number, number]; yaw: number };
  /** Marchand de la base (pieds au sol) et orientation. */
  merchant: { pos: [number, number, number]; yaw: number };
  /** Forge de la base (centre, au sol) : les pièces s'y accumulent. */
  forge: [number, number, number];
}

export interface PropDef {
  type: PropType;
  pos: [number, number, number];
  rotY?: number;
  scale?: number;
  color?: number;
  text?: string;
}

export interface MapTheme {
  sky: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  ambient: number;
  sun: number;
  floor: number;
  wall: number;
}

export interface MapDef {
  id: string;
  name: string;
  description: string;
  style: MapStyle;
  showcase: Showcase;
  decals: DecalDef[];
  /** Demi-dimensions de la zone jouable (X, Z). */
  halfSize: [number, number];
  /** Altitude sous laquelle un joueur est considéré hors limites. */
  killY: number;
  boxes: BoxDef[];
  props: PropDef[];
  spawns: SpawnPair[];
  /**
   * Emplacements possibles des trousses de soin sur une moitié de la carte
   * (x, hauteur du sol, z). Chaque emplacement a son symétrique (-x, -z) :
   * à chaque manche, des paires sont tirées au sort (équité entre les camps).
   */
  medkitSpots: [number, number, number][];
  theme: MapTheme;
  /** Facteur d'agrandissement appliqué à la description d'origine (1 : taille d'origine). */
  scale?: number;
  /** Bases des joueurs (Bedwars), dans l'ordre autour de l'arène. */
  bases?: BaseDef[];
  /** Arène réservée à un mode (identifiant du mode) : grisée dans le salon pour les autres. */
  modeOnly?: string;
}
