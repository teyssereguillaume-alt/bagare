/**
 * Pas de simulation d'un joueur : déplacement (via Rapier) et état de l'arme.
 * Cette fonction est exécutée À L'IDENTIQUE sur le client (prédiction) et sur
 * le serveur (autorité). Elle doit rester déterministe.
 */
import {
  AIM_SPEED,
  AIR_ACCEL,
  GRAVITY,
  GROUND_ACCEL,
  GROUND_DECEL,
  JUMP_VELOCITY,
  MAX_FALL_SPEED,
  MAX_PITCH,
  SPRINT_SPEED,
  WALK_SPEED,
} from '../constants/game';
import { HUNT, STANCE } from '../constants/hunt';
import { KNIFE, KNIFE_WEAPON } from '../constants/knife';
import { NO_WEAPON } from '../constants/trapper';
import { WEAPONS, WEAPON_COUNT, fireInterval } from '../constants/weapons';
import { KEY, type InputCmd } from '../types/protocol';
import type { SimState } from './state';

/** Déplace la capsule du joueur et renvoie sa nouvelle position. */
export interface Mover {
  move(
    from: { x: number; y: number; z: number },
    delta: { x: number; y: number; z: number },
  ): { x: number; y: number; z: number; grounded: boolean };
}

export interface StepResult {
  fired: boolean;
  /** Coup de couteau porté pendant ce pas (mode Corps à corps). */
  slashed: boolean;
  weapon: number;
  reloadStarted: boolean;
  reloadFinished: boolean;
  jumped: boolean;
  landed: boolean;
}

const TWO_PI = Math.PI * 2;

export function sanitizeAngles(yaw: number, pitch: number): { yaw: number; pitch: number } {
  let y = Number.isFinite(yaw) ? yaw % TWO_PI : 0;
  if (y < 0) y += TWO_PI;
  const p = Number.isFinite(pitch) ? Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)) : 0;
  return { yaw: y, pitch: p };
}

