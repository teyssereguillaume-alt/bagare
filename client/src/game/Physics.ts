/**
 * Physique côté client : même monde Rapier que le serveur (code partagé),
 * utilisé pour la prédiction des déplacements et les effets d'impact.
 */
import { getMap } from '@shared/maps';
import { PhysicsWorld, initPhysics } from '@shared/sim/physicsWorld';

export { PhysicsWorld };

export async function createClientPhysics(mapId: string): Promise<PhysicsWorld> {
  await initPhysics();
  return new PhysicsWorld(getMap(mapId));
}
