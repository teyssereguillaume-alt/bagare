/**
 * Arène n°2 : la ville miniature.
 * Une avenue traverse la carte d'ouest en est ; la mairie au centre coupe la
 * ligne de vue entre les zones d'apparition. Hauteurs : passerelles piétonnes
 * au-dessus de l'avenue, toit de la boulangerie, échafaudage du chantier.
 * Combat rapproché : intérieur de la boulangerie, ruelle derrière l'hôtel.
 */
import { box, enclosure, hollowBuilding, mirrorBox, mirrorDecal, mirrorProp, rail, ramp, scaleMap, symmetric } from './builders';
import type { BoxDef, DecalDef, MapDef, PropDef, SpawnPair } from './types';

const HALF_X = 30;
const HALF_Z = 22;
const FACADE_H = 14;

const halfBoxes: BoxDef[] = [
  // Kiosque à journaux : protège la zone d'apparition principale
  box('building', [-22, 1.6, 0], [2.4, 3.2, 6], { color: 0x2a9d8f, label: 'JOURNAUX' }),

  // Boulangerie : bâtiment creux, portes côté avenue et côté est, toit accessible
  ...hollowBuilding(-16, -12, 8, 8, 4.5, ['s', 'e'], 0xf4d35e, 0x8d99ae),
  ramp('z', -5, -14, -21.5, 0, 4.9, 2.5, 0xd9d9d9),
  rail('x', -16, -16.15, 8.4, 4.9),
  box('crate', [-18, 0.75, -14], [1.5, 1.5, 1.5]),
  box('crate', [-13.5, 0.75, -14.5], [1.5, 1.5, 1.5]),

  // Hôtel (bloc plein) ; la ruelle entre l'hôtel et les façades est très étroite
  box('building', [-18, 5, 13], [8, 10, 9], { color: 0x90be6d, label: 'HÔTEL' }),

  // Passerelle piétonne au-dessus de l'avenue (position haute, deux accès)
  box('platform', [-8, 4.0, 0], [3, 0.4, 14], { color: 0xc9ced6 }),
  ramp('z', -15, -7, -8, 0, 4.2, 3, 0xc9ced6),
  ramp('z', 15, 7, -8, 0, 4.2, 3, 0xc9ced6),
  rail('z', -9.4, 0, 14, 4.2),
  rail('z', -6.6, 0, 14, 4.2),
  box('pillar', [-8, 1.9, -4], [0.6, 3.8, 0.6]),
  box('pillar', [-8, 1.9, 4], [0.6, 3.8, 0.6]),

  // Voitures garées (couverts bas)
  box('car', [-14, 0.7, 2.5], [4.2, 1.4, 2], { color: 0xe63946 }),
  box('car', [-17, 0.7, -2.3], [4.2, 1.4, 2], { color: 0x457b9d }),
  box('car', [-26, 0.7, -11.5], [4.2, 1.4, 2], { color: 0xffb703, rot: { axis: 'y', angle: 0.3 } }),

  // Jardinières avec arbres (tronc solide, feuillage décoratif)
  box('planter', [-12, 0.35, -5.5], [1.8, 0.7, 1.8]),
  box('invisible', [-12, 2.2, -5.5], [0.5, 3, 0.5]),
  box('planter', [-25, 0.35, 9], [1.8, 0.7, 1.8]),
  box('invisible', [-25, 2.2, 9], [0.5, 3, 0.5]),
  box('planter', [-4, 0.35, 16], [1.8, 0.7, 1.8]),
  box('invisible', [-4, 2.2, 16], [0.5, 3, 0.5]),

  // Chantier : échafaudage (position haute) et matériaux
  box('platform', [-26, 2.85, -18.5], [7, 0.3, 4], { color: 0xffb703 }),
  ramp('x', -15.5, -22.5, -18.5, 0, 3.0, 2.4, 0xffb703),
  rail('x', -26, -20.45, 7, 3.0),
  box('pillar', [-29.3, 1.35, -20.3], [0.25, 2.7, 0.25], { color: 0xffb703 }),
  box('pillar', [-29.3, 1.35, -16.7], [0.25, 2.7, 0.25], { color: 0xffb703 }),
  box('pillar', [-22.7, 1.35, -20.3], [0.25, 2.7, 0.25], { color: 0xffb703 }),
  box('crate', [-27.5, 0.75, -18.5], [1.5, 1.5, 1.5]),
  box('crate', [-25.8, 0.75, -19], [1.5, 1.5, 1.5]),

  // Mobilier urbain
  box('invisible', [-20, 0.45, 4.5], [0.5, 0.9, 0.5]), // borne incendie
  box('invisible', [-11.5, 0.45, 7.2], [2, 0.9, 0.7]), // banc
];

