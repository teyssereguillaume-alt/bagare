/**
 * Joueur local (prédiction + réconciliation avec le serveur) et joueur distant
 * (interpolation). La simulation utilise le même code que le serveur.
 */
import * as THREE from 'three';
import { CENTER_TO_FEET, EYE_HEIGHT, SIM_DT } from '@shared/constants/game';
import { eyeHeightFor } from '@shared/constants/hunt';
import { cloneSimState, createSimState, type SimState } from '@shared/sim/state';
import { stepPlayer, type Mover, type StepResult } from '@shared/sim/step';
import { SNAP_FLAG, type InputCmd, type PlayerSnap } from '@shared/types/protocol';
import { CharacterAvatar } from './Characters';

export class LocalPlayer {
  state: SimState = createSimState(0, 1, 0, 0);
  hp = 100;
  private pending: InputCmd[] = [];
  private seq = 0;
  /** Décalage visuel lissé après une correction du serveur. */
  private readonly correction = new THREE.Vector3();
  /** Nombre de corrections significatives (diagnostic). */
  corrections = 0;
  /** Hauteur des yeux affichée (transition douce debout / à quatre pattes). */
  private eyeH = EYE_HEIGHT;

  constructor(private mover: Mover) {}

  /** Change de monde physique (nouvelle arène). */
  setMover(mover: Mover): void {
    this.mover = mover;
    this.pending = [];
  }

  reset(state: SimState): void {
    this.state = cloneSimState(state);
    this.pending = [];
    this.correction.set(0, 0, 0);
  }

  nextSeq(): number {
    return this.seq++;
  }

  /** Simule une entrée localement (prédiction) et la mémorise. */
  predict(cmd: InputCmd): StepResult {
    const res = stepPlayer(this.state, cmd, this.mover, SIM_DT);
    this.pending.push(cmd);
    if (this.pending.length > 240) this.pending.shift();
    return res;
  }

  /**
   * Réconciliation : repart de l'état serveur (autorité) puis rejoue les
   * entrées non encore traitées par le serveur.
   */
  reconcile(server: SimState, ack: number, hp: number): void {
    this.hp = hp;
    const before = new THREE.Vector3(this.state.x, this.state.y, this.state.z);
    this.pending = this.pending.filter((c) => c.s > ack);
    const s = cloneSimState(server);
    for (const c of this.pending) stepPlayer(s, c, this.mover, SIM_DT);
    // Conserver l'orientation locale (la souris ne doit jamais « sauter »).
    s.yaw = this.state.yaw;
    s.pitch = this.state.pitch;
    const err = new THREE.Vector3(s.x, s.y, s.z).sub(before);
    const d = err.length();
    if (d > 3) {
      // Téléportation (nouvelle manche, explosion…) : pas de lissage.
      this.correction.set(0, 0, 0);
    } else if (d > 0.001) {
      // Le rendu continue depuis l'ancienne position et rattrape en douceur.
      this.correction.sub(err);
      if (d > 0.05) this.corrections++;
    }
    this.state = s;
  }

  /** Oubli progressif de l'erreur de correction. */
  update(dt: number): void {
    this.correction.multiplyScalar(Math.max(0, 1 - dt * 12));
    const target = eyeHeightFor(this.state.stance, EYE_HEIGHT);
    this.eyeH += (target - this.eyeH) * Math.min(1, dt * 8);
  }

  eyePosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(
      this.state.x + this.correction.x,
      this.state.y - CENTER_TO_FEET + this.eyeH + this.correction.y,
      this.state.z + this.correction.z,
    );
  }

  feetPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.state.x + this.correction.x, this.state.y - CENTER_TO_FEET + this.correction.y, this.state.z + this.correction.z);
  }

  get pendingCount(): number {
    return this.pending.length;
  }
}

/** Adversaire affiché par interpolation des instantanés serveur. */
export class RemotePlayer {
  readonly avatar: CharacterAvatar;
  snap: PlayerSnap | null = null;
  private stepT = 0;
  lastWeapon = -1;

  constructor(readonly slot: number, outline: boolean) {
    this.avatar = new CharacterAvatar(slot, outline);
  }

  get alive(): boolean {
    return this.snap ? (this.snap.f & SNAP_FLAG.alive) !== 0 : true;
  }

  apply(s: PlayerSnap | null, dt: number, time: number): { footstep: boolean } {
    this.snap = s;
    let footstep = false;
    if (!s) return { footstep };
    this.avatar.root.position.set(s.x, s.y - CENTER_TO_FEET, s.z);
    this.avatar.root.rotation.y = s.yaw;
    const grounded = (s.f & SNAP_FLAG.grounded) !== 0;
    this.avatar.update(
      dt,
      {
        speed: s.v,
        grounded,
        aiming: (s.f & SNAP_FLAG.aiming) !== 0,
        reloading: (s.f & SNAP_FLAG.reloading) !== 0,
        sprinting: (s.f & SNAP_FLAG.sprinting) !== 0,
        pitch: s.pitch,
        alive: (s.f & SNAP_FLAG.alive) !== 0,
        weapon: s.w,
        prone: (s.f & SNAP_FLAG.prone) !== 0,
      },
      time,
    );
    if (grounded && s.v > 1) {
      this.stepT += dt * (s.v / 2.2);
      if (this.stepT > 1) {
        this.stepT = 0;
        footstep = true;
      }
    }
    return { footstep };
  }

  /** Position approximative de la bouche du canon (effets visuels). */
  muzzle(out: THREE.Vector3): THREE.Vector3 {
    const s = this.snap;
    if (!s) return out.set(0, 0, 0);
    const feet = s.y - CENTER_TO_FEET;
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const rx = Math.cos(s.yaw);
    const rz = -Math.sin(s.yaw);
    return out.set(s.x + fx * 0.9 + rx * 0.45, feet + 1.3 + Math.sin(s.pitch) * 0.8, s.z + fz * 0.9 + rz * 0.45);
  }
}
