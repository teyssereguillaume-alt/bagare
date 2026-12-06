/**
 * Mines du piégeur, dessinées d'après le serveur (instantanés).
 * - Mines du joueur local : bien visibles (couleurs vives, contour, voyant,
 *   cercle de déclenchement quand elles sont armées).
 * - Mines des autres : discrètes (petites, ternes, sans contour), signalées
 *   par un petit point rouge lumineux permanent. Le serveur ne les envoie d'ailleurs que de près et en vue
 *   directe.
 * Une mine déclenchée clignote en rouge (bips) juste avant d'exploser.
 */
import * as THREE from 'three';
import { MINE } from '@shared/constants/trapper';
import type { MineSnap } from '@shared/types/protocol';
import { addOutline, toon } from './Materials';

interface MineVisual {
  group: THREE.Group;
  led: THREE.Mesh;
  ledMat: THREE.MeshBasicMaterial;
  /** Halo lumineux autour du voyant (mines des autres : petit point rouge lumineux). */
  halo: THREE.Sprite | null;
  ring: THREE.Mesh | null;
  own: boolean;
  state: MineSnap['s'];
  phase: number;
}

const UP = new THREE.Vector3(0, 1, 0);

export class MineVisuals {
  readonly group = new THREE.Group();
  private readonly mines = new Map<number, MineVisual>();
  private time = 0;
  /** Piégeur : fantôme montrant où la prochaine mine sera posée. */
  private readonly preview: THREE.Group;

  constructor() {
    this.group.name = 'mines';
    this.preview = new THREE.Group();
    const ghost = new THREE.MeshBasicMaterial({ color: 0xffc21a, transparent: true, opacity: 0.35, depthWrite: false });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.07, 20), ghost);
    disc.position.y = 0.035;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(MINE.triggerRadius - 0.05, MINE.triggerRadius, 48),
      new THREE.MeshBasicMaterial({ color: 0xffc21a, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.012;
    this.preview.add(disc, ring);
    this.preview.visible = false;
    this.preview.name = 'mine-preview';
    this.group.add(this.preview);
  }

  /** Emplacement de la prochaine mine (null : masqué). */
  setPreview(pos: THREE.Vector3 | null, normal?: THREE.Vector3): void {
    this.preview.visible = pos !== null;
    if (!pos || !normal) return;
    this.preview.position.copy(pos);
    this.preview.quaternion.setFromUnitVectors(UP, normal);
  }

  get previewVisible(): boolean {
    return this.preview.visible;
  }

  /**
   * Aligne les mines affichées sur la liste du serveur. Renvoie les mines qui
   * viennent d'être déclenchées (pour le bip d'alerte).
   */
  sync(list: readonly MineSnap[], mySlot: number): THREE.Vector3[] {
    const seen = new Set<number>();
    const triggered: THREE.Vector3[] = [];
    for (const m of list) {
      seen.add(m.i);
      let v = this.mines.get(m.i);
      if (!v) {
        v = build(m.o === mySlot);
        v.group.position.set(m.x, m.y, m.z);
        v.group.quaternion.setFromUnitVectors(UP, new THREE.Vector3(m.nx, m.ny, m.nz).normalize());
        v.phase = (m.i * 0.37) % 1;
        v.group.userData.mineId = m.i;
        this.group.add(v.group);
        this.mines.set(m.i, v);
      }
      if (m.s === 2 && v.state !== 2) triggered.push(v.group.position.clone());
      v.state = m.s;
      if (v.ring) v.ring.visible = m.s === 1;
    }
    for (const [id, v] of this.mines) {
      if (seen.has(id)) continue;
      this.group.remove(v.group);
      this.mines.delete(id);
    }
    return triggered;
  }

  update(dt: number): void {
    this.time += dt;
    const t = this.time;
    for (const v of this.mines.values()) {
      const ph = t + v.phase * 2;
      const pulse = v.own ? 1 + Math.sin(ph * 6) * 0.04 : 0.8;
      v.group.scale.setScalar(v.state === 2 ? 1 : pulse);
      if (v.state === 2) {
        // Déclenchée : rouge, clignotement rapide (pour tout le monde).
        v.ledMat.color.setHex(0xff2020);
        v.ledMat.opacity = 1;
        v.led.visible = Math.sin(ph * 40) > 0;
        v.led.scale.setScalar(v.own ? 1.6 : 2.2);
      } else if (v.own) {
        // Mes mines : orange pendant l'armement, puis verte (clignotement lent).
        v.ledMat.color.setHex(v.state === 0 ? 0xffa000 : 0x39ff6a);
        v.led.visible = v.state === 0 ? Math.sin(ph * 14) > 0 : Math.sin(ph * 3) > -0.6;
        if (v.ring) (v.ring.material as THREE.MeshBasicMaterial).opacity = 0.16 + Math.sin(ph * 3) * 0.06;
      } else {
        // Mines des autres : petit point rouge lumineux, toujours allumé, qui pulse doucement.
        v.ledMat.color.setHex(0xff2a2a);
        v.led.visible = true;
        v.led.scale.setScalar(1);
      }
      if (v.halo) {
        v.halo.visible = v.led.visible;
        const k = v.state === 2 ? 1 : 0.8 + Math.sin(ph * 4) * 0.15;
        (v.halo.material as THREE.SpriteMaterial).opacity = k;
      }
    }
  }

  get count(): number {
    return this.mines.size;
  }

  /** Diagnostic des tests : mines affichées (propres / autres) et leur aspect. */
  debug(): { id: number; own: boolean; state: number; scale: number; outline: boolean; ring: boolean; redDot: boolean }[] {
    return [...this.mines.entries()].map(([id, v]) => ({
      id,
      own: v.own,
      state: v.state,
      scale: v.group.scale.x,
      outline: v.group.getObjectByName('outline') !== undefined,
      ring: !!v.ring?.visible,
      // Point rouge lumineux allumé (voyant rouge + halo).
      redDot: v.led.visible && v.ledMat.color.r > 0.9 && v.ledMat.color.g < 0.3 && !!v.halo?.visible,
    }));
  }

  clear(): void {
    for (const v of this.mines.values()) this.group.remove(v.group);
    this.mines.clear();
    this.preview.visible = false;
  }
}

