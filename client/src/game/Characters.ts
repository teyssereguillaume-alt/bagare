/**
 * Personnages originaux : petits « soldats-jouets » stylisés, animés de façon
 * procédurale (marche, course, saut, tir, rechargement, mort, victoire, défaite).
 */
import * as THREE from 'three';
import { KNIFE_WEAPON } from '@shared/constants/knife';
import { WEAPONS } from '@shared/constants/weapons';
import { TEAMS } from '@shared/constants/bedwars';
import { addOutline, starTexture, toon } from './Materials';
import { buildHeldKnife, makeWeaponModel } from './Weapons';

export interface AvatarState {
  speed: number;
  grounded: boolean;
  aiming: boolean;
  reloading: boolean;
  sprinting: boolean;
  pitch: number;
  alive: boolean;
  weapon: number;
  /** Mode Chasse : à quatre pattes (arme rangée). */
  prone?: boolean;
}

export type AvatarMode = 'play' | 'idle' | 'victory' | 'defeat';

/** Couleur principale de chaque emplacement (orange, bleu, vert, violet, rose). */
export const PLAYER_COLORS: readonly number[] = [0xff7a2f, 0x2fb5ff, 0x3ccf6e, 0xa66bff, 0xff5fa2];
const ACCENTS: readonly number[] = [0xffd23f, 0xef476f, 0xffd23f, 0x3ae0d0, 0xfff27a];

/** Bedwars en équipes : équipe de chaque emplacement (null : chacun sa couleur). */
let slotTeams: readonly number[] | null = null;

/** Change la répartition en équipes ; renvoie vrai si les couleurs changent. */
export function setSlotTeams(teams: readonly number[] | null): boolean {
  const same = teams === null ? slotTeams === null : slotTeams !== null && teams.length === slotTeams.length && teams.every((t, i) => t === slotTeams![i]);
  slotTeams = teams ? teams.slice() : null;
  return !same;
}

/** Équipe d'un emplacement (-1 : pas d'équipes). */
export function slotTeam(slot: number): number {
  return slotTeams?.[slot] ?? -1;
}

/** Couleur d'un joueur : celle de son équipe en Bedwars par équipes, sinon celle de son emplacement. */
export function slotColor(slot: number): number {
  const t = slotTeam(slot);
  return t >= 0 ? (TEAMS[t]?.color ?? 0xffffff) : (PLAYER_COLORS[slot] ?? 0xffffff);
}

function mesh(geo: THREE.BufferGeometry, color: number, outline: boolean, thick = 0.03): THREE.Mesh {
  const m = new THREE.Mesh(geo, toon(color));
  m.castShadow = true;
  if (outline) addOutline(m, thick);
  return m;
}

export class CharacterAvatar {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly torso: THREE.Group;
  private readonly head: THREE.Group;
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private readonly weaponHolder = new THREE.Group();
  private readonly weapons: THREE.Group[] = [];
  private readonly stars: THREE.Group;
  private walkPhase = 0;
  private recoil = 0;
  /** Corps à corps : couteau tenu, geste de coup (1 → 0) et sens du dernier coup. */
  private readonly knife: THREE.Group;
  private slashT = 0;
  private slashSide = 1;
  private deathT = 0;
  private modeT = 0;
  private mode: AvatarMode = 'play';
  private wasAlive = true;
  private airT = 0;

  /** Pièces à la couleur du joueur (torse, casque, bras) : recolorées en équipes. */
  private readonly tinted: THREE.Mesh[] = [];

  /** Couleur principale affichée (tests). */
  get color(): number {
    return (this.tinted[0]!.material as THREE.MeshToonMaterial).color.getHex();
  }

  /** Nouvelle couleur principale (équipe choisie dans le salon). */
  setColor(color: number): void {
    for (const m of this.tinted) m.material = toon(color);
  }

