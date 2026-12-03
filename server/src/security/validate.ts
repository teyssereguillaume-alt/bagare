/**
 * Validation stricte des messages entrants. Toute donnée venant d'un client
 * est considérée comme hostile.
 */
import {
  MAX_INPUTS_PER_PACKET,
  PLAYER_NAME_MAX,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from '@shared/constants/game';
import { WEAPON_COUNT } from '@shared/constants/weapons';
import { KEY_MASK, type InputCmd } from '@shared/types/protocol';

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Normalise et valide un code de salle. Renvoie null si invalide. */
export function parseRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 32) return null;
  const code = raw.trim().toUpperCase();
  if (code.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of code) if (!ROOM_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** Nettoie un pseudo : caractères de contrôle et balises retirés, longueur bornée. */
export function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Joueur';
  const cleaned = raw
    .slice(0, 64)
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f<>&"'`\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PLAYER_NAME_MAX);
  return cleaned.length > 0 ? cleaned : 'Joueur';
}

function isInt(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function isFiniteNum(v: unknown, limit: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit;
}

/** Valide un paquet d'entrées. Renvoie null si le paquet est malformé. */
export function parseInputs(raw: unknown): InputCmd[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_INPUTS_PER_PACKET) return null;
  const out: InputCmd[] = [];
  for (const c of raw) {
    if (!isPlainObject(c)) return null;
    if (!isInt(c.s, 0, 2 ** 31 - 1)) return null;
    if (!isInt(c.k, 0, KEY_MASK)) return null;
    if (!isFiniteNum(c.y, 1000) || !isFiniteNum(c.p, 10)) return null;
    if (!isInt(c.w, 0, WEAPON_COUNT - 1)) return null;
    const cmd: InputCmd = { s: c.s, k: c.k, y: c.y, p: c.p, w: c.w };
    if (c.rt !== undefined) {
      if (!isFiniteNum(c.rt, 1e15)) return null;
      cmd.rt = c.rt;
    }
    out.push(cmd);
  }
  return out;
}
