/**
 * Simulation autoritaire d'une arène pour une salle : déplacements, tirs,
 * projectiles, dégâts. Ne gère pas les manches (voir rooms/Room.ts).
 */
import {
  CENTER_TO_FEET,
  LAG_COMP_MAX_MS,
  MAX_HEALTH,
  MAX_HORIZONTAL_SPEED,
  SIM_DT,
} from '@shared/constants/game';
import { WEAPONS } from '@shared/constants/weapons';
import type { MapDef } from '@shared/maps/types';
import { rayPlayer, type Vec3 } from '@shared/sim/hitbox';
import { PhysicsWorld } from '@shared/sim/physicsWorld';
import { refillAmmo } from '@shared/sim/state';
import { aimDirection, stepPlayer } from '@shared/sim/step';
import {
  SNAP_FLAG,
  type ExplosionEvent,
  type InputCmd,
  type PlayerSlot,
  type PlayerSnap,
  type ProjectileSnap,
  type ShotEvent,
  type Snapshot,
} from '@shared/types/protocol';
import { shotRandom } from '@shared/sim/spread';
import { eyePosition, explosionDamage, resolveHitscan } from './Combat';
import { LagHistory } from './LagHistory';
import { ServerPlayer } from './ServerPlayer';

export interface DamageInfo {
  attacker: PlayerSlot | null;
  victim: PlayerSlot;
  damage: number;
  headshot: boolean;
  weapon: number;
  from: Vec3;
  at: Vec3;
}

export interface ArenaEvents {
  shot(ev: ShotEvent): void;
  damage(info: DamageInfo, killed: boolean): void;
  explosion(ev: ExplosionEvent): void;
}

interface Projectile {
  id: number;
  owner: PlayerSlot;
  pos: Vec3;
  vel: Vec3;
  age: number;
  weapon: number;
}

const OTHER: Record<PlayerSlot, PlayerSlot> = { 0: 1, 1: 0 };

export class Arena {
  readonly physics: PhysicsWorld;
  readonly players: [ServerPlayer, ServerPlayer] = [new ServerPlayer(0), new ServerPlayer(1)];
  readonly history = new LagHistory();
  private projectiles: Projectile[] = [];
  private nextProjectileId = 1;
  /** Mort subite : toute touche est fatale. */
  oneHitKill = false;
  /** Les dégâts sont-ils actifs (désactivés entre les manches). */
  damageEnabled = false;
  /** Tirage imposé (tests) ; sinon dispersion déterministe partagée avec le client. */
  private rand: (() => number) | null = null;

  constructor(
    readonly map: MapDef,
    private readonly events: ArenaEvents,
  ) {
    this.physics = new PhysicsWorld(map);
  }

  /** Permet des tests déterministes. */
  setRandom(fn: () => number): void {
    this.rand = fn;
  }

  /** Place les joueurs pour une nouvelle manche. */
  resetForRound(pairIndex: number, swapSides: boolean): void {
    const pair = this.map.spawns[pairIndex % this.map.spawns.length]!;
    const spots = swapSides ? [pair.b, pair.a] : [pair.a, pair.b];
    for (const p of this.players) {
      const sp = spots[p.slot]!;
      const s = p.sim;
      s.x = sp.pos[0];
      s.y = sp.pos[1];
      s.z = sp.pos[2];
      s.vx = s.vy = s.vz = 0;
      s.yaw = sp.yaw;
      s.pitch = 0;
      s.alive = true;
      s.frozen = true;
      s.aiming = false;
      s.sprinting = false;
      s.grounded = false;
      s.weapon = 1;
      refillAmmo(s);
      p.hp = MAX_HEALTH;
    }
    this.projectiles = [];
    this.history.clear();
    this.oneHitKill = false;
  }

  setFrozen(frozen: boolean): void {
    for (const p of this.players) p.sim.frozen = frozen;
  }

  queueInputs(slot: PlayerSlot, cmds: InputCmd[]): void {
    this.players[slot].enqueue(cmds);
  }

  /** Avance la simulation d'un tick serveur. Renvoie les joueurs morts pendant ce tick. */
  tick(nowMs: number, elapsedMs: number): PlayerSlot[] {
    const [a, b] = this.players;
    a.refill(elapsedMs);
    b.refill(elapsedMs);
    // Traitement alterné des entrées pour l'équité.
    for (let guard = 0; guard < 200; guard++) {
      const ia = a.next();
      if (ia) this.processInput(a, ia, nowMs);
      const ib = b.next();
      if (ib) this.processInput(b, ib, nowMs);
      if (!ia && !ib) break;
    }
    this.updateProjectiles(elapsedMs / 1000, nowMs);

    const dead: PlayerSlot[] = [];
    for (const p of this.players) {
      if (p.sim.alive && p.hp <= 0) {
        p.sim.alive = false;
        p.sim.aiming = false;
        dead.push(p.slot);
      }
      // Hors limites : élimination.
      if (p.sim.alive && p.sim.y < this.map.killY) {
        p.hp = 0;
        p.sim.alive = false;
        dead.push(p.slot);
        this.events.damage(
          { attacker: null, victim: p.slot, damage: MAX_HEALTH, headshot: false, weapon: 0, from: [p.sim.x, p.sim.y, p.sim.z], at: [p.sim.x, p.sim.y, p.sim.z] },
          true,
        );
      }
    }
    this.history.record(nowMs, this.pos(0), this.pos(1));
    return dead;
  }

