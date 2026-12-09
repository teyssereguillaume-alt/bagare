/**
 * Construction visuelle des arènes à partir des définitions partagées.
 * Les éléments statiques sont fusionnés par matériau (peu d'appels de rendu).
 *
 * Chaque arène a un `style` (usine, ville, espace, désert, prison) qui choisit les
 * textures, le ciel et les décors lointains. La géométrie de collision vient
 * toujours de shared/maps : ce qui est dessiné correspond à ce qui bloque.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BoxDef, DecalDef, MapDef, MapStyle, PropDef } from '@shared/maps/types';
import type { DisguiseDef } from '@shared/sim/disguise';
import {
  asphaltTexture,
  beltTexture,
  chainLinkTexture,
  brickTexture,
  concreteTexture,
  corrugatedTexture,
  decalTexture,
  earthTexture,
  facadeTexture,
  floorTexture,
  grassTexture,
  grateTexture,
  hazardTexture,
  hullTexture,
  letterTexture,
  metalCrateTexture,
  metalPanelTexture,
  outlineMaterial,
  plankTexture,
  prisonFloorTexture,
  rockTexture,
  sandTexture,
  stepsTexture,
  stripeTexture,
  textTexture,
  toon,
  toonGradient,
  woodTexture,
} from './Materials';

export type Quality = 'low' | 'medium' | 'high';

/** Boîte dont les UV suivent les dimensions réelles (texture répétée sans étirement). */
function worldBox(w: number, h: number, d: number, tile: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // Ordre des faces : +x, -x, +y, -y, +z, -z (4 sommets chacune)
  const dims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = dims[f]!;
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, (uv.getX(idx) * su) / tile, (uv.getY(idx) * sv) / tile);
    }
  }
  uv.needsUpdate = true;
  return g;
}

/** Regroupe des géométries par matériau puis les fusionne. */
class StaticBatcher {
  private readonly buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly outlines: THREE.BufferGeometry[] = [];

  add(geo: THREE.BufferGeometry, mat: THREE.Material, matrix: THREE.Matrix4, outline = 0): void {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(matrix);
    // Attributs homogènes pour la fusion
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((g.attributes.position!.count) * 2), 2));
    let list = this.buckets.get(mat);
    if (!list) this.buckets.set(mat, (list = []));
    list.push(g);
    if (outline > 0) {
      const o = geo.index ? geo.toNonIndexed() : geo.clone();
      o.computeBoundingBox();
      const size = new THREE.Vector3();
      o.boundingBox!.getSize(size);
      const s = new THREE.Matrix4().makeScale(
        1 + (2 * outline) / Math.max(size.x, 0.01),
        1 + (2 * outline) / Math.max(size.y, 0.01),
        1 + (2 * outline) / Math.max(size.z, 0.01),
      );
      o.applyMatrix4(s);
      o.applyMatrix4(matrix);
      for (const name of Object.keys(o.attributes)) if (name !== 'position') o.deleteAttribute(name);
      this.outlines.push(o);
    }
  }

  build(group: THREE.Group, shadows: boolean): void {
    for (const [mat, list] of this.buckets) {
      const merged = mergeGeometries(list, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = shadows && !mat.transparent;
      mesh.receiveShadow = shadows;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      for (const g of list) g.dispose();
    }
    if (this.outlines.length) {
      const merged = mergeGeometries(this.outlines, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, outlineMaterial());
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
      }
      for (const g of this.outlines) g.dispose();
    }
  }
}

export interface MapVisual {
  group: THREE.Group;
  update(dt: number, time: number): void;
  dispose(): void;
}

type Animator = (dt: number, time: number) => void;

const q = new THREE.Quaternion();
const e = new THREE.Euler();
const v = new THREE.Vector3();
const one = new THREE.Vector3(1, 1, 1);

function boxMatrix(b: BoxDef): THREE.Matrix4 {
  e.set(0, 0, 0);
  if (b.rot) e[b.rot.axis] = b.rot.angle;
  q.setFromEuler(e);
  return new THREE.Matrix4().compose(v.set(...b.pos), q, one);
}

const T = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);

// ---------------------------------------------------------------- Habillage par style
interface StyleKit {
  floor: THREE.Material;
  floorTile: number;
  /** Murs bas (bâtiments creux, ruines, murets). */
  wall(color: number): THREE.Material;
  platform(color?: number): THREE.Material;
  platformTile: number;
  /** Bordure colorée des plateformes (null : aucune). */
  platformEdge: THREE.Material | null;
  ramp(color?: number): THREE.Material;
  rampTile: number;
  crate(): THREE.Material;
  pillar(color: number | undefined, h: number): THREE.Material;
  rail: THREE.Material;
}

function kitFor(style: MapStyle): StyleKit {
  const brick = (color: number) => toon(color, { map: brickTexture() });
  switch (style) {
    case 'city':
      return {
        floor: toon(0xffffff, { map: asphaltTexture() }),
        floorTile: 4,
        wall: brick,
        platform: (c) => toon(c ?? 0xc9ced6, { map: concreteTexture() }),
        platformTile: 2,
        platformEdge: toon(0x8d99ae),
        ramp: (c) => toon(c ?? 0xd9d9d9, { map: stepsTexture() }),
        rampTile: 0.8,
        crate: () => toon(0xffffff, { map: woodTexture() }),
        pillar: (c) => toon(c ?? 0x8d99ae),
        rail: toon(0x6c757d),
      };
    case 'space':
      return {
        floor: toon(0xffffff, { map: metalPanelTexture() }),
        floorTile: 4,
        wall: (c) => toon(c, { map: hullTexture() }),
        platform: (c) => toon(c ?? 0xffffff, { map: grateTexture() }),
        platformTile: 2,
        platformEdge: toon(0x4cc9f0, { emissive: 0x1b6f8a }),
        ramp: () => toon(0xffffff, { map: hazardTexture() }),
        rampTile: 1.5,
        crate: () => toon(0xffffff, { map: metalCrateTexture() }),
        pillar: (c) => toon(c ?? 0xc8d3e6, { map: hullTexture() }),
        rail: toon(0x4cc9f0, { emissive: 0x1b6f8a }),
      };
    case 'desert':
      return {
        floor: toon(0xffffff, { map: sandTexture() }),
        floorTile: 6,
        wall: brick,
        platform: (c) => toon(c ?? 0xffffff, { map: plankTexture() }),
        platformTile: 2,
        platformEdge: null,
        ramp: (c) => toon(c ?? 0xffffff, { map: plankTexture() }),
        rampTile: 1.5,
        crate: () => toon(0xffffff, { map: woodTexture() }),
        pillar: (c, h) => (h > 3 ? brick(c ?? 0xe9c46a) : toon(c ?? 0xb07d4f)),
        rail: toon(0x8a5a32),
      };
    case 'prison':
      return {
        floor: toon(0xffffff, { map: prisonFloorTexture() }),
        floorTile: 4,
        // Parpaings peints (couleur de la boîte).
        wall: brick,
        platform: () => toon(0xffffff, { map: grateTexture() }),
        platformTile: 2,
        platformEdge: toon(0x3d4a5c),
        ramp: () => toon(0xc8cdd4, { map: stepsTexture() }),
        rampTile: 0.8,
        // Cartons
        crate: () => toon(0xe0b77c, { map: woodTexture() }),
        pillar: (c) => toon(c ?? 0xc2c6cc, { map: concreteTexture() }),
        rail: toon(0x3d4a5c),
      };
    case 'sky':
      return {
        floor: toon(0xffffff, { map: grassTexture() }),
        floorTile: 4,
        wall: brick,
        platform: () => toon(0xffffff, { map: plankTexture() }),
        platformTile: 2,
        platformEdge: null,
        ramp: () => toon(0xffffff, { map: plankTexture() }),
        rampTile: 1.5,
        crate: () => toon(0xffffff, { map: woodTexture() }),
        pillar: (c) => toon(c ?? 0x9aa1ab),
        rail: toon(0x8a5a32),
      };
    case 'factory':
    default:
      return {
        floor: toon(0xffffff, { map: floorTexture() }),
        floorTile: 4,
        wall: brick,
        platform: () => toon(0xffffff, { map: grateTexture() }),
        platformTile: 2,
        platformEdge: toon(0xffd23f),
        ramp: () => toon(0xffffff, { map: hazardTexture() }),
        rampTile: 1.5,
        crate: () => toon(0xffffff, { map: woodTexture() }),
        pillar: () => toon(0x3d6fb6),
        rail: toon(0xffd23f),
      };
  }
}

