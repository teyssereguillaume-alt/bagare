/**
 * Arène n°1 : l'usine de jouets abandonnée.
 * Carte symétrique par rotation de 180° autour de l'axe vertical pour garantir
 * l'équité entre les deux joueurs.
 */
import { box, mirrorBox, mirrorProp, ramp, scaleMap } from './builders';
import type { BoxDef, MapDef, PropDef, SpawnPair } from './types';

const HALF_X = 32;
const HALF_Z = 22;
const WALL_H = 12;

// ---------------------------------------------------------------------------
// Géométrie de la moitié « A » (sera dupliquée par symétrie)
// ---------------------------------------------------------------------------
const halfBoxes: BoxDef[] = [
  // Mur de protection de la zone d'apparition
  box('wall', [-23.5, 2, 0], [1, 4, 10], { color: 0xf2c14e }),
  box('crate', [-29.5, 0.75, -6], [1.5, 1.5, 1.5]),
  box('crate', [-28.5, 0.75, 7], [1.5, 1.5, 1.5]),

  // Tapis roulant (couverture basse) et machine d'emballage
  box('conveyor', [-9, 0.6, 4], [10, 1.2, 2]),
  box('machine', [-15.5, 1.6, 2.5], [2.4, 3.2, 3], { color: 0x4ea8de }),

  // Passerelle surélevée (perchoir de tireur d'élite) le long du mur nord
  box('platform', [-12, 3.4, -17.5], [16, 0.4, 5]),
  box('rail', [-12.5, 4.1, -15.1], [11, 1.0, 0.2]),
  box('pillar', [-19, 1.6, -15.6], [0.6, 3.2, 0.6]),
  box('pillar', [-12, 1.6, -15.6], [0.6, 3.2, 0.6]),
  box('pillar', [-5, 1.6, -15.6], [0.6, 3.2, 0.6]),
  ramp('x', 4.2, -4, -18.6, 0, 3.6, 2.8, 0xffd23f),
  box('crate', [-17.5, 4.35, -18.6], [1.5, 1.5, 1.5]),

  // Entrepôt des peluches (bâtiment avec toit accessible)
  box('wall', [-20, 2.25, 10], [0.5, 4.5, 8.5], { color: 0xe76f51 }),
  box('wall', [-12, 2.25, 7.5], [0.5, 4.5, 3], { color: 0xe76f51 }),
  box('wall', [-12, 2.25, 12.75], [0.5, 4.5, 2.5], { color: 0xe76f51 }),
  box('wall', [-12, 3.75, 10.25], [0.5, 1.5, 2.5], { color: 0xe76f51 }),
  box('wall', [-18.5, 2.25, 6], [3, 4.5, 0.5], { color: 0xe76f51 }),
  box('wall', [-13.5, 2.25, 6], [3, 4.5, 0.5], { color: 0xe76f51 }),
  box('wall', [-16, 3.75, 6], [2, 1.5, 0.5], { color: 0xe76f51 }),
  box('wall', [-16, 2.25, 14], [8.5, 4.5, 0.5], { color: 0xe76f51 }),
  box('platform', [-16, 4.7, 10], [8.5, 0.4, 8.5], { color: 0x9c6644 }),
  ramp('z', 2, 11, -21.5, 0, 4.9, 2.5, 0xffd23f),
  box('crate', [-14, 5.65, 12], [1.5, 1.5, 1.5]),
  box('crate', [-18.2, 0.75, 12.2], [1.5, 1.5, 1.5]),

  // Cubes de jouets géants (lettres)
  box('block', [-8, 0.8, -8], [1.6, 1.6, 1.6], { color: 0xef476f, label: 'D' }),
  box('block', [-9.7, 0.8, -8.3], [1.6, 1.6, 1.6], { color: 0x06d6a0, label: 'U', rot: { axis: 'y', angle: 0.3 } }),
  box('block', [-8.8, 2.4, -8.1], [1.6, 1.6, 1.6], { color: 0xffd166, label: 'E', rot: { axis: 'y', angle: -0.2 } }),
  box('block', [-4, 0.8, 11], [1.6, 1.6, 1.6], { color: 0x118ab2, label: 'L' }),
  box('block', [-26, 0.8, 10.5], [1.6, 1.6, 1.6], { color: 0xff9f1c, label: 'Z' }),

  // Piles de caisses
  box('crate', [-16, 0.75, -4], [1.5, 1.5, 1.5]),
  box('crate', [-16, 0.75, -2.4], [1.5, 1.5, 1.5]),
  box('crate', [-16, 2.25, -3.2], [1.5, 1.5, 1.5]),
  box('crate', [-5.5, 0.75, -12], [1.5, 1.5, 1.5]),
  box('crate', [-26, 0.75, -11], [1.5, 1.5, 1.5]),

  // Conteneur de livraison
  box('container', [-25, 1.5, -18], [5, 3, 2.6], { color: 0x3a86ff }),

  // Train jouet (wagon + locomotive)
  box('container', [-3.5, 0.9, 16], [3.6, 1.8, 1.8], { color: 0xff595e }),
  box('container', [1, 1.1, 16], [3, 2.2, 2], { color: 0x1982c4 }),

  // Piliers porteurs
  box('pillar', [-10.5, WALL_H / 2, -10.5], [1, WALL_H, 1]),
  box('pillar', [-9.5, WALL_H / 2, 10.5], [1, WALL_H, 1]),

  // Collisions des grands décors (nounours, robot)
  box('invisible', [-30.2, 1.6, -20.4], [3, 3.2, 2.6]),
  box('invisible', [-30.8, 1.8, 15.5], [2.2, 3.6, 2.2]),
  box('invisible', [-31.5, 0.6, -2.5], [1.1, 1.2, 1.1]),
  box('invisible', [-31.5, 0.6, 2.6], [1.1, 1.2, 1.1]),
  box('invisible', [-27.5, 1.5, -15.2], [1.1, 3, 1.1]),
];

