/**
 * Couche réseau Socket.IO : authentification par session, validation des
 * messages, limitation de fréquence et routage vers les salles.
 */
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { PROTOCOL_VERSION, RATE_LIMITS, SERVER_LOOP_MS, SNAPSHOT_EVERY } from '@shared/constants/game';
import type {
  AckResult,
  ClientToServerEvents,
  ErrorCode,
  PlayerSlot,
  RoomStateDTO,
  ServerToClientEvents,
} from '@shared/types/protocol';
import { now } from '../clock';
import type { ServerConfig } from '../config';
import { log } from '../logger';
import type { Room } from '../rooms/Room';
import { RoomManager } from '../rooms/RoomManager';
import { ConnectionCounter, isOriginAllowed } from '../security/origins';
import { RateLimiter } from '../security/rateLimit';
import { isPlainObject, parseInputs, parseRoomCode, sanitizeName } from '../security/validate';
import { SessionStore, type Session } from './Sessions';

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;
type LimitKey = keyof typeof RATE_LIMITS;

interface SocketData {
  session: Session;
  limiter: RateLimiter<LimitKey>;
  ip: string;
}

const ERRORS: Record<ErrorCode, string> = {
  INVALID_PAYLOAD: 'Requête invalide.',
  INVALID_CODE: 'Code de salle invalide : il doit contenir 6 caractères (lettres et chiffres).',
  ROOM_NOT_FOUND: "Cette salle n'existe pas ou a expiré.",
  ROOM_FULL: 'Cette salle est déjà complète (2 joueurs maximum).',
  ALREADY_IN_ROOM: 'Vous êtes déjà dans une salle.',
  NOT_IN_ROOM: "Vous n'êtes dans aucune salle.",
  RATE_LIMITED: 'Trop de requêtes, patientez un instant.',
  SERVER_FULL: 'Le serveur est plein, réessayez plus tard.',
  MATCH_IN_PROGRESS: 'Un match est déjà en cours dans cette salle.',
};

function fail(code: ErrorCode): { ok: false; error: string; code: ErrorCode } {
  return { ok: false, error: ERRORS[code], code };
}

