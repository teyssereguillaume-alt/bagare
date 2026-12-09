/**
 * Simulation autoritaire d'une arène pour une salle : déplacements, tirs,
 * projectiles, grenades, atouts de classe, trousses de soin, dégâts.
 * Ne gère pas les manches (voir rooms/Room.ts).
 */
import { BEDWARS, BEDWARS_START_WEAPONS, ECONOMY, TEAM_COUNT, VOID_WEAPON, baseLayout, shopItem } from '@shared/constants/bedwars';
import { ARMOR_DAMAGE_FACTOR, RADAR_STEP_DISTANCE, classIndex, getClass } from '@shared/constants/classes';
import {
  CENTER_TO_FEET,
  EYE_HEIGHT,
  PLAYER_HALF_HEIGHT,
  PLAYER_RADIUS,
  GRENADE,
  LAG_COMP_MAX_MS,
  MAX_HEALTH,
  MAX_HORIZONTAL_SPEED,
  MEDKIT,
  SIM_DT,
} from '@shared/constants/game';
import { HIDESEEK } from '@shared/constants/hideseek';
import { HUNT, STANCE, type HuntPart } from '@shared/constants/hunt';
import { KNIFE, KNIFE_WEAPON } from '@shared/constants/knife';
import { EXPLOSIVE, MINE, NO_WEAPON } from '@shared/constants/trapper';
import { WEAPONS, effectiveSpread } from '@shared/constants/weapons';
import { DEFAULT_MODE, ZONE, getMode, startWeapon, type ModeConfig } from '@shared/constants/modes';
import type { MapDef } from '@shared/maps/types';
import { distanceToBody, proneSamples, rayPlayer, rayProne, type Vec3 } from '@shared/sim/hitbox';
import { createHuntWalls, type HuntHole, type HuntWall } from '@shared/sim/huntWall';
import { disguisesFor, rayDisguise, type DisguiseDef } from '@shared/sim/disguise';
import { resolveMelee, type MeleeTarget } from '@shared/sim/melee';
import { PhysicsWorld } from '@shared/sim/physicsWorld';
import {
  BLOCK,
  BLOCK_TYPES,
  STONE,
  WOOL,
  cellOverlapsPlayer,
  crackStage,
  findBlockCell,
  packBlock,
  cellKey,
  type BlockType,
} from '@shared/sim/blocks';
import { ownsWeapon, refillAmmo } from '@shared/sim/state';
import { aimDirection, stepPlayer } from '@shared/sim/step';
import {
  KEY,
  SNAP_FLAG,
  type AbilityEvent,
  type BedEvent,
  type BedwarsSnap,
  type BlockDelta,
  type ExplosionEvent,
  type FlashEvent,
  type SlashEvent,
  type HuntSnap,
  type HideSeekSnap,
  type HideSeekStep,
  type HuntStep,
  type InputCmd,
  type MineSnap,
  type PickupEvent,
  type PingEvent,
  type PlayerSlot,
  type PlayerSnap,
  type ProjectileSnap,
  type ShotEvent,
  type Snapshot,
  type ZoneSnap,
  SLOTS,
} from '@shared/types/protocol';
import { shotRandom } from '@shared/sim/spread';
import { pointBoxDistance, spawnCandidates } from '@shared/sim/spawnGrid';
import type { BoxDef } from '@shared/maps/types';
import { bodyTarget, eyePosition, explosionDamage, resolveHitscan, spreadDirection, type HitTarget } from './Combat';
import { LagHistory } from './LagHistory';
import { ServerPlayer } from './ServerPlayer';

export interface DamageInfo {
  attacker: PlayerSlot | null;
  victim: PlayerSlot;
  damage: number;
  headshot: boolean;
  weapon: number;
  from: Vec3;
  at: Vec3;
  armored?: boolean;
}

export interface ArenaEvents {
  shot(ev: ShotEvent): void;
  damage(info: DamageInfo, killed: boolean): void;
  explosion(ev: ExplosionEvent): void;
  ability(ev: AbilityEvent): void;
  ping(to: PlayerSlot, ev: PingEvent): void;
  pickup(ev: PickupEvent): void;
  /** Chasse : la balle du chasseur a été résolue. */
  huntShot?(r: HuntShotResult): void;
  /** Cache-cache : une flashbang a éclaté. */
  flash?(ev: FlashEvent): void;
  /** Corps à corps : coup de couteau. */
  slash?(ev: SlashEvent): void;
  /** Bedwars : un lit a été détruit. */
  bed?(ev: BedEvent): void;
}

export interface HuntShotResult {
  shooter: PlayerSlot;
  part: HuntPart | null;
  points: number;
  at: Vec3 | null;
  holes: HuntHole[];
}

/** État du cache-cache dans l'arène (manche en cours). */
export interface HideSeekState {
  seeker: PlayerSlot;
  step: HideSeekStep;
  /** Déguisement de chaque joueur caché (index dans le catalogue de l'arène ; -1 : chercheur). */
  disguise: number[];
  /** Heure serveur à laquelle le bouton de déguisement de chacun est de nouveau disponible. */
  disguiseReadyAt: number[];
  /** Heure serveur du prochain indice (0 : aucun) et nombre d'indices donnés. */
  nextHint: number;
  hints: number;
  /** Heure serveur à laquelle la flashbang de chacun est de nouveau disponible. */
  flashReadyAt: number[];
  /** Heure serveur de fin d'aveuglement du chercheur (0 : jamais aveuglé) et durée (ms serveur). */
  blindUntil: number;
  blindMs: number;
  /** Position de chaque joueur caché au moment de l'aveuglement (seule envoyée au chercheur aveuglé). */
  blindSeen: (Pose | null)[];
}

/** État du mode Chasse dans l'arène (murets, trous, tour en cours). */
export interface HuntState {
  walls: [HuntWall, HuntWall];
  holes: HuntHole[];
  shooter: PlayerSlot;
  step: HuntStep;
  turn: number;
}

type Pose = { x: number; y: number; z: number; yaw: number; pitch: number };

/** Coordonnée arrondie au millimètre (identique côté client après transmission). */
const mm = (v: number): number => Math.round(v * 1000) / 1000;

interface Projectile {
  id: number;
  owner: PlayerSlot;
  pos: Vec3;
  vel: Vec3;
  age: number;
  weapon: number;
}

interface Grenade {
  id: number;
  owner: PlayerSlot;
  pos: Vec3;
  vel: Vec3;
  age: number;
  /** Flashbang du cache-cache (aveugle au lieu d'exploser). */
  flash?: boolean;
}

/** Mine du piégeur. */
interface Mine {
  id: number;
  owner: PlayerSlot;
  /** Point de pose (sur la surface) et normale de la surface. */
  pos: Vec3;
  normal: Vec3;
  /** Centre de détection et d'explosion (un peu au-dessus de la surface). */
  probe: Vec3;
  /** Horloge de l'arène : fin de l'armement, puis explosion (0 : pas déclenchée). */
  armedAt: number;
  blowAt: number;
}

interface Medkit {
  id: number;
  pos: Vec3;
  /** Horloge de l'arène à laquelle la trousse réapparaît (0 : disponible). */
  respawnAt: number;
}

interface BlastConfig {
  splashRadius: number;
  splashDamage: number;
  directDamage: number;
  selfDamageFactor: number;
  /** Les dégâts viennent du point d'explosion (mine) et non du tireur. */
  fromCenter?: boolean;
}

/** Arme du mode Chasse : le sniper. */
const HUNT_WEAPON = 3;

export class Arena {
  readonly physics: PhysicsWorld;
  /** Un joueur par emplacement ; seuls les joueurs actifs (`inGame`) participent. */
  readonly players: ServerPlayer[] = SLOTS.map((s) => new ServerPlayer(s));
  readonly history = new LagHistory();
  private projectiles: Projectile[] = [];
  private grenades: Grenade[] = [];
  private mines: Mine[] = [];
  private medkits: Medkit[] = [];
  private nextProjectileId = 1;
  private nextMedkitId = 1;
  /** Mort subite : toute touche est fatale. */
  oneHitKill = false;
  /** Les dégâts sont-ils actifs (désactivés entre les manches). */
  damageEnabled = false;
  /** Tirage imposé (tests) ; sinon dispersion déterministe partagée avec le client. */
  private rand: (() => number) | null = null;
  /** Tirage des emplacements de trousses de soin (remplaçable dans les tests). */
  private medkitRand: () => number = Math.random;
  /** Règles du mode de jeu en cours. */
  mode: ModeConfig = getMode(DEFAULT_MODE);
  /** Facteur des durées (tests accélérés). */
  timeScale = 1;
  /** Horloge de l'arène (s), arrêtée quand les dégâts sont désactivés. */
  private clock = 0;
  /** Roi de la colline : centre de la zone (sol) et heure serveur du prochain déplacement. */
  zone: { pos: Vec3; next: number } | null = null;
  /** Mode Chasse (null dans les autres modes). */
  hunt: HuntState | null = null;
  /** Cache-cache (null dans les autres modes). */
  hideSeek: HideSeekState | null = null;
  /** Tirage des déguisements (remplaçable dans les tests). */
  disguiseRandom: () => number = Math.random;
  /** Tirage des points d'apparition (remplaçable par les tests). */
  spawnRandom: () => number = Math.random;
  /** Horloge serveur du dernier tick (délais du cache-cache). */
  private now = 0;
  /** Bedwars : base de chaque emplacement (-1 : aucune) et lit encore debout. */
  bases: number[] = SLOTS.map(() => -1);
  beds: boolean[] = SLOTS.map(() => false);
  /**
   * Bedwars en équipes : équipe de chaque emplacement (-1 : chacun pour soi).
   * Les coéquipiers partagent base, lit, forge et marchand, et ne se blessent pas.
   */
  teams: number[] = SLOTS.map(() => -1);
  /** Bedwars : pièces en attente dans la forge de chaque base, et temps accumulé vers la prochaine. */
  forges: number[] = [];
  private forgeT: number[] = [];
  /** Bedwars : blocs posés (clé de case → propriétaire, type, solidité restante). */
  readonly blocks = new Map<number, { owner: PlayerSlot; type: BlockType; hp: number }>();
  /**
   * Journal des modifications de blocs (paires clé, état ; -1 : retiré) pour
   * n'envoyer à chaque joueur que ce qui a changé. L'entrée n (paire n) porte
   * la révision `blockLogStart + n + 1`.
   */
  private blockLog: number[] = [];
  private blockLogStart = 0;
  blockRev = 0;

  constructor(
    readonly map: MapDef,
    private readonly events: ArenaEvents,
  ) {
    this.physics = new PhysicsWorld(map);
    this.setActive([0, 1]);
  }

  /** Joueurs de la partie (emplacements occupés au début du match). */
  setActive(slots: readonly PlayerSlot[]): void {
    for (const p of this.players) {
      p.active = slots.includes(p.slot);
      if (!p.active) {
        p.sim.alive = false;
        p.sim.frozen = true;
        p.hp = 0;
        p.clearQueue();
      }
    }
  }

  /** Retire un joueur en cours de partie (départ) : il n'est plus simulé ni visible. */
  deactivate(slot: PlayerSlot): void {
    const p = this.players[slot]!;
    if (!p.active) return;
    if (p.abilityT > 0) this.endAbility(p);
    this.mines = this.mines.filter((m) => m.owner !== slot);
    this.beds[slot] = false;
    p.active = false;
    p.sim.alive = false;
    p.sim.frozen = true;
    p.hp = 0;
    p.clearQueue();
  }

  /** Joueurs actifs, dans l'ordre des emplacements. */
  get inGame(): ServerPlayer[] {
    return this.players.filter((p) => p.active);
  }

  get activeSlots(): PlayerSlot[] {
    return this.inGame.map((p) => p.slot);
  }