  constructor(slot: number, outline = true) {
    const color = slotColor(slot);
    const accent = ACCENTS[slot] ?? ACCENTS[0]!;
    const skin = 0xffe0bd;

    this.root.add(this.body);
    this.body.position.y = 0.95;

    // Torse
    this.torso = new THREE.Group();
    this.body.add(this.torso);
    const trunk = mesh(new THREE.CapsuleGeometry(0.33, 0.35, 6, 14), color, outline);
    this.tinted.push(trunk);
    trunk.position.y = 0.12;
    trunk.scale.set(1, 1, 0.85);
    const belly = mesh(new THREE.SphereGeometry(0.24, 14, 10), 0xffffff, false);
    belly.position.set(0, 0.05, -0.2);
    belly.scale.set(1, 1.1, 0.45);
    const belt = mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.1, 18), 0x1d1b3a, false);
    belt.position.y = -0.17;
    belt.scale.z = 0.86;
    const buckle = mesh(new THREE.BoxGeometry(0.12, 0.09, 0.05), accent, false);
    buckle.position.set(0, -0.17, -0.29);
    const pack = mesh(new THREE.BoxGeometry(0.4, 0.38, 0.2), accent, outline, 0.02);
    pack.position.set(0, 0.18, 0.32);
    this.torso.add(trunk, belly, belt, buckle, pack);

    // Tête
    this.head = new THREE.Group();
    this.head.position.y = 0.72;
    this.torso.add(this.head);
    const skull = mesh(new THREE.SphereGeometry(0.32, 18, 14), skin, outline);
    const eyeWhite = new THREE.SphereGeometry(0.09, 12, 10);
    const pupil = new THREE.SphereGeometry(0.045, 10, 8);
    for (const sx of [-1, 1]) {
      const e = mesh(eyeWhite, 0xffffff, false);
      e.position.set(sx * 0.12, 0.05, -0.27);
      e.scale.set(1, 1.25, 0.6);
      const p = mesh(pupil, 0x1d1b3a, false);
      p.position.set(sx * 0.12, 0.05, -0.33);
      this.head.add(e, p);
    }
    const mouth = mesh(new THREE.TorusGeometry(0.06, 0.015, 6, 12, Math.PI), 0x1d1b3a, false);
    mouth.position.set(0, -0.1, -0.3);
    mouth.rotation.set(0, 0, Math.PI);
    // Casque jouet
    const helmet = mesh(new THREE.SphereGeometry(0.35, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), color, outline);
    this.tinted.push(helmet);
    helmet.position.y = 0.04;
    const brim = mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.05, 20), accent, outline, 0.015);
    brim.position.y = 0.05;
    const visor = mesh(new THREE.BoxGeometry(0.42, 0.04, 0.16), accent, false);
    visor.position.set(0, 0.06, -0.35);
    const antenna = mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.25, 6), 0x1d1b3a, false);
    antenna.position.set(0.15, 0.45, 0.05);
    const bulb = mesh(new THREE.SphereGeometry(0.06, 10, 8), accent, outline, 0.01);
    bulb.position.set(0.15, 0.6, 0.05);
    this.head.add(skull, mouth, helmet, brim, visor, antenna, bulb);

    // Bras
    const upper = new THREE.CapsuleGeometry(0.09, 0.3, 4, 10);
    const glove = new THREE.SphereGeometry(0.11, 12, 10);
    for (const [arm, sx] of [
      [this.armL, -1],
      [this.armR, 1],
    ] as const) {
      arm.position.set(sx * 0.42, 0.35, 0);
      const a = mesh(upper, color, outline, 0.02);
      this.tinted.push(a);
      a.position.y = -0.2;
      const g = mesh(glove, 0xffffff, outline, 0.015);
      g.position.y = -0.42;
      arm.add(a, g);
      this.torso.add(arm);
    }
    // Arme tenue
    this.weaponHolder.position.set(0, -0.45, -0.05);
    this.armR.add(this.weaponHolder);
    for (const w of WEAPONS) {
      const m = makeWeaponModel(w.id, outline);
      m.group.scale.setScalar(1.25);
      m.group.rotation.x = -Math.PI / 2;
      m.group.visible = false;
      this.weaponHolder.add(m.group);
      this.weapons.push(m.group);
    }

    // Lame vers l'avant et un peu vers le haut, au bout du poing (bras tendu à ~70°).
    this.knife = buildHeldKnife(1.6);
    this.knife.rotation.x = -0.6;
    this.knife.position.set(0, -0.02, -0.04);
    this.knife.visible = false;
    this.weaponHolder.add(this.knife);

    // Jambes
    const leg = new THREE.CapsuleGeometry(0.11, 0.3, 4, 10);
    const shoe = new THREE.BoxGeometry(0.2, 0.13, 0.3);
    for (const [l, sx] of [
      [this.legL, -1],
      [this.legR, 1],
    ] as const) {
      l.position.set(sx * 0.17, -0.2, 0);
      const lm = mesh(leg, 0x3d405b, outline, 0.02);
      lm.position.y = -0.3;
      const sm = mesh(shoe, 0x1d1b3a, outline, 0.015);
      sm.position.set(0, -0.62, -0.05);
      l.add(lm, sm);
      this.body.add(l);
    }

    // Étoiles tournoyantes (étourdi / éliminé)
    this.stars = new THREE.Group();
    const starMat = new THREE.SpriteMaterial({ map: starTexture(), depthWrite: false });
    for (let i = 0; i < 3; i++) {
      const s = new THREE.Sprite(starMat);
      s.scale.setScalar(0.25);
      this.stars.add(s);
    }
    this.stars.visible = false;
    this.root.add(this.stars);

    this.setWeapon(1);
  }

  setWeapon(i: number): void {
    this.weapons.forEach((w, idx) => (w.visible = idx === i));
    this.knife.visible = i === KNIFE_WEAPON;
  }

  /** Coup de couteau (vu par les autres joueurs). */
  slash(): void {
    this.slashT = 1;
    this.slashSide = -this.slashSide;
  }

  fire(): void {
    this.recoil = 1;
  }

  setMode(mode: AvatarMode): void {
    if (mode !== this.mode) {
      this.mode = mode;
      this.modeT = 0;
    }
  }

  /** Réinitialise l'animation de mort (nouvelle manche). */
  revive(): void {
    this.deathT = 0;
    this.wasAlive = true;
    this.body.rotation.set(0, 0, 0);
    this.body.position.set(0, 0.95, 0);
    this.body.scale.set(1, 1, 1);
    this.stars.visible = false;
  }

  update(dt: number, s: AvatarState, time: number): void {
    this.modeT += dt;
    this.setWeapon(s.weapon);
    this.recoil = Math.max(0, this.recoil - dt * 8);

    if (!s.alive && this.wasAlive) this.deathT = 0;
    if (s.alive && !this.wasAlive) this.revive();
    this.wasAlive = s.alive;

    // Remise à zéro des poses
    this.torso.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);
    this.armL.rotation.set(0, 0, 0);
    this.armR.rotation.set(0, 0, 0);
    this.legL.rotation.set(0, 0, 0);
    this.legR.rotation.set(0, 0, 0);
    this.body.position.set(0, 0.95, 0);
    this.body.rotation.set(0, 0, 0);
    this.body.scale.set(1, 1, 1);
    this.stars.visible = false;

    if (this.mode === 'victory') return this.poseVictory(time);
    if (this.mode === 'defeat') return this.poseDefeat(time);

    if (!s.alive) return this.poseDeath(dt, time);
    if (s.prone) return this.poseProne(dt, s);

    // Marche / course
    const speed = s.grounded ? s.speed : 0;
    const k = Math.min(1, speed / 6);
    this.walkPhase += dt * (4 + speed * 1.6) * (k > 0.05 ? 1 : 0);
    const swing = Math.sin(this.walkPhase) * 0.9 * k;
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
    this.body.position.y = 0.95 + Math.abs(Math.cos(this.walkPhase)) * 0.06 * k;
    this.torso.rotation.x = s.sprinting ? -0.25 : -0.05 * k;
    this.armL.rotation.x = -swing * 0.6;

    // Saut : jambes repliées
    this.airT = s.grounded ? 0 : this.airT + dt;
    if (!s.grounded) {
      this.legL.rotation.x = -0.7;
      this.legR.rotation.x = 0.3;
      this.armL.rotation.z = -0.6;
    }

    // Visée : bras droit pointé selon le tangage
    const aimPitch = Math.max(-1.2, Math.min(1.2, s.pitch));
    this.head.rotation.x = aimPitch * 0.6;
    this.armR.rotation.x = Math.PI / 2 + aimPitch - this.recoil * 0.4;
    this.armR.rotation.y = s.aiming ? 0.25 : 0.1;
    if (!s.sprinting || s.aiming) {
      this.armL.rotation.x = Math.PI / 2.4 + aimPitch;
      this.armL.rotation.y = -0.7;
    }
    if (s.sprinting && !s.aiming) this.armR.rotation.x = 0.6 + swing * 0.3;
    // Couteau : bras droit en garde, puis grand geste latéral au coup.
    this.slashT = Math.max(0, this.slashT - dt / 0.3);
    if (s.weapon === KNIFE_WEAPON) {
      const t = 1 - this.slashT;
      const sw = this.slashT > 0 ? Math.sin(t * Math.PI) : 0;
      this.armR.rotation.x = (s.sprinting ? 0.9 : 1.2) + aimPitch * 0.6 + sw * 0.35;
      this.armR.rotation.y = 0.35 - sw * 1.4 * (this.slashSide > 0 ? 1 : 0.6);
      this.armR.rotation.z = sw * 0.6 * this.slashSide;
      this.torso.rotation.y = -sw * 0.35 * this.slashSide;
    }

    // Rechargement : arme abaissée, bras gauche qui s'agite
    if (s.reloading) {
      this.armR.rotation.x = Math.PI / 3;
      this.armL.rotation.x = Math.PI / 2.5 + Math.sin(time * 14) * 0.3;
      this.armL.rotation.y = -0.9;
    }
    // Idle (menu) : respiration
    if (this.mode === 'idle') {
      this.body.position.y = 0.95 + Math.sin(time * 2) * 0.02;
      this.head.rotation.y = Math.sin(time * 0.7) * 0.4;
    }
  }

  /**
   * À quatre pattes (mode Chasse) : buste horizontal, bras tendus vers le sol,
   * genoux au sol. La silhouette correspond à PRONE_PARTS (shared/sim/hitbox.ts).
   */
  private poseProne(dt: number, s: AvatarState): void {
    this.setWeapon(-1);
    const k = Math.min(1, s.speed / 1.7);
    this.walkPhase += dt * 7 * (k > 0.05 ? 1 : 0);
    const crawl = Math.sin(this.walkPhase) * 0.35 * k;
    this.body.position.set(0, 0.6, 0.12);
    this.body.rotation.x = -Math.PI / 2;
    // Tête relevée : regarde devant (et suit un peu le tangage).
    this.head.rotation.x = Math.PI / 2 - 0.15 + Math.max(-0.4, Math.min(0.5, s.pitch)) * 0.6;
    this.armL.rotation.x = Math.PI / 2 + crawl;
    this.armR.rotation.x = Math.PI / 2 - crawl;
    this.armL.rotation.z = 0.08;
    this.armR.rotation.z = -0.08;
    // Jambes repliées vers l'arrière, genoux au sol.
    this.legL.rotation.x = 0.62 - crawl;
    this.legR.rotation.x = 0.62 + crawl;
  }

  private poseDeath(dt: number, time: number): void {
    this.deathT += dt;
    const t = Math.min(1, this.deathT / 0.5);
    const bounce = t < 1 ? Math.sin(t * Math.PI) * 0.4 : 0;
    this.body.rotation.x = (Math.PI / 2) * t;
    this.body.position.y = 0.95 * (1 - t) + 0.3 + bounce;
    this.body.position.z = 0.6 * t;
    this.armL.rotation.z = -1.4 * t;
    this.armR.rotation.z = 1.4 * t;
    this.legL.rotation.z = -0.4 * t;
    this.legR.rotation.z = 0.4 * t;
    this.stars.visible = this.deathT > 0.4;
    this.stars.children.forEach((s, i) => {
      const a = time * 4 + (i / 3) * Math.PI * 2;
      s.position.set(Math.cos(a) * 0.4, 0.55, 1.4 + Math.sin(a) * 0.4);
    });
  }

  private poseVictory(time: number): void {
    const hop = Math.abs(Math.sin(time * 5));
    this.body.position.y = 0.95 + hop * 0.45;
    this.body.rotation.y = Math.sin(time * 2.5) * 0.6;
    this.armL.rotation.z = -2.6 + Math.sin(time * 10) * 0.3;
    this.armR.rotation.z = 2.6 - Math.sin(time * 10) * 0.3;
    this.legL.rotation.x = hop > 0.5 ? -0.4 : 0;
    this.legR.rotation.x = hop > 0.5 ? 0.4 : 0;
    this.head.rotation.x = -0.3;
  }

  private poseDefeat(time: number): void {
    this.body.position.y = 0.5;
    this.legL.rotation.x = -1.4;
    this.legR.rotation.x = -1.4;
    this.torso.rotation.x = 0.35;
    this.head.rotation.x = 0.5;
    this.head.rotation.z = Math.sin(time * 1.5) * 0.15;
    this.armL.rotation.z = -0.2;
    this.armR.rotation.z = 0.2;
    this.stars.visible = true;
    this.stars.children.forEach((s, i) => {
      const a = time * 3 + (i / 3) * Math.PI * 2;
      s.position.set(Math.cos(a) * 0.35, 1.75, Math.sin(a) * 0.35);
    });
  }
}