const halfProps: PropDef[] = [
  { type: 'teddy', pos: [-30.2, 0, -20.4], rotY: 0.6, scale: 2.2, color: 0xc98b55 },
  { type: 'robot', pos: [-30.8, 0, 15.5], rotY: 1.9, scale: 1.8, color: 0x8ecae6 },
  { type: 'duck', pos: [-22, 0, -21.2], rotY: 2.2, scale: 0.8 },
  { type: 'duck', pos: [-6.5, 1.2, 4], rotY: 1.2, scale: 0.6 },
  { type: 'duck', pos: [-13.6, 0, 7.4], rotY: -0.5, scale: 0.7 },
  { type: 'ball', pos: [-20.5, 0, -6.5], scale: 1.1, color: 0xef476f },
  { type: 'ball', pos: [-2.5, 0, -6], scale: 0.7, color: 0x06d6a0 },
  { type: 'barrel', pos: [-31.5, 0, -2.5], scale: 1 },
  { type: 'barrel', pos: [-31.5, 0, 2.6], scale: 1 },
  { type: 'gear', pos: [-32.4, 7, -10], rotY: Math.PI / 2, scale: 2.6, color: 0xffd23f },
  { type: 'gear', pos: [-32.4, 8.2, 6], rotY: Math.PI / 2, scale: 1.8, color: 0xff8c42 },
  { type: 'gear', pos: [-8, 8, -22.4], rotY: 0, scale: 2.2, color: 0x4ea8de },
  { type: 'poster', pos: [-32.45, 4.5, 0], rotY: Math.PI / 2, scale: 1.6, text: 'DUEL ZONE' },
  { type: 'poster', pos: [-20, 6, -22.45], rotY: 0, scale: 1.3, text: 'JOUETS & CIE' },
  { type: 'poster', pos: [-4, 3, 22.45], rotY: Math.PI, scale: 1.1, text: 'ATTENTION CANARDS' },
  { type: 'sign', pos: [-12, 5.4, 6.2], rotY: Math.PI, scale: 1, text: 'PELUCHES' },
  { type: 'lamp', pos: [-16, 11.5, -10], scale: 1 },
  { type: 'lamp', pos: [-16, 11.5, 10], scale: 1 },
  { type: 'lamp', pos: [-4, 11.5, 0], scale: 1 },
  { type: 'pipe', pos: [-20, 10, 0], rotY: 0, scale: 1 },
  { type: 'rocket', pos: [-27.5, 0, -15.2], rotY: 0.3, scale: 1.2, color: 0xff595e },
  { type: 'train', pos: [-1, 0, 16], scale: 1 },
];