const halfProps: PropDef[] = [
  { type: 'sign', pos: [-16, 3.9, -7.7], rotY: 0, scale: 0.9, text: 'BOULANGERIE' },
  { type: 'tree', pos: [-12, 0.7, -5.5], scale: 1, color: 0x52b788 },
  { type: 'tree', pos: [-25, 0.7, 9], scale: 1.15, color: 0x74c69d },
  { type: 'tree', pos: [-4, 0.7, 16], scale: 1.05, color: 0x40916c },
  { type: 'hydrant', pos: [-20, 0, 4.5], scale: 1 },
  { type: 'bench', pos: [-11.5, 0, 7.2], rotY: Math.PI, scale: 1 },
  { type: 'streetlamp', pos: [-20, 0, -4.6], rotY: 0, scale: 1 },
  { type: 'streetlamp', pos: [-27, 0, 4.6], rotY: Math.PI, scale: 1 },
  { type: 'streetlamp', pos: [-4.5, 0, -12], rotY: 0, scale: 1 },
  { type: 'poster', pos: [-29.95, 5.5, -8], rotY: Math.PI / 2, scale: 1.5, text: 'DUEL ZONE' },
  { type: 'poster', pos: [-14, 7.5, 17.55], rotY: 0, scale: 1.1, text: 'CHAMBRES LIBRES' },
  { type: 'sign', pos: [-26, 3.6, -16.4], rotY: 0, scale: 0.7, text: 'CHANTIER' },
  { type: 'barrel', pos: [-23.5, 0, -15.2], scale: 0.9 },
];

const halfDecals: DecalDef[] = [
  { type: 'crosswalk', pos: [-11, 0], size: [3, 8] },
  { type: 'sidewalk', pos: [0, 5.2], size: [60, 2.4] },
  { type: 'sidewalk', pos: [0, 19.5], size: [60, 5] },
  { type: 'stripes', pos: [-26, -18.5], size: [8, 7] },
  { type: 'grass', pos: [-26, 13.5], size: [7, 6] },
];

const boxes: BoxDef[] = [
  ...enclosure(HALF_X, HALF_Z, FACADE_H, { wallKind: 'building', wallColor: 0xe9c46a, thickness: 2 }),
  // Mairie au centre (bloque la ligne de vue entre les apparitions)
  box('building', [0, 4, 0], [8, 8, 7], { color: 0xf4a261, label: 'MAIRIE' }),
  ...symmetric(halfBoxes, mirrorBox),
];

const props: PropDef[] = [{ type: 'clock', pos: [0, 8, 0], scale: 1 }, ...symmetric(halfProps, mirrorProp)];

const decals: DecalDef[] = [{ type: 'road', pos: [0, 0], size: [60, 8] }, ...symmetric(halfDecals, mirrorDecal)];

const SPAWN_Y = 1.0;
const spawns: SpawnPair[] = [
  { a: { pos: [-27, SPAWN_Y, 0], yaw: -Math.PI / 2 }, b: { pos: [27, SPAWN_Y, 0], yaw: Math.PI / 2 } },
  { a: { pos: [-27, SPAWN_Y, 15], yaw: -Math.PI / 2 }, b: { pos: [27, SPAWN_Y, -15], yaw: Math.PI / 2 } },
  { a: { pos: [-25, SPAWN_Y, -7], yaw: -Math.PI / 2 }, b: { pos: [25, SPAWN_Y, 7], yaw: Math.PI / 2 } },
];

export const MINI_CITY: MapDef = scaleMap({
  id: 'mini-city',
  name: 'Ville miniature',
  description: 'Une avenue, une mairie, des toits et des ruelles : combats de rue à hauteur de jouet.',
  style: 'city',
  showcase: { pos: [0, 11.5], angle: 0, orbitRadius: 11, orbitHeight: 4 },
  decals,
  halfSize: [HALF_X, HALF_Z],
  killY: -15,
  boxes,
  props,
  spawns,
  // Trousses de soin (moitié ouest ; symétriques ajoutées automatiquement)
  medkitSpots: [[-6.5, 0, 10.5], [-28.5, 0, -21], [-2.5, 0, -17], [-18, 0, -5], [-8, 4.2, 2]],
  theme: {
    sky: 0x9ad7ff,
    fog: 0xcfeaff,
    fogNear: 45,
    fogFar: 120,
    ambient: 0xfff4e0,
    sun: 0xfff1c9,
    floor: 0x5c6370,
    wall: 0xe9c46a,
  },
});
