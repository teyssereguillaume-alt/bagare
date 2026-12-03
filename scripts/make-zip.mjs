// Crée DUEL-ZONE.zip à la racine du projet, sans dépendance externe.
// Exclut : node_modules, .git, builds, fichiers temporaires, captures,
// fichiers .env (sauf .env.example) et l'archive elle-même.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.join(root, 'DUEL-ZONE.zip');
const PREFIX = 'DUEL-ZONE/';

const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'dist', 'e2e-screenshots', 'coverage', 'tmp', '.cache', '.vscode', '.idea']);
const isExcludedFile = (name) =>
  name === 'DUEL-ZONE.zip' ||
  name === '.DS_Store' ||
  name === 'Thumbs.db' ||
  name.endsWith('.log') ||
  name.endsWith('.tsbuildinfo') ||
  name.endsWith('.tmp') ||
  name.endsWith('~') ||
  (name.startsWith('.env') && name !== '.env.example') ||
  /\.(pem|key|p12|pfx)$/i.test(name);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRS.has(entry.name)) walk(full, out);
    } else if (entry.isFile() && !isExcludedFile(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

const files = walk(root);
const locals = [];
const centrals = [];
let offset = 0;

for (const file of files) {
  const rel = PREFIX + path.relative(root, file).split(path.sep).join('/');
  const name = Buffer.from(rel, 'utf8');
  const data = readFileSync(file);
  const compressed = deflateRawSync(data, { level: 9 });
  const useDeflate = compressed.length < data.length;
  const body = useDeflate ? compressed : data;
  const crc = crc32(data) >>> 0;
  const { time, date } = dosDateTime(statSync(file).mtime);
  const method = useDeflate ? 8 : 0;
  const FLAG_UTF8 = 0x0800;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(FLAG_UTF8, 6);
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  locals.push(local, name, body);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(0x031e, 4); // créé sous Unix, version 3.0
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(FLAG_UTF8, 8);
  central.writeUInt16LE(method, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(date, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // permissions rw-r--r--
  central.writeUInt32LE(offset, 42);
  centrals.push(central, name);

  offset += local.length + name.length + body.length;
}

const centralSize = centrals.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);

writeFileSync(output, Buffer.concat([...locals, ...centrals, end]));
console.log(`${output} créé : ${files.length} fichiers, ${(statSync(output).size / 1024).toFixed(0)} Ko.`);
