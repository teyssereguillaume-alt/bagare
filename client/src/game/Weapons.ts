/**
 * Modèles 3D originaux des armes (construits en code) et arme en vue à la
 * première personne avec ses animations (balancement, recul, rechargement,
 * changement d'arme, visée).
 */
import * as THREE from 'three';
import { KNIFE_WEAPON } from '@shared/constants/knife';
import { WEAPONS, type WeaponId } from '@shared/constants/weapons';
import { addOutline, starTexture, toon } from './Materials';
import { portraitZoom } from './viewport';

export interface WeaponModel {
  group: THREE.Group;
  muzzle: THREE.Object3D;
  /** Partie animée lors du rechargement (chargeur, pompe…). */
  mag: THREE.Object3D | null;
}

function part(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  color: number,
  pos: [number, number, number],
  rot: [number, number, number] = [0, 0, 0],
  outline = 0.008,
  emissive?: number,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, toon(color, emissive ? { emissive } : {}));
  m.position.set(...pos);
  m.rotation.set(...rot);
  if (outline > 0) addOutline(m, outline);
  parent.add(m);
  return m;
}

const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
const cylZ = (r: number, len: number, seg = 14) => {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateX(Math.PI / 2);
  return g;
};

/** Construit le modèle d'une arme orientée vers -Z, origine au niveau de la poignée. */
export function makeWeaponModel(id: WeaponId, outline = true): WeaponModel {
  const g = new THREE.Group();
  const o = outline ? 0.008 : 0;
  const muzzle = new THREE.Object3D();
  let mag: THREE.Object3D | null = null;
  const ink = 0x1d1b3a;
  switch (id) {
    case 'pistol': {
      part(g, box(0.07, 0.09, 0.26), 0xff8a1f, [0, 0.06, -0.06], [0, 0, 0], o);
      part(g, cylZ(0.022, 0.08), ink, [0, 0.07, -0.22], [0, 0, 0], o);
      part(g, box(0.06, 0.13, 0.07), 0x6b3e26, [0, -0.04, 0.03], [0.25, 0, 0], o);
      part(g, box(0.02, 0.03, 0.02), ink, [0, 0.115, -0.17], [0, 0, 0], 0);
      part(g, box(0.075, 0.025, 0.1), 0xffd23f, [0, 0.105, -0.04], [0, 0, 0], 0);
      mag = part(g, box(0.045, 0.1, 0.05), 0x3d405b, [0, -0.06, 0.035], [0.25, 0, 0], 0);
      muzzle.position.set(0, 0.07, -0.27);
      break;
    }
    case 'rifle': {
      part(g, box(0.08, 0.11, 0.5), 0x22c7b8, [0, 0.06, -0.12], [0, 0, 0], o);
      part(g, cylZ(0.024, 0.22), ink, [0, 0.07, -0.47], [0, 0, 0], o);
      part(g, box(0.07, 0.1, 0.22), 0x1aa89b, [0, 0.04, 0.22], [0, 0, 0], o);
      part(g, box(0.05, 0.12, 0.06), 0x3d405b, [0, -0.04, 0.06], [0.3, 0, 0], o);
      mag = part(g, box(0.05, 0.16, 0.08), 0xffd23f, [0, -0.06, -0.1], [-0.25, 0, 0], o);
      part(g, cylZ(0.03, 0.14), ink, [0, 0.15, -0.08], [0, 0, 0], o);
      part(g, cylZ(0.022, 0.01), 0x8ecae6, [0, 0.15, -0.155], [0, 0, 0], 0, 0x2a5a80);
      part(g, box(0.085, 0.03, 0.2), 0xef476f, [0, 0.0, -0.25], [0, 0, 0], 0);
      muzzle.position.set(0, 0.07, -0.59);
      break;
    }
    case 'shotgun': {
      part(g, cylZ(0.035, 0.6), 0xe8423f, [-0.034, 0.08, -0.25], [0, 0, 0], o);
      part(g, cylZ(0.035, 0.6), 0xe8423f, [0.034, 0.08, -0.25], [0, 0, 0], o);
      part(g, box(0.15, 0.04, 0.06), ink, [0, 0.08, -0.53], [0, 0, 0], 0);
      mag = part(g, box(0.1, 0.07, 0.2), 0xb5763a, [0, 0.01, -0.28], [0, 0, 0], o);
      part(g, box(0.1, 0.1, 0.18), 0x3d405b, [0, 0.06, 0.02], [0, 0, 0], o);
      part(g, box(0.08, 0.11, 0.22), 0xb5763a, [0, 0.01, 0.2], [-0.15, 0, 0], o);
      part(g, box(0.05, 0.11, 0.06), 0x6b3e26, [0, -0.06, 0.08], [0.3, 0, 0], o);
      muzzle.position.set(0, 0.08, -0.56);
      break;
    }
    case 'sniper': {
      part(g, box(0.07, 0.1, 0.6), 0x8e5cf7, [0, 0.05, -0.1], [0, 0, 0], o);
      part(g, cylZ(0.02, 0.5), ink, [0, 0.06, -0.65], [0, 0, 0], o);
      part(g, cylZ(0.034, 0.05), ink, [0, 0.06, -0.9], [0, 0, 0], o);
      part(g, cylZ(0.045, 0.3), 0x3d405b, [0, 0.17, -0.1], [0, 0, 0], o);
      part(g, cylZ(0.052, 0.04), ink, [0, 0.17, -0.27], [0, 0, 0], 0);
      part(g, cylZ(0.04, 0.01), 0x48cae4, [0, 0.17, -0.29], [0, 0, 0], 0, 0x1a6a8a);
      part(g, box(0.07, 0.12, 0.24), 0x6a3fcf, [0, 0.02, 0.28], [-0.1, 0, 0], o);
      part(g, box(0.05, 0.12, 0.06), 0x3d405b, [0, -0.05, 0.06], [0.3, 0, 0], o);
      mag = part(g, box(0.05, 0.08, 0.08), 0xffd23f, [0, -0.04, -0.08], [0, 0, 0], o);
      muzzle.position.set(0, 0.06, -0.93);
      break;
    }
    case 'launcher': {
      part(g, cylZ(0.1, 0.8), 0x5bd13a, [0, 0.12, -0.15], [0, 0, 0], o);
      for (const z of [-0.45, -0.15, 0.15]) part(g, cylZ(0.105, 0.05), 0xffd23f, [0, 0.12, z], [0, 0, 0], 0);
      part(g, cylZ(0.125, 0.08), ink, [0, 0.12, -0.56], [0, 0, 0], o);
      const tip = new THREE.ConeGeometry(0.07, 0.15, 12);
      tip.rotateX(-Math.PI / 2);
      mag = part(g, tip, 0xef476f, [0, 0.12, -0.62], [0, 0, 0], o);
      part(g, box(0.05, 0.12, 0.06), 0x3d405b, [0, -0.02, 0.0], [0.3, 0, 0], o);
      part(g, box(0.05, 0.1, 0.06), 0x3d405b, [0, -0.0, -0.3], [0.2, 0, 0], o);
      part(g, box(0.03, 0.08, 0.06), ink, [0.08, 0.22, -0.2], [0, 0, 0], 0);
      muzzle.position.set(0, 0.12, -0.62);
      break;
    }
  }
  g.add(muzzle);
  return { group: g, muzzle, mag };
}

