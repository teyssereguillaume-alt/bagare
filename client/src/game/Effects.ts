/**
 * Effets visuels réutilisables (pools d'objets, aucune allocation en jeu) :
 * particules, traçantes, impacts, explosions, bulles de BD, projectiles.
 */
import * as THREE from 'three';
import { comicTexture, starTexture, toon } from './Materials';
import type { Quality } from './Maps';

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  max: number;
  size: number;
  gravity: number;
  drag: number;
  color: THREE.Color;
}

interface Tracer {
  mesh: THREE.Mesh;
  life: number;
  max: number;
}

interface Burst {
  sphere: THREE.Mesh;
  ring: THREE.Mesh;
  life: number;
  radius: number;
}

interface Popup {
  sprite: THREE.Sprite;
  life: number;
  base: number;
}

export interface ProjectileVisual {
  group: THREE.Group;
  active: boolean;
  smokeT: number;
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpS = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0);

export class Effects {
  readonly group = new THREE.Group();
  private readonly particles: Particle[] = [];
  private readonly instanced: THREE.InstancedMesh;
  private readonly tracers: Tracer[] = [];
  private tracerIdx = 0;
  private readonly bursts: Burst[] = [];
  private burstIdx = 0;
  private readonly popups: Popup[] = [];
  private popupIdx = 0;
  private readonly decals: THREE.Mesh[] = [];
  private decalIdx = 0;
  private readonly flashLight: THREE.PointLight;
  private flashT = 0;
  private readonly flashSprites: { sprite: THREE.Sprite; life: number }[] = [];
  private readonly projectiles: ProjectileVisual[] = [];
  private particleScale = 1;
  private readonly comicTex: Record<string, THREE.Texture> = {};

  constructor(quality: Quality) {
    this.particleScale = quality === 'low' ? 0.4 : quality === 'medium' ? 0.7 : 1;
    const maxParticles = 600;
    const geo = new THREE.IcosahedronGeometry(1, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.instanced = new THREE.InstancedMesh(geo, mat, maxParticles);
    this.instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instanced.count = 0;
    this.instanced.frustumCulled = false;
    for (let i = 0; i < maxParticles; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        max: 1,
        size: 0.1,
        gravity: 0,
        drag: 0,
        color: new THREE.Color(),
      });
      this.instanced.setColorAt(i, new THREE.Color(1, 1, 1));
    }
    this.group.add(this.instanced);

