/**
 * Objets de jeu dessinés côté client : trousses de soin, grenades et bulles du
 * Blindage. Les positions viennent toujours du serveur (instantanés).
 */
import * as THREE from 'three';
import { CENTER_TO_FEET, GRENADE, MAX_PLAYERS } from '@shared/constants/game';
import type { ProjectileSnap, ZoneSnap } from '@shared/types/protocol';
import { outlineMaterial, toon } from './Materials';

interface GrenadeVisual {
  group: THREE.Group;
  light: THREE.Mesh;
  /** Instant (horloge du jeu) de la première apparition. */
  born: number;
}

export class GearVisuals {
  readonly group = new THREE.Group();
  private readonly medkits = new Map<number, THREE.Group>();
  private readonly grenades = new Map<number, GrenadeVisual>();
  private readonly shields: THREE.Group[] = [];
  private readonly medkitProto: THREE.Group;
  private readonly grenadeProto: THREE.Group;
  private readonly flashProto: THREE.Group;
  private time = 0;
  /** Roi de la colline : anneau au sol, paroi lumineuse et colonne. */
  private readonly zone: THREE.Group;
  private readonly zoneMats: THREE.MeshBasicMaterial[];
  private zoneState: 'neutral' | 'mine' | 'foe' | 'alert' = 'neutral';

  constructor() {
    this.group.name = 'gear';
    this.medkitProto = buildMedkit();
    const ring = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
    const wall = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
    const floor = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false });
    const beam = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
    this.zoneMats = [ring, wall, floor, beam];
    this.zone = new THREE.Group();
    this.zone.name = 'zone';
    const ringMesh = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 64), ring);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.y = 0.04;
    const floorMesh = new THREE.Mesh(new THREE.CircleGeometry(0.93, 48), floor);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0.03;
    const wallMesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 48, 1, true), wall);
    wallMesh.position.y = 0.5;
    wallMesh.name = 'wall';
    const beamMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 30, 16, 1, true), beam);
    beamMesh.position.y = 15;
    this.zone.add(ringMesh, floorMesh, wallMesh, beamMesh);
    this.zone.visible = false;
    this.group.add(this.zone);
    this.grenadeProto = buildGrenade();
    this.flashProto = buildFlashbang();
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const g = new THREE.Group();
      const fill = new THREE.Mesh(
        new THREE.SphereGeometry(1.05, 24, 16),
        new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.18, depthWrite: false }),
      );
      const cage = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1.12, 1),
        new THREE.MeshBasicMaterial({ color: 0xffd23f, wireframe: true, transparent: true, opacity: 0.55, depthWrite: false }),
      );
      g.add(fill, cage);
      g.visible = false;
      this.group.add(g);
      this.shields.push(g);
    }
  }

  // ------------------------------------------------------------ Trousses de soin
  /** Aligne les trousses affichées sur la liste du serveur : [id, x, y (sol), z]. */
  syncMedkits(list: readonly [number, number, number, number][]): void {
    const seen = new Set<number>();
    for (const [id, x, y, z] of list) {
      seen.add(id);
      let m = this.medkits.get(id);
      if (!m) {
        m = this.medkitProto.clone();
        m.position.set(x, y, z);
        m.userData.phase = id * 1.7;
        this.group.add(m);
        this.medkits.set(id, m);
      }
    }
    for (const id of [...this.medkits.keys()]) if (!seen.has(id)) this.removeMedkit(id);
  }

  removeMedkit(id: number): THREE.Vector3 | null {
    const m = this.medkits.get(id);
    if (!m) return null;
    this.group.remove(m);
    this.medkits.delete(id);
    return m.position.clone();
  }

  get medkitCount(): number {
    return this.medkits.size;
  }

  // ------------------------------------------------------------ Grenades
  /** Met à jour les grenades visibles ; renvoie les positions des grenades apparues. */
  syncGrenades(list: readonly ProjectileSnap[]): ProjectileSnap[] {
    const appeared: ProjectileSnap[] = [];
    const seen = new Set<number>();
    for (const p of list) {
      seen.add(p.id);
      let g = this.grenades.get(p.id);
      if (!g) {
        const group = (p.fl ? this.flashProto : this.grenadeProto).clone();
        const light = group.getObjectByName('light') as THREE.Mesh;
        g = { group, light, born: this.time };
        this.group.add(group);
        this.grenades.set(p.id, g);
        appeared.push(p);
      }
      g.group.position.set(p.x, p.y, p.z);
      const sp = Math.hypot(p.vx, p.vz);
      if (sp > 0.3) g.group.rotation.x += sp * 0.02;
    }
    for (const [id, g] of this.grenades) {
      if (!seen.has(id)) {
        this.group.remove(g.group);
        this.grenades.delete(id);
      }
    }
    return appeared;
  }

  get grenadeCount(): number {
    return this.grenades.size;
  }

  // ------------------------------------------------------------ Zone (roi de la colline)
  /** Affiche la zone ; sa couleur dépend de qui la tient (vu par `mySlot`). */
  setZone(z: ZoneSnap | null, mySlot: number): void {
    this.zone.visible = z !== null;
    if (!z) return;
    this.zone.position.set(z.x, z.y, z.z);
    // Rayon horizontal ; la colonne garde sa taille.
    for (const c of this.zone.children) if (c instanceof THREE.Mesh && c.geometry instanceof THREE.CylinderGeometry && c.name !== 'wall') c.scale.set(1 / z.r, 1, 1 / z.r);
    this.zone.scale.set(z.r, 1, z.r);
    const state = z.s === -2 ? 'alert' : z.s === -1 ? 'neutral' : z.s === mySlot ? 'mine' : 'foe';
    if (state !== this.zoneState) {
      this.zoneState = state;
      const color = ZONE_COLORS[state];
      for (const m of this.zoneMats) m.color.setHex(color);
    }
  }

  get zoneVisible(): boolean {
    return this.zone.visible;
  }

  // ------------------------------------------------------------ Blindage
  setShield(slot: number, on: boolean, x = 0, y = 0, z = 0): void {
    const s = this.shields[slot];
    if (!s) return;
    s.visible = on;
    if (on) s.position.set(x, y - CENTER_TO_FEET + 0.95, z);
  }

  // ------------------------------------------------------------ Animation
  update(dt: number): void {
    this.time += dt;
    const t = this.time;
    for (const m of this.medkits.values()) {
      m.rotation.y += dt * 1.4;
      const body = m.children[0]!;
      body.position.y = 0.42 + Math.sin(t * 2.4 + (m.userData.phase as number)) * 0.08;
    }
    for (const g of this.grenades.values()) {
      // Clignote de plus en plus vite à l'approche de l'explosion.
      const age = t - g.born;
      const left = Math.max(0.05, GRENADE.fuse - age);
      const freq = 2 + 10 / left;
      g.light.visible = Math.sin(age * freq * Math.PI * 2) > 0;
    }
    if (this.zone.visible) {
      const wall = this.zone.getObjectByName('wall')!;
      wall.scale.y = 1 + Math.sin(t * 3) * 0.15;
      wall.position.y = wall.scale.y / 2;
      this.zoneMats[1]!.opacity = this.zoneState === 'alert' ? 0.18 + Math.abs(Math.sin(t * 8)) * 0.25 : 0.22;
    }
    for (const s of this.shields) {
      if (!s.visible) continue;
      const k = 1 + Math.sin(t * 9) * 0.03;
      s.scale.set(k, 1.05 * k, k);
      s.children[1]!.rotation.y += dt * 1.5;
    }
  }

  clear(): void {
    for (const id of [...this.medkits.keys()]) this.removeMedkit(id);
    for (const g of this.grenades.values()) this.group.remove(g.group);
    this.grenades.clear();
    for (const s of this.shields) s.visible = false;
    this.zone.visible = false;
  }
}

