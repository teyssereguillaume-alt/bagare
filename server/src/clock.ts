/** Horloge serveur monotone en millisecondes. */
const origin = Date.now() - performance.now();

export function now(): number {
  return origin + performance.now();
}
