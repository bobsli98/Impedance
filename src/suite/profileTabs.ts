// Tab strip of the profiles of one tool, above its view: switch, add
// (a copy of the current one), rename (double-click), duplicate, delete,
// and the project dialog with the export.

import { el, icon } from '../ui/dom';
import { tl } from '../i18n';

export interface TabItem {
  id: string;
  label: string;
  /** short value shown under the name, e.g. the computed impedance */
  sub: string;
  /** deviation from the target: ok, warn, bad, or none */
  status: '' | 'ok' | 'warn' | 'bad';
  title: string;
}

export interface TabActions {
  items: () => TabItem[];
  active: () => string;
  select: (id: string) => void;
  add: () => void;
  duplicate: (id: string) => void;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  openProject: () => void;
}

export class ProfileTabs {
  readonly root: HTMLElement;
  private strip: HTMLElement;
  private menu: HTMLElement;
  private menuFor = '';
  private editing = '';
  /** on a phone or tablet, the result of the profile while its strip is scrolled away */
  private float: HTMLElement;
  private away = false;

  constructor(private a: TabActions, what: string) {
    this.strip = el('div', { class: 'ptabs-strip', role: 'tablist', 'aria-label': what });
    const add = el('button', { type: 'button', class: 'ptab-add', title: tl('Neues Profil (Kopie des aktuellen)'), onclick: () => a.add() }, [
      '+',
      el('span', { class: 'ptab-add-label' }, [tl('Profil')]),
    ]);
    const proj = el('button', { type: 'button', class: 'btn ghost small ptab-proj', title: tl('Alle Profile, Bericht (PDF), CSV und Projektdatei'), onclick: () => a.openProject() }, [
      icon('download'),
      el('span', { class: 'btn-label' }, [tl('Profile & Export')]),
    ]);
    this.menu = el('div', { class: 'menu ptab-menu hidden' }, [
      el('button', { type: 'button', onclick: () => this.startRename(this.menuFor) }, [tl('Umbenennen')]),
      el('button', { type: 'button', onclick: () => a.duplicate(this.menuFor) }, [tl('Duplizieren')]),
      el('button', { type: 'button', class: 'danger', onclick: () => this.confirmRemove(this.menuFor) }, [tl('Löschen')]),
    ]);
    this.menu.addEventListener('click', () => this.hideMenu());
    document.addEventListener('click', (e) => {
      if (!this.menu.contains(e.target as Node)) this.hideMenu();
    });
    this.root = el('div', { class: 'ptabs' }, [el('span', { class: 'ptabs-label' }, [tl('Profile')]), this.strip, add, el('div', { class: 'tb-spacer' }), proj, this.menu]);
    this.float = el('button', { type: 'button', class: 'ptabs-float hidden', title: tl('Nach oben zum Ergebnis'), onclick: () => this.root.scrollIntoView({ behavior: 'smooth', block: 'start' }) });
    document.body.append(this.float);
    new IntersectionObserver(([e]) => {
      this.away = !e.isIntersecting && e.boundingClientRect.top < 0;
      this.float.classList.toggle('hidden', !this.away);
    }).observe(this.root);
  }

  render(): void {
    if (this.editing) return;
    const items = this.a.items();
    const active = this.a.active();
    // with one profile the strip stays quiet: who only calculates sees no tab bar
    this.root.classList.toggle('single', items.length <= 1);
    // profiles with the same name get a number, so the tabs stay apart
    const seen = new Map<string, number>();
    const shown = items.map((t) => {
      const n = (seen.get(t.label) ?? 0) + 1;
      seen.set(t.label, n);
      return n > 1 ? `${t.label} (${n})` : t.label;
    });
    this.strip.replaceChildren(
      ...items.map((t, i) => {
        const on = t.id === active;
        const more = el('button', { type: 'button', class: 'ptab-more', title: tl('Umbenennen, duplizieren, löschen') }, ['⋯']);
        more.addEventListener('click', (e) => {
          e.stopPropagation();
          this.showMenu(t.id, more, items.length);
        });
        const tab = el('div', { class: 'ptab' + (on ? ' on' : ''), role: 'tab', 'aria-selected': String(on), tabindex: '0', title: t.title }, [
          el('span', { class: 'ptab-dot ' + t.status }),
          el('span', { class: 'ptab-text' }, [el('span', { class: 'ptab-name' }, [shown[i]]), el('span', { class: 'ptab-sub' }, [t.sub])]),
          more,
        ]);
        tab.addEventListener('click', () => {
          if (t.id !== this.a.active()) this.a.select(t.id);
        });
        tab.addEventListener('dblclick', () => this.startRename(t.id));
        tab.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this.a.select(t.id);
          } else if (e.key === 'F2') this.startRename(t.id);
        });
        tab.dataset.id = t.id;
        return tab;
      }),
    );
    const cur = items.find((t) => t.id === active);
    this.float.replaceChildren(
      ...(cur ? [el('span', { class: 'ptab-dot ' + cur.status }), el('span', { class: 'ptabs-float-name' }, [shown[items.indexOf(cur)]]), el('span', { class: 'ptabs-float-sub' }, [cur.sub])] : []),
    );
    // bring the active tab into view within the strip only: scrollIntoView would also scroll the page
    const on = this.strip.querySelector<HTMLElement>('.ptab.on');
    if (on) {
      const l = on.offsetLeft - this.strip.offsetLeft, r = l + on.offsetWidth;
      // a tab wider than the strip shows its start (its name), not its end
      if (l < this.strip.scrollLeft || on.offsetWidth >= this.strip.clientWidth) this.strip.scrollLeft = l;
      else if (r > this.strip.scrollLeft + this.strip.clientWidth) this.strip.scrollLeft = r - this.strip.clientWidth;
    }
  }

  private showMenu(id: string, anchor: HTMLElement, count: number): void {
    this.menuFor = id;
    (this.menu.querySelector('.danger') as HTMLButtonElement).disabled = count <= 1;
    const r = anchor.getBoundingClientRect(), R = this.root.getBoundingClientRect();
    this.menu.style.left = `${r.left - R.left}px`;
    this.menu.style.top = `${r.bottom - R.top + 4}px`;
    this.menu.classList.remove('hidden');
  }

  private hideMenu(): void {
    this.menu.classList.add('hidden');
  }

  private startRename(id: string): void {
    const tab = this.strip.querySelector(`.ptab[data-id="${CSS.escape(id)}"]`);
    const item = this.a.items().find((t) => t.id === id);
    if (!tab || !item) return;
    this.editing = id;
    const nameEl = tab.querySelector('.ptab-name') as HTMLElement;
    const input = el('input', { type: 'text', class: 'ptab-input', value: item.label, maxlength: '60', placeholder: tl('leer: automatisch') }) as HTMLInputElement;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      this.editing = '';
      // the automatic name is kept automatic unless it was changed
      if (save && input.value.trim() !== item.label) this.a.rename(id, input.value);
      this.render();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
  }

  private confirmRemove(id: string): void {
    const item = this.a.items().find((t) => t.id === id);
    if (!item) return;
    if (confirm(tl`Profil „${item.label}“ löschen?`)) this.a.remove(id);
  }
}

/** status colour of a deviation from the target in percent */
export function devStatus(dev: number | null): TabItem['status'] {
  if (dev === null) return '';
  const a = Math.abs(dev);
  return a <= 2 ? 'ok' : a <= 10 ? 'warn' : 'bad';
}
