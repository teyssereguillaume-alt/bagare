/**
 * Registre des arènes. Pour ajouter une arène : créer un fichier décrivant un
 * MapDef (voir builders.ts pour les outils de construction symétrique), puis
 * l'ajouter à MAP_LIST. Le serveur (collisions) et le client (rendu) utilisent
 * la même définition ; l'habillage dépend de son `style` (client/src/game/Maps.ts).
 */
import { DESERT_ARENA } from './desertArena';
import { MINI_CITY } from './miniCity';
import { PRISON } from './prison';
import { SKY_ISLANDS } from './skyIslands';
import { SPACE_BASE } from './spaceBase';
import { TOY_FACTORY } from './toyFactory';
import { getMode, type ModeId } from '../constants/modes';
import { huntRange } from './huntRange';
import type { MapDef } from './types';

/** Arènes jouables, dans l'ordre d'affichage. */
export const MAP_LIST: readonly MapDef[] = [TOY_FACTORY, MINI_CITY, SPACE_BASE, DESERT_ARENA, PRISON];

/** Arènes réservées à un mode (`modeOnly`) : l'Archipel du Bedwars. */
export const MODE_MAPS: readonly MapDef[] = [SKY_ISLANDS];

/** Toutes les arènes proposées dans le salon (celles réservées à un mode à la fin). */
export const LOBBY_MAPS: readonly MapDef[] = [...MAP_LIST, ...MODE_MAPS];

export const MAPS: Record<string, MapDef> = Object.fromEntries(LOBBY_MAPS.map((m) => [m.id, m]));

export const DEFAULT_MAP_ID = TOY_FACTORY.id;

export function isMapId(id: unknown): id is string {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(MAPS, id);
}

const HUNT_SUFFIX = '@chasse';
const huntCache = new Map<string, MapDef>();

/**
 * Arène par identifiant. `<arène>@chasse` désigne le terrain du mode Chasse
 * habillé comme cette arène (construit à la demande, puis mis en cache).
 */
export function getMap(id: string): MapDef {
  if (id.endsWith(HUNT_SUFFIX)) {
    const base = MAPS[id.slice(0, -HUNT_SUFFIX.length)] ?? TOY_FACTORY;
    let m = huntCache.get(base.id);
    if (!m) {
      m = huntRange(base);
      huntCache.set(base.id, m);
    }
    return m;
  }
  return MAPS[id] ?? TOY_FACTORY;
}

/** Terrain réellement joué : l'arène choisie, ou sa version « chasse » pour ce mode. */
export function mapForMode(mapId: string, mode: ModeId): MapDef {
  const base = getMap(mapId);
  return getMode(mode).hunt ? getMap(base.id + HUNT_SUFFIX) : base;
}

export type { MapDef } from './types';
