/**
 * Sessions temporaires : le serveur émet un jeton aléatoire opaque qui permet
 * à un joueur de se reconnecter à sa salle. Le jeton n'est jamais dérivé
 * d'une donnée fournie par le client.
 */
import { randomBytes } from 'node:crypto';
import { RECONNECT_GRACE_S } from '@shared/constants/game';

export interface Session {
  token: string;
  socketId: string | null;
  roomCode: string | null;
  lastSeen: number;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export class SessionStore {
  private readonly sessions = new Map<string, Session>();

  /** Récupère une session existante à partir d'un jeton bien formé. */
  find(token: unknown): Session | null {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
    return this.sessions.get(token) ?? null;
  }

  create(nowMs: number): Session {
    const token = randomBytes(32).toString('base64url');
    const s: Session = { token, socketId: null, roomCode: null, lastSeen: nowMs };
    this.sessions.set(token, s);
    return s;
  }

  /** Supprime les sessions sans connexion depuis trop longtemps. */
  sweep(nowMs: number): void {
    const ttl = (RECONNECT_GRACE_S + 120) * 1000;
    for (const [token, s] of this.sessions) {
      if (s.socketId === null && nowMs - s.lastSeen > ttl) this.sessions.delete(token);
    }
  }

  get size(): number {
    return this.sessions.size;
  }
}
