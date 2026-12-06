/**
 * Mines du piégeur, dessinées d'après le serveur (instantanés).
 * - Mines du joueur local : très visibles (couleurs vives, contour, voyant
 *   avec halo, cercle de déclenchement une fois armées, et repère lumineux
 *   au-dessus, visible de loin et à travers les murs).
 * - Mines des autres : la mine elle-même est invisible ; seul un petit point
 *   rouge léger trahit sa présence. Le serveur ne les envoie d'ailleurs que de près et en vue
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
  /** Halo autour du voyant : vif pour le poseur, à peine visible pour les autres. */
  halo: THREE.Sprite;
  /** Poseur seulement : repère lumineux au-dessus de la mine, vu à travers les murs. */
  beacon: THREE.Sprite | null;
  ring: THREE.Mesh | null;
  own: boolean;
  state: MineSnap['s'];
  phase: number;
}

const UP = new THREE.Vector3(0, 1, 0);
/** Taille du repère du poseur (fraction de la hauteur de l'écran, taille fixe). */
const BEACON_SIZE = 0.07;
/** Halo du point rouge vu par les autres : petit. */
const FOE_HALO_SIZE = 0.08;
/** Couleur du point rouge vu par les autres. */
const FOE_DOT = 0xd02020;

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
        // Mes mines : orange pendant l'armement (clignotement rapide), puis verte, toujours allumée.
        v.ledMat.color.setHex(v.state === 0 ? 0xffa000 : 0x39ff6a);
        v.led.visible = v.state === 0 ? Math.sin(ph * 14) > -0.3 : true;
        v.led.scale.setScalar(1);
        if (v.ring) (v.ring.material as THREE.MeshBasicMaterial).opacity = 0.3 + Math.sin(ph * 3) * 0.08;
      } else {
        // Mines des autres : petit point rouge léger.
        v.ledMat.color.setHex(FOE_DOT);
        v.led.visible = true;
        v.led.scale.setScalar(1);
      }
      const haloMat = v.halo.material as THREE.SpriteMaterial;
      v.halo.visible = v.led.visible;
      haloMat.color.copy(v.ledMat.color);
      haloMat.opacity = v.state === 2 ? 1 : v.own ? 0.85 + Math.sin(ph * 3) * 0.15 : 0.3 + Math.sin(ph * 2) * 0.08;
      if (v.beacon) {
        const bm = v.beacon.material as THREE.SpriteMaterial;
        bm.color.setHex(v.state === 2 ? 0xff2020 : v.state === 0 ? 0xffa000 : 0x39ff6a);
        v.beacon.scale.setScalar(BEACON_SIZE * (v.state === 2 ? 1.4 : 1 + Math.sin(ph * 3) * 0.08));
      }
    }
  }

  get count(): number {
    return this.mines.size;
  }

  /** Diagnostic des tests : mines affichées (propres / autres) et leur aspect. */
  debug(): {
    id: number;
    own: boolean;
    state: number;
    scale: number;
    outline: boolean;
    ring: boolean;
    redDot: boolean;
    faint: boolean;
    body: boolean;
    beacon: boolean;
  }[] {
    return [...this.mines.entries()].map(([id, v]) => ({
      id,
      own: v.own,
      state: v.state,
      scale: v.group.scale.x,
      outline: v.group.getObjectByName('outline') !== undefined,
      ring: !!v.ring?.visible,
      // Point rouge allumé (voyant rouge + halo).
      redDot: v.led.visible && isRed(v.ledMat.color) && v.halo.visible,
      // Peu visible : voyant minuscule, halo petit et pâle.
      faint: v.halo.scale.x <= FOE_HALO_SIZE && (v.halo.material as THREE.SpriteMaterial).opacity < 0.5,
      // Repère au-dessus de la mine, dessiné par-dessus le décor (vu à travers les murs).
      // Corps de la mine dessiné (galette) : seulement pour le poseur.
      body: v.group.getObjectByName('body') !== undefined,
      beacon: !!v.beacon?.visible && (v.beacon.material as THREE.SpriteMaterial).depthTest === false,
    }));
  }

  clear(): void {
    for (const v of this.mines.values()) this.group.remove(v.group);
    this.mines.clear();
    this.preview.visible = false;
  }
}

