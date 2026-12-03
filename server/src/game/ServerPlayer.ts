import { INPUT_BURST, MAX_HEALTH, MAX_INPUT_QUEUE, SIM_RATE } from '@shared/constants/game';
import { createSimState, type SimState } from '@shared/sim/state';
import type { InputCmd, PlayerSlot } from '@shared/types/protocol';

/** État serveur d'un joueur dans l'arène. */
export class ServerPlayer {
  sim: SimState;
  hp = MAX_HEALTH;
  /** Dernière entrée traitée (acquittée au client). */
  lastProcessedSeq = -1;
  /** Dernière entrée mise en file (anti-rejeu). */
  lastQueuedSeq = -1;
  private readonly queue: InputCmd[] = [];
  /** Budget d'entrées : empêche un client d'accélérer sa simulation. */
  private budget = INPUT_BURST;
  /** Entrées rejetées (statistiques / détection d'abus). */
  dropped = 0;

  constructor(readonly slot: PlayerSlot) {
    this.sim = createSimState(0, 1, 0, 0);
  }

  enqueue(cmds: InputCmd[]): void {
    for (const c of cmds) {
      if (c.s <= this.lastQueuedSeq) continue; // doublon ou entrée ancienne
      if (this.queue.length >= MAX_INPUT_QUEUE) {
        this.dropped++;
        continue;
      }
      this.lastQueuedSeq = c.s;
      this.queue.push(c);
    }
  }

  /** Crédite le budget en fonction du temps réel écoulé. */
  refill(elapsedMs: number): void {
    this.budget = Math.min(INPUT_BURST, this.budget + (elapsedMs / 1000) * SIM_RATE);
  }

  /** Prochaine entrée à simuler si le budget le permet. */
  next(): InputCmd | null {
    if (this.queue.length === 0 || this.budget < 1) return null;
    this.budget -= 1;
    return this.queue.shift()!;
  }

  get pending(): number {
    return this.queue.length;
  }

  clearQueue(): void {
    this.queue.length = 0;
  }
}