  /** Mode Chasse (à deux) : l'autre joueur. */
  private opponentOf(slot: PlayerSlot): ServerPlayer {
    return this.inGame.find((p) => p.slot !== slot) ?? this.players[slot === 0 ? 1 : 0]!;
  }

  /** Permet des tests déterministes. */
  setRandom(fn: () => number): void {
    this.rand = fn;
  }

  setMedkitRandom(fn: () => number): void {
    this.medkitRand = fn;
  }

  /** Début de match : grenades rendues. */
  resetForMatch(): void {
    for (const p of this.inGame) {
      p.grenades = this.grenadesFor(p) ? GRENADE.max : 0;
      p.grenadeCd = 0;
    }
    this.mines = [];
    this.hideSeek = null;
    this.hunt = this.mode.hunt ? { walls: createHuntWalls(), holes: [], shooter: 0, step: 'hide', turn: 0 } : null;
    this.assignBases();
  }

  // ------------------------------------------------------------------ Bedwars
  /**
   * Bedwars : une base par joueur, les plus écartées possible (tournées au
   * hasard autour de l'archipel), chacune avec son lit debout.
   */
  private assignBases(): void {
    this.clearBlocks();
    this.bases = SLOTS.map(() => -1);
    this.beds = SLOTS.map(() => false);
    const all = this.map.bases ?? [];
    this.forges = all.map(() => 0);
    this.forgeT = all.map(() => 0);
    for (const p of this.players) {
      p.coins = ECONOMY.start;
      p.armor = 0;
      p.centerT = 0;
      p.out = false;
    }
    if (!this.mode.bedwars || all.length === 0) return;
    const live = this.inGame;
    const turn = Math.min(all.length - 1, Math.floor(this.spawnRandom() * all.length));
    if (this.teamMode) {
      // Équipes : une base par équipe, face à face ; chaque coéquipier y a « son » lit (le même).
      const layout = baseLayout(Math.min(TEAM_COUNT, all.length));
      for (const p of live) {
        const t = this.teams[p.slot]!;
        if (t < 0 || t >= layout.length) continue;
        this.bases[p.slot] = (layout[t]! + turn) % all.length;
        this.beds[p.slot] = true;
      }
      return;
    }
    const layout = baseLayout(Math.min(live.length, all.length));
    live.forEach((p, i) => {
      if (i >= layout.length) return;
      this.bases[p.slot] = (layout[i]! + turn) % all.length;
      this.beds[p.slot] = true;
    });
  }

  /** Partie en équipes (Bedwars) : au moins un joueur actif a une équipe. */
  get teamMode(): boolean {
    return this.mode.bedwars && this.inGame.some((p) => this.teams[p.slot]! >= 0);
  }

  /** Coéquipiers actifs d'un joueur (lui compris), dans l'ordre des emplacements. */
  private teamOf(slot: PlayerSlot): ServerPlayer[] {
    const b = this.bases[slot]!;
    if (b < 0) return [this.players[slot]!];
    return this.inGame.filter((p) => this.bases[p.slot] === b);
  }

  /** Lit d'un joueur (boîte au sol), null s'il n'a pas de base. */
  bedBox(slot: PlayerSlot): BoxDef | null {
    const b = this.bases[slot]!;
    const def = b >= 0 ? this.map.bases?.[b] : undefined;
    if (!def) return null;
    const [w, h, l] = BEDWARS.bedSize;
    return { kind: 'crate', pos: [...def.bed.pos], size: [w, h, l], rot: { axis: 'y', angle: def.bed.yaw } };
  }

  /** Point d'apparition de la base d'un joueur (Bedwars). */
  private baseSpawn(slot: PlayerSlot): { pos: Vec3; yaw: number } | null {
    const b = this.bases[slot]!;
    const def = b >= 0 ? this.map.bases?.[b] : undefined;
    if (!def) return null;
    // Coéquipiers côte à côte (décalés sur la largeur de l'île), jamais l'un dans l'autre.
    const k = Math.max(0, this.teamOf(slot).findIndex((p) => p.slot === slot));
    const t = [0, 1.4, -1.4, 2.8, -2.8][k % 5]!;
    const yaw = def.spawn.yaw;
    const pos: Vec3 = [def.spawn.pos[0] + t * Math.cos(yaw), def.spawn.pos[1], def.spawn.pos[2] - t * Math.sin(yaw)];
    return { pos, yaw };
  }

  /**
   * Lit adverse à portée du joueur (ses yeux à moins de 2,5 m du lit, rien
   * entre les deux) : le plus proche. -1 : aucun.
   */
  bedInReach(p: ServerPlayer): number {
    if (!this.mode.bedwars || !p.sim.alive) return -1;
    const eye = eyePosition(p.sim);
    let best = -1;
    let bestD = Infinity;
    for (const o of this.inGame) {
      if (!this.isEnemy(p.slot, o.slot) || !this.beds[o.slot]) continue;
      const box = this.bedBox(o.slot);
      if (!box) continue;
      const d = pointBoxDistance(eye, box);
      if (d > BEDWARS.breakRange || d >= bestD) continue;
      const top: Vec3 = [box.pos[0], box.pos[1] + box.size[1] / 2, box.pos[2]];
      if (!this.physics.lineOfSight(eye, top)) continue;
      best = o.slot;
      bestD = d;
    }
    return best;
  }

  /**
   * Destruction des lits : il faut maintenir la touche F 2 s sur le même lit
   * (à portée). Relâcher, s'éloigner, changer de lit ou être touché remet le
   * compteur à zéro. Décompté par le serveur (horloge du tick).
   */
  private updateBeds(dt: number): void {
    if (!this.mode.bedwars) return;
    for (const p of this.inGame) {
      const fresh = this.now - p.lastInputAt <= BEDWARS.holdGrace * 1000;
      const holding = this.damageEnabled && this.canAct(p) && fresh && (p.prevKeys & KEY.use) !== 0;
      const target = holding ? this.bedInReach(p) : -1;
      if (target < 0) {
        p.breakTarget = -1;
        p.breakT = 0;
        continue;
      }
      if (target !== p.breakTarget) {
        p.breakTarget = target;
        p.breakT = 0;
      }
      p.breakT += dt;
      if (p.breakT >= BEDWARS.breakTime * this.timeScale) {
        p.breakTarget = -1;
        p.breakT = 0;
        this.destroyBed(target as PlayerSlot, p.slot);
      }
    }
  }

  /**
   * Détruit le lit d'un joueur (`by` null : fin du temps, ou départ). En
   * équipes, c'est le lit de toute l'équipe : un seul événement.
   */
  destroyBed(owner: PlayerSlot, by: PlayerSlot | null): void {
    if (!this.beds[owner]) return;
    const mates = this.teamOf(owner).map((p) => p.slot);
    if (!mates.includes(owner)) mates.push(owner);
    for (const s of mates) this.beds[s] = false;
    if (by !== null) this.players[by]!.coins += ECONOMY.bed;
    for (const p of this.inGame) if (p.breakTarget >= 0 && mates.includes(p.breakTarget as PlayerSlot)) {
      p.breakTarget = -1;
      p.breakT = 0;
    }
    this.events.bed?.({ owner, by });
  }

  /** Fin du temps des lits : tous ceux encore debout tombent. */
  destroyAllBeds(): void {
    for (const p of this.inGame) if (this.beds[p.slot]) this.destroyBed(p.slot, null);
  }

  /** Bedwars : le joueur est éliminé (sa forge cesse de produire). */
  markOut(slot: PlayerSlot): void {
    this.players[slot]!.out = true;
  }

  /** Bedwars : récompense d'une élimination (définitive ou non). */
  rewardKill(killer: PlayerSlot, final: boolean): void {
    if (!this.mode.bedwars) return;
    this.players[killer]!.coins += final ? ECONOMY.finalKill : ECONOMY.kill;
  }

  /** Bedwars : équipement de départ (début de partie, chaque réapparition) : pistolet seul, ni grenade ni armure. */
  private bedwarsKit(p: ServerPlayer): void {
    p.sim.owned = BEDWARS_START_WEAPONS;
    p.sim.weapon = 0;
    p.grenades = 0;
    p.grenadeCd = 0;
    p.armor = 0;
    p.wool = BLOCK.startWool;
    p.stone = 0;
    p.placeT = 0;
  }

  /**
   * Bedwars : production des forges (bases des joueurs encore en jeu),
   * ramassage en marchant dessus (n'importe quel joueur, même un pillard),
   * revenu de la forge centrale pour qui reste au pied du rocher.
   */
  private updateEconomy(dt: number): void {
    const defs = this.map.bases;
    if (!this.mode.bedwars || !defs || !this.damageEnabled) return;
    const every = (sec: number) => sec * this.timeScale;
    // Une forge par base encore occupée (les coéquipiers la partagent : elle ne produit pas plus vite).
    const occupied = new Set<number>();
    for (const p of this.inGame) if (this.bases[p.slot]! >= 0 && !p.out) occupied.add(this.bases[p.slot]!);
    for (const b of occupied) {
      if (this.forges[b]! >= ECONOMY.forgeMax) {
        this.forgeT[b] = 0;
        continue;
      }
      this.forgeT[b] = this.forgeT[b]! + dt;
      while (this.forgeT[b]! >= every(ECONOMY.forgeEvery) && this.forges[b]! < ECONOMY.forgeMax) {
        this.forgeT[b] = this.forgeT[b]! - every(ECONOMY.forgeEvery);
        this.forges[b] = this.forges[b]! + 1;
      }
    }
    for (const p of this.inGame) {
      const s = p.sim;
      if (!s.alive) {
        p.centerT = 0;
        continue;
      }
      const feet = s.y - CENTER_TO_FEET;
      defs.forEach((d, i) => {
        if (this.forges[i]! <= 0) return;
        if (Math.hypot(s.x - d.forge[0], s.z - d.forge[2]) > ECONOMY.forgeRadius || Math.abs(feet - d.forge[1]) > 1.5) return;
        p.coins += this.forges[i]!;
        this.forges[i] = 0;
      });
      if (Math.hypot(s.x, s.z) <= ECONOMY.centerRadius && Math.abs(feet) < 1.5) {
        p.centerT += dt;
        while (p.centerT >= every(ECONOMY.centerEvery)) {
          p.centerT -= every(ECONOMY.centerEvery);
          p.coins++;
        }
      } else p.centerT = 0;
    }
  }

  /** Le joueur est-il assez près du marchand de sa base pour acheter ? */
  nearMerchant(p: ServerPlayer): boolean {
    const b = this.bases[p.slot]!;
    const def = b >= 0 ? this.map.bases?.[b] : undefined;
    if (!def || !p.sim.alive) return false;
    const m = def.merchant.pos;
    return Math.hypot(p.sim.x - m[0], p.sim.z - m[2]) <= ECONOMY.merchantRange && Math.abs(p.sim.y - CENTER_TO_FEET - m[1]) < 1.5;
  }