/** Mine : galette jaune et noire avec voyant pour le poseur ; pour les autres, seulement le point rouge. */
function build(own: boolean): MineVisual {
  const group = new THREE.Group();
  if (own) {
    // Les autres ne voient pas la mine elle-même : seulement le point rouge (plus bas).
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.07, 20), toon(0xffc21a));
    body.position.y = 0.035;
    body.name = 'body';
    group.add(body);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.04, 16), toon(0x1d1b3a));
    top.position.y = 0.09;
    group.add(top);
    // Bandes d'avertissement et contour : on voit ses mines de loin.
    for (let i = 0; i < 4; i++) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.072, 0.41), toon(0x1d1b3a));
      stripe.position.y = 0.035;
      stripe.rotation.y = (i * Math.PI) / 4;
      group.add(stripe);
    }
    addOutline(body, 0.02).name = 'outline';
  }
  // Voyant : vif pour le poseur ; pour les autres, petit point rouge léger (seul signe de la mine).
  const ledMat = new THREE.MeshBasicMaterial({ color: own ? 0xffa000 : FOE_DOT, toneMapped: !own });
  const led = new THREE.Mesh(new THREE.SphereGeometry(own ? 0.035 : 0.015, 10, 8), ledMat);
  led.position.y = own ? 0.12 : 0.03;
  group.add(led);
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture(),
      color: ledMat.color,
      transparent: true,
      opacity: own ? 0.9 : 0.3,
      depthWrite: false,
      // Poseur : halo additif bien lumineux ; autres : halo normal, petit et pâle.
      blending: own ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: false,
    }),
  );
  halo.scale.setScalar(own ? 0.5 : FOE_HALO_SIZE);
  halo.position.y = led.position.y;
  group.add(halo);
  let beacon: THREE.Sprite | null = null;
  if (own) {
    // Repère de taille fixe à l'écran, dessiné par-dessus tout : le piégeur sait toujours où sont ses mines.
    beacon = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: beaconTexture(),
        color: 0xffa000,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        sizeAttenuation: false,
        toneMapped: false,
      }),
    );
    beacon.scale.setScalar(BEACON_SIZE);
    beacon.position.y = 0.4;
    beacon.renderOrder = 999;
    group.add(beacon);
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
  return { group, led, ledMat, halo, beacon, ring, own, state: 0, phase: 0 };
}

const hsl = { h: 0, s: 0, l: 0 };
/** Teinte rouge saturée (quelle que soit la luminosité). */
function isRed(c: THREE.Color): boolean {
  c.getHSL(hsl);
  return (hsl.h < 0.03 || hsl.h > 0.97) && hsl.s > 0.6 && hsl.l > 0.05;
}

let beaconTex: THREE.CanvasTexture | null = null;
/** Repère des mines du poseur : losange blanc cerclé de sombre, avec un point au centre. */
function beaconTexture(): THREE.CanvasTexture {
  if (beaconTex) return beaconTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const diamond = (r: number) => {
    g.beginPath();
    g.moveTo(32, 32 - r);
    g.lineTo(32 + r, 32);
    g.lineTo(32, 32 + r);
    g.lineTo(32 - r, 32);
    g.closePath();
  };
  diamond(28);
  g.fillStyle = 'rgba(20,18,40,0.85)';
  g.fill();
  diamond(22);
  g.fillStyle = '#ffffff';
  g.fill();
  g.beginPath();
  g.arc(32, 32, 7, 0, Math.PI * 2);
  g.fillStyle = 'rgba(20,18,40,0.9)';
  g.fill();
  beaconTex = new THREE.CanvasTexture(c);
  return beaconTex;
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
