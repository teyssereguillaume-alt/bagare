/**
 * État réseau côté client : synchronisation d'horloge, tampon d'instantanés
 * et interpolation de l'adversaire et des projectiles.
 */
import { INTERP_DELAY_MS } from '@shared/constants/game';
import type { PlayerSlot, PlayerSnap, ProjectileSnap, RoomStateDTO, Snapshot } from '@shared/types/protocol';

export class NetworkState {
  room: RoomStateDTO | null = null;
  private snapshots: Snapshot[] = [];
  /** Décalage estimé : heure serveur = performance.now() + offset. */
  private offset = 0;
  private offsetReady = false;
  rtt = 0;

  reset(): void {
    this.snapshots = [];
  }

  /** Échantillon de ping : met à jour le décalage d'horloge (lissé). */
  addPingSample(serverTime: number, sentAt: number, receivedAt: number): void {
    const rtt = receivedAt - sentAt;
    const estimate = serverTime + rtt / 2 - receivedAt;
    if (!this.offsetReady) {
      this.offset = estimate;
      this.rtt = rtt;
      this.offsetReady = true;
    } else {
      this.offset += (estimate - this.offset) * 0.15;
      this.rtt += (rtt - this.rtt) * 0.2;
    }
  }

  serverNow(): number {
    return performance.now() + this.offset;
  }

  /** Heure serveur à laquelle l'adversaire est affiché. */
  renderTime(): number {
    return this.serverNow() - INTERP_DELAY_MS;
  }

  pushSnapshot(s: Snapshot): void {
    if (!this.offsetReady) {
      this.offset = s.t - performance.now();
      this.offsetReady = true;
    }
    // Correction douce si l'horloge dérive (instantané « du futur »).
    const now = this.serverNow();
    if (s.t > now + 30) this.offset += (s.t - now) * 0.5;
    this.snapshots.push(s);
    if (this.snapshots.length > 40) this.snapshots.shift();
  }

  get latest(): Snapshot | null {
    return this.snapshots.length ? this.snapshots[this.snapshots.length - 1]! : null;
  }

  private bracket(t: number): [Snapshot, Snapshot, number] | null {
    const s = this.snapshots;
    if (s.length === 0) return null;
    if (s.length === 1 || t <= s[0]!.t) return [s[0]!, s[0]!, 0];
    for (let i = s.length - 1; i > 0; i--) {
      const a = s[i - 1]!;
      const b = s[i]!;
      if (t >= a.t && t <= b.t) return [a, b, (t - a.t) / Math.max(1, b.t - a.t)];
    }
    const last = s[s.length - 1]!;
    return [last, last, 0];
  }

  /** État interpolé d'un joueur au temps de rendu. */
  interpolatePlayer(slot: PlayerSlot, t = this.renderTime()): PlayerSnap | null {
    const br = this.bracket(t);
    if (!br) return null;
    const [a, b, k] = br;
    const pa = a.players.find((p) => p.i === slot);
    const pb = b.players.find((p) => p.i === slot);
    if (!pa || !pb) return pa ?? pb ?? null;
    // Téléportation (nouvelle manche) : pas d'interpolation.
    const jump = Math.hypot(pb.x - pa.x, pb.z - pa.z) > 4;
    if (jump) return k < 0.5 ? pa : pb;
    let dyaw = pb.yaw - pa.yaw;
    if (dyaw > Math.PI) dyaw -= Math.PI * 2;
    if (dyaw < -Math.PI) dyaw += Math.PI * 2;
    return {
      ...pb,
      x: pa.x + (pb.x - pa.x) * k,
      y: pa.y + (pb.y - pa.y) * k,
      z: pa.z + (pb.z - pa.z) * k,
      yaw: pa.yaw + dyaw * k,
      pitch: pa.pitch + (pb.pitch - pa.pitch) * k,
      v: pa.v + (pb.v - pa.v) * k,
      f: k < 0.5 ? pa.f : pb.f,
    };
  }

  /** Projectiles interpolés au temps de rendu. */
  interpolateProjectiles(t = this.renderTime()): ProjectileSnap[] {
    const br = this.bracket(t);
    if (!br) return [];
    const [a, b, k] = br;
    const out: ProjectileSnap[] = [];
    for (const pb of b.pr) {
      const pa = a.pr.find((p) => p.id === pb.id);
      if (!pa) {
        // Projectile apparu dans b : extrapolation arrière
        const dt = ((1 - k) * (b.t - a.t)) / 1000;
        out.push({ ...pb, x: pb.x - pb.vx * dt, y: pb.y - pb.vy * dt, z: pb.z - pb.vz * dt });
        continue;
      }
      out.push({ ...pb, x: pa.x + (pb.x - pa.x) * k, y: pa.y + (pb.y - pa.y) * k, z: pa.z + (pb.z - pa.z) * k });
    }
    return out;
  }
}
