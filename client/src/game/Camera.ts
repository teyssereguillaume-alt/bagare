/**
 * Caméra à la première personne : orientation, recul, zoom de visée,
 * secousses, oscillation de marche, et modes « orbite » (menu, mort, résultats).
 */
import * as THREE from 'three';
import { MAX_PITCH } from '@shared/constants/game';
import { portraitZoom } from './viewport';

export class FPSCamera {
  readonly camera: THREE.PerspectiveCamera;
  yaw = 0;
  pitch = 0;
  /** Champ de vision de base choisi par le joueur. */
  baseFov = 85;
  private targetFov = 85;
  private trauma = 0;
  private landDip = 0;
  private bob = 0;
  private recoilVisual = 0;
  private readonly shakeOffset = new THREE.Vector3();
  private orbitAngle = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(85, aspect, 0.05, 400);
    this.camera.rotation.order = 'YXZ';
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    // En portrait, champ vertical élargi pour ne pas écraser l'image (voir viewport.ts).
    this.camera.zoom = portraitZoom(aspect);
    this.camera.updateProjectionMatrix();
  }

  /** Applique un mouvement de souris (en pixels). */
  look(dx: number, dy: number, sensitivity: number, invertY: boolean): void {
    // La sensibilité est réduite proportionnellement au zoom.
    const zoom = this.camera.fov / this.baseFov;
    const k = 0.0022 * sensitivity * zoom;
    this.yaw -= dx * k;
    this.pitch -= dy * k * (invertY ? -1 : 1);
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch));
    const tau = Math.PI * 2;
    this.yaw = ((this.yaw % tau) + tau) % tau;
  }

  /** Recul de l'arme : modifie réellement la visée. */
  kick(amount: number): void {
    this.pitch = Math.min(MAX_PITCH, this.pitch + amount);
    this.yaw += (Math.random() - 0.5) * amount * 0.6;
    this.recoilVisual = Math.min(0.08, this.recoilVisual + amount * 0.5);
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  land(intensity: number): void {
    this.landDip = Math.min(0.25, this.landDip + intensity);
  }

  setZoom(fov: number | null): void {
    this.targetFov = fov ?? this.baseFov;
  }

  /** Mise à jour en mode première personne. */
  updateFirstPerson(dt: number, eye: THREE.Vector3, speed: number, grounded: boolean): void {
    this.camera.fov += (this.targetFov - this.camera.fov) * Math.min(1, dt * 14);
    this.camera.updateProjectionMatrix();
    this.trauma = Math.max(0, this.trauma - dt * 1.8);
    this.landDip = Math.max(0, this.landDip - dt * 1.2);
    this.recoilVisual = Math.max(0, this.recoilVisual - dt * 0.6);
    if (grounded && speed > 0.5) this.bob += dt * (6 + speed);
    const bobY = grounded ? Math.sin(this.bob * 2) * 0.03 * Math.min(1, speed / 6) : 0;
    const s = this.trauma * this.trauma;
    this.shakeOffset.set((Math.random() - 0.5) * s * 0.25, (Math.random() - 0.5) * s * 0.25, 0);
    this.camera.position.set(eye.x, eye.y + bobY - this.landDip * 0.5, eye.z).add(this.shakeOffset);
    this.camera.rotation.set(this.pitch + this.recoilVisual * 0.3 + (Math.random() - 0.5) * s * 0.05, this.yaw, (Math.random() - 0.5) * s * 0.08);
  }

  /** Caméra en orbite autour d'un point (menu, mort, résultats). */
  updateOrbit(dt: number, target: THREE.Vector3, radius: number, height: number, speed: number, fov = 60): void {
    this.orbitAngle += dt * speed;
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4);
    this.camera.updateProjectionMatrix();
    const x = target.x + Math.sin(this.orbitAngle) * radius;
    const z = target.z + Math.cos(this.orbitAngle) * radius;
    this.camera.position.lerp(new THREE.Vector3(x, target.y + height, z), Math.min(1, dt * 3));
    this.camera.lookAt(target);
  }

  /** Caméra fixe regardant une cible (écran de fin). */
  updateShowcase(dt: number, pos: THREE.Vector3, target: THREE.Vector3, fov = 45): void {
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4);
    this.camera.updateProjectionMatrix();
    this.camera.position.lerp(pos, Math.min(1, dt * 3));
    this.camera.lookAt(target);
  }

  setOrbitAngle(a: number): void {
    this.orbitAngle = a;
  }
}
