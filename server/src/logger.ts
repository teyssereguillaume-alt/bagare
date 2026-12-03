const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;

let current: Level = 'info';

export function setLogLevel(level: Level): void {
  current = level;
}

function out(level: Level, msg: string, extra?: unknown): void {
  if (LEVELS[level] < LEVELS[current]) return;
  const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${msg}`;
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  if (extra !== undefined) fn(line, extra);
  else fn(line);
}

export const log = {
  debug: (m: string, e?: unknown) => out('debug', m, e),
  info: (m: string, e?: unknown) => out('info', m, e),
  warn: (m: string, e?: unknown) => out('warn', m, e),
  error: (m: string, e?: unknown) => out('error', m, e),
};
