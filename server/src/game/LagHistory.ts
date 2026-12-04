import type { Vec3 } from '@shared/sim/hitbox';

interface Frame {
  t: number;
  /** Position et lacet de chaque emplacement (index = emplacement). */
  pos: Vec3[];
  yaw: number[];
}

/**
 * Historique des positions des joueurs, utilisé pour la compensation de
 * latence : le serveur « remonte le temps » jusqu'à l'image vue par le tireur.
 */
export class LagHistory {
  private frames: Frame[] = [];

  constructor(private readonly keepMs = 1000) {}

  /** Enregistre la position (et le lacet) de chaque emplacement à l'instant `t`. */
  record(t: number, pos: readonly Vec3[], yaw: readonly number[] = []): void {
    this.frames.push({ t, pos: pos.map((p) => [...p] as Vec3), yaw: pos.map((_, i) => yaw[i] ?? 0) });
    const limit = t - this.keepMs;
    while (this.frames.length > 2 && this.frames[0]!.t < limit) this.frames.shift();
  }

  clear(): void {
    this.frames = [];
  }

  /** Position interpolée du joueur `slot` au temps `t`, ou null si inconnue. */
  sample(slot: number, t: number): Vec3 | null {
    const f = this.frames;
    if (f.length === 0) return null;
    const at = (fr: Frame): Vec3 | undefined => fr.pos[slot];
    if (t <= f[0]!.t) return copy(at(f[0]!));
    const last = f[f.length - 1]!;
    if (t >= last.t) return copy(at(last));
    for (let i = f.length - 1; i > 0; i--) {
      const a = f[i - 1]!;
      const b = f[i]!;
      if (t >= a.t && t <= b.t) {
        const pa = at(a);
        const pb = at(b);
        if (!pa || !pb) return copy(pb ?? pa);
        const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
        return [pa[0] + (pb[0] - pa[0]) * k, pa[1] + (pb[1] - pa[1]) * k, pa[2] + (pb[2] - pa[2]) * k];
      }
    }
    return copy(at(last));
  }

  /** Lacet du joueur `slot` à l'image la plus proche du temps `t` (silhouette à quatre pattes, déguisement). */
  sampleYaw(slot: number, t: number): number | null {
    const f = this.frames;
    if (f.length === 0) return null;
    let best = f[0]!;
    for (const fr of f) if (Math.abs(fr.t - t) < Math.abs(best.t - t)) best = fr;
    return best.yaw[slot] ?? null;
  }

  get latestTime(): number {
    return this.frames.length ? this.frames[this.frames.length - 1]!.t : 0;
  }
}

function copy(p: Vec3 | undefined): Vec3 | null {
  return p ? ([...p] as Vec3) : null;
}
