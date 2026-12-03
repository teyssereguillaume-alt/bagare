// Compile le serveur (et le code partagé) en un seul fichier ESM pour Node.js.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

await build({
  entryPoints: [`${root}server/src/index.ts`],
  outfile: `${root}server/dist/index.js`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: true,
  packages: 'external',
  tsconfig: `${root}server/tsconfig.json`,
  logLevel: 'info',
  banner: { js: '// DUEL ZONE - serveur (fichier généré, ne pas modifier)' },
});
