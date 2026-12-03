/** Petit utilitaire de création d'éléments DOM (texte toujours échappé). */
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | ((e: Event) => void) | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export class Toasts {
  private readonly el: HTMLDivElement;
  constructor(root: HTMLElement) {
    this.el = h('div', { class: 'toasts' });
    root.append(this.el);
  }

  show(message: string, kind: 'info' | 'error' | 'ok' = 'info', ms = 3500): void {
    const t = h('div', { class: `toast ${kind}`, role: 'status' }, message);
    this.el.append(t);
    setTimeout(() => t.remove(), ms);
    while (this.el.children.length > 4) this.el.firstElementChild?.remove();
  }
}