  private pos(slot: PlayerSlot): Vec3 {
    const s = this.players[slot].sim;
    return [s.x, s.y, s.z];
  }

  private processInput(p: ServerPlayer, cmd: InputCmd, nowMs: number): void {
    const before = { x: p.sim.x, z: p.sim.z };
    const res = stepPlayer(p.sim, cmd, this.physics.mover, SIM_DT);
    p.lastProcessedSeq = cmd.s;
    // Garde-fou : la simulation serveur ne doit jamais dépasser la vitesse maximale
    // (hors explosions qui projettent le joueur).
    const moved = Math.hypot(p.sim.x - before.x, p.sim.z - before.z);
    const limit = Math.max(MAX_HORIZONTAL_SPEED, Math.hypot(p.sim.vx, p.sim.vz)) * SIM_DT + 0.05;
    if (moved > limit + 0.5) {
      p.sim.x = before.x;
      p.sim.z = before.z;
    }
    if (res.fired) this.fire(p, res.weapon, cmd.s, cmd.rt, nowMs);
  }

  private fire(p: ServerPlayer, weaponSlot: number, inputSeq: number, renderTime: number | undefined, nowMs: number): void {
    const weapon = WEAPONS[weaponSlot]!;
    if (weapon.kind === 'projectile' && weapon.projectile) {
      const dir = aimDirection(p.sim.yaw, p.sim.pitch) as Vec3;
      const eye = eyePosition(p.sim);
      // Point de départ légèrement devant les yeux, sans traverser un mur proche.
      const wall = this.physics.raycast(eye, dir, 0.8);
      const startDist = wall ? Math.max(0, wall.dist - 0.25) : 0.7;
      this.projectiles.push({
        id: this.nextProjectileId++,
        owner: p.slot,
        pos: [eye[0] + dir[0] * startDist, eye[1] + dir[1] * startDist, eye[2] + dir[2] * startDist],
        vel: [dir[0] * weapon.projectile.speed, dir[1] * weapon.projectile.speed, dir[2] * weapon.projectile.speed],
        age: 0,
        weapon: weaponSlot,
      });
      // Signale le tir à l'adversaire (son, éclair) ; le projectile suit dans les instantanés.
      this.events.shot({ shooter: p.slot, weapon: weaponSlot, origin: eye, ends: [], hits: [] });
      return;
    }
    const targetSlot = OTHER[p.slot];
    const target = this.players[targetSlot];
    let targetPos: Vec3 | null = null;
    if (target.sim.alive && this.damageEnabled) {
      const latest = this.history.latestTime;
      const rt =
        renderTime !== undefined && Number.isFinite(renderTime)
          ? Math.max(nowMs - LAG_COMP_MAX_MS, Math.min(nowMs, renderTime))
          : nowMs;
      targetPos = rt < latest ? this.history.sample(targetSlot, rt) : this.pos(targetSlot);
    }
    const r = resolveHitscan(this.physics, p.sim, weapon, targetPos, this.rand ?? shotRandom(inputSeq));
    this.events.shot({
      shooter: p.slot,
      weapon: weaponSlot,
      origin: r.origin,
      ends: r.pellets.map((x) => x.end),
      hits: r.pellets.map((x) => x.hit),
    });
    if (r.totalDamage > 0 && r.hitPoint) {
      this.applyDamage({
        attacker: p.slot,
        victim: targetSlot,
        damage: r.totalDamage,
        headshot: r.headshot,
        weapon: weaponSlot,
        from: r.origin,
        at: r.hitPoint,
      });
    }
  }

  private applyDamage(info: DamageInfo): void {
    const victim = this.players[info.victim];
    if (!this.damageEnabled || !victim.sim.alive || victim.hp <= 0) return;
    const dmg = this.oneHitKill ? victim.hp : Math.min(victim.hp, info.damage);
    if (dmg <= 0) return;
    victim.hp -= dmg;
    this.events.damage({ ...info, damage: dmg }, victim.hp <= 0);
  }

