/**
 * Bedwars, étape 3 : blocs posés par les joueurs, sur une grille de 1 m.
 * La case (i, j, k) occupe [i, i+1] × [j, j+1] × [k, k+1] ; le dessus des îles
 * est à y = 0, donc un bloc posé au ras du sol prolonge le sol (pont).
 * Le choix de la case visée est partagé par le client (aperçu) et le serveur
 * (autorité), qui appliquent ensuite leurs propres règles (inventaire…).
 */
import type { Vec3 } from './hitbox';

export const BLOCK = {
  /** Portée de pose : des yeux au centre de la case (m). */
  reach: 4.5,
  /** Blocs au plus dans l'arène. */
  max: 800,
  /** Délai entre deux poses, bouton maintenu (s). */
  placeDelay: 0.16,
  /** Cases permises en hauteur (indice j). */
  minY: -8,
  maxY: 14,
  /** Pas de bloc à moins de … m (à l'horizontale) du lit d'un adversaire. */
  enemyBedClearance: 2.6,
  /** Blocs de laine donnés au départ et à chaque réapparition. */
  startWool: 24,
  /** Réserve maximale par type. */
  carry: [64, 32] as readonly number[],
} as const;

export const WOOL = 0;
export const STONE = 1;
export type BlockType = typeof WOOL | typeof STONE;

export interface BlockTypeDef {
  name: string;
  /** Points de solidité (dégâts d'arme ou d'explosion pour le casser). */
  hp: number;
  /** Multiplicateur des dégâts d'explosion. */
  blastFactor: number;
}

export const BLOCK_TYPES: readonly BlockTypeDef[] = [
  { name: 'Laine', hp: 30, blastFactor: 1.2 },
  { name: 'Pierre', hp: 150, blastFactor: 1 },
];

/** Paliers de fissures affichés (0 : intact). */
export const CRACK_STAGES = 3;

// ---- Clé d'une case : x et z dans [-64, 63], y dans [-32, 31].
export function cellKey(i: number, j: number, k: number): number {
  return ((i + 64) << 13) | ((j + 32) << 7) | (k + 64);
}

export function keyCell(key: number): [number, number, number] {
  return [((key >> 13) & 127) - 64, ((key >> 7) & 63) - 32, (key & 127) - 64];
}

export function cellCenter(i: number, j: number, k: number): Vec3 {
  return [i + 0.5, j + 0.5, k + 0.5];
}

export function inGrid(i: number, j: number, k: number): boolean {
  return i >= -64 && i <= 63 && k >= -64 && k <= 63 && j >= BLOCK.minY && j <= BLOCK.maxY;
}

/**
 * État d'un bloc tel qu'envoyé aux clients : propriétaire (couleur de la
 * laine), type et palier de fissures, dans un seul entier.
 */
export function packBlock(owner: number, type: BlockType, stage: number): number {
  return owner * 8 + type * 4 + stage;
}

export function unpackBlock(v: number): { owner: number; type: BlockType; stage: number } {
  return { owner: Math.floor(v / 8), type: ((v >> 2) & 1) as BlockType, stage: v & 3 };
}

/** Palier de fissures selon les points restants. */
export function crackStage(hp: number, max: number): number {
  if (hp >= max) return 0;
  return Math.min(CRACK_STAGES, 1 + Math.floor((1 - hp / max) * CRACK_STAGES));
}

/** Ce que la recherche de case demande au monde physique. */
export interface BlockWorld {
  raycast(origin: Vec3, dir: Vec3, maxDist: number): { dist: number; point: Vec3; normal: Vec3 } | null;
  /** Le point est-il à l'intérieur d'un solide (décor ou bloc) ? */
  pointInside(p: Vec3): boolean;
  /** Un solide touche-t-il le cube de demi-côté `half` centré en `c` ? */
  touches(c: Vec3, half: number): boolean;
}

/**
 * Case où poser un bloc. D'abord la face visée (à portée) : la case contre
 * cette face. Sinon, aide au pont : la case au niveau du sol, droit devant
 * (1 à 3 m), si elle s'appuie sur un solide (bord de l'île, bloc déjà posé).
 */
