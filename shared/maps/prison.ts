/**
 * Arène n°5 : le pénitencier.
 * Tout se passe à l'intérieur, sous un plafond de béton percé au-dessus de la
 * cour centrale (ciel ouvert). Au milieu de la cour, grillagée, un mirador
 * coupe la ligne de vue entre les apparitions. De chaque côté : un bloc de
 * cellules à barreaux, surmonté d'une coursive (perchoir de tireur), et un
 * réfectoire. Les barreaux et le grillage arrêtent les déplacements mais pas
 * les balles ni la vue (boîtes « bars » / « fence », comme les barrières).
 *
 * Carte symétrique par rotation de 180° autour de l'axe vertical (équité).
 */
import { box, enclosure, hollowBuilding, mirrorBox, mirrorDecal, mirrorProp, rail, ramp, scaleMap, symmetric } from './builders';
import type { BoxDef, DecalDef, MapDef, PropDef, SpawnPair } from './types';

const HALF_X = 30;
const HALF_Z = 20;
/** Hauteur sous plafond. */
const WALL_H = 9;
/** Cour centrale à ciel ouvert (demi-dimensions). */
const YARD_X = 9;
const YARD_Z = 7;

const CELL_WALL = 0x9fb8a8;
const CANTEEN_WALL = 0xdcc9a0;
const BARRIER = 0xb0b7c0;

/** Bloc de cellules nord-ouest : 5 cellules de 4 m, barreaux côté sud avec une porte ouverte. */
function cellBlock(): BoxDef[] {
  const out: BoxDef[] = [];
  const back = -HALF_Z;
  const front = -14.5;
  const depth = front - back;
  const midZ = (front + back) / 2;
  for (let i = 0; i < 5; i++) {
    const x0 = -HALF_X + i * 4;
    // Cloison est de la cellule (la première s'appuie sur le mur d'enceinte).
    out.push(box('wall', [x0 + 4, 1.6, midZ], [0.4, 3.2, depth], { color: CELL_WALL }));
    // Barreaux sur 2 m, puis porte ouverte de 1,6 m.
    out.push(box('bars', [x0 + 1.2, 1.6, front], [2, 3.2, 0.12]));
    // Lit superposé contre la cloison ouest, au fond.
    out.push(box('invisible', [x0 + 0.75, 0.9, back + 1.1], [0.95, 1.8, 2.1]));
    // Toilettes au fond, côté est.
    out.push(box('invisible', [x0 + 3.3, 0.4, back + 0.45], [0.5, 0.8, 0.7]));
  }
  // Coursive sur le toit des cellules, prolongée de 2 m devant les barreaux.
  out.push(box('platform', [-20, 3.4, -16.25], [20.4, 0.4, 7.5]));
  out.push(box('pillar', [-27, 1.6, -12.75], [0.4, 3.2, 0.4]));
  out.push(box('pillar', [-20, 1.6, -12.75], [0.4, 3.2, 0.4]));
  out.push(box('pillar', [-13, 1.6, -12.75], [0.4, 3.2, 0.4]));
  out.push(rail('x', -20, -12.6, 20, 3.6));
  out.push(rail('z', -10, -17.25, 5.2, 3.6));
  // Escalier d'accès (au bout du bloc, côté cour).
  out.push(ramp('x', -1.5, -10, -13.5, 0, 3.6, 2));
  return out;
}

