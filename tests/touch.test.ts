/**
 * Commandes tactiles : le joystick virtuel produit exactement les touches du
 * clavier (8 directions, course poussé à fond vers l'avant), avec une zone
 * morte au centre. Le serveur reçoit donc les mêmes entrées qu'avec un PC.
 */
import { describe, expect, it } from 'vitest';
import { KEY, KEY_MASK } from '@shared/types/protocol';
import { STICK_DEAD_ZONE, STICK_RADIUS, STICK_SPRINT, stickToKeys, stickVector } from '../client/src/game/touchMapping';

const MOVE = KEY.forward | KEY.back | KEY.left | KEY.right;
const at = (deg: number, m = 0.7) => {
  // 0° = vers le haut de l'écran (avancer), sens horaire.
  const r = (deg * Math.PI) / 180;
  return stickToKeys(Math.sin(r) * m, -Math.cos(r) * m);
};

describe('joystick virtuel', () => {
  it('zone morte au centre : aucune touche', () => {
    expect(stickToKeys(0, 0)).toBe(0);
    expect(stickToKeys(STICK_DEAD_ZONE * 0.9, 0)).toBe(0);
    expect(stickToKeys(0, -STICK_DEAD_ZONE * 0.9)).toBe(0);
    expect(stickToKeys(Number.NaN, 0)).toBe(0);
  });

  it('8 directions, comme ZQSD et ses diagonales', () => {
    expect(at(0)).toBe(KEY.forward);
    expect(at(45)).toBe(KEY.forward | KEY.right);
    expect(at(90)).toBe(KEY.right);
    expect(at(135)).toBe(KEY.back | KEY.right);
    expect(at(180)).toBe(KEY.back);
    expect(at(225)).toBe(KEY.back | KEY.left);
    expect(at(270)).toBe(KEY.left);
    expect(at(315)).toBe(KEY.forward | KEY.left);
    // Un peu de travers reste une direction franche.
    expect(at(15)).toBe(KEY.forward);
    expect(at(80)).toBe(KEY.right);
  });

  it('jamais deux touches opposées à la fois, et rien en dehors des touches de déplacement et de course', () => {
    for (let deg = 0; deg < 360; deg += 3) {
      for (const m of [0.3, 0.6, 1]) {
        const k = at(deg, m);
        expect(k & (KEY.forward | KEY.back)).not.toBe(KEY.forward | KEY.back);
        expect(k & (KEY.left | KEY.right)).not.toBe(KEY.left | KEY.right);
        expect(k & ~(MOVE | KEY.sprint) & KEY_MASK).toBe(0);
        expect(k & MOVE).not.toBe(0);
      }
    }
  });

  it('course seulement poussé à fond, vers l’avant', () => {
    expect(at(0, 0.6) & KEY.sprint).toBe(0);
    expect(at(0, STICK_SPRINT) & KEY.sprint).toBe(KEY.sprint);
    expect(at(0, 1) & KEY.sprint).toBe(KEY.sprint);
    expect(at(20, 1) & KEY.sprint).toBe(KEY.sprint);
    expect(at(45, 1) & KEY.sprint).toBe(0);
    expect(at(90, 1) & KEY.sprint).toBe(0);
    expect(at(180, 1) & KEY.sprint).toBe(0);
  });

  it('le doigt peut sortir du cercle : l’inclinaison reste bornée au rayon', () => {
    expect(stickVector(0, -STICK_RADIUS / 2)).toEqual({ x: 0, y: -0.5 });
    const far = stickVector(STICK_RADIUS * 3, -STICK_RADIUS * 4);
    expect(Math.hypot(far.x, far.y)).toBeCloseTo(1);
    expect(far.x).toBeCloseTo(0.6);
    expect(far.y).toBeCloseTo(-0.8);
  });
});