// ---------------------------------------------------------------- Construction
export function buildMap(def: MapDef, quality: Quality): MapVisual {
  const group = new THREE.Group();
  group.name = `map-${def.id}`;
  const batch = new StaticBatcher();
  const outline = quality === 'low' ? 0 : 0.035;
  const animated: Animator[] = [];
  const disposables: { dispose(): void }[] = [];
  const kit = kitFor(def.style);
  const style = def.style;

  const hazardMat = toon(0xffffff, { map: hazardTexture() });
  const darkMetal = toon(0x4a5568);

  for (const b of def.boxes) {
    const [w, h, d] = b.size;
    const mat = boxMatrix(b);
    switch (b.kind) {
      case 'invisible':
        break;
      case 'floor': {
        const g = worldBox(w, h, d, kit.floorTile);
        batch.add(g, kit.floor, mat);
        g.dispose();
        break;
      }
      case 'wall': {
        const color = b.color ?? def.theme.wall;
        const perimeter = h > 6;
        if (perimeter && style === 'space') {
          buildHull(b, batch, outline);
          break;
        }
        const g = worldBox(w, h, d, 4);
        batch.add(g, perimeter ? toon(color, { map: brickTexture() }) : kit.wall(color), mat, perimeter ? 0 : outline);
        g.dispose();
        // Bande de danger au pied des murs extérieurs (prison : soubassement peint en vert)
        if (perimeter) {
          const prison = style === 'prison';
          const bandH = prison ? 1.6 : 0.8;
          const band = worldBox(w + 0.02, bandH, d + 0.02, 1.6);
          batch.add(band, prison ? toon(0x6b8f7d, { map: brickTexture() }) : hazardMat, T(b.pos[0], bandH / 2, b.pos[2]));
          band.dispose();
          const top = worldBox(w + 0.04, 0.5, d + 0.04, 4);
          batch.add(top, darkMetal, T(b.pos[0], h - 0.25, b.pos[2]));
          top.dispose();
        } else if (style === 'desert') {
          // Chapeau de pierre plus clair sur les ruines
          const cap = worldBox(w + 0.12, 0.18, d + 0.12, 2);
          batch.add(cap, toon(0xf6dfa4), T(b.pos[0], b.pos[1] + h / 2 + 0.09, b.pos[2]), outline * 0.5);
          cap.dispose();
        }
        break;
      }
      case 'building':
        buildBuilding(b, batch, group, outline);
        break;
      case 'rock': {
        const g = worldBox(w, h, d, 6);
        batch.add(g, toon(b.color ?? 0xffffff, { map: rockTexture() }), mat, h > 6 ? 0 : outline);
        g.dispose();
        if (h > 6) addCliffTop(b, batch);
        break;
      }
      case 'crate': {
        const isCounter = h < 1.2 && (w > 1.6 || d > 1.6);
        const g = isCounter ? worldBox(w, h, d, 1) : new THREE.BoxGeometry(w, h, d);
        batch.add(g, isCounter ? toon(0xffffff, { map: plankTexture() }) : kit.crate(), mat, outline);
        g.dispose();
        break;
      }
      case 'block': {
        const g = new THREE.BoxGeometry(w, h, d);
        batch.add(g, toon(0xffffff, { map: letterTexture(b.label ?? '?', b.color ?? 0xef476f) }), mat, outline);
        g.dispose();
        break;
      }
      case 'platform': {
        const g = worldBox(w, h, d, kit.platformTile);
        batch.add(g, kit.platform(b.color), mat, outline);
        g.dispose();
        if (kit.platformEdge && style === 'factory') {
          const edge = worldBox(w + 0.05, 0.12, d + 0.05, 1);
          batch.add(edge, kit.platformEdge, T(b.pos[0], b.pos[1] + h / 2 - 0.04, b.pos[2]));
          edge.dispose();
        } else if (kit.platformEdge) {
          // Liseré sur le pourtour seulement (le dessus garde sa texture)
          const bw = 0.16;
          const ex = new THREE.BoxGeometry(w + 0.05, 0.12, bw);
          const ez = new THREE.BoxGeometry(bw, 0.12, d + 0.05);
          for (const sgn of [-1, 1]) {
            batch.add(ex, kit.platformEdge, new THREE.Matrix4().multiplyMatrices(mat, T(0, h / 2 - 0.04, sgn * (d / 2 - bw / 2 + 0.025))));
            batch.add(ez, kit.platformEdge, new THREE.Matrix4().multiplyMatrices(mat, T(sgn * (w / 2 - bw / 2 + 0.025), h / 2 - 0.04, 0)));
          }
          ex.dispose();
          ez.dispose();
        }
        break;
      }
      case 'ramp': {
        const g = worldBox(w, h, d, kit.rampTile);
        batch.add(g, kit.ramp(b.color), mat, outline);
        g.dispose();
        break;
      }
      case 'rail': {
        // Garde-corps : deux barres + poteaux, orienté selon sa plus grande dimension
        const alongZ = d > w;
        const len = alongZ ? d : w;
        const bar = alongZ ? new THREE.BoxGeometry(0.12, 0.12, len) : new THREE.BoxGeometry(len, 0.12, 0.12);
        const yTop = b.pos[1] + h / 2 - 0.06;
        batch.add(bar, kit.rail, T(b.pos[0], yTop, b.pos[2]), outline * 0.5);
        batch.add(bar, kit.rail, T(b.pos[0], yTop - 0.45, b.pos[2]), outline * 0.5);
        bar.dispose();
        const post = new THREE.BoxGeometry(0.12, h, 0.12);
        const n = Math.max(2, Math.round(len / 2));
        for (let i = 0; i <= n; i++) {
          const t = -len / 2 + (len * i) / n;
          batch.add(post, kit.rail, alongZ ? T(b.pos[0], b.pos[1], b.pos[2] + t) : T(b.pos[0] + t, b.pos[1], b.pos[2]));
        }
        post.dispose();
        break;
      }
      case 'pillar': {
        const g = worldBox(w, h, d, 2);
        batch.add(g, kit.pillar(b.color, h), mat, outline);
        g.dispose();
        if (h > 6 && style !== 'desert') {
          const cap = new THREE.BoxGeometry(w * 1.5, 0.4, d * 1.5);
          batch.add(cap, darkMetal, T(b.pos[0], 0.2, b.pos[2]), outline);
          cap.dispose();
        }
        if (style === 'desert' && h > 3) {
          // Obélisque : pointe pyramidale dorée
          const tip = new THREE.ConeGeometry(Math.max(w, d) * 0.72, 1.4, 4);
          tip.rotateY(Math.PI / 4);
          batch.add(tip, toon(0xffd23f), T(b.pos[0], b.pos[1] + h / 2 + 0.7, b.pos[2]), outline);
          tip.dispose();
        }
        break;
      }
      case 'machine':
        buildMachine(b, batch, group, animated, outline);
        break;
      case 'conveyor':
        buildConveyor(b, batch, group, animated, disposables, outline, quality);
        break;
      case 'container': {
        const g = worldBox(w, h, d, 2);
        const color = b.color ?? 0x3a86ff;
        const tex = style === 'space' ? hullTexture() : corrugatedTexture();
        batch.add(g, toon(color, { map: tex }), mat, outline);
        g.dispose();
        // Roues (train jouet) si conteneur bas
        if (h < 2.5) {
          const wheel = new THREE.CylinderGeometry(0.35, 0.35, 0.2, 16);
          wheel.rotateX(Math.PI / 2);
          for (const sx of [-1, 1])
            for (const sz of [-1, 1]) batch.add(wheel, toon(0x1d1b3a), T(b.pos[0] + sx * (w / 2 - 0.6), 0.3, b.pos[2] + sz * (d / 2 + 0.05)));
          wheel.dispose();
        }
        break;
      }
      case 'car':
        buildVehicle(b, style, batch, outline);
        break;
      case 'planter': {
        const g = worldBox(w, h, d, 1);
        batch.add(g, toon(0xffffff, { map: plankTexture() }), mat, outline);
        g.dispose();
        const soil = new THREE.BoxGeometry(w - 0.2, 0.06, d - 0.2);
        batch.add(soil, toon(0x6a994e), T(b.pos[0], b.pos[1] + h / 2 + 0.01, b.pos[2]));
        soil.dispose();
        break;
      }
      case 'reactor':
        buildReactor(b, batch, group, animated, outline);
        break;
      case 'bars':
        buildBars(b, batch);
        break;
      case 'fence':
        buildFence(b, batch, group);
        break;
      case 'tower':
        buildTower(b, batch, group, animated, outline);
        break;
      case 'island': {
        // Île flottante : herbe dessus, terre et roche dessous, prolongée par une pointe rocheuse.
        const grassH = 0.3;
        const top = worldBox(w, grassH, d, kit.floorTile);
        batch.add(top, kit.floor, new THREE.Matrix4().multiplyMatrices(mat, T(0, h / 2 - grassH / 2, 0)));
        top.dispose();
        const earth = toon(0xffffff, { map: earthTexture() });
        const body = worldBox(w * 0.98, h - grassH, d * 0.98, 3);
        batch.add(body, earth, new THREE.Matrix4().multiplyMatrices(mat, T(0, -grassH / 2, 0)));
        body.dispose();
        const r = Math.min(w, d) * 0.5;
        const depth = Math.max(w, d) * 0.6;
        const cone = new THREE.CylinderGeometry(r, 0.4, depth, 7, 2);
        batch.add(cone, earth, new THREE.Matrix4().multiplyMatrices(mat, T(0, -h / 2 - depth / 2 + 0.05, 0)));
        cone.dispose();
        break;
      }
      case 'bridge': {
        const g = worldBox(w, h, d, 1.5);
        batch.add(g, toon(0xffffff, { map: plankTexture() }), mat, outline);
        g.dispose();
        // Longerons sombres sous les planches (purement visuels).
        const beam = new THREE.BoxGeometry(0.2, 0.25, d);
        for (const sx of [-1, 1]) batch.add(beam, toon(0x6b3e1e), new THREE.Matrix4().multiplyMatrices(mat, T(sx * (w / 2 - 0.15), -h / 2 - 0.12, 0)));
        beam.dispose();
        break;
      }
      case 'console': {
        const g = new THREE.BoxGeometry(w, h, d);
        batch.add(g, toon(0x3d4a63), mat, outline);
        g.dispose();
        const screen = new THREE.BoxGeometry(w * 0.8, 0.05, d * 0.7);
        const sm = new THREE.Matrix4().multiplyMatrices(mat, T(0, h / 2 + 0.03, 0));
        batch.add(screen, toon(0x4cc9f0, { emissive: 0x2a8fb0 }), sm);
        screen.dispose();
        const btn = new THREE.BoxGeometry(0.12, 0.06, 0.12);
        const colors = [0xef476f, 0x06d6a0, 0xffd166];
        colors.forEach((c, i) => {
          const off = (i - 1) * 0.25;
          const m = new THREE.Matrix4().multiplyMatrices(mat, T(w > d ? off : 0, h / 2 + 0.06, w > d ? -d * 0.38 : off));
          batch.add(btn, toon(c, { emissive: c >> 1 }), m);
        });
        btn.dispose();
        break;
      }
    }
  }

  for (const dcl of def.decals) addDecal(dcl, batch);

  buildSky(def, group, batch, animated, disposables);

  for (const p of def.props) buildProp(p, group, batch, animated, outline, style);

  batch.build(group, quality !== 'low');

  return {
    group,
    update(dt, time) {
      for (const a of animated) a(dt, time);
    },
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose();
      });
      for (const d of disposables) d.dispose();
    },
  };
}

// ---------------------------------------------------------------- Cache-cache
/**
 * Objet d'un déguisement, dessiné avec exactement le même code que les décors
 * de l'arène (pieds à l'origine, face avant vers +z) : le joueur caché a la
 * même apparence que les vrais objets.
 */
