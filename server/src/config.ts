/**
 * Configuration du serveur via variables d'environnement (aucun secret en dur).
 */
function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  return raw === '1' || raw === 'true' || raw === 'yes';
}

export interface ServerConfig {
  port: number;
  host: string;
  nodeEnv: string;
  /** Origines autorisées en plus de l'origine du serveur lui-même. */
  allowedOrigins: string[];
  /** Faire confiance à l'en-tête X-Forwarded-For (derrière le proxy Render). */
  trustProxy: boolean;
  maxRooms: number;
  maxConnectionsPerIp: number;
  /** Dossier contenant le build du client (vide = ne pas servir de fichiers). */
  clientDist: string;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  /** Facteur de durée des phases de jeu (tests uniquement, 1 par défaut). */
  timeScale: number;
}

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const lvl = (process.env.LOG_LEVEL ?? 'info') as ServerConfig['logLevel'];
  return {
    port: int('PORT', 3000),
    host: process.env.HOST?.trim() || '0.0.0.0',
    nodeEnv: process.env.NODE_ENV ?? 'development',
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    trustProxy: bool('TRUST_PROXY', false),
    maxRooms: int('MAX_ROOMS', 500),
    maxConnectionsPerIp: int('MAX_CONNECTIONS_PER_IP', 10),
    clientDist: process.env.CLIENT_DIST ?? '',
    logLevel: ['debug', 'info', 'warn', 'error'].includes(lvl) ? lvl : 'info',
    timeScale: 1,
    ...overrides,
  };
}