  /**
   * Bedwars : achat chez le marchand. Vérifié par le serveur : partie en
   * cours, joueur vivant à côté du marchand de sa base, pièces suffisantes,
   * achat utile (arme pas déjà possédée, armure, grenades ou vie pas au maximum).
   */
  buy(slot: PlayerSlot, itemId: string): { ok: true; coins: number } | { ok: false; msg: string } {
    const p = this.players[slot]!;
    const item = shopItem(itemId);
    if (!this.mode.bedwars || !item) return { ok: false, msg: 'Article inconnu' };
    if (!p.active || !p.sim.alive || !this.damageEnabled) return { ok: false, msg: 'Boutique fermée pour le moment' };
    if (!this.nearMerchant(p)) return { ok: false, msg: 'Trop loin du marchand' };
    const lack = item.price - p.coins;
    if (lack > 0) return { ok: false, msg: `Il te manque ${lack} pièce${lack > 1 ? 's' : ''}` };
    const s = p.sim;
    if (item.blocks) {
      const [type, count] = item.blocks;
      const max = BLOCK.carry[type]!;
      const have = type === STONE ? p.stone : p.wool;
      if (have >= max) return { ok: false, msg: `Réserve pleine (${max} au plus)` };
      if (type === STONE) p.stone = Math.min(max, have + count);
      else p.wool = Math.min(max, have + count);
    } else if (item.weapon >= 0) {
      if (ownsWeapon(s, item.weapon)) return { ok: false, msg: 'Tu as déjà cette arme' };
      s.owned |= 1 << item.weapon;
      const w = WEAPONS[item.weapon]!;
      s.mag[item.weapon] = w.magSize;
      s.reserve[item.weapon] = w.reserve;
    } else if (item.id === 'armor') {
      if (p.armor >= ECONOMY.armorMax) return { ok: false, msg: 'Armure déjà au maximum' };
      p.armor = Math.min(ECONOMY.armorMax, p.armor + 50);
    } else if (item.id === 'grenade') {
      if (p.grenades >= ECONOMY.grenadeMax) return { ok: false, msg: `${ECONOMY.grenadeMax} grenades au plus` };
      p.grenades++;
    } else if (item.id === 'heal') {
      if (p.hp >= MAX_HEALTH) return { ok: false, msg: 'Ta vie est déjà pleine' };
      p.hp = MAX_HEALTH;
    } else if (item.id === 'ammo') {
      const missing = WEAPONS.some((w, i) => ownsWeapon(s, i) && s.reserve[i]! < w.reserve);
      if (!missing) return { ok: false, msg: 'Tes réserves sont pleines' };
      WEAPONS.forEach((w, i) => {
        if (ownsWeapon(s, i)) s.reserve[i] = Math.max(s.reserve[i]!, w.reserve);
      });
    }
    p.coins -= item.price;
    return { ok: true, coins: p.coins };
  }


  private bedwarsSnap(forSlot: PlayerSlot | null): BedwarsSnap | undefined {
    if (!this.mode.bedwars) return undefined;
    const me = forSlot === null ? null : this.players[forSlot]!;
    const target = me && me.active ? (me.breakTarget >= 0 ? me.breakTarget : this.bedInReach(me)) : -1;
    const progress = me && me.breakTarget >= 0 ? Math.min(1, me.breakT / (BEDWARS.breakTime * this.timeScale)) : 0;
    return {
      b: this.bases.slice(),
      a: this.beds.map((v) => (v ? 1 : 0)),
      p: Math.round(progress * 100) / 100,
      t: target,
      c: me ? me.coins : 0,
      ar: me ? me.armor : 0,
      f: this.forges.slice(),
      m: me && me.active ? (this.nearMerchant(me) ? 1 : 0) : 0,
      bl: me ? [me.wool, me.stone] : [0, 0],
      ...(me ? this.blockDelta(me) : {}),
    };
  }

  // ------------------------------------------------------------------ Blocs (Bedwars)
  /** Deux joueurs sont-ils adversaires ? (Bedwars en équipes : pas entre coéquipiers.) */
  isEnemy(a: PlayerSlot, b: PlayerSlot): boolean {
    if (a === b) return false;
    const ta = this.teams[a]!;
    return !(this.mode.bedwars && ta >= 0 && ta === this.teams[b]);
  }

  private logBlock(key: number, state: number): void {
    this.blockRev++;
    this.blockLog.push(key, state);
    // Journal borné : les joueurs trop en retard recevront la liste complète.
    if (this.blockLog.length > 8192) {
      const drop = 2048;
      this.blockLog.splice(0, drop * 2);
      this.blockLogStart += drop;
    }
  }

  /** Retire tous les blocs (début de partie). */
  clearBlocks(): void {
    this.blocks.clear();
    this.physics.clearBlocks();
    this.blockRev++;
    this.blockLog = [];
    this.blockLogStart = this.blockRev;
  }

  /** Le prochain instantané de ce joueur contiendra la liste complète des blocs. */
  resyncBlocks(slot: PlayerSlot): void {
    this.players[slot]!.sentBlockRev = -1;
  }

  /** Modifications de blocs à envoyer à un joueur (et note qu'elles sont envoyées). */
  private blockDelta(p: ServerPlayer): { bk?: BlockDelta } {
    if (p.sentBlockRev === this.blockRev) return {};
    let bk: BlockDelta;
    if (p.sentBlockRev < this.blockLogStart || p.sentBlockRev > this.blockRev) {
      const o: number[] = [];
      for (const [key, b] of this.blocks) o.push(key, this.blockState(b));
      bk = { from: -1, r: this.blockRev, full: 1, o };
    } else {
      bk = { from: p.sentBlockRev, r: this.blockRev, o: this.blockLog.slice((p.sentBlockRev - this.blockLogStart) * 2) };
    }
    p.sentBlockRev = this.blockRev;
    return { bk };
  }

  private blockState(b: { owner: PlayerSlot; type: BlockType; hp: number }): number {
    return packBlock(b.owner, b.type, crackStage(b.hp, BLOCK_TYPES[b.type]!.hp));
  }

  /**
   * Pose d'un bloc (bouton de tir en mode construction). Le serveur choisit la
   * case comme l'aperçu du client, puis vérifie : réserve, nombre de blocs,
   * personne dans la case, ni lit dedans ni lit adverse trop près.
   * Renvoie null si le bloc est posé, sinon la raison du refus.
   */
  placeBlock(p: ServerPlayer, type: BlockType): 'stock' | 'full' | 'cell' | 'player' | 'bed' | null {
    const have = type === STONE ? p.stone : p.wool;
    if (have <= 0) return 'stock';
    if (this.blocks.size >= BLOCK.max) return 'full';
    const s = p.sim;
    const feet: Vec3 = [s.x, s.y - CENTER_TO_FEET, s.z];
    const cell = findBlockCell(this.physics, eyePosition(s), aimDirection(s.yaw, s.pitch) as Vec3, feet);
    if (!cell) return 'cell';
    const [i, j, k] = cell;
    const key = cellKey(i, j, k);
    if (this.blocks.has(key)) return 'cell';
    const height = CENTER_TO_FEET + PLAYER_HALF_HEIGHT + PLAYER_RADIUS;
    for (const o of this.inGame) {
      if (!o.sim.alive) continue;
      if (cellOverlapsPlayer(i, j, k, [o.sim.x, o.sim.y - CENTER_TO_FEET, o.sim.z], PLAYER_RADIUS + 0.02, height)) return 'player';
    }
    const c: Vec3 = [i + 0.5, j + 0.5, k + 0.5];
    for (const o of this.inGame) {
      const bed = this.bedBox(o.slot);
      if (!bed) continue;
      if (pointBoxDistance(c, bed) < 0.5) return 'bed';
      if (this.beds[o.slot] && this.isEnemy(p.slot, o.slot) && Math.hypot(c[0] - bed.pos[0], c[2] - bed.pos[2]) < BLOCK.enemyBedClearance) {
        return 'bed';
      }
    }
    this.addBlockAt(key, p.slot, type);
    if (type === STONE) p.stone--;
    else p.wool--;
    return null;
  }

  /** Ajoute un bloc dans une case (sans vérification : pose validée, tests). */
  addBlockAt(key: number, owner: PlayerSlot, type: BlockType): void {
    if (this.blocks.has(key)) return;
    const b = { owner, type, hp: BLOCK_TYPES[type]!.hp };
    this.blocks.set(key, b);
    this.physics.addBlock(key);
    this.logBlock(key, this.blockState(b));
  }

  /** Pose continue : bouton de tir maintenu en mode construction, un bloc toutes les `placeDelay` s. */
  private updateBuild(p: ServerPlayer, keys: number): void {
    p.placeT = Math.max(0, p.placeT - SIM_DT);
    if ((keys & KEY.build) === 0 || (keys & KEY.fire) === 0 || p.placeT > 0) return;
    if (!this.damageEnabled || !this.canAct(p)) return;
    const type: BlockType = (keys & KEY.stone) !== 0 ? STONE : WOOL;
    if (this.placeBlock(p, type) === null) p.placeT = BLOCK.placeDelay;
  }

  /** Dégâts infligés à un bloc (arme, explosion) ; il se fissure puis se brise. */
  damageBlock(key: number, dmg: number): void {
    const b = this.blocks.get(key);
    if (!b || dmg <= 0 || !this.damageEnabled) return;
    const before = this.blockState(b);
    b.hp -= dmg;
    if (b.hp <= 0) {
      this.blocks.delete(key);
      this.physics.removeBlock(key);
      this.logBlock(key, -1);
      return;
    }
    const after = this.blockState(b);
    if (after !== before) this.logBlock(key, after);
  }

  /** Souffle d'une explosion sur les blocs proches (sans abri : le souffle passe entre les blocs). */
  private blastBlocks(center: Vec3, radius: number, damage: number): void {
    if (this.blocks.size === 0) return;
    const hits: [number, number][] = [];
    const lo = (v: number) => Math.floor(v - radius);
    const hi = (v: number) => Math.floor(v + radius);
    for (let i = lo(center[0]); i <= hi(center[0]); i++) {
      for (let j = lo(center[1]); j <= hi(center[1]); j++) {
        for (let k = lo(center[2]); k <= hi(center[2]); k++) {
          const key = cellKey(i, j, k);
          const b = this.blocks.get(key);
          if (!b) continue;
          // Distance du centre de l'explosion au cube de la case.
          const dx = Math.max(i - center[0], 0, center[0] - i - 1);
          const dy = Math.max(j - center[1], 0, center[1] - j - 1);
          const dz = Math.max(k - center[2], 0, center[2] - k - 1);
          const d = Math.hypot(dx, dy, dz);
          if (d >= radius) continue;
          hits.push([key, damage * (1 - d / radius) * BLOCK_TYPES[b.type]!.blastFactor]);
        }
      }
    }
    for (const [key, dmg] of hits) this.damageBlock(key, dmg);
  }

  // ------------------------------------------------------------------ Cache-cache
  /** Catalogue des déguisements de l'arène. */
  get disguises(): readonly DisguiseDef[] {
    return disguisesFor(this.map);
  }

  /** Joueurs cachés de la manche (tous sauf le chercheur), trouvés ou non. */
  get hiders(): ServerPlayer[] {
    const h = this.hideSeek;
    return h ? this.inGame.filter((p) => p.slot !== h.seeker) : [];
  }

  /** Joueurs cachés pas encore trouvés. */
  get hidersLeft(): ServerPlayer[] {
    return this.hiders.filter((p) => p.sim.alive);
  }

  /** Tire un déguisement au hasard, différent de `except`. */
  private randomDisguise(except: number): number {
    const n = this.disguises.length;
    if (n <= 1) return 0;
    let k = Math.min(n - 2, Math.floor(this.disguiseRandom() * (n - 1)));
    if (except >= 0 && k >= except) k++;
    return Math.min(n - 1, Math.max(0, k));
  }

  /**
   * Nouvelle manche de cache-cache (après resetForRound) : le joueur caché
   * reçoit un déguisement au hasard et perd ses armes ; le chercheur n'a pas
   * de lance-roquettes.
   */
  setHideSeekRound(seeker: PlayerSlot, nowMs: number): void {
    if (!this.mode.hideSeek) return;
    this.hideSeek = {
      seeker,
      step: 'hide',
      disguise: SLOTS.map(() => -1),
      disguiseReadyAt: SLOTS.map(() => nowMs),
      nextHint: 0,
      hints: 0,
      flashReadyAt: SLOTS.map(() => nowMs),
      blindUntil: 0,
      blindMs: 0,
      blindSeen: SLOTS.map(() => null),
    };
    for (const p of this.inGame) if (p.slot !== seeker) this.hideSeek.disguise[p.slot] = this.randomDisguise(-1);
    for (const p of this.inGame) {
      const s = p.sim;
      if (p.slot === seeker) {
        s.stance = STANCE.free;
        const banned = HIDESEEK.bannedWeapon;
        s.mag[banned] = 0;
        s.reserve[banned] = 0;
        if (s.weapon === banned) s.weapon = 1;
      } else {
        s.stance = STANCE.prop;
        s.aiming = false;
      }
    }
    this.applyHideSeekStep();
  }

