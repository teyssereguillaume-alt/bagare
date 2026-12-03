/**
 * Client de test : se connecte au vrai serveur via Socket.IO et envoie des
 * entrées comme le ferait le navigateur.
 */
import { io, type Socket } from 'socket.io-client';
import type {
  AckResult,
  ClientToServerEvents,
  HitEvent,
  InputCmd,
  KillFeedEvent,
  RoomStateDTO,
  ServerToClientEvents,
  ShotEvent,
  Snapshot,
} from '@shared/types/protocol';

export class Bot {
  socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  token = '';
  state: RoomStateDTO | null = null;
  lastSnap: Snapshot | null = null;
  hits: HitEvent[] = [];
  shotsSeen: ShotEvent[] = [];
  feed: KillFeedEvent[] = [];
  notices: string[] = [];
  replaced = false;
  closedReason: string | null = null;
  stateCount = 0;
  seq = 0;
  private loop: NodeJS.Timeout | null = null;
  /** Entrée envoyée en continu par la boucle. */
  input: Omit<InputCmd, 's'> = { k: 0, y: 0, p: 0, w: 1 };

  constructor(url: string, token?: string) {
    this.socket = io(url, {
      transports: ['websocket'],
      auth: token ? { token } : {},
      reconnection: false,
      forceNew: true,
    });
    this.socket.on('session', (s) => (this.token = s.token));
    this.socket.on('room:state', (s) => {
      this.state = s;
      this.stateCount++;
    });
    this.socket.on('snap', (s) => (this.lastSnap = s));
    this.socket.on('hit', (h) => this.hits.push(h));
    this.socket.on('shot', (s) => this.shotsSeen.push(s));
    this.socket.on('feed', (f) => this.feed.push(f));
    this.socket.on('notice', (n) => this.notices.push(n.message));
    this.socket.on('session:replaced', () => (this.replaced = true));
    this.socket.on('room:closed', (r) => (this.closedReason = r.reason));
  }

  async ready(): Promise<void> {
    await waitFor(() => this.token !== '', 3000, 'session');
  }

  create(name: string): Promise<AckResult<{ state: RoomStateDTO }>> {
    return new Promise((resolve) =>
      this.socket.emit('room:create', { name }, (res) => {
        if (res.ok) this.state = res.state;
        resolve(res);
      }),
    );
  }

  join(code: string, name: string): Promise<AckResult<{ state: RoomStateDTO }>> {
    return new Promise((resolve) =>
      this.socket.emit('room:join', { code, name }, (res) => {
        if (res.ok) this.state = res.state;
        resolve(res);
      }),
    );
  }

  leave(): Promise<AckResult> {
    return new Promise((resolve) => this.socket.emit('room:leave', (res) => resolve(res)));
  }

  setReady(ready = true): void {
    this.socket.emit('room:ready', { ready });
  }

  rematch(): void {
    this.socket.emit('room:rematch');
  }

  /** Envoie des entrées à 60 Hz (3 entrées toutes les 50 ms). */
  startInputs(): void {
    if (this.loop) return;
    this.loop = setInterval(() => {
      const cmds: InputCmd[] = [];
      for (let i = 0; i < 3; i++) cmds.push({ s: this.seq++, ...this.input });
      this.socket.emit('input', cmds);
    }, 50);
  }

  stopInputs(): void {
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
  }

  close(): void {
    this.stopInputs();
    this.socket.disconnect();
  }
}

export async function waitFor(pred: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Délai dépassé en attendant : ${label}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
