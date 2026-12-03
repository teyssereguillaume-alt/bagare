/**
 * Moteur du jeu côté client : rendu Three.js, boucle à pas fixe pour la
 * prédiction, interpolation de l'adversaire, effets, audio et HUD.
 */
import * as THREE from 'three';
import { CENTER_TO_FEET, EYE_HEIGHT, MAX_INPUTS_PER_PACKET, SIM_DT } from '@shared/constants/game';

const MAX_CATCHUP_STEPS = 15;
/** Délai maximal entre une touche prédite et sa confirmation par le serveur. */
const PREDICTED_HIT_WINDOW_MS = 700;
import { WEAPONS, WEAPON_COUNT, effectiveSpread } from '@shared/constants/weapons';
import { getMap } from '@shared/maps';
import type { MapDef, MapStyle } from '@shared/maps/types';
import { rayPlayer, type Vec3 } from '@shared/sim/hitbox';
import { shotRandom, spreadDirection } from '@shared/sim/spread';
import { aimDirection } from '@shared/sim/step';
import {
  KEY,
  SNAP_FLAG,
  type ExplosionEvent,
  type HitEvent,
  type InputCmd,
  type KillFeedEvent,
  type PlayerSlot,
  type RoomStateDTO,
  type ShotEvent,
  type Snapshot,
} from '@shared/types/protocol';
import type { NetworkState } from '../network/NetworkState';
import type { SocketClient } from '../network/SocketClient';
import type { HUD } from '../ui/HUD';
import { emptyStats, type MatchStats } from '../ui/Results';
import type { GameSettings } from '../ui/Settings';
import type { AudioEngine } from './Audio';
import { FPSCamera } from './Camera';
import { PLAYER_COLORS } from './Characters';
import { Effects, type ProjectileVisual } from './Effects';
import type { InputManager } from './Input';
import { buildMap, type MapVisual, type Quality } from './Maps';
import { PhysicsWorld, createClientPhysics } from './Physics';
import { LocalPlayer, RemotePlayer } from './Player';
import { WeaponViewModel } from './Weapons';

type Mode = 'menu' | 'match';

interface LocalRocket {
  vis: ProjectileVisual;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
}

const OTHER: Record<PlayerSlot, PlayerSlot> = { 0: 1, 1: 0 };
const v3 = (a: Vec3 | number[]) => new THREE.Vector3(a[0], a[1], a[2]);