  setHideSeekStep(step: HideSeekStep, nowMs: number): void {
    const h = this.hideSeek;
    if (!h) return;
    h.step = step;
    if (step === 'seek') {
      h.nextHint = nowMs + HIDESEEK.hintEvery * 1000 * this.timeScale;
      h.hints = 0;
    }
    this.applyHideSeekStep();
  }

  /** Gel selon l'étape : pendant « hide », seul le joueur caché bouge (le chercheur a les yeux bandés). */
  applyHideSeekStep(): void {
    const h = this.hideSeek;
    if (!h) return;
    for (const p of this.inGame) {
      p.sim.frozen = p.slot === h.seeker && h.step === 'hide';
      if (p.sim.frozen) p.sim.aiming = false;
    }
    this.damageEnabled = h.step === 'seek';
  }

  /** Décale les échéances du cache-cache (reprise après une pause). */
  shiftHideSeek(ms: number): void {
    const h = this.hideSeek;
    if (!h) return;
    for (const i of SLOTS) {
      h.disguiseReadyAt[i]! += ms;
      h.flashReadyAt[i]! += ms;
    }
    if (h.nextHint > 0) h.nextHint += ms;
    if (h.blindUntil > 0) h.blindUntil += ms;
  }

  /** Le chercheur est-il (encore) aveuglé ? Pendant le fondu final, la vue revient. */
  seekerBlind(nowMs = this.now): boolean {
    const h = this.hideSeek;
    return !!h && h.blindUntil > 0 && nowMs < h.blindUntil - h.blindMs * HIDESEEK.flashFade;
  }

  /** Touche G du joueur caché : lance une flashbang (pendant la recherche, recharge de 15 s). */
  private tryFlash(p: ServerPlayer): void {
    const h = this.hideSeek!;
    if (p.slot === h.seeker || h.step !== 'seek' || !this.canAct(p) || this.now < h.flashReadyAt[p.slot]!) return;
    h.flashReadyAt[p.slot] = this.now + HIDESEEK.flashCooldown * 1000 * this.timeScale;
    this.launchGrenade(p, true);
  }

  /**
   * Éclair de la flashbang : le chercheur est aveuglé s'il voit l'éclair (rien
   * entre l'éclair et ses yeux, à portée). Les joueurs cachés ne sont pas éblouis.
   */
  private flashBang(center: Vec3, by: PlayerSlot): void {
    const h = this.hideSeek;
    if (!h) return;
    const sk = this.players[h.seeker];
    const eye = eyePosition(sk.sim);
    const d = Math.hypot(eye[0] - center[0], eye[1] - center[1], eye[2] - center[2]);
    const blinded = sk.sim.alive && h.step === 'seek' && d <= HIDESEEK.flashRange && this.physics.lineOfSight(center, eye);
    const ms = HIDESEEK.flashBlind * 1000 * this.timeScale;
    if (blinded) {
      // Si l'éclair le surprend en pleine vue, il garde l'image du dernier endroit où il a vu chacun.
      if (!this.seekerBlind()) {
        for (const p of this.hiders) {
          const s = p.sim;
          h.blindSeen[p.slot] = { x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch };
        }
      }
      h.blindUntil = this.now + ms;
      h.blindMs = ms;
    }
    this.events.flash?.({ by, pos: center, blinded, dur: blinded ? ms / 1000 : 0 });
  }

  /** Touche E du joueur caché : nouveau déguisement au hasard (recharge de 30 s). */
  private tryDisguise(p: ServerPlayer): void {
    const h = this.hideSeek!;
    if (p.slot === h.seeker || !this.canAct(p) || this.now < h.disguiseReadyAt[p.slot]!) return;
    h.disguise[p.slot] = this.randomDisguise(h.disguise[p.slot]!);
    h.disguiseReadyAt[p.slot] = this.now + HIDESEEK.disguiseCooldown * 1000 * this.timeScale;
  }

  /** Hitbox du joueur caché : celle de son déguisement, à sa position (compensée) du moment du tir. */
  private disguiseHitTest(slot: PlayerSlot, pos: Vec3, yaw: number): (o: Vec3, d: Vec3, max: number) => { dist: number; head: boolean } | null {
    const def = this.disguises[Math.max(0, this.hideSeek!.disguise[slot]!)]!;
    const feet: Vec3 = [pos[0], pos[1] - CENTER_TO_FEET, pos[2]];
    return (o, d, max) => {
      const t = rayDisguise(o, d, max, feet, yaw, def);
      return t >= 0 ? { dist: t, head: false } : null;
    };
  }

  private hideSeekSnap(forSlot: PlayerSlot | null, nowMs: number): HideSeekSnap | null {
    const h = this.hideSeek;
    if (!h) return null;
    const mine = forSlot !== null && forSlot !== h.seeker;
    const cd = mine ? Math.max(0, (h.disguiseReadyAt[forSlot]! - nowMs) / 1000 / this.timeScale) : 0;
    const fc = mine ? Math.max(0, (h.flashReadyAt[forSlot]! - nowMs) / 1000 / this.timeScale) : 0;
    const bl = Math.max(0, (h.blindUntil - nowMs) / 1000);
    // Le chercheur ne connaît pas le déguisement tant qu'il n'a pas vu le joueur caché.
    return {
      sk: h.seeker,
      st: h.step,
      d: mine ? h.disguise[forSlot]! : -1,
      cd: Math.round(cd * 10) / 10,
      nh: h.nextHint,
      fc: Math.round(fc * 10) / 10,
      hl: this.hidersLeft.length,
      bl: Math.round(bl * 1000) / 1000,
      bd: bl > 0 ? h.blindMs / 1000 : 0,
    };
  }

  // ------------------------------------------------------------------ Chasse
  /**
   * Nouveau tour de chasse : le chasseur se relève (une seule balle), la proie
   * se met à quatre pattes. Étape « hide » : seule la proie peut bouger.
   */
  setHuntTurn(turn: number, shooter: PlayerSlot): void {
    const h = this.hunt;
    if (!h) return;
    h.turn = turn;
    h.shooter = shooter;
    h.step = 'hide';
    for (const p of this.inGame) {
      const s = p.sim;
      s.aiming = false;
      s.sprinting = false;
      s.reload = 0;
      s.cooldown = 0;
      s.switchT = 0;
      if (p.slot === shooter) {
        s.stance = STANCE.hunter;
        s.weapon = HUNT_WEAPON;
        s.mag[HUNT_WEAPON] = 1;
        s.reserve[HUNT_WEAPON] = 0;
      } else {
        s.stance = STANCE.prone;
        p.huntSeen = { x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch };
      }
    }
    this.applyHuntStep();
  }

  setHuntStep(step: HuntStep): void {
    if (!this.hunt) return;
    this.hunt.step = step;
    this.applyHuntStep();
  }

  /** Gel selon l'étape : le chasseur ne bouge qu'en « aim », la proie jusqu'au résultat. */
  applyHuntStep(): void {
    const h = this.hunt;
    if (!h) return;
    for (const p of this.inGame) {
      p.sim.frozen = p.slot === h.shooter ? h.step !== 'aim' : h.step === 'result';
      if (p.sim.frozen) p.sim.aiming = false;
    }
    this.damageEnabled = h.step === 'aim';
  }

  /** La proie est-elle visible depuis les yeux du chasseur (au-dessus du muret ou par un trou) ? */
  huntVisible(viewer: PlayerSlot, target: PlayerSlot): boolean {
    const h = this.hunt;
    const t = this.players[target].sim;
    if (!h || t.stance !== STANCE.prone) return true;
    const eye = eyePosition(this.players[viewer].sim);
    for (const sp of proneSamples([t.x, t.y, t.z], t.yaw)) {
      if (h.walls[0].blocks(eye, sp) || h.walls[1].blocks(eye, sp)) continue;
      if (this.physics.lineOfSight(eye, sp)) return true;
    }
    return false;
  }

  /**
   * Tir du chasseur : la balle traverse les murets (en y perçant un trou) et
   * touche la proie selon sa silhouette à quatre pattes (compensation de latence).
   */
  private fireHunt(p: ServerPlayer, weaponSlot: number, inputSeq: number, renderTime: number | undefined, nowMs: number): void {
    const h = this.hunt!;
    if (h.step !== 'aim' || p.slot !== h.shooter) return;
    const weapon = WEAPONS[weaponSlot]!;
    const target = this.opponentOf(p.slot);
    const targetSlot = target.slot;
    const latest = this.history.latestTime;
    const rt =
      renderTime !== undefined && Number.isFinite(renderTime) ? Math.max(nowMs - LAG_COMP_MAX_MS, Math.min(nowMs, renderTime)) : nowMs;
    const tpos = rt < latest ? (this.history.sample(targetSlot, rt) ?? this.pos(targetSlot)) : this.pos(targetSlot);
    const tyaw = rt < latest ? (this.history.sampleYaw(targetSlot, rt) ?? target.sim.yaw) : target.sim.yaw;

    const origin = eyePosition(p.sim);
    const aim = aimDirection(p.sim.yaw, p.sim.pitch) as Vec3;
    const spread = effectiveSpread(weapon, p.sim.aiming, Math.hypot(p.sim.vx, p.sim.vz), p.sim.grounded);
    const dir = spreadDirection(aim, spread, this.rand ?? shotRandom(inputSeq)) as Vec3;
    const world = this.physics.raycast(origin, dir, weapon.rangeMax);
    let end = world ? world.dist : weapon.rangeMax;
    const hit = target.sim.stance === STANCE.prone ? rayProne(origin, dir, end, tpos, tyaw) : null;
    if (hit) end = hit.dist;
    const endPoint: Vec3 = [origin[0] + dir[0] * end, origin[1] + dir[1] * end, origin[2] + dir[2] * end];

    // Trous : chaque muret traversé avant le point d'arrivée de la balle.
    const holes: HuntHole[] = [];
    h.walls.forEach((w, i) => {
      const t = w.crossing(origin, dir, end);
      if (t < 0) return;
      const x = mm(origin[0] + dir[0] * t);
      const y = mm(origin[1] + dir[1] * t);
      if (!w.contains(x, y)) return;
      if (w.punch(x, y) > 0) {
        const hole: HuntHole = [i, x, y];
        h.holes.push(hole);
        holes.push(hole);
      }
    });

    this.events.shot({ shooter: p.slot, weapon: weaponSlot, origin, ends: [endPoint], hits: [hit !== null] });
    this.events.huntShot?.({
      shooter: p.slot,
      part: hit ? hit.part : null,
      points: hit ? HUNT.points[hit.part] : 0,
      at: hit ? endPoint : null,
      holes,
    });
  }

  private huntSnap(): HuntSnap | null {
    const h = this.hunt;
    if (!h) return null;
    const flat: number[] = [];
    for (const [w, x, y] of h.holes) flat.push(w, x, y);
    return { sh: h.shooter, st: h.step, n: h.turn, m: HUNT.maxTurns, h: flat };
  }

  /**
   * Points d'apparition d'une manche, un par joueur actif. À deux : la paire
   * `pairIndex` (camps échangés si `swapSides`). À plus de deux : tous les
   * points de la carte, en partant de cette paire, décalés à chaque manche.
   */
  spawnSpots(pairIndex: number, swapSides: boolean): { pos: Vec3; yaw: number }[] {
    const pairs = this.map.spawns;
    const n = this.inGame.length;
    const first = pairs[pairIndex % pairs.length]!;
    if (n <= 2) return swapSides ? [first.b, first.a] : [first.a, first.b];
    const all: { pos: Vec3; yaw: number }[] = [];
    for (let k = 0; k < pairs.length; k++) {
      const pr = pairs[(pairIndex + k) % pairs.length]!;
      all.push(...(swapSides ? [pr.b, pr.a] : [pr.a, pr.b]));
    }
    const out: { pos: Vec3; yaw: number }[] = [];
    for (let i = 0; i < n; i++) out.push(all[(i + pairIndex) % all.length]!);
    return out;
  }

