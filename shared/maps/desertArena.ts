/**
 * Arène n°4 : l'arène désertique.
 * Un canyon fermé par des falaises. Au centre, une pyramide à gradins (on y
 * grimpe en sautant) surmontée d'un obélisque qui coupe la ligne de vue.
 * Ruines pour le combat rapproché, tour de guet pour le tir à longue
 * distance, arche rocheuse, oasis et étal de marché.
 */
import { box, enclosure, mirrorBox, mirrorDecal, mirrorProp, rail, ramp, scaleMap, symmetric } from './builders';
import type { BoxDef, DecalDef, MapDef, PropDef, SpawnPair } from './types';

const HALF_X = 32;
const HALF_Z = 22;
const CLIFF_H = 12;
const WOOD = 0xb07d4f;

const halfBoxes: BoxDef[] = [
  // Rocher protégeant la zone d'apparition principale
  box('rock', [-24, 1.5, 0], [2.5, 3, 6]),

  // Rochers irréguliers au pied des falaises (relief et couverts)
  box('rock', [-31, 3, -12], [2.5, 6, 6]),
  box('rock', [-20, 2, -21], [7, 4, 2.5]),
  box('rock', [-31, 2.5, 9], [2.5, 5, 4]),
  box('rock', [-8, 1.5, 21], [5, 3, 2.5]),

  // Ruines (sans toit) : combat rapproché
  box('wall', [-20, 1.5, -10], [0.6, 3, 8], { color: 0xe9c46a }),
  box('wall', [-17.5, 1.25, -14], [5, 2.5, 0.6], { color: 0xe9c46a }),
  box('wall', [-12.6, 1.75, -14], [1.2, 3.5, 0.6], { color: 0xe9c46a }),
  box('wall', [-12, 2, -11.5], [0.6, 4, 4], { color: 0xe9c46a }),
  box('wall', [-18, 1, -6], [4, 2, 0.6], { color: 0xe9c46a }),
  box('pillar', [-16, 1.2, -10], [0.8, 2.4, 0.8], { color: 0xe9c46a }),
  box('pillar', [-14, 0.6, -8], [0.8, 1.2, 0.8], { color: 0xe9c46a }),

  // Tour de guet (position haute)
  box('platform', [-14, 4.5, 14], [5, 0.4, 5], { color: WOOD }),
  ramp('x', -3, -11.5, 14, 0, 4.7, 2.4, WOOD),
  rail('x', -14, 16.4, 5, 4.7),
  rail('x', -14.6, 11.6, 3.8, 4.7),
  rail('z', -16.4, 14, 5, 4.7),
  box('pillar', [-16.2, 2.15, 11.8], [0.3, 4.3, 0.3], { color: WOOD }),
  box('pillar', [-16.2, 2.15, 16.2], [0.3, 4.3, 0.3], { color: WOOD }),
  box('pillar', [-11.8, 2.15, 16.2], [0.3, 4.3, 0.3], { color: WOOD }),
  box('pillar', [-11.8, 2.15, 11.8], [0.3, 4.3, 0.3], { color: WOOD }),

  // Arche rocheuse
  box('rock', [-6, 2.25, -18], [2.5, 4.5, 2.2]),
  box('rock', [-6, 2.25, -11], [2.5, 4.5, 2.2]),
  box('rock', [-6, 5, -14.5], [3, 1, 9.5]),

  // Épave de jeep, étal de marché, caisses
  box('car', [-17, 0.8, 2.5], [4.2, 1.6, 2.1], { color: 0xd4a373, rot: { axis: 'y', angle: 0.4 } }),
  box('crate', [-6, 0.5, 7], [3, 1, 1.2], { color: WOOD }),
  box('crate', [-28.5, 0.75, -19], [1.5, 1.5, 1.5]),
  box('crate', [-26.8, 0.75, -19.6], [1.5, 1.5, 1.5]),

  // Cactus, palmiers et tonneaux (collisions)
  box('invisible', [-9, 1.1, 5], [0.8, 2.2, 0.8]),
  box('invisible', [-27, 1.1, -8], [0.8, 2.2, 0.8]),
  box('invisible', [-2, 1.1, -10], [0.8, 2.2, 0.8]),
  box('invisible', [-21.5, 2, 10], [0.6, 4, 0.6]),
  box('invisible', [-27.5, 2, 13.5], [0.6, 4, 0.6]),
  box('invisible', [-22, 0.6, -17.5], [1.1, 1.2, 1.1]),
];

