/**
 * Registre des salles actives. Chaque salle est isolée : ses événements ne
 * sont envoyés qu'à ses propres membres.
 */
import { EMPTY_ROOM_TTL_S, IDLE_ROOM_TTL_S } from '@shared/constants/game';
import { DEFAULT_MAP_ID } from '@shared/maps';
import { log } from '../logger';
import { generateRoomCode } from './codes';
import { Room } from './Room';

export class RoomManager {
  private readonly rooms = new Map<string, Room>();

  constructor(
    private readonly maxRooms: number,
    private readonly timeScale = 1,
  ) {}

  get size(): number {
    return this.rooms.size;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  create(nowMs: number): Room | null {
    if (this.rooms.size >= this.maxRooms) return null;
    let code = generateRoomCode();
    for (let i = 0; this.rooms.has(code); i++) {
      if (i > 50) return null;
      code = generateRoomCode();
    }
    const room = new Room(code, DEFAULT_MAP_ID, nowMs, this.timeScale);
    this.rooms.set(code, room);
    log.info(`Salle ${code} créée (${this.rooms.size} active(s))`);
    return room;
  }

  delete(code: string, reason: string): void {
    const room = this.rooms.get(code);
    if (!room) return;
    for (const m of room.members) m?.socket?.emit('room:closed', { reason });
    room.close();
    this.rooms.delete(code);
    log.info(`Salle ${code} supprimée : ${reason}`);
  }

  tick(nowMs: number, sendSnapshots = true): void {
    for (const room of this.rooms.values()) {
      try {
        room.tick(nowMs, sendSnapshots);
      } catch (err) {
        log.error(`Erreur dans la salle ${room.code}`, err);
        this.delete(room.code, 'Erreur interne du serveur');
      }
    }
  }

  /** Supprime les salles vides ou inactives. */
  sweep(nowMs: number): void {
    for (const room of [...this.rooms.values()]) {
      const idle = nowMs - room.lastActivity;
      if (room.memberCount === 0 && idle > 5_000) this.delete(room.code, 'Salle vide');
      else if (room.connectedCount === 0 && idle > EMPTY_ROOM_TTL_S * 1000) this.delete(room.code, 'Plus aucun joueur connecté');
      else if (idle > IDLE_ROOM_TTL_S * 1000) this.delete(room.code, 'Salle inactive depuis trop longtemps');
    }
  }

  stats(): { rooms: number; players: number } {
    let players = 0;
    for (const r of this.rooms.values()) players += r.connectedCount;
    return { rooms: this.rooms.size, players };
  }

  closeAll(): void {
    for (const code of [...this.rooms.keys()]) this.delete(code, 'Arrêt du serveur');
  }
}