export function findBlockCell(world: BlockWorld, eye: Vec3, dir: Vec3, feet: Vec3): [number, number, number] | null {
  // Case libre : son centre n'est pas dans un solide. Un centre pile sur une
  // face (île alignée sur la grille) est jugé du côté d'où l'on construit
  // (`away`) : la case peut alors s'enfoncer à moitié dans le décor.
  const ok = (i: number, j: number, k: number, away: Vec3) => {
    if (!inGrid(i, j, k)) return false;
    const c = cellCenter(i, j, k);
    if (Math.hypot(c[0] - eye[0], c[1] - eye[1], c[2] - eye[2]) > BLOCK.reach + 0.5) return false;
    return !world.pointInside([c[0] + away[0] * 0.01, c[1] + away[1] * 0.01, c[2] + away[2] * 0.01]);
  };
  const hit = world.raycast(eye, dir, BLOCK.reach);
  if (hit) {
    // Un peu moins d'une demi-case hors de la face visée : la case qui s'y appuie.
    const n = hit.normal;
    const i = Math.floor(hit.point[0] + n[0] * 0.45);
    const j = Math.floor(hit.point[1] + n[1] * 0.45);
    const k = Math.floor(hit.point[2] + n[2] * 0.45);
    if (ok(i, j, k, n)) return [i, j, k];
  }
  // Aide au pont : on regarde vers le bas, devant soi.
  const hl = Math.hypot(dir[0], dir[2]);
  if (hl < 0.05 || dir[1] > 0.1) return null;
  const fwd: Vec3 = [dir[0] / hl, 0, dir[2] / hl];
  const j = Math.floor(feet[1] - 0.5);
  // Cases droit devant, de la plus proche à la plus lointaine ; à défaut, un
  // peu de part et d'autre de l'axe (bords d'île en biais par rapport à la grille).
  const tried = new Set<number>();
  for (const sides of [[0], [-0.45, 0.45]]) {
    for (let d = 0.5; d <= 2.95; d += 0.3) for (const side of sides) {
      const i = Math.floor(feet[0] + fwd[0] * d - fwd[2] * side);
      const k = Math.floor(feet[2] + fwd[2] * d + fwd[0] * side);
      const key = cellKey(i, j, k);
      if (tried.has(key)) continue;
      tried.add(key);
      if (!ok(i, j, k, fwd)) continue;
      if (world.touches(cellCenter(i, j, k), 0.56)) return [i, j, k];
    }
  }
  return null;
}

/** La case chevauche-t-elle le corps d'un joueur (capsule approchée par une boîte) ? */
export function cellOverlapsPlayer(i: number, j: number, k: number, feet: Vec3, radius: number, height: number): boolean {
  return (
    i < feet[0] + radius && i + 1 > feet[0] - radius &&
    k < feet[2] + radius && k + 1 > feet[2] - radius &&
    j < feet[1] + height && j + 1 > feet[1] + 0.02
  );
}

/** Modifications de blocs reçues dans un instantané (voir `BlockDelta` du protocole). */
export interface BlockDeltaLike {
  from: number;
  r: number;
  full?: 1;
  o: readonly number[];
}

/**
 * Applique des modifications de blocs à la copie locale (clé → état).
 * `onChange(key, state, prev)` est appelé pour chaque case modifiée (état -1 :
 * retiré, prev -1 : nouveau). Renvoie la nouvelle révision, ou null si des
 * modifications ont été manquées (le client redemande alors la liste complète).
 */
export function applyBlockDelta(
  blocks: Map<number, number>,
  rev: number,
  bk: BlockDeltaLike,
  onChange?: (key: number, state: number, prev: number) => void,
): number | null {
  if (bk.full) {
    const next = new Map<number, number>();
    for (let n = 0; n + 1 < bk.o.length; n += 2) next.set(bk.o[n]!, bk.o[n + 1]!);
    for (const [key, prev] of blocks) if (!next.has(key)) onChange?.(key, -1, prev);
    for (const [key, state] of next) {
      const prev = blocks.get(key) ?? -1;
      if (prev !== state) onChange?.(key, state, prev);
    }
    blocks.clear();
    for (const [key, state] of next) blocks.set(key, state);
    return bk.r;
  }
  if (bk.from !== rev) return null;
  for (let n = 0; n + 1 < bk.o.length; n += 2) {
    const key = bk.o[n]!;
    const state = bk.o[n + 1]!;
    const prev = blocks.get(key) ?? -1;
    if (state < 0) blocks.delete(key);
    else blocks.set(key, state);
    if (prev !== state) onChange?.(key, state, prev);
  }
  return bk.r;
}
