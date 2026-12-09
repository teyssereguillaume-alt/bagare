/**
 * Bedwars : boutique du marchand. S'ouvre à côté du marchand de sa base
 * (touche F, ou bouton 🛒 sur téléphone). Au clavier, les touches 1 à 9
 * puis 0 achètent ; au doigt, on touche l'article. Le serveur valide chaque achat.
 */
import { ECONOMY, SHOP_ITEMS, type ShopItem } from '@shared/constants/bedwars';
import { BLOCK } from '@shared/sim/blocks';
import { MAX_HEALTH } from '@shared/constants/game';
import { WEAPONS } from '@shared/constants/weapons';
import { h } from './dom';

/** Ce que possède le joueur (pour griser les articles inutiles ou trop chers). */
export interface ShopStock {
  coins: number;
  owned: number;
  armor: number;
  grenades: number;
  hp: number;
  /** Une réserve de munitions (d'une arme possédée) n'est pas pleine. */
  ammoMissing: boolean;
  /** Blocs en réserve : [laine, pierre]. */
  blocks: [number, number];
}

/** Raison pour laquelle un article ne peut pas être acheté (null : achetable). */
export function shopBlock(item: ShopItem, s: ShopStock): string | null {
  if (item.weapon >= 0 && (s.owned & (1 << item.weapon)) !== 0) return 'POSSÉDÉ';
  if (item.id === 'armor' && s.armor >= ECONOMY.armorMax) return 'MAX';
  if (item.id === 'grenade' && s.grenades >= ECONOMY.grenadeMax) return 'MAX';
  if (item.id === 'heal' && s.hp >= MAX_HEALTH) return 'PLEIN';
  if (item.id === 'ammo' && !s.ammoMissing) return 'PLEIN';
  if (item.blocks && s.blocks[item.blocks[0]]! >= BLOCK.carry[item.blocks[0]]!) return 'PLEIN';
  if (s.coins < item.price) return 'TROP CHER';
  return null;
}

export class ShopPanel {
  readonly el: HTMLDivElement;
  private readonly coinsEl: HTMLSpanElement;
  private readonly rows: HTMLButtonElement[] = [];
  private readonly states: HTMLSpanElement[] = [];
  private readonly hint: HTMLParagraphElement;
  private key = '';
  /** Article touché ou cliqué (le jeu l'achète). */
  onPick: ((index: number) => void) | null = null;
  onClose: (() => void) | null = null;

  constructor() {
    this.coinsEl = h('span', { class: 'shop-coins' }, '0');
    const close = h('button', { class: 'shop-close', type: 'button', 'aria-label': 'Fermer la boutique' }, '✕') as HTMLButtonElement;
    close.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onClose?.();
    });
    const list = h('div', { class: 'shop-list' });
    SHOP_ITEMS.forEach((item, i) => {
      const state = h('span', { class: 'shop-state' });
      const row = h(
        'button',
        { class: 'shop-item', type: 'button', 'data-item': item.id },
        h('kbd', {}, String((i + 1) % 10)),
        h('span', { class: 'shop-icon' }, item.icon),
        h('span', { class: 'shop-text' }, h('span', { class: 'shop-name' }, item.weapon >= 0 ? WEAPONS[item.weapon]!.name : item.name.toUpperCase()), h('span', { class: 'shop-desc' }, item.desc)),
        h('span', { class: 'shop-price' }, `🪙 ${item.price}`),
        state,
      ) as HTMLButtonElement;
      row.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onPick?.(i);
      });
      this.rows.push(row);
      this.states.push(state);
      list.append(row);
    });
    this.hint = h('p', { class: 'shop-hint' });
    this.el = h(
      'div',
      { class: 'shop hidden', role: 'dialog', 'aria-label': 'Boutique du marchand' },
      h('div', { class: 'shop-head' }, h('span', { class: 'shop-title' }, '🛒 MARCHAND'), h('span', { class: 'shop-wallet' }, '🪙 ', this.coinsEl), close),
      list,
      this.hint,
    );
  }

  get isOpen(): boolean {
    return !this.el.classList.contains('hidden');
  }

  show(touch: boolean): void {
    this.hint.textContent = touch
      ? 'Touche un article pour l’acheter. Tes achats sont perdus à ta mort ; tes pièces restent.'
      : 'Touches 1 à 8 : acheter • F : fermer. Tes achats sont perdus à ta mort ; tes pièces restent.';
    this.el.classList.remove('hidden');
    this.key = '';
  }

  hide(): void {
    this.el.classList.add('hidden');
  }

  update(s: ShopStock): void {
    const key = `${s.coins}|${s.owned}|${s.armor}|${s.grenades}|${s.hp}|${s.ammoMissing}`;
    if (key === this.key) return;
    this.key = key;
    this.coinsEl.textContent = String(s.coins);
    SHOP_ITEMS.forEach((item, i) => {
      const block = shopBlock(item, s);
      this.rows[i]!.classList.toggle('blocked', block !== null);
      this.rows[i]!.classList.toggle('poor', block === 'TROP CHER');
      this.states[i]!.textContent = block ?? '';
    });
  }

  /** Petit effet sur une ligne après un achat (réussi ou refusé). */
  flash(index: number, ok: boolean): void {
    const row = this.rows[index];
    if (!row) return;
    row.classList.remove('bought', 'refused');
    void row.offsetWidth;
    row.classList.add(ok ? 'bought' : 'refused');
  }
}