  private updateProjectiles(dt: number, nowMs: number): void {
    if (this.projectiles.length === 0) return;
    const survivors: Projectile[] = [];
    for (const pr of this.projectiles) {
      const cfg = WEAPONS[pr.weapon]!.projectile!;
      // Sous-pas pour la précision des collisions.
      const steps = 2;
      const h = dt / steps;
      let exploded = false;
      for (let i = 0; i < steps && !exploded; i++) {
        pr.vel[1] -= cfg.gravity * h;
        const dx = pr.vel[0] * h;
        const dy = pr.vel[1] * h;
        const dz = pr.vel[2] * h;
        const len = Math.hypot(dx, dy, dz);
        const dir: Vec3 = [dx / len, dy / len, dz / len];
        const wall = this.physics.raycast(pr.pos, dir, len + cfg.radius);
        let hitDist = wall ? Math.max(0, wall.dist - cfg.radius) : Infinity;
        let direct: PlayerSlot | null = null;
        for (const pl of this.players) {
          if (!pl.sim.alive) continue;
          if (pl.slot === pr.owner && pr.age < 0.25) continue;
          const ph = rayPlayer(pr.pos, dir, len, this.pos(pl.slot), cfg.radius);
          if (ph && ph.dist < hitDist) {
            hitDist = ph.dist;
            direct = pl.slot;
          }
        }
        if (hitDist <= len) {
          const at: Vec3 = [pr.pos[0] + dir[0] * hitDist, pr.pos[1] + dir[1] * hitDist, pr.pos[2] + dir[2] * hitDist];
          this.explode(pr, at, direct);
          exploded = true;
        } else {
          pr.pos[0] += dx;
          pr.pos[1] += dy;
          pr.pos[2] += dz;
          pr.age += h;
        }
      }
      if (!exploded && pr.age >= cfg.lifetime) {
        this.explode(pr, [...pr.pos] as Vec3, null);
        exploded = true;
      }
      if (!exploded) survivors.push(pr);
    }
    this.projectiles = survivors;
    void nowMs;
  }

  private explode(pr: Projectile, at: Vec3, direct: PlayerSlot | null): void {
    const cfg = WEAPONS[pr.weapon]!.projectile!;
    // Recule légèrement le centre pour éviter qu'il soit dans le mur.
    const sp = Math.hypot(pr.vel[0], pr.vel[1], pr.vel[2]) || 1;
    const center: Vec3 = [at[0] - (pr.vel[0] / sp) * 0.15, at[1] - (pr.vel[1] / sp) * 0.15, at[2] - (pr.vel[2] / sp) * 0.15];
    this.events.explosion({ owner: pr.owner, projectileId: pr.id, pos: center, radius: cfg.splashRadius });
    const shooterEye = eyePosition(this.players[pr.owner].sim);
    for (const pl of this.players) {
      if (!pl.sim.alive) continue;
      const ppos = this.pos(pl.slot);
      const e = explosionDamage(this.physics, center, ppos, cfg.splashRadius, cfg.splashDamage);
      let dmg = e.damage;
      if (direct === pl.slot) dmg += cfg.directDamage;
      if (pl.slot === pr.owner) dmg = Math.round(dmg * cfg.selfDamageFactor);
      // Souffle de l'explosion (permet les « sauts propulsés »).
      if (e.damage > 0 || direct === pl.slot) {
        const kx = ppos[0] - center[0];
        const ky = ppos[1] - CENTER_TO_FEET * 0.5 - center[1];
        const kz = ppos[2] - center[2];
        const kl = Math.hypot(kx, ky, kz) || 1;
        const force = 9 * Math.max(0.2, 1 - e.dist / cfg.splashRadius);
        pl.sim.vx += (kx / kl) * force;
        pl.sim.vy = Math.max(pl.sim.vy, 0) + Math.max(2.5, (ky / kl) * force + 3);
        pl.sim.vz += (kz / kl) * force;
        pl.sim.grounded = false;
      }
      if (dmg > 0) {
        this.applyDamage({
          attacker: pl.slot === pr.owner ? null : pr.owner,
          victim: pl.slot,
          damage: dmg,
          headshot: false,
          weapon: pr.weapon,
          from: pl.slot === pr.owner ? center : shooterEye,
          at: [ppos[0], ppos[1] + 0.3, ppos[2]],
        });
      }
    }
  }

  snapshot(forSlot: PlayerSlot | null, nowMs: number): Snapshot {
    const players: PlayerSnap[] = this.players.map((p) => {
      const s = p.sim;
      let f = 0;
      if (s.alive) f |= SNAP_FLAG.alive;
      if (s.grounded) f |= SNAP_FLAG.grounded;
      if (s.aiming) f |= SNAP_FLAG.aiming;
      if (s.reload > 0) f |= SNAP_FLAG.reloading;
      if (s.sprinting) f |= SNAP_FLAG.sprinting;
      if (s.switchT > 0) f |= SNAP_FLAG.switching;
      return {
        i: p.slot,
        x: s.x,
        y: s.y,
        z: s.z,
        yaw: s.yaw,
        pitch: s.pitch,
        hp: p.hp,
        w: s.weapon,
        f,
        v: Math.hypot(s.vx, s.vz),
      };
    });
    const pr: ProjectileSnap[] = this.projectiles.map((p) => ({
      id: p.id,
      o: p.owner,
      x: p.pos[0],
      y: p.pos[1],
      z: p.pos[2],
      vx: p.vel[0],
      vy: p.vel[1],
      vz: p.vel[2],
    }));
    const me = forSlot === null ? null : this.players[forSlot];
    return {
      t: nowMs,
      players,
      pr,
      me: me ? { ...me.sim, mag: me.sim.mag.slice(), reserve: me.sim.reserve.slice() } : null,
      ack: me ? me.lastProcessedSeq : -1,
      hp: me ? me.hp : 0,
    };
  }

  dispose(): void {
    this.physics.dispose();
  }
}