  /** Place les joueurs pour une nouvelle manche. */
  resetForRound(pairIndex: number, swapSides: boolean): void {
    // Chasse : enclos fixes face à face ; ailleurs, apparitions tirées au sort.
    const spots = this.mode.hunt
      ? this.spawnSpots(pairIndex, swapSides)
      : this.mode.bedwars && this.map.bases
        ? this.inGame.map((p) => this.baseSpawn(p.slot) ?? this.pickSpawn([], 0))
        : this.randomSpawns(this.inGame.length);
    this.inGame.forEach((p, idx) => {
      const sp = spots[idx]!;
      const s = p.sim;
      s.x = sp.pos[0];
      s.y = sp.pos[1];
      s.z = sp.pos[2];
      s.vx = s.vy = s.vz = 0;
      s.yaw = sp.yaw;
      s.pitch = 0;
      p.spawnSeq++;
      p.spawnYaw = sp.yaw;
      s.alive = true;
      s.frozen = true;
      s.aiming = false;
      s.sprinting = false;
      s.grounded = false;
      // Piégeur : aucune arme (ni tir, ni visée), seulement ses mines. Corps à corps : couteau seul.
      s.lockedWeapon = this.isTrapper(p) ? NO_WEAPON : this.mode.knife ? KNIFE_WEAPON : startWeapon(this.mode);
      s.weapon = s.lockedWeapon >= 0 ? s.lockedWeapon : 1;
      s.stance = STANCE.free;
      refillAmmo(s);
      p.hp = MAX_HEALTH;
      p.abilityT = 0;
      p.abilityCd = 0;
      p.ghost = null;
      p.radarStep = 0;
      // Une grenade prête au début de chaque manche, puis une toutes les 20 s.
      p.grenades = this.grenadesFor(p) ? GRENADE.max : 0;
      p.grenadeCd = 0;
      p.mineCd = 0;
      p.breakTarget = -1;
      p.breakT = 0;
      p.lastHitBy = null;
      if (this.mode.bedwars) this.bedwarsKit(p);
    });
    this.projectiles = [];
    this.grenades = [];
    this.mines = [];
    this.history.clear();
    this.oneHitKill = this.mode.oneHitKill;
    this.placeMedkits();
  }

  /** Distance visée entre les apparitions, selon la surface de l'arène et le nombre de joueurs. */
  private spawnSpacing(n: number): number {
    const [hx, hz] = this.map.halfSize;
    return Math.sqrt((4 * hx * hz) / Math.max(2, n)) * 0.6;
  }

  private eyeAt(p: Vec3): Vec3 {
    return [p[0], p[1] - CENTER_TO_FEET + EYE_HEIGHT, p[2]];
  }

  /**
   * Tire au sort un point d'apparition loin des positions `others` (au moins
   * `minDist`) et hors de leur vue. Si aucun point ne convient, les exigences
   * baissent peu à peu (distance, puis ligne de vue) : il y a toujours un point.
   */
  private pickSpawn(others: readonly Vec3[], minDist: number): { pos: Vec3; yaw: number } {
    const cands = spawnCandidates(this.map);
    if (cands.length === 0) {
      const sp = this.map.spawns[0]!.a;
      return { pos: [...sp.pos] as Vec3, yaw: sp.yaw };
    }
    let dist = minDist;
    let hidden = true;
    for (let round = 0; round < 12; round++) {
      for (let attempt = 0; attempt < 40; attempt++) {
        const c = cands[Math.min(cands.length - 1, Math.floor(this.spawnRandom() * cands.length))]!;
        if (others.some((o) => Math.hypot(c[0] - o[0], c[2] - o[2]) < dist)) continue;
        if (hidden && others.some((o) => this.physics.lineOfSight(this.eyeAt(c), this.eyeAt(o)))) continue;
        return { pos: [c[0], c[1], c[2]], yaw: this.openYaw(c) };
      }
      dist *= 0.8;
      if (round >= 6) hidden = false;
    }
    const c = cands[Math.floor(this.spawnRandom() * cands.length) % cands.length]!;
    return { pos: [c[0], c[1], c[2]], yaw: this.openYaw(c) };
  }

  /** Orientation à l'apparition : vers le côté le plus dégagé (au hasard parmi les plus ouverts). */
  private openYaw(p: Vec3): number {
    const eye = this.eyeAt(p);
    const dirs: { yaw: number; free: number }[] = [];
    for (let k = 0; k < 8; k++) {
      const yaw = (k / 8) * Math.PI * 2;
      const d: Vec3 = [-Math.sin(yaw), 0, -Math.cos(yaw)];
      const hit = this.physics.raycast(eye, d, 40);
      dirs.push({ yaw, free: hit ? hit.dist : 40 });
    }
    const max = Math.max(...dirs.map((d) => d.free));
    const open = dirs.filter((d) => d.free >= max * 0.75);
    return open[Math.floor(this.spawnRandom() * open.length) % open.length]!.yaw;
  }

  /** Apparitions d'une manche : une par joueur, tirées au sort, éloignées et hors de vue les unes des autres. */
  randomSpawns(n: number): { pos: Vec3; yaw: number }[] {
    const out: { pos: Vec3; yaw: number }[] = [];
    const spacing = this.spawnSpacing(n);
    for (let i = 0; i < n; i++) out.push(this.pickSpawn(out.map((o) => o.pos), spacing));
    return out;
  }

  /**
   * Réapparition (modes continus) : point tiré au sort, loin des adversaires
   * vivants et hors de leur vue si possible. Vie et munitions rechargées, arme
   * imposée conservée.
   */
  respawn(slot: PlayerSlot): void {
    const p = this.players[slot]!;
    const foes = this.inGame.filter((o) => o.slot !== slot && o.sim.alive).map((o): Vec3 => [o.sim.x, o.sim.y, o.sim.z]);
    // Bedwars : on réapparaît dans sa base, près de son lit.
    const best = (this.mode.bedwars ? this.baseSpawn(slot) : null) ?? this.pickSpawn(foes, this.spawnSpacing(this.inGame.length) * 0.8);
    if (!best) return;
    const s = p.sim;
    s.x = best.pos[0];
    s.y = best.pos[1];
    s.z = best.pos[2];
    s.vx = s.vy = s.vz = 0;
    s.yaw = best.yaw;
    s.pitch = 0;
    p.spawnSeq++;
    p.spawnYaw = best.yaw;
    s.alive = true;
    s.frozen = false;
    s.aiming = false;
    s.sprinting = false;
    s.grounded = false;
    refillAmmo(s);
    s.weapon = s.lockedWeapon >= 0 ? s.lockedWeapon : 1;
    // Bedwars : les achats (armes, grenades, armure) sont perdus à la mort ; les pièces restent.
    if (this.mode.bedwars) this.bedwarsKit(p);
    p.hp = MAX_HEALTH;
    p.ghost = null;
    p.abilityT = 0;
    p.radarStep = 0;
    p.breakTarget = -1;
    p.breakT = 0;
    p.lastHitBy = null;
  }

  /** Course aux armes : impose une nouvelle arme (chargée) au joueur. */
  setLockedWeapon(slot: PlayerSlot, weapon: number): void {
    const s = this.players[slot]!.sim;
    if (s.lockedWeapon === weapon) return;
    s.lockedWeapon = weapon;
    if (weapon < 0) return;
    const w = WEAPONS[weapon]!;
    s.mag[weapon] = w.magSize;
    s.reserve[weapon] = w.reserve;
    if (s.weapon !== weapon) {
      s.weapon = weapon;
      s.switchT = w.switchTime;
      s.reload = 0;
      s.cooldown = 0;
      s.aiming = false;
    }
  }

  /** Occupation de la zone : -1 libre, -2 contestée (plusieurs joueurs), sinon le joueur seul dedans. */
  zoneHolder(): number {
    if (!this.zone) return -1;
    const inside = this.inGame.filter((p) => {
      if (!p.sim.alive) return false;
      const feet = p.sim.y - CENTER_TO_FEET - this.zone!.pos[1];
      return Math.hypot(p.sim.x - this.zone!.pos[0], p.sim.z - this.zone!.pos[2]) <= ZONE.radius && feet > -0.6 && feet < ZONE.height;
    });
    if (inside.length >= 2) return -2;
    return inside.length === 1 ? inside[0]!.slot : -1;
  }

  /** Tire au sort les trousses de soin de la manche (par paires symétriques). */
  private placeMedkits(): void {
    this.medkits = [];
    if (!this.mode.medkits) return;
    const half = this.map.medkitSpots.slice();
    const pairs = Math.min(half.length, Math.floor(MEDKIT.perRound / 2));
    for (let n = 0; n < pairs; n++) {
      const k = Math.min(half.length - 1, Math.floor(this.medkitRand() * half.length));
      const s = half.splice(k, 1)[0]!;
      this.medkits.push({ id: this.nextMedkitId++, pos: [s[0], s[1], s[2]], respawnAt: 0 });
      this.medkits.push({ id: this.nextMedkitId++, pos: [-s[0], s[1], -s[2]], respawnAt: 0 });
    }
  }

  /** Emplacements actuels des trousses (tests, supervision). */
  get medkitPositions(): Vec3[] {
    return this.medkits.filter((m) => m.respawnAt === 0).map((m) => [...m.pos] as Vec3);
  }

  setFrozen(frozen: boolean): void {
    for (const p of this.players) p.sim.frozen = frozen;
  }

  queueInputs(slot: PlayerSlot, cmds: InputCmd[]): void {
    const p = this.players[slot];
    if (p?.active) p.enqueue(cmds);
  }

  /** Avance la simulation d'un tick serveur. Renvoie les joueurs morts pendant ce tick. */
  tick(nowMs: number, elapsedMs: number): PlayerSlot[] {
    this.now = nowMs;
    const live = this.inGame;
    for (const p of live) p.refill(elapsedMs);
    // Traitement alterné des entrées (une par joueur à tour de rôle) pour l'équité.
    for (let guard = 0; guard < 200; guard++) {
      let any = false;
      for (const p of live) {
        const cmd = p.next();
        if (cmd) {
          any = true;
          this.processInput(p, cmd, nowMs);
        }
      }
      if (!any) break;
    }
    const dt = elapsedMs / 1000;
    if (this.damageEnabled) this.clock += dt;
    this.updateProjectiles(dt, nowMs);
    this.updateGrenades(dt);
    this.updateMines();
    this.updateAbilities(dt);
    this.updateMedkits();
    this.updateBeds(dt);
    this.updateEconomy(dt);

    const dead: PlayerSlot[] = [];
    for (const p of live) {
      if (p.sim.alive && p.hp <= 0) {
        p.sim.alive = false;
        p.sim.aiming = false;
        dead.push(p.slot);
      }
      // Hors limites : élimination. Bedwars : la chute compte pour le dernier adversaire
      // qui a touché la victime peu avant (poussée dans le vide).
      if (p.sim.alive && p.sim.y < this.map.killY) {
        p.hp = 0;
        p.sim.alive = false;
        dead.push(p.slot);
        const credit =
          this.mode.bedwars && p.lastHitBy !== null && nowMs - p.lastHitAt <= BEDWARS.voidCredit * 1000 * this.timeScale ? p.lastHitBy : null;
        this.events.damage(
          {
            attacker: credit,
            victim: p.slot,
            damage: MAX_HEALTH,
            headshot: false,
            weapon: this.mode.bedwars ? VOID_WEAPON : 0,
            from: [p.sim.x, p.sim.y, p.sim.z],
            at: [p.sim.x, p.sim.y, p.sim.z],
          },
          true,
        );
      }
      if (!p.sim.alive && p.abilityT > 0) this.endAbility(p);
    }
    this.history.record(
      nowMs,
      this.players.map((p) => this.pos(p.slot)),
      this.players.map((p) => p.sim.yaw),
    );
    return dead;
  }

