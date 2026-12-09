/**
 * Bedwars : blocs posés par les joueurs. La liste vient du serveur (modifications
 * à chaque instantané, voir `applyBlockDelta`) ; chaque bloc est aussi ajouté au
 * monde physique du client pour que la prédiction des déplacements marche dessus.
 *
 * Rendu : deux maillages instanciés (laine teinte à la couleur du joueur qui l'a
 * posée, pierre grise), assombris et fissurés selon les dégâts reçus, plus un
 * cube fantôme qui montre où ira le prochain bloc en mode construction.
 */
import * as THREE from 'three';
import { BLOCK, CRACK_STAGES, STONE, keyCell, unpackBlock } from '@shared/sim/blocks';
import { PLAYER_COLORS } from './Characters';
import { toon } from './Materials';

const STONE_COLOR = 0x9aa0aa;

/** Laine : mailles tricotées (blanches, teintées par instance). */
function woolTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f4f4';
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(0,0,0,0.16)';
  g.lineWidth = 2;
  for (let y = 4; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 4, y + 5);
      g.lineTo(x + 8, y);
      g.stroke();
    }
  }
  g.strokeStyle = 'rgba(0,0,0,0.25)';
  g.strokeRect(1, 1, 62, 62);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}

/** Pierre : pavés irréguliers. */
function stoneTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e8e8e8';
  g.fillRect(0, 0, 64, 64);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(0,0,0,${0.05 + rnd() * 0.08})`;
    g.fillRect(rnd() * 60, rnd() * 60, 3 + rnd() * 8, 3 + rnd() * 6);
  }
  g.strokeStyle = 'rgba(0,0,0,0.3)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, 62, 62);
  g.beginPath();
  g.moveTo(0, 32);
  g.lineTo(64, 32);
  g.moveTo(24, 0);
  g.lineTo(24, 32);
  g.moveTo(44, 32);
  g.lineTo(44, 64);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}

/** Fissures (traits sombres sur fond transparent), plus nombreuses à chaque palier. */
function crackTexture(stage: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(20,16,30,0.85)';
  g.lineWidth = 2;
  let seed = 11 + stage;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (let n = 0; n < stage * 2; n++) {
    let x = 32 + (rnd() - 0.5) * 20;
    let y = 32 + (rnd() - 0.5) * 20;
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < 4; s++) {
      x += (rnd() - 0.5) * 30;
      y += (rnd() - 0.5) * 30;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  return t;
}

interface Layer {
  mesh: THREE.InstancedMesh;
  keys: number[];
  index: Map<number, number>;
}

export class BlocksView {
  readonly group = new THREE.Group();
  private readonly geo = new THREE.BoxGeometry(1, 1, 1);
  private readonly crackGeo = new THREE.BoxGeometry(1.004, 1.004, 1.004);
  /** Laine, pierre, puis les fissures (un maillage par palier). */
  private readonly layers: Layer[];
  private readonly ghost: THREE.Group;
  private readonly ghostFill: THREE.MeshBasicMaterial;
  private readonly ghostEdges: THREE.LineBasicMaterial;
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly states = new Map<number, number>();

  constructor() {
    this.group.name = 'blocks';
    const make = (mat: THREE.Material, geo: THREE.BufferGeometry, name: string, shadows: boolean): Layer => {
      const mesh = new THREE.InstancedMesh(geo, mat, BLOCK.max);
      mesh.name = name;
      mesh.count = 0;
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
      return { mesh, keys: [], index: new Map() };
    };
    const wool = make(toon(0xffffff, { map: woolTexture(), key: 'block-wool' }), this.geo, 'blocks-wool', true);
    const stone = make(toon(0xffffff, { map: stoneTexture(), key: 'block-stone' }), this.geo, 'blocks-stone', true);
    // Couleurs par instance : laine à la couleur du joueur, pierre grise.
    for (const l of [wool, stone]) {
      l.mesh.setColorAt(0, this.color.set(0xffffff));
      l.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    }
    const cracks: Layer[] = [];
    for (let s = 1; s <= CRACK_STAGES; s++) {
      const mat = new THREE.MeshBasicMaterial({ map: crackTexture(s), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
      cracks.push(make(mat, this.crackGeo, `blocks-cracks-${s}`, false));
    }
    this.layers = [wool, stone, ...cracks];

    // Aperçu de pose : cube translucide et arêtes.
    this.ghost = new THREE.Group();
    this.ghost.name = 'block-ghost';
    this.ghostFill = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false });
    this.ghostEdges = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
    this.ghost.add(new THREE.Mesh(new THREE.BoxGeometry(1.01, 1.01, 1.01), this.ghostFill));
    this.ghost.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.02, 1.02, 1.02)), this.ghostEdges));
    this.ghost.visible = false;
    this.group.add(this.ghost);
  }

  /** Nombre de blocs affichés (débogage, tests). */
  get count(): number {
    return this.states.size;
  }

  /** Couleur d'un bloc (pour les éclats quand il se brise). */
  colorOf(state: number): number {
    const b = unpackBlock(state);
    return b.type === STONE ? STONE_COLOR : (PLAYER_COLORS[b.owner] ?? 0xffffff);
  }

  /** Un bloc apparaît, change (fissures) ou disparaît (état -1). */
  set(key: number, state: number): void {
    const prev = this.states.get(key);
    if (prev !== undefined) {
      const p = unpackBlock(prev);
      this.removeFrom(this.layers[p.type]!, key);
      if (p.stage > 0) this.removeFrom(this.layers[1 + p.stage]!, key);
      this.states.delete(key);
    }
    if (state < 0) return;
    const b = unpackBlock(state);
    const [i, j, k] = keyCell(key);
    this.dummy.position.set(i + 0.5, j + 0.5, k + 0.5);
    this.dummy.updateMatrix();
    // Plus le bloc est abîmé, plus il est sombre.
    this.color.set(this.colorOf(state)).multiplyScalar(1 - 0.16 * b.stage);
    this.addTo(this.layers[b.type]!, key, this.dummy.matrix, this.color);
    if (b.stage > 0) this.addTo(this.layers[1 + b.stage]!, key, this.dummy.matrix, null);
    this.states.set(key, state);
  }

  clear(): void {
    for (const key of [...this.states.keys()]) this.set(key, -1);
  }

  /** Aperçu de la case de pose (null : rien à montrer) ; rouge si aucun bloc en réserve. */
  setGhost(cell: readonly [number, number, number] | null, type: number, ok: boolean, owner: number): void {
    if (!cell) {
      this.ghost.visible = false;
      return;
    }
    this.ghost.visible = true;
    this.ghost.position.set(cell[0] + 0.5, cell[1] + 0.5, cell[2] + 0.5);
    const c = !ok ? 0xff4d4d : type === STONE ? STONE_COLOR : (PLAYER_COLORS[owner] ?? 0xffffff);
    this.ghostFill.color.setHex(c);
    this.ghostEdges.color.setHex(ok ? 0xffffff : 0xff4d4d);
  }

  get ghostCell(): [number, number, number] | null {
    if (!this.ghost.visible) return null;
    const p = this.ghost.position;
    return [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)];
  }

  private addTo(l: Layer, key: number, m: THREE.Matrix4, color: THREE.Color | null): void {
    const n = l.keys.length;
    l.keys.push(key);
    l.index.set(key, n);
    l.mesh.setMatrixAt(n, m);
    if (color) l.mesh.setColorAt(n, color);
    l.mesh.count = l.keys.length;
    l.mesh.instanceMatrix.needsUpdate = true;
    if (color && l.mesh.instanceColor) l.mesh.instanceColor.needsUpdate = true;
  }

  /** Retire une instance : la dernière prend sa place. */
  private removeFrom(l: Layer, key: number): void {
    const n = l.index.get(key);
    if (n === undefined) return;
    const last = l.keys.length - 1;
    if (n !== last) {
      const lastKey = l.keys[last]!;
      const m = new THREE.Matrix4();
      l.mesh.getMatrixAt(last, m);
      l.mesh.setMatrixAt(n, m);
      if (l.mesh.instanceColor) {
        l.mesh.getColorAt(last, this.color);
        l.mesh.setColorAt(n, this.color);
      }
      l.keys[n] = lastKey;
      l.index.set(lastKey, n);
    }
    l.keys.pop();
    l.index.delete(key);
    l.mesh.count = l.keys.length;
    l.mesh.instanceMatrix.needsUpdate = true;
    if (l.mesh.instanceColor) l.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        if (o.geometry !== this.geo && o.geometry !== this.crackGeo) o.geometry.dispose();
        const mat = o.material as THREE.Material;
        if (mat instanceof THREE.MeshBasicMaterial) mat.map?.dispose();
      }
    });
    this.geo.dispose();
    this.crackGeo.dispose();
    this.group.clear();
  }
}
