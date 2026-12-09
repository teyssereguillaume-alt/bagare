/**
 * Terrain du mode Chasse, construit à partir de l'arène choisie dans le salon
 * (même habillage : ciel, sol, couleurs). Deux enclos se font face ; chacun est
 * fermé côté adversaire par un muret destructible (shared/sim/huntWall.ts),
 * qui n'est PAS une boîte de collision : les balles le traversent. Une
 * barrière invisible (déplacements seulement) empêche de s'en approcher.
 */
import { CENTER_TO_FEET } from '../constants/game';
import { HUNT } from '../constants/hunt';
import { box, enclosure, mirrorBox, mirrorProp, symmetric } from './builders';
import type { BoxDef, DecalDef, MapDef, PropDef } from './types';

const HALF_X = 14;
const HALF_Z = 17;

const PROPS: Record<MapDef['style'], PropDef[]> = {
  factory: [
    { type: 'teddy', pos: [-11, 0, 4], rotY: 1.2, scale: 2 },
    { type: 'robot', pos: [11.5, 0, -3], rotY: -1.4, scale: 1.7, color: 0x8ecae6 },
    { type: 'duck', pos: [-9.5, 0, -2], rotY: 0.4, scale: 0.8 },
    { type: 'barrel', pos: [10, 0, 6], scale: 1 },
    { type: 'barrel', pos: [-12, 0, 15], scale: 1 },
    { type: 'lamp', pos: [-10, 0, 10], scale: 1 },
  ],
  city: [
    { type: 'tree', pos: [-10.5, 0, 3], scale: 1.3 },
    { type: 'tree', pos: [11, 0, -4], scale: 1.1 },
    { type: 'streetlamp', pos: [-9.5, 0, 9], rotY: 0 },
    { type: 'bench', pos: [10.5, 0, 8], rotY: -Math.PI / 2 },
    { type: 'hydrant', pos: [-9, 0, -6] },
    { type: 'tree', pos: [-11, 0, 15.5], scale: 1.2 },
  ],
  space: [
    { type: 'antenna', pos: [-11, 0, 4], scale: 1 },
    { type: 'dish', pos: [11.5, 0, -5], rotY: -0.8, scale: 1 },
    { type: 'flag', pos: [-9.5, 0, 9.5], color: 0xef476f },
    { type: 'antenna', pos: [11, 0, 15], scale: 0.8 },
  ],
  desert: [
    { type: 'cactus', pos: [-10.5, 0, 3], scale: 1.2 },
    { type: 'palm', pos: [11, 0, -4], scale: 1 },
    { type: 'skull', pos: [-9, 0, -5], rotY: 0.7 },
    { type: 'tent', pos: [-11, 0, 14.5], rotY: Math.PI / 2, scale: 0.9, color: 0xe76f51 },
    { type: 'cactus', pos: [10, 0, 9], scale: 0.9 },
  ],
  prison: [
    { type: 'weights', pos: [-10.5, 0, 4], rotY: Math.PI / 2 },
    { type: 'laundry', pos: [11, 0, -4], rotY: -0.4 },
    { type: 'bench', pos: [-10.5, 0, 10], rotY: Math.PI / 2 },
    { type: 'hoop', pos: [11.8, 0, 9], rotY: -Math.PI / 2 },
    { type: 'camera', pos: [-13.6, 6, 12], rotY: Math.PI / 2 },
  ],
  // L'Archipel est réservé au Bedwars : ce terrain n'est jamais joué, mais reste habillable.
  sky: [
    { type: 'tree', pos: [-10.5, 0, 3], scale: 1.3 },
    { type: 'tree', pos: [11, 0, -4], scale: 1.1 },
  ],
};

/** Enclos du joueur A (côté +z) ; celui de B est obtenu par symétrie. */
function penA(): BoxDef[] {
  const z0 = HUNT.wallZ;
  const back = HUNT.penBack;
  const side = HUNT.penSide;
  const len = back - z0;
  // Barrière : du plan du muret jusqu'à wallGap du centre du joueur.
  const barrierEnd = z0 + HUNT.wallGap - 0.42;
  const barrierStart = z0 - HUNT.wallThickness / 2;
  return [
    box('rail', [-side, 0.55, z0 + len / 2], [0.2, 1.1, len]),
    box('rail', [side, 0.55, z0 + len / 2], [0.2, 1.1, len]),
    box('rail', [0, 0.55, back], [side * 2 + 0.2, 1.1, 0.2]),
    box('barrier', [0, 2, (barrierStart + barrierEnd) / 2], [HUNT.wallHalfWidth * 2 + 1, 4, barrierEnd - barrierStart]),
  ];
}

export function huntRange(base: MapDef): MapDef {
  const cliffs = base.style === 'desert';
  const boxes: BoxDef[] = [
    ...enclosure(HALF_X, HALF_Z, cliffs ? 10 : 8, cliffs ? { wallKind: 'rock' } : {}),
    ...symmetric(penA(), mirrorBox),
  ];
  const decals: DecalDef[] = [];
  if (base.style === 'city') decals.push({ type: 'grass', pos: [0, 0], size: [HALF_X * 2, HALF_Z * 2] });
  const spawnY = CENTER_TO_FEET + 0.08;
  const z = (HUNT.wallZ + HUNT.penBack) / 2 + 0.3;
  return {
    id: `${base.id}@chasse`,
    name: `${base.name} — chasse`,
    description: 'Deux enclos face à face, séparés par des murets destructibles.',
    style: base.style,
    showcase: { pos: [0, 0], angle: Math.PI / 2, orbitRadius: 12, orbitHeight: 3 },
    decals,
    halfSize: [HALF_X, HALF_Z],
    killY: -15,
    boxes,
    props: symmetric(PROPS[base.style], mirrorProp),
    spawns: [{ a: { pos: [0, spawnY, z], yaw: 0 }, b: { pos: [0, spawnY, -z], yaw: Math.PI } }],
    medkitSpots: [],
    theme: base.theme,
  };
}
