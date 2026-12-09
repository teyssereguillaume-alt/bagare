/**
 * Connexion Socket.IO au serveur (même domaine que la page).
 * Le jeton de session est fourni par le serveur et conservé dans
 * sessionStorage pour permettre la reconnexion (rechargement de la page).
 */
import type { ClassId } from '@shared/constants/classes';
import type { ModeId } from '@shared/constants/modes';
import { io, type Socket } from 'socket.io-client';
import type { AckResult, ClientToServerEvents, InputCmd, RoomStateDTO, ServerToClientEvents, ShopResult } from '@shared/types/protocol';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

const TOKEN_KEY = 'duelzone.session';

function readToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* stockage indisponible : la reconnexion après rechargement ne sera pas possible */
  }
}

export class SocketClient {
  readonly socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  status: ConnectionStatus = 'connecting';
  private readonly statusListeners = new Set<(s: ConnectionStatus) => void>();
  private token: string | null = readToken();

  constructor() {
    this.socket = io({
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      auth: (cb) => cb(this.token ? { token: this.token } : {}),
      reconnection: true,
      reconnectionDelay: 800,
      reconnectionDelayMax: 4000,
      timeout: 8000,
    });
    this.socket.on('connect', () => this.setStatus('connected'));
    this.socket.on('disconnect', () => this.setStatus('disconnected'));
    this.socket.io.on('reconnect_attempt', () => this.setStatus('connecting'));
    this.socket.on('connect_error', () => this.setStatus('disconnected'));
    this.socket.on('session', (s) => {
      this.token = s.token;
      writeToken(s.token);
    });
  }

  onStatus(fn: (s: ConnectionStatus) => void): () => void {
    this.statusListeners.add(fn);
    fn(this.status);
    return () => this.statusListeners.delete(fn);
  }

  private setStatus(s: ConnectionStatus): void {
    this.status = s;
    for (const fn of this.statusListeners) fn(s);
  }

  /** Bedwars : achat chez le marchand (réponse du serveur). */
  buy(item: string): Promise<ShopResult> {
    return this.ack<ShopResult>((cb) => this.socket.emit('shop:buy', { item }, cb), 4000).catch((e: Error): ShopResult => ({ ok: false, msg: e.message }));
  }

  /** Bedwars : redemande la liste complète des blocs (modifications manquées). */
  requestBlocks(): void {
    if (this.socket.connected) this.socket.emit('blocks:resync');
  }

  private ack<T>(send: (cb: (res: T) => void) => void, timeoutMs = 6000): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.socket.connected) {
        reject(new Error('Serveur injoignable. Vérifiez votre connexion.'));
        return;
      }
      const timer = setTimeout(() => reject(new Error('Le serveur ne répond pas.')), timeoutMs);
      send((res) => {
        clearTimeout(timer);
        resolve(res);
      });
    });
  }

  createRoom(name: string): Promise<AckResult<{ state: RoomStateDTO }>> {
    return this.ack((cb) => this.socket.emit('room:create', { name }, cb));
  }

  joinRoom(code: string, name: string): Promise<AckResult<{ state: RoomStateDTO }>> {
    return this.ack((cb) => this.socket.emit('room:join', { code, name }, cb));
  }

  leaveRoom(): Promise<AckResult> {
    return this.ack<AckResult>((cb) => this.socket.emit('room:leave', cb)).catch((): AckResult => ({ ok: true }));
  }

  setReady(ready: boolean): void {
    this.socket.emit('room:ready', { ready });
  }

  /** Choisit l'arène (uniquement dans le salon ; remet les deux joueurs « pas prêts »). */
  setMap(mapId: string): void {
    this.socket.emit('room:map', { mapId });
  }

  setClass(cls: ClassId): void {
    this.socket.emit('room:class', { cls });
  }

  setMode(mode: ModeId): void {
    this.socket.emit('room:mode', { mode });
  }

  /** Bedwars : format Solo ou Équipes. */
  setTeams(on: boolean): void {
    this.socket.emit('room:teams', { on });
  }

  /** Bedwars en équipes : rejoindre l'équipe Rouge (0) ou Bleu (1). */
  setTeam(team: number): void {
    this.socket.emit('room:team', { team });
  }

  /** Après un match : retour au salon pour changer d'arène. */
  backToLobby(): void {
    this.socket.emit('room:lobby');
  }

  rematch(): void {
    this.socket.emit('room:rematch');
  }

  sendInputs(cmds: InputCmd[]): void {
    if (cmds.length && this.socket.connected) this.socket.emit('input', cmds);
  }

  ping(): Promise<{ serverTime: number; sentAt: number; receivedAt: number }> {
    const sentAt = performance.now();
    return this.ack<number>((cb) => this.socket.emit('time:ping', sentAt, cb), 3000).then((serverTime) => ({
      serverTime,
      sentAt,
      receivedAt: performance.now(),
    }));
  }
}
