/**
 * Moteur du jeu côté client : rendu Three.js, boucle à pas fixe pour la
 * prédiction, interpolation de l'adversaire, effets, audio et HUD.
 */
import * as THREE from 'three';
import { BEDWARS, SHOP_ITEMS, TEAMS } from '@shared/constants/bedwars';
import { ownsWeapon } from '@shared/sim/state';
import { CLASSES, getClass, type ClassId } from '@shared/constants/classes';
import { getMode, gunGameWeapon } from '@shared/constants/modes';
import { HIDESEEK } from '@shared/constants/hideseek';
import { HUNT, HUNT_PART_NAMES, STANCE, eyeHeightFor } from '@shared/constants/hunt';
import { CENTER_TO_FEET, EYE_HEIGHT, GRENADE, MAX_INPUTS_PER_PACKET, SIM_DT } from '@shared/constants/game';
import { KNIFE_WEAPON } from '@shared/constants/knife';
import { EXPLOSIVE, MINE, NO_WEAPON } from '@shared/constants/trapper';

const MAX_CATCHUP_STEPS = 15;
/** Délai maximal entre une touche prédite et sa confirmation par le serveur. */
const PREDICTED_HIT_WINDOW_MS = 700;
import { WEAPONS, WEAPON_COUNT, effectiveSpread } from '@shared/constants/weapons';
import { getMap } from '@shared/maps';
import type { MapDef, MapStyle } from '@shared/maps/types';
import { rayPlayer, rayProne, type Vec3 } from '@shared/sim/hitbox';
import type { HuntHole } from '@shared/sim/huntWall';
import { disguisesFor, rayDisguise } from '@shared/sim/disguise';
import { shotRandom, spreadDirection } from '@shared/sim/spread';
import { aimDirection } from '@shared/sim/step';
import { STONE, WOOL, applyBlockDelta, cellOverlapsPlayer, findBlockCell, keyCell, unpackBlock, type BlockType } from '@shared/sim/blocks';
import {
  KEY,
  SLOTS,
  SNAP_FLAG,
  type AbilityEvent,
  type BedEvent,
  type BedwarsSnap,
  type BlockDelta,
  type ExplosionEvent,
  type GearSnap,
  type HideSeekSnap,
  type FlashEvent,
  type SlashEvent,
  type HintEvent,
  type PickupEvent,
  type PingEvent,
  type ZoneSnap,
  type HitEvent,
  type HuntEvent,
  type HuntSnap,
  type InputCmd,
  type KillFeedEvent,
  type PlayerSlot,
  type PlayerSnap,
  type RoomStateDTO,
  type ShotEvent,
  type Snapshot,
} from '@shared/types/protocol';
import type { NetworkState } from '../network/NetworkState';
import type { SocketClient } from '../network/SocketClient';
import { grenadeLabel, type HUD } from '../ui/HUD';
import { emptyStats, type MatchStats } from '../ui/Results';
import type { GameSettings } from '../ui/Settings';
import type { AudioEngine } from './Audio';
import { BedsView } from './Beds';
import { MerchantsView } from './Merchants';
import { BlocksView } from './Blocks';
import { shopBlock, type ShopStock } from '../ui/Shop';
import { FPSCamera } from './Camera';
import { PLAYER_COLORS, setSlotTeams, slotColor, slotTeam } from './Characters';
import { Effects, type ProjectileVisual } from './Effects';
import { GearVisuals } from './Gear';
import { MineVisuals } from './Mines';
import { HideSeekVisuals } from './HideSeek';
import { HuntWallsVisual } from './HuntWalls';
import type { InputManager } from './Input';
import { buildMap, type MapVisual, type Quality } from './Maps';
import { PhysicsWorld, createClientPhysics } from './Physics';
import { LocalPlayer, RemotePlayer } from './Player';
import { BLOCK_VIEW, WeaponViewModel } from './Weapons';
import { keyLabel } from '../ui/keys';
import type { TouchButtons } from '../ui/TouchControls';

type Mode = 'menu' | 'match';

interface LocalRocket {
  vis: ProjectileVisual;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
}

const CLASS_COLOR: Record<ClassId, number> = { stealth: 0x8e5cf7, support: 0x22c7b8, action: 0xff6b35, trapper: 0xe0a800 };
/** Durée pendant laquelle le lancer de grenade local est affiché avant confirmation. */
const GRENADE_OPTIMISTIC_MS = 800;
/** Durée d'affichage de la flèche de l'indice (cache-cache), en ms. */
const HINT_ARROW_MS = 4000;
const v3 = (a: Vec3 | number[]) => new THREE.Vector3(a[0], a[1], a[2]);

