import { DEFAULT_CLASS, type ClassId } from '@shared/constants/classes';
import { GRENADE, INPUT_BURST, MAX_HEALTH, MAX_INPUT_QUEUE, SIM_RATE } from '@shared/constants/game';
import { createSimState, type SimState } from '@shared/sim/state';
import type { InputCmd, PlayerSlot } from '@shared/types/protocol';

/** État serveur d'un joueur dans l'arène. */
export class ServerPlayer {
  sim: SimState;
  hp = MAX_HEALTH;
  /** Le joueur participe-t-il à la partie (emplacement occupé au début du match) ? */
  active = false;
  /** Dernière entrée traitée (acquittée au client). */
  lastProcessedSeq = -1;
  /** Dernière entrée mise en file (anti-rejeu). */
  lastQueuedSeq = -1;
  /** Apparitions (manches et réapparitions) : numéro et orientation choisie, envoyés au client. */
  spawnSeq = 0;
  spawnYaw = 0;
  private readonly queue: InputCmd[] = [];
  /** Budget d'entrées : empêche un client d'accélérer sa simulation. */
  private budget = INPUT_BURST;
  /** Entrées rejetées (statistiques / détection d'abus). */
  dropped = 0;
  /** Classe choisie dans le salon. */
  cls: ClassId = DEFAULT_CLASS;
  /** Atout actif : temps restant (s), décompté par le serveur. */
  abilityT = 0;
  /** Recharge de l'atout (s). */
  abilityCd = 0;
  grenades: number = GRENADE.max;
  /** Temps avant la prochaine grenade (s), décompté par le serveur. */
  grenadeCd = 0;
  /** Piégeur : délai avant la prochaine pose de mine (s). */
  mineCd = 0;
  /** Touches de l'entrée précédente (détection des appuis). */
  prevKeys = 0;
  /** Position montrée à l'adversaire pendant le Camouflage (dernière position visible). */
  ghost: { x: number; y: number; z: number; yaw: number; pitch: number } | null = null;
  /** Distance au sol accumulée pour les bruits de pas du radar. */
  radarStep = 0;
  /** Bedwars : lit en cours de destruction (emplacement de son propriétaire, -1 : aucun) et temps passé dessus (s). */
  breakTarget = -1;
  breakT = 0;
  /** Heure serveur de la dernière entrée traitée (une touche maintenue n'est prise en compte que si le joueur envoie encore ses entrées). */
  lastInputAt = 0;
  /** Dernier adversaire qui a touché ce joueur et quand (heure serveur) : crédit d'une chute dans le vide. */
  lastHitBy: PlayerSlot | null = null;
  lastHitAt = 0;
  /** Bedwars : pièces, armure (points qui encaissent les dégâts avant la vie) et temps passé dans la forge centrale. */
  coins = 0;
  armor = 0;
  centerT = 0;
  /** Bedwars : éliminé (plus de réapparition). */
  out = false;
  /** Bedwars : blocs en réserve (laine, pierre) et délai avant la prochaine pose (s). */
  wool = 0;
  stone = 0;
  placeT = 0;
  /** Bedwars : révision des blocs déjà envoyée à ce joueur (-1 : liste complète à envoyer). */
  sentBlockRev = -1;
  /** Chasse : dernière position montrée à l'adversaire quand la proie était visible. */
  huntSeen: { x: number; y: number; z: number; yaw: number; pitch: number } | null = null;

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