/** Bedwars : « arme » affichée en mode construction (un bloc dans la main). */
export const BLOCK_VIEW = -4;

export interface ViewModelState {
  weapon: number;
  /** Bedwars : couleur du bloc tenu en mode construction. */
  blockColor?: number;
  speed: number;
  grounded: boolean;
  sprinting: boolean;
  aiming: boolean;
  /** Progression du rechargement 0..1, ou -1 si inactif. */
  reload: number;
  /** Progression de la sortie d'arme 0..1, ou -1 si inactive. */
  switching: number;
  lookDx: number;
  lookDy: number;
  visible: boolean;
}

const HIP: [number, number, number] = [0.24, -0.25, -0.5];
const AIM: Record<WeaponId, [number, number, number]> = {
  pistol: [0, -0.135, -0.38],
  rifle: [0, -0.215, -0.4],
  shotgun: [0, -0.15, -0.42],
  sniper: [0, -0.17, -0.3],
  launcher: [0.12, -0.3, -0.5],
};

/** Arme tenue à la première personne, rendue dans une scène séparée. */
export class WeaponViewModel {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private readonly pivot = new THREE.Group();
  private readonly models: WeaponModel[];
  private readonly arm: THREE.Group;
  private readonly flash: THREE.Mesh;
  private flashT = 0;
  private kickT = 0;
  private kickAmount = 0;
  private bobPhase = 0;
  private aimBlend = 0;
  private sway = new THREE.Vector2();
  private current = -1;
  private readonly tmp = new THREE.Vector3();
  /** Piégeur : mine tenue en main (pas d'arme). */
  private readonly heldMine: THREE.Group;
  private readonly heldBlock: THREE.Mesh;
  private readonly heldBlockMat = toon(0xffffff, { key: 'held-block' }).clone();
  /** Corps à corps : couteau en main, geste de coup (1 → 0) et sens du dernier coup. */
  private readonly heldKnife: THREE.Group;
  private slashT = 0;
  private slashSide = 1;