const halfProps: PropDef[] = [
  { type: 'cactus', pos: [-9, 0, 5], rotY: 0.4, scale: 1 },
  { type: 'cactus', pos: [-27, 0, -8], rotY: 1.7, scale: 1.1 },
  { type: 'cactus', pos: [-2, 0, -10], rotY: 2.8, scale: 0.9 },
  { type: 'palm', pos: [-21.5, 0, 10], rotY: 0.3, scale: 1 },
  { type: 'palm', pos: [-27.5, 0, 13.5], rotY: 2.1, scale: 1.15 },
  { type: 'tent', pos: [-6, 0, 7], rotY: 0, scale: 1, color: 0xe76f51 },
  { type: 'tent', pos: [-14, 4.7, 14], rotY: 0, scale: 1.1, color: 0x2a9d8f },
  { type: 'barrel', pos: [-22, 0, -17.5], scale: 1 },
  { type: 'skull', pos: [-10, 0, -3], rotY: 0.8, scale: 1 },
  { type: 'skull', pos: [-25, 0, 6], rotY: 2.5, scale: 0.8 },
  { type: 'sign', pos: [-14, 3.7, 11.4], rotY: Math.PI, scale: 0.6, text: 'TOUR DE GUET' },
  { type: 'poster', pos: [-6, 5, -9.7], rotY: 0, scale: 0.7, text: 'DUEL ZONE' },
];

const halfDecals: DecalDef[] = [
  { type: 'water', pos: [-24.5, 15.5], size: [5, 4] },
  { type: 'grass', pos: [-24.5, 15.5], size: [9, 8] },
  { type: 'sand', pos: [-16, -10], size: [10, 10] },
];

const boxes: BoxDef[] = [
  ...enclosure(HALF_X, HALF_Z, CLIFF_H, { wallKind: 'rock', thickness: 3 }),
  // Pyramide à gradins et obélisque au centre
  box('wall', [0, 0.5, 0], [10, 1, 10], { color: 0xe9c46a }),
  box('wall', [0, 1.5, 0], [6.5, 1, 6.5], { color: 0xe9c46a }),
  box('pillar', [0, 5, 0], [1.8, 6, 1.8], { color: 0xf4a261 }),
  ...symmetric(halfBoxes, mirrorBox),
];

const props: PropDef[] = symmetric(halfProps, mirrorProp);
const decals: DecalDef[] = symmetric(halfDecals, mirrorDecal);

const SPAWN_Y = 1.0;
const spawns: SpawnPair[] = [
  { a: { pos: [-28, SPAWN_Y, 0], yaw: -Math.PI / 2 }, b: { pos: [28, SPAWN_Y, 0], yaw: Math.PI / 2 } },
  { a: { pos: [-27, SPAWN_Y, -13], yaw: -Math.PI / 2 }, b: { pos: [27, SPAWN_Y, 13], yaw: Math.PI / 2 } },
  { a: { pos: [-24, SPAWN_Y, 18], yaw: -Math.PI / 2 }, b: { pos: [24, SPAWN_Y, -18], yaw: Math.PI / 2 } },
];

export const DESERT_ARENA: MapDef = scaleMap({
  id: 'desert-arena',
  name: 'Arène désertique',
  description: 'Un canyon brûlant : pyramide, ruines, tour de guet et oasis.',
  style: 'desert',
  showcase: { pos: [0, 10], angle: 0, orbitRadius: 11, orbitHeight: 3 },
  decals,
  halfSize: [HALF_X, HALF_Z],
  killY: -15,
  boxes,
  props,
  spawns,
  // Trousses de soin (moitié ouest ; symétriques ajoutées automatiquement)
  medkitSpots: [[-14.5, 0, 0.5], [-31, 0, -21], [-2, 0, -21], [-2, 0, 21], [-14, 4.7, 14]],
  theme: {
    sky: 0x7ec8e3,
    fog: 0xf3d9b1,
    fogNear: 45,
    fogFar: 125,
    ambient: 0xffe8c2,
    sun: 0xffe0a3,
    floor: 0xe9c48a,
    wall: 0xc8794a,
  },
});
