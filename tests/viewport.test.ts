/**
 * Téléphone en portrait : le champ vertical est élargi pour que l'image ne
 * soit pas écrasée en une fente étroite ; rien ne change en paysage.
 */
import { describe, expect, it } from 'vitest';
import { MIN_PORTRAIT_ZOOM, effectiveFov, portraitZoom } from '../client/src/game/viewport';

describe('champ de vision selon l’orientation', () => {
  it('paysage et carré : aucun changement', () => {
    expect(portraitZoom(16 / 9)).toBe(1);
    expect(portraitZoom(844 / 390)).toBe(1);
    expect(portraitZoom(1)).toBe(1);
    expect(effectiveFov(85, 16 / 9).v).toBeCloseTo(85);
  });

  it('portrait : champ horizontal nettement plus large qu’avec le champ vertical brut', () => {
    for (const aspect of [390 / 664, 412 / 839, 390 / 844, 0.75]) {
      const raw = effectiveFov(85, aspect, 1).h;
      const fixed = effectiveFov(85, aspect);
      expect(fixed.h).toBeGreaterThan(raw * 1.1);
      expect(fixed.h).toBeGreaterThan(60);
      // Pas de fisheye : champ vertical borné.
      expect(fixed.v).toBeLessThan(115);
    }
  });

  it('progressif et borné', () => {
    expect(portraitZoom(0.9)).toBeGreaterThan(portraitZoom(0.6));
    expect(portraitZoom(0.1)).toBe(MIN_PORTRAIT_ZOOM);
    expect(portraitZoom(0)).toBe(1);
    expect(portraitZoom(Number.NaN)).toBe(1);
  });
});
