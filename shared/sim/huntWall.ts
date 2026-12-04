/**
 * Muret destructible du mode Chasse : une grille de cases (5 cm) dans le plan
 * vertical z = cste. Chaque balle qui le traverse détruit les cases proches du
 * point d'impact (trou aux bords irréguliers). Le calcul est entièrement
 * déterministe (entiers et flottants IEEE) : le serveur et le client
 * reconstruisent exactement le même muret à partir de la liste des trous.
 */
import { HUNT } from '../constants/hunt';
import type { Vec3 } from './hitbox';

/** Trou : [index du muret, x, y]. */
export type HuntHole = [number, number, number];

/** Bruit entier déterministe dans [0, 1). */
function jitter(i: number, j: number): number {
  let h = Math.imul(i, 73856093) ^ Math.imul(j, 19349663);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class HuntWall {
  readonly cols: number;
  readonly rows: number;
  /** 1 : case intacte. Indice = row * cols + col (row 0 au sol). */
  readonly cells: Uint8Array;
  readonly halfWidth = HUNT.wallHalfWidth;
  readonly height = HUNT.wallHeight;
  readonly cell = HUNT.cell;
  /** Nombre de modifications (le client reconstruit son maillage quand il change). */
  version = 0;

  constructor(readonly z: number) {
    this.cols = Math.round((HUNT.wallHalfWidth * 2) / HUNT.cell);
    this.rows = Math.round(HUNT.wallHeight / HUNT.cell);
    this.cells = new Uint8Array(this.cols * this.rows).fill(1);
  }

  reset(): void {
    this.cells.fill(1);
    this.version++;
  }

  /** Vrai si le point (x, y) du plan du muret est dans son rectangle. */
  contains(x: number, y: number): boolean {
    return x >= -this.halfWidth && x < this.halfWidth && y >= 0 && y < this.height;
  }

  /** Case intacte au point (x, y) du plan (faux hors du muret). */
  solidAt(x: number, y: number): boolean {
    if (!this.contains(x, y)) return false;
    const c = Math.min(this.cols - 1, Math.floor((x + this.halfWidth) / this.cell));
    const r = Math.min(this.rows - 1, Math.floor(y / this.cell));
    return this.cells[r * this.cols + c] === 1;
  }

  /** Perce un trou centré en (x, y). Renvoie le nombre de cases détruites. */
  punch(x: number, y: number, radius: number = HUNT.holeRadius): number {
    const reach = radius * 1.3;
    const c0 = Math.max(0, Math.floor((x - reach + this.halfWidth) / this.cell));
    const c1 = Math.min(this.cols - 1, Math.floor((x + reach + this.halfWidth) / this.cell));
    const r0 = Math.max(0, Math.floor((y - reach) / this.cell));
    const r1 = Math.min(this.rows - 1, Math.floor((y + reach) / this.cell));
    let destroyed = 0;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const idx = r * this.cols + c;
        if (this.cells[idx] === 0) continue;
        const cx = -this.halfWidth + (c + 0.5) * this.cell;
        const cy = (r + 0.5) * this.cell;
        const d = Math.hypot(cx - x, cy - y);
        // Bords irréguliers : le rayon varie d'une case à l'autre (éclats).
        const limit = radius * (0.72 + 0.56 * jitter(c, r));
        if (d <= limit) {
          this.cells[idx] = 0;
          destroyed++;
        }
      }
    }
    if (destroyed > 0) this.version++;
    return destroyed;
  }

  /**
   * Distance le long du rayon (o, d) jusqu'au plan central du muret, ou -1 si
   * le rayon ne le traverse pas dans [0, maxDist].
   */
  crossing(o: Vec3, d: Vec3, maxDist: number): number {
    if (Math.abs(d[2]) < 1e-9) return -1;
    const t = (this.z - o[2]) / d[2];
    return t >= 0 && t <= maxDist ? t : -1;
  }

  /** Le segment a→b est-il arrêté par une partie intacte du muret ? */
  blocks(a: Vec3, b: Vec3): boolean {
    const dz = b[2] - a[2];
    if (Math.abs(dz) < 1e-9) return false;
    const k = (this.z - a[2]) / dz;
    if (k <= 0 || k >= 1) return false;
    return this.solidAt(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k);
  }

  /** Proportion de cases détruites (0 à 1). */
  get damage(): number {
    let n = 0;
    for (let i = 0; i < this.cells.length; i++) if (this.cells[i] === 0) n++;
    return n / this.cells.length;
  }

  /**
   * Bandes horizontales de cases intactes (pour le maillage du client) :
   * [colonne de début, colonne de fin exclue, rangée de début, nombre de rangées].
   * Les bandes identiques de rangées consécutives sont fusionnées.
   */
  runs(): [number, number, number, number][] {
    const out: [number, number, number, number][] = [];
    let open = new Map<string, [number, number, number, number]>();
    for (let r = 0; r < this.rows; r++) {
      const next = new Map<string, [number, number, number, number]>();
      let c = 0;
      while (c < this.cols) {
        if (this.cells[r * this.cols + c] === 0) {
          c++;
          continue;
        }
        const start = c;
        while (c < this.cols && this.cells[r * this.cols + c] === 1) c++;
        const key = `${start}:${c}`;
        const prev = open.get(key);
        if (prev) {
          prev[3]++;
          open.delete(key);
          next.set(key, prev);
        } else {
          const run: [number, number, number, number] = [start, c, r, 1];
          out.push(run);
          next.set(key, run);
        }
      }
      open = next;
    }
    return out;
  }
}

/** Les deux murets de la carte de chasse : index 0 devant A (+z), 1 devant B (-z). */
export function createHuntWalls(): [HuntWall, HuntWall] {
  return [new HuntWall(HUNT.wallZ), new HuntWall(-HUNT.wallZ)];
}

/** Applique une liste de trous (dans l'ordre) à des murets neufs. */
export function applyHoles(walls: [HuntWall, HuntWall], holes: readonly HuntHole[], from = 0): void {
  for (let i = from; i < holes.length; i++) {
    const [w, x, y] = holes[i]!;
    walls[w]?.punch(x, y);
  }
}
