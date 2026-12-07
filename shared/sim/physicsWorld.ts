/**
 * Monde physique Rapier construit à partir d'une arène. Utilisé à l'identique
 * par le serveur (autorité) et le client (prédiction, effets).
 */
import RAPIER from '@dimforge/rapier3d-compat';
import {
  AUTOSTEP_HEIGHT,
  CONTROLLER_OFFSET,
  GROUP_PLAYER_BODY,
  GROUP_QUERY_MOVE,
  GROUP_QUERY_RAY,
  GROUP_MOVE_ONLY,
  GROUP_WORLD,
  MAX_SLOPE_DEG,
  PLAYER_HALF_HEIGHT,
  PLAYER_RADIUS,
  SNAP_TO_GROUND,
} from '../constants/game';
import type { BoxDef, MapDef } from '../maps/types';
import type { Mover } from './step';

let initPromise: Promise<void> | null = null;

/** Initialise le module WebAssembly de Rapier (une seule fois). */
export function initPhysics(): Promise<void> {
  if (!initPromise) initPromise = RAPIER.init();
  return initPromise;
}

export interface RayHit {
  dist: number;
  point: [number, number, number];
  normal: [number, number, number];
}

/** Boîtes qui n'arrêtent que les déplacements (ni les balles, ni la vue, ni les grenades). */
const MOVE_ONLY_KINDS: ReadonlySet<BoxDef['kind']> = new Set(['barrier', 'bars', 'fence']);

export class PhysicsWorld {
  readonly world: RAPIER.World;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly probe: RAPIER.Collider;
  readonly mover: Mover;

  constructor(readonly map: MapDef) {
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    for (const b of map.boxes) {
      const desc = RAPIER.ColliderDesc.cuboid(b.size[0] / 2, b.size[1] / 2, b.size[2] / 2)
        .setTranslation(b.pos[0], b.pos[1], b.pos[2])
        .setCollisionGroups(MOVE_ONLY_KINDS.has(b.kind) ? GROUP_MOVE_ONLY : GROUP_WORLD)
        .setFriction(0);
      if (b.rot) {
        const h = b.rot.angle / 2;
        const s = Math.sin(h);
        const c = Math.cos(h);
        desc.setRotation({
          x: b.rot.axis === 'x' ? s : 0,
          y: b.rot.axis === 'y' ? s : 0,
          z: b.rot.axis === 'z' ? s : 0,
          w: c,
        });
      }
      this.world.createCollider(desc);
    }
    // Construit la structure d'accélération des requêtes (monde statique).
    this.world.step();

    // Capsule « sonde » partagée : repositionnée avant chaque déplacement.
    this.probe = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(PLAYER_HALF_HEIGHT, PLAYER_RADIUS).setCollisionGroups(GROUP_PLAYER_BODY),
    );
    this.controller = this.world.createCharacterController(CONTROLLER_OFFSET);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.enableAutostep(AUTOSTEP_HEIGHT, 0.2, false);
    this.controller.enableSnapToGround(SNAP_TO_GROUND);
    this.controller.setMaxSlopeClimbAngle((MAX_SLOPE_DEG * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle(((MAX_SLOPE_DEG + 5) * Math.PI) / 180);
    this.controller.setSlideEnabled(true);
    this.controller.setApplyImpulsesToDynamicBodies(false);

    this.mover = {
      move: (from, delta) => {
        this.probe.setTranslation(from);
        this.controller.computeColliderMovement(
          this.probe,
          delta,
          RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
          GROUP_QUERY_MOVE,
        );
        const m = this.controller.computedMovement();
        return {
          x: from.x + m.x,
          y: from.y + m.y,
          z: from.z + m.z,
          grounded: this.controller.computedGrounded(),
        };
      },
    };
  }

  /** Lancer de rayon contre le décor statique uniquement. */
  raycast(origin: [number, number, number], dir: [number, number, number], maxDist: number): RayHit | null {
    const ray = new RAPIER.Ray(
      { x: origin[0], y: origin[1], z: origin[2] },
      { x: dir[0], y: dir[1], z: dir[2] },
    );
    const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, GROUP_QUERY_RAY, this.probe);
    if (!hit) return null;
    const t = hit.timeOfImpact;
    return {
      dist: t,
      point: [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t],
      normal: [hit.normal.x, hit.normal.y, hit.normal.z],
    };
  }

  /** Vrai si le segment a→b n'est pas obstrué par le décor. */
  lineOfSight(a: [number, number, number], b: [number, number, number]): boolean {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return true;
    const hit = this.raycast(a, [dx / len, dy / len, dz / len], len);
    return hit === null;
  }

  dispose(): void {
    this.world.free();
  }
}