  constructor(armColor: number) {
    this.camera = new THREE.PerspectiveCamera(65, 1, 0.01, 10);
    this.scene.add(this.camera);
    this.camera.add(this.pivot);
    this.models = WEAPONS.map((w) => {
      const m = makeWeaponModel(w.id);
      m.group.visible = false;
      this.pivot.add(m.group);
      return m;
    });
    // Bras + gant cartoon
    this.arm = new THREE.Group();
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.4, 12), toon(armColor));
    sleeve.rotation.x = Math.PI / 2 - 0.3;
    sleeve.position.set(0.02, -0.12, 0.22);
    addOutline(sleeve, 0.01);
    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.065, 14, 10), toon(0xffffff));
    glove.scale.set(1, 0.9, 1.2);
    glove.position.set(0, -0.04, 0.04);
    addOutline(glove, 0.01);
    this.arm.add(sleeve, glove);
    this.pivot.add(this.arm);
    this.heldMine = buildHeldMine();
    this.heldMine.visible = false;
    this.pivot.add(this.heldMine);
    this.heldBlock = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), this.heldBlockMat);
    addOutline(this.heldBlock, 0.008);
    this.heldBlock.position.set(0.03, 0.02, -0.04);
    this.heldBlock.rotation.set(0.2, 0.6, 0);
    this.heldBlock.visible = false;
    this.pivot.add(this.heldBlock);
    this.heldKnife = buildHeldKnife();
    this.heldKnife.visible = false;
    this.pivot.add(this.heldKnife);
    // Éclair de bouche
    this.flash = new THREE.Mesh(
      new THREE.PlaneGeometry(0.35, 0.35),
      new THREE.MeshBasicMaterial({ map: starTexture(), transparent: true, depthWrite: false, blending: THREE.NormalBlending }),
    );
    this.flash.visible = false;
    this.pivot.add(this.flash);
    const light = new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.2);
    const dir = new THREE.DirectionalLight(0xffffff, 1.4);
    dir.position.set(1, 2, 1);
    this.scene.add(light, dir);
    this.setWeapon(1);
  }

  setArmColor(color: number): void {
    const sleeve = this.arm.children[0] as THREE.Mesh;
    sleeve.material = toon(color);
  }

  setWeapon(i: number): void {
    if (i === this.current) return;
    this.current = i;
    this.models.forEach((m, idx) => (m.group.visible = idx === i));
  }

  /** Piégeur : petit geste de pose. */
  placeMine(): void {
    this.kickT = 1;
    this.kickAmount = 1.2;
  }

  /** Corps à corps : coup de couteau, en alternant revers et coup droit. */
  slash(): void {
    this.slashT = 1;
    this.slashSide = -this.slashSide;
  }

  /** Geste de coup en cours (tests et captures). */
  get slashing(): boolean {
    return this.slashT > 0;
  }

  fire(weapon: number): void {
    const w = WEAPONS[weapon]!;
    this.kickT = 1;
    this.kickAmount = w.id === 'sniper' || w.id === 'shotgun' || w.id === 'launcher' ? 1.6 : w.id === 'rifle' ? 0.6 : 1;
    this.flashT = 0.06;
    this.flash.rotation.z = Math.random() * Math.PI;
    const s = w.id === 'shotgun' || w.id === 'launcher' ? 1.6 : w.id === 'sniper' ? 1.4 : 1;
    this.flash.scale.setScalar(s * (0.8 + Math.random() * 0.4));
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.zoom = portraitZoom(aspect);
    this.camera.updateProjectionMatrix();
  }

  /** Position monde (scène de l'arme) de la bouche du canon. */
  muzzleLocal(out: THREE.Vector3): THREE.Vector3 {
    const m = this.models[Math.max(0, this.current)]!.muzzle;
    m.getWorldPosition(this.tmp);
    return out.copy(this.tmp);
  }

  update(dt: number, s: ViewModelState): void {
    this.pivot.visible = s.visible;
    if (!s.visible) return;
    this.setWeapon(s.weapon);
    this.heldMine.visible = s.weapon < 0 && s.weapon !== KNIFE_WEAPON && s.weapon !== BLOCK_VIEW;
    this.heldBlock.visible = s.weapon === BLOCK_VIEW;
    if (s.weapon === BLOCK_VIEW && s.blockColor !== undefined) this.heldBlockMat.color.setHex(s.blockColor);
    this.heldKnife.visible = s.weapon === KNIFE_WEAPON;
    if (s.weapon === KNIFE_WEAPON) {
      this.updateHeldKnife(dt, s);
      return;
    }
    if (s.weapon < 0) {
      this.updateHeldMine(dt, s);
      return;
    }
    const w = WEAPONS[s.weapon]!;
    const model = this.models[s.weapon]!;

    this.aimBlend += ((s.aiming ? 1 : 0) - this.aimBlend) * Math.min(1, dt * 14);
    const moving = s.grounded ? Math.min(1, s.speed / 6) : 0;
    this.bobPhase += dt * (s.sprinting ? 13 : 9) * (moving > 0.05 ? 1 : 0);
    const bobAmp = moving * (s.sprinting ? 0.035 : 0.02) * (1 - this.aimBlend * 0.85);
    this.sway.x += (-s.lookDx * 0.0006 - this.sway.x) * Math.min(1, dt * 10);
    this.sway.y += (s.lookDy * 0.0006 - this.sway.y) * Math.min(1, dt * 10);
    this.sway.clampScalar(-0.04, 0.04);

    const aim = AIM[w.id];
    const px = HIP[0] + (aim[0] - HIP[0]) * this.aimBlend;
    const py = HIP[1] + (aim[1] - HIP[1]) * this.aimBlend;
    const pz = HIP[2] + (aim[2] - HIP[2]) * this.aimBlend;

    this.kickT = Math.max(0, this.kickT - dt * 9);
    const kick = this.kickT * this.kickT * this.kickAmount;
    let rx = kick * 0.18;
    let rz = 0;
    let ry = 0;
    let dy = 0;
    let dz = kick * 0.06;

    // Sprint : arme inclinée
    const sprint = s.sprinting ? 1 : 0;
    rz += sprint * 0.5;
    ry += sprint * 0.4;
    dy -= sprint * 0.05;

    // Rechargement : arme qui pivote vers le bas, chargeur qui descend
    if (s.reload >= 0) {
      const k = Math.sin(Math.min(1, s.reload) * Math.PI);
      rx -= k * 0.6;
      rz += k * 0.5;
      dy -= k * 0.08;
      if (model.mag) model.mag.position.y = (model.mag.userData.baseY ??= model.mag.position.y) - k * 0.12;
    } else if (model.mag && model.mag.userData.baseY !== undefined) {
      model.mag.position.y = model.mag.userData.baseY;
    }
    // Sortie de l'arme : remonte depuis le bas
    if (s.switching >= 0) {
      const k = 1 - Math.min(1, s.switching);
      dy -= k * k * 0.35;
      rx -= k * 0.8;
    }

    this.pivot.position.set(
      px + Math.cos(this.bobPhase) * bobAmp + this.sway.x,
      py + Math.abs(Math.sin(this.bobPhase)) * bobAmp + this.sway.y + dy,
      pz + dz,
    );
    this.pivot.rotation.set(rx, ry + this.sway.x * 2, rz);

    // Le bras suit l'arme (main sur la poignée)
    this.arm.position.set(0, 0, 0);
    this.arm.visible = this.aimBlend < 0.98 || w.id !== 'sniper';
    model.group.visible = !(w.id === 'sniper' && this.aimBlend > 0.95);
    this.arm.visible = model.group.visible;

    // Éclair
    this.flashT -= dt;
    this.flash.visible = this.flashT > 0;
    if (this.flash.visible) this.flash.position.copy(model.muzzle.position).add(this.tmp.set(0, 0, -0.08));
  }

  /** Piégeur : la mine dans la main, qui suit la course ; poussée vers l'avant à la pose. */
  private updateHeldMine(dt: number, s: ViewModelState): void {
    this.aimBlend += (0 - this.aimBlend) * Math.min(1, dt * 14);
    const moving = s.grounded ? Math.min(1, s.speed / 6) : 0;
    this.bobPhase += dt * (s.sprinting ? 13 : 9) * (moving > 0.05 ? 1 : 0);
    const bobAmp = moving * (s.sprinting ? 0.035 : 0.02);
    this.sway.x += (-s.lookDx * 0.0006 - this.sway.x) * Math.min(1, dt * 10);
    this.sway.y += (s.lookDy * 0.0006 - this.sway.y) * Math.min(1, dt * 10);
    this.sway.clampScalar(-0.04, 0.04);
    this.kickT = Math.max(0, this.kickT - dt * 5);
    const push = Math.sin(this.kickT * Math.PI) * 0.14;
    this.pivot.position.set(
      0.22 + Math.cos(this.bobPhase) * bobAmp + this.sway.x,
      -0.22 + Math.abs(Math.sin(this.bobPhase)) * bobAmp + this.sway.y - push * 0.4,
      -0.42 - push,
    );
    this.pivot.rotation.set(0.5 + push * 2, this.sway.x * 2, s.sprinting ? 0.25 : 0);
    this.arm.visible = true;
    this.arm.position.set(0, -0.02, 0.05);
    this.flash.visible = false;
  }

  /**
   * Couteau : tenu lame vers l'avant, côté droit ; le coup balaie l'écran en
   * diagonale (alternativement vers la gauche et vers la droite) puis revient.
   */
  private updateHeldKnife(dt: number, s: ViewModelState): void {
    this.aimBlend += (0 - this.aimBlend) * Math.min(1, dt * 14);
    const moving = s.grounded ? Math.min(1, s.speed / 6) : 0;
    this.bobPhase += dt * (s.sprinting ? 13 : 9) * (moving > 0.05 ? 1 : 0);
    const bobAmp = moving * (s.sprinting ? 0.04 : 0.022);
    this.sway.x += (-s.lookDx * 0.0006 - this.sway.x) * Math.min(1, dt * 10);
    this.sway.y += (s.lookDy * 0.0006 - this.sway.y) * Math.min(1, dt * 10);
    this.sway.clampScalar(-0.04, 0.04);
    // Coup en 0,28 s : élan rapide (60 %), puis retour.
    this.slashT = Math.max(0, this.slashT - dt / 0.28);
    const t = 1 - this.slashT;
    const swing = this.slashT > 0 ? (t < 0.6 ? Math.sin((t / 0.6) * (Math.PI / 2)) : Math.cos(((t - 0.6) / 0.4) * (Math.PI / 2))) : 0;
    const side = this.slashSide;
    this.pivot.position.set(
      0.2 - swing * (0.22 + side * 0.08) + Math.cos(this.bobPhase) * bobAmp + this.sway.x,
      -0.2 + swing * 0.06 * side + Math.abs(Math.sin(this.bobPhase)) * bobAmp + this.sway.y,
      -0.42 - swing * 0.18,
    );
    this.pivot.rotation.set(-0.15 - swing * 0.35, 0.25 + swing * 0.9 + this.sway.x * 2, (s.sprinting ? 0.35 : 0.1) + swing * 0.9 * side);
    this.arm.visible = true;
    this.arm.position.set(0, -0.02, 0.05);
    this.flash.visible = false;
  }

  /** Mise à l'échelle du champ de vision de l'arme pendant la visée. */
  get aimAmount(): number {
    return this.aimBlend;
  }
}