export class GameServer {
  readonly io: Server<ClientToServerEvents, ServerToClientEvents>;
  readonly rooms: RoomManager;
  readonly sessions = new SessionStore();
  private readonly sockets = new Map<string, GameSocket>();
  private readonly data = new Map<string, SocketData>();
  private readonly connections: ConnectionCounter;
  private tickTimer: NodeJS.Timeout | null = null;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    http: HttpServer,
    private readonly config: ServerConfig,
  ) {
    this.rooms = new RoomManager(config.maxRooms, config.timeScale);
    this.connections = new ConnectionCounter(config.maxConnectionsPerIp);
    this.io = new Server(http, {
      serveClient: false,
      maxHttpBufferSize: 16 * 1024,
      pingInterval: 10_000,
      pingTimeout: 8_000,
      cors: {
        origin: (origin, cb) => {
          if (!origin || config.allowedOrigins.includes('*') || config.allowedOrigins.includes(origin)) cb(null, true);
          else cb(null, false);
        },
      },
      allowRequest: (req, cb) => {
        const ok = isOriginAllowed(req.headers.origin, req.headers.host, config.allowedOrigins);
        if (!ok) log.warn(`Connexion refusée : origine non autorisée ${req.headers.origin}`);
        cb(ok ? null : 'Origine non autorisée', ok);
      },
    });
    this.io.on('connection', (socket) => this.onConnection(socket));
  }

  start(): void {
    // Boucle à 60 Hz cadencée sur l'horloge (sans dérive) ; instantanés à 20 Hz.
    let next = now() + SERVER_LOOP_MS;
    let count = 0;
    const loop = () => {
      const t = now();
      this.rooms.tick(t, ++count % SNAPSHOT_EVERY === 0);
      next += SERVER_LOOP_MS;
      const after = now();
      if (after - next > 250) next = after + SERVER_LOOP_MS; // serveur saturé : on ne rattrape pas
      this.tickTimer = setTimeout(loop, Math.max(0, next - after));
    };
    this.tickTimer = setTimeout(loop, SERVER_LOOP_MS);
    this.sweepTimer = setInterval(() => {
      const t = now();
      this.rooms.sweep(t);
      this.sessions.sweep(t);
    }, 5_000);
  }

  stop(): void {
    if (this.tickTimer) clearTimeout(this.tickTimer);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.rooms.closeAll();
    this.io.close();
  }

  private clientIp(socket: GameSocket): string {
    if (this.config.trustProxy) {
      const fwd = socket.handshake.headers['x-forwarded-for'];
      const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
      if (first) return first;
    }
    return socket.handshake.address || 'inconnu';
  }

  private onConnection(socket: GameSocket): void {
    const t = now();
    const ip = this.clientIp(socket);
    if (!this.connections.tryAdd(ip)) {
      socket.emit('notice', { message: 'Trop de connexions depuis votre adresse.' });
      socket.disconnect(true);
      return;
    }

    // ---- Session : reprise ou création --------------------------------
    const auth = isPlainObject(socket.handshake.auth) ? socket.handshake.auth : {};
    let session = this.sessions.find(auth.token);
    let resumed = false;
    if (session) {
      resumed = true;
      if (session.socketId && session.socketId !== socket.id) {
        // Connexion multiple avec la même session : l'ancienne est remplacée.
        const old = this.sockets.get(session.socketId);
        if (old) {
          old.emit('session:replaced');
          this.detach(old, true);
          old.disconnect(true);
        }
      }
    } else {
      session = this.sessions.create(t);
    }
    session.socketId = socket.id;
    session.lastSeen = t;
    const sd: SocketData = { session, limiter: new RateLimiter(RATE_LIMITS, t), ip };
    this.sockets.set(socket.id, socket);
    this.data.set(socket.id, sd);
    socket.emit('session', { token: session.token, protocol: PROTOCOL_VERSION, resumed });

    // Rattachement à la salle en cas de reconnexion.
    if (session.roomCode) {
      const room = this.rooms.get(session.roomCode);
      const slot = room?.slotOf(session.token) ?? null;
      if (room && slot !== null) {
        const m = room.members[slot]!;
        if (m.socket) room.replaceSocket(slot, socket, t);
        else room.onReconnect(slot, socket, t);
      } else {
        session.roomCode = null;
      }
    }

    // ---- Événements --------------------------------------------------
    socket.on('room:create', (payload, ack) => {
      if (typeof ack !== 'function') return;
      if (!this.limit(socket, 'room')) return ack(fail('RATE_LIMITED'));
      if (!isPlainObject(payload)) return ack(fail('INVALID_PAYLOAD'));
      const s = this.data.get(socket.id)?.session;
      if (!s) return;
      if (s.roomCode && this.rooms.get(s.roomCode)) return ack(fail('ALREADY_IN_ROOM'));
      const nowMs = now();
      const room = this.rooms.create(nowMs);
      if (!room) return ack(fail('SERVER_FULL'));
      const slot = room.addMember(s.token, sanitizeName(payload.name), socket, nowMs);
      s.roomCode = room.code;
      ack({ ok: true, state: room.stateFor(slot, nowMs) });
    });

    socket.on('room:join', (payload, ack) => {
      if (typeof ack !== 'function') return;
      if (!this.limit(socket, 'room')) return ack(fail('RATE_LIMITED'));
      if (!isPlainObject(payload)) return ack(fail('INVALID_PAYLOAD'));
      const s = this.data.get(socket.id)?.session;
      if (!s) return;
      const code = parseRoomCode(payload.code);
      if (!code) return ack(fail('INVALID_CODE'));
      const nowMs = now();
      if (s.roomCode && this.rooms.get(s.roomCode)) {
        const current = this.rooms.get(s.roomCode)!;
        if (current.code === code) {
          const slot = current.slotOf(s.token);
          if (slot !== null) return ack({ ok: true, state: current.stateFor(slot, nowMs) });
        }
        return ack(fail('ALREADY_IN_ROOM'));
      }
      const room = this.rooms.get(code);
      if (!room) return ack(fail('ROOM_NOT_FOUND'));
      const can = room.canJoin();
      if (can !== 'ok') return ack(fail(can));
      const slot = room.addMember(s.token, sanitizeName(payload.name), socket, nowMs);
      s.roomCode = room.code;
      ack({ ok: true, state: room.stateFor(slot, nowMs) as RoomStateDTO });
    });

    socket.on('room:leave', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => undefined;
      if (!this.limit(socket, 'room')) return cb(fail('RATE_LIMITED'));
      const ctx = this.roomOf(socket);
      if (!ctx) return cb(fail('NOT_IN_ROOM'));
      ctx.room.removeMember(ctx.slot, now(), 'leave');
      ctx.session.roomCode = null;
      cb({ ok: true });
    });

    socket.on('room:ready', (payload) => {
      if (!this.limit(socket, 'room')) return;
      if (!isPlainObject(payload) || typeof payload.ready !== 'boolean') return;
      const ctx = this.roomOf(socket);
      if (ctx) ctx.room.setReady(ctx.slot, payload.ready, now());
    });

    socket.on('room:map', (payload) => {
      if (!this.limit(socket, 'room')) return;
      if (!isPlainObject(payload) || typeof payload.mapId !== 'string' || payload.mapId.length > 32) return;
      const ctx = this.roomOf(socket);
      if (ctx) ctx.room.setMap(ctx.slot, payload.mapId, now());
    });

    socket.on('room:class', (payload) => {
      if (!this.limit(socket, 'room')) return;
      if (!isPlainObject(payload) || typeof payload.cls !== 'string' || payload.cls.length > 16) return;
      const ctx = this.roomOf(socket);
      if (ctx) ctx.room.setClass(ctx.slot, payload.cls, now());
    });

    socket.on('room:mode', (payload) => {
      if (!this.limit(socket, 'room')) return;
      if (!isPlainObject(payload) || typeof payload.mode !== 'string' || payload.mode.length > 16) return;
      const ctx = this.roomOf(socket);
      if (ctx) ctx.room.setMode(ctx.slot, payload.mode, now());
    });

    socket.on('room:teams', (payload) => {
      if (!this.limit(socket, 'room')) return;
      if (!isPlainObject(payload) || typeof payload.on !== 'boolean') return;
      const ctx = this.roomOf(socket);
      if (ctx) ctx.room.setTeams(ctx.slot, payload.on, now());
    });

    socket.on('room:team', (payload) => {
      if (!this.limit(socket, 'room')) return;
      if (!isPlainObject(payload) || typeof payload.team !== 'number' || !Number.isInteger(payload.team)) return;
      const ctx = this.roomOf(socket);
      if (ctx) ctx.room.setTeam(ctx.slot, payload.team, now());
    });

    socket.on('room:rematch', () => {
      if (!this.limit(socket, 'room')) return;
      const ctx = this.roomOf(socket);
      if (ctx) ctx.room.requestRematch(ctx.slot, now());
    });

    socket.on('room:lobby', () => {
      if (!this.limit(socket, 'room')) return;
      const ctx = this.roomOf(socket);
      if (ctx) ctx.room.backToLobby(ctx.slot, now());
    });

    socket.on('input', (raw) => {
      if (!this.limit(socket, 'input')) return;
      const cmds = parseInputs(raw);
      if (!cmds) return;
      const ctx = this.roomOf(socket);
      if (ctx) ctx.room.queueInputs(ctx.slot, cmds, now());
    });

    socket.on('shop:buy', (payload, ack) => {
      if (typeof ack !== 'function') return;
      if (!this.limit(socket, 'shop')) return ack({ ok: false, msg: 'Doucement : trop d’achats d’un coup' });
      if (!isPlainObject(payload) || typeof payload.item !== 'string' || payload.item.length > 16) return ack({ ok: false, msg: 'Article inconnu' });
      const ctx = this.roomOf(socket);
      ack(ctx ? ctx.room.buy(ctx.slot, payload.item) : { ok: false, msg: 'Pas de partie en cours' });
    });

    socket.on('blocks:resync', () => {
      if (!this.limit(socket, 'resync')) return;
      const ctx = this.roomOf(socket);
      ctx?.room.resyncBlocks(ctx.slot);
    });

    socket.on('time:ping', (_clientTime, ack) => {
      if (typeof ack !== 'function') return;
      if (!this.limit(socket, 'ping')) return;
      ack(now());
    });

    socket.on('disconnect', () => {
      this.detach(socket, false);
    });
  }

  /** Détache une socket de sa session et de sa salle. */
  private detach(socket: GameSocket, replaced: boolean): void {
    const sd = this.data.get(socket.id);
    if (!sd) return;
    this.data.delete(socket.id);
    this.sockets.delete(socket.id);
    this.connections.remove(sd.ip);
    if (replaced) return; // la nouvelle socket reprend la session
    const s = sd.session;
    if (s.socketId !== socket.id) return;
    s.socketId = null;
    s.lastSeen = now();
    if (s.roomCode) {
      const room = this.rooms.get(s.roomCode);
      const slot = room?.slotOf(s.token) ?? null;
      if (room && slot !== null) room.onDisconnect(slot, now());
    }
  }

  private roomOf(socket: GameSocket): { room: Room; slot: PlayerSlot; session: Session } | null {
    const s = this.data.get(socket.id)?.session;
    if (!s || !s.roomCode || s.socketId !== socket.id) return null;
    const room = this.rooms.get(s.roomCode);
    if (!room) {
      s.roomCode = null;
      return null;
    }
    const slot = room.slotOf(s.token);
    if (slot === null) {
      s.roomCode = null;
      return null;
    }
    return { room, slot, session: s };
  }

  private limit(socket: GameSocket, key: LimitKey): boolean {
    const sd = this.data.get(socket.id);
    if (!sd) return false;
    const ok = sd.limiter.allow(key, now());
    if (!ok && sd.limiter.abusive) {
      log.warn(`Connexion ${sd.ip} fermée : trop de messages`);
      socket.emit('notice', { message: 'Connexion fermée : trop de messages envoyés.' });
      socket.disconnect(true);
    }
    return ok;
  }

  stats(): { rooms: number; players: number; sessions: number } {
    return { ...this.rooms.stats(), sessions: this.sessions.size };
  }
}

export type { AckResult };
