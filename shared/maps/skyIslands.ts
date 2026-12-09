/**
 * Arène du mode Bedwars : l'Archipel. Six îles flottantes (les bases) en
 * hexagone autour d'une île centrale, au-dessus du vide : tomber, c'est mourir.
 * Chaque base a son lit (côté extérieur) et son point d'apparition ; l'île
 * centrale, plus grande, est couverte de caisses autour d'un rocher qui coupe
 * les lignes de vue d'une base à l'autre.
 *
 * L'arène est symétrique par rotation de 60° (toutes les bases se valent) et
 * donc aussi par demi-tour, comme les autres arènes. Elle est réservée au mode
 * Bedwars (`modeOnly`).
 */
import { box } from './builders';
import type { BaseDef, BoxDef, MapDef, PropDef, SpawnPair } from './types';

type V3 = [number, number, number];

/** Distance du centre de l'arène au centre de chaque base (m). */
export const BASE_RADIUS = 30;
/** Dimensions d'une île de base : largeur (tangentielle) et profondeur (radiale). */
const BASE_W = 12;
const BASE_D = 11;
/** Côté de l'hexagone de l'île centrale (son apothème vaut côté × √3 / 2). */
const CENTER_SIDE = 10;
const CENTER_APOTHEM = (CENTER_SIDE * Math.sqrt(3)) / 2;
/** Épaisseur des îles (le dessous rocheux est prolongé par le client). */
const ISLAND_T = 3;
const BED_H = 0.65;

const ANGLES = [0, 1, 2, 3, 4, 5].map((k) => (k * Math.PI) / 3);

/** Point à la distance `r` du centre dans la direction `phi`, décalé de `t` sur la tangente. */
function at(r: number, phi: number, t = 0, y = 0): V3 {
  // Direction radiale (sin φ, cos φ) ; tangente (cos φ, -sin φ).
  return [r * Math.sin(phi) + t * Math.cos(phi), y, r * Math.cos(phi) - t * Math.sin(phi)];
}

const round3 = (v: V3): V3 => v.map((x) => Math.round(x * 1000) / 1000) as V3;

const boxes: BoxDef[] = [];
const props: PropDef[] = [];
const bases: BaseDef[] = [];

// Île centrale : trois rectangles tournés de 60° forment un hexagone.
for (let k = 0; k < 3; k++) {
  boxes.push(box('island', [0, -ISLAND_T / 2, 0], [CENTER_SIDE, ISLAND_T, CENTER_SIDE * Math.sqrt(3)], { rot: { axis: 'y', angle: (k * Math.PI) / 3 } }));
}
// Rocher central (coupe la vue d'une base à l'autre) et caisses en couronne.
boxes.push(box('rock', [0, 2.5, 0], [3.2, 5, 3.2], { rot: { axis: 'y', angle: Math.PI / 4 } }));
for (const phi of ANGLES) {
  boxes.push(box('crate', round3(at(5.6, phi + Math.PI / 6, 0, 0.7)), [1.4, 1.4, 1.4], { rot: { axis: 'y', angle: phi } }));
}

for (const phi of ANGLES) {
  // Île de la base (sa profondeur suit la direction du centre).
  boxes.push(box('island', round3(at(BASE_RADIUS, phi, 0, -ISLAND_T / 2)), [BASE_W, ISLAND_T, BASE_D], { rot: { axis: 'y', angle: phi } }));
  // Pont de planches vers l'île centrale.
  const inner = BASE_RADIUS - BASE_D / 2 + 0.4;
  const outer = CENTER_APOTHEM - 0.4;
  boxes.push(box('bridge', round3(at((inner + outer) / 2, phi, 0, -0.2)), [2.6, 0.4, inner - outer], { rot: { axis: 'y', angle: phi } }));
  // Deux caisses de chaque côté du lit (abri pour le défenseur).
  for (const t of [-4, 4]) boxes.push(box('crate', round3(at(BASE_RADIUS + 2.4, phi, t, 0.6)), [1.2, 1.2, 1.2], { rot: { axis: 'y', angle: phi } }));
  // Arbre au coin intérieur de la base (tronc : collision).
  const tree = round3(at(BASE_RADIUS - 3.6, phi, 4.4));
  boxes.push(box('invisible', [tree[0], 1.5, tree[2]], [0.6, 3, 0.6]));
  props.push({ type: 'tree', pos: tree, rotY: phi, scale: 1.1 });

  // Marchand (comptoir solide) à l'avant de l'île, tourné vers le lit ; forge au sol, à côté.
  const merchant = round3(at(BASE_RADIUS - 3.4, phi, -4.2, 0));
  boxes.push(box('invisible', [merchant[0], 1, merchant[2]], [1.1, 2, 1.1]));
  const forge = round3(at(BASE_RADIUS + 0.6, phi, 3, 0));

  const sp = round3(at(BASE_RADIUS - 1.5, phi, 0, 1.0));
  bases.push({
    // Face au centre de l'arène.
    spawn: { pos: sp, yaw: Math.round(phi * 1000) / 1000 },
    bed: { pos: round3(at(BASE_RADIUS + 2.4, phi, 0, BED_H / 2)), yaw: Math.round((phi + Math.PI / 2) * 1000) / 1000 },
    merchant: { pos: merchant, yaw: Math.round((phi + Math.PI) * 1000) / 1000 },
    forge,
  });
}

// Paires d'apparitions opposées (bases face à face).
const spawns: SpawnPair[] = [0, 1, 2].map((k) => ({ a: bases[k]!.spawn, b: bases[k + 3]!.spawn }));

export const SKY_ISLANDS: MapDef = {
  id: 'sky-islands',
  name: 'Archipel',
  description: 'Six îles flottantes autour d’une île centrale, au-dessus du vide. Réservée au Bedwars.',
  style: 'sky',
  showcase: { pos: [0, 6.5], angle: 0, orbitRadius: 13, orbitHeight: 3.5 },
  decals: [],
  halfSize: [BASE_RADIUS + 7, BASE_RADIUS + 7],
  killY: -14,
  boxes,
  props,
  spawns,
  // Trousses de soin sur l'île centrale (chaque emplacement a son symétrique).
  medkitSpots: [round3(at(3.2, 0)), round3(at(3.2, Math.PI / 3)), round3(at(3.2, (2 * Math.PI) / 3))],
  theme: {
    sky: 0x8fd3ff,
    fog: 0xcfeeff,
    fogNear: 60,
    fogFar: 170,
    ambient: 0xeaf6ff,
    sun: 0xfff1c9,
    floor: 0x7ccf5a,
    wall: 0x9aa1ab,
  },
  bases,
  modeOnly: 'bedwars',
};