export function buildDisguiseObject(def: DisguiseDef, style: MapStyle, quality: Quality): THREE.Group {
  const group = new THREE.Group();
  group.name = `disguise-${def.id}`;
  const batch = new StaticBatcher();
  const outline = quality === 'low' ? 0 : 0.035;
  const animated: Animator[] = [];
  if (def.prop) buildProp(def.prop, group, batch, animated, outline, style);
  if (def.box) {
    const b = def.box;
    const [w, h, d] = b.size;
    const mat = boxMatrix(b);
    const g = new THREE.BoxGeometry(w, h, d);
    if (b.kind === 'block') batch.add(g, toon(0xffffff, { map: letterTexture(b.label ?? '?', b.color ?? 0xef476f) }), mat, outline);
    else if (b.kind === 'console') {
      batch.add(g, toon(0x3d4a63), mat, outline);
      const screen = new THREE.BoxGeometry(w * 0.8, 0.05, d * 0.7);
      batch.add(screen, toon(0x4cc9f0, { emissive: 0x2a8fb0 }), new THREE.Matrix4().makeTranslation(0, h + 0.03, 0));
      screen.dispose();
    } else batch.add(g, kitFor(style).crate(), mat, outline);
    g.dispose();
  }
  // Fusion sans matrice fixe : l'objet se déplace avec le joueur.
  batch.build(group, quality !== 'low');
  group.traverse((o) => {
    o.matrixAutoUpdate = true;
  });
  return group;
}

// ---------------------------------------------------------------- Éléments communs
function buildMachine(b: BoxDef, batch: StaticBatcher, group: THREE.Group, animated: Animator[], outline: number): void {
  const [w, h, d] = b.size;
  const mat = boxMatrix(b);
  const color = b.color ?? 0xff6b6b;
  const g = worldBox(w, h, d, 2);
  batch.add(g, toon(color), mat, outline);
  g.dispose();
  // Panneau de contrôle et boutons
  const panel = new THREE.BoxGeometry(Math.min(w, d) * 0.6, h * 0.25, 0.1);
  const faceZ = b.pos[2] + d / 2 + 0.05;
  batch.add(panel, toon(0x2b2d42), T(b.pos[0], b.pos[1] + h * 0.1, faceZ));
  batch.add(panel, toon(0x2b2d42), T(b.pos[0], b.pos[1] + h * 0.1, b.pos[2] - d / 2 - 0.05));
  panel.dispose();
  const btn = new THREE.SphereGeometry(0.12, 10, 8);
  const colors = [0xef476f, 0x06d6a0, 0xffd166];
  for (let i = 0; i < 3; i++) {
    const bx = b.pos[0] - 0.4 + i * 0.4;
    batch.add(btn, toon(colors[i]!, { emissive: colors[i]! >> 1 }), T(bx, b.pos[1] + h * 0.1, faceZ + 0.08));
    batch.add(btn, toon(colors[i]!, { emissive: colors[i]! >> 1 }), T(bx, b.pos[1] + h * 0.1, b.pos[2] - d / 2 - 0.13));
  }
  btn.dispose();
  // Grande presse centrale : piston animé au-dessus
  if (h >= 5) {
    const piston = new THREE.Group();
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 4, 16), toon(0xc0c7d1));
    rod.position.y = 2;
    const head = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.6, d * 0.8), toon(0xffd23f));
    const stamp = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.3, 24), toon(0xff6b6b));
    stamp.position.y = -0.4;
    piston.add(rod, head, stamp);
    if (outline) {
      for (const c of [rod, head, stamp]) {
        const o = new THREE.Mesh(c.geometry, outlineMaterial());
        o.scale.setScalar(1.04);
        c.add(o);
      }
    }
    piston.position.set(b.pos[0], b.pos[1] + h / 2 + 2.5, b.pos[2]);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.6, d + 0.6), toon(0x3d6fb6));
    frame.position.set(b.pos[0], b.pos[1] + h / 2 + 5.4, b.pos[2]);
    const legGeo = new THREE.BoxGeometry(0.4, 5.4, 0.4);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(legGeo, toon(0x3d6fb6));
        leg.position.set(b.pos[0] + sx * (w / 2 + 0.1), b.pos[1] + h / 2 + 2.7, b.pos[2] + sz * (d / 2 + 0.1));
        group.add(leg);
      }
    group.add(piston, frame);
    const baseY = piston.position.y;
    animated.push((_dt, t) => {
      const c = (t * 0.6) % 1;
      const k = c < 0.15 ? c / 0.15 : c < 0.3 ? 1 : Math.max(0, 1 - (c - 0.3) / 0.7);
      piston.position.y = baseY - k * 1.6;
    });
  }
}

function buildConveyor(
  b: BoxDef,
  batch: StaticBatcher,
  group: THREE.Group,
  animated: Animator[],
  disposables: { dispose(): void }[],
  outline: number,
  quality: Quality,
): void {
  const [w, h, d] = b.size;
  const body = worldBox(w, h * 0.8, d, 2);
  batch.add(body, toon(0x4a5568), T(b.pos[0], b.pos[1] - h * 0.1, b.pos[2]), outline);
  body.dispose();
  // Tapis animé
  const beltTex = beltTexture().clone();
  beltTex.wrapS = THREE.RepeatWrapping;
  beltTex.repeat.set(w / 1.5, 1);
  beltTex.needsUpdate = true;
  disposables.push(beltTex);
  const belt = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, 0.06, d * 0.85), new THREE.MeshToonMaterial({ map: beltTex, color: 0xffffff }));
  belt.position.set(b.pos[0], b.pos[1] + h / 2 + 0.01, b.pos[2]);
  belt.receiveShadow = true;
  group.add(belt);
  animated.push((dt) => {
    beltTex.offset.x -= dt * 0.6;
  });
  // Rebords jaunes
  const side = new THREE.BoxGeometry(w, 0.18, 0.12);
  for (const s of [-1, 1]) batch.add(side, toon(0xffd23f), T(b.pos[0], b.pos[1] + h / 2 + 0.06, b.pos[2] + s * (d / 2 - 0.06)));
  side.dispose();
  // Jouets sur le tapis
  const toyColors = [0xef476f, 0x06d6a0, 0xffd166, 0x118ab2];
  const toyGeo = new THREE.BoxGeometry(0.4, 0.4, 0.4);
  const toys: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const t = new THREE.Mesh(toyGeo, toon(toyColors[i]!));
    t.castShadow = quality !== 'low';
    group.add(t);
    toys.push(t);
  }
  disposables.push(toyGeo);
  animated.push((_dt, time) => {
    toys.forEach((t, i) => {
      const u = ((time * 0.6) / w + i / toys.length) % 1;
      t.position.set(b.pos[0] - w / 2 + 0.3 + u * (w - 0.6), b.pos[1] + h / 2 + 0.25, b.pos[2]);
      t.rotation.y = u * 4;
    });
  });
}

/** Immeuble : façade à fenêtres, corniche, enseigne éventuelle. */
function buildBuilding(b: BoxDef, batch: StaticBatcher, group: THREE.Group, outline: number): void {
  const [w, h, d] = b.size;
  const color = b.color ?? 0xe9c46a;
  const perimeter = h > 12;
  const g = worldBox(w, h, d, 3.2);
  batch.add(g, toon(0xffffff, { map: facadeTexture(color) }), boxMatrix(b), perimeter ? 0 : outline);
  g.dispose();
  const top = b.pos[1] + h / 2;
  const darker = new THREE.Color(color).multiplyScalar(0.7).getHex();
  // Corniche et soubassement
  const cornice = new THREE.BoxGeometry(w + 0.3, 0.35, d + 0.3);
  batch.add(cornice, toon(darker), T(b.pos[0], top - 0.17, b.pos[2]), outline);
  cornice.dispose();
  const base = new THREE.BoxGeometry(w + 0.06, 0.6, d + 0.06);
  batch.add(base, toon(0x6c757d), T(b.pos[0], b.pos[1] - h / 2 + 0.3, b.pos[2]));
  base.dispose();
  if (!perimeter && h >= 6) {
    // Petits équipements sur le toit
    const box = new THREE.BoxGeometry(1.2, 0.8, 1.2);
    batch.add(box, toon(0xadb5bd), T(b.pos[0] - w * 0.25, top + 0.4, b.pos[2] + d * 0.2), outline);
    box.dispose();
  }
  if (b.label) {
    // Enseigne sur les deux grandes façades
    const alongZ = d > w;
    const width = Math.min(alongZ ? d : w, 4.5) * 0.85;
    const tex = textTexture(b.label, 0x1d1b3a, '#ffd23f');
    const y = Math.min(top - 0.9, b.pos[1] - h / 2 + 3.6);
    for (const s of [-1, 1]) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 4), new THREE.MeshBasicMaterial({ map: tex }));
      if (alongZ) {
        plane.position.set(b.pos[0] + s * (w / 2 + 0.03), y, b.pos[2]);
        plane.rotation.y = (s * Math.PI) / 2;
      } else {
        plane.position.set(b.pos[0], y, b.pos[2] + s * (d / 2 + 0.03));
        plane.rotation.y = s > 0 ? 0 : Math.PI;
      }
      group.add(plane);
    }
  }
}

/** Coque de la station : panneaux, hublots donnant sur l'espace, liseré lumineux. */
function buildHull(b: BoxDef, batch: StaticBatcher, outline: number): void {
  const [w, h, d] = b.size;
  const g = worldBox(w, h, d, 3);
  batch.add(g, toon(0xffffff, { map: hullTexture() }), boxMatrix(b), 0);
  g.dispose();
  const alongX = w > d;
  const len = alongX ? w : d;
  const glow = toon(0x4cc9f0, { emissive: 0x2a8fb0 });
  const strip = alongX ? new THREE.BoxGeometry(len, 0.15, d + 0.06) : new THREE.BoxGeometry(w + 0.06, 0.15, len);
  batch.add(strip, glow, T(b.pos[0], 1.1, b.pos[2]));
  batch.add(strip, glow, T(b.pos[0], h - 0.6, b.pos[2]));
  strip.dispose();
  const top = alongX ? new THREE.BoxGeometry(len + 0.2, 0.4, d + 0.3) : new THREE.BoxGeometry(w + 0.3, 0.4, len + 0.2);
  batch.add(top, toon(0x5a6a8a), T(b.pos[0], h + 0.2, b.pos[2]), outline);
  top.dispose();
  // Hublots : disques sombres étoilés sur la face intérieure
  const win = new THREE.CylinderGeometry(0.9, 0.9, 0.1, 20);
  win.rotateX(Math.PI / 2);
  if (!alongX) win.rotateY(Math.PI / 2);
  const glass = toon(0x1b2550, { emissive: 0x0b1026 });
  const frame = new THREE.TorusGeometry(0.95, 0.12, 8, 24);
  if (!alongX) frame.rotateY(Math.PI / 2);
  const inward = alongX ? -Math.sign(b.pos[2]) : -Math.sign(b.pos[0]);
  const depth = (alongX ? d : w) / 2 + 0.04;
  for (let t = -len / 2 + 5; t <= len / 2 - 5; t += 7) {
    const x = alongX ? b.pos[0] + t : b.pos[0] + inward * depth;
    const z = alongX ? b.pos[2] + inward * depth : b.pos[2] + t;
    batch.add(win, glass, T(x, 4.6, z));
    batch.add(frame, toon(0x8f9bb3), T(x, 4.6, z));
  }
  win.dispose();
  frame.dispose();
}

