/**
 * Cache-cache : objets des joueurs déguisés et ondes des indices (direction
 * du joueur caché pour le chercheur, petite onde autour du joueur caché).
 */
import * as THREE from 'three';
import { MAX_PLAYERS } from '@shared/constants/game';
import { HIDESEEK } from '@shared/constants/hideseek';
import { disguiseRotY, disguisesFor } from '@shared/sim/disguise';
import type { MapDef } from '@shared/maps/types';
import { buildDisguiseObject, type Quality } from './Maps';

interface Wave {
  rings: THREE.Mesh[];
  t: number;
  /** Géométrie propre à l'onde (arcs orientés), libérée à la fin. */
  geo: THREE.BufferGeometry | null;
}

/** Durée d'une onde (s). */
const WAVE_TIME = 2.6;
/** Ouverture des arcs de l'indice (rad). */
const ARC = (70 * Math.PI) / 180;

export class HideSeekVisuals {
  readonly group = new THREE.Group();
  /** Objet affiché pour chaque joueur, et index du déguisement correspondant. */
  private readonly slots: { root: THREE.Group; index: number }[] = [];
  private readonly cache = new Map<number, THREE.Group>();
  private waves: Wave[] = [];
  private readonly ringGeo = new THREE.RingGeometry(0.86, 1, 48);
  private map: MapDef | null = null;
  private quality: Quality = 'medium';
  /** Nombre d'ondes reçues (diagnostic). */
  waveCount = 0;

  constructor() {
    this.group.name = 'hide-seek';
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const root = new THREE.Group();
      root.visible = false;
      root.name = `disguise-slot-${i}`;
      this.group.add(root);
      this.slots.push({ root, index: -1 });
    }
  }

  /** Arène (catalogue) et qualité : les objets déjà construits sont jetés. */
  configure(map: MapDef, quality: Quality): void {
    if (this.map === map && this.quality === quality) return;
    this.map = map;
    this.quality = quality;
    for (const s of this.slots) {
      s.root.clear();
      s.index = -1;
    }
    for (const g of this.cache.values()) disposeTree(g);
    this.cache.clear();
  }

  /**
   * Place l'objet d'un joueur. `index` -1 : pas de déguisement (masqué).
   * Renvoie true si le déguisement vient de changer (effet « pouf »).
   */
  place(slot: number, index: number, x: number, feetY: number, z: number, yaw: number, visible: boolean): boolean {
    const s = this.slots[slot]!;
    let changed = false;
    if (index !== s.index) {
      changed = s.index >= 0 && index >= 0;
      s.root.clear();
      s.index = index;
      const obj = index >= 0 ? this.object(index) : null;
      if (obj) s.root.add(obj);
    }
    s.root.visible = visible && index >= 0;
    if (s.root.visible) {
      s.root.position.set(x, feetY, z);
      s.root.rotation.y = disguiseRotY(yaw);
    }
    return changed;
  }

  hide(slot: number): void {
    this.slots[slot]!.root.visible = false;
  }

  isVisible(slot: number): boolean {
    return this.slots[slot]!.root.visible;
  }

  indexOf(slot: number): number {
    return this.slots[slot]!.index;
  }

  /** Copie (partagée) de l'objet d'un déguisement. */
  private object(index: number): THREE.Group | null {
    if (!this.map) return null;
    const def = disguisesFor(this.map)[index];
    if (!def) return null;
    let g = this.cache.get(index);
    if (!g) {
      g = buildDisguiseObject(def, this.map.style, this.quality);
      this.cache.set(index, g);
    }
    // Un même objet peut être affiché pour les deux joueurs (fin de match).
    return g.parent ? g.clone() : g;
  }

  /**
   * Indice du chercheur : des arcs d'onde arrivent vers lui depuis la
   * direction du joueur caché (lacet `dir`). Ils restent centrés sur le
   * chercheur (qui peut bouger) et indiquent une direction, pas une position.
   */
  hintDirection(dir: number): void {
    this.waveCount++;
    const rings: THREE.Mesh[] = [];
    // Arc de cylindre ouvert : la direction du lacet `dir` correspond à l'angle θ = dir + π.
    const geo = new THREE.CylinderGeometry(1, 1, 1.4, 32, 1, true, dir + Math.PI - ARC / 2, ARC);
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x7df9ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
      const arc = new THREE.Mesh(geo, mat);
      arc.renderOrder = 10;
      arc.userData.delay = i * 0.4;
      arc.userData.follow = true;
      this.group.add(arc);
      rings.push(arc);
    }
    this.waves.push({ rings, t: 0, geo });
  }

  /** Joueur caché : une onde part de ses pieds (il sait qu'un indice vient d'être donné). */
  pulse(pos: [number, number, number]): void {
    this.waveCount++;
    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < 2; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x7df9ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
      const ring = new THREE.Mesh(this.ringGeo, mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(pos[0], pos[1] + 0.15, pos[2]);
      ring.renderOrder = 10;
      ring.userData.delay = i * 0.35;
      ring.userData.grow = true;
      this.group.add(ring);
      rings.push(ring);
    }
    this.waves.push({ rings, t: 0, geo: null });
  }

  /** `center` : pieds du joueur local (les arcs de l'indice le suivent). */
  update(dt: number, center: THREE.Vector3): void {
    for (const w of this.waves) {
      w.t += dt;
      for (const m of w.rings) {
        const mat = m.material as THREE.MeshBasicMaterial;
        const delay = m.userData.delay as number;
        const k = Math.max(0, Math.min(1, (w.t - delay) / (WAVE_TIME - 0.8)));
        if (m.userData.grow) {
          // Onde qui s'élargit autour du joueur caché.
          const r = 0.2 + k * 2.5;
          m.scale.set(r, r, 1);
        } else {
          // Arc qui arrive de loin vers le chercheur.
          const r = HIDESEEK.hintRadius - k * (HIDESEEK.hintRadius - 1.2);
          m.scale.set(r, 1, r);
          m.position.set(center.x, center.y + 0.9, center.z);
        }
        mat.opacity = k <= 0 || k >= 1 ? 0 : 0.75 * Math.sin(k * Math.PI);
      }
    }
    const done = this.waves.filter((w) => w.t >= WAVE_TIME);
    for (const w of done) {
      for (const m of w.rings) {
        this.group.remove(m);
        (m.material as THREE.Material).dispose();
      }
      w.geo?.dispose();
    }
    if (done.length) this.waves = this.waves.filter((w) => w.t < WAVE_TIME);
  }

  /** Ondes en cours (diagnostic). */
  get activeWaves(): number {
    return this.waves.length;
  }

  clear(): void {
    for (const s of this.slots) s.root.visible = false;
    for (const w of this.waves) {
      for (const m of w.rings) {
        this.group.remove(m);
        (m.material as THREE.Material).dispose();
      }
      w.geo?.dispose();
    }
    this.waves = [];
  }
}

function disposeTree(o: THREE.Object3D): void {
  o.traverse((c) => {
    if (c instanceof THREE.Mesh) c.geometry.dispose();
  });
}