const halfBoxes: BoxDef[] = [
  ...cellBlock(),

  // Réfectoire (bâtiment creux), portes côté nord et côté est
  ...hollowBuilding(-19, 14.4, 14, 11, 3.6, ['n', 'e'], CANTEEN_WALL, 0x7d8794),
  box('crate', [-21.5, 0.4, 12], [4, 0.8, 1.2]),
  box('crate', [-21.5, 0.4, 16.5], [4, 0.8, 1.2]),
  box('crate', [-16, 0.4, 12], [4, 0.8, 1.2]),
  box('crate', [-16, 0.4, 16.5], [4, 0.8, 1.2]),
  // Comptoir de service
  box('crate', [-24.9, 0.55, 14.4], [1.2, 1.1, 5]),

  // Mur du parloir : protège la zone d'apparition
  box('wall', [-23.5, 2, 0], [1, 4, 10], { color: 0xc9c4b8 }),
  // Poste de garde (écrans de surveillance)
  box('console', [-20, 0.55, 6.2], [2, 1.1, 0.9]),

  // Couverts du hall : murets de béton, cartons, chariots de linge
  box('wall', [-16, 0.6, -2.5], [0.6, 1.2, 4], { color: BARRIER }),
  box('wall', [-6, 0.6, -10], [4, 1.2, 0.6], { color: BARRIER }),
  box('crate', [-13, 0.75, 4.5], [1.5, 1.5, 1.5]),
  box('crate', [-13, 0.75, 6], [1.5, 1.5, 1.5]),
  box('crate', [-13, 2.25, 5.25], [1.5, 1.5, 1.5]),
  box('crate', [-21, 0.75, -5.5], [1.5, 1.5, 1.5]),
  box('invisible', [-27.5, 0.6, -7.5], [1.4, 1.2, 0.9]),
  box('invisible', [-18.5, 0.6, -10], [1.4, 1.2, 0.9]),

  // Piliers porteurs du plafond
  box('pillar', [-12, WALL_H / 2, -9.5], [1, WALL_H, 1]),
  box('pillar', [-22, WALL_H / 2, 6.5], [1, WALL_H, 1]),

  // Cour : grillage (portails au milieu des côtés nord et sud, et à un bout des côtés est et ouest)
  box('fence', [-6, 1.5, -YARD_Z], [6, 3, 0.1]),
  box('fence', [-6, 1.5, YARD_Z], [6, 3, 0.1]),
  box('fence', [-YARD_X, 1.5, 1.25], [0.1, 3, 11.5]),
  // Panier de basket (poteau) et banc de musculation
  box('invisible', [-8.55, 1.6, 0], [0.3, 3.2, 0.3]),
  box('invisible', [-4.5, 0.45, 4.6], [1.7, 0.9, 0.7]),
  box('invisible', [-5, 0.5, -6.6], [1.9, 1, 0.55]),

  // Plafond (invisible ; dessiné par le client) autour de l'ouverture de la cour
  box('invisible', [0, WALL_H + 0.5, -(HALF_Z + 1 + YARD_Z) / 2], [HALF_X * 2 + 2, 1, HALF_Z + 1 - YARD_Z]),
  box('invisible', [-(HALF_X + 1 + YARD_X) / 2, WALL_H + 0.5, 0], [HALF_X + 1 - YARD_X, 1, YARD_Z * 2]),
];

const halfProps: PropDef[] = [
  // Cellules : lits superposés et toilettes
  ...[0, 1, 2, 3, 4].flatMap((i): PropDef[] => [
    { type: 'bunk', pos: [-HALF_X + i * 4 + 0.75, 0, -HALF_Z + 1.1], scale: 1 },
    { type: 'toilet', pos: [-HALF_X + i * 4 + 3.3, 0, -HALF_Z + 0.45], rotY: 0, scale: 1 },
  ]),
  // Cour
  { type: 'hoop', pos: [-8.55, 0, 0], rotY: Math.PI / 2, scale: 1 },
  { type: 'weights', pos: [-4.5, 0, 4.6], rotY: 0, scale: 1 },
  { type: 'bench', pos: [-5, 0, -6.6], rotY: 0, scale: 1 },
  // Hall
  { type: 'laundry', pos: [-27.5, 0, -7.5], rotY: 0.2, scale: 1 },
  { type: 'laundry', pos: [-18.5, 0, -10], rotY: -0.3, scale: 1 },
  // Éclairage et caméras de surveillance
  { type: 'lamp', pos: [-20, 8.4, -9], scale: 1 },
  { type: 'lamp', pos: [-17, 8.4, 3], scale: 1 },
  { type: 'lamp', pos: [-5, 8.4, -14], scale: 1 },
  { type: 'lamp', pos: [-27, 8.4, 12], scale: 1 },
  { type: 'camera', pos: [-29.6, 6.5, -6], rotY: Math.PI / 2, scale: 1 },
  { type: 'camera', pos: [-11, 6.5, 19.6], rotY: Math.PI, scale: 1 },
  { type: 'poster', pos: [-29.95, 4.5, 3], rotY: Math.PI / 2, scale: 1.5, text: 'DUEL ZONE' },
  { type: 'sign', pos: [-23.5, 4.6, 0], rotY: Math.PI / 2, scale: 0.8, text: 'PARLOIR' },
  { type: 'sign', pos: [-19, 3.25, 8.6], rotY: Math.PI, scale: 0.9, text: 'RÉFECTOIRE' },
];