/** Arête irrégulière au sommet des falaises (purement décorative). */
function addCliffTop(b: BoxDef, batch: StaticBatcher): void {
  const [w, h, d] = b.size;
  const alongX = w > d;
  const len = alongX ? w : d;
  const mat = toon(0xffffff, { map: rockTexture() });
  let seed = Math.abs(Math.round(b.pos[0] * 7 + b.pos[2] * 13)) + 1;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let t = -len / 2; t < len / 2; t += 3 + rand() * 4) {
    const bw = 3 + rand() * 4;
    const bh = 1 + rand() * 4;
    const thick = Math.min(w, d) * (0.6 + rand() * 0.6);
    const g = worldBox(alongX ? bw : thick, bh, alongX ? thick : bw, 6);
    batch.add(g, mat, T(b.pos[0] + (alongX ? t : 0), h + bh / 2 - 0.2, b.pos[2] + (alongX ? 0 : t)));
    g.dispose();
  }
}

/** Voiture (ville), jeep sans toit (désert) ou rover (espace). */
function buildVehicle(b: BoxDef, style: MapStyle, batch: StaticBatcher, outline: number): void {
  const [w, h, d] = b.size;
  const base = boxMatrix(b);
  const at = (x: number, y: number, z: number) => new THREE.Matrix4().multiplyMatrices(base, T(x, y - h / 2, z));
  const color = toon(b.color ?? 0xe63946);
  const dark = toon(0x1d1b3a);
  const wheelR = style === 'space' ? 0.45 : 0.35;
  const bodyBottom = wheelR * 0.7;
  const bodyH = h * (style === 'desert' ? 0.45 : 0.5);
  const body = new THREE.BoxGeometry(w, bodyH, d);
  batch.add(body, color, at(0, bodyBottom + bodyH / 2, 0), outline);
  body.dispose();
  const wheel = new THREE.CylinderGeometry(wheelR, wheelR, 0.3, 16);
  wheel.rotateX(Math.PI / 2);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) batch.add(wheel, dark, at(sx * (w / 2 - 0.75), wheelR, sz * (d / 2 - 0.05)), outline * 0.5);
  wheel.dispose();
  const top = bodyBottom + bodyH;
  if (style === 'city') {
    const cabin = new THREE.BoxGeometry(w * 0.55, h - top, d * 0.88);
    batch.add(cabin, color, at(-w * 0.05, top + (h - top) / 2, 0), outline);
    cabin.dispose();
    const glass = new THREE.BoxGeometry(w * 0.57, (h - top) * 0.6, d * 0.9);
    batch.add(glass, toon(0x9bd4f5), at(-w * 0.05, top + (h - top) * 0.45, 0));
    glass.dispose();
  } else if (style === 'desert') {
    const bar = new THREE.BoxGeometry(0.12, h - top, d * 0.9);
    batch.add(bar, dark, at(-w * 0.1, top + (h - top) / 2, 0), outline * 0.5);
    bar.dispose();
    const seat = new THREE.BoxGeometry(0.6, 0.5, d * 0.7);
    batch.add(seat, toon(0x6b3e1e), at(w * 0.05, top + 0.25, 0));
    seat.dispose();
  } else {
    const dome = new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    batch.add(dome, toon(0x9bd4f5), new THREE.Matrix4().multiplyMatrices(at(-w * 0.1, top, 0), new THREE.Matrix4().makeScale(w * 0.25, h - top, d * 0.35)), outline);
    dome.dispose();
    const mast = new THREE.CylinderGeometry(0.04, 0.04, 1, 6);
    batch.add(mast, dark, at(w * 0.35, top + 0.5, d * 0.3));
    mast.dispose();
  }
  // Phares
  const light = new THREE.BoxGeometry(0.06, 0.18, 0.35);
  const lampMat = toon(0xfff3b0, { emissive: 0x806a20 });
  for (const sz of [-1, 1]) batch.add(light, lampMat, at(w / 2 + 0.02, bodyBottom + bodyH * 0.6, sz * d * 0.3));
  light.dispose();
}

/** Réacteur : bloc central, liserés lumineux, anneau et cœur animés. */
function buildReactor(b: BoxDef, batch: StaticBatcher, group: THREE.Group, animated: Animator[], outline: number): void {
  const [w, h, d] = b.size;
  const g = worldBox(w, h, d, 2);
  batch.add(g, toon(0x3d4a63, { map: metalPanelTexture() }), boxMatrix(b), outline);
  g.dispose();
  const color = b.color ?? 0x4cc9f0;
  const glow = toon(color, { emissive: new THREE.Color(color).multiplyScalar(0.6).getHex() });
  const stripX = new THREE.BoxGeometry(0.35, h * 0.8, 0.08);
  const stripZ = new THREE.BoxGeometry(0.08, h * 0.8, 0.35);
  for (const t of [-w / 4, w / 4]) {
    batch.add(stripX, glow, T(b.pos[0] + t, b.pos[1], b.pos[2] + d / 2 + 0.04));
    batch.add(stripX, glow, T(b.pos[0] + t, b.pos[1], b.pos[2] - d / 2 - 0.04));
    batch.add(stripZ, glow, T(b.pos[0] + w / 2 + 0.04, b.pos[1], b.pos[2] + t));
    batch.add(stripZ, glow, T(b.pos[0] - w / 2 - 0.04, b.pos[1], b.pos[2] + t));
  }
  stripX.dispose();
  stripZ.dispose();
  const top = b.pos[1] + h / 2;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(Math.min(w, d) * 0.42, 0.22, 12, 40), toon(0xdfe7fd));
  ring.rotation.x = Math.PI / 2;
  ring.position.set(b.pos[0], top + 1.2, b.pos[2]);
  const coreMat = new THREE.MeshBasicMaterial({ color });
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.9, 20, 14), coreMat);
  core.position.set(b.pos[0], top + 1.2, b.pos[2]);
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.5, 1.2, 12), toon(0x5a6a8a));
  pillar.position.set(b.pos[0], top + 0.4, b.pos[2]);
  group.add(ring, core, pillar);
  animated.push((_dt, t) => {
    ring.rotation.z = t * 0.8;
    ring.position.y = top + 1.2 + Math.sin(t * 1.5) * 0.15;
    core.scale.setScalar(1 + Math.sin(t * 4) * 0.08);
  });
}

// ---------------------------------------------------------------- Pénitencier
const steelMat = () => toon(0x4a5568);

/** Barreaux de cellule : barres verticales tous les 16 cm, trois traverses plates. */
function buildBars(b: BoxDef, batch: StaticBatcher): void {
  const [w, h, d] = b.size;
  const alongZ = d > w;
  const len = alongZ ? d : w;
  const [x, y, z] = b.pos;
  const n = Math.max(2, Math.round(len / 0.16));
  const bar = new THREE.BoxGeometry(0.05, h, 0.05);
  for (let i = 0; i <= n; i++) {
    const t = -len / 2 + (len * i) / n;
    batch.add(bar, steelMat(), alongZ ? T(x, y, z + t) : T(x + t, y, z));
  }
  bar.dispose();
  const flat = alongZ ? new THREE.BoxGeometry(0.09, 0.09, len) : new THREE.BoxGeometry(len, 0.09, 0.09);
  for (const fy of [-h / 2 + 0.05, 0, h / 2 - 0.05]) batch.add(flat, steelMat(), T(x, y + fy, z));
  flat.dispose();
}

let chainMat: THREE.MeshToonMaterial | null = null;
/** Grillage de la cour : poteaux, lisses, toile en losanges (transparente) et barbelés. */
function buildFence(b: BoxDef, batch: StaticBatcher, group: THREE.Group): void {
  const [w, h, d] = b.size;
  const alongZ = d > w;
  const len = alongZ ? d : w;
  const [x, y, z] = b.pos;
  const at = (t: number, yy: number) => (alongZ ? T(x, yy, z + t) : T(x + t, yy, z));
  const post = new THREE.CylinderGeometry(0.06, 0.06, h + 0.5, 8);
  const n = Math.max(1, Math.ceil(len / 2.6));
  for (let i = 0; i <= n; i++) batch.add(post, steelMat(), at(-len / 2 + (len * i) / n, y + 0.25));
  post.dispose();
  const railGeo = new THREE.CylinderGeometry(0.035, 0.035, len, 6);
  if (alongZ) railGeo.rotateX(Math.PI / 2);
  else railGeo.rotateZ(Math.PI / 2);
  for (const ry of [y - h / 2 + 0.08, y + h / 2 - 0.05]) batch.add(railGeo, steelMat(), T(x, ry, z));
  railGeo.dispose();
  // Barbelés : spirale suggérée par des anneaux perpendiculaires au grillage.
  const coil = new THREE.TorusGeometry(0.2, 0.014, 4, 12);
  if (!alongZ) coil.rotateY(Math.PI / 2);
  const coils = Math.round(len / 0.3);
  for (let i = 0; i <= coils; i++) batch.add(coil, toon(0x8d99ae), at(-len / 2 + (len * i) / coils, y + h / 2 + 0.25));
  coil.dispose();
  // Toile : maillage transparent, sans ombre portée (sinon elle ferait un rideau d'ombre).
  chainMat ??= new THREE.MeshToonMaterial({
    color: 0xc0c7d1,
    gradientMap: toonGradient(),
    map: chainLinkTexture(),
    alphaTest: 0.5,
    side: THREE.DoubleSide,
  });
  const meshH = h - 0.12;
  const plane = new THREE.PlaneGeometry(len, meshH);
  const uv = plane.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * len) / 0.35, (uv.getY(i) * meshH) / 0.35);
  if (alongZ) plane.rotateY(Math.PI / 2);
  const mesh = new THREE.Mesh(plane, chainMat);
  mesh.position.set(x, y, z);
  mesh.name = 'fence-mesh';
  group.add(mesh);
}

