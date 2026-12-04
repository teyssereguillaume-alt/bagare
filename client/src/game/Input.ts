/**
 * Entrées clavier / souris. Les touches sont identifiées par leur position
 * physique (event.code) : ZQSD sur AZERTY = WASD sur QWERTY.
 */
import { KEY } from '@shared/types/protocol';

export class InputManager {
  private readonly keys = new Set<string>();
  private mouseButtons = 0;
  private dx = 0;
  private dy = 0;
  private reloadLatch = false;
  private jumpLatch = false;
  private grenadeLatch = false;
  private abilityLatch = false;
  private wheel = 0;
  private weaponKey: number | null = null;
  locked = false;
  enabled = false;
  onLockChange: (locked: boolean) => void = () => undefined;
  onWeaponCycle: (dir: number) => void = () => undefined;

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => this.reset());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // Ignore les sauts aberrants de certains navigateurs.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      this.mouseButtons |= 1 << e.button;
      e.preventDefault();
    });
    window.addEventListener('mouseup', (e) => {
      this.mouseButtons &= ~(1 << e.button);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener(
      'wheel',
      (e) => {
        if (this.locked) this.onWeaponCycle(Math.sign(e.deltaY));
      },
      { passive: true },
    );
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.reset();
      this.onLockChange(this.locked);
    });
    document.addEventListener('pointerlockerror', () => {
      this.locked = false;
      this.onLockChange(false);
    });
  }

  requestLock(): void {
    if (this.locked) return;
    try {
      const r = this.canvas.requestPointerLock({ unadjustedMovement: true } as never) as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === 'function') {
        r.catch(() => {
          // Second essai sans option (navigateurs qui ne la gèrent pas) ; un refus
          // (geste utilisateur expiré…) est ignoré : un clic suffira à réessayer.
          try {
            const r2 = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
            if (r2 && typeof r2.catch === 'function') r2.catch(() => undefined);
          } catch {
            /* le navigateur refusera silencieusement */
          }
        });
      }
    } catch {
      void this.canvas.requestPointerLock();
    }
  }

  exitLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
    if (!this.enabled) return;
    if (down) {
      if (!this.keys.has(e.code)) {
        if (e.code === 'KeyR') this.reloadLatch = true;
        if (e.code === 'Space') this.jumpLatch = true;
        if (e.code === 'KeyG') this.grenadeLatch = true;
        if (e.code === 'KeyE') this.abilityLatch = true;
        const m = /^Digit([1-5])$/.exec(e.code) ?? /^Numpad([1-5])$/.exec(e.code);
        if (m) this.weaponKey = Number(m[1]) - 1;
      }
      this.keys.add(e.code);
      if (this.locked && ['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    } else {
      this.keys.delete(e.code);
    }
  }

  reset(): void {
    this.keys.clear();
    this.mouseButtons = 0;
    this.dx = this.dy = 0;
  }

  /** Mouvement de souris accumulé depuis le dernier appel. */
  consumeLook(): { dx: number; dy: number } {
    const r = { dx: this.dx, dy: this.dy };
    this.dx = this.dy = 0;
    return r;
  }

  consumeWeaponKey(): number | null {
    const w = this.weaponKey;
    this.weaponKey = null;
    return w;
  }

  /** Bits de touches pour un pas de simulation. */
  sampleKeys(): number {
    if (!this.locked) {
      this.reloadLatch = false;
      this.jumpLatch = false;
      this.grenadeLatch = false;
      this.abilityLatch = false;
      return 0;
    }
    const k = this.keys;
    let bits = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) bits |= KEY.forward;
    if (k.has('KeyS') || k.has('ArrowDown')) bits |= KEY.back;
    if (k.has('KeyA') || k.has('ArrowLeft')) bits |= KEY.left;
    if (k.has('KeyD') || k.has('ArrowRight')) bits |= KEY.right;
    if (k.has('Space') || this.jumpLatch) bits |= KEY.jump;
    if (k.has('ShiftLeft') || k.has('ShiftRight')) bits |= KEY.sprint;
    if (this.mouseButtons & 1) bits |= KEY.fire;
    if (this.mouseButtons & 4) bits |= KEY.aim;
    if (this.reloadLatch || k.has('KeyR')) bits |= KEY.reload;
    if (this.grenadeLatch || k.has('KeyG')) bits |= KEY.grenade;
    if (this.abilityLatch || k.has('KeyE')) bits |= KEY.ability;
    this.reloadLatch = false;
    this.jumpLatch = false;
    this.grenadeLatch = false;
    this.abilityLatch = false;
    return bits;
  }

  get wheelDelta(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }
}