const boxes: BoxDef[] = [
  // Sol et murs extérieurs
  box('floor', [0, -0.5, 0], [HALF_X * 2 + 2, 1, HALF_Z * 2 + 2]),
  box('wall', [0, WALL_H / 2, -HALF_Z - 0.5], [HALF_X * 2 + 2, WALL_H, 1]),
  box('wall', [0, WALL_H / 2, HALF_Z + 0.5], [HALF_X * 2 + 2, WALL_H, 1]),
  box('wall', [-HALF_X - 0.5, WALL_H / 2, 0], [1, WALL_H, HALF_Z * 2 + 2]),
  box('wall', [HALF_X + 0.5, WALL_H / 2, 0], [1, WALL_H, HALF_Z * 2 + 2]),
  // Plafond invisible (les projectiles explosent dessus)
  box('invisible', [0, WALL_H + 0.5, 0], [HALF_X * 2 + 2, 1, HALF_Z * 2 + 2]),
  // Presse géante au centre (bloque la ligne de vue entre les apparitions)
  box('machine', [0, 3, 0], [5, 6, 5], { color: 0xff6b6b }),
  ...halfBoxes,
  ...halfBoxes.map(mirrorBox),
];

const props: PropDef[] = [
  { type: 'sign', pos: [0, 6.6, 2.55], rotY: 0, scale: 1.4, text: 'PRESSE-O-MATIC' },
  { type: 'sign', pos: [0, 6.6, -2.55], rotY: Math.PI, scale: 1.4, text: 'PRESSE-O-MATIC' },
  ...halfProps,
  ...halfProps.map(mirrorProp),
];

const SPAWN_Y = 1.0;
const spawns: SpawnPair[] = [
  { a: { pos: [-28, SPAWN_Y, 0], yaw: -Math.PI / 2 }, b: { pos: [28, SPAWN_Y, 0], yaw: Math.PI / 2 } },
  { a: { pos: [-28, SPAWN_Y, 18], yaw: -Math.PI / 2 }, b: { pos: [28, SPAWN_Y, -18], yaw: Math.PI / 2 } },
  { a: { pos: [-16, SPAWN_Y, 10], yaw: -Math.PI / 2 }, b: { pos: [16, SPAWN_Y, -10], yaw: Math.PI / 2 } },
];

export const TOY_FACTORY: MapDef = scaleMap({
  id: 'toy-factory',
  name: 'Usine de jouets',
  description: 'Une usine de jouets abandonnée : passerelles, entrepôts et tapis roulants.',
  style: 'factory',
  showcase: { pos: [0, 9], angle: 0, orbitRadius: 11, orbitHeight: 2.2 },
  decals: [],
  halfSize: [HALF_X, HALF_Z],
  killY: -15,
  boxes,
  props,
  spawns,
  // Trousses de soin (moitié ouest ; symétriques ajoutées automatiquement)
  medkitSpots: [[-14.5, 0, 0.5], [-27.5, 0, -20.5], [-3, 0, -20.5], [-2.5, 0, 21], [-12, 3.6, -17.5]],
  theme: {
    sky: 0x8fd3ff,
    fog: 0xbfe3ff,
    fogNear: 40,
    fogFar: 110,
    ambient: 0xfff1d6,
    sun: 0xfff3c4,
    floor: 0x9aa5b1,
    wall: 0xf2c14e,
  },
});
