/** Menu pause (Échap) : la partie continue côté serveur pendant la pause. */
import { h } from './dom';

export interface PauseActions {
  resume(): void;
  settings(): void;
  quit(): void;
  click(): void;
}

export class PauseMenu {
  readonly el: HTMLDivElement;

  constructor(actions: PauseActions) {
    const b = (label: string, cls: string, fn: () => void) => {
      const btn = h('button', { class: `btn ${cls}` }, label);
      btn.addEventListener('click', () => {
        actions.click();
        fn();
      });
      return btn;
    };
    this.el = h(
      'div',
      { class: 'overlay hidden' },
      h(
        'div',
        { class: 'panel dialog' },
        h('h2', {}, 'PAUSE'),
        h('p', { class: 'muted' }, 'Attention : la partie continue pendant la pause !'),
        h('div', { class: 'row center', style: 'flex-direction:column' }, b('REPRENDRE', 'green big', actions.resume), b('PARAMÈTRES', 'teal', actions.settings), b('QUITTER LA PARTIE', 'pink', actions.quit)),
      ),
    );
  }

  show(): void {
    this.el.classList.remove('hidden');
  }

  hide(): void {
    this.el.classList.add('hidden');
  }

  get visible(): boolean {
    return !this.el.classList.contains('hidden');
  }
}
