/**
 * Point d'entrée du serveur DUEL ZONE : HTTP (Express) + WebSocket (Socket.IO)
 * sur le même port et le même domaine.
 */
import { existsSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express from 'express';
import { initPhysics } from '@shared/sim/physicsWorld';
import { GAME_NAME } from '@shared/constants/game';
import { loadConfig, type ServerConfig } from './config';
import { log, setLogLevel } from './logger';
import { GameServer } from './networking/GameServer';

export interface RunningServer {
  http: HttpServer;
  game: GameServer;
  port: number;
  close(): Promise<void>;
}

function resolveClientDist(config: ServerConfig): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    config.clientDist,
    path.resolve(here, '../../client/dist'), // server/dist/index.js ou server/src/index.ts
    path.resolve(process.cwd(), 'client/dist'),
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(path.join(c, 'index.html'))) return c;
  return null;
}

export async function startServer(overrides: Partial<ServerConfig> = {}): Promise<RunningServer> {
  const config = loadConfig(overrides);
  setLogLevel(config.logLevel);
  await initPhysics();

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  // En-têtes de sécurité
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self' ws: wss:",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
      ].join('; '),
    );
    next();
  });

  // Compression gzip des fichiers statiques (le moteur physique pèse ~2 Mo).
  app.use(compression({ threshold: 1024 }));

  let game: GameServer | null = null;
  app.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'ok', name: GAME_NAME, uptime: Math.round(process.uptime()), ...(game?.stats() ?? {}) });
  });

  const dist = resolveClientDist(config);
  if (dist) {
    app.use(
      express.static(dist, {
        index: 'index.html',
        setHeaders: (res, file) => {
          if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          else res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.get(/^\/(?!socket\.io\/|health).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
    log.info(`Client servi depuis ${dist}`);
  } else {
    app.get('/', (_req, res) =>
      res
        .type('text/plain; charset=utf-8')
        .send(`${GAME_NAME} : serveur actif. Build client introuvable (lancez "npm run build" ou utilisez "npm run dev").`),
    );
  }

  const http = createServer(app);
  game = new GameServer(http, config);
  game.start();

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(config.port, config.host, () => resolve());
  });
  const addr = http.address();
  const port = typeof addr === 'object' && addr ? addr.port : config.port;
  log.info(`${GAME_NAME} en écoute sur http://${config.host}:${port} (${config.nodeEnv})`);

  return {
    http,
    game,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        game!.stop();
        http.close(() => resolve());
        http.closeAllConnections?.();
      }),
  };
}

// Lancement direct (et non import depuis les tests).
const isMain = (() => {
  try {
    return process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isMain) {
  // Fichier .env facultatif (développement local) ; les variables déjà
  // définies dans l'environnement (ex. Render) restent prioritaires.
  const envFile = path.resolve(process.cwd(), '.env');
  if (existsSync(envFile)) {
    try {
      process.loadEnvFile(envFile);
    } catch (err) {
      log.warn('Fichier .env illisible, ignoré', err);
    }
  }
  startServer()
    .then((srv) => {
      const shutdown = (sig: string) => {
        log.info(`Signal ${sig} reçu, arrêt du serveur…`);
        void srv.close().then(() => process.exit(0));
        setTimeout(() => process.exit(0), 5000).unref();
      };
      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));
    })
    .catch((err) => {
      log.error('Impossible de démarrer le serveur', err);
      process.exit(1);
    });
}
