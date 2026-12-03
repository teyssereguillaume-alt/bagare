/**
 * Registre des arènes. Pour ajouter une arène : créer un fichier décrivant un
 * MapDef (voir builders.ts pour les outils de construction symétrique), puis
 * l'ajouter à MAP_LIST. Le serveur (collisions) et le client (rendu) utilisent
 * la même définition ; l'habillage dépend de son `style` (client/src/game/Maps.ts).
 */
import { DESERT_ARENA } from './desertArena';
import { MINI_CITY } from './miniCity';
import { SPACE_BASE } from './spaceBase';
import { TOY_FACTORY } from './toyFactory';
import type { MapDef } from './types';

/** Arènes jouables, dans l'ordre d'affichage. */
export const MAP_LIST: readonly MapDef[] = [TOY_FACTORY, MINI_CITY, SPACE_BASE, DESERT_ARENA];

export const MAPS: Record<string, MapDef> = Object.fromEntries(MAP_LIST.map((m) => [m.id, m]));

export const DEFAULT_MAP_ID = TOY_FACTORY.id;

export function isMapId(id: unknown): id is string {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(MAPS, id);
}

export function getMap(id: string): MapDef {
  return MAPS[id] ?? TOY_FACTORY;
}

export type { MapDef } from './types';