  private pos(slot: PlayerSlot): Vec3 {
    const s = this.players[slot]!.sim;
    return [s.x, s.y, s.z];
  }

  private canAct(p: ServerPlayer): boolean {
    return p.sim.alive && !p.sim.frozen;
  }

  private processInput(p: ServerPlayer, cmd: InputCmd, nowMs: number): void {
    const before = { x: p.sim.x, z: p.sim.z };
    const res = stepPlayer(p.sim, cmd, this.physics.mover, SIM_DT);
    p.lastProcessedSeq = cmd.s;
    p.lastInputAt = nowMs;
    // Garde-fou : la simulation serveur ne doit jamais dépasser la vitesse maximale
    // (hors explosions qui projettent le joueur).
    const moved = Math.hypot(p.sim.x - before.x, p.sim.z - before.z);
    const limit = Math.max(MAX_HORIZONTAL_SPEED, Math.hypot(p.sim.vx, p.sim.vz)) * SIM_DT + 0.05;
    if (moved > limit + 0.5) {
      p.sim.x = before.x;
      p.sim.z = before.z;
    }
    if (res.fired) this.fire(p, res.weapon, cmd.s, cmd.rt, nowMs);
    if (res.slashed && this.mode.knife) this.slash(p, cmd.rt, nowMs);
    if (this.mode.bedwars) this.updateBuild(p, cmd.k);

    // Appuis (front montant) : atout et grenade.
    const pressed = cmd.k & ~p.prevKeys;
    p.prevKeys = cmd.k;
    if (pressed & KEY.ability) this.tryAbility(p);
    // Piégeur : le tir (converti par le client en KEY.mine) pose une mine, la touche G aussi,
    // sauf en mode Explosif où G lance une grenade.
    if (pressed & KEY.mine && this.isTrapper(p)) this.placeMine(p);
    if (pressed & KEY.grenade) {
      if (this.isTrapper(p) && !this.mode.explosive) this.placeMine(p);
      else this.throwGrenade(p);
    }

    // Radar sonore des adversaires : bruits de pas.
    if (p.sim.alive && p.sim.grounded && moved > 0 && this.watchers(p).length > 0) {
      p.radarStep += Math.min(moved, 1);
      if (p.radarStep >= RADAR_STEP_DISTANCE) {
        p.radarStep = 0;
        this.radarPing(p, 'step', [p.sim.x, p.sim.y - CENTER_TO_FEET, p.sim.z]);
      }
    }
  }

  // ------------------------------------------------------------------ Atouts
  private tryAbility(p: ServerPlayer): void {
    if (this.hideSeek) {
      this.tryDisguise(p);
      return;
    }
    // Chasse : pas d'atout (le radar ou le camouflage fausseraient le jeu).
    if (this.hunt || !this.canAct(p) || p.abilityT > 0 || p.abilityCd > 0) return;
    const cfg = getClass(p.cls);
    // Détonation du piégeur : seulement s'il a au moins une mine armée.
    if (this.isTrapper(p) && !this.detonate(p)) return;
    p.abilityT = cfg.duration;
    if (p.cls === 'stealth') {
      const s = p.sim;
      p.ghost = { x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch };
    }
    // Premier pas de chaque adversaire signalé tout de suite.
    if (p.cls === 'support') for (const o of this.inGame) if (o.slot !== p.slot) o.radarStep = RADAR_STEP_DISTANCE;
    this.events.ability({ slot: p.slot, cls: p.cls, pos: this.pos(p.slot), ended: false });
  }

  private endAbility(p: ServerPlayer): void {
    p.abilityT = 0;
    p.ghost = null;
    p.abilityCd = getClass(p.cls).cooldown;
    this.events.ability({ slot: p.slot, cls: p.cls, pos: this.pos(p.slot), ended: true });
  }

  /** Les durées sont décomptées par le serveur (pas par les entrées du client). */
  private updateAbilities(dt: number): void {
    for (const p of this.inGame) {
      if (p.sim.frozen) continue;
      if (p.abilityT > 0) {
        p.abilityT -= dt;
        if (p.abilityT <= 0) this.endAbility(p);
      } else if (p.abilityCd > 0) {
        p.abilityCd = Math.max(0, p.abilityCd - dt);
      }
      if (p.mineCd > 0) p.mineCd = Math.max(0, p.mineCd - dt);
      // Recharge des grenades : une de plus toutes les 20 s (même mort).
      if (p.grenadeCd > 0 && !this.mode.bedwars) {
        p.grenadeCd -= dt;
        if (p.grenadeCd <= 0) {
          p.grenades = Math.min(GRENADE.max, p.grenades + 1);
          p.grenadeCd = p.grenades < GRENADE.max ? GRENADE.cooldown : 0;
        }
      }
    }
  }

  /** Adversaires dont le radar sonore (Support) est actif. */
  private watchers(source: ServerPlayer): ServerPlayer[] {
    return this.inGame.filter((w) => w.slot !== source.slot && w.cls === 'support' && w.abilityT > 0 && w.sim.alive);
  }

  private radarPing(source: ServerPlayer, kind: PingEvent['kind'], pos: Vec3): void {
    for (const w of this.watchers(source)) this.events.ping(w.slot, { kind, pos });
  }

  // ------------------------------------------------------------------ Tirs
  private fire(p: ServerPlayer, weaponSlot: number, inputSeq: number, renderTime: number | undefined, nowMs: number): void {
    if (this.hunt) {
      this.fireHunt(p, weaponSlot, inputSeq, renderTime, nowMs);
      return;
    }
    const weapon = WEAPONS[weaponSlot]!;
    this.radarPing(p, 'shot', eyePosition(p.sim));
    if (weapon.kind === 'projectile' && weapon.projectile) {
      const dir = aimDirection(p.sim.yaw, p.sim.pitch) as Vec3;
      const eye = eyePosition(p.sim);
      // Point de départ légèrement devant les yeux, sans traverser un mur proche.
      const wall = this.physics.raycast(eye, dir, 0.8);
      const startDist = wall ? Math.max(0, wall.dist - 0.25) : 0.7;
      this.projectiles.push({
        id: this.nextProjectileId++,
        owner: p.slot,
        pos: [eye[0] + dir[0] * startDist, eye[1] + dir[1] * startDist, eye[2] + dir[2] * startDist],
        vel: [dir[0] * weapon.projectile.speed, dir[1] * weapon.projectile.speed, dir[2] * weapon.projectile.speed],
        age: 0,
        weapon: weaponSlot,
      });
      // Signale le tir à l'adversaire (son, éclair) ; le projectile suit dans les instantanés.
      this.events.shot({ shooter: p.slot, weapon: weaponSlot, origin: eye, ends: [], hits: [] });
      return;
    }
    // Cibles : les autres joueurs vivants, à leur position du moment de l'image vue par le tireur.
    const targets: HitTarget[] = [];
    if (this.damageEnabled) {
      const latest = this.history.latestTime;
      const rt =
        renderTime !== undefined && Number.isFinite(renderTime)
          ? Math.max(nowMs - LAG_COMP_MAX_MS, Math.min(nowMs, renderTime))
          : nowMs;
      for (const t of this.inGame) {
        // Les coéquipiers ne sont pas des cibles : les balles les traversent.
        if (!this.isEnemy(p.slot, t.slot) || !t.sim.alive) continue;
        const tpos = (rt < latest ? this.history.sample(t.slot, rt) : null) ?? this.pos(t.slot);
        if (this.hideSeek) {
          // Le joueur caché n'a pas de silhouette : seule la hitbox de son déguisement compte.
          if (t.sim.stance !== STANCE.prop) continue;
          const yaw = rt < latest ? (this.history.sampleYaw(t.slot, rt) ?? t.sim.yaw) : t.sim.yaw;
          targets.push({ slot: t.slot, test: this.disguiseHitTest(t.slot, tpos, yaw) });
        } else {
          targets.push(bodyTarget(t.slot, tpos));
        }
      }
    }
    const r = resolveHitscan(this.physics, p.sim, weapon, targets, this.rand ?? shotRandom(inputSeq));
    this.events.shot({
      shooter: p.slot,
      weapon: weaponSlot,
      origin: r.origin,
      ends: r.pellets.map((x) => x.end),
      hits: r.pellets.map((x) => x.hit),
    });
    for (const pel of r.pellets) if (pel.block !== undefined) this.damageBlock(pel.block, pel.blockDamage ?? 0);
    for (const v of r.victims) {
      if (v.damage <= 0) continue;
      this.applyDamage({
        attacker: p.slot,
        victim: v.slot as PlayerSlot,
        damage: v.damage,
        headshot: v.headshot,
        weapon: weaponSlot,
        from: r.origin,
        at: v.hitPoint,
      });
    }
    // Cache-cache : un tir qui ne touche aucun joueur caché coûte de la vie au chercheur.
    if (this.hideSeek && this.damageEnabled && p.slot === this.hideSeek.seeker && r.totalDamage === 0) {
      this.applyDamage({
        attacker: null,
        victim: p.slot,
        damage: HIDESEEK.missPenalty,
        headshot: false,
        weapon: weaponSlot,
        from: r.origin,
        at: r.origin,
      });
    }
  }

  /**
   * Corps à corps : coup de couteau. Comme pour un tir, les adversaires sont
   * replacés là où l'attaquant les voyait (compensation de latence, orientation
   * comprise pour le coup dans le dos) ; un mur entre les deux arrête le coup,
   * pas les barreaux ni le grillage (ils laissent passer le bras).
   */
  private slash(p: ServerPlayer, renderTime: number | undefined, nowMs: number): void {
    const eye = eyePosition(p.sim);
    const targets: MeleeTarget[] = [];
    if (this.damageEnabled) {
      const latest = this.history.latestTime;
      const rt =
        renderTime !== undefined && Number.isFinite(renderTime)
          ? Math.max(nowMs - LAG_COMP_MAX_MS, Math.min(nowMs, renderTime))
          : nowMs;
      for (const t of this.inGame) {
        if (!this.isEnemy(p.slot, t.slot) || !t.sim.alive) continue;
        const pos = (rt < latest ? this.history.sample(t.slot, rt) : null) ?? this.pos(t.slot);
        const yaw = rt < latest ? (this.history.sampleYaw(t.slot, rt) ?? t.sim.yaw) : t.sim.yaw;
        targets.push({ slot: t.slot, pos, yaw });
      }
    }
    const hit = resolveMelee(eye, aimDirection(p.sim.yaw, p.sim.pitch) as Vec3, this.pos(p.slot), targets, (a, b) => this.physics.lineOfSight(a, b));
    this.radarPing(p, 'shot', eye);
    this.events.slash?.({ by: p.slot, hit: hit !== null, backstab: hit?.backstab ?? false });
    if (!hit) return;
    this.applyDamage({
      attacker: p.slot,
      victim: hit.slot as PlayerSlot,
      damage: hit.damage,
      headshot: hit.backstab,
      weapon: KNIFE.weaponId,
      from: eye,
      at: hit.at,
    });
  }