/** Mirador : fût de béton, échelle, cabine vitrée, toit et projecteur qui balaie la cour. */
function buildTower(b: BoxDef, batch: StaticBatcher, group: THREE.Group, animated: Animator[], outline: number): void {
  const [w, h, d] = b.size;
  const [x, y, z] = b.pos;
  const k = w / 3;
  const top = y + h / 2;
  const concrete = toon(0xb9bec6, { map: concreteTexture() });
  const base = worldBox(w, h, d, 2);
  batch.add(base, concrete, boxMatrix(b), outline);
  base.dispose();
  // Échelle sur une face (décor)
  const rung = new THREE.BoxGeometry(0.6 * k, 0.05, 0.05);
  const side = new THREE.BoxGeometry(0.06, h, 0.06);
  for (const s of [-1, 1]) batch.add(side, steelMat(), T(x + s * 0.3 * k, y, z + d / 2 + 0.12));
  for (let ry = 0.35; ry < h; ry += 0.35) batch.add(rung, steelMat(), T(x, ry, z + d / 2 + 0.12));
  rung.dispose();
  side.dispose();
  // Plancher de la cabine, murets, montants, vitres, toit
  const cw = 4.2 * k;
  const floor = worldBox(cw + 0.4 * k, 0.25 * k, cw + 0.4 * k, 2);
  batch.add(floor, concrete, T(x, top + 0.12 * k, z), outline);
  floor.dispose();
  const lowH = 0.9 * k;
  const winH = 1.1 * k;
  const wallMat = toon(0xc9c4b8, { map: brickTexture() });
  for (const s of [-1, 1]) {
    const wx = worldBox(cw, lowH, 0.15 * k, 2);
    batch.add(wx, wallMat, T(x, top + 0.25 * k + lowH / 2, z + (s * cw) / 2), outline);
    wx.dispose();
    const wz = worldBox(0.15 * k, lowH, cw, 2);
    batch.add(wz, wallMat, T(x + (s * cw) / 2, top + 0.25 * k + lowH / 2, z), outline);
    wz.dispose();
  }
  const glassY = top + 0.25 * k + lowH + winH / 2;
  const glass = toon(0xbfe3ff, { emissive: 0x2d4f66 });
  for (const s of [-1, 1]) {
    const gx = new THREE.BoxGeometry(cw - 0.2, winH, 0.05);
    batch.add(gx, glass, T(x, glassY, z + (s * cw) / 2));
    gx.dispose();
    const gz = new THREE.BoxGeometry(0.05, winH, cw - 0.2);
    batch.add(gz, glass, T(x + (s * cw) / 2, glassY, z));
    gz.dispose();
  }
  const postGeo = new THREE.BoxGeometry(0.18 * k, winH, 0.18 * k);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) batch.add(postGeo, steelMat(), T(x + (sx * cw) / 2, glassY, z + (sz * cw) / 2), outline);
  postGeo.dispose();
  const roofY = glassY + winH / 2 + 0.15 * k;
  const roof = new THREE.BoxGeometry(cw + 0.8 * k, 0.3 * k, cw + 0.8 * k);
  batch.add(roof, toon(0x3d4a5c), T(x, roofY, z), outline);
  roof.dispose();
  // Projecteur tournant : boîtier et faisceau translucide dirigé vers la cour
  const spot = new THREE.Group();
  spot.position.set(x, roofY + 0.35 * k, z);
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.28 * k, 0.36 * k, 0.6 * k, 12), toon(0x2b2d42));
  housing.rotation.z = Math.PI / 2;
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.27 * k, 16), new THREE.MeshBasicMaterial({ color: 0xfff6cf }));
  lens.position.x = 0.31 * k;
  lens.rotation.y = Math.PI / 2;
  const beamLen = 9 * k;
  const beam = new THREE.Mesh(
    new THREE.ConeGeometry(1.1 * k, beamLen, 20, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide }),
  );
  // Cône : sommet au projecteur, ouvert vers l'extérieur (+x local) et vers le bas.
  beam.geometry.translate(0, -beamLen / 2, 0);
  beam.rotation.z = Math.PI / 2 - 0.55;
  beam.name = 'searchlight-beam';
  const tilt = beam;
  spot.add(housing, lens, tilt);
  group.add(spot);
  animated.push((_dt, t) => {
    spot.rotation.y = t * 0.45;
  });
}

// ---------------------------------------------------------------- Décalques au sol
const DECAL_LAYER: Record<DecalDef['type'], number> = {
  road: 0,
  sidewalk: 1,
  grass: 1,
  sand: 1,
  stripes: 2,
  helipad: 2,
  water: 3,
  crosswalk: 3,
  court: 1,
};
const DECAL_TILE: Record<DecalDef['type'], [number, number] | null> = {
  road: [8, 0], // 0 : toute la largeur
  crosswalk: [0, 1],
  sidewalk: [1.5, 1.5],
  grass: [2.5, 2.5],
  water: [3, 3],
  helipad: null, // une seule fois
  stripes: [2, 2],
  sand: [3, 3],
  court: null, // un seul terrain
};
const decalMats = new Map<string, THREE.MeshToonMaterial>();

function addDecal(dcl: DecalDef, batch: StaticBatcher): void {
  const [w, d] = dcl.size;
  const g = new THREE.PlaneGeometry(w, d);
  g.rotateX(-Math.PI / 2);
  const tile = DECAL_TILE[dcl.type];
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const su = tile ? (tile[0] === 0 ? 1 : w / tile[0]) : 1;
    const sv = tile ? (tile[1] === 0 ? 1 : d / tile[1]) : 1;
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  let mat = decalMats.get(dcl.type);
  if (!mat) {
    mat = toon(0xffffff, { map: decalTexture(dcl.type), key: `decal-${dcl.type}` }).clone();
    mat.transparent = dcl.type === 'crosswalk';
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -2 - DECAL_LAYER[dcl.type];
    mat.polygonOffsetUnits = -2 - DECAL_LAYER[dcl.type];
    decalMats.set(dcl.type, mat);
  }
  batch.add(g, mat, T(dcl.pos[0], 0.01 + DECAL_LAYER[dcl.type] * 0.006, dcl.pos[1]));
  g.dispose();
}

