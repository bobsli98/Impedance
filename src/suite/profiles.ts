// The list of profiles of one tool (traces, vias or crosstalk): in memory while the page
// is open, written to the shared project storage shortly after each change.

import { loadProject, updateProject, ACTIVE_KEY, type ProfileKind, type ProfileOf } from './project';

export class ProfileBook<K extends ProfileKind> {
  items: ProfileOf<K>[];
  activeId: string;
  private timer = 0;

  constructor(readonly kind: K) {
    const p = loadProject();
    this.items = p[kind] as ProfileOf<K>[];
    this.activeId = p[ACTIVE_KEY[kind]];
    window.addEventListener('pagehide', () => this.flush());
  }

  get active(): ProfileOf<K> | undefined {
    return this.items.find((p) => p.id === this.activeId) ?? this.items[0];
  }

  add(p: ProfileOf<K>, after = this.activeId): void {
    const i = this.items.findIndex((x) => x.id === after);
    this.items.splice(i < 0 ? this.items.length : i + 1, 0, p);
    this.activeId = p.id;
    this.flush();
  }

  /** show this profile: it replaces the one with its id, or is added after the active one */
  put(p: ProfileOf<K>): void {
    const i = this.items.findIndex((x) => x.id === p.id);
    if (i < 0) return this.add(p);
    this.items[i] = p;
    this.activeId = p.id;
    this.flush();
  }

  remove(id: string): void {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0 || this.items.length <= 1) return;
    this.items.splice(i, 1);
    if (this.activeId === id) this.activeId = this.items[Math.max(0, i - 1)].id;
    this.flush();
  }

  rename(id: string, name: string): void {
    const p = this.items.find((x) => x.id === id);
    if (!p) return;
    p.name = name.trim().slice(0, 60);
    this.flush();
  }

  move(id: string, to: number): void {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0) return;
    const [p] = this.items.splice(i, 1);
    this.items.splice(Math.max(0, Math.min(this.items.length, to)), 0, p);
    this.flush();
  }

  setActive(id: string): void {
    if (!this.items.some((p) => p.id === id)) return;
    this.activeId = id;
    this.flush();
  }

  /** change the active profile (written a moment later) */
  updateActive(patch: Partial<ProfileOf<K>>): void {
    const a = this.active;
    if (!a) return;
    Object.assign(a, patch);
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.flush(), 300);
  }

  /** take the stored state again (after a project was loaded elsewhere) */
  reload(): void {
    const p = loadProject();
    this.items = p[this.kind] as ProfileOf<K>[];
    this.activeId = p[ACTIVE_KEY[this.kind]];
  }

  /**
   * The project was changed elsewhere (another tab, the project dialog). A
   * different list (a project was loaded) replaces this one: returns true.
   * Otherwise the report selection is taken, and results computed there are
   * taken where they fit the profile and this page has none as good.
   */
  syncFromStorage(fits: (p: ProfileOf<K>, key: string) => boolean): boolean {
    const p = loadProject();
    const list = p[this.kind] as ProfileOf<K>[];
    const ids = (l: { id: string }[]) => l.map((x) => x.id).join();
    if (ids(list) !== ids(this.items)) {
      this.items = list;
      this.activeId = p[ACTIVE_KEY[this.kind]];
      return true;
    }
    list.forEach((o, i) => {
      const mine = this.items[i];
      // the report selection is made in the project dialog only
      mine.report = o.report;
      const r = o.result;
      if (!r || !r.precise || !fits(mine, r.key)) return;
      if (mine.result && mine.result.precise && fits(mine, mine.result.key)) return;
      (mine as { result?: unknown }).result = r;
    });
    return false;
  }

  flush(): void {
    clearTimeout(this.timer);
    updateProject((p) => {
      (p[this.kind] as ProfileOf<K>[]) = this.items;
      p[ACTIVE_KEY[this.kind]] = this.activeId;
    });
  }
}