  private applyDamage(info: DamageInfo): void {
    const victim = this.players[info.victim]!;
    if (!this.damageEnabled || !victim.sim.alive || victim.hp <= 0) return;
    // Pas de tir allié (filet de sécurité : les cibles excluent déjà les coéquipiers).
    if (info.attacker !== null && info.attacker !== info.victim && !this.isEnemy(info.attacker, info.victim)) return;
    const armored = victim.cls === 'action' && victim.abilityT > 0;
    let raw: number;
    if (armored) {
      // Blindage : dégâts réduits, y compris en mort subite (pas d'élimination en un coup).
      raw = Math.max(1, Math.round(info.damage * ARMOR_DAMAGE_FACTOR));
    } else {
      raw = this.oneHitKill ? victim.hp + victim.armor : info.damage;
    }
    // Bedwars : l'armure achetée encaisse les dégâts avant la vie.
    let absorbed = 0;
    if (victim.armor > 0 && raw > 0) {
      absorbed = Math.min(victim.armor, raw);
      victim.armor -= absorbed;
    }
    const dmg = Math.min(victim.hp, raw - absorbed);
    if (dmg <= 0 && absorbed <= 0) return;
    victim.hp -= dmg;
    // Bedwars : être touché interrompt la destruction d'un lit ; on retient l'auteur (chute dans le vide).
    victim.breakTarget = -1;
    victim.breakT = 0;
    if (info.attacker !== null && info.attacker !== info.victim) {
      victim.lastHitBy = info.attacker;
      victim.lastHitAt = this.now;
    }
    this.events.damage({ ...info, damage: dmg + absorbed, armored: armored || absorbed > 0 }, victim.hp <= 0);
  }

  // ------------------------------------------------------------------ Roquettes
  private updateProjectiles(dt: number, nowMs: number): void {
    if (this.projectiles.length === 0) return;
    const survivors: Projectile[] = [];
    for (const pr of this.projectiles) {
      const cfg = WEAPONS[pr.weapon]!.projectile!;
      // Sous-pas pour la précision des collisions.
      const steps = 2;
      const h = dt / steps;
      let exploded = false;
      for (let i = 0; i < steps && !exploded; i++) {
        pr.vel[1] -= cfg.gravity * h;
        const dx = pr.vel[0] * h;
        const dy = pr.vel[1] * h;
        const dz = pr.vel[2] * h;
        const len = Math.hypot(dx, dy, dz);
        if (len < 1e-9) continue;
        const dir: Vec3 = [dx / len, dy / len, dz / len];
        const wall = this.physics.raycast(pr.pos, dir, len + cfg.radius);
        let hitDist = wall ? Math.max(0, wall.dist - cfg.radius) : Infinity;
        let direct: PlayerSlot | null = null;
        for (const pl of this.inGame) {
          if (!pl.sim.alive) continue;
          if (pl.slot === pr.owner && pr.age < 0.25) continue;
          if (pl.slot !== pr.owner && !this.isEnemy(pr.owner, pl.slot)) continue;
          const ph = rayPlayer(pr.pos, dir, len, this.pos(pl.slot), cfg.radius);
          if (ph && ph.dist < hitDist) {
            hitDist = ph.dist;
            direct = pl.slot;
          }
        }
        if (hitDist <= len) {
          const at: Vec3 = [pr.pos[0] + dir[0] * hitDist, pr.pos[1] + dir[1] * hitDist, pr.pos[2] + dir[2] * hitDist];
          // Recule légèrement le centre pour éviter qu'il soit dans le mur.
          const center: Vec3 = [at[0] - dir[0] * 0.15, at[1] - dir[1] * 0.15, at[2] - dir[2] * 0.15];
          this.blast(pr.owner, pr.id, pr.weapon, center, cfg, direct);
          exploded = true;
        } else {
          pr.pos[0] += dx;
          pr.pos[1] += dy;
          pr.pos[2] += dz;
          pr.age += h;
        }
      }
      if (!exploded && pr.age >= cfg.lifetime) {
        this.blast(pr.owner, pr.id, pr.weapon, [...pr.pos] as Vec3, cfg, null);
        exploded = true;
      }
      if (!exploded) survivors.push(pr);
    }
    this.projectiles = survivors;
    void nowMs;
  }

  // ------------------------------------------------------------------ Grenades
  private throwGrenade(p: ServerPlayer): void {
    if (this.hideSeek) {
      this.tryFlash(p);
      return;
    }
    if (this.hunt || !this.canAct(p)) return;
    if (this.mode.explosive) {
      // Mode Explosif : grenades à volonté, un court délai entre deux lancers.
      if (p.grenadeCd > 0) return;
      p.grenadeCd = EXPLOSIVE.grenadeDelay;
      this.launchGrenade(p, false);
      return;
    }
    if (p.grenades <= 0) return;
    p.grenades--;
    // Bedwars : les grenades s'achètent, pas de recharge.
    if (p.grenadeCd <= 0 && !this.mode.bedwars) p.grenadeCd = GRENADE.cooldown;
    this.launchGrenade(p, false);
  }

  /** Grenades : ni en Chasse ni au cache-cache, ni pour le piégeur (sauf en mode Explosif). */
  private grenadesFor(p: ServerPlayer): boolean {
    return !this.mode.hunt && !this.mode.knife && !this.mode.hideSeek && (!this.isTrapper(p) || this.mode.explosive);
  }

  /** Mines posées en même temps au plus par joueur (sans limite en mode Explosif). */
  get mineCap(): number {
    return this.mode.explosive ? Infinity : MINE.max;
  }

  // ------------------------------------------------------------------ Mines (piégeur)
  /** Le joueur joue-t-il le piégeur (classe permise dans ce mode, voir Room) ? */
  isTrapper(p: ServerPlayer): boolean {
    return p.cls === 'trapper' && !this.hunt && !this.hideSeek && !this.mode.hunt && !this.mode.hideSeek;
  }

  /** Mines posées (tests, diagnostic). */
  get minesDebug(): readonly { id: number; owner: PlayerSlot; pos: Vec3; normal: Vec3; armed: boolean; triggered: boolean }[] {
    return this.mines.map((m) => ({ id: m.id, owner: m.owner, pos: m.pos, normal: m.normal, armed: this.clock >= m.armedAt, triggered: m.blowAt > 0 }));
  }

  /**
   * Pose d'une mine sur la surface visée (mur, sol, caisse…) à moins de 3 m ;
   * si rien n'est visé à portée, elle est posée au sol sous les pieds. Au-delà
   * de 5 mines, la plus ancienne disparaît (pas de limite en mode Explosif).
   */
  private placeMine(p: ServerPlayer): void {
    if (!this.canAct(p) || p.mineCd > 0) return;
    const eye = eyePosition(p.sim);
    const dir = aimDirection(p.sim.yaw, p.sim.pitch) as Vec3;
    let hit = this.physics.raycast(eye, dir, MINE.placeRange);
    if (!hit) {
      const feet: Vec3 = [p.sim.x, p.sim.y - CENTER_TO_FEET + 0.3, p.sim.z];
      hit = this.physics.raycast(feet, [0, -1, 0], 1.5);
    }
    if (!hit) return;
    const n = hit.normal;
    const pos: Vec3 = [mm(hit.point[0] + n[0] * MINE.surfaceOffset), mm(hit.point[1] + n[1] * MINE.surfaceOffset), mm(hit.point[2] + n[2] * MINE.surfaceOffset)];
    const probe: Vec3 = [hit.point[0] + n[0] * MINE.probeOffset, hit.point[1] + n[1] * MINE.probeOffset, hit.point[2] + n[2] * MINE.probeOffset];
    this.mines.push({
      id: this.nextProjectileId++,
      owner: p.slot,
      pos,
      normal: [mm(n[0]), mm(n[1]), mm(n[2])],
      probe,
      armedAt: this.clock + MINE.armTime * this.timeScale,
      blowAt: 0,
    });
    const mine = this.mines.filter((m) => m.owner === p.slot);
    if (mine.length > this.mineCap) {
      const oldest = mine[0]!;
      this.mines = this.mines.filter((m) => m !== oldest);
    }
    p.mineCd = MINE.placeCooldown;
  }

  /** Atout « Détonation » : toutes les mines armées du piégeur explosent. Renvoie faux s'il n'en a aucune. */
  private detonate(p: ServerPlayer): boolean {
    const mine = this.mines.filter((m) => m.owner === p.slot && this.clock >= m.armedAt);
    if (mine.length === 0) return false;
    for (const m of mine) if (m.blowAt === 0) m.blowAt = this.clock;
    return true;
  }

  /** Déclenchement (adversaire à portée, en vue directe) puis explosion après un court délai. */
  private updateMines(): void {
    if (this.mines.length === 0 || !this.damageEnabled) return;
    const blown: Mine[] = [];
    for (const m of this.mines) {
      if (m.blowAt > 0) {
        if (this.clock >= m.blowAt) blown.push(m);
        continue;
      }
      if (this.clock < m.armedAt) continue;
      for (const pl of this.inGame) {
        // Tout joueur vivant la déclenche, son poseur compris (une fois armée).
        if (!pl.sim.alive) continue;
        const ppos = this.pos(pl.slot);
        if (distanceToBody(m.probe, ppos) > MINE.triggerRadius) continue;
        const chest: Vec3 = [ppos[0], ppos[1] + 0.2, ppos[2]];
        const feet: Vec3 = [ppos[0], ppos[1] - CENTER_TO_FEET + 0.3, ppos[2]];
        if (!this.physics.lineOfSight(m.probe, chest) && !this.physics.lineOfSight(m.probe, feet)) continue;
        m.blowAt = this.clock + MINE.fuse * this.timeScale;
        break;
      }
    }
    if (blown.length === 0) return;
    this.mines = this.mines.filter((m) => !blown.includes(m));
    for (const m of blown) {
      this.blast(m.owner, m.id, MINE.weaponId, m.probe, { splashRadius: MINE.splashRadius, splashDamage: MINE.splashDamage, directDamage: 0, selfDamageFactor: MINE.selfDamageFactor, fromCenter: true }, null);
    }
  }

  /** Mines envoyées à un joueur : toutes les siennes ; celles des autres seulement de près et en vue directe. */
  private mineSnap(forSlot: PlayerSlot | null): MineSnap[] | undefined {
    if (this.mines.length === 0 || forSlot === null) return undefined;
    const viewer = this.players[forSlot]!;
    const eye = eyePosition(viewer.sim);
    const out: MineSnap[] = [];
    for (const m of this.mines) {
      if (m.owner !== forSlot) {
        const d = Math.hypot(m.probe[0] - eye[0], m.probe[1] - eye[1], m.probe[2] - eye[2]);
        if (d > MINE.foeSightRange || !this.physics.lineOfSight(eye, m.probe)) continue;
      }
      out.push({
        i: m.id,
        o: m.owner,
        x: m.pos[0],
        y: m.pos[1],
        z: m.pos[2],
        nx: m.normal[0],
        ny: m.normal[1],
        nz: m.normal[2],
        s: m.blowAt > 0 ? 2 : this.clock >= m.armedAt ? 1 : 0,
      });
    }
    return out.length > 0 ? out : undefined;
  }

  private launchGrenade(p: ServerPlayer, flash: boolean): void {
    const dir = aimDirection(p.sim.yaw, p.sim.pitch) as Vec3;
    const eye = eyePosition(p.sim);
    const wall = this.physics.raycast(eye, dir, 0.7);
    const startDist = wall ? Math.max(0, wall.dist - 0.2) : 0.5;
    this.grenades.push({
      id: this.nextProjectileId++,
      owner: p.slot,
      pos: [eye[0] + dir[0] * startDist, eye[1] + dir[1] * startDist - 0.1, eye[2] + dir[2] * startDist],
      vel: [
        dir[0] * GRENADE.throwSpeed + p.sim.vx * 0.5,
        dir[1] * GRENADE.throwSpeed + GRENADE.throwLift,
        dir[2] * GRENADE.throwSpeed + p.sim.vz * 0.5,
      ],
      age: 0,
      ...(flash ? { flash: true } : {}),
    });
    if (!flash) this.radarPing(p, 'grenade', eye);
  }