    const tracerGeo = new THREE.CylinderGeometry(0.018, 0.018, 1, 6, 1, true);
    tracerGeo.translate(0, 0.5, 0);
    for (let i = 0; i < 32; i++) {
      const m = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({ color: 0xfff3a0, transparent: true, depthWrite: false }));
      m.visible = false;
      this.group.add(m);
      this.tracers.push({ mesh: m, life: 0, max: 0.08 });
    }

    const sphereGeo = new THREE.SphereGeometry(1, 20, 14);
    const ringGeo = new THREE.RingGeometry(0.85, 1, 32);
    for (let i = 0; i < 6; i++) {
      const sphere = new THREE.Mesh(sphereGeo, new THREE.MeshToonMaterial({ color: 0xffa630, transparent: true, emissive: 0xff6b00, emissiveIntensity: 0.6 }));
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      sphere.visible = ring.visible = false;
      this.group.add(sphere, ring);
      this.bursts.push({ sphere, ring, life: 0, radius: 1 });
    }

    for (const [word, color] of [
      ['POW!', '#ffd23f'],
      ['PAF!', '#22c7b8'],
      ['BOUM!', '#ff6b35'],
      ['TCHAK!', '#ef476f'],
    ] as const) {
      this.comicTex[word] = comicTexture(word, color);
    }
    for (let i = 0; i < 8; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.comicTex['POW!']!, depthTest: false, transparent: true }));
      sprite.visible = false;
      sprite.renderOrder = 10;
      this.group.add(sprite);
      this.popups.push({ sprite, life: 0, base: 1 });
    }

    const decalGeo = new THREE.CircleGeometry(0.07, 8);
    const decalMat = new THREE.MeshBasicMaterial({ color: 0x1d1b3a, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    for (let i = 0; i < (quality === 'low' ? 15 : 50); i++) {
      const d = new THREE.Mesh(decalGeo, decalMat);
      d.visible = false;
      this.group.add(d);
      this.decals.push(d);
    }

    this.flashLight = new THREE.PointLight(0xffc860, 0, 9, 1.5);
    this.group.add(this.flashLight);
    const starMat = new THREE.SpriteMaterial({ map: starTexture(), transparent: true, depthWrite: false });
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Sprite(starMat);
      s.visible = false;
      this.group.add(s);
      this.flashSprites.push({ sprite: s, life: 0 });
    }
  }

  // ------------------------------------------------------------ Particules
  private spawn(pos: THREE.Vector3, vel: THREE.Vector3, life: number, size: number, color: number | THREE.Color, gravity = 9, drag = 1.5): void {
    for (const p of this.particles) {
      if (p.active) continue;
      p.active = true;
      p.pos.copy(pos);
      p.vel.copy(vel);
      p.life = p.max = life;
      p.size = size;
      p.gravity = gravity;
      p.drag = drag;
      if (typeof color === 'number') p.color.setHex(color);
      else p.color.copy(color);
      return;
    }
  }

  private randomDir(out: THREE.Vector3, spread = 1): THREE.Vector3 {
    return out.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize().multiplyScalar(spread);
  }

  /** Impact sur le décor : étincelles + poussière + trou. */
  impact(point: THREE.Vector3, normal: THREE.Vector3 | null, color = 0xfff3a0): void {
    const n = Math.round(6 * this.particleScale) + 1;
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      this.randomDir(v, 3 + Math.random() * 3);
      if (normal) v.add(normal.clone().multiplyScalar(3));
      this.spawn(point, v, 0.25 + Math.random() * 0.2, 0.035, color, 12, 2);
    }
    for (let i = 0; i < Math.round(3 * this.particleScale); i++) {
      this.randomDir(v, 0.6);
      if (normal) v.add(normal.clone().multiplyScalar(0.8));
      this.spawn(point, v, 0.5 + Math.random() * 0.3, 0.09, 0xd8d2c4, -0.5, 3);
    }
    if (normal) {
      const d = this.decals[this.decalIdx++ % this.decals.length]!;
      d.position.copy(point).addScaledVector(normal, 0.01);
      d.lookAt(point.clone().add(normal));
      d.visible = true;
    }
  }

  /** Impact sur un joueur : confettis colorés + bulle de BD. */
  playerHit(point: THREE.Vector3, headshot: boolean): void {
    const colors = [0xef476f, 0xffd23f, 0x06d6a0, 0x118ab2, 0xffffff];
    const v = new THREE.Vector3();
    const n = Math.round((headshot ? 22 : 12) * this.particleScale) + 2;
    for (let i = 0; i < n; i++) {
      this.randomDir(v, 2 + Math.random() * 4);
      v.y += 2;
      this.spawn(point, v, 0.5 + Math.random() * 0.4, 0.05, colors[i % colors.length]!, 12, 1);
    }
    this.popup(point, headshot ? 'TCHAK!' : Math.random() < 0.5 ? 'POW!' : 'PAF!', headshot ? 1.1 : 0.8);
  }

  popup(point: THREE.Vector3, word: string, scale = 1): void {
    const p = this.popups[this.popupIdx++ % this.popups.length]!;
    p.sprite.material.map = this.comicTex[word] ?? this.comicTex['POW!']!;
    p.sprite.position.copy(point).add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.4, (Math.random() - 0.5) * 0.4));
    p.base = scale;
    p.life = 0.6;
    p.sprite.visible = true;
  }

  /** Explosion du lance-projectiles. */
  explosion(pos: THREE.Vector3, radius: number): void {
    const b = this.bursts[this.burstIdx++ % this.bursts.length]!;
    b.sphere.position.copy(pos);
    b.ring.position.copy(pos);
    b.radius = radius;
    b.life = 0.55;
    b.sphere.visible = b.ring.visible = true;
    this.tintBurst(b, 0xffa630, 0xff6b00);
    const v = new THREE.Vector3();
    const n = Math.round(40 * this.particleScale) + 6;
    for (let i = 0; i < n; i++) {
      this.randomDir(v, 4 + Math.random() * 8);
      v.y = Math.abs(v.y) + 2;
      this.spawn(pos, v, 0.6 + Math.random() * 0.6, 0.08 + Math.random() * 0.08, i % 3 === 0 ? 0xffd23f : i % 3 === 1 ? 0xff6b35 : 0x3d405b, 10, 1.2);
    }
    for (let i = 0; i < Math.round(12 * this.particleScale); i++) {
      this.randomDir(v, 1.2);
      v.y = Math.abs(v.y) + 0.8;
      this.spawn(pos, v, 1.2 + Math.random() * 0.6, 0.35 + Math.random() * 0.2, 0x8d99ae, -0.8, 1.5);
    }
    this.popup(pos.clone().add(new THREE.Vector3(0, 0.6, 0)), 'BOUM!', 1.8);
    this.lightFlash(pos, 4, 0.18);
  }

  private tintBurst(b: Burst, color: number, emissive: number): void {
    const m = b.sphere.material as THREE.MeshToonMaterial;
    m.color.setHex(color);
    m.emissive.setHex(emissive);
  }

  /** Cache-cache : éclair blanc de la flashbang (pas de dégâts). */
  flashBang(pos: THREE.Vector3): void {
    const b = this.bursts[this.burstIdx++ % this.bursts.length]!;
    b.sphere.position.copy(pos);
    b.ring.position.copy(pos);
    b.radius = 2.4;
    b.life = 0.55;
    b.sphere.visible = b.ring.visible = true;
    this.tintBurst(b, 0xffffff, 0xffffff);
    const v = new THREE.Vector3();
    const n = Math.round(30 * this.particleScale) + 6;
    for (let i = 0; i < n; i++) {
      this.randomDir(v, 5 + Math.random() * 6);
      this.spawn(pos, v, 0.3 + Math.random() * 0.3, 0.06 + Math.random() * 0.05, 0xffffff, 0, 2);
    }
    this.popup(pos.clone().add(new THREE.Vector3(0, 0.6, 0)), 'FLASH!', 1.6);
    this.lightFlash(pos, 9, 0.35);
  }

  /** Traçante entre deux points. */
  tracer(from: THREE.Vector3, to: THREE.Vector3, color = 0xfff3a0, width = 1): void {
    const t = this.tracers[this.tracerIdx++ % this.tracers.length]!;
    const dir = tmpS.copy(to).sub(from);
    const len = dir.length();
    if (len < 0.01) return;
    t.mesh.position.copy(from);
    t.mesh.quaternion.setFromUnitVectors(up, dir.normalize());
    t.mesh.scale.set(width, len, width);
    (t.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    t.max = 0.07 + len * 0.002;
    t.life = t.max;
    t.mesh.visible = true;
  }

  /** Éclair de bouche dans le monde (adversaire). */
  muzzleFlash(pos: THREE.Vector3, size = 0.5): void {
    const f = this.flashSprites.find((s) => s.life <= 0) ?? this.flashSprites[0]!;
    f.sprite.position.copy(pos);
    f.sprite.scale.setScalar(size * (0.8 + Math.random() * 0.4));
    f.sprite.material.rotation = Math.random() * Math.PI;
    f.sprite.visible = true;
    f.life = 0.05;
    this.lightFlash(pos, 2.5, 0.06);
  }

  lightFlash(pos: THREE.Vector3, intensity: number, dur: number): void {
    this.flashLight.position.copy(pos);
    this.flashLight.intensity = intensity * 6;
    this.flashT = dur;
  }

  /** Nuage coloré (disparition du Camouflage, Blindage…). */
  puff(pos: THREE.Vector3, color: number, count = 26, speed = 2.5): void {
    const n = Math.max(6, Math.round(count * this.particleScale));
    for (let i = 0; i < n; i++) {
      const v = this.randomDir(new THREE.Vector3(), speed * (0.4 + Math.random() * 0.6));
      v.y = Math.abs(v.y) * 0.8 + 0.5;
      const p = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.6, Math.random() * 1.6, (Math.random() - 0.5) * 0.6));
      this.spawn(p, v, 0.5 + Math.random() * 0.4, 0.12 + Math.random() * 0.1, color, -1, 3);
    }
  }

  /** Particules vertes qui montent (soin). */
  heal(pos: THREE.Vector3): void {
    const n = Math.max(6, Math.round(20 * this.particleScale));
    for (let i = 0; i < n; i++) {
      const p = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.9, Math.random() * 0.6, (Math.random() - 0.5) * 0.9));
      this.spawn(p, new THREE.Vector3(0, 1.8 + Math.random(), 0), 0.8, 0.09, i % 3 ? 0x5bd13a : 0xffffff, -0.5, 1);
    }
  }

  /** Traînée de fumée d'un projectile. */
  smoke(pos: THREE.Vector3): void {
    const v = this.randomDir(new THREE.Vector3(), 0.3);
    this.spawn(pos, v, 0.5, 0.12, 0xe0e0e0, -0.5, 2);
    if (Math.random() < 0.5) this.spawn(pos, v.multiplyScalar(2), 0.15, 0.07, 0xffa630, 0, 2);
  }

  // ------------------------------------------------------------ Projectiles
  acquireProjectile(): ProjectileVisual {
    let p = this.projectiles.find((x) => !x.active);
    if (!p) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.35, 10), toon(0xffffff));
      body.rotation.x = Math.PI / 2;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.15, 10), toon(0xef476f));
      tip.rotation.x = -Math.PI / 2;
      tip.position.z = -0.25;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.02, 0.1), toon(0x5bd13a));
      fin.position.z = 0.15;
      const fin2 = fin.clone();
      fin2.rotation.z = Math.PI / 2;
      g.add(body, tip, fin, fin2);
      this.group.add(g);
      p = { group: g, active: false, smokeT: 0 };
      this.projectiles.push(p);
    }
    p.active = true;
    p.group.visible = true;
    return p;
  }

  releaseProjectile(p: ProjectileVisual): void {
    p.active = false;
    p.group.visible = false;
  }

  // ------------------------------------------------------------ Mise à jour
  update(dt: number, camera: THREE.Camera): void {
    let count = 0;
    for (const p of this.particles) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      const k = p.life / p.max;
      const s = p.size * (0.4 + 0.6 * k);
      tmpQ.identity();
      tmpM.compose(p.pos, tmpQ, tmpS.set(s, s, s));
      this.instanced.setMatrixAt(count, tmpM);
      this.instanced.setColorAt(count, p.color);
      count++;
    }
    this.instanced.count = count;
    this.instanced.instanceMatrix.needsUpdate = true;
    if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;

    for (const t of this.tracers) {
      if (!t.mesh.visible) continue;
      t.life -= dt;
      if (t.life <= 0) t.mesh.visible = false;
      else (t.mesh.material as THREE.MeshBasicMaterial).opacity = t.life / t.max;
    }
    for (const b of this.bursts) {
      if (!b.sphere.visible) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.sphere.visible = b.ring.visible = false;
        continue;
      }
      const k = 1 - b.life / 0.55;
      const r = b.radius * (0.3 + 0.7 * Math.min(1, k * 2.5));
      b.sphere.scale.setScalar(r * (1 - k * 0.3));
      (b.sphere.material as THREE.MeshToonMaterial).opacity = 1 - k;
      b.ring.scale.setScalar(b.radius * (0.4 + k * 1.4));
      (b.ring.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.8;
    }
    for (const p of this.popups) {
      if (!p.sprite.visible) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        continue;
      }
      const k = 1 - p.life / 0.6;
      const pop = k < 0.2 ? k / 0.2 : 1;
      p.sprite.scale.set(1.5 * p.base * pop, 0.94 * p.base * pop, 1);
      p.sprite.position.y += dt * 0.6;
      p.sprite.material.opacity = k > 0.7 ? (1 - k) / 0.3 : 1;
    }
    for (const f of this.flashSprites) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) f.sprite.visible = false;
    }
    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashT <= 0) this.flashLight.intensity = 0;
    }
    void camera;
  }

  /** Efface tous les effets (changement de manche). */
  clear(): void {
    for (const p of this.particles) p.active = false;
    for (const t of this.tracers) t.mesh.visible = false;
    for (const b of this.bursts) b.sphere.visible = b.ring.visible = false;
    for (const p of this.popups) p.sprite.visible = false;
    for (const d of this.decals) d.visible = false;
    for (const p of this.projectiles) this.releaseProjectile(p);
    this.instanced.count = 0;
  }
}