/** Lumière d'ambiance (ciel, sol, intensité) selon le style de l'arène. */
const HEMI_BY_STYLE: Record<MapStyle, [number, number, number]> = {
  factory: [0xdff4ff, 0x9c8a6e, 1.6],
  city: [0xe3f4ff, 0x8a8f7a, 1.6],
  space: [0xb9c8ff, 0x3a3f66, 1.5],
  desert: [0xfff1d6, 0xc99a5b, 1.55],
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
  private readonly players: [RemotePlayer, RemotePlayer];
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
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private confettiT = 0;
  private previewView: { pos: [number, number, number]; target: [number, number, number] } | null = null;
  onLocalDeathChange: (dead: boolean) => void = () => undefined;
  private wasAlive = true;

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
    this.players = [new RemotePlayer(0, outline), new RemotePlayer(1, outline)];
    for (const p of this.players) this.scene.add(p.avatar.root);
    this.local = new LocalPlayer(physics.mover);

    this.applyQuality(this.quality);
    this.resize();
    window.addEventListener('resize', () => this.resize());
    input.onWeaponCycle = (dir) => {
      if (this.mode !== 'match') return;
      this.desiredWeapon = (this.desiredWeapon + dir + WEAPON_COUNT) % WEAPON_COUNT;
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
    this.scene.remove(this.effects.group);
    this.effects = new Effects(q);
    this.scene.add(this.effects.group);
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

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const hgt = this.canvas.clientHeight || window.innerHeight;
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
  }

  /** Repère de la scène de présentation (menu, fin de match) propre à l'arène. */
  private showcase() {
    const s = this.map.showcase;
    const dx = Math.sin(s.angle);
    const dz = Math.cos(s.angle);
    return { cx: s.pos[0], cz: s.pos[1], dx, dz, px: dz, pz: -dx, angle: s.angle };
  }

  private placeMenuAvatars(): void {
    const sc = this.showcase();
    const [a, b] = this.players;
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
    const [a, b] = this.players;
    a.avatar.root.visible = b.avatar.root.visible = true;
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
    this.viewModel.setArmColor(PLAYER_COLORS[this.mySlot]);
    for (const p of this.players) {
      p.avatar.setMode('play');
      p.avatar.revive();
    }
    this.players[this.mySlot].avatar.root.visible = false;
    this.players[OTHER[this.mySlot]].avatar.root.visible = true;
    this.effects.clear();
    this.hud.clearTransient();
    this.hud.show();
    this.audio.stopMusic();
    this.desiredWeapon = 1;
    this.onRoomState(state);
  }

  get inMatch(): boolean {
    return this.mode === 'match';
  }

  setPaused(p: boolean): void {
    this.paused = p;
  }

  // ------------------------------------------------------------ Événements réseau
  onRoomState(s: RoomStateDTO): void {
    const prev = this.room;
    this.room = s;
    if (this.mode !== 'match') return;
    this.hud.setRoom(s);
    const phaseChanged = !prev || prev.phase !== s.phase || prev.round !== s.round;

    if (phaseChanged) {
      if (s.phase === 'countdown') {
        // Nouvelle manche
        this.effects.clear();
        this.remoteProjectiles.clear();
        this.localRockets = [];
        this.lastCountdown = -1;
        this.desiredWeapon = 1;
        for (const p of this.players) {
          p.avatar.revive();
          p.avatar.setMode('play');
        }
        this.players[this.mySlot].avatar.root.visible = false;
        if (s.round === 1 && prev?.phase !== 'countdown') this.stats = emptyStats();
      }
      if (s.phase === 'playing') {
        this.playingSince = performance.now();
      }
      if (s.phase === 'sudden') {
        this.audio.suddenDeath();
        this.hud.showNotice('MORT SUBITE : la prochaine touche remporte la manche !', true, 5000);
      }
      if (s.phase === 'roundEnd') {
        const won = s.lastRoundWinner === s.you;
        if (s.lastRoundWinner === -1) this.audio.roundLose();
        else if (won) this.audio.roundWin();
        else this.audio.roundLose();
      }
      if (s.phase === 'matchEnd') {
        if (s.matchWinner === s.you) this.audio.victory();
        else this.audio.defeat();
        this.input.exitLock();
        const winner = s.matchWinner ?? 0;
        this.players[winner].avatar.setMode('victory');
        this.players[OTHER[winner]].avatar.setMode('defeat');
        for (const p of this.players) {
          p.avatar.revive();
          p.avatar.root.visible = true;
        }
        const sc = this.showcase();
        this.players[winner].avatar.root.position.set(sc.cx + sc.px * 1.4, 0, sc.cz + sc.pz * 1.4);
        this.players[OTHER[winner]].avatar.root.position.set(sc.cx - sc.px * 1.4, 0, sc.cz - sc.pz * 1.4);
        this.players[winner].avatar.root.rotation.y = Math.PI - 0.3 + sc.angle;
        this.players[OTHER[winner]].avatar.root.rotation.y = Math.PI + 0.3 + sc.angle;
        this.hud.setCenter('', '', false);
      }
    }
    if (s.pausedUntil > 0) {
      const other = s.players[OTHER[s.you]];
      this.hud.showNotice(`${other?.name ?? 'Adversaire'} est déconnecté… partie en pause (reconnexion possible 30 s)`, true, 0);
    } else if (prev && prev.pausedUntil > 0) {
      this.hud.showNotice('Adversaire reconnecté : reprise !', false, 2500);
    }
  }

  onSnapshot(s: Snapshot): void {
    if (this.mode !== 'match') return;
    this.net.pushSnapshot(s);
    if (s.me) {
      this.local.reconcile(s.me, s.ack, s.hp);
      const alive = s.me.alive;
      if (alive !== this.wasAlive) {
        this.wasAlive = alive;
        this.onLocalDeathChange(!alive);
      }
    }
  }

  onShot(ev: ShotEvent): void {
    if (this.mode !== 'match' || ev.shooter === this.mySlot) return;
    const remote = this.players[ev.shooter];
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

  onFeed(ev: KillFeedEvent): void {
    if (this.mode !== 'match' || !this.room) return;
    const names: [string, string] = [this.room.players[0]?.name ?? 'Joueur 1', this.room.players[1]?.name ?? 'Joueur 2'];
    this.hud.feed(ev, names);
  }

  // ------------------------------------------------------------ Tir local (prédiction visuelle)
  private onLocalFire(weaponIdx: number, inputSeq: number, renderTime: number | undefined): void {
    const w = WEAPONS[weaponIdx]!;
    const s = this.local.state;
    this.stats.shots++;
    this.viewModel.fire(weaponIdx);
    this.audio.shot(w.id, null);
    this.cam.kick(w.recoil * (s.aiming ? 0.6 : 1));
    const eye: Vec3 = [s.x, s.y - CENTER_TO_FEET + EYE_HEIGHT, s.z];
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
    const other = this.net.interpolatePlayer(OTHER[this.mySlot], renderTime);
    const otherPos: Vec3 | null = other && (other.f & SNAP_FLAG.alive) !== 0 && this.room?.phase !== 'roundEnd' ? [other.x, other.y, other.z] : null;
    let hitPoint: THREE.Vector3 | null = null;
    let head = false;
    for (let i = 0; i < w.pellets; i++) {
      const dir = spreadDirection(aim as Vec3, spread, rand);
      const hit = this.physics.raycast(eye, dir, w.rangeMax);
      const maxD = hit ? hit.dist : w.rangeMax;
      const ph = otherPos ? rayPlayer(eye, dir, maxD, otherPos) : null;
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

  // ------------------------------------------------------------ Boucle
  private frame(): void {
    const rawDt = this.clock.getDelta();
    const dt = Math.min(0.1, rawDt);
    this.time += dt;
    this.trackPerformance(rawDt);
    if (this.mode === 'menu') this.frameMenu(dt);
    else this.frameMatch(dt);
    this.mapVisual?.update(dt, this.time);
    this.effects.update(dt, this.cam.camera);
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
    if (wk !== null && controllable) this.desiredWeapon = wk;

    // Simulation à pas fixe (60 Hz) + envoi des entrées
    this.acc += dt;
    const batch: InputCmd[] = [];
    // Jusqu'à 250 ms de simulation rattrapés par image : sur une machine lente,
    // le jeu reste à vitesse réelle (les entrées partent en plusieurs paquets).
    while (this.acc >= SIM_DT && batch.length < MAX_CATCHUP_STEPS) {
      this.acc -= SIM_DT;
      const k = controllable ? this.input.sampleKeys() : 0;
      const cmd: InputCmd = { s: this.local.nextSeq(), k, y: this.cam.yaw, p: this.cam.pitch, w: this.desiredWeapon };
      if (k & KEY.fire) cmd.rt = Math.round(this.net.renderTime());
      const prevPos = this.tmpV2.set(s.x, s.y, s.z).clone();
      const wasReloading = this.local.state.reload > 0;
      const prevWeapon = this.local.state.weapon;
      const res = this.local.predict(cmd);
      const st = this.local.state;
      if (res.fired) this.onLocalFire(res.weapon, cmd.s, cmd.rt);
      else if (k & KEY.fire && !st.trigger && st.mag[st.weapon] === 0 && st.reserve[st.weapon] === 0) this.audio.dryFire();
      if (res.reloadStarted && !wasReloading) this.audio.reload(WEAPONS[st.weapon]!.id);
      if (st.weapon !== prevWeapon) this.audio.switchWeapon();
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
    const otherSlot = OTHER[this.mySlot];
    if (!matchEnded) {
      const os = this.net.interpolatePlayer(otherSlot, renderT);
      const res = this.players[otherSlot].apply(os, dt, this.time);
      if (res.footstep && os) this.audio.footstep({ x: os.x, y: os.y, z: os.z }, (os.f & SNAP_FLAG.sprinting) !== 0);
      const me = this.net.interpolatePlayer(this.mySlot, renderT);
      const meAvatar = this.players[this.mySlot];
      meAvatar.apply(me, dt, this.time);
      meAvatar.avatar.root.visible = !alive;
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
      if (this.confettiT <= 0 && room?.matchWinner !== null && room) {
        this.confettiT = 0.35;
        const wpos = this.players[room.matchWinner ?? 0].avatar.root.position;
        this.effects.playerHit(new THREE.Vector3(wpos.x + (Math.random() - 0.5) * 2, 3.2, wpos.z + (Math.random() - 0.5)), false);
      }
    } else if (alive) {
      const aiming = st.aiming;
      this.cam.setZoom(aiming ? (this.settings.fov * w.aimFov) / 85 : null);
      this.cam.updateFirstPerson(dt, eye, speed, st.grounded);
    } else {
      const target = this.players[this.mySlot].avatar.root.position.clone().add(new THREE.Vector3(0, 0.8, 0));
      this.cam.updateOrbit(dt, target, 4.5, 2.2, 0.5, 70);
    }
    this.audio.listener = { pos: { x: eye.x, y: eye.y, z: eye.z }, yaw: this.cam.yaw };

    // Arme en main
    const reloadProg = st.reload > 0 ? 1 - st.reload / w.reloadTime : -1;
    const switchProg = st.switchT > 0 ? 1 - st.switchT / w.switchTime : -1;
    this.viewModel.update(dt, {
      weapon: st.weapon,
      speed,
      grounded: st.grounded,
      sprinting: st.sprinting,
      aiming: st.aiming,
      reload: reloadProg,
      switching: switchProg,
      lookDx: this.lookDx,
      lookDy: this.lookDy,
      visible: alive && !matchEnded,
    });
    this.viewModel.camera.fov = 65 - this.viewModel.aimAmount * 12;
    this.viewModel.camera.updateProjectionMatrix();

    // Compte à rebours et messages centraux
    this.updateCenterMessage(room, alive);

    // HUD
    const spreadDeg = effectiveSpread(w, st.aiming, speed, st.grounded);
    const fovRad = (this.cam.camera.fov * Math.PI) / 180;
    const spreadPx = (Math.tan((spreadDeg * Math.PI) / 180) / Math.tan(fovRad / 2)) * (window.innerHeight / 2);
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
    });
  }

  private updateCenterMessage(room: RoomStateDTO | null, alive: boolean): void {
    if (!room) return;
    const now = this.net.serverNow();
    if (room.pausedUntil > 0) {
      const sec = Math.max(0, Math.ceil((room.pausedUntil - room.serverTime) / 1000));
      this.hud.setCenter('PAUSE', `Reconnexion de l’adversaire… (${sec} s max)`, false);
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
      this.hud.setCenter(String(n), `MANCHE ${room.round}`, true);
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
    if (room.phase === 'sudden' && performance.now() % 2000 < 1200) {
      this.hud.setCenter('', 'MORT SUBITE', false);
      return;
    }
    if (!alive && room.phase !== 'roundEnd' && room.phase !== 'matchEnd') {
      this.hud.setCenter('K.O.', '', true);
      return;
    }
    this.hud.setCenter('', '', false);
  }

  private updateProjectiles(dt: number, renderT: number): void {
    const seen = new Set<number>();
    for (const p of this.net.interpolateProjectiles(renderT)) {
      if (p.o === this.mySlot) continue;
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

  debugInfo(): Record<string, unknown> {
    const s = this.local.state;
    const other = this.net.interpolatePlayer(OTHER[this.mySlot]);
    return {
      mode: this.mode,
      map: this.map.id,
      slot: this.mySlot,
      phase: this.room?.phase,
      round: this.room?.round,
      scores: this.room?.scores,
      pos: [s.x, s.y, s.z],
      yaw: this.cam.yaw,
      alive: s.alive,
      hp: this.local.hp,
      weapon: s.weapon,
      mag: s.mag,
      reserve: s.reserve,
      reloading: s.reload > 0,
      other: other ? [other.x, other.y, other.z] : null,
      pending: this.local.pendingCount,
      corrections: this.local.corrections,
      fps: Math.round(this.fps),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }
}
