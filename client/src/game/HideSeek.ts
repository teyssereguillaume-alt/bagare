/**
 * Cache-cache : objets des joueurs déguisés et ondes des indices.
 */
import * as THREE from 'three';
import { HIDESEEK } from '@shared/constants/hideseek';
import { disguiseRotY, disguisesFor } from '@shared/sim/disguise';
import type { MapDef } from '@shared/maps/types';
import { buildDisguiseObject, type Quality } from './Maps';

interface Wave {
  rings: THREE.Mesh[];
  t: number;
}

/** Durée d'une onde (s). */
const WAVE_TIME = 2.2;

export class HideSeekVisuals {
  readonly group = new THREE.Group();
  /** Objet affiché pour chaque joueur, et index du déguisement correspondant. */
  private readonly slots: { root: THREE.Group; index: number }[] = [];
  private readonly cache = new Map<number, THREE.Group>();
  private waves: Wave[] = [];
  private readonly ringGeo = new THREE.RingGeometry(0.86, 1, 48);
  private readonly pillarGeo = new THREE.CylinderGeometry(0.08, 0.08, 1, 8, 1, true);
  private map: MapDef | null = null;
  private quality: Quality = 'medium';
  /** Nombre d'ondes reçues (diagnostic). */
  waveCount = 0;

  constructor() {
    this.group.name = 'hide-seek';
    for (let i = 0; i < 2; i++) {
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
   * Indice : une petite onde (anneaux qui s'élargissent) part des pieds du
   * joueur caché. Elle se voit à travers les murs pour indiquer la direction.
   */
  hint(pos: [number, number, number]): void {
    this.waveCount++;
    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x7df9ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
      const ring = new THREE.Mesh(this.ringGeo, mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(pos[0], pos[1] + 0.15 + i * 0.05, pos[2]);
      ring.renderOrder = 10;
      ring.userData.delay = i * 0.35;
      this.group.add(ring);
      rings.push(ring);
    }
    const pillarMat = new THREE.MeshBasicMaterial({ color: 0x7df9ff, transparent: true, opacity: 0.6, depthTest: false, depthWrite: false });
    const pillar = new THREE.Mesh(this.pillarGeo, pillarMat);
    pillar.scale.set(1, 3, 1);
    pillar.position.set(pos[0], pos[1] + 1.5, pos[2]);
    pillar.renderOrder = 10;
    pillar.userData.delay = -1;
    this.group.add(pillar);
    rings.push(pillar);
    this.waves.push({ rings, t: 0 });
  }

  update(dt: number): void {
    for (const w of this.waves) {
      w.t += dt;
      for (const m of w.rings) {
        const mat = m.material as THREE.MeshBasicMaterial;
        const delay = m.userData.delay as number;
        if (delay < 0) {
          mat.opacity = Math.max(0, 0.6 * (1 - w.t / WAVE_TIME));
          continue;
        }
        const k = Math.max(0, Math.min(1, (w.t - delay) / (WAVE_TIME - 0.8)));
        const r = 0.2 + k * HIDESEEK.hintRadius;
        m.scale.set(r, r, 1);
        mat.opacity = k <= 0 || k >= 1 ? 0 : 0.9 * (1 - k);
      }
    }
    const done = this.waves.filter((w) => w.t >= WAVE_TIME);
    for (const w of done) {
      for (const m of w.rings) {
        this.group.remove(m);
        (m.material as THREE.Material).dispose();
      }
    }
    if (done.length) this.waves = this.waves.filter((w) => w.t < WAVE_TIME);
  }

  /** Ondes en cours (diagnostic). */
  get activeWaves(): number {
    return this.waves.length;
  }

  clear(): void {
    for (const s of this.slots) s.root.visible = false;
    for (const w of this.waves) for (const m of w.rings) this.group.remove(m);
    this.waves = [];
  }
}

function disposeTree(o: THREE.Object3D): void {
  o.traverse((c) => {
    if (c instanceof THREE.Mesh) c.geometry.dispose();
  });
}