/** Couleurs de la zone : libre, à moi, à l'adversaire, contestée. */
const ZONE_COLORS = { neutral: 0xfffaf0, mine: 0x3fd0ff, foe: 0xff4d6d, alert: 0xffd23f } as const;

/** Trousse de soin : boîte blanche à croix rouge, halo vert au sol. */
function buildMedkit(): THREE.Group {
  const root = new THREE.Group();
  const body = new THREE.Group();
  const white = toon(0xfdfdfd);
  const red = toon(0xef233c, { emissive: 0x5a0010 });
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.42, 0.46), white);
  const outline = new THREE.Mesh(box.geometry, outlineMaterial());
  outline.scale.setScalar(1.08);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.03, 6, 16, Math.PI), toon(0x3d405b));
  handle.position.y = 0.21;
  body.add(box, outline, handle);
  // Croix sur les deux grandes faces et sur le dessus
  for (const [z, ry] of [
    [0.235, 0],
    [-0.235, Math.PI],
  ] as const) {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.02), red);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.02), red);
    for (const m of [a, b]) {
      m.position.z = z;
      m.rotation.y = ry;
      body.add(m);
    }
  }
  const topA = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.02, 0.08), red);
  const topB = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.26), red);
  topA.position.y = topB.position.y = 0.215;
  body.add(topA, topB);
  body.position.y = 0.42;
  root.add(body);
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 0.62, 32),
    new THREE.MeshBasicMaterial({ color: 0x5bd13a, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }),
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.03;
  root.add(halo);
  // Faisceau vertical léger : repérable de loin, à travers la carte.
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.32, 3.2, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x7dff6a, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }),
  );
  beam.position.y = 1.6;
  root.add(beam);
  root.scale.setScalar(1.25);
  return root;
}

/** Grenade cartoon : boule verte, cuillère et voyant rouge clignotant. */
/** Flashbang du cache-cache : cylindre argenté, voyant blanc. */
function buildFlashbang(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.22, 14), toon(0xdfe6ee));
  const outline = new THREE.Mesh(body.geometry, outlineMaterial());
  outline.scale.setScalar(1.12);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.05, 14), toon(0x4cc9f0));
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.05, 10), toon(0x3d405b));
  cap.position.y = 0.135;
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  light.position.set(0, 0.17, 0);
  light.name = 'light';
  g.add(body, outline, band, cap, light);
  return g;
}

function buildGrenade(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(GRENADE.radius * 1.15, 14, 10), toon(0x55803a));
  const outline = new THREE.Mesh(body.geometry, outlineMaterial());
  outline.scale.setScalar(1.12);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.07, 10), toon(0x3d405b));
  cap.position.y = 0.14;
  const spoon = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.05), toon(0xc0c7d1));
  spoon.position.set(0.1, 0.1, 0);
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2e4d }));
  light.position.set(0, 0.19, 0);
  light.name = 'light';
  g.add(body, outline, cap, spoon, light);
  return g;
}
