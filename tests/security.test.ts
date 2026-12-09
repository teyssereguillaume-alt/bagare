import { describe, expect, it } from 'vitest';
import { ROOM_CODE_ALPHABET } from '@shared/constants/game';
import { generateRoomCode } from '../server/src/rooms/codes';
import { ConnectionCounter, isOriginAllowed } from '../server/src/security/origins';
import { RateLimiter, TokenBucket } from '../server/src/security/rateLimit';
import { parseInputs, parseRoomCode, sanitizeName } from '../server/src/security/validate';

describe('codes de salle', () => {
  it('génère des codes de 6 caractères valides et variés', () => {
    const codes = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const c = generateRoomCode();
      expect(c).toMatch(/^[A-Z0-9]{6}$/);
      for (const ch of c) expect(ROOM_CODE_ALPHABET).toContain(ch);
      codes.add(c);
    }
    expect(codes.size).toBeGreaterThan(1990);
  });

  it('valide et normalise les codes saisis', () => {
    expect(parseRoomCode(' abc234 ')).toBe('ABC234');
    expect(parseRoomCode('ABC23')).toBeNull();
    expect(parseRoomCode('ABC2345')).toBeNull();
    expect(parseRoomCode('ABCDE0')).toBeNull(); // 0 exclu (ambigu)
    expect(parseRoomCode('ABC<>1')).toBeNull();
    expect(parseRoomCode(123456)).toBeNull();
    expect(parseRoomCode({})).toBeNull();
  });
});

describe('validation', () => {
  it('nettoie les pseudos', () => {
    expect(sanitizeName('  Héro  du   jour ')).toBe('Héro du jour');
    expect(sanitizeName('<script>alert(1)</script>')).toBe('scriptalert(1)/s');
    expect(sanitizeName('')).toBe('Joueur');
    expect(sanitizeName(null)).toBe('Joueur');
    expect(sanitizeName('x'.repeat(100))).toHaveLength(16);
  });

  it('rejette les entrées malformées', () => {
    expect(parseInputs([{ s: 1, k: 3, y: 0.5, p: 0.1, w: 2 }])).toHaveLength(1);
    expect(parseInputs([{ s: 1, k: 3, y: 0.5, p: 0.1, w: 2, rt: 1234.5 }])?.[0]?.rt).toBe(1234.5);
    expect(parseInputs([])).toBeNull();
    expect(parseInputs('nope')).toBeNull();
    expect(parseInputs([{ s: 1, k: 99999, y: 0, p: 0, w: 0 }])).toBeNull();
    expect(parseInputs([{ s: 1, k: 0, y: NaN, p: 0, w: 0 }])).toBeNull();
    expect(parseInputs([{ s: 1, k: 0, y: 0, p: 0, w: 7 }])).toBeNull();
    expect(parseInputs([{ s: -1, k: 0, y: 0, p: 0, w: 0 }])).toBeNull();
    expect(parseInputs(new Array(50).fill({ s: 1, k: 0, y: 0, p: 0, w: 0 }))).toBeNull();
  });
});

describe('limitation de fréquence', () => {
  it('limite le débit tout en autorisant une rafale', () => {
    const b = new TokenBucket(10, 5, 0);
    let ok = 0;
    for (let i = 0; i < 20; i++) if (b.take(0)) ok++;
    expect(ok).toBe(5);
    expect(b.take(100)).toBe(true); // +1 jeton après 100 ms
    expect(b.take(100)).toBe(false);
  });

  it('détecte les abus', () => {
    const rl = new RateLimiter({ room: { perSecond: 1, burst: 1 } }, 0, 10);
    for (let i = 0; i < 30; i++) rl.allow('room', 0);
    expect(rl.abusive).toBe(true);
  });
});

describe('origines et connexions', () => {
  it("n'accepte que les origines autorisées", () => {
    expect(isOriginAllowed(undefined, 'jeu.example.com', [])).toBe(true);
    expect(isOriginAllowed('https://jeu.example.com', 'jeu.example.com', [])).toBe(true);
    expect(isOriginAllowed('https://pirate.example.com', 'jeu.example.com', [])).toBe(false);
    expect(isOriginAllowed('https://ami.example.com/', 'jeu.example.com', ['https://ami.example.com'])).toBe(true);
  });

  it('limite les connexions par adresse IP', () => {
    const c = new ConnectionCounter(2);
    expect(c.tryAdd('1.2.3.4')).toBe(true);
    expect(c.tryAdd('1.2.3.4')).toBe(true);
    expect(c.tryAdd('1.2.3.4')).toBe(false);
    c.remove('1.2.3.4');
    expect(c.tryAdd('1.2.3.4')).toBe(true);
  });
});
