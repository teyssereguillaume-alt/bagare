/**
 * Entrées clavier / souris. Les touches sont identifiées par leur position
 * physique (event.code) : ZQSD sur AZERTY = WASD sur QWERTY.
 *
 * Mode tactile (téléphones, tablettes) : pas de capture de la souris ; le jeu
 * est « pris en main » tant qu'il n'est pas en pause, et les commandes tactiles
 * (ui/TouchControls.ts) fournissent les touches maintenues, les appuis et les
 * mouvements de caméra.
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
  /** Bedwars : boutique ouverte (les chiffres achètent), appuis sur F et chiffre tapé. */
  shopMode = false;
  private useLatch = false;
  private shopKey: number | null = null;
  /** Bedwars : passage en mode construction ou retour aux armes (touche B ou 6, bouton 🧱). */
  private buildLatch = false;
  /** Bedwars : mode construction (le clic droit change de bloc au lieu de viser). */
  buildMode = false;
  private blockTypeLatch = false;
  locked = false;
  enabled = false;
  /** Mode tactile : pas de pointer lock, commandes à l'écran. */
  touch = false;
  /** Touches maintenues par les commandes tactiles (joystick, tir, visée). */
  private touchHeld = 0;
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
      if (e.button === 2 && this.buildMode) this.blockTypeLatch = true;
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
      if (this.touch) return;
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
    if (this.touch) {
      this.locked = true;
      this.onLockChange(true);
      return;
    }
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
    if (this.touch) {
      if (!this.locked) return;
      this.locked = false;
      this.reset();
      // Notifié après le code appelant (comme l'événement pointerlockchange) :
      // quitter la salle ne doit pas ouvrir le menu pause en passant.
      queueMicrotask(() => {
        if (!this.locked) this.onLockChange(false);
      });
      return;
    }
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Passage en mode tactile (ou retour au clavier / souris). */
  setTouch(on: boolean): void {
    if (on === this.touch) return;
    const wasLocked = this.locked;
    if (!on && wasLocked) {
      this.locked = false;
      this.reset();
    }
    this.touch = on;
    if (on && document.pointerLockElement) document.exitPointerLock();
    if (wasLocked && !on) this.onLockChange(false);
  }

  /** Touches maintenues par les commandes tactiles. */
  setTouchHeld(bits: number): void {
    this.touchHeld = bits;
  }

  /** Glissement du doigt (équivalent d'un mouvement de souris, en pixels). */
  addLook(dx: number, dy: number): void {
    if (!this.locked) return;
    this.dx += dx;
    this.dy += dy;
  }

  /** Appui bref sur un bouton tactile (comme une touche pressée puis relâchée). */
  tap(k: 'jump' | 'reload' | 'grenade' | 'ability' | 'build' | 'blockType'): void {
    if (!this.locked) return;
    if (k === 'build') this.buildLatch = true;
    else if (k === 'blockType') this.blockTypeLatch = true;
    else if (k === 'jump') this.jumpLatch = true;
    else if (k === 'reload') this.reloadLatch = true;
    else if (k === 'grenade') this.grenadeLatch = true;
    else this.abilityLatch = true;
  }

  /** Choix direct d'une arme (emplacement touché). */
  selectWeapon(i: number): void {
    if (this.locked) this.weaponKey = i;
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
        if (e.code === 'KeyF') this.useLatch = true;
        if (e.code === 'KeyB') this.buildLatch = true;
        // Bedwars : boutique ouverte, les chiffres 1 à 9 puis 0 achètent (au lieu de changer d'arme) ;
        // sinon 1 à 5 : armes, 6 : blocs.
        const d = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
        const n = d ? Number(d[1]) : -1;
        if (d && this.shopMode) this.shopKey = n === 0 ? 9 : n - 1;
        else if (n >= 1 && n <= 5) this.weaponKey = n - 1;
        else if (n === 6) this.buildLatch = true;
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
    this.touchHeld = 0;
    this.dx = this.dy = 0;
  }

  /** Mouvement de souris accumulé depuis le dernier appel. */
  consumeLook(): { dx: number; dy: number } {
    const r = { dx: this.dx, dy: this.dy };
    this.dx = this.dy = 0;
    return r;
  }

  /** Bedwars : appui sur F (ouvre ou ferme la boutique à côté du marchand). */
  consumeUsePress(): boolean {
    const u = this.useLatch && this.locked;
    this.useLatch = false;
    return u;
  }

  /** Bedwars : appui sur B, 6 ou le bouton 🧱 (mode construction). */
  consumeBuildToggle(): boolean {
    const b = this.buildLatch && this.locked;
    this.buildLatch = false;
    return b;
  }

  /** Bedwars : changement de bloc (laine / pierre) demandé en mode construction. */
  consumeBlockTypeToggle(): boolean {
    const b = this.blockTypeLatch && this.locked;
    this.blockTypeLatch = false;
    return b;
  }

  /** Bedwars : chiffre tapé boutique ouverte (index d'article), null sinon. */
  consumeShopKey(): number | null {
    const k = this.shopKey;
    this.shopKey = null;
    return k;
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
    // Bedwars : détruire un lit (touche maintenue).
    if (k.has('KeyF')) bits |= KEY.use;
    bits |= this.touchHeld;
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