/** Lumière d'ambiance (ciel, sol, intensité) selon le style de l'arène. */
const HEMI_BY_STYLE: Record<MapStyle, [number, number, number]> = {
  factory: [0xdff4ff, 0x9c8a6e, 1.6],
  city: [0xe3f4ff, 0x8a8f7a, 1.6],
  space: [0xb9c8ff, 0x3a3f66, 1.5],
  desert: [0xfff1d6, 0xc99a5b, 1.55],
  prison: [0xe6eef5, 0x8a8f96, 1.5],
  sky: [0xeaf6ff, 0x7c9a6a, 1.6],
};

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cam: FPSCamera;
  private readonly sun: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly ambient: THREE.AmbientLight;
  private map: MapDef;
  private mapVisual: MapVisual | null = null;
  private effects: Effects;
  private viewModel: WeaponViewModel;
  private readonly players: RemotePlayer[];
  private local: LocalPlayer;
  private mode: Mode = 'menu';
  private mySlot: PlayerSlot = 0;
  private room: RoomStateDTO | null = null;
  private quality: Quality;
  private clock = new THREE.Clock();
  private time = 0;
  private acc = 0;
  private desiredWeapon = 1;
  private stepDist = 0;
  private fps = 60;
  private frameTimes: number[] = [];
  private dynamicScale = 1;
  private lastCountdown = -1;
  private playingSince = 0;
  private remoteProjectiles = new Map<number, ProjectileVisual>();
  private localRockets: LocalRocket[] = [];
  private prevMag = -1;
  private lookDx = 0;
  private lookDy = 0;
  private paused = false;
  stats: MatchStats = emptyStats();
  /** Instants des touches prédites localement, en attente de confirmation. */
  private predictedHits: number[] = [];
  /** Signaux radar reçus (diagnostic). */
  private pings = 0;
  /** Roi de la colline : dernière zone reçue. */
  private zone: ZoneSnap | null = null;
  /** Modes continus : heure serveur de ma réapparition (0 : vivant). */
  private respawnAt = 0;
  /** Course aux armes : dernière arme imposée affichée. */
  private lastLocked = -1;
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private confettiT = 0;
  private previewView: { pos: [number, number, number]; target: [number, number, number] } | null = null;
  onLocalDeathChange: (dead: boolean) => void = () => undefined;
  private wasAlive = true;
  private readonly gear = new GearVisuals();
  /** Mines du piégeur (les miennes bien visibles, celles des autres discrètes). */
  private readonly mineVis = new MineVisuals();
  /** Nombre de mines posées par le joueur local (dernier instantané). */
  private myMines = 0;
  /** Mode Explosif : heure (horloge du jeu) du dernier lancer de grenade local. */
  private lastGrenadeThrow = -Infinity;
  /** Bouton de pose maintenu (une mine par appui) et heure de la dernière pose (son). */
  private mineKeyHeld = false;
  private lastMinePlace = -10;
  /** Atout et grenades du joueur local (dernier instantané). */
  private myGear: GearSnap | null = null;
  /** Lancer de grenade local en attente de confirmation : [nombre affiché, échéance]. */
  private grenadeOptimistic: [number, number] | null = null;
  /** Mode Chasse : murets destructibles, état du tour, dernier résultat. */
  private huntVisual: HuntWallsVisual | null = null;
  private hunt: HuntSnap | null = null;
  private huntResult: { ev: HuntEvent; t: number } | null = null;
  private huntTurnKey = '';
  private huntTurnT = 0;
  /** Début de manche : orienter la caméra vers l'adversaire au premier instantané. */
  private faceFoe = false;
  /** Corps à corps : coups portés (prédits) et coups adverses vus (tests). */
  private slashes = 0;
  private seenSlashes = 0;
  /** Bedwars : lits des bases (3D) et dernier état reçu du serveur. */
  private beds: BedsView | null = null;
  private bw: BedwarsSnap | null = null;
  /** Bedwars : lits détruits vus (tests) et heure de la dernière alerte « ton lit ». */
  private bedsBroken = 0;
  /** Bedwars : marchands et forges, boutique ouverte, pièces au dernier instantané, achats réussis. */
  private merchants: MerchantsView | null = null;
  private shopOpen = false;
  private buying = false;
  private lastCoins = -1;
  private purchases = 0;
  /**
   * Bedwars : blocs (vue 3D, copie de l'état serveur et sa révision, dernière
   * demande de liste complète), mode construction, bloc choisi, poses vues.
   */
  private blocksView: BlocksView | null = null;
  private readonly blockStates = new Map<number, number>();
  private blockRev = -1;
  private blockResyncAt = 0;
  private buildMode = false;
  private buildType: BlockType = WOOL;
  private buildFireHeld = false;
  private blocksSeenPlaced = 0;
  private blocksSeenBroken = 0;
  /** Numéro de la dernière apparition appliquée à la caméra (voir Snapshot.sp). */
  private spawnSeq = -1;
  private spawnYaw = 0;
  /** Tour où le joueur local a tiré (ses trous sont déjà affichés par la prédiction). */
  private huntShotTurn = -1;
  /** Cache-cache : objets déguisés, ondes des indices, état de la manche. */
  private readonly hideSeekVis = new HideSeekVisuals();
  private hs: HideSeekSnap | null = null;
  private hsStepKey = '';
  private hsStepT = 0;
  /** Caméra à la troisième personne (joueur déguisé). */
  private thirdPerson = false;
  /** Spectateur (KO sans réapparition, partie à 3 ou plus) : joueur suivi. */
  private spectating: number | null = null;
  /** Dernier joueur qui m'a éliminé (premier joueur suivi s'il est encore en jeu). */
  private lastKiller: number | null = null;
  /** Touches tir/saut enfoncées à l'image précédente (front montant : joueur suivant). */
  private specKeys = 0;
  private specNext = false;
  private specSwitches = 0;
  private specYaw = 0;
  private specFresh = true;
  private readonly specPos = new THREE.Vector3();
  private diedAt = 0;
  /** Cache-cache : direction du dernier indice reçu (chercheur), et fin d'affichage de la flèche. */
  /** Cache-cache : directions du dernier indice (une par joueur caché restant). */
  private lastHintDirs: number[] | null = null;
  private hintUntil = 0;
  private readonly hintCenter = new THREE.Vector3();
  /** Cache-cache : fin de l'aveuglement (horloge locale, ms) et durée totale (ms). */
  private flashEnd = 0;
  private flashDur = 0;
  /** Flashbangs éclatées (diagnostic). */
  private flashes = 0;

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private settings: GameSettings,
    private physics: PhysicsWorld,
    private readonly audio: AudioEngine,
    private readonly input: InputManager,
    private readonly hud: HUD,
    private readonly net: NetworkState,
    private readonly socket: SocketClient,
  ) {
    this.quality = settings.quality;
    this.map = physics.map;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality !== 'low', powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.cam = new FPSCamera(1);
    this.cam.baseFov = settings.fov;
    this.scene.add(this.cam.camera);

    const theme = this.map.theme;
    this.scene.background = new THREE.Color(theme.sky);
    this.scene.fog = new THREE.Fog(theme.fog, theme.fogNear, theme.fogFar);
    this.hemi = new THREE.HemisphereLight(0xdff4ff, 0x9c8a6e, 1.6);
    this.sun = new THREE.DirectionalLight(theme.sun, 2.2);
    this.sun.position.set(-18, 30, 12);
    this.sun.target.position.set(0, 0, 0);
    const sc = this.sun.shadow.camera;
    sc.left = -36;
    sc.right = 36;
    sc.top = 28;
    sc.bottom = -28;
    sc.near = 1;
    sc.far = 80;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.03;
    this.ambient = new THREE.AmbientLight(theme.ambient, 0.35);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.ambient);
    this.applyTheme();

    this.effects = new Effects(this.quality);
    this.scene.add(this.effects.group);
    this.viewModel = new WeaponViewModel(PLAYER_COLORS[0]);
    const outline = this.quality !== 'low';
    this.players = SLOTS.map((i) => new RemotePlayer(i, outline));
    for (const p of this.players) this.scene.add(p.avatar.root);
    this.scene.add(this.gear.group);
    this.scene.add(this.mineVis.group);
    this.scene.add(this.hideSeekVis.group);
    this.local = new LocalPlayer(physics.mover);

    this.applyQuality(this.quality);
    this.resize();
    // Rotation d'un téléphone, barre d'adresse qui apparaît, plein écran :
    // l'événement « resize » arrive parfois avant que la page ait pris sa
    // nouvelle taille (iOS, Android). On revérifie un peu plus tard, et la
    // boucle de rendu compare de toute façon la taille à chaque image.
    const later = () => {
      this.resize();
      for (const ms of [120, 350, 800]) setTimeout(() => this.syncSize(), ms);
    };
    window.addEventListener('resize', later);
    window.addEventListener('orientationchange', later);
    window.visualViewport?.addEventListener('resize', later);
    document.addEventListener('fullscreenchange', later);
    input.onWeaponCycle = (dir) => {
      if (this.mode !== 'match') return;
      // Bedwars, mode construction : la molette change de bloc.
      if (this.buildMode) {
        this.toggleBlockType();
        return;
      }
      // Bedwars : la molette saute les armes pas encore achetées.
      const st = this.local.state;
      let w = this.desiredWeapon;
      for (let i = 0; i < WEAPON_COUNT; i++) {
        w = (w + dir + WEAPON_COUNT) % WEAPON_COUNT;
        if (ownsWeapon(st, w)) break;
      }
      this.desiredWeapon = w;
    };
    this.enterMenu();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  static async create(
    canvas: HTMLCanvasElement,
    settings: GameSettings,
    audio: AudioEngine,
    input: InputManager,
    hud: HUD,
    net: NetworkState,
    socket: SocketClient,
  ): Promise<Game> {
    const physics = await createClientPhysics(getMap('toy-factory').id);
    return new Game(canvas, settings, physics, audio, input, hud, net, socket);
  }

  // ------------------------------------------------------------ Réglages
  applySettings(s: GameSettings): void {
    const qualityChanged = s.quality !== this.quality;
    this.settings = s;
    this.cam.baseFov = s.fov;
    this.hud.showFps = s.showFps;
    this.audio.setVolumes(s.masterVolume, s.sfxVolume, s.musicVolume);
    if (qualityChanged) this.applyQuality(s.quality);
  }

  private applyQuality(q: Quality): void {
    this.quality = q;
    const shadows = q !== 'low';
    this.renderer.shadowMap.enabled = shadows;
    this.sun.castShadow = shadows;
    this.sun.shadow.mapSize.setScalar(q === 'high' ? 2048 : 1024);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.dynamicScale = 1;
    if (this.mapVisual) {
      this.scene.remove(this.mapVisual.group);
      this.mapVisual.dispose();
    }
    this.mapVisual = buildMap(this.map, q);
    this.scene.add(this.mapVisual.group);
    this.hideSeekVis.configure(this.map, q);
    if (this.huntVisual) {
      this.scene.remove(this.huntVisual.group);
      this.huntVisual.dispose();
      this.huntVisual = null;
    }
    if (this.map.id.endsWith('@chasse')) {
      this.huntVisual = new HuntWallsVisual(shadows);
      if (this.hunt) this.huntVisual.setServerHoles(this.hunt.h);
      this.scene.add(this.huntVisual.group);
    }
    this.scene.remove(this.effects.group);
    this.effects = new Effects(q);
    this.scene.add(this.effects.group);
    if (this.beds) {
      this.scene.remove(this.beds.group);
      this.beds.dispose();
      this.beds = null;
    }
    if (this.map.bases) {
      this.beds = new BedsView(this.map, (pos, color) => {
        // Plumes blanches et éclats de la couleur du lit.
        this.effects.puff(pos, 0xffffff, 30, 3.2);
        this.effects.puff(pos, color, 16, 2.4);
        this.audio.bedBreak({ x: pos.x, y: pos.y, z: pos.z });
      });
      this.beds.sync(this.bw);
      this.scene.add(this.beds.group);
    }
    if (this.merchants) {
      this.scene.remove(this.merchants.group);
      this.merchants.dispose();
      this.merchants = null;
    }
    if (this.map.bases) {
      this.merchants = new MerchantsView(this.map);
      this.merchants.sync(this.bw);
      this.scene.add(this.merchants.group);
    }
    if (this.blocksView) {
      this.scene.remove(this.blocksView.group);
      this.blocksView.dispose();
      this.blocksView = null;
    }
    if (this.map.bases) {
      this.blocksView = new BlocksView();
      for (const [key, state] of this.blockStates) this.blocksView.set(key, state);
      this.scene.add(this.blocksView.group);
    }
    this.remoteProjectiles.clear();
    this.localRockets = [];
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.Material) o.material.needsUpdate = true;
    });
    this.resize();
    this.prewarmShaders();
  }

  /**
   * Compile d'avance les shaders de tout ce qui est caché au départ (effets
   * d'impact, onomatopées, roquettes, armes non équipées…). Sans cela, le GPU
   * les compile à leur première apparition, ce qui provoque une saccade au
   * premier tir qui touche, à la première explosion, etc.
   */
  private prewarmShaders(): void {
    const prewarm = (root: THREE.Object3D, camera: THREE.Camera) => {
      const hidden: THREE.Object3D[] = [];
      root.traverse((o) => {
        if (!o.visible) {
          hidden.push(o);
          o.visible = true;
        }
      });
      try {
        this.renderer.compile(root, camera);
      } finally {
        for (const o of hidden) o.visible = false;
      }
    };
    prewarm(this.scene, this.cam.camera);
    prewarm(this.viewModel.scene, this.viewModel.camera);
  }

  private pixelRatio(): number {
    const dpr = window.devicePixelRatio || 1;
    const base = this.quality === 'low' ? Math.min(dpr, 1) * 0.8 : this.quality === 'medium' ? Math.min(dpr, 1.5) : Math.min(dpr, 2);
    return base * this.dynamicScale;
  }

  /** Dernière taille (px CSS) appliquée au rendu. */
  private viewSize = { w: 0, h: 0 };

  /** Redimensionne si la taille affichée du canvas a changé depuis le dernier rendu. */
  private syncSize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const hgt = this.canvas.clientHeight || window.innerHeight;
    if (w !== this.viewSize.w || hgt !== this.viewSize.h) this.resize();
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const hgt = this.canvas.clientHeight || window.innerHeight;
    this.viewSize = { w, h: hgt };
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(w, hgt, false);
    this.cam.setAspect(w / hgt);
    this.viewModel.setAspect(w / hgt);
  }

  // ------------------------------------------------------------ Arène
  /** Identifiant de l'arène actuellement chargée. */
  get mapId(): string {
    return this.map.id;
  }

  /**
   * Charge une autre arène : nouveau monde physique (même code que le serveur),
   * nouveau décor, nouvelles lumières. Sans effet si l'arène est déjà chargée.
   */
  setMap(mapId: string): void {
    const def = getMap(mapId);
    if (def.id === this.map.id) return;
    this.physics.dispose();
    this.physics = new PhysicsWorld(def);
    this.local.setMover(this.physics.mover);
    this.map = def;
    // Nouveau monde physique : les blocs seront redemandés au serveur.
    this.blockStates.clear();
    this.blockRev = -1;
    this.hunt = null;
    this.hs = null;
    this.applyTheme();
    this.applyQuality(this.quality);
    if (this.mode === 'menu') this.placeMenuAvatars();
  }

  private applyTheme(): void {
    const theme = this.map.theme;
    (this.scene.background as THREE.Color).set(theme.sky);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.set(theme.fog);
    fog.near = theme.fogNear;
    fog.far = theme.fogFar;
    this.sun.color.set(theme.sun);
    this.ambient.color.set(theme.ambient);
    const hemi = HEMI_BY_STYLE[this.map.style];
    this.hemi.color.set(hemi[0]);
    this.hemi.groundColor.set(hemi[1]);
    this.hemi.intensity = hemi[2];
    // Ombres : le cadre de la lumière couvre toute l'arène (plus grande depuis l'agrandissement).
    const [hx, hz] = this.map.halfSize;
    const k = Math.max(1, hx / 32);
    this.sun.position.set(-18 * k, 30 * k, 12 * k);
    const sc = this.sun.shadow.camera;
    sc.left = -hx - 4;
    sc.right = hx + 4;
    sc.top = hz + 6;
    sc.bottom = -hz - 6;
    sc.far = 80 * k;
    sc.updateProjectionMatrix();
  }

  /** Repère de la scène de présentation (menu, fin de match) propre à l'arène. */
  private showcase() {
    const s = this.map.showcase;
    const dx = Math.sin(s.angle);
    const dz = Math.cos(s.angle);
    return { cx: s.pos[0], cz: s.pos[1], dx, dz, px: dz, pz: -dx, angle: s.angle };
  }

  /** Les deux personnages de la scène du menu (orange et bleu). */
  private get menuPair(): [RemotePlayer, RemotePlayer] {
    return [this.players[0]!, this.players[1]!];
  }

  /** Participants du match (salle courante), le joueur local compris. */
  private get matchSlots(): number[] {
    const r = this.room;
    if (!r) return [];
    return r.participants.length > 0 ? r.participants : SLOTS.filter((i) => r.players[i]);
  }

  /** Affiche les adversaires engagés dans le match et cache les autres (et soi-même). */
  private showFoes(): void {
    const slots = this.matchSlots;
    this.players.forEach((p, i) => (p.avatar.root.visible = i !== this.mySlot && slots.includes(i)));
  }

  private placeMenuAvatars(): void {
    const sc = this.showcase();
    const [a, b] = this.menuPair;
    const bx = sc.cx - sc.dx * 4;
    const bz = sc.cz - sc.dz * 4;
    a.avatar.root.position.set(bx - sc.px * 1.3, 0, bz - sc.pz * 1.3);
    b.avatar.root.position.set(bx + sc.px * 1.3, 0, bz + sc.pz * 1.3);
    // Face à face, légèrement tournés vers la caméra du menu.
    a.avatar.root.rotation.y = -Math.PI / 2 - 0.5 + sc.angle;
    b.avatar.root.rotation.y = Math.PI / 2 + 0.5 + sc.angle;
  }

  // ------------------------------------------------------------ Modes
  enterMenu(): void {
    this.mode = 'menu';
    this.room = null;
    this.input.enabled = false;
    this.hud.hide();
    this.effects.clear();
    this.gear.clear();
    this.mineVis.clear();
    this.myGear = null;
    const [a, b] = this.menuPair;
    for (const p of this.players) p.avatar.root.visible = p === a || p === b;
    a.avatar.revive();
    b.avatar.revive();
    a.avatar.setMode('idle');
    b.avatar.setMode('idle');
    this.placeMenuAvatars();
    a.avatar.setWeapon(1);
    b.avatar.setWeapon(3);
    this.cam.setOrbitAngle(0.4);
    this.audio.startMusic();
  }

  enterMatch(state: RoomStateDTO): void {
    this.mode = 'match';
    this.mySlot = state.you;
    this.room = null;
    this.net.reset();
    this.stats = emptyStats();
    this.predictedHits = [];
    this.input.enabled = true;
    this.viewModel.setArmColor(slotColor(this.mySlot));
    for (const p of this.players) {
      p.avatar.setMode('play');
      p.avatar.revive();
    }
    this.effects.clear();
    this.gear.clear();
    this.mineVis.clear();
    this.myGear = null;
    this.grenadeOptimistic = null;
    this.hud.clearTransient();
    this.hud.show();
    this.audio.stopMusic();
    this.desiredWeapon = 1;
    this.buildMode = false;
    this.buildType = WOOL;
    this.onRoomState(state);
    this.showFoes();
  }

  get inMatch(): boolean {
    return this.mode === 'match';
  }

  setPaused(p: boolean): void {
    this.paused = p;
  }

  // ------------------------------------------------------------ Événements réseau
  /**
   * Fin de match : le vainqueur au centre en pose de victoire, les autres
   * rangés de part et d'autre (déçus), tous face à la caméra.
   */
  private placeVictoryScene(s: RoomStateDTO): void {
    const sc = this.showcase();
    const draw = s.matchWinner === -1 || s.matchWinner === null;
    const slots = this.matchSlots.slice().sort((a, b) => (s.scores[b] ?? 0) - (s.scores[a] ?? 0));
    for (const p of this.players) p.avatar.root.visible = false;
    if (slots.length <= 2 && s.matchWinnerTeam === null) {
      // Face-à-face historique : vainqueur à droite, perdant à gauche.
      const winner = draw ? (slots[0] ?? 0) : (s.matchWinner as number);
      const loser = slots.find((i) => i !== winner) ?? (winner === 0 ? 1 : 0);
      const w = this.players[winner]!;
      const l = this.players[loser]!;
      for (const p of [w, l]) {
        p.avatar.revive();
        p.avatar.root.visible = true;
      }
      w.avatar.setMode(draw ? 'idle' : 'victory');
      l.avatar.setMode(draw ? 'idle' : 'defeat');
      w.avatar.root.position.set(sc.cx + sc.px * 1.4, 0, sc.cz + sc.pz * 1.4);
      l.avatar.root.position.set(sc.cx - sc.px * 1.4, 0, sc.cz - sc.pz * 1.4);
      w.avatar.root.rotation.y = Math.PI - 0.3 + sc.angle;
      l.avatar.root.rotation.y = Math.PI + 0.3 + sc.angle;
      return;
    }
    // Plus de deux joueurs : le vainqueur au centre, un peu en avant ; les autres alternent à gauche et à droite.
    // En équipes : toute l'équipe gagnante devant, en pose de victoire.
    const winners = draw ? [] : slots.filter((i) => this.isMatchWinner(s, i));
    const lead = draw ? -1 : winners.includes(s.matchWinner as number) ? (s.matchWinner as number) : (winners[0] ?? -1);
    const order = draw ? slots : [lead, ...winners.filter((i) => i !== lead), ...slots.filter((i) => !winners.includes(i))].filter((i) => i >= 0);
    order.forEach((slot, k) => {
      const p = this.players[slot]!;
      p.avatar.revive();
      p.avatar.root.visible = true;
      const first = k === 0;
      p.avatar.setMode(draw ? 'idle' : winners.includes(slot) ? 'victory' : 'defeat');
      const side = k === 0 ? 0 : k % 2 === 1 ? -1 : 1;
      const lane = Math.ceil(k / 2);
      const off = side * lane * 1.5;
      const back = first ? 0 : 0.8 + lane * 0.3;
      p.avatar.root.position.set(sc.cx + sc.px * off - sc.dx * back, 0, sc.cz + sc.pz * off - sc.dz * back);
      p.avatar.root.rotation.y = Math.PI + sc.angle - side * 0.25;
    });
  }

  /**
   * Bedwars en équipes : couleurs Rouge / Bleu sur les personnages, le bras
   * en vue subjective, les lits, les blocs et les auvents des marchands.
   */
  private applyTeams(s: RoomStateDTO): void {
    if (!setSlotTeams(s.teams ? s.team : null)) return;
    for (const p of this.players) p.avatar.setColor(slotColor(p.slot));
    this.viewModel.setArmColor(slotColor(this.mySlot));
  }

  /** Le joueur a-t-il gagné le match (lui ou son équipe) ? */
  private isMatchWinner(s: RoomStateDTO, slot: number): boolean {
    if (s.matchWinnerTeam !== null && s.matchWinnerTeam !== undefined) return s.team[slot] === s.matchWinnerTeam;
    return s.matchWinner === slot;
  }

  /** Équipe gagnante (format Équipes) : nom, sinon null. */
  private teamLabel(slot: number): string {
    const t = slotTeam(slot);
    return t >= 0 ? `l’équipe ${TEAMS[t]!.name}` : (this.names[slot] ?? '?');
  }

  /** Nom de chaque emplacement (« Joueur N » si la place est vide). */
  private get names(): string[] {
    return SLOTS.map((i) => this.room?.players[i]?.name ?? `Joueur ${i + 1}`);
  }

  onRoomState(s: RoomStateDTO): void {
    const prev = this.room;
    this.room = s;
    this.applyTeams(s);
    if (this.mode !== 'match') return;
    this.hud.setRoom(s);
    const phaseChanged = !prev || prev.phase !== s.phase || prev.round !== s.round;

    if (phaseChanged) {
      if (s.phase === 'countdown') {
        // Nouvelle manche
        this.effects.clear();
        this.gear.clear();
        this.mineVis.clear();
        this.hideSeekVis.clear();
        this.lastHintDirs = null;
        this.flashEnd = 0;
        this.hs = null;
        this.grenadeOptimistic = null;
        this.remoteProjectiles.clear();
        this.localRockets = [];
        this.lastCountdown = -1;
        this.desiredWeapon = 1;
        for (const p of this.players) {
          p.avatar.revive();
          p.avatar.setMode('play');
        }
        this.showFoes();
        if (s.round === 1 && prev?.phase !== 'countdown') this.stats = emptyStats();
        this.faceFoe = getMode(s.mode).hunt;
      }
      if (s.phase === 'playing') {
        this.playingSince = performance.now();
      }
      if (s.phase === 'sudden') {
        this.audio.suddenDeath();
        const mode = getMode(s.mode);
        const msg =
          mode.kind === 'rounds'
            ? 'MORT SUBITE : la prochaine touche remporte la manche !'
            : mode.zone
              ? 'PROLONGATION : le prochain point remporte le match !'
              : 'PROLONGATION : la prochaine élimination remporte le match !';
        this.hud.showNotice(msg, true, 5000);
      }
      if (s.phase === 'roundEnd') {
        // Cache-cache : plusieurs joueurs peuvent marquer dans la même manche.
        const won = getMode(s.mode).hideSeek ? (s.roundPoints[s.you] ?? 0) > 0 : s.lastRoundWinner === s.you;
        if (!won && s.lastRoundWinner === -1) this.audio.roundLose();
        else if (won) this.audio.roundWin();
        else this.audio.roundLose();
      }
      if (s.phase === 'matchEnd') {
        if (this.isMatchWinner(s, s.you)) this.audio.victory();
        else this.audio.defeat();
        this.input.exitLock();
        this.placeVictoryScene(s);
        this.hud.setCenter('', '', false);
        this.gear.clear();
        this.mineVis.clear();
      }
    }
    if (s.pausedUntil > 0) {
      const gone = this.matchSlots.filter((i) => i !== s.you && s.players[i] && !s.players[i]!.connected).map((i) => s.players[i]!.name);
      const who = gone.length === 0 ? 'Un joueur' : gone.join(', ');
      this.hud.showNotice(`${who} ${gone.length > 1 ? 'sont déconnectés' : 'est déconnecté'}… partie en pause (reconnexion possible 30 s)`, true, 0);
    } else if (prev && prev.pausedUntil > 0) {
      this.hud.showNotice('Tout le monde est reconnecté : reprise !', false, 2500);
    }
    // Un joueur a quitté le match : son personnage disparaît.
    if (prev && prev.participants.length !== s.participants.length && s.phase !== 'matchEnd') this.showFoes();
  }

  onSnapshot(s: Snapshot): void {
    if (this.mode !== 'match') return;
    this.net.pushSnapshot(s);
    if (s.gear) {
      if (this.grenadeOptimistic && s.gear.g <= this.grenadeOptimistic[0]) this.grenadeOptimistic = null;
      this.myGear = s.gear;
    }
    if (this.room?.phase !== 'matchEnd') {
      const mines = s.mn ?? [];
      this.myMines = mines.filter((m) => m.o === this.mySlot).length;
      for (const p of this.mineVis.sync(mines, this.mySlot)) this.audio.mineBeep({ x: p.x, y: p.y, z: p.z });
      this.gear.syncMedkits(s.mk);
      this.zone = s.zone;
      this.gear.setZone(s.zone, this.mySlot);
    }
    this.respawnAt = s.ra;
    this.bw = s.bw ?? null;
    if (s.bw?.bk) this.applyBlocks(s.bw.bk);
    this.beds?.sync(this.bw);
    this.merchants?.sync(this.bw);
    // Bedwars : tintement quand des pièces arrivent (forge, récompense) ; pas pour un achat.
    const coins = this.bw ? this.bw.c : -1;
    if (coins > this.lastCoins && this.lastCoins >= 0) this.audio.coin();
    this.lastCoins = coins;
    this.hud.setBeds(this.bw ? this.bw.a : null, this.room?.eliminated ?? []);
    this.hunt = s.hunt;
    this.hs = s.hs;
    // Aveuglement du chercheur : l'instantané fait foi (reconnexion, fin de manche).
    if (s.hs && s.hs.sk === this.mySlot) {
      const now = performance.now();
      if (s.hs.bl > 0) {
        this.flashEnd = now + s.hs.bl * 1000;
        this.flashDur = s.hs.bd * 1000;
      } else if (this.flashEnd > now) this.flashEnd = now;
    }
    if (this.huntVisual) {
      const fresh = this.huntVisual.setServerHoles(s.hunt?.h ?? []);
      // Éclats de bois pour les trous que la prédiction locale n'a pas déjà montrés.
      if (s.hunt && this.huntShotTurn !== s.hunt.n) for (const hole of fresh) this.splinters(hole);
    }
    if (s.sp && s.sp[0] !== this.spawnSeq) {
      // Nouvelle apparition : regarder du côté dégagé choisi par le serveur
      // (la caméra décide ensuite de l'orientation envoyée dans les entrées).
      this.spawnSeq = s.sp[0];
      this.spawnYaw = s.sp[1];
      this.cam.yaw = s.sp[1];
      this.cam.pitch = 0;
    }
    if (s.me && this.faceFoe) {
      // Chasse : chacun commence face au muret de l'adversaire.
      const foe = s.players.find((p) => p.i !== this.mySlot);
      if (foe) {
        this.cam.yaw = Math.atan2(-(foe.x - s.me.x), -(foe.z - s.me.z));
        this.cam.pitch = 0;
      }
      this.faceFoe = false;
    }
    if (s.me) {
      this.local.reconcile(s.me, s.ack, s.hp);
      const alive = s.me.alive;
      if (alive !== this.wasAlive) {
        this.wasAlive = alive;
        if (!alive) this.diedAt = performance.now();
        else this.lastKiller = null;
        this.onLocalDeathChange(!alive);
      }
    }
  }

  onShot(ev: ShotEvent): void {
    if (this.mode !== 'match' || ev.shooter === this.mySlot) return;
    const remote = this.players[ev.shooter];
    if (!remote) return;
    const w = WEAPONS[ev.weapon]!;
    remote.avatar.fire();
    const muzzle = remote.muzzle(this.tmpV);
    this.effects.muzzleFlash(muzzle, w.id === 'shotgun' || w.id === 'launcher' ? 0.9 : 0.6);
    this.audio.shot(w.id, muzzle);
    const origin = muzzle.clone();
    ev.ends.forEach((end, i) => {
      const e = v3(end);
      if (i < 4 || w.pellets <= 4 || Math.random() < 0.5) this.effects.tracer(origin, e, 0xffb3a0, w.id === 'sniper' ? 2.2 : 1);
      if (!ev.hits[i]) {
        const n = this.tmpV2.copy(origin).sub(e).normalize();
        this.effects.impact(e, n.clone());
      }
    });
  }

  onHit(ev: HitEvent): void {
    if (this.mode !== 'match') return;
    const at = v3(ev.at);
    if (ev.armored) {
      // Tir encaissé par le Blindage : étincelles dorées + bruit métallique.
      this.audio.armorHit(ev.kind === 'dealt' ? { x: at.x, y: at.y, z: at.z } : null);
      this.effects.puff(ev.kind === 'dealt' ? at : this.tmpV.set(this.local.state.x, this.local.state.y - 0.6, this.local.state.z), 0xffd23f, 10, 3);
    }
    if (ev.kind === 'dealt') {
      this.stats.hits++;
      this.stats.damage += ev.damage;
      if (ev.headshot) this.stats.headshots++;
      if (ev.killed) this.stats.kills++;
      // Touche déjà affichée par la prédiction locale ? (une touche par tir)
      const t = performance.now();
      while (this.predictedHits.length && t - this.predictedHits[0]! > PREDICTED_HIT_WINDOW_MS) this.predictedHits.shift();
      const predicted = this.predictedHits.length > 0;
      if (predicted) this.predictedHits.shift();
      if (!predicted || ev.killed) {
        this.hud.hit(ev.headshot, ev.killed);
        this.audio.hitmarker(ev.headshot, ev.killed);
      }
      if (!predicted) this.effects.playerHit(at, ev.headshot);
      const p = at.clone().project(this.cam.camera);
      if (p.z < 1) {
        const x = ((p.x + 1) / 2) * window.innerWidth;
        const y = ((1 - p.y) / 2) * window.innerHeight;
        this.hud.damageNumber(x, y, ev.damage, ev.headshot);
      }
    } else {
      this.audio.hurt();
      this.cam.shake(Math.min(0.6, ev.damage / 60));
      // Cache-cache : tir raté du chercheur (la balle n'a touché qu'un décor).
      if (this.hs && this.hs.sk === this.mySlot) this.hud.showNotice(`Raté : −${ev.damage} PV (ce n’était pas lui !)`, true, 1500);
      const dx = ev.from[0] - this.local.state.x;
      const dz = ev.from[2] - this.local.state.z;
      if (Math.hypot(dx, dz) > 0.5) {
        const angleTo = Math.atan2(-dx, -dz); // lacet vers la source
        let rel = this.cam.yaw - angleTo;
        rel = Math.atan2(Math.sin(rel), Math.cos(rel));
        this.hud.damageFrom(rel);
      }
    }
  }

  onExplosion(ev: ExplosionEvent): void {
    if (this.mode !== 'match') return;
    const pos = v3(ev.pos);
    this.effects.explosion(pos, ev.radius);
    this.audio.explosion(pos);
    const d = pos.distanceTo(this.tmpV.set(this.local.state.x, this.local.state.y, this.local.state.z));
    if (d < 14) this.cam.shake(Math.max(0, 0.8 - d / 18));
    if (ev.owner === this.mySlot && this.localRockets.length) {
      // Retire la roquette cosmétique la plus proche
      let best = 0;
      let bestD = Infinity;
      this.localRockets.forEach((r, i) => {
        const dd = r.pos.distanceTo(pos);
        if (dd < bestD) {
          bestD = dd;
          best = i;
        }
      });
      const r = this.localRockets.splice(best, 1)[0]!;
      this.effects.releaseProjectile(r.vis);
    }
  }

  /** Déclenchement ou fin d'un atout de classe (l'un ou l'autre joueur). */
  onAbility(ev: AbilityEvent): void {
    if (this.mode !== 'match') return;
    const mine = ev.slot === this.mySlot;
    const pos = v3(ev.pos);
    const cfg = getClass(ev.cls);
    this.audio.ability(ev.cls, !ev.ended, mine ? null : { x: pos.x, y: pos.y, z: pos.z });
    // Nuage coloré là où l'adversaire disparaît / réapparaît, ou active son Blindage.
    if (!mine && ev.cls !== 'support' && ev.cls !== 'trapper') this.effects.puff(pos.clone().setY(pos.y - CENTER_TO_FEET), CLASS_COLOR[ev.cls], ev.cls === 'stealth' ? 34 : 18);
    if (mine) {
      if (ev.cls === 'trapper') {
        if (!ev.ended) this.hud.showNotice('DÉTONATION : tes mines explosent !', false, 1600);
      } else if (!ev.ended) this.hud.showNotice(`${cfg.ability.toUpperCase()} ACTIVÉ (${cfg.duration} s)`, false, 1600);
      else this.hud.showNotice(`${cfg.ability} terminé — recharge ${cfg.cooldown} s`, false, 1800);
    } else if (!ev.ended) {
      const who = this.names[ev.slot] ?? 'Un adversaire';
      const msg: Record<ClassId, string> = {
        stealth: `${who} est devenu invisible !`,
        support: `${who} écoute tes pas et tes tirs (radar) !`,
        action: `${who} active son Blindage !`,
        trapper: `${who} fait sauter ses mines !`,
      };
      this.hud.showNotice(msg[ev.cls], true, 2200);
    }
  }

  /** Radar sonore (classe Support) : direction d'un bruit de l'adversaire. */
  onPing(ev: PingEvent): void {
    if (this.mode !== 'match') return;
    const dx = ev.pos[0] - this.local.state.x;
    const dz = ev.pos[2] - this.local.state.z;
    const angleTo = Math.atan2(-dx, -dz);
    let rel = this.cam.yaw - angleTo;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    this.hud.ping(rel, ev.kind);
    this.audio.radarPing();
    this.pings++;
  }

  /** Trousse de soin ramassée (par l'un ou l'autre joueur). */
  onPickup(ev: PickupEvent): void {
    if (this.mode !== 'match') return;
    const pos = this.gear.removeMedkit(ev.id) ?? v3(ev.pos);
    this.effects.heal(pos);
    this.audio.pickup({ x: pos.x, y: pos.y, z: pos.z });
    if (ev.slot === this.mySlot) this.hud.healed(ev.heal);
  }

  /** Mode Chasse : résultat d'un tour (touche, raté, temps écoulé). */
  onHunt(ev: HuntEvent): void {
    if (this.mode !== 'match') return;
    this.huntResult = { ev, t: performance.now() };
    const mine = ev.shooter === this.mySlot;
    const names = this.names;
    if (mine) {
      if (ev.part) {
        this.stats.hits++;
        this.stats.damage += ev.points;
        if (ev.part === 'head') this.stats.headshots++;
        this.hud.hit(ev.part === 'head', false);
        this.audio.hitmarker(ev.part === 'head', ev.part === 'head');
        if (ev.at) {
          const p = v3(ev.at).project(this.cam.camera);
          if (p.z < 1) this.hud.damageNumber(((p.x + 1) / 2) * window.innerWidth, ((1 - p.y) / 2) * window.innerHeight, ev.points, ev.part === 'head');
        }
      }
    } else if (ev.part) {
      this.audio.hurt();
      this.cam.shake(ev.part === 'head' ? 0.6 : 0.35);
      this.hud.showNotice(`${names[ev.shooter]} t’a touché ${HUNT_PART_NAMES[ev.part]} : +${ev.points}`, true, 2600);
    } else if (!ev.timeout) {
      this.hud.showNotice('Raté ! La balle ne t’a pas touché.', false, 2200);
    }
    if (ev.at && !mine) this.effects.playerHit(v3(ev.at), ev.part === 'head');
  }

  /**
   * Cache-cache : indice. Le chercheur ne reçoit qu'une direction (lacet vers
   * le joueur caché, au moment de l'indice) : des arcs d'onde arrivent de ce
   * côté et une flèche autour du viseur l'indique quelques secondes. Ni la
   * position ni la distance ne sont transmises. Le joueur caché voit une
   * petite onde partir de ses pieds.
   */
  onHint(ev: HintEvent): void {
    if (this.mode !== 'match') return;
    const st = this.local.state;
    if (ev.dirs !== null) {
      this.lastHintDirs = ev.dirs.slice();
      this.hintUntil = performance.now() + HINT_ARROW_MS;
      for (const dir of ev.dirs) {
        this.hideSeekVis.hintDirection(dir);
        // Son stéréo venant de cette direction (à distance fixe : il ne dit rien de la distance).
        this.audio.hintWave({ x: st.x - Math.sin(dir) * 10, y: st.y, z: st.z - Math.cos(dir) * 10 });
      }
      const n = ev.dirs.length;
      this.hud.showNotice(n > 1 ? `📡 Indice : ${n} ondes arrivent de ces directions !` : '📡 Indice : l’onde arrive de cette direction !', false, 2600);
    } else {
      this.hideSeekVis.pulse([st.x, st.y - CENTER_TO_FEET, st.z]);
      this.audio.hintWave(null);
      this.hud.showNotice('📡 Une onde vient d’indiquer ta direction au chercheur !', true, 2600);
    }
  }

  /** Cache-cache : une flashbang du joueur caché vient d'éclater. */
  onFlash(ev: FlashEvent): void {
    if (this.mode !== 'match') return;
    this.flashes++;
    const pos = v3(ev.pos);
    this.effects.flashBang(pos);
    this.audio.flashBang({ x: pos.x, y: pos.y, z: pos.z });
    const seeker = this.hs?.sk === this.mySlot;
    if (seeker && ev.blinded) {
      this.flashEnd = performance.now() + ev.dur * 1000;
      this.flashDur = ev.dur * 1000;
      this.audio.tinnitus(ev.dur);
      this.cam.shake(0.5);
      this.hud.showNotice('💥 Flashbang ! Tu es aveuglé…', true, 2600);
    } else if (seeker) {
      this.hud.showNotice('Flashbang : tu n’as pas vu l’éclair', false, 2000);
    } else if (ev.blinded) {
      this.hud.showNotice(`💥 Chercheur aveuglé ${HIDESEEK.flashBlind} s : change de cachette !`, false, 2600);
    } else {
      this.hud.showNotice('Raté : le chercheur n’a pas vu l’éclair', true, 2200);
    }
  }

  /** Écran blanc du chercheur aveuglé, avec un fondu à la fin. */
  private updateFlashed(): void {
    const left = this.flashEnd - performance.now();
    if (this.mode !== 'match' || left <= 0 || !this.hs || this.hs.sk !== this.mySlot) {
      this.hud.setFlashed(0);
      return;
    }
    const fade = Math.max(1, this.flashDur * HIDESEEK.flashFade);
    this.hud.setFlashed(left >= fade ? 1 : left / fade);
  }

  /** Flèche de l'indice : suit la caméra tant qu'elle est affichée. */
  private updateHintArrow(): void {
    if (this.mode !== 'match' || this.lastHintDirs === null || performance.now() > this.hintUntil) {
      if (this.hud.hintArrowShown) this.hud.setHintArrow(null);
      return;
    }
    this.hud.setHintArrow(
      this.lastHintDirs.map((d) => {
        const rel = this.cam.yaw - d;
        return Math.atan2(Math.sin(rel), Math.cos(rel));
      }),
    );
  }

  /** Cache-cache : nuage de fumée quand un déguisement change. */
  private disguisePuff(x: number, y: number, z: number, mine: boolean): void {
    const pos = new THREE.Vector3(x, y + 0.8, z);
    this.effects.puff(pos, 0xffffff, 22, 2.8);
    this.audio.disguise(mine ? null : { x: pos.x, y: pos.y, z: pos.z });
  }

  /**
   * Joueur déguisé : caméra à la troisième personne, derrière son objet (il
   * voit son déguisement), rapprochée si un mur est dans le dos.
   */
  /** Joueurs que le spectateur peut suivre : adversaires vivants et visibles, dans l'ordre des emplacements. */
  private spectateCandidates(renderT: number): number[] {
    return this.foeSlots.filter((slot) => {
      const os = this.net.interpolatePlayer(slot, renderT);
      return os !== null && (os.f & SNAP_FLAG.alive) !== 0 && (os.f & (SNAP_FLAG.invisible | SNAP_FLAG.hidden)) === 0;
    });
  }

  /**
   * Joueur KO dans une partie à 3 ou plus, sans réapparition prévue : la caméra
   * suit un autre joueur encore en jeu (d'abord celui qui m'a éliminé), à la
   * troisième personne. Clic ou Espace : joueur suivant. Renvoie false si la
   * caméra de mort habituelle s'applique.
   */
  private updateSpectator(dt: number, renderT: number): boolean {
    const room = this.room;
    const live = room && (room.phase === 'playing' || room.phase === 'sudden' || room.phase === 'roundEnd');
    if (!room || !live || this.matchSlots.length < 3 || this.respawnAt > 0) {
      this.spectating = null;
      this.specNext = false;
      return false;
    }
    const cands = this.spectateCandidates(renderT);
    if (cands.length === 0) {
      this.spectating = null;
      this.specNext = false;
      return false;
    }
    let target = this.spectating;
    if (target === null || !cands.includes(target)) {
      target = this.lastKiller !== null && cands.includes(this.lastKiller) ? this.lastKiller : cands[0]!;
      this.specNext = false;
    } else if (this.specNext) {
      target = cands[(cands.indexOf(target) + 1) % cands.length]!;
      this.specSwitches++;
    }
    this.specNext = false;
    if (target !== this.spectating) this.specFresh = true;
    this.spectating = target;
    const os = this.net.interpolatePlayer(target, renderT)!;
    // Derrière le joueur suivi, un peu au-dessus, rapprochée par les murs.
    if (this.specFresh) this.specYaw = os.yaw;
    else {
      let d = os.yaw - this.specYaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.specYaw += d * Math.min(1, dt * 5);
    }
    const pitch = -0.32;
    const def = os.d !== undefined ? disguisesFor(this.map)[os.d] : undefined;
    const hgt = def ? Math.max(1.2, def.height) : 1.7;
    const feet = os.y - CENTER_TO_FEET;
    const focus: Vec3 = [os.x, feet + Math.min(2.6, hgt * 0.9 + 0.2), os.z];
    const dir = aimDirection(this.specYaw, pitch);
    const back: Vec3 = [-dir[0], -dir[1], -dir[2]];
    const want = 4.2 + (def ? Math.min(2.5, hgt * 0.6) : 0);
    const hit = this.physics.raycast(focus, back, want + 0.3);
    const dist = hit ? Math.max(0.5, hit.dist - 0.3) : want;
    const goal = this.tmpV2.set(focus[0] + back[0] * dist, focus[1] + back[1] * dist, focus[2] + back[2] * dist);
    if (this.specFresh) this.specPos.copy(goal);
    else this.specPos.lerp(goal, Math.min(1, dt * 10));
    // Un mur ne doit jamais se glisser entre la caméra lissée et le joueur suivi.
    if (hit) this.specPos.copy(goal);
    this.specFresh = false;
    const cam = this.cam.camera;
    this.cam.setZoom(null);
    cam.fov += (this.cam.baseFov - cam.fov) * Math.min(1, dt * 8);
    cam.updateProjectionMatrix();
    cam.position.copy(this.specPos);
    cam.lookAt(focus[0], focus[1], focus[2]);
    return true;
  }

  private updateThirdPerson(dt: number): void {
    const st = this.local.state;
    const def = this.hs && this.hs.d >= 0 ? disguisesFor(this.map)[this.hs.d] : undefined;
    const hgt = def?.height ?? 1.5;
    const feet = st.y - CENTER_TO_FEET;
    const target: Vec3 = [st.x, feet + Math.min(2.6, Math.max(1.2, hgt * 0.85)), st.z];
    const dir = aimDirection(this.cam.yaw, this.cam.pitch);
    const back: Vec3 = [-dir[0], -dir[1], -dir[2]];
    const want = 2.8 + Math.min(2.5, hgt * 0.7);
    const hit = this.physics.raycast(target, back, want + 0.3);
    const dist = hit ? Math.max(0.4, hit.dist - 0.3) : want;
    const cam = this.cam.camera;
    this.cam.setZoom(null);
    cam.fov += (this.cam.baseFov - cam.fov) * Math.min(1, dt * 8);
    cam.updateProjectionMatrix();
    cam.position.set(target[0] + back[0] * dist, target[1] + back[1] * dist, target[2] + back[2] * dist);
    cam.rotation.set(this.cam.pitch, this.cam.yaw, 0);
  }

  /** Éclats de bois à l'endroit d'un trou dans un muret. */
  private splinters(hole: HuntHole): void {
    const z = hole[0] === 0 ? HUNT.wallZ : -HUNT.wallZ;
    const pos = new THREE.Vector3(hole[1], hole[2], z);
    this.effects.puff(pos, 0xd9a066, 16, 2.6);
    this.effects.impact(pos, null, 0xf1cf98);
    this.audio.impact({ x: pos.x, y: pos.y, z: pos.z });
  }

  /** Bedwars : un lit vient d'être détruit (le nuage de plumes suit l'instantané). */
  onBed(ev: BedEvent): void {
    if (this.mode !== 'match' || !this.room) return;
    this.bedsBroken++;
    const owner = this.teamLabel(ev.owner);
    const by = ev.by !== null ? (this.names[ev.by] ?? '?') : null;
    const mine = ev.owner === this.mySlot || (slotTeam(ev.owner) >= 0 && slotTeam(ev.owner) === slotTeam(this.mySlot));
    const ours = ev.by !== null && (ev.by === this.mySlot || (slotTeam(ev.by) >= 0 && slotTeam(ev.by) === slotTeam(this.mySlot)));
    if (mine && slotTeam(this.mySlot) >= 0) {
      this.audio.bedAlarm();
      this.hud.showNotice(by ? `${by} a détruit le lit de ton équipe ! Votre prochaine mort sera définitive.` : 'Le lit de ton équipe est tombé : ta prochaine mort sera définitive.', true, 4000);
    } else if (ours && ev.by !== this.mySlot) {
      this.hud.showNotice(`${by} a détruit le lit de ${owner} !`, false, 3000);
    } else if (ev.owner === this.mySlot) {
      this.audio.bedAlarm();
      this.hud.showNotice(by ? `${by} a détruit ton lit ! Ta prochaine mort sera définitive.` : 'Ton lit est tombé : ta prochaine mort sera définitive.', true, 4000);
    } else if (ev.by === this.mySlot) {
      this.hud.showNotice(slotTeam(ev.owner) >= 0 ? `Lit de ${owner} détruit ! Leur prochaine mort sera définitive.` : `Lit de ${owner} détruit ! Sa prochaine mort sera définitive.`, false, 3000);
    } else if (by) {
      this.hud.showNotice(`${by} a détruit le lit de ${owner}.`, false, 2500);
    }
  }

  onFeed(ev: KillFeedEvent): void {
    if (this.mode !== 'match' || !this.room) return;
    if (ev.victim === this.mySlot) this.lastKiller = ev.killer !== null && ev.killer !== ev.victim ? ev.killer : null;
    this.hud.feed(ev, this.names);
  }

  // ------------------------------------------------------------ Tir local (prédiction visuelle)
  private onLocalFire(weaponIdx: number, inputSeq: number, renderTime: number | undefined): void {
    const w = WEAPONS[weaponIdx]!;
    const s = this.local.state;
    this.stats.shots++;
    this.viewModel.fire(weaponIdx);
    this.audio.shot(w.id, null);
    this.cam.kick(w.recoil * (s.aiming ? 0.6 : 1));
    const eye: Vec3 = [s.x, s.y - CENTER_TO_FEET + eyeHeightFor(s.stance, EYE_HEIGHT), s.z];
    const aim = aimDirection(s.yaw, s.pitch);
    // Point de départ visuel : la bouche du canon (approximation monde)
    const right = new THREE.Vector3(Math.cos(s.yaw), 0, -Math.sin(s.yaw));
    const fwd = v3(aim);
    const scoped = s.aiming && w.id === 'sniper';
    const muzzle = v3(eye)
      .addScaledVector(fwd, 0.6)
      .addScaledVector(right, s.aiming ? 0.02 : 0.2)
      .add(new THREE.Vector3(0, scoped ? -0.1 : s.aiming ? -0.12 : -0.2, 0));
    if (w.kind === 'projectile' && w.projectile) {
      const vis = this.effects.acquireProjectile();
      const pos = v3(eye).addScaledVector(fwd, 0.7);
      vis.group.position.copy(pos);
      this.localRockets.push({ vis, pos, vel: fwd.clone().multiplyScalar(w.projectile.speed), age: 0 });
      this.effects.lightFlash(muzzle, 2, 0.06);
      return;
    }
    // Même dispersion (tirée du numéro d'entrée) et même instant de rendu que
    // ceux utilisés par le serveur : la prédiction correspond à son verdict.
    const spread = effectiveSpread(w, s.aiming, Math.hypot(s.vx, s.vz), s.grounded);
    const rand = shotRandom(inputSeq);
    // Adversaires touchables : un adversaire invisible est un leurre, pas de prédiction de touche.
    // En équipes, les balles traversent les coéquipiers (comme sur le serveur).
    const foes = this.enemySlots
      .map((i) => this.net.interpolatePlayer(i, renderTime))
      .filter((o): o is PlayerSnap => !!o && (o.f & SNAP_FLAG.alive) !== 0 && (o.f & SNAP_FLAG.invisible) === 0 && this.room?.phase !== 'roundEnd');
    let hitPoint: THREE.Vector3 | null = null;
    let head = false;
    if (this.huntVisual && this.hunt) {
      // Chasse : la balle traverse les murets (trous prédits) ; silhouette à quatre pattes.
      const dir = spreadDirection(aim as Vec3, spread, rand);
      const hit = this.physics.raycast(eye, dir, w.rangeMax);
      let dist = hit ? hit.dist : w.rangeMax;
      const other = this.net.interpolatePlayer(this.foeSlots[0] ?? -1, renderTime);
      const visible = other && (other.f & SNAP_FLAG.hidden) === 0 && (other.f & SNAP_FLAG.prone) !== 0;
      const ph = visible ? rayProne(eye, dir, dist, [other.x, other.y, other.z], other.yaw) : null;
      if (ph) dist = ph.dist;
      const end = new THREE.Vector3(eye[0] + dir[0] * dist, eye[1] + dir[1] * dist, eye[2] + dir[2] * dist);
      this.effects.tracer(muzzle, end, 0xfff3a0, 2.2);
      this.huntShotTurn = this.hunt.n;
      [HUNT.wallZ, -HUNT.wallZ].forEach((wz, wi) => {
        if (Math.abs(dir[2]) < 1e-9) return;
        const t = (wz - eye[2]) / dir[2];
        if (t < 0 || t > dist) return;
        const x = Math.round((eye[0] + dir[0] * t) * 1000) / 1000;
        const y = Math.round((eye[1] + dir[1] * t) * 1000) / 1000;
        if (Math.abs(x) >= HUNT.wallHalfWidth || y < 0 || y >= HUNT.wallHeight) return;
        const hole: HuntHole = [wi, x, y];
        this.huntVisual!.predict(hole);
        this.splinters(hole);
      });
      if (ph) {
        this.predictedHits.push(performance.now());
        this.effects.playerHit(end, ph.part === 'head');
      } else if (hit && dist === hit.dist) this.effects.impact(end, v3(hit.normal));
      return;
    }
    for (let i = 0; i < w.pellets; i++) {
      const dir = spreadDirection(aim as Vec3, spread, rand);
      const hit = this.physics.raycast(eye, dir, w.rangeMax);
      const maxD = hit ? hit.dist : w.rangeMax;
      // Chaque plomb s'arrête sur le premier adversaire rencontré (comme sur le serveur).
      let ph: { dist: number; head: boolean } | null = null;
      for (const o of foes) {
        let r: { dist: number; head: boolean } | null;
        if (o.d === undefined) r = rayPlayer(eye, dir, ph ? ph.dist : maxD, [o.x, o.y, o.z]);
        else {
          // Cache-cache : hitbox de l'objet du déguisement.
          const def = disguisesFor(this.map)[o.d];
          const t: number = def ? rayDisguise(eye, dir, ph ? ph.dist : maxD, [o.x, o.y - CENTER_TO_FEET, o.z], o.yaw, def) : -1;
          r = t >= 0 ? { dist: t, head: false } : null;
        }
        if (r && (!ph || r.dist < ph.dist)) ph = r;
      }
      const dist = ph ? ph.dist : maxD;
      const end = new THREE.Vector3(eye[0] + dir[0] * dist, eye[1] + dir[1] * dist, eye[2] + dir[2] * dist);
      if (i < 5 || i % 2 === 0) this.effects.tracer(muzzle, end, 0xfff3a0, w.id === 'sniper' ? 2.2 : 1);
      if (ph) {
        hitPoint ??= end;
        head ||= ph.head;
      } else if (hit) this.effects.impact(end, v3(hit.normal));
    }
    if (hitPoint) {
      // Retour de touche immédiat ; les dégâts et l'élimination restent
      // confirmés par le serveur (onHit).
      this.predictedHits.push(performance.now());
      this.hud.hit(head, false);
      this.audio.hitmarker(head, false);
      this.effects.playerHit(hitPoint, head);
    }
  }

  /** Adversaires du match (emplacements). */
  private get foeSlots(): number[] {
    return this.matchSlots.filter((i) => i !== this.mySlot);
  }

  /** Adversaires au sens du tir : les autres joueurs, sauf ceux de mon équipe (Bedwars en équipes). */
  private get enemySlots(): number[] {
    const mine = slotTeam(this.mySlot);
    return this.foeSlots.filter((i) => mine < 0 || slotTeam(i) !== mine);
  }

  /** Interpolation et rendu d'un adversaire (personnage, déguisement, bouclier, pas). */
  private updateFoe(otherSlot: number, renderT: number, dt: number): void {
    const remote = this.players[otherSlot];
    if (!remote) return;
    const os = this.net.interpolatePlayer(otherSlot, renderT);
    const res = remote.apply(os, dt, this.time);
    const invisible = os !== null && (os.f & (SNAP_FLAG.invisible | SNAP_FLAG.hidden)) !== 0;
    // Cache-cache : un joueur caché vivant est dessiné sous la forme de son objet.
    const disguised = os !== null && os.d !== undefined && (os.f & SNAP_FLAG.alive) !== 0;
    // Pas d'instantané (seuls les participants sont transmis, ou position tenue secrète) : rien à dessiner.
    remote.avatar.root.visible = os !== null && !invisible && !disguised;
    if (os && os.d !== undefined) {
      // Pas de « pouf » si l'objet n'était pas affiché (yeux bandés, aveuglé) : il trahirait la cachette.
      const wasShown = this.hideSeekVis.isVisible(otherSlot);
      const changed = this.hideSeekVis.place(otherSlot, os.d, os.x, os.y - CENTER_TO_FEET, os.z, os.yaw, disguised && !invisible);
      if (changed && wasShown && disguised && !invisible) this.disguisePuff(os.x, os.y - CENTER_TO_FEET, os.z, false);
    } else this.hideSeekVis.hide(otherSlot);
    if (res.footstep && os && !invisible) this.audio.footstep({ x: os.x, y: os.y, z: os.z }, (os.f & SNAP_FLAG.sprinting) !== 0);
    const armored = os !== null && (os.f & SNAP_FLAG.armored) !== 0 && (os.f & SNAP_FLAG.alive) !== 0;
    this.gear.setShield(otherSlot, armored, os?.x, os?.y, os?.z);
  }

  // ------------------------------------------------------------ Boucle
  private frame(): void {
    const rawDt = this.clock.getDelta();
    const dt = Math.min(0.1, rawDt);
    this.time += dt;
    this.trackPerformance(rawDt);
    this.syncSize();
    if (this.mode === 'menu') this.frameMenu(dt);
    else this.frameMatch(dt);
    this.mapVisual?.update(dt, this.time);
    this.hideSeekVis.update(dt, this.hintCenter.set(this.local.state.x, this.local.state.y - CENTER_TO_FEET, this.local.state.z));
    this.updateHintArrow();
    this.updateFlashed();
    this.effects.update(dt, this.cam.camera);
    this.gear.update(dt);
    this.mineVis.update(dt);
    this.beds?.update(dt);
    this.merchants?.update(dt);
    this.render();
  }

  private trackPerformance(dt: number): void {
    this.fps += (1 / Math.max(0.001, dt) - this.fps) * 0.05;
    this.frameTimes.push(dt);
    if (this.frameTimes.length >= 180) {
      const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
      this.frameTimes = [];
      // Résolution dynamique : réduit la charge si le jeu rame.
      if (avg > 1 / 45 && this.dynamicScale > 0.6) {
        this.dynamicScale = Math.max(0.6, this.dynamicScale - 0.1);
        this.resize();
      } else if (avg < 1 / 58 && this.dynamicScale < 1) {
        this.dynamicScale = Math.min(1, this.dynamicScale + 0.05);
        this.resize();
      }
    }
  }

  private frameMenu(dt: number): void {
    const sc = this.showcase();
    if (this.previewView) {
      const { pos, target } = this.previewView;
      this.cam.camera.position.set(...pos);
      this.cam.camera.fov = 60;
      this.cam.camera.updateProjectionMatrix();
      this.cam.camera.lookAt(...target);
    } else {
      // Balayage en arc devant les personnages (un tour complet traverserait
      // les décors des arènes plus chargées).
      this.cam.setOrbitAngle(sc.angle + Math.sin(this.time * 0.15) * 1.1);
      this.cam.updateOrbit(dt, this.tmpV.set(sc.cx - sc.dx * 6, 2.2, sc.cz - sc.dz * 6), this.map.showcase.orbitRadius, this.map.showcase.orbitHeight, 0, 60);
    }
    for (const p of this.players) {
      p.avatar.update(dt, { speed: 0, grounded: true, aiming: false, reloading: false, sprinting: false, pitch: 0, alive: true, weapon: p === this.players[0] ? 1 : 3 }, this.time);
    }
    this.viewModel.update(dt, { weapon: 1, speed: 0, grounded: true, sprinting: false, aiming: false, reload: -1, switching: -1, lookDx: 0, lookDy: 0, visible: false });
  }

  private frameMatch(dt: number): void {
    const room = this.room;
    const s = this.local.state;
    const matchEnded = room?.phase === 'matchEnd';
    const controllable = this.input.locked && !this.paused && !matchEnded;

    // Regard
    const look = this.input.consumeLook();
    this.lookDx = look.dx;
    this.lookDy = look.dy;
    if (controllable && s.alive) this.cam.look(look.dx, look.dy, this.settings.sensitivity, this.settings.invertY);
    const wk = this.input.consumeWeaponKey();
    const locked = this.local.state.lockedWeapon;
    this.updateBuildMode(controllable, wk !== null);
    if (wk !== null && controllable && locked === NO_WEAPON) {
      const how = this.explosive ? keyLabel.mineExplosive() : keyLabel.mine();
      this.hud.showNotice(`Le piégeur n’a pas d’arme : ${how.toLowerCase()} pour poser une mine`, false, 1600);
    } else if (wk !== null && controllable) {
      if (locked >= 0 && wk !== locked) this.hud.showNotice('Arme imposée par le mode de jeu', false, 1200);
      else if (!ownsWeapon(s, wk)) this.hud.showNotice(`${WEAPONS[wk]!.name} : à acheter chez le marchand de ta base`, false, 1600);
      else this.desiredWeapon = wk;
    }
    // Bedwars : arme perdue (mort) ou pas encore achetée : on reprend la première possédée.
    if (!ownsWeapon(s, this.desiredWeapon)) this.desiredWeapon = Math.max(0, WEAPONS.findIndex((_, i) => ownsWeapon(s, i)));
    if (locked >= 0) this.desiredWeapon = locked;
    if (locked !== this.lastLocked) {
      // Course aux armes : nouvelle arme après une élimination.
      if (locked >= 0 && this.lastLocked >= 0 && room && getMode(room.mode).weaponOrder.length > 0) {
        this.hud.showNotice(`NOUVELLE ARME : ${WEAPONS[locked]!.name}`, false, 2000);
      }
      this.lastLocked = locked;
    }

    // Simulation à pas fixe (60 Hz) + envoi des entrées
    this.acc += dt;
    const batch: InputCmd[] = [];
    // Jusqu'à 250 ms de simulation rattrapés par image : sur une machine lente,
    // le jeu reste à vitesse réelle (les entrées partent en plusieurs paquets).
    while (this.acc >= SIM_DT && batch.length < MAX_CATCHUP_STEPS) {
      this.acc -= SIM_DT;
      let k = controllable ? this.input.sampleKeys() : 0;
      if (!s.alive) {
        // Spectateur : clic ou Espace (front montant) pour suivre le joueur suivant.
        const pressed = k & (KEY.fire | KEY.jump);
        if (pressed & ~this.specKeys) this.specNext = true;
        this.specKeys = pressed;
      } else this.specKeys = 0;
      // Piégeur : pas d'arme ; le tir (clic, bouton MINE) pose une mine, comme la touche G,
      // sauf en mode Explosif où G lance une grenade.
      if (s.alive && this.isTrapper) {
        const explosive = this.explosive;
        if (k & KEY.fire || (!explosive && k & KEY.grenade)) k |= KEY.mine;
        if (!explosive) k &= ~KEY.grenade;
        k &= ~(KEY.fire | KEY.aim | KEY.reload);
        const down = (k & KEY.mine) !== 0;
        if (down && !this.mineKeyHeld) this.onLocalMineKey();
        this.mineKeyHeld = down;
      }
      // Corps à corps : couteau seul (ni visée, ni rechargement, ni grenade).
      if (s.alive && this.isKnife) k &= ~(KEY.aim | KEY.reload | KEY.grenade);
      // Bedwars, mode construction : le tir pose un bloc (le serveur choisit la case comme l'aperçu).
      if (s.alive && this.buildMode) {
        k |= KEY.build;
        if (this.buildType === STONE) k |= KEY.stone;
        k &= ~(KEY.aim | KEY.reload);
        const down = (k & KEY.fire) !== 0;
        if (down && !this.buildFireHeld) this.onLocalBuildPress();
        this.buildFireHeld = down;
      } else this.buildFireHeld = false;
      const cmd: InputCmd = { s: this.local.nextSeq(), k, y: this.cam.yaw, p: this.cam.pitch, w: this.desiredWeapon };
      if (k & KEY.fire) cmd.rt = Math.round(this.net.renderTime());
      const prevPos = this.tmpV2.set(s.x, s.y, s.z).clone();
      const wasReloading = this.local.state.reload > 0;
      const prevWeapon = this.local.state.weapon;
      const res = this.local.predict(cmd);
      const st = this.local.state;
      if (res.slashed) this.onLocalSlash();
      if (res.fired) this.onLocalFire(res.weapon, cmd.s, cmd.rt);
      else if (!this.isKnife && !this.buildMode && k & KEY.fire && !st.trigger && st.mag[st.weapon] === 0 && st.reserve[st.weapon] === 0) this.audio.dryFire();
      if (res.reloadStarted && !wasReloading) this.audio.reload(WEAPONS[st.weapon]!.id);
      if (st.weapon !== prevWeapon) this.audio.switchWeapon();
      if (k & KEY.grenade && (!this.isTrapper || this.explosive)) this.onLocalGrenadeKey();
      if (res.jumped) this.audio.jump();
      if (res.landed) {
        this.audio.land();
        this.cam.land(0.08);
      }
      if (st.grounded) {
        this.stepDist += Math.hypot(st.x - prevPos.x, st.z - prevPos.z);
        if (this.stepDist > (st.sprinting ? 2.6 : 2.0)) {
          this.stepDist = 0;
          this.audio.footstep(null, st.sprinting);
        }
      }
      batch.push(cmd);
    }
    if (this.acc > SIM_DT * 4) this.acc = 0; // évite la spirale après une longue pause
    for (let i = 0; i < batch.length; i += MAX_INPUTS_PER_PACKET) this.socket.sendInputs(batch.slice(i, i + MAX_INPUTS_PER_PACKET));
    this.local.update(dt);
    if (this.prevMag !== s.mag[s.weapon]) this.prevMag = s.mag[s.weapon]!;

    const st = this.local.state;
    const w = WEAPONS[st.weapon]!;
    const alive = st.alive;
    const speed = Math.hypot(st.vx, st.vz);

    // Joueurs (interpolation)
    const renderT = this.net.renderTime();
    if (!matchEnded) {
      for (const otherSlot of this.foeSlots) this.updateFoe(otherSlot, renderT, dt);
      const me = this.net.interpolatePlayer(this.mySlot, renderT);
      const meAvatar = this.players[this.mySlot]!;
      meAvatar.apply(me, dt, this.time);
      meAvatar.avatar.root.visible = !alive;
      // Mon déguisement, à ma position prédite (vue à la troisième personne).
      const myDisguise = st.stance === STANCE.prop && this.hs ? this.hs.d : -1;
      if (myDisguise >= 0) {
        const changed = this.hideSeekVis.place(this.mySlot, myDisguise, st.x, st.y - CENTER_TO_FEET, st.z, this.cam.yaw, alive);
        if (changed && alive) {
          this.disguisePuff(st.x, st.y - CENTER_TO_FEET, st.z, true);
          const def = disguisesFor(this.map)[myDisguise];
          if (def) this.hud.showNotice(`Tu es maintenant ${def.name} !`, false, 2000);
        }
      } else this.hideSeekVis.hide(this.mySlot);
    } else {
      for (const p of this.players) p.avatar.update(dt, { speed: 0, grounded: true, aiming: false, reloading: false, sprinting: false, pitch: 0, alive: true, weapon: 1 }, this.time);
    }

    // Projectiles de l'adversaire (interpolés) et roquettes locales (cosmétiques)
    this.updateProjectiles(dt, renderT);

    // Caméra
    const eye = this.local.eyePosition(this.tmpV);
    if (matchEnded) {
      const sc = this.showcase();
      this.cam.updateShowcase(dt, new THREE.Vector3(sc.cx + sc.dx * 4.8, 2.1, sc.cz + sc.dz * 4.8), new THREE.Vector3(sc.cx, 1.3, sc.cz), 42);
      this.confettiT -= dt;
      const winner = room && room.matchWinner !== null && room.matchWinner >= 0 ? this.players[room.matchWinner] : undefined;
      if (this.confettiT <= 0 && winner) {
        this.confettiT = 0.35;
        const wpos = winner.avatar.root.position;
        this.effects.playerHit(new THREE.Vector3(wpos.x + (Math.random() - 0.5) * 2, 3.2, wpos.z + (Math.random() - 0.5)), false);
      }
    } else if (alive && st.stance === STANCE.prop && !matchEnded) {
      this.updateThirdPerson(dt);
    } else if (alive) {
      const aiming = st.aiming;
      this.cam.setZoom(aiming ? (this.settings.fov * w.aimFov) / 85 : null);
      this.cam.updateFirstPerson(dt, eye, speed, st.grounded);
    } else if (this.updateSpectator(dt, renderT)) {
      // Caméra placée derrière le joueur suivi.
    } else {
      const target = this.players[this.mySlot].avatar.root.position.clone().add(new THREE.Vector3(0, 0.8, 0));
      this.cam.updateOrbit(dt, target, 4.5, 2.2, 0.5, 70);
    }
    if (this.spectating !== null && !matchEnded) {
      const cp = this.cam.camera.position;
      this.audio.listener = { pos: { x: cp.x, y: cp.y, z: cp.z }, yaw: this.specYaw };
    } else this.audio.listener = { pos: { x: eye.x, y: eye.y, z: eye.z }, yaw: this.cam.yaw };
    if (matchEnded || alive) this.spectating = null;
    this.hud.setSpectating(
      this.spectating === null
        ? null
        : {
            slot: this.spectating,
            name: this.names[this.spectating] ?? '?',
            others: this.spectateCandidates(renderT).length - 1,
            waitRound: !!room && getMode(room.mode).kind === 'rounds',
          },
    );

    // Arme en main
    const reloadProg = st.reload > 0 ? 1 - st.reload / w.reloadTime : -1;
    const switchProg = st.switchT > 0 ? 1 - st.switchT / w.switchTime : -1;
    this.viewModel.update(dt, {
      weapon: this.buildMode ? BLOCK_VIEW : this.isTrapper ? NO_WEAPON : this.isKnife ? KNIFE_WEAPON : st.weapon,
      blockColor: this.buildType === STONE ? 0x9aa0aa : slotColor(this.mySlot),
      speed,
      grounded: st.grounded,
      sprinting: st.sprinting,
      aiming: st.aiming,
      reload: reloadProg,
      switching: switchProg,
      lookDx: this.lookDx,
      lookDy: this.lookDy,
      visible: alive && !matchEnded && st.stance !== STANCE.prone && st.stance !== STANCE.prop,
    });
    // Piégeur : fantôme de la prochaine mine (même calcul que le serveur).
    if (this.isTrapper && alive && !matchEnded) this.updateMinePreview();
    else this.mineVis.setPreview(null);
    this.updateBlockPreview(alive && !matchEnded);
    this.huntVisual?.update();
    // Sans arme (proie de la chasse, joueur déguisé) : ni viseur ni munitions.
    this.hud.setProne((st.stance === STANCE.prone || st.stance === STANCE.prop) && alive && !matchEnded);
    this.thirdPerson = alive && !matchEnded && st.stance === STANCE.prop;
    this.viewModel.camera.fov = 65 - this.viewModel.aimAmount * 12;
    this.viewModel.camera.updateProjectionMatrix();

    // Compte à rebours et messages centraux
    this.updateCenterMessage(room, alive);
    this.updateShop(alive, matchEnded);
    this.updateUsePrompt(alive, matchEnded);

    // Informations propres au mode (zone, progression des armes, prolongation)
    this.updateModeHud(room, eye);

    // HUD
    const spreadDeg = effectiveSpread(w, st.aiming, speed, st.grounded);
    const fovRad = (this.cam.camera.fov * Math.PI) / 180;
    const halfTan = Math.tan(fovRad / 2) / this.cam.camera.zoom;
    const spreadPx = (Math.tan((spreadDeg * Math.PI) / 180) / halfTan) * (window.innerHeight / 2);
    this.hud.frame({
      hp: this.local.hp,
      weapon: st.weapon,
      mag: st.mag,
      reserve: st.reserve,
      reload: reloadProg,
      spreadPx: Math.min(120, spreadPx),
      aiming: st.aiming,
      scoped: st.aiming && w.id === 'sniper' && this.viewModel.aimAmount > 0.9,
      alive,
      serverNow: this.net.serverNow(),
      fps: this.fps,
      ping: this.net.rtt,
      locked: this.input.locked,
      gear: this.hudGear(),
      mines: this.isTrapper ? { placed: this.myMines, max: this.explosive ? Infinity : MINE.max } : null,
      knife: this.isKnife,
      touch: this.input.touch ? { ...this.touchButtons(alive, matchEnded), use: this.bedTarget(alive, matchEnded) >= 0 ? 'bed' : this.shopAvailable(alive, matchEnded) ? 'shop' : false } : null,
      owned: st.owned,
      coins: this.bw ? this.bw.c : null,
      armor: this.bw ? this.bw.ar : null,
      blocks: this.bw ? { wool: this.bw.bl[0], stone: this.bw.bl[1], type: this.buildType, on: this.buildMode } : null,
    });
  }

  /** Boutons tactiles utiles à l'instant (mode, rôle, état du joueur). */
  private touchButtons(alive: boolean, matchEnded: boolean): TouchButtons {
    const st = this.local.state;
    const playing = !matchEnded && alive;
    const armed = playing && st.stance !== STANCE.prone && st.stance !== STANCE.prop;
    const hs = this.hs;
    let ability: TouchButtons['ability'] = null;
    let grenade: TouchButtons['grenade'] = null;
    if (hs) {
      // Cache-cache : le joueur caché change d'objet et lance sa flashbang.
      if (playing && hs.sk !== this.mySlot) {
        ability = {
          icon: '🔄',
          label: hs.cd > 0 ? `${Math.ceil(hs.cd)} s` : 'OBJET',
          ready: hs.cd <= 0,
          fill: hs.cd > 0 ? 1 - hs.cd / HIDESEEK.disguiseCooldown : 1,
        };
        if (hs.st === 'seek') grenade = { icon: '✨', count: null, ready: hs.fc <= 0 };
      }
    } else {
      const g = this.hudGear();
      if (g && playing) {
        const c = getClass(g.cls);
        const label = g.active > 0 ? `${g.active.toFixed(1)} s` : g.cooldown > 0 ? `${Math.ceil(g.cooldown)} s` : 'PRÊT';
        const fill = g.active > 0 ? g.active / c.duration : g.cooldown > 0 ? 1 - g.cooldown / c.cooldown : 1;
        ability = { icon: '⚡', label, ready: g.active <= 0 && g.cooldown <= 0, fill: Math.round(fill * 50) / 50 };
        grenade = { icon: '💣', count: g.grenades, ready: g.grenades > 0, label: grenadeLabel(g) };
      }
    }
    if (this.isTrapper) {
      // Piégeur : le bouton de tir pose une mine ; ni visée, ni rechargement, ni grenade.
      return {
        fire: playing,
        fireLabel: { icon: '🧨', label: 'MINE' },
        aim: false,
        reload: false,
        jump: playing || (!matchEnded && this.spectating !== null),
        ability,
        // Mode Explosif : grenades à volonté.
        grenade: this.explosive ? grenade : null,
      };
    }
    if (this.isKnife) {
      // Corps à corps : le bouton de tir donne un coup de couteau ; ni visée, ni rechargement, ni grenade.
      return {
        fire: playing,
        fireLabel: { icon: '🔪', label: 'COUP' },
        aim: false,
        reload: false,
        jump: playing || (!matchEnded && this.spectating !== null),
        ability,
        grenade: null,
      };
    }
    // Bedwars : bouton BLOCS ; en construction, TIR devient POSER et VISER change de bloc.
    const build = this.bw && playing ? { on: this.buildMode, type: this.buildType === STONE ? '🪨' : '🧶' } : null;
    return {
      fire: armed,
      ...(this.buildMode && armed ? { fireLabel: { icon: '🧱', label: 'POSER' } } : {}),
      aim: armed,
      reload: armed && !this.huntVisual && !this.buildMode,
      // Mort : le bouton SAUT sert au spectateur (joueur suivant).
      jump: playing || (!matchEnded && this.spectating !== null),
      ability,
      grenade,
      build,
    };
  }

  // ------------------------------------------------------------ Blocs (Bedwars)
  /** Modifications de blocs reçues : monde physique (prédiction), rendu, éclats et sons. */
  private applyBlocks(bk: BlockDelta): void {
    const r = applyBlockDelta(this.blockStates, this.blockRev, bk, (key, state, prev) => {
      if (state < 0) this.physics.removeBlock(key);
      else this.physics.addBlock(key);
      this.blocksView?.set(key, state);
      if (bk.full) return;
      const [i, j, k] = keyCell(key);
      const pos = new THREE.Vector3(i + 0.5, j + 0.5, k + 0.5);
      if (state < 0 && prev >= 0) {
        // Bloc brisé : éclats de sa couleur.
        this.blocksSeenBroken++;
        const color = this.blocksView?.colorOf(prev) ?? 0xffffff;
        this.effects.puff(pos, color, 14, 2.2);
        this.audio.blockBreak({ x: pos.x, y: pos.y, z: pos.z }, unpackBlock(prev).type === STONE);
      } else if (prev < 0 && state >= 0) {
        this.blocksSeenPlaced++;
        this.audio.blockPlace({ x: pos.x, y: pos.y, z: pos.z });
      }
    });
    if (r !== null) {
      this.blockRev = r;
      return;
    }
    // Modifications manquées (reconnexion, nouvelle arène) : liste complète, sans insister.
    const now = performance.now();
    if (now >= this.blockResyncAt) {
      this.blockResyncAt = now + 1500;
      this.socket.requestBlocks();
    }
  }

  /**
   * Bedwars : touche B (ou 6, ou bouton 🧱) pour construire ; un chiffre d'arme
   * reprend les armes. Clic droit ou molette : laine ou pierre.
   */
  private updateBuildMode(controllable: boolean, weaponKey: boolean): void {
    const toggle = this.input.consumeBuildToggle();
    const typeToggle = this.input.consumeBlockTypeToggle();
    const alive = this.local.state.alive;
    const can = !!this.bw && alive && this.room?.phase !== 'matchEnd';
    if (!can) {
      this.buildMode = false;
    } else if (controllable && toggle) {
      this.buildMode = !this.buildMode;
      this.audio.switchWeapon();
      if (this.buildMode) {
        const how = this.input.touch ? 'POSER pour poser un bloc, BLOC pour changer' : 'clic gauche : poser · clic droit : laine / pierre · B : armes';
        this.hud.showNotice(`🧱 Construction : ${how}`, false, 2200);
      }
    } else if (weaponKey && this.buildMode) {
      this.buildMode = false;
    }
    if (this.buildMode && controllable && typeToggle) this.toggleBlockType();
    this.input.buildMode = this.buildMode;
  }

  private toggleBlockType(): void {
    this.buildType = this.buildType === WOOL ? STONE : WOOL;
    this.audio.click();
    const have = this.bw ? this.bw.bl[this.buildType] : 0;
    this.hud.showNotice(this.buildType === STONE ? `🪨 Pierre (${have}) : solide` : `🧶 Laine (${have}) : rapide à poser`, false, 1200);
  }

  /** Appui sur le tir en construction : prévient tout de suite s'il n'y a plus de blocs. */
  private onLocalBuildPress(): void {
    const have = this.bw ? this.bw.bl[this.buildType] : 0;
    if (have > 0) return;
    const other = this.bw ? this.bw.bl[this.buildType === WOOL ? STONE : WOOL] : 0;
    const name = this.buildType === STONE ? 'pierre' : 'laine';
    this.hud.showNotice(other > 0 ? `Plus de ${name} : change de bloc (clic droit) ou achète-en au marchand` : `Plus de ${name} : achète des blocs chez le marchand`, false, 1600);
    this.audio.dryFire();
  }

  /** Bedwars : cube fantôme où ira le prochain bloc (même calcul que le serveur). */
  private updateBlockPreview(active: boolean): void {
    const view = this.blocksView;
    if (!view) return;
    if (!active || !this.buildMode || !this.bw) {
      view.setGhost(null, 0, false, this.mySlot);
      return;
    }
    const s = this.local.state;
    const feet: Vec3 = [s.x, s.y - CENTER_TO_FEET, s.z];
    const eye: Vec3 = [s.x, feet[1] + eyeHeightFor(s.stance, EYE_HEIGHT), s.z];
    const cell = findBlockCell(this.physics, eye, aimDirection(this.cam.yaw, this.cam.pitch) as Vec3, feet);
    const stock = this.bw.bl[this.buildType];
    const inMe = !!cell && cellOverlapsPlayer(cell[0], cell[1], cell[2], feet, 0.42, CENTER_TO_FEET + 0.9);
    view.setGhost(inMe ? null : cell, this.buildType, stock > 0, this.mySlot);
  }

  private hudGear() {
    const g = this.myGear;
    if (!g || this.huntVisual || this.hs) return null;
    let grenades = g.g;
    let grenadeCd = g.gc;
    if (this.grenadeOptimistic) {
      if (performance.now() > this.grenadeOptimistic[1]) this.grenadeOptimistic = null;
      else if (this.grenadeOptimistic[0] < grenades) {
        // Lancer local pas encore confirmé : la recharge démarre tout de suite à l'écran.
        grenades = this.grenadeOptimistic[0];
        if (grenadeCd <= 0 && !this.bw) grenadeCd = GRENADE.cooldown;
      }
    }
    return { cls: (CLASSES[g.c] ?? CLASSES[2]!).id, active: g.a, cooldown: g.cd, grenades, grenadeCd, unlimited: this.explosive, none: this.isKnife };
  }

  /** Surface visée à moins de 3 m, sinon le sol sous les pieds : là où le serveur posera la mine. */
  private updateMinePreview(): void {
    const s = this.local.state;
    const eye: Vec3 = [s.x, s.y - CENTER_TO_FEET + eyeHeightFor(s.stance, EYE_HEIGHT), s.z];
    const dir = aimDirection(this.cam.yaw, this.cam.pitch) as Vec3;
    const hit = this.physics.raycast(eye, dir, MINE.placeRange) ?? this.physics.raycast([s.x, s.y - CENTER_TO_FEET + 0.3, s.z], [0, -1, 0], 1.5);
    if (!hit) {
      this.mineVis.setPreview(null);
      return;
    }
    const n = new THREE.Vector3(...hit.normal).normalize();
    this.mineVis.setPreview(new THREE.Vector3(...hit.point).addScaledVector(n, MINE.surfaceOffset), n);
  }

  /** Mode Explosif : tous piégeurs, mines sans limite, grenades à volonté. */
  private get explosive(): boolean {
    return !!this.room && getMode(this.room.mode).explosive;
  }

  /** Corps à corps : le joueur local n'a que son couteau (imposé par le serveur). */
  private get isKnife(): boolean {
    return this.local.state.lockedWeapon === KNIFE_WEAPON;
  }

  /**
   * Coup de couteau prédit : geste et souffle tout de suite ; le serveur décide
   * de la touche (marqueur, son de l'impact et dégâts arrivent avec l'événement « hit »).
   */
  private onLocalSlash(): void {
    this.viewModel.slash();
    this.audio.slash(null, false);
    this.slashes++;
  }

  /** Corps à corps : coup de couteau d'un autre joueur (geste et son). */
  onSlash(ev: SlashEvent): void {
    if (this.mode !== 'match' || ev.by === this.mySlot) return;
    const remote = this.players[ev.by];
    if (!remote) return;
    remote.avatar.slash();
    const st = this.net.interpolatePlayer(ev.by);
    this.audio.slash(st ? { x: st.x, y: st.y, z: st.z } : null, ev.hit);
    this.seenSlashes++;
  }

  /** Le joueur local joue le piégeur (aucune arme, imposé par le serveur). */
  private get isTrapper(): boolean {
    return this.local.state.lockedWeapon === NO_WEAPON;
  }

  /** Piégeur : retour immédiat à la pose d'une mine (geste, son) ; le serveur place la mine. */
  private onLocalMineKey(): void {
    const st = this.local.state;
    const phase = this.room?.phase;
    if (!st.alive || st.frozen || (phase !== 'playing' && phase !== 'sudden')) return;
    if (this.time - this.lastMinePlace < MINE.placeCooldown) return;
    this.lastMinePlace = this.time;
    this.viewModel.placeMine();
    this.audio.minePlace();
    if (!this.explosive && this.myMines >= MINE.max) this.hud.showNotice(`${MINE.max} mines au plus : la plus ancienne disparaît`, false, 1400);
  }

  /** Touche G : retour immédiat (son, compteur) si le serveur va accepter le lancer. */
  private onLocalGrenadeKey(): void {
    const st = this.local.state;
    const phase = this.room?.phase;
    const hs = this.hs;
    if (hs) {
      // Cache-cache : seule la flashbang du joueur caché (pendant la recherche).
      if (hs.sk === this.mySlot || !st.alive || phase !== 'playing') return;
      if (hs.st !== 'seek') this.hud.showNotice('La flashbang sert pendant la recherche', false, 1400);
      else if (hs.fc > 0) this.hud.showNotice(`Flashbang en recharge : ${Math.ceil(hs.fc)} s`, false, 1400);
      else this.audio.grenadeThrow(null);
      return;
    }
    const g = this.myGear;
    if (!g || !st.alive || st.frozen || (phase !== 'playing' && phase !== 'sudden')) return;
    if (this.explosive) {
      // Grenades à volonté : seulement le court délai entre deux lancers.
      if (g.gc > 0 || this.time - this.lastGrenadeThrow < EXPLOSIVE.grenadeDelay) return;
      this.lastGrenadeThrow = this.time;
      this.audio.grenadeThrow(null);
      return;
    }
    const left = this.grenadeOptimistic ? this.grenadeOptimistic[0] : g.g;
    if (left <= 0) {
      const cd = this.hudGear()?.grenadeCd ?? g.gc;
      this.hud.showNotice(`Prochaine grenade dans ${Math.max(1, Math.ceil(cd))} s`, false, 1400);
      return;
    }
    this.grenadeOptimistic = [left - 1, performance.now() + GRENADE_OPTIMISTIC_MS];
    this.audio.grenadeThrow(null);
  }

  /** Bedwars : achat possible (vivant, partie en cours, à côté du marchand de sa base, d'après le serveur). */
  private shopAvailable(alive: boolean, matchEnded: boolean): boolean {
    const phase = this.room?.phase;
    return !!this.bw && this.bw.m === 1 && alive && !matchEnded && !this.paused && (phase === 'playing' || phase === 'sudden');
  }

  /** Bedwars : ce que possède le joueur (boutique). */
  private shopStock(): ShopStock {
    const st = this.local.state;
    return {
      coins: this.bw?.c ?? 0,
      owned: st.owned,
      armor: this.bw?.ar ?? 0,
      grenades: this.myGear?.g ?? 0,
      hp: this.local.hp,
      ammoMissing: WEAPONS.some((w, i) => ownsWeapon(st, i) && (st.reserve[i] ?? 0) < w.reserve),
      blocks: this.bw ? [this.bw.bl[0], this.bw.bl[1]] : [0, 0],
    };
  }

  /**
   * Bedwars : boutique. F (ou le bouton 🛒) l'ouvre et la ferme à côté du
   * marchand ; elle se ferme seule si on s'éloigne, meurt ou met en pause.
   * Boutique ouverte, les touches 1 à 8 achètent.
   */
  private updateShop(alive: boolean, matchEnded: boolean): void {
    const can = this.shopAvailable(alive, matchEnded);
    const toggle = this.input.consumeUsePress() || this.hud.consumeShopTap();
    if (this.shopOpen && !can) this.closeShop();
    else if (toggle && can && (this.shopOpen || this.bedTarget(alive, matchEnded) < 0)) {
      if (this.shopOpen) this.closeShop();
      else this.openShop();
    }
    const k = this.input.consumeShopKey();
    if (this.shopOpen && k !== null && k < SHOP_ITEMS.length) void this.buyItem(k);
    if (this.shopOpen) this.hud.shop.update(this.shopStock());
  }

  private openShop(): void {
    this.shopOpen = true;
    this.input.shopMode = true;
    this.hud.shop.onPick = (i) => void this.buyItem(i);
    this.hud.shop.onClose = () => this.closeShop();
    this.hud.shop.update(this.shopStock());
    this.hud.shop.show(this.input.touch);
    this.audio.click();
  }

  private closeShop(): void {
    if (!this.shopOpen) return;
    this.shopOpen = false;
    this.input.shopMode = false;
    this.hud.shop.hide();
  }

  /** Achat d'un article : refusé tout de suite s'il est inutile ou trop cher, sinon validé par le serveur. */
  private async buyItem(index: number): Promise<void> {
    const item = SHOP_ITEMS[index];
    if (!item || this.buying || !this.shopOpen) return;
    const block = shopBlock(item, this.shopStock());
    if (block) {
      this.hud.shop.flash(index, false);
      this.audio.dryFire();
      return;
    }
    this.buying = true;
    const res = await this.socket.buy(item.id);
    this.buying = false;
    this.hud.shop.flash(index, res.ok);
    if (res.ok) {
      this.purchases++;
      this.lastCoins = res.coins;
      this.audio.pickup(null);
      // Nouvelle arme : en main tout de suite.
      if (item.weapon >= 0) this.desiredWeapon = item.weapon;
    } else {
      this.audio.dryFire();
      this.hud.showNotice(res.msg, false, 1800);
    }
  }

  /**
   * Bedwars : lit adverse à portée du joueur local (emplacement de son
   * propriétaire), d'après le serveur ; -1 : aucun.
   */
  private bedTarget(alive: boolean, matchEnded: boolean): number {
    const bw = this.bw;
    const phase = this.room?.phase;
    if (!bw || !alive || matchEnded || (phase !== 'playing' && phase !== 'sudden')) return -1;
    return bw.t;
  }

  /** Bedwars : invite « F : détruire le lit de … » et jauge sous le viseur. */
  private updateUsePrompt(alive: boolean, matchEnded: boolean): void {
    const t = this.bedTarget(alive, matchEnded);
    if (t < 0 || !this.bw) {
      // À côté de son marchand : comment ouvrir la boutique.
      if (this.bw && !this.shopOpen && this.shopAvailable(alive, matchEnded)) {
        const how = this.input.touch ? 'Touche 🛒 BOUTIQUE' : 'F';
        this.hud.setUsePrompt(`${how} : ouvrir la boutique (🪙 ${this.bw.c})`, -1);
      } else this.hud.setUsePrompt(null);
      return;
    }
    const key = this.input.touch ? 'Maintiens 🛏️ LIT' : 'Maintiens F';
    const name = this.teamLabel(t);
    const color = `#${slotColor(t).toString(16).padStart(6, '0')}`;
    this.hud.setUsePrompt(this.bw.p > 0 ? `Destruction du lit de ${name}…` : `${key} : détruire le lit de ${name}`, this.bw.p, color);
  }

  /** Bedwars : ligne d'information (état de mon lit, lits adverses, chute des lits). */
  private bedwarsInfo(room: RoomStateDTO): void {
    const bw = this.bw;
    const now = this.net.serverNow();
    const left = Math.max(0, Math.ceil((room.phaseEndsAt - now) / 1000));
    const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (room.eliminated.includes(this.mySlot as PlayerSlot)) {
      this.hud.setModeInfo('💀 Éliminé : tu regardes la fin de la partie', 'neutral');
      return;
    }
    if (!bw || room.phase === 'countdown') {
      this.hud.setModeInfo(`🛏️ Défends ton lit, détruis ceux des autres (${keyLabel.use()} maintenu ${BEDWARS.breakTime} s)`, 'neutral');
      return;
    }
    // Lits adverses : un par base (les coéquipiers adverses partagent le leur).
    const myTeam = slotTeam(this.mySlot);
    const foes = new Set(this.matchSlots.filter((i) => i !== this.mySlot && bw.a[i] === 1 && (myTeam < 0 || slotTeam(i) !== myTeam)).map((i) => bw.b[i])).size;
    const mine = bw.a[this.mySlot] === 1;
    if (room.phase === 'sudden') {
      const alive = this.matchSlots.filter((i) => !room.eliminated.includes(i as PlayerSlot)).length;
      this.hud.setModeInfo(`💥 Plus aucun lit : chaque mort est définitive • ${alive} en jeu • fin dans ${clock}`, 'alert');
      return;
    }
    this.hud.setModeInfo(
      `${myTeam >= 0 ? `${TEAMS[myTeam]!.name} • ` : ''}${mine ? (myTeam >= 0 ? '🛏️ Le lit de ton équipe est debout' : '🛏️ Ton lit est debout') : myTeam >= 0 ? '❌ Le lit de ton équipe est détruit : ne meurs pas !' : '❌ Ton lit est détruit : ne meurs pas !'} • ${foes} lit${foes > 1 ? 's' : ''} adverse${foes > 1 ? 's' : ''} • tous les lits tombent dans ${clock}`,
      mine ? 'mine' : 'alert',
    );
  }

  private updateModeHud(room: RoomStateDTO | null, eye: THREE.Vector3): void {
    const playing = room && (room.phase === 'playing' || room.phase === 'sudden' || room.phase === 'countdown');
    if (!room || !playing) {
      this.hud.setModeInfo(null);
      this.hud.setZoneMarker(null);
      return;
    }
    const mode = getMode(room.mode);
    const me = room.scores[this.mySlot];
    if (mode.bedwars) {
      this.hud.setZoneMarker(null);
      this.bedwarsInfo(room);
      return;
    }
    if (mode.hideSeek) {
      this.hud.setZoneMarker(null);
      const hs = this.hs;
      if (!hs || room.phase === 'countdown') {
        const seeker = hs ? hs.sk === this.mySlot : null;
        this.hud.setModeInfo(
          seeker === null ? '🙈 CACHE-CACHE' : seeker ? '🔎 Manche ' + room.round + ' : TU CHERCHES' : '🫥 Manche ' + room.round + ' : TU TE CACHES',
          'neutral',
        );
        return;
      }
      const now = this.net.serverNow();
      const left = Math.max(0, Math.ceil((room.phaseEndsAt - now) / 1000));
      const hint = hs.nh > 0 ? Math.max(0, Math.ceil((hs.nh - now) / 1000)) : 0;
      if (hs.sk === this.mySlot) {
        const many = hs.hl > 1;
        if (hs.st === 'hide') this.hud.setModeInfo(`🙈 Yeux bandés… ${many ? `${hs.hl} joueurs se cachent` : 'l’adversaire se cache'} • ${left} s`, 'neutral');
        else this.hud.setModeInfo(`🔎 ${many ? `${hs.hl} OBJETS SUSPECTS À TROUVER` : 'TROUVE L’OBJET SUSPECT ET TIRE'} • indice dans ${hint} s • tir raté : −${HIDESEEK.missPenalty} PV`, 'mine');
      } else if (!this.local.state.alive) {
        this.hud.setModeInfo(`👀 Trouvé ! • encore ${hs.hl} caché${hs.hl > 1 ? 's' : ''} • ${left} s`, 'neutral');
      } else {
        const def = hs.d >= 0 ? disguisesFor(this.map)[hs.d] : undefined;
        const btn = hs.cd > 0 ? `${keyLabel.swap()} dans ${Math.ceil(hs.cd)} s` : `${keyLabel.swap()} : CHANGER D’OBJET`;
        const tail = hs.st === 'hide' ? `cache-toi ! ${left} s` : `onde dans ${hint} s`;
        const flash = hs.st === 'hide' ? '' : hs.fc > 0 ? ` • ${keyLabel.flash()} dans ${Math.ceil(hs.fc)} s` : ` • ${keyLabel.flash()} : FLASH`;
        this.hud.setModeInfo(`🫥 Tu es ${def?.name ?? 'un objet'} • ${btn}${flash} • ${tail}`, hs.st === 'hide' ? 'alert' : 'foe');
      }
      return;
    }
    if (mode.hunt) {
      this.hud.setZoneMarker(null);
      const h = this.hunt;
      if (!h || room.phase === 'countdown') {
        this.hud.setModeInfo('🦌 CHASSE • tête 40, torse 25, bras 15, jambe 10 • premier à 100', 'neutral');
        return;
      }
      const hunter = h.sh === this.mySlot;
      const left = Math.max(0, Math.ceil((room.phaseEndsAt - this.net.serverNow()) / 1000));
      const turn = `Tour ${h.n + 1}/${h.m}`;
      if (h.st === 'result') this.hud.setModeInfo(`${turn} • on échange les rôles…`, 'neutral');
      else if (hunter && h.st === 'hide') this.hud.setModeInfo(`🎯 ${turn} • À TOI DE CHASSER • la proie se cache… ${left} s`, 'neutral');
      else if (hunter) this.hud.setModeInfo(`🎯 ${turn} • VISE (${keyLabel.aim()}) ET TIRE : 1 balle • ${left} s`, 'mine');
      else this.hud.setModeInfo(`🐾 ${turn} • CACHE-TOI derrière ton muret ! (${keyLabel.move()} pour ramper) • ${left} s`, 'alert');
      return;
    }
    if (mode.zone) {
      const z = this.zone;
      if (!z) {
        this.hud.setModeInfo('La zone apparaît au début du combat', 'neutral');
        this.hud.setZoneMarker(null);
        return;
      }
      const tone = z.s === -2 ? 'alert' : z.s === -1 ? 'neutral' : z.s === this.mySlot ? 'mine' : 'foe';
      const holder = this.foeSlots.length > 1 ? `${(this.names[z.s] ?? 'UN ADVERSAIRE').toUpperCase()} TIENT LA ZONE` : 'L’ADVERSAIRE TIENT LA ZONE';
      const label = { neutral: 'ZONE LIBRE', mine: 'TU TIENS LA ZONE : +1 / s', foe: holder, alert: 'ZONE CONTESTÉE' }[tone];
      const move = Math.max(0, Math.ceil((z.n - this.net.serverNow()) / 1000));
      this.hud.setModeInfo(`👑 ${label} • déplacement dans ${move} s`, tone);
      // Repère à l'écran (bord de l'écran si la zone est hors champ).
      const target = this.tmpV2.set(z.x, z.y + 1.6, z.z);
      const dist = Math.hypot(z.x - eye.x, z.z - eye.z);
      const p = target.clone().project(this.cam.camera);
      const w = window.innerWidth;
      const hgt = window.innerHeight;
      let x = ((p.x + 1) / 2) * w;
      let y = ((1 - p.y) / 2) * hgt;
      const behind = p.z > 1;
      const margin = 40;
      const inside = !behind && x > margin && x < w - margin && y > margin && y < hgt - margin;
      if (!inside) {
        // Direction depuis le centre de l'écran, projetée sur le bord.
        let dx = x - w / 2;
        let dy = y - hgt / 2;
        if (behind) {
          dx = -dx;
          dy = -dy;
        }
        if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
        const k = Math.min((w / 2 - margin) / Math.max(1e-3, Math.abs(dx)), (hgt / 2 - margin) / Math.max(1e-3, Math.abs(dy)));
        x = w / 2 + dx * k;
        y = hgt / 2 + dy * k;
      }
      this.hud.setZoneMarker({ x, y, edge: !inside }, dist <= z.r ? 0 : dist, tone);
      return;
    }
    this.hud.setZoneMarker(null);
    if (room.phase === 'sudden' && mode.kind === 'continuous') {
      this.hud.setModeInfo('PROLONGATION : le prochain point gagne', 'alert');
      return;
    }
    if (mode.weaponOrder.length > 0) {
      const levels = mode.weaponOrder.length;
      const level = Math.min(levels - 1, Math.floor(me / mode.killsPerWeapon));
      const cur = WEAPONS[gunGameWeapon(mode, me)]!.name;
      if (level === levels - 1) {
        this.hud.setModeInfo(`🔫 DERNIÈRE ARME (${levels}/${levels}) : ${cur} • ${mode.target - me} élim. pour gagner`, 'mine');
      } else {
        const left = (level + 1) * mode.killsPerWeapon - me;
        const next = WEAPONS[mode.weaponOrder[level + 1]!]!.name;
        this.hud.setModeInfo(`🔫 ARME ${level + 1}/${levels} : ${cur} • encore ${left} élim. → ${next}`, 'neutral');
      }
      return;
    }
    if (mode.kind === 'continuous') {
      this.hud.setModeInfo(`💀 Premier à ${mode.target} éliminations`, 'neutral');
      return;
    }
    if (mode.id === 'snipers') {
      this.hud.setModeInfo('🎯 Longue-vue imposée • toute touche est fatale', 'neutral');
      return;
    }
    this.hud.setModeInfo(null);
  }

  private updateCenterMessage(room: RoomStateDTO | null, alive: boolean): void {
    if (!room) return;
    const now = this.net.serverNow();
    if (room.pausedUntil > 0) {
      const sec = Math.max(0, Math.ceil((room.pausedUntil - room.serverTime) / 1000));
      const gone = this.matchSlots.filter((i) => i !== room.you && room.players[i] && !room.players[i]!.connected).length;
      this.hud.setCenter('PAUSE', `Reconnexion ${gone > 1 ? 'des joueurs' : 'd’un joueur'}… (${sec} s max)`, false);
      return;
    }
    if (room.frozenUntil > now) {
      const n = Math.ceil((room.frozenUntil - now) / 1000);
      this.hud.setCenter(String(n), 'REPRISE', true);
      return;
    }
    if (room.phase === 'countdown') {
      const n = Math.max(1, Math.ceil((room.phaseEndsAt - now) / 1000));
      if (n !== this.lastCountdown) {
        this.lastCountdown = n;
        this.audio.countdown(false);
      }
      const mode = getMode(room.mode);
      this.hud.setCenter(String(n), mode.kind === 'rounds' ? `MANCHE ${room.round}` : mode.name.toUpperCase(), true);
      return;
    }
    // Cache-cache : bandeau sur les yeux du chercheur pendant que l'autre se cache.
    const blind = room.phase === 'playing' && this.hs !== null && this.hs.st === 'hide' && this.hs.sk === this.mySlot;
    if (blind) {
      const n = Math.max(1, Math.ceil((room.phaseEndsAt - now) / 1000));
      const others = this.hs!.hl > 1 ? `Les ${this.hs!.hl} autres joueurs se déguisent en objets` : 'L’adversaire se déguise en objet';
      this.hud.setBlindfold(`${n}`, `${others} de l’arène et se cache${this.hs!.hl > 1 ? 'nt' : ''}… Compte jusqu’à ${HIDESEEK.hideTime} !`);
    } else this.hud.setBlindfold(null);
    if (room.phase === 'playing' && this.hs && getMode(room.mode).hideSeek) {
      const hs = this.hs;
      const key = `${room.round}|${hs.st}`;
      if (key !== this.hsStepKey) {
        this.hsStepKey = key;
        this.hsStepT = performance.now();
        this.audio.countdown(hs.st === 'seek');
      }
      const since = performance.now() - this.hsStepT;
      const seeker = hs.sk === this.mySlot;
      if (blind) {
        this.hud.setCenter('', '', false);
        return;
      }
      if (!seeker && !alive && hs.st === 'seek') {
        // Trouvé alors que d'autres restent cachés : on regarde la fin de la manche
        // (en suivant un autre joueur à 3 ou plus : le message s'efface pour laisser voir).
        if (this.spectating !== null && performance.now() - this.diedAt > 1800) this.hud.setCenter('', '', false);
        else this.hud.setCenter('TROUVÉ !', `Encore ${hs.hl} joueur${hs.hl > 1 ? 's' : ''} caché${hs.hl > 1 ? 's' : ''}…`, false);
        return;
      }
      if (since < 2200) {
        if (hs.st === 'hide') {
          const def = hs.d >= 0 ? disguisesFor(this.map)[hs.d] : undefined;
          this.hud.setCenter('CACHE-TOI !', `Tu es ${def?.name ?? 'un objet'} • ${keyLabel.swap()} : changer d’objet`, since < 300);
        } else if (seeker) {
          this.hud.setCenter('CHERCHE !', `Tire sur l’objet suspect (raté : −${HIDESEEK.missPenalty} PV)`, since < 300);
        } else {
          this.hud.setCenter(hs.hl > 1 ? 'ON VOUS CHERCHE !' : 'IL TE CHERCHE !', `Une onde part toutes les ${HIDESEEK.hintEvery} s • ${keyLabel.flash()} : flashbang (aveugle ${HIDESEEK.flashBlind} s)`, since < 300);
        }
        return;
      }
      this.hud.setCenter('', '', false);
      return;
    }
    if (room.phase === 'playing' && this.hunt && getMode(room.mode).hunt) {
      const h = this.hunt;
      const key = `${h.n}|${h.st}`;
      if (key !== this.huntTurnKey) {
        this.huntTurnKey = key;
        this.huntTurnT = performance.now();
        if (h.st === 'hide') this.audio.countdown(false);
        if (h.st === 'aim' && h.sh === this.mySlot) this.audio.countdown(true);
      }
      const since = performance.now() - this.huntTurnT;
      if (h.st === 'result' && this.huntResult) {
        const ev = this.huntResult.ev;
        const mine = ev.shooter === this.mySlot;
        const big = ev.timeout ? 'TEMPS ÉCOULÉ' : ev.part ? `+${ev.points}` : 'RATÉ !';
        const sub = ev.timeout
          ? mine ? 'Tu n’as pas tiré à temps' : 'L’adversaire n’a pas tiré'
          : ev.part
            ? `${mine ? 'Touché' : 'Tu es touché'} ${HUNT_PART_NAMES[ev.part]}`
            : mine ? 'La proie est indemne' : 'Ouf ! La balle t’a manqué';
        this.hud.setCenter(big, sub, since < 300);
        return;
      }
      if (h.st === 'hide' && since < 1600) {
        this.hud.setCenter(h.sh === this.mySlot ? 'À TOI DE CHASSER' : 'CACHE-TOI !', h.sh === this.mySlot ? 'La proie se cache derrière son muret…' : 'À quatre pattes derrière ton muret : bouge !', since < 300);
        return;
      }
      if (h.st === 'aim' && h.sh === this.mySlot && since < 1000) {
        this.hud.setCenter('TIRE !', 'Une seule balle : elle traverse le muret', since < 300);
        return;
      }
      this.hud.setCenter('', '', false);
      return;
    }
    if (room.phase === 'playing' && performance.now() - this.playingSince < 900) {
      if (this.lastCountdown !== 0) {
        this.lastCountdown = 0;
        this.audio.countdown(true);
      }
      this.hud.setCenter('GO !', '', true);
      return;
    }
    const bedwars = getMode(room.mode).bedwars;
    if (room.phase === 'sudden' && performance.now() % 2000 < 1200 && (alive || !bedwars)) {
      this.hud.setCenter('', getMode(room.mode).kind === 'rounds' ? 'MORT SUBITE' : bedwars ? 'PLUS DE LITS' : 'PROLONGATION', false);
      return;
    }
    if (bedwars && !alive && room.eliminated.includes(this.mySlot as PlayerSlot) && (this.spectating === null || performance.now() - this.diedAt < 2500)) {
      this.hud.setCenter('ÉLIMINÉ', 'Ton lit était détruit : pas de réapparition', true);
      return;
    }
    if (!alive && this.spectating !== null && performance.now() - this.diedAt > 1800) {
      this.hud.setCenter('', '', false);
      return;
    }
    if (!alive && room.phase !== 'roundEnd' && room.phase !== 'matchEnd') {
      const wait = this.respawnAt > 0 ? Math.max(1, Math.ceil((this.respawnAt - now) / 1000)) : 0;
      const rounds = getMode(room.mode).kind === 'rounds';
      this.hud.setCenter('K.O.', wait > 0 ? `Réapparition dans ${wait} s` : rounds && this.foeSlots.length > 1 ? 'Attends la fin de la manche…' : '', true);
      return;
    }
    this.hud.setCenter('', '', false);
  }

  private updateProjectiles(dt: number, renderT: number): void {
    const seen = new Set<number>();
    const all = this.net.interpolateProjectiles(renderT);
    // Grenades : dessinées pour les deux joueurs (positions du serveur).
    const appeared = this.gear.syncGrenades(all.filter((p) => p.g === 1));
    for (const p of appeared) if (p.o !== this.mySlot) this.audio.grenadeThrow({ x: p.x, y: p.y, z: p.z });
    for (const p of all) {
      if (p.g === 1 || p.o === this.mySlot) continue;
      seen.add(p.id);
      let vis = this.remoteProjectiles.get(p.id);
      if (!vis) {
        vis = this.effects.acquireProjectile();
        this.remoteProjectiles.set(p.id, vis);
      }
      vis.group.position.set(p.x, p.y, p.z);
      vis.group.lookAt(p.x - p.vx, p.y - p.vy, p.z - p.vz);
      vis.smokeT -= dt;
      if (vis.smokeT <= 0) {
        vis.smokeT = 0.03;
        this.effects.smoke(vis.group.position);
      }
    }
    for (const [id, vis] of this.remoteProjectiles) {
      if (!seen.has(id)) {
        this.effects.releaseProjectile(vis);
        this.remoteProjectiles.delete(id);
      }
    }
    // Roquettes locales : simulation cosmétique jusqu'à l'impact
    for (let i = this.localRockets.length - 1; i >= 0; i--) {
      const r = this.localRockets[i]!;
      const cfg = WEAPONS[4]!.projectile!;
      r.age += dt;
      r.vel.y -= cfg.gravity * dt;
      const step = r.vel.clone().multiplyScalar(dt);
      const len = step.length();
      const hit = len > 0 ? this.physics.raycast([r.pos.x, r.pos.y, r.pos.z], [step.x / len, step.y / len, step.z / len], len) : null;
      if (hit || r.age > cfg.lifetime) {
        // L'explosion réelle arrive du serveur ; masquer la roquette.
        if (hit) r.pos.set(...hit.point);
        this.effects.releaseProjectile(r.vis);
        this.localRockets.splice(i, 1);
        continue;
      }
      r.pos.add(step);
      r.vis.group.position.copy(r.pos);
      r.vis.group.lookAt(r.pos.x - r.vel.x, r.pos.y - r.vel.y, r.pos.z - r.vel.z);
      r.vis.smokeT -= dt;
      if (r.vis.smokeT <= 0) {
        r.vis.smokeT = 0.03;
        this.effects.smoke(r.pos);
      }
    }
  }

  private render(): void {
    this.renderer.info.reset();
    this.renderer.clear();
    this.renderer.render(this.scene, this.cam.camera);
    if (this.mode === 'match') {
      this.renderer.clearDepth();
      this.renderer.render(this.viewModel.scene, this.viewModel.camera);
    }
  }

  /** Informations de diagnostic (tests automatisés). */
  /**
   * Caméra fixe de prévisualisation (diagnostic, captures d'écran). Active
   * uniquement hors match ; `null` rend la main à la caméra du menu.
   */
  debugView(view: { pos: [number, number, number]; target: [number, number, number] } | null): void {
    this.previewView = view;
  }

  /**
   * Aperçu des objets de jeu (trousse, grenade, bulle de Blindage) dans la
   * scène du menu : captures d'écran de contrôle uniquement.
   */
  debugGearPreview(on: boolean): [number, number, number] | null {
    if (this.mode !== 'menu') return null;
    this.gear.clear();
    this.mineVis.clear();
    if (!on) return null;
    const [, b] = this.players;
    const p = b.avatar.root.position;
    const sc = this.showcase();
    this.gear.syncMedkits([[1, p.x - sc.dx * 1.6 - sc.px * 1.4, 0, p.z - sc.dz * 1.6 - sc.pz * 1.4]]);
    this.gear.syncGrenades([{ id: 1, o: 0, x: p.x - sc.dx * 1.8 + sc.px * 0.9, y: 0.14, z: p.z - sc.dz * 1.8 + sc.pz * 0.9, vx: 0, vy: 0, vz: 0, g: 1 }]);
    this.gear.setShield(1, true, p.x, p.y + CENTER_TO_FEET, p.z);
    this.gear.setZone({ x: p.x + sc.px * 2.5, y: 0, z: p.z + sc.pz * 2.5, r: 3.5, s: 0, n: 0 }, 0);
    return [p.x, p.y, p.z];
  }

  private debugDots: THREE.Group | null = null;

  /** Petits repères dans la scène (contrôle visuel de la silhouette de tir, captures de test). */
  debugMarkers(points: [number, number, number][] | null): void {
    if (this.debugDots) {
      this.scene.remove(this.debugDots);
      this.debugDots.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      this.debugDots = null;
    }
    if (!points) return;
    this.debugDots = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0xff00ff, depthTest: false });
    for (const p of points) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 4), mat);
      m.position.set(p[0], p[1], p[2]);
      m.renderOrder = 10;
      this.debugDots.add(m);
    }
    this.scene.add(this.debugDots);
  }

  /** Oriente la vue du joueur local (tests automatisés : le client contrôle déjà sa propre visée). */
  debugLook(pitch: number, yaw?: number): void {
    this.cam.pitch = pitch;
    if (yaw !== undefined) this.cam.yaw = yaw;
  }

  debugInfo(): Record<string, unknown> {
    const s = this.local.state;
    // « other » : premier adversaire (tests à deux) ; « foes » : tous les adversaires.
    const firstFoe = this.foeSlots[0] ?? -1;
    const other = this.net.interpolatePlayer(firstFoe);
    return {
      mode: this.mode,
      view: {
        css: [this.viewSize.w, this.viewSize.h],
        aspect: this.cam.camera.aspect,
        fov: this.cam.camera.fov,
        zoom: this.cam.camera.zoom,
        vmZoom: this.viewModel.camera.zoom,
      },
      map: this.map.id,
      slot: this.mySlot,
      phase: this.room?.phase,
      round: this.room?.round,
      scores: this.room?.scores,
      pos: [s.x, s.y, s.z],
      yaw: this.cam.yaw,
      pitch: this.cam.pitch,
      spawn: [this.spawnSeq, this.spawnYaw],
      alive: s.alive,
      hp: this.local.hp,
      weapon: s.weapon,
      mag: s.mag,
      reserve: s.reserve,
      reloading: s.reload > 0,
      other: other ? [other.x, other.y, other.z] : null,
      otherFlags: other ? other.f : 0,
      otherVisible: this.players[firstFoe]?.avatar.root.visible ?? false,
      foes: this.foeSlots.map((i) => {
        const p = this.net.interpolatePlayer(i);
        return { slot: i, pos: p ? [p.x, p.y, p.z] : null, flags: p ? p.f : 0, alive: p ? (p.f & SNAP_FLAG.alive) !== 0 : null, visible: this.players[i]!.avatar.root.visible };
      }),
      participants: this.matchSlots,
      visibleAvatars: this.players.filter((p) => p.avatar.root.visible).map((p) => p.slot),
      hidersLeft: this.hs?.hl ?? null,
      roundPoints: this.room?.roundPoints,
      gear: this.myGear,
      medkits: this.gear.medkitCount,
      grenadesInFlight: this.gear.grenadeCount,
      trapper: this.isTrapper,
      knife: this.isKnife,
      bedwars: this.bw ? { bases: this.bw.b, beds: this.bw.a, progress: this.bw.p, target: this.bw.t } : null,
      bedViews: this.beds?.count ?? null,
      bedColors: this.beds?.colors ?? [],
      avatarColors: this.players.map((p) => p.avatar.color),
      armColor: slotColor(this.mySlot),
      myTeam: slotTeam(this.mySlot),
      bedsBroken: this.bedsBroken,
      coins: this.bw ? this.bw.c : null,
      armor: this.bw ? this.bw.ar : null,
      owned: this.local.state.owned,
      shopOpen: this.shopOpen,
      purchases: this.purchases,
      blocks: this.blockStates.size,
      blockRev: this.blockRev,
      blocksDrawn: this.blocksView?.count ?? null,
      physicsBlocks: this.physics.blockCount,
      blocksSeenPlaced: this.blocksSeenPlaced,
      blocksSeenBroken: this.blocksSeenBroken,
      buildMode: this.buildMode,
      buildType: this.buildType,
      blockStock: this.bw ? [...this.bw.bl] : null,
      ghost: this.blocksView?.ghostCell ?? null,
      merchants: this.merchants?.merchantCount ?? null,
      forges: this.bw ? this.bw.f : null,
      usePrompt: this.hud.usePromptText,
      eliminated: this.room?.eliminated ?? [],
      slashes: this.slashes,
      seenSlashes: this.seenSlashes,
      slashing: this.viewModel.slashing,
      explosive: this.explosive,
      myMines: this.myMines,
      mines: this.mineVis.debug(),
      minePreview: this.mineVis.previewVisible,
      viewWeapon: this.buildMode ? BLOCK_VIEW : this.isTrapper ? NO_WEAPON : this.local.state.weapon,
      pings: this.pings,
      gameMode: this.room?.mode,
      zone: this.zone,
      respawnAt: this.respawnAt,
      lockedWeapon: s.lockedWeapon,
      zoneVisible: this.gear.zoneVisible,
      stance: s.stance,
      hunt: this.hunt ? { shooter: this.hunt.sh, step: this.hunt.st, turn: this.hunt.n, holes: this.hunt.h.length / 3 } : null,
      huntResult: this.huntResult?.ev ?? null,
      wallHoles: this.huntVisual?.holeCount ?? null,
      wallDamage: this.huntVisual?.damage ?? null,
      viewModelVisible: s.alive && s.stance !== STANCE.prone && s.stance !== STANCE.prop,
      eyeY: this.local.eyePosition(new THREE.Vector3()).y,
      hideSeek: this.hs ? { seeker: this.hs.sk, step: this.hs.st, disguise: this.hs.d, cooldown: this.hs.cd, nextHint: this.hs.nh } : null,
      disguiseShown: SLOTS.map((i) => this.hideSeekVis.isVisible(i)),
      disguiseIndex: SLOTS.map((i) => this.hideSeekVis.indexOf(i)),
      waves: this.hideSeekVis.waveCount,
      activeWaves: this.hideSeekVis.activeWaves,
      lastHintDir: this.lastHintDirs?.[0] ?? null,
      lastHintDirs: this.lastHintDirs,
      flashed: this.hud.flashedAlpha,
      flashes: this.flashes,
      flashCooldown: this.hs?.fc ?? null,
      hintArrow: this.hud.hintArrowShown,
      thirdPerson: this.thirdPerson,
      spectating: this.spectating,
      spectateSwitches: this.specSwitches,
      spectateCandidates: this.mode === 'match' ? this.spectateCandidates(this.net.renderTime()) : [],
      camPos: this.cam.camera.position.toArray(),
      blindfold: this.hud.blindfolded,
      pending: this.local.pendingCount,
      corrections: this.local.corrections,
      fps: Math.round(this.fps),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }
}