/** Mine : galette (bandes jaunes et noires pour le poseur, gris terne pour les autres) et voyant. */
function build(own: boolean): MineVisual {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.07, 20), toon(own ? 0xffc21a : 0x4c4a42));
  body.position.y = 0.035;
  group.add(body);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.04, 16), toon(own ? 0x1d1b3a : 0x3c3a34));
  top.position.y = 0.09;
  group.add(top);
  if (own) {
    // Bandes d'avertissement et contour : on voit ses mines de loin.
    for (let i = 0; i < 4; i++) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.072, 0.41), toon(0x1d1b3a));
      stripe.position.y = 0.035;
      stripe.rotation.y = (i * Math.PI) / 4;
      group.add(stripe);
    }
    addOutline(body, 0.02).name = 'outline';
  }
  // Voyant : vif pour le poseur ; pour les autres, petit point rouge lumineux (seul signe bien visible).
  const ledMat = new THREE.MeshBasicMaterial({ color: own ? 0xffa000 : 0xff2a2a, toneMapped: false });
  const led = new THREE.Mesh(new THREE.SphereGeometry(own ? 0.03 : 0.026, 10, 8), ledMat);
  led.position.y = 0.12;
  group.add(led);
  let halo: THREE.Sprite | null = null;
  if (!own) {
    halo = new THREE.Sprite(
      // Mélange normal (pas additif) : le halo reste bien rouge même sur un sol clair.
      new THREE.SpriteMaterial({ map: glowTexture(), color: 0xff1010, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }),
    );
    halo.scale.setScalar(0.3);
    halo.position.y = 0.12;
    group.add(halo);
  }
  let ring: THREE.Mesh | null = null;
  if (own) {
    // Cercle de déclenchement (1,5 m) sur la surface : on sait où l'adversaire la déclenchera.
    ring = new THREE.Mesh(
      new THREE.RingGeometry(MINE.triggerRadius - 0.06, MINE.triggerRadius, 48),
      new THREE.MeshBasicMaterial({ color: 0xffc21a, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    ring.visible = false;
    group.add(ring);
  }
  if (!own) group.scale.setScalar(0.8);
  return { group, led, ledMat, halo, ring, own, state: 0, phase: 0 };
}

let glowTex: THREE.CanvasTexture | null = null;
/** Dégradé radial blanc → transparent (halo des voyants). */
function glowTexture(): THREE.CanvasTexture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.7)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}
