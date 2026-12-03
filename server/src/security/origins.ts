/**
 * Contrôle de l'origine des connexions WebSocket.
 * Autorisé : même hôte que le serveur, ou origine listée dans ALLOWED_ORIGINS.
 */
export function isOriginAllowed(origin: string | undefined, host: string | undefined, allowed: string[]): boolean {
  // Clients non navigateurs (tests, outils) : pas d'en-tête Origin.
  if (!origin) return true;
  const normalized = origin.replace(/\/+$/, '');
  if (allowed.includes('*') || allowed.includes(normalized)) return true;
  try {
    const url = new URL(normalized);
    return host !== undefined && url.host === host;
  } catch {
    return false;
  }
}

/** Compte les connexions simultanées par adresse IP. */
export class ConnectionCounter {
  private readonly counts = new Map<string, number>();

  constructor(private readonly max: number) {}

  tryAdd(ip: string): boolean {
    const n = this.counts.get(ip) ?? 0;
    if (n >= this.max) return false;
    this.counts.set(ip, n + 1);
    return true;
  }

  remove(ip: string): void {
    const n = (this.counts.get(ip) ?? 1) - 1;
    if (n <= 0) this.counts.delete(ip);
    else this.counts.set(ip, n);
  }
}