// ---------------------------------------------------------------- Ciel et décors lointains
function buildSky(def: MapDef, group: THREE.Group, batch: StaticBatcher, animated: Animator[], disposables: { dispose(): void }[]): void {
  const [hx, hz] = def.halfSize;
  // Facteur d'agrandissement de l'arène : toit et décors lointains suivent.
  const k = def.scale ?? 1;
  switch (def.style) {
    case 'factory': {
      // Toit : poutres et verrières (pas de collision)
      const beam = new THREE.BoxGeometry(hx * 2 + 2 * k, 0.6 * k, 0.5 * k);
      for (let z = -hz + 4 * k; z <= hz - 4 * k; z += 8 * k) batch.add(beam, toon(0x3d6fb6), T(0, 12.2 * k, z));
      beam.dispose();
      const glass = new THREE.Mesh(
        new THREE.PlaneGeometry(hx * 2 + 2 * k, hz * 2 + 2 * k),
        new THREE.MeshBasicMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }),
      );
      glass.rotation.x = Math.PI / 2;
      glass.position.y = 12.6 * k;
      group.add(glass);
      break;
    }
    case 'city': {
      // Silhouette de la ville au loin
      const colors = [0xf4a261, 0x90be6d, 0x8ecae6, 0xe5989b, 0xb5838d, 0xffd166];
      let i = 0;
      for (let a = 0; a < Math.PI * 2; a += 0.16, i++) {
        const r = (52 + ((i * 37) % 23)) * k;
        const height = (18 + ((i * 53) % 26)) * k;
        const width = (7 + ((i * 29) % 6)) * k;
        const g = worldBox(width, height, width, 3.2);
        batch.add(g, toon(0xffffff, { map: facadeTexture(colors[i % colors.length]!) }), T(Math.cos(a) * r * 1.15, height / 2, Math.sin(a) * r * 0.85));
        g.dispose();
      }
      addClouds(group, animated, 10, 0xffffff, k);
      break;
    }
    case 'space': {
      // Étoiles (sans brouillard), planète à anneaux et lune
      const count = 900;
      const pos = new Float32Array(count * 3);
      let s = 7;
      const rand = () => {
        s = (s * 16807) % 2147483647;
        return s / 2147483647;
      };
      for (let k = 0; k < count; k++) {
        const u = rand() * 2 - 1;
        const th = rand() * Math.PI * 2;
        const rr = Math.sqrt(1 - u * u);
        const y = Math.abs(u) * 0.95 + 0.05;
        pos.set([Math.cos(th) * rr * 180, y * 180 - 10, Math.sin(th) * rr * 180], k * 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const stars = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false }));
      group.add(stars);
      const planet = new THREE.Mesh(new THREE.SphereGeometry(26, 32, 20), new THREE.MeshBasicMaterial({ color: 0x9d4edd, fog: false }));
      planet.position.set(-90, 70, -140);
      const band = new THREE.Mesh(new THREE.SphereGeometry(26.3, 32, 4, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.12), new THREE.MeshBasicMaterial({ color: 0xc77dff, fog: false }));
      band.position.copy(planet.position);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(34, 46, 48),
        new THREE.MeshBasicMaterial({ color: 0xffd6a5, side: THREE.DoubleSide, transparent: true, opacity: 0.75, fog: false }),
      );
      ring.position.copy(planet.position);
      ring.rotation.set(Math.PI / 2.4, 0.3, 0);
      const moon = new THREE.Mesh(new THREE.SphereGeometry(7, 20, 14), new THREE.MeshBasicMaterial({ color: 0xe9ecef, fog: false }));
      moon.position.set(110, 55, 120);
      group.add(planet, band, ring, moon);
      animated.push((dt) => {
        planet.rotation.y += dt * 0.02;
        stars.rotation.y += dt * 0.004;
      });
      break;
    }
    case 'desert': {
      // Mesas lointaines, soleil, quelques nuages
      const mat = toon(0xffffff, { map: rockTexture() });
      let i = 0;
      for (let a = 0.2; a < Math.PI * 2; a += 0.45, i++) {
        const r = (75 + ((i * 41) % 30)) * k;
        const height = (16 + ((i * 47) % 22)) * k;
        const width = (14 + ((i * 31) % 16)) * k;
        const g = worldBox(width, height, width * 0.7, 6);
        batch.add(g, mat, T(Math.cos(a) * r, height / 2 - 1, Math.sin(a) * r));
        g.dispose();
        const capH = 2 + (i % 3);
        const cap = worldBox(width * 1.15, capH, width * 0.8, 6);
        batch.add(cap, mat, T(Math.cos(a) * r, height - 1 + capH / 2, Math.sin(a) * r));
        cap.dispose();
      }
      const sun = new THREE.Mesh(new THREE.CircleGeometry(12, 32), new THREE.MeshBasicMaterial({ color: 0xfff3b0, fog: false }));
      sun.position.set(-60, 110, 40);
      sun.lookAt(0, 0, 0);
      group.add(sun);
      addClouds(group, animated, 5, 0xfff8ec, k);
      break;
    }
    case 'sky': {
      // Mer de nuages loin sous les îles (le vide), îlots lointains et nuages hauts.
      addCloudSea(group, animated, k);
      const earth = toon(0xffffff, { map: earthTexture() });
      const grass = toon(0xffffff, { map: grassTexture() });
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + 0.35;
        const r = 95 + ((i * 37) % 40);
        const y = -6 + ((i * 53) % 30);
        const size = 6 + ((i * 29) % 9);
        const top = worldBox(size, 0.6, size * 0.8, 4);
        batch.add(top, grass, T(Math.cos(a) * r, y, Math.sin(a) * r));
        top.dispose();
        const cone = new THREE.CylinderGeometry(size * 0.5, 0.3, size * 0.9, 6);
        batch.add(cone, earth, T(Math.cos(a) * r, y - 0.3 - size * 0.45, Math.sin(a) * r));
        cone.dispose();
      }
      const sun = new THREE.Mesh(new THREE.CircleGeometry(10, 32), new THREE.MeshBasicMaterial({ color: 0xfff3b0, fog: false }));
      sun.position.set(-70, 95, -60);
      sun.lookAt(0, 0, 0);
      group.add(sun);
      addClouds(group, animated, 7, 0xffffff, 1.2);
      break;
    }
    case 'prison': {
      // Plafond de béton au ras des murs, percé au-dessus de la cour (décalque « court »).
      const court = def.decals.find((d) => d.type === 'court');
      const yx = (court?.size[0] ?? 18 * k) / 2;
      const yz = (court?.size[1] ?? 14 * k) / 2;
      const wallH = Math.max(...def.boxes.filter((b) => b.kind === 'wall').map((b) => b.pos[1] + b.size[1] / 2));
      const th = 0.8 * k;
      const ceilY = wallH + th / 2;
      const m = 1 * k;
      const slabMat = toon(0xd5d8dc, { map: concreteTexture() });
      const slab = (cx: number, cz: number, w: number, d: number) => {
        const geo = worldBox(w, th, d, 3);
        const mesh = new THREE.Mesh(geo, slabMat);
        mesh.position.set(cx, ceilY, cz);
        // Pas d'ombre portée : le soleil éclaire la cour, l'intérieur reste lisible.
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.name = 'prison-ceiling';
        group.add(mesh);
        disposables.push(geo);
      };
      const full = hx * 2 + 2 * m;
      slab(0, -(hz + m + yz) / 2, full, hz + m - yz);
      slab(0, (hz + m + yz) / 2, full, hz + m - yz);
      slab(-(hx + m + yx) / 2, 0, hx + m - yx, yz * 2);
      slab((hx + m + yx) / 2, 0, hx + m - yx, yz * 2);
      // Poutres sous le plafond (nord-sud) et rebord autour de l'ouverture
      const beamGeo = new THREE.BoxGeometry(0.5 * k, 0.6 * k, hz * 2);
      const beamMat = toon(0x8d99ae);
      for (let x = -hx + 6 * k; x < hx - 2 * k; x += 6 * k) {
        if (Math.abs(x) < yx + 0.5 * k) continue;
        const beam = new THREE.Mesh(beamGeo, beamMat);
        beam.position.set(x, wallH - 0.3 * k, 0);
        beam.castShadow = false;
        group.add(beam);
      }
      disposables.push(beamGeo);
      const rimMat = toon(0x3d4a5c);
      for (const s of [-1, 1]) {
        const rx = new THREE.Mesh(new THREE.BoxGeometry(yx * 2 + 0.6 * k, 0.5 * k, 0.3 * k), rimMat);
        rx.position.set(0, ceilY + th / 2 + 0.25 * k, s * (yz + 0.15 * k));
        const rz = new THREE.Mesh(new THREE.BoxGeometry(0.3 * k, 0.5 * k, yz * 2), rimMat);
        rz.position.set(s * (yx + 0.15 * k), ceilY + th / 2 + 0.25 * k, 0);
        group.add(rx, rz);
        disposables.push(rx.geometry, rz.geometry);
      }
      addClouds(group, animated, 6, 0xffffff, k);
      break;
    }
  }
  void disposables;
}

/** Archipel : mer de nuages sous les îles, qui dérive lentement (on y tombe). */
function addCloudSea(group: THREE.Group, animated: Animator[], k = 1): void {
  const mat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: null });
  const puff = new THREE.SphereGeometry(1, 10, 7);
  const sea = new THREE.Group();
  sea.name = 'cloud-sea';
  let s = 11;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let i = 0; i < 70; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 140 * k;
    const m = new THREE.Mesh(puff, mat);
    m.position.set(Math.cos(a) * r, -26 - rand() * 14, Math.sin(a) * r);
    m.scale.set(8 + rand() * 10, 2.5 + rand() * 3, 8 + rand() * 10);
    sea.add(m);
  }
  group.add(sea);
  animated.push((dt) => {
    sea.rotation.y += dt * 0.006;
  });
}

function addClouds(group: THREE.Group, animated: Animator[], n: number, color: number, k = 1): void {
  const mat = new THREE.MeshToonMaterial({ color, fog: false });
  const puff = new THREE.SphereGeometry(1, 12, 8);
  const clouds: THREE.Group[] = [];
  for (let i = 0; i < n; i++) {
    const c = new THREE.Group();
    for (let k = 0; k < 4; k++) {
      const m = new THREE.Mesh(puff, mat);
      m.position.set(k * 2.6 - 4, (k % 2) * 1.2, (k % 3) - 1);
      m.scale.setScalar(2.2 + (k % 2) * 0.9);
      c.add(m);
    }
    const a = (i / n) * Math.PI * 2 + 0.4;
    c.position.set(Math.cos(a) * (55 + (i % 3) * 15) * k, (34 + (i % 4) * 4) * k, Math.sin(a) * (45 + (i % 2) * 15) * k);
    c.scale.setScalar((1 + (i % 3) * 0.3) * k);
    group.add(c);
    clouds.push(c);
  }
  animated.push((dt) => {
    for (const c of clouds) {
      c.position.x += dt * 0.8;
      if (c.position.x > 110 * k) c.position.x = -110 * k;
    }
  });
}

