import type { Vec3 } from '@shared/sim/hitbox';

interface Frame {
  t: number;
  pos: [Vec3, Vec3];
  yaw: [number, number];
}

/**
 * Historique des positions des joueurs, utilisé pour la compensation de
 * latence : le serveur « remonte le temps » jusqu'à l'image vue par le tireur.
 */
export class LagHistory {
  private frames: Frame[] = [];

  constructor(private readonly keepMs = 1000) {}

  record(t: number, a: Vec3, b: Vec3, yaw: [number, number] = [0, 0]): void {
    this.frames.push({ t, pos: [[...a] as Vec3, [...b] as Vec3], yaw: [yaw[0], yaw[1]] });
    const limit = t - this.keepMs;
    while (this.frames.length > 2 && this.frames[0]!.t < limit) this.frames.shift();
  }

  clear(): void {
    this.frames = [];
  }

  /** Position interpolée du joueur `slot` au temps `t`, ou null si inconnue. */
  sample(slot: 0 | 1, t: number): Vec3 | null {
    const f = this.frames;
    if (f.length === 0) return null;
    if (t <= f[0]!.t) return [...f[0]!.pos[slot]] as Vec3;
    const last = f[f.length - 1]!;
    if (t >= last.t) return [...last.pos[slot]] as Vec3;
    for (let i = f.length - 1; i > 0; i--) {
      const a = f[i - 1]!;
      const b = f[i]!;
      if (t >= a.t && t <= b.t) {
        const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
        const pa = a.pos[slot];
        const pb = b.pos[slot];
        return [pa[0] + (pb[0] - pa[0]) * k, pa[1] + (pb[1] - pa[1]) * k, pa[2] + (pb[2] - pa[2]) * k];
      }
    }
    return [...last.pos[slot]] as Vec3;
  }

  /** Lacet du joueur `slot` à l'image la plus proche du temps `t` (silhouette à quatre pattes). */
  sampleYaw(slot: 0 | 1, t: number): number | null {
    const f = this.frames;
    if (f.length === 0) return null;
    let best = f[0]!;
    for (const fr of f) if (Math.abs(fr.t - t) < Math.abs(best.t - t)) best = fr;
    return best.yaw[slot];
  }

  get latestTime(): number {
    return this.frames.length ? this.frames[this.frames.length - 1]!.t : 0;
  }
}
