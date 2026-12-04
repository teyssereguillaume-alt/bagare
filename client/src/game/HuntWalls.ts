/**
 * Mode Chasse : rendu des deux murets destructibles. Le maillage est
 * reconstruit à partir de la grille partagée (shared/sim/huntWall.ts) chaque
 * fois qu'un trou apparaît : ce que l'on voit à travers un trou est exactement
 * ce que le serveur considère comme visible.
 */
import * as THREE from 'three';
import { HUNT } from '@shared/constants/hunt';
import { applyHoles, createHuntWalls, type HuntHole, type HuntWall } from '@shared/sim/huntWall';
import { plankTexture, toon } from './Materials';

/** Trou prédit localement (tir du joueur), affiché avant la confirmation du serveur. */
interface PredictedHole {
  hole: HuntHole;
  /** Nombre de trous confirmés au moment de la prédiction. */
  base: number;
  t: number;
}

const PREDICT_MS = 1500;

export class HuntWallsVisual {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.Mesh[] = [];
  private server: HuntHole[] = [];
  private predicted: PredictedHole[] = [];
  private key = '';
  private walls: [HuntWall, HuntWall] = createHuntWalls();
  private readonly faceMat: THREE.Material;
  private readonly edgeMat: THREE.Material;

  constructor(shadows: boolean) {
    this.group.name = 'hunt-walls';
    const tex = plankTexture();
    this.faceMat = toon(0xffffff, { map: tex });
    this.edgeMat = toon(0xf1cf98);
    // Poteaux aux extrémités (décor) : ils encadrent chaque muret.
    const post = new THREE.BoxGeometry(0.34, HUNT.wallHeight + 0.35, 0.5);
    const postMat = toon(0x7a4a26);
    for (const z of [HUNT.wallZ, -HUNT.wallZ]) {
      for (const sx of [-1, 1]) {
        const m = new THREE.Mesh(post, postMat);
        m.position.set(sx * (HUNT.wallHalfWidth + 0.17), (HUNT.wallHeight + 0.35) / 2, z);
        m.castShadow = shadows;
        m.receiveShadow = shadows;
        this.group.add(m);
      }
    }
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(new THREE.BufferGeometry(), [this.faceMat, this.edgeMat]);
      m.castShadow = shadows;
      m.receiveShadow = shadows;
      m.name = `hunt-wall-${i}`;
      this.meshes.push(m);
      this.group.add(m);
    }
    this.rebuild();
  }

  /** Trous confirmés par le serveur (liste à plat [muret, x, y, …]). */
  setServerHoles(flat: readonly number[]): HuntHole[] {
    const holes: HuntHole[] = [];
    for (let i = 0; i + 2 < flat.length; i += 3) holes.push([flat[i]!, flat[i + 1]!, flat[i + 2]!]);
    const fresh = holes.length > this.server.length ? holes.slice(this.server.length) : [];
    if (holes.length < this.server.length) this.predicted = []; // nouveau match
    this.server = holes;
    this.refresh();
    return fresh;
  }

  /** Trou prévu par la prédiction locale du tir. */
  predict(hole: HuntHole): void {
    this.predicted.push({ hole, base: this.server.length, t: performance.now() });
    this.refresh();
  }

  /** Nombre de trous affichés (diagnostic). */
  get holeCount(): number {
    return this.server.length;
  }

  /** Part détruite de chaque muret (diagnostic). */
  get damage(): [number, number] {
    return [this.walls[0].damage, this.walls[1].damage];
  }

  update(): void {
    if (this.predicted.length) this.refresh();
  }

  private refresh(): void {
    const now = performance.now();
    // Une prédiction disparaît dès que le serveur a confirmé un trou après elle (ou trop tard).
    this.predicted = this.predicted.filter((p) => this.server.length <= p.base && now - p.t < PREDICT_MS);
    const key = `${this.server.length}|${this.predicted.length}`;
    if (key === this.key) return;
    this.key = key;
    this.walls = createHuntWalls();
    applyHoles(this.walls, this.server);
    applyHoles(
      this.walls,
      this.predicted.map((p) => p.hole),
    );
    this.rebuild();
  }

  private rebuild(): void {
    this.walls.forEach((w, i) => {
      const mesh = this.meshes[i]!;
      mesh.geometry.dispose();
      mesh.geometry = wallGeometry(w);
    });
  }

  dispose(): void {
    for (const m of this.meshes) m.geometry.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh && !this.meshes.includes(o)) o.geometry.dispose();
    });
  }
}

/** Maillage du muret : une boîte par bande de cases intactes (faces avant/arrière texturées). */
function wallGeometry(w: HuntWall): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const faces: number[] = [];
  const edges: number[] = [];
  const half = HUNT.wallThickness / 2;
  const z0 = w.z - half;
  const z1 = w.z + half;
  const tile = HUNT.wallHeight;
  let v = 0;
  const quad = (target: number[], pts: number[][], n: [number, number, number], uvs: number[][]) => {
    for (let k = 0; k < 4; k++) {
      pos.push(pts[k]![0]!, pts[k]![1]!, pts[k]![2]!);
      nor.push(...n);
      uv.push(uvs[k]![0]!, uvs[k]![1]!);
    }
    target.push(v, v + 1, v + 2, v, v + 2, v + 3);
    v += 4;
  };
  for (const [c0, c1, r0, nr] of w.runs()) {
    const x0 = -w.halfWidth + c0 * w.cell;
    const x1 = -w.halfWidth + c1 * w.cell;
    const y0 = r0 * w.cell;
    const y1 = (r0 + nr) * w.cell;
    const fu = (x: number, y: number) => [x / tile, y / tile];
    // Avant (+z) et arrière (-z)
    quad(faces, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], [fu(x0, y0), fu(x1, y0), fu(x1, y1), fu(x0, y1)]);
    quad(faces, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], [fu(x1, y0), fu(x0, y0), fu(x0, y1), fu(x1, y1)]);
    // Dessus, dessous, côtés (bords des trous : bois clair)
    const e = [[0, 0], [1, 0], [1, 1], [0, 1]];
    quad(edges, [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], e);
    quad(edges, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], e);
    quad(edges, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], e);
    quad(edges, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex([...faces, ...edges]);
  g.addGroup(0, faces.length, 0);
  g.addGroup(faces.length, edges.length, 1);
  g.computeBoundingSphere();
  return g;
}