// ---------------------------------------------------------------- Décors
function buildProp(p: PropDef, group: THREE.Group, batch: StaticBatcher, animated: Animator[], outline: number, style: MapStyle): void {
  const s = p.scale ?? 1;
  const base = new THREE.Matrix4().compose(new THREE.Vector3(...p.pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rotY ?? 0, 0)), new THREE.Vector3(s, s, s));
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ol = outline) => {
    const local = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
    batch.add(geo, mat, new THREE.Matrix4().multiplyMatrices(base, local), ol / s);
  };
  const sphere = new THREE.SphereGeometry(1, 16, 12);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 18);
  const cone = new THREE.ConeGeometry(1, 1, 18);
  switch (p.type) {
    case 'teddy': {
      const fur = toon(p.color ?? 0xc98b55);
      const light = toon(0xf1d3a8);
      const dark = toon(0x1d1b3a);
      put(sphere, fur, 0, 0.55, 0, 0.62, 0.6, 0.55); // corps
      put(sphere, light, 0, 0.55, 0.32, 0.38, 0.4, 0.25, 0);
      put(sphere, fur, 0, 1.25, 0, 0.42, 0.4, 0.4); // tête
      put(sphere, fur, -0.3, 1.58, 0, 0.14, 0.14, 0.1); // oreilles
      put(sphere, fur, 0.3, 1.58, 0, 0.14, 0.14, 0.1);
      put(sphere, light, 0, 1.18, 0.33, 0.17, 0.13, 0.12, 0);
      put(sphere, dark, 0, 1.22, 0.44, 0.05, 0.04, 0.04, 0);
      put(sphere, dark, -0.14, 1.35, 0.35, 0.05, 0.05, 0.04, 0);
      put(sphere, dark, 0.14, 1.35, 0.35, 0.05, 0.05, 0.04, 0);
      put(sphere, fur, -0.55, 0.7, 0.15, 0.17, 0.32, 0.17); // bras
      put(sphere, fur, 0.55, 0.7, 0.15, 0.17, 0.32, 0.17);
      put(sphere, fur, -0.3, 0.15, 0.35, 0.2, 0.17, 0.3); // jambes
      put(sphere, fur, 0.3, 0.15, 0.35, 0.2, 0.17, 0.3);
      put(box, toon(0xef476f), 0, 0.98, 0.3, 0.3, 0.1, 0.06, 0); // nœud
      break;
    }
    case 'duck': {
      const yellow = toon(0xffd23f);
      put(sphere, yellow, 0, 0.3, 0, 0.42, 0.3, 0.32);
      put(sphere, yellow, 0.25, 0.68, 0, 0.22, 0.22, 0.22);
      put(sphere, toon(0xff8c42), 0.47, 0.64, 0, 0.12, 0.05, 0.1, 0);
      put(sphere, toon(0x1d1b3a), 0.38, 0.75, 0.1, 0.035, 0.035, 0.035, 0);
      put(sphere, toon(0x1d1b3a), 0.38, 0.75, -0.1, 0.035, 0.035, 0.035, 0);
      put(sphere, yellow, -0.38, 0.42, 0, 0.12, 0.14, 0.1);
      break;
    }
    case 'robot': {
      const body = toon(p.color ?? 0x8ecae6);
      const dark = toon(0x3d405b);
      put(box, body, 0, 0.9, 0, 0.9, 0.9, 0.6);
      put(box, body, 0, 1.65, 0, 0.6, 0.5, 0.5);
      put(sphere, toon(0xffd23f, { emissive: 0x806010 }), -0.14, 1.7, 0.26, 0.08, 0.08, 0.04, 0);
      put(sphere, toon(0xffd23f, { emissive: 0x806010 }), 0.14, 1.7, 0.26, 0.08, 0.08, 0.04, 0);
      put(cyl, dark, 0, 2.05, 0, 0.03, 0.3, 0.03, 0);
      put(sphere, toon(0xef476f), 0, 2.22, 0, 0.08, 0.08, 0.08, 0);
      put(box, dark, -0.6, 0.95, 0, 0.2, 0.7, 0.2);
      put(box, dark, 0.6, 0.95, 0, 0.2, 0.7, 0.2);
      put(box, dark, -0.22, 0.22, 0, 0.25, 0.45, 0.3);
      put(box, dark, 0.22, 0.22, 0, 0.25, 0.45, 0.3);
      break;
    }
    case 'ball': {
      const mat = toon(0xffffff, { map: stripeTexture(p.color ?? 0xef476f, 0xffffff) });
      put(sphere, mat, 0, 0.5, 0, 0.5, 0.5, 0.5);
      break;
    }
    case 'barrel': {
      const body = style === 'desert' ? toon(0x9c6644) : toon(0xe63946);
      put(cyl, body, 0, 0.6, 0, 0.5, 1.2, 0.5);
      put(cyl, toon(0x1d1b3a), 0, 0.3, 0, 0.52, 0.08, 0.52, 0);
      put(cyl, toon(0x1d1b3a), 0, 0.9, 0, 0.52, 0.08, 0.52, 0);
      break;
    }
    case 'rocket': {
      const red = toon(p.color ?? 0xff595e);
      put(cyl, toon(0xffffff), 0, 1.3, 0, 0.45, 2.2, 0.45);
      put(cone, red, 0, 2.8, 0, 0.45, 0.8, 0.45);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        put(box, red, Math.cos(a) * 0.5, 0.45, Math.sin(a) * 0.5, 0.12, 0.9, 0.12);
      }
      put(sphere, toon(0x8ecae6), 0, 1.8, 0.4, 0.16, 0.16, 0.08, 0);
      break;
    }
    case 'train': {
      put(cyl, toon(0x1d1b3a), 1.6, 2.6, 0, 0.25, 0.9, 0.25);
      put(cyl, toon(0xffd23f), 1.6, 3.1, 0, 0.35, 0.15, 0.35);
      put(box, toon(0xffd23f), 1.0, 2.3, 0, 1.2, 0.18, 2.1);
      break;
    }
    case 'pipe': {
      const pipe = new THREE.CylinderGeometry(0.25, 0.25, 1, 12);
      pipe.rotateZ(Math.PI / 2);
      put(pipe, toon(0x06d6a0), 0, 0, -21.5, 24, 1, 1, 0);
      put(pipe, toon(0xef476f), 0, 0.7, -21.5, 24, 1, 1, 0);
      pipe.dispose();
      break;
    }
    case 'gear': {
      const gear = new THREE.Group();
      const color = toon(p.color ?? 0xffd23f);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.25, 24), color);
      disc.rotation.x = Math.PI / 2;
      gear.add(disc);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.35, 16), toon(0x1d1b3a));
      hub.rotation.x = Math.PI / 2;
      gear.add(hub);
      const toothGeo = new THREE.BoxGeometry(0.35, 0.35, 0.25);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const t = new THREE.Mesh(toothGeo, color);
        t.position.set(Math.cos(a) * 1.1, Math.sin(a) * 1.1, 0);
        t.rotation.z = a;
        gear.add(t);
      }
      gear.position.set(...p.pos);
      gear.rotation.y = p.rotY ?? 0;
      gear.scale.setScalar(s);
      group.add(gear);
      const speed = (p.pos[1] % 2 > 1 ? 1 : -1) * (0.6 / s);
      animated.push((dt) => {
        gear.rotateZ(dt * speed);
      });
      break;
    }
    case 'lamp': {
      const shade = new THREE.ConeGeometry(0.8, 0.6, 16, 1, true);
      put(shade, toon(0x3d405b), 0, 0, 0, 1, 1, 1, 0);
      shade.dispose();
      put(cyl, toon(0x1d1b3a), 0, 0.6, 0, 0.03, 1.2, 0.03, 0);
      put(sphere, new THREE.MeshBasicMaterial({ color: 0xfff3c4 }), 0, -0.25, 0, 0.3, 0.2, 0.3, 0);
      break;
    }
    case 'poster':
    case 'sign': {
      const isSign = p.type === 'sign';
      const tex = textTexture(p.text ?? '', isSign ? 0x1d1b3a : 0xff6b35, isSign ? '#ffd23f' : '#ffffff');
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(4 * s, 1 * s), new THREE.MeshBasicMaterial({ map: tex }));
      plane.position.set(...p.pos);
      plane.rotation.y = p.rotY ?? 0;
      group.add(plane);
      break;
    }
    // ---------------------------------------------------------------- Ville
    case 'tree': {
      const leaves = toon(p.color ?? 0x52b788);
      put(cyl, toon(0x8b5a2b), 0, 1.4, 0, 0.18, 2.8, 0.18);
      put(sphere, leaves, 0, 3.3, 0, 1.3, 1.1, 1.3);
      put(sphere, leaves, 0.7, 3.0, 0.3, 0.8, 0.7, 0.8);
      put(sphere, leaves, -0.6, 3.1, -0.4, 0.85, 0.75, 0.85);
      put(sphere, leaves, 0.1, 4.0, -0.1, 0.8, 0.7, 0.8);
      break;
    }
    case 'streetlamp': {
      const pole = toon(0x2b2d42);
      put(cyl, pole, 0, 2.1, 0, 0.08, 4.2, 0.08);
      put(cyl, pole, 0, 0.15, 0, 0.18, 0.3, 0.18);
      put(box, pole, 0.45, 4.15, 0, 0.9, 0.08, 0.08, 0);
      put(sphere, toon(0xfff3b0, { emissive: 0xb39b3a }), 0.85, 4.0, 0, 0.2, 0.16, 0.2, 0);
      break;
    }
    case 'hydrant': {
      const red = toon(0xe63946);
      put(cyl, red, 0, 0.35, 0, 0.18, 0.7, 0.18);
      put(sphere, red, 0, 0.72, 0, 0.2, 0.14, 0.2);
      put(cyl, toon(0xf1faee), 0, 0.55, 0, 0.21, 0.06, 0.21, 0);
      put(box, red, 0, 0.45, 0, 0.55, 0.1, 0.1);
      break;
    }
    case 'bench': {
      const wood = toon(0xc08552);
      const metal = toon(0x2b2d42);
      put(box, wood, 0, 0.45, 0, 1.9, 0.08, 0.5);
      put(box, wood, 0, 0.8, -0.24, 1.9, 0.35, 0.06);
      for (const sx of [-0.8, 0.8]) put(box, metal, sx, 0.22, 0, 0.08, 0.44, 0.45);
      break;
    }
    case 'clock': {
      // Tour de l'horloge sur le toit de la mairie, aiguilles animées
      const wall = toon(0xe76f51);
      put(box, wall, 0, 1.6, 0, 2.6, 3.2, 2.6);
      put(cone, toon(0x3d405b), 0, 4.1, 0, 2.2, 1.8, 2.2);
      const faceMat = toon(0xfdfcdc);
      const face = new THREE.CircleGeometry(0.95, 24);
      const hands: THREE.Mesh[][] = [];
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const fx = Math.sin(a) * 1.32;
        const fz = Math.cos(a) * 1.32;
        const m = new THREE.Mesh(face, faceMat);
        m.position.set(p.pos[0] + fx, p.pos[1] + 1.9, p.pos[2] + fz);
        m.rotation.y = a;
        group.add(m);
        const mk = (len: number, wd: number) => {
          const hand = new THREE.Mesh(new THREE.BoxGeometry(wd, len, 0.04), toon(0x1d1b3a));
          hand.geometry.translate(0, len / 2, 0);
          hand.position.set(p.pos[0] + Math.sin(a) * 1.35, p.pos[1] + 1.9, p.pos[2] + Math.cos(a) * 1.35);
          hand.rotation.y = a;
          group.add(hand);
          return hand;
        };
        hands.push([mk(0.55, 0.1), mk(0.8, 0.06)]);
      }
      animated.push((_dt, t) => {
        for (const [hr, mn] of hands) {
          hr!.rotation.z = -t * 0.02;
          mn!.rotation.z = -t * 0.24;
        }
      });
      break;
    }
    // ---------------------------------------------------------------- Espace
    case 'antenna': {
      const metal = toon(0xc8d3e6);
      put(cyl, metal, 0, 2, 0, 0.1, 4, 0.1);
      for (const y of [1.4, 2.4, 3.2]) put(box, metal, 0, y, 0, 1.2 - y * 0.2, 0.08, 0.08, 0);
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff4d6d }));
      light.position.set(p.pos[0], p.pos[1] + 4.1 * s, p.pos[2]);
      group.add(light);
      animated.push((_dt, t) => {
        light.visible = Math.sin(t * 4) > -0.2;
      });
      break;
    }
    case 'dish': {
      const dish = new THREE.Group();
      const metal = toon(0xe0e6f0);
      const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.25, 1.2, 10), toon(0x8f9bb3));
      stand.position.y = 0.6;
      const bowl = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 3), metal);
      bowl.material.side = THREE.DoubleSide;
      bowl.rotation.x = Math.PI * 0.75;
      bowl.position.y = 1.6;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), toon(0xff4d6d));
      tip.position.set(0, 1.9, 0.5);
      dish.add(stand, bowl, tip);
      dish.position.set(...p.pos);
      dish.scale.setScalar(s);
      group.add(dish);
      animated.push((_dt, t) => {
        dish.rotation.y = (p.rotY ?? 0) + Math.sin(t * 0.3) * 0.8;
      });
      break;
    }
    case 'flag': {
      put(cyl, toon(0xc8d3e6), 0, 1.6, 0, 0.05, 3.2, 0.05);
      const tex = textTexture('DZ', 0xef476f, '#ffffff', 256, 128);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(1.4 * s, 0.7 * s), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
      const off = new THREE.Vector3(0.72 * s, 2.75 * s, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), p.rotY ?? 0);
      plane.position.set(p.pos[0] + off.x, p.pos[1] + off.y, p.pos[2] + off.z);
      plane.rotation.y = p.rotY ?? 0;
      group.add(plane);
      break;
    }
    // ---------------------------------------------------------------- Pénitencier
    case 'bunk': {
      // Lit superposé (0,95 × 2,1 m, 1,8 m de haut), le long de l'axe z
      const steel = toon(0x6c7a89);
      for (const sx of [-0.42, 0.42]) for (const sz of [-1, 1]) put(box, steel, sx, 0.9, sz, 0.05, 1.8, 0.05);
      for (const y of [0.4, 1.3]) {
        put(box, steel, 0, y, 0, 0.9, 0.06, 2.05);
        put(box, toon(0xe9ecef), 0, y + 0.1, 0, 0.82, 0.14, 1.95); // matelas
        put(box, toon(0x5a7d9a), 0, y + 0.13, 0.25, 0.84, 0.12, 1.3, 0); // couverture
        put(box, toon(0xffffff), 0, y + 0.2, -0.8, 0.5, 0.1, 0.3, 0); // oreiller
      }
      for (let y = 0.6; y < 1.3; y += 0.25) put(box, steel, 0.42, y, 1.02, 0.05, 0.04, 0.04, 0); // barreaux d'échelle
      break;
    }
    case 'toilet': {
      // Cuvette inox d'une seule pièce, réservoir contre le mur (côté -z)
      const inox = toon(0xc9d1d9);
      put(box, inox, 0, 0.2, 0, 0.42, 0.4, 0.5);
      put(cyl, inox, 0, 0.42, 0.06, 0.22, 0.06, 0.24);
      put(cyl, toon(0x1d1b3a), 0, 0.452, 0.06, 0.15, 0.01, 0.17, 0);
      put(box, inox, 0, 0.6, -0.26, 0.46, 0.4, 0.18);
      break;
    }
    case 'hoop': {
      // Panier de basket : poteau, potence vers +z (la cour), planche et cercle
      const pole = toon(0x3d4a5c);
      put(cyl, pole, 0, 1.6, 0, 0.1, 3.2, 0.1);
      put(box, pole, 0, 3.2, 0.3, 0.1, 0.1, 0.6);
      put(box, toon(0xffffff), 0, 3.35, 0.62, 1.8, 1.05, 0.05);
      put(box, toon(0xef476f), 0, 3.2, 0.65, 0.6, 0.45, 0.01, 0);
      const ring = new THREE.TorusGeometry(0.23, 0.02, 6, 20);
      ring.rotateX(Math.PI / 2);
      put(ring, toon(0xff6b35), 0, 3.0, 0.9, 1, 1, 1, 0);
      ring.dispose();
      const net = new THREE.CylinderGeometry(0.23, 0.15, 0.4, 12, 1, true);
      put(net, new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true }), 0, 2.8, 0.9, 1, 1, 1, 0);
      net.dispose();
      break;
    }
    case 'weights': {
      // Banc de développé couché : banc, montants, barre et disques (1,7 × 0,7 m)
      const metal = toon(0x2b2d42);
      put(box, toon(0xd62828), -0.1, 0.45, 0, 1.1, 0.12, 0.32); // assise
      for (const sx of [-0.55, 0.35]) put(box, metal, sx, 0.2, 0, 0.06, 0.4, 0.28);
      for (const sz of [-0.28, 0.28]) put(box, metal, 0.55, 0.45, sz, 0.06, 0.9, 0.06);
      const bar = new THREE.CylinderGeometry(0.02, 0.02, 0.8, 8);
      bar.rotateX(Math.PI / 2);
      put(bar, toon(0xc9d1d9), 0.55, 0.86, 0, 1, 1, 1, 0);
      bar.dispose();
      const plate = new THREE.CylinderGeometry(0.2, 0.2, 0.05, 16);
      plate.rotateX(Math.PI / 2);
      for (const sz of [-0.33, 0.33]) put(plate, metal, 0.55, 0.86, sz);
      plate.dispose();
      // Haltères posés au sol
      put(box, metal, -0.7, 0.08, 0.2, 0.3, 0.08, 0.08, 0);
      put(box, metal, -0.7, 0.08, -0.2, 0.3, 0.08, 0.08, 0);
      break;
    }
    case 'laundry': {
      // Chariot de linge : bac en toile sur roulettes, linge qui dépasse
      put(box, toon(0x5a7d9a), 0, 0.68, 0, 1.36, 0.85, 0.86);
      put(box, toon(0x3d4a5c), 0, 0.24, 0, 1.4, 0.06, 0.9);
      for (const sx of [-0.6, 0.6]) for (const sz of [-0.36, 0.36]) put(sphere, toon(0x1d1b3a), sx, 0.1, sz, 0.1, 0.1, 0.1, 0);
      const linen = [0xffffff, 0xf4a261, 0xffffff, 0xe9ecef, 0xffd166];
      linen.forEach((c, i) => put(sphere, toon(c), -0.45 + i * 0.22, 1.12 + (i % 2) * 0.06, (i % 3) * 0.15 - 0.15, 0.24, 0.12, 0.2, 0));
      break;
    }
    case 'camera': {
      // Caméra de surveillance fixée au mur (côté -z), objectif vers +z ; voyant rouge
      const body = toon(0xe9ecef);
      put(box, toon(0x3d4a5c), 0, 0.25, -0.2, 0.1, 0.5, 0.1, 0);
      put(box, toon(0x3d4a5c), 0, 0.05, -0.1, 0.08, 0.08, 0.3, 0);
      put(box, body, 0, 0, 0.15, 0.22, 0.22, 0.5);
      put(box, body, 0, 0.13, 0.2, 0.3, 0.03, 0.62, 0);
      put(cyl, toon(0x1d1b3a), 0, 0, 0.42, 0.08, 0.04, 0.08, 0);
      put(sphere, new THREE.MeshBasicMaterial({ color: 0xff2a2a }), 0.08, 0.08, 0.41, 0.025, 0.025, 0.025, 0);
      break;
    }
    // ---------------------------------------------------------------- Désert
    case 'cactus': {
      const green = toon(0x52b788);
      put(cyl, green, 0, 1.1, 0, 0.32, 2.2, 0.32);
      put(sphere, green, 0, 2.2, 0, 0.32, 0.32, 0.32);
      put(cyl, green, 0.55, 1.0, 0, 0.18, 0.35, 0.18);
      put(cyl, green, 0.75, 1.45, 0, 0.18, 0.9, 0.18);
      put(sphere, green, 0.75, 1.9, 0, 0.18, 0.18, 0.18);
      put(cyl, green, -0.5, 1.4, 0, 0.16, 0.3, 0.16);
      put(cyl, green, -0.68, 1.75, 0, 0.16, 0.7, 0.16);
      put(sphere, green, -0.68, 2.1, 0, 0.16, 0.16, 0.16);
      put(sphere, toon(0xff70a6), 0, 2.5, 0, 0.12, 0.1, 0.12, 0);
      break;
    }
    case 'palm': {
      const trunk = toon(0xa47148);
      for (let i = 0; i < 6; i++) put(cyl, trunk, i * 0.12, 0.4 + i * 0.75, 0, 0.22 - i * 0.015, 0.78, 0.22 - i * 0.015);
      const leaf = toon(0x2d6a4f);
      const top = 4.8;
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const local = new THREE.Matrix4().compose(
          new THREE.Vector3(0.7 + Math.cos(a) * 1.2, top - 0.3, Math.sin(a) * 1.2),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a, -0.45)),
          new THREE.Vector3(1.4, 0.08, 0.38),
        );
        batch.add(sphere, leaf, new THREE.Matrix4().multiplyMatrices(base, local), outline / s);
      }
      put(sphere, toon(0x6f4518), 0.7, top - 0.35, 0.15, 0.16, 0.16, 0.16, 0);
      put(sphere, toon(0x6f4518), 0.55, top - 0.4, -0.15, 0.16, 0.16, 0.16, 0);
      break;
    }
    case 'tent': {
      const pole = toon(0x6b3e1e);
      for (const sx of [-1.3, 1.3]) for (const sz of [-0.9, 0.9]) put(cyl, pole, sx, 1.2, sz, 0.06, 2.4, 0.06, 0);
      const roof = new THREE.ConeGeometry(1, 1, 4, 1);
      roof.rotateY(Math.PI / 4);
      put(roof, toon(0xffffff, { map: stripeTexture(p.color ?? 0xe76f51, 0xfff1e6) }), 0, 2.75, 0, 2.3, 0.8, 1.7);
      roof.dispose();
      break;
    }
    case 'skull': {
      const bone = toon(0xf8f4e3);
      put(sphere, bone, 0, 0.22, 0, 0.32, 0.24, 0.4);
      put(sphere, toon(0x1d1b3a), 0.12, 0.28, 0.32, 0.07, 0.07, 0.05, 0);
      put(sphere, toon(0x1d1b3a), -0.12, 0.28, 0.32, 0.07, 0.07, 0.05, 0);
      const horn = new THREE.ConeGeometry(0.07, 0.6, 8);
      horn.rotateZ(Math.PI / 2.4);
      put(horn, bone, -0.45, 0.35, 0, 1, 1, 1, 0);
      horn.rotateZ(-Math.PI / 1.2);
      put(horn, bone, 0.45, 0.35, 0, 1, 1, 1, 0);
      horn.dispose();
      break;
    }
  }
  sphere.dispose();
  box.dispose();
  cyl.dispose();
  cone.dispose();
}