/** Couteau de combat (vue à la première personne) : manche, garde, lame vers -z. */
export function buildHeldKnife(scale = 1): THREE.Group {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.13, 10), toon(0x2b2d42));
  handle.rotation.x = Math.PI / 2;
  handle.position.z = 0.02;
  addOutline(handle, 0.006);
  for (let i = 0; i < 3; i++) {
    const grip = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.004, 4, 12), toon(0x8d5524));
    grip.position.z = -0.02 + i * 0.04;
    g.add(grip);
  }
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.022, 0.018), toon(0x8d99ae));
  guard.position.z = -0.05;
  addOutline(guard, 0.005);
  // Lame : plate, dos droit, pointe biseautée.
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.045, 0.2), toon(0xdfe6ee, { emissive: 0x1c2530 }));
  blade.position.set(0, 0.004, -0.16);
  addOutline(blade, 0.005);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.0235, 0.06, 4), toon(0xdfe6ee, { emissive: 0x1c2530 }));
  tip.rotation.x = -Math.PI / 2;
  tip.rotation.y = Math.PI / 4;
  tip.scale.set(0.34, 1, 1);
  tip.position.set(0, 0.004, -0.29);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.008, 0.2), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  edge.position.set(0, -0.016, -0.16);
  g.add(handle, guard, blade, tip, edge);
  g.position.set(0, -0.03, 0.02);
  g.scale.setScalar(scale);
  return g;
}

/** Mine tenue par le piégeur (vue à la première personne). */
function buildHeldMine(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.04, 20), toon(0xffc21a));
  addOutline(body, 0.006);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.025, 16), toon(0x1d1b3a));
  top.position.y = 0.03;
  for (let i = 0; i < 4; i++) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.042, 0.205), toon(0x1d1b3a));
    stripe.rotation.y = (i * Math.PI) / 4;
    g.add(stripe);
  }
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ color: 0x39ff6a }));
  led.position.y = 0.05;
  g.add(body, top, led);
  g.position.set(0, -0.03, 0.02);
  return g;
}