export function stepPlayer(s: SimState, input: InputCmd, mover: Mover, dt: number): StepResult {
  const res: StepResult = {
    fired: false,
    slashed: false,
    weapon: s.weapon,
    reloadStarted: false,
    reloadFinished: false,
    jumped: false,
    landed: false,
  };
  const k = input.k | 0;
  const angles = sanitizeAngles(input.y, input.p);
  if (s.alive) {
    s.yaw = angles.yaw;
    s.pitch = angles.pitch;
  }
  const active = s.alive && !s.frozen;

  // ---------------------------------------------------------------- Déplacement
  let fwd = 0;
  let right = 0;
  if (active) {
    if (k & KEY.forward) fwd += 1;
    if (k & KEY.back) fwd -= 1;
    if (k & KEY.right) right += 1;
    if (k & KEY.left) right -= 1;
  }
  const sin = Math.sin(s.yaw);
  const cos = Math.cos(s.yaw);
  // Avant = (-sin, -cos), droite = (cos, -sin) dans le plan XZ.
  let wx = -sin * fwd + cos * right;
  let wz = -cos * fwd - sin * right;
  const wlen = Math.hypot(wx, wz);
  if (wlen > 0) {
    wx /= wlen;
    wz /= wlen;
  }
  const weapon = WEAPONS[s.weapon]!;
  // Mode Chasse : à quatre pattes, on rampe sans viser ni tirer ; le chasseur ne court ni ne saute.
  const prone = s.stance === STANCE.prone;
  const restricted = prone || s.stance === STANCE.hunter;
  // Cache-cache : le joueur déguisé se déplace librement mais n'a pas d'arme.
  // Piégeur : pas d'arme non plus, et il court dès qu'il avance.
  const trapper = s.lockedWeapon === NO_WEAPON;
  // Corps à corps : couteau en main, aucune arme à feu (ni visée, ni rechargement).
  const knife = s.lockedWeapon === KNIFE_WEAPON;
  // Bedwars : en mode construction, le tir pose un bloc (géré par le serveur), pas de balle.
  const building = (k & KEY.build) !== 0;
  const unarmed = prone || s.stance === STANCE.prop || trapper || knife || building;
  s.aiming = active && !unarmed && (k & KEY.aim) !== 0 && s.switchT <= 0;
  s.sprinting = active && !restricted && ((k & KEY.sprint) !== 0 || trapper) && fwd > 0 && !s.aiming;
  let maxSpeed = s.sprinting ? SPRINT_SPEED : WALK_SPEED;
  if (s.aiming) maxSpeed = AIM_SPEED * weapon.aimMoveFactor;
  if (prone) maxSpeed = HUNT.crawlSpeed;
  else if (restricted) maxSpeed = Math.min(maxSpeed, HUNT.hunterSpeed);
  const tx = wx * maxSpeed;
  const tz = wz * maxSpeed;
  const accel = s.grounded ? (wlen > 0 ? GROUND_ACCEL : GROUND_DECEL) : AIR_ACCEL;
  const dvx = tx - s.vx;
  const dvz = tz - s.vz;
  const dlen = Math.hypot(dvx, dvz);
  const maxDv = accel * dt;
  if (!s.grounded && wlen === 0) {
    // En l'air sans intention de mouvement : l'élan est conservé.
  } else if (dlen <= maxDv || dlen === 0) {
    s.vx = tx;
    s.vz = tz;
  } else {
    s.vx += (dvx / dlen) * maxDv;
    s.vz += (dvz / dlen) * maxDv;
  }
  const jumpPressed = active && !restricted && (k & KEY.jump) !== 0;
  if (jumpPressed && !s.jumpHeld && s.grounded) {
    s.vy = JUMP_VELOCITY;
    s.grounded = false;
    res.jumped = true;
  }
  s.jumpHeld = jumpPressed;

  s.vy = Math.max(-MAX_FALL_SPEED, s.vy - GRAVITY * dt);

  const desired = { x: s.vx * dt, y: s.vy * dt, z: s.vz * dt };
  const wasGrounded = s.grounded;
  const out = mover.move({ x: s.x, y: s.y, z: s.z }, desired);
  const ax = out.x - s.x;
  const ay = out.y - s.y;
  const az = out.z - s.z;
  s.x = out.x;
  s.y = out.y;
  s.z = out.z;
  // Collision horizontale : la vitesse ne doit pas s'accumuler contre un mur.
  // En montée sur une rampe, le déplacement horizontal est seulement raccourci
  // (même direction, gain d'altitude) : ce n'est pas un mur, la vitesse est
  // conservée (sinon elle s'effondrerait image après image).
  const desiredH = Math.hypot(desired.x, desired.z);
  const actualH = Math.hypot(ax, az);
  const climbing =
    out.grounded && actualH > desiredH * 0.3 && ay > actualH * 0.15 && (ax * desired.x + az * desired.z) / (actualH * desiredH) > 0.97;
  if (desiredH > 1e-6 && actualH < desiredH * 0.98 && !climbing) {
    s.vx = ax / dt;
    s.vz = az / dt;
  }
  // Plafond.
  if (s.vy > 0 && ay < desired.y * 0.5) s.vy = 0;
  s.grounded = out.grounded;
  if (s.grounded && s.vy < 0) s.vy = 0;
  if (s.grounded && !wasGrounded) res.landed = true;

  // ---------------------------------------------------------------- Arme
  if (s.cooldown > 0) s.cooldown = Math.max(0, s.cooldown - dt);
  if (s.switchT > 0) s.switchT = Math.max(0, s.switchT - dt);
  if (s.reload > 0) {
    s.reload -= dt;
    if (s.reload <= 0) {
      s.reload = 0;
      const w = WEAPONS[s.weapon]!;
      const take = Math.min(w.magSize - s.mag[s.weapon]!, s.reserve[s.weapon]!);
      s.mag[s.weapon] = s.mag[s.weapon]! + take;
      s.reserve[s.weapon] = s.reserve[s.weapon]! - take;
      res.reloadFinished = true;
    }
  }

  const firePressed = (k & KEY.fire) !== 0;
  if (active && !unarmed) {
    // Arme imposée par le mode (course aux armes, duel de snipers) : le choix du joueur est ignoré.
    const wanted = s.lockedWeapon >= 0 ? s.lockedWeapon : input.w | 0;
    // Bedwars : seulement les armes achetées.
    if (wanted >= 0 && wanted < WEAPON_COUNT && wanted !== s.weapon && (s.owned & (1 << wanted)) !== 0) {
      s.weapon = wanted;
      s.switchT = WEAPONS[wanted]!.switchTime;
      s.reload = 0;
      s.cooldown = 0;
      s.aiming = false;
    }
    const w = WEAPONS[s.weapon]!;
    const mag = s.mag[s.weapon]!;
    const reserve = s.reserve[s.weapon]!;
    if ((k & KEY.reload) !== 0 && s.reload <= 0 && s.switchT <= 0 && mag < w.magSize && reserve > 0) {
      s.reload = w.reloadTime;
      res.reloadStarted = true;
    }
    if (firePressed && s.cooldown <= 0 && s.switchT <= 0 && s.reload <= 0 && (w.automatic || !s.trigger)) {
      if (mag > 0) {
        s.mag[s.weapon] = mag - 1;
        s.cooldown = fireInterval(w);
        res.fired = true;
        s.sprinting = false;
      } else if (reserve > 0) {
        s.reload = w.reloadTime;
        res.reloadStarted = true;
      }
    }
  }
  if (active && knife && firePressed && s.cooldown <= 0) {
    s.cooldown = KNIFE.cooldown;
    s.sprinting = false;
    res.slashed = true;
  }
  s.trigger = firePressed;
  res.weapon = s.weapon;
  return res;
}

/** Direction de visée unitaire à partir du lacet et du tangage. */
export function aimDirection(yaw: number, pitch: number): [number, number, number] {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}