  /** Vol balistique avec rebonds sur le décor ; explosion au bout du délai. */
  private updateGrenades(dt: number): void {
    if (this.grenades.length === 0) return;
    const survivors: Grenade[] = [];
    const steps = 4;
    const h = dt / steps;
    for (const g of this.grenades) {
      for (let i = 0; i < steps; i++) {
        g.vel[1] -= GRENADE.gravity * h;
        let rest = h;
        // Jusqu'à deux rebonds par sous-pas (coins).
        for (let bounce = 0; bounce < 2 && rest > 1e-6; bounce++) {
          const dx = g.vel[0] * rest;
          const dy = g.vel[1] * rest;
          const dz = g.vel[2] * rest;
          const len = Math.hypot(dx, dy, dz);
          if (len < 1e-7) break;
          const dir: Vec3 = [dx / len, dy / len, dz / len];
          const hit = this.physics.raycast(g.pos, dir, len + GRENADE.radius);
          if (!hit) {
            g.pos[0] += dx;
            g.pos[1] += dy;
            g.pos[2] += dz;
            break;
          }
          const travel = Math.max(0, hit.dist - GRENADE.radius);
          g.pos[0] += dir[0] * travel;
          g.pos[1] += dir[1] * travel;
          g.pos[2] += dir[2] * travel;
          rest *= 1 - travel / len;
          // Réflexion : composante normale amortie, tangentielle freinée.
          const n = hit.normal;
          const vn = g.vel[0] * n[0] + g.vel[1] * n[1] + g.vel[2] * n[2];
          if (vn < 0) {
            for (let c = 0; c < 3; c++) {
              const normal = vn * n[c]!;
              const tangent = g.vel[c]! - normal;
              g.vel[c] = tangent * GRENADE.friction - normal * GRENADE.bounce;
            }
          }
          // Au repos sur un sol : on s'arrête net.
          if (n[1] > 0.7 && Math.abs(g.vel[1]) < 1.2) {
            g.vel[1] = 0;
            if (Math.hypot(g.vel[0], g.vel[2]) < 0.6) {
              g.vel[0] = 0;
              g.vel[2] = 0;
            }
          }
        }
        g.age += h;
      }
      if (g.flash && (g.age >= HIDESEEK.flashFuse || g.pos[1] < this.map.killY)) {
        this.flashBang([g.pos[0], g.pos[1] + 0.1, g.pos[2]], g.owner);
      } else if (g.age >= GRENADE.fuse || g.pos[1] < this.map.killY) {
        this.blast(g.owner, g.id, GRENADE.weaponId, [g.pos[0], g.pos[1] + 0.1, g.pos[2]], { ...GRENADE, directDamage: 0 }, null);
      } else {
        survivors.push(g);
      }
    }
    this.grenades = survivors;
  }

  // ------------------------------------------------------------------ Explosions
  private blast(owner: PlayerSlot, id: number, weapon: number, center: Vec3, cfg: BlastConfig, direct: PlayerSlot | null): void {
    this.events.explosion({ owner, projectileId: id, pos: center, radius: cfg.splashRadius });
    const shooterEye = eyePosition(this.players[owner]!.sim);
    for (const pl of this.inGame) {
      if (!pl.sim.alive) continue;
      // Équipes : ni dégâts ni souffle pour les coéquipiers du tireur.
      if (pl.slot !== owner && !this.isEnemy(owner, pl.slot)) continue;
      const ppos = this.pos(pl.slot);
      const e = explosionDamage(this.physics, center, ppos, cfg.splashRadius, cfg.splashDamage);
      let dmg = e.damage;
      if (direct === pl.slot) dmg += cfg.directDamage;
      if (pl.slot === owner) dmg = Math.round(dmg * cfg.selfDamageFactor);
      // Souffle de l'explosion (permet les « sauts propulsés ») ; rien pour qui est immunisé contre sa propre explosion.
      const immune = pl.slot === owner && cfg.selfDamageFactor === 0;
      if (!immune && (e.damage > 0 || direct === pl.slot)) {
        const kx = ppos[0] - center[0];
        const ky = ppos[1] - CENTER_TO_FEET * 0.5 - center[1];
        const kz = ppos[2] - center[2];
        const kl = Math.hypot(kx, ky, kz) || 1;
        const force = 9 * Math.max(0.2, 1 - e.dist / cfg.splashRadius);
        pl.sim.vx += (kx / kl) * force;
        pl.sim.vy = Math.max(pl.sim.vy, 0) + Math.max(2.5, (ky / kl) * force + 3);
        pl.sim.vz += (kz / kl) * force;
        pl.sim.grounded = false;
      }
      if (dmg > 0) {
        this.applyDamage({
          attacker: pl.slot === owner ? null : owner,
          victim: pl.slot,
          damage: dmg,
          headshot: false,
          weapon,
          from: pl.slot === owner || cfg.fromCenter ? center : shooterEye,
          at: [ppos[0], ppos[1] + 0.3, ppos[2]],
        });
      }
    }
    if (this.mode.bedwars) this.blastBlocks(center, cfg.splashRadius, cfg.splashDamage);
  }

  // ------------------------------------------------------------------ Trousses de soin
  private updateMedkits(): void {
    if (this.medkits.length === 0) return;
    for (const m of this.medkits) if (m.respawnAt > 0 && this.clock >= m.respawnAt) m.respawnAt = 0;
    for (const p of this.inGame) {
      if (!this.canAct(p) || p.hp >= MAX_HEALTH) continue;
      const feetY = p.sim.y - CENTER_TO_FEET;
      const idx = this.medkits.findIndex(
        (m) => m.respawnAt === 0 && Math.hypot(m.pos[0] - p.sim.x, m.pos[2] - p.sim.z) <= MEDKIT.pickupRadius && Math.abs(feetY - m.pos[1]) < 1.2,
      );
      if (idx < 0) continue;
      const m = this.medkits[idx]!;
      // Modes continus : la trousse revient au même endroit après un délai.
      if (this.mode.medkitRespawn > 0) m.respawnAt = this.clock + this.mode.medkitRespawn * this.timeScale;
      else this.medkits.splice(idx, 1);
      const heal = Math.min(MEDKIT.heal, MAX_HEALTH - p.hp);
      p.hp += heal;
      this.events.pickup({ slot: p.slot, id: m.id, pos: m.pos, heal });
    }
  }

  // ------------------------------------------------------------------ Instantanés
  snapshot(forSlot: PlayerSlot | null, nowMs: number): Snapshot {
    const players: PlayerSnap[] = this.inGame.map((p) => {
      const s = p.sim;
      // Piégeur : pas d'arme en main (NO_WEAPON).
      // Corps à corps : couteau en main (KNIFE_WEAPON).
      const w = s.lockedWeapon === NO_WEAPON || s.lockedWeapon === KNIFE_WEAPON ? s.lockedWeapon : s.weapon;
      let f = 0;
      if (s.alive) f |= SNAP_FLAG.alive;
      if (s.grounded) f |= SNAP_FLAG.grounded;
      if (s.aiming) f |= SNAP_FLAG.aiming;
      if (s.reload > 0) f |= SNAP_FLAG.reloading;
      if (s.sprinting) f |= SNAP_FLAG.sprinting;
      if (s.switchT > 0) f |= SNAP_FLAG.switching;
      if (p.cls === 'action' && p.abilityT > 0) f |= SNAP_FLAG.armored;
      const hidden = p.ghost !== null && p.abilityT > 0;
      if (hidden) f |= SNAP_FLAG.invisible;
      if (s.stance === STANCE.prone) f |= SNAP_FLAG.prone;
      // Cache-cache : pendant que le chercheur a les yeux bandés, la cachette ne lui est pas transmise.
      const hs = this.hideSeek;
      if (hs && s.stance === STANCE.prop) {
        if (forSlot === hs.seeker && hs.step === 'hide') {
          return { i: p.slot, x: 0, y: s.y, z: 0, yaw: 0, pitch: 0, hp: p.hp, w, f: f | SNAP_FLAG.hidden, v: 0 };
        }
        // Chercheur aveuglé par la flashbang : il ne reçoit pas où vont les joueurs cachés.
        if (forSlot === hs.seeker && this.seekerBlind(nowMs)) {
          const g = hs.blindSeen[p.slot] ?? { x: 0, y: s.y, z: 0, yaw: 0, pitch: 0 };
          return { i: p.slot, x: g.x, y: g.y, z: g.z, yaw: g.yaw, pitch: g.pitch, hp: p.hp, w, f: f | SNAP_FLAG.hidden, v: 0 };
        }
      }
      // Chasse : la proie cachée derrière le muret n'est pas transmise au chasseur.
      if (this.hunt && forSlot !== null && forSlot !== p.slot && s.stance === STANCE.prone) {
        if (this.huntVisible(forSlot, p.slot)) {
          p.huntSeen = { x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch };
        } else {
          const g = p.huntSeen ?? { x: 0, y: s.y, z: 0, yaw: 0, pitch: 0 };
          return { i: p.slot, x: g.x, y: g.y, z: g.z, yaw: g.yaw, pitch: g.pitch, hp: p.hp, w, f: f | SNAP_FLAG.hidden, v: 0 };
        }
      }
      // Camouflage : l'adversaire ne reçoit PAS la vraie position (pas de triche possible).
      if (hidden && forSlot !== null && forSlot !== p.slot) {
        const g = p.ghost!;
        return { i: p.slot, x: g.x, y: g.y, z: g.z, yaw: g.yaw, pitch: g.pitch, hp: p.hp, w, f: f & ~(SNAP_FLAG.sprinting | SNAP_FLAG.aiming), v: 0 };
      }
      return {
        i: p.slot,
        x: s.x,
        y: s.y,
        z: s.z,
        yaw: s.yaw,
        pitch: s.pitch,
        hp: p.hp,
        w,
        f,
        v: Math.hypot(s.vx, s.vz),
        // Le déguisement est nécessaire pour dessiner le joueur caché.
        ...(this.hideSeek && s.stance === STANCE.prop ? { d: this.hideSeek.disguise[p.slot]! } : {}),
      };
    });
    const pr: ProjectileSnap[] = this.projectiles.map((p) => ({
      id: p.id,
      o: p.owner,
      x: p.pos[0],
      y: p.pos[1],
      z: p.pos[2],
      vx: p.vel[0],
      vy: p.vel[1],
      vz: p.vel[2],
    }));
    for (const g of this.grenades) {
      pr.push({ id: g.id, o: g.owner, x: g.pos[0], y: g.pos[1], z: g.pos[2], vx: g.vel[0], vy: g.vel[1], vz: g.vel[2], g: 1, ...(g.flash ? { fl: 1 as const } : {}) });
    }
    const me = forSlot === null ? null : (this.players[forSlot] ?? null);
    return {
      t: nowMs,
      players,
      pr,
      me: me ? { ...me.sim, mag: me.sim.mag.slice(), reserve: me.sim.reserve.slice() } : null,
      ack: me ? me.lastProcessedSeq : -1,
      hp: me ? me.hp : 0,
      gear: me ? { c: classIndex(me.cls), a: Math.max(0, me.abilityT), cd: me.abilityCd, g: me.grenades, gc: Math.max(0, me.grenadeCd) } : null,
      mk: this.medkits.filter((m) => m.respawnAt === 0).map((m) => [m.id, m.pos[0], m.pos[1], m.pos[2]]),
      ...(this.mines.length > 0 ? { mn: this.mineSnap(forSlot) } : {}),
      zone: this.zoneSnap(),
      ra: 0,
      ...(me ? { sp: [me.spawnSeq, me.spawnYaw] as [number, number] } : {}),
      hunt: this.huntSnap(),
      hs: this.hideSeekSnap(forSlot, nowMs),
      ...(this.mode.bedwars ? { bw: this.bedwarsSnap(forSlot) } : {}),
    };
  }

  private zoneSnap(): ZoneSnap | null {
    if (!this.zone) return null;
    const [x, y, z] = this.zone.pos;
    return { x, y, z, r: ZONE.radius, s: this.zoneHolder(), n: this.zone.next };
  }

  dispose(): void {
    this.physics.dispose();
  }
}
