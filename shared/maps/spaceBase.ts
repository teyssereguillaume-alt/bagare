/**
 * Arène n°3 : la base spatiale.
 * Un pont de station sous les étoiles. Le réacteur central coupe la ligne de
 * vue ; passerelle surélevée le long de la coque, laboratoire à toit
 * accessible, rampe de lancement, rover et consoles comme couverts.
 */
import { box, enclosure, hollowBuilding, mirrorBox, mirrorDecal, mirrorProp, rail, ramp, scaleMap, symmetric } from './builders';
import type { BoxDef, DecalDef, MapDef, PropDef, SpawnPair } from './types';

const HALF_X = 30;
const HALF_Z = 20;
const HULL_H = 9;

const halfBoxes: BoxDef[] = [
  // Sas d'arrimage : protège la zone d'apparition principale
  box('container', [-24, 1.6, 0], [2.2, 3.2, 7], { color: 0xe0e6f0 }),

  // Laboratoire (bâtiment creux), toit accessible par une rampe
  ...hollowBuilding(-15, 9, 8, 8, 4.2, ['n', 'e'], 0xdfe7fd, 0x5a6a8a),
  ramp('z', 3.5, 11, -20.5, 0, 4.6, 2.5),
  rail('x', -15, 13.15, 8.4, 4.6),
  box('console', [-17.5, 0.55, 11.6], [2, 1.1, 0.9]),

  // Passerelle surélevée le long de la coque sud (tireur d'élite)
  box('platform', [-13, 3.4, -17.5], [16, 0.4, 5]),
  ramp('x', 3.5, -5, -18.6, 0, 3.6, 2.6),
  rail('x', -13.5, -15.1, 11, 3.6),
  box('pillar', [-19, 1.6, -15.6], [0.6, 3.2, 0.6]),
  box('pillar', [-12, 1.6, -15.6], [0.6, 3.2, 0.6]),
  box('pillar', [-6, 1.6, -15.6], [0.6, 3.2, 0.6]),
  box('crate', [-18.5, 4.35, -18.4], [1.5, 1.5, 1.5]),

  // Rampe de lancement et fusée
  box('invisible', [-24, 3, -13.5], [2.6, 6, 2.6]),

  // Rover et caisses de fret
  box('car', [-14, 0.8, -6], [4.4, 1.6, 2.4], { color: 0xf8f9fa }),
  box('crate', [-9, 0.75, -10], [1.5, 1.5, 1.5]),
  box('crate', [-9, 0.75, -11.6], [1.5, 1.5, 1.5]),
  box('crate', [-9, 2.25, -10.8], [1.5, 1.5, 1.5]),
  box('crate', [-26.5, 0.75, 9], [1.5, 1.5, 1.5]),
  box('crate', [-3.5, 0.75, 13], [1.5, 1.5, 1.5]),

  // Consoles et barrières (couverts bas)
  box('console', [-6, 0.55, 6], [2, 1.1, 0.9]),
  box('console', [-20, 0.55, -9.5], [0.9, 1.1, 2]),
  box('wall', [-4, 0.6, -9], [4, 1.2, 0.5], { color: 0x9aa9c7 }),

  // Robot de maintenance (collision)
  box('invisible', [-28.8, 1.2, 6.5], [1.4, 2.4, 1]),

  // Piliers structurels
  box('pillar', [-9, HULL_H / 2, 3], [1, HULL_H, 1]),
];

const halfProps: PropDef[] = [
  { type: 'rocket', pos: [-24, 0, -13.5], rotY: 0.4, scale: 2.4, color: 0xff595e },
  { type: 'flag', pos: [-21, 0, -12], rotY: 0.6, scale: 1 },
  { type: 'dish', pos: [-6.5, 3.6, -18.5], rotY: 0.7, scale: 1 },
  { type: 'antenna', pos: [-28.5, HULL_H, -17], scale: 1 },
  { type: 'robot', pos: [-28.8, 0, 6.5], rotY: Math.PI / 2, scale: 1.2, color: 0xbde0fe },
  { type: 'sign', pos: [-15, 3.6, 4.7], rotY: Math.PI, scale: 0.8, text: 'LABORATOIRE' },
  { type: 'sign', pos: [-24, 3.6, 3.55], rotY: 0, scale: 0.6, text: 'SAS 1' },
  { type: 'poster', pos: [-29.95, 5, 8], rotY: Math.PI / 2, scale: 1.3, text: 'DUEL ZONE' },
];

const halfDecals: DecalDef[] = [
  { type: 'helipad', pos: [-24, -13.5], size: [6, 6] },
  { type: 'stripes', pos: [-24, 0], size: [5, 9] },
  { type: 'road', pos: [-12, 0], size: [16, 3] },
];

const boxes: BoxDef[] = [
  ...enclosure(HALF_X, HALF_Z, HULL_H, { thickness: 1.5 }),
  // Réacteur central (bloque la ligne de vue entre les apparitions)
  box('reactor', [0, 4, 0], [6, 8, 6], { color: 0x4cc9f0 }),
  ...symmetric(halfBoxes, mirrorBox),
];

const props: PropDef[] = symmetric(halfProps, mirrorProp);
const decals: DecalDef[] = symmetric(halfDecals, mirrorDecal);

const SPAWN_Y = 1.0;
const spawns: SpawnPair[] = [
  { a: { pos: [-27.5, SPAWN_Y, 0], yaw: -Math.PI / 2 }, b: { pos: [27.5, SPAWN_Y, 0], yaw: Math.PI / 2 } },
  { a: { pos: [-27, SPAWN_Y, -9], yaw: -Math.PI / 2 }, b: { pos: [27, SPAWN_Y, 9], yaw: Math.PI / 2 } },
  { a: { pos: [-26, SPAWN_Y, 15], yaw: -Math.PI / 2 }, b: { pos: [26, SPAWN_Y, -15], yaw: Math.PI / 2 } },
];

export const SPACE_BASE: MapDef = scaleMap({
  id: 'space-base',
  name: 'Base spatiale',
  description: 'Une station en orbite : réacteur, laboratoire, passerelles et rampe de lancement.',
  style: 'space',
  showcase: { pos: [0, 10], angle: 0, orbitRadius: 10, orbitHeight: 3.5 },
  decals,
  halfSize: [HALF_X, HALF_Z],
  killY: -15,
  boxes,
  props,
  spawns,
  // Trousses de soin (moitié ouest ; symétriques ajoutées automatiquement)
  medkitSpots: [[-9.5, 0, 9.5], [-28.5, 0, -19.5], [-2, 0, -16.5], [-17.5, 0, -5.5], [-15, 4.6, 9]],
  theme: {
    sky: 0x0b1026,
    fog: 0x141b3d,
    fogNear: 50,
    fogFar: 130,
    ambient: 0xb8c6ff,
    sun: 0xdfe8ff,
    floor: 0x8d99ae,
    wall: 0xc8d3e6,
  },
});