const halfDecals: DecalDef[] = [{ type: 'stripes', pos: [-27, 0], size: [5, 9] }];

const boxes: BoxDef[] = [
  ...enclosure(HALF_X, HALF_Z, WALL_H),
  // Mirador au centre de la cour (bloque la ligne de vue entre les apparitions) et sa cabine
  box('tower', [0, 3, 0], [3, 6, 3]),
  box('invisible', [0, 7.1, 0], [4.2, 2.2, 4.2]),
  ...symmetric(halfBoxes, mirrorBox),
];

const props: PropDef[] = [
  // Panneaux : textes différents de chaque côté (pas de symétrie)
  { type: 'sign', pos: [-20, 5.3, -12.45], rotY: 0, scale: 1, text: 'BLOC A' },
  { type: 'sign', pos: [20, 5.3, 12.45], rotY: Math.PI, scale: 1, text: 'BLOC B' },
  ...symmetric(halfProps, mirrorProp),
];

const decals: DecalDef[] = [{ type: 'court', pos: [0, 0], size: [YARD_X * 2, YARD_Z * 2] }, ...symmetric(halfDecals, mirrorDecal)];

const SPAWN_Y = 1.0;
const spawns: SpawnPair[] = [
  { a: { pos: [-27.5, SPAWN_Y, 0], yaw: -Math.PI / 2 }, b: { pos: [27.5, SPAWN_Y, 0], yaw: Math.PI / 2 } },
  { a: { pos: [-27, SPAWN_Y, -9.5], yaw: -Math.PI / 2 }, b: { pos: [27, SPAWN_Y, 9.5], yaw: Math.PI / 2 } },
  { a: { pos: [-28, SPAWN_Y, 6.5], yaw: -Math.PI / 2 }, b: { pos: [28, SPAWN_Y, -6.5], yaw: Math.PI / 2 } },
];

export const PRISON: MapDef = scaleMap({
  id: 'prison',
  name: 'Pénitencier',
  description: 'Un pénitencier : blocs de cellules à barreaux, coursives, réfectoire et cour grillagée sous le mirador.',
  style: 'prison',
  showcase: { pos: [0, 4.5], angle: 0, orbitRadius: 9, orbitHeight: 2.4 },
  decals,
  halfSize: [HALF_X, HALF_Z],
  killY: -15,
  boxes,
  props,
  spawns,
  // Trousses de soin (moitié ouest ; symétriques ajoutées automatiquement)
  medkitSpots: [[-27.5, 0, -16], [-14, 0, 18], [-24, 3.6, -14], [-2.5, 0, -5], [-16, 0, -8]],
  theme: {
    sky: 0x9fb4c7,
    fog: 0x8d96a3,
    fogNear: 40,
    fogFar: 120,
    ambient: 0xe8edf2,
    sun: 0xfff4dc,
    floor: 0x9aa1aa,
    wall: 0xc9c4b8,
  },
});
