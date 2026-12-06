// State of the crosstalk page: the parameters of the shown profile with their
// link to a signal layer of the shared stackup (undoable as a whole), and the
// UI settings. Works like the trace tool's store.

import type { LengthUnit } from '../app/units';
import { loadStackup, type Stackup } from '../suite/stackup';
import { applyLink, diffOverrides, linkedValues, type LinkKey, type LinkedValues, type TraceLink, type XMetricKey } from '../suite/project';
import type { Params } from '../core/types';
import { DEFAULT_X, sanitizeX, xtalkLinkable } from './geometry';
import type { XParams } from './types';

export interface XState {
  params: XParams;
  link: TraceLink | null;
  overrides: LinkKey[];
}

export type XView = 'geometry' | 'emag' | 'potential';
export type XBottomTab = 'time' | 'freq' | 'sweep' | 'method';
export type XSweepKey = 'gap' | 'len' | 'rise' | 'h1' | 'w' | 'offset' | 'hs';
export type XPrecision = 'standard' | 'high' | 'max';

export interface XUI {
  level: 'simple' | 'expert';
  unit: LengthUnit;
  view: XView;
  /** field excitation (index into the field's modes) */
  mode: number;
  showLines: boolean;
  logScale: boolean;
  colormap: 'inferno' | 'viridis' | 'turbo' | 'magma' | 'plasma';
  precision: XPrecision;
  limitOn: boolean;
  /** crosstalk limit in percent */
  limit: number;
  metric: XMetricKey;
  bottomTab: XBottomTab;
  sweepKey: XSweepKey;
  /** waveforms in mV of the set swing instead of percent */
  mv: boolean;
}

export const DEFAULT_XUI: XUI = {
  level: 'simple',
  unit: 'mm',
  view: 'emag',
  mode: 0,
  showLines: true,
  logScale: true,
  colormap: 'inferno',
  precision: 'standard',
  limitOn: true,
  limit: 3,
  metric: 'max',
  bottomTab: 'time',
  sweepKey: 'gap',
  mv: false,
};

export const X_LEVELS: Record<XPrecision, [number, number]> = {
  standard: [3, 4],
  high: [4, 5],
  max: [5, 6],
};

const UI_ENUMS: Partial<Record<keyof XUI, readonly unknown[]>> = {
  level: ['simple', 'expert'],
  unit: ['mm', 'um', 'mil'],
  view: ['geometry', 'emag', 'potential'],
  colormap: ['inferno', 'viridis', 'turbo', 'magma', 'plasma'],
  precision: ['standard', 'high', 'max'],
  metric: ['next', 'fext', 'max'],
  bottomTab: ['time', 'freq', 'sweep', 'method'],
  sweepKey: ['gap', 'len', 'rise', 'h1', 'w', 'offset', 'hs'],
};

export function sanitizeXUI(raw: Partial<XUI>): XUI {
  const ui = { ...DEFAULT_XUI };
  for (const k of Object.keys(DEFAULT_XUI) as (keyof XUI)[]) {
    const v = raw?.[k];
    const allowed = UI_ENUMS[k];
    const ok = allowed ? allowed.includes(v) : typeof v === typeof DEFAULT_XUI[k] && (typeof v !== 'number' || isFinite(v));
    if (ok) (ui as unknown as Record<string, unknown>)[k] = v;
  }
  ui.limit = Math.min(100, Math.max(0.01, ui.limit));
  ui.mode = Math.max(0, Math.round(ui.mode));
  return ui;
}

type Listener = (what: { params: boolean; ui: boolean }) => void;

const TOPO_NAME: Record<string, string> = { microstrip: 'Microstrip', embedded: 'Embedded Microstrip', stripline: 'Stripline', broadside: 'Nachbarlage' };

export class XStore {
  params: XParams;
  ui: XUI;
  link: TraceLink | null = null;
  overrides: LinkKey[] = [];
  /** the shared stackup (read only here) */
  stack: Stackup = loadStackup();
  loadedFromHash = false;
  onNotice: (msg: string) => void = () => {};
  private listeners: Listener[] = [];
  private history: string[] = [];
  private future: string[] = [];
  private histories = new Map<string, { history: string[]; future: string[] }>();
  private histKey = '';
  private lastPush = 0;
  private dragging = false;
  private dragPushed = false;

  get interacting(): boolean {
    return this.dragging;
  }
  set interacting(v: boolean) {
    if (v && !this.dragging) this.dragPushed = false;
    this.dragging = v;
  }
  get canUndo(): boolean {
    return this.history.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  constructor() {
    this.params = sanitizeX(DEFAULT_X);
    this.ui = { ...DEFAULT_XUI };
    this.load();
  }

  subscribe(fn: Listener): void {
    this.listeners.push(fn);
  }

  private emit(params: boolean, ui: boolean): void {
    for (const l of this.listeners) l({ params, ui });
    this.persist();
  }

  private snap(): string {
    return JSON.stringify({ p: this.params, l: this.link, o: this.overrides });
  }

  /** the link's values with the overrides kept */
  private linked(p: XParams, link: TraceLink, overrides: LinkKey[]): { params: XParams; idx: number | null; error?: string } {
    const r = applyLink(p as Params, link, overrides, this.stack);
    return { ...r, params: sanitizeX(r.params) };
  }

  private restoreSnap(json: string): void {
    const o = JSON.parse(json);
    this.params = sanitizeX(o.p);
    this.link = o.l ?? null;
    this.overrides = o.o ?? [];
    // undo takes back edits, not stackup changes
    if (this.link) {
      const r = this.linked(this.params, this.link, this.overrides);
      if (!r.error) this.params = r.params;
    }
  }

  private pushHistory(before: string, force = false): void {
    const now = performance.now();
    const push = force || (this.dragging ? !this.dragPushed : now - this.lastPush > 600);
    if (!push) return;
    this.history.push(before);
    if (this.history.length > 200) this.history.shift();
    this.future = [];
    this.lastPush = now;
    if (this.dragging) this.dragPushed = true;
  }

  setParams(patch: Partial<XParams>, opts: { history?: boolean } = {}): void {
    const before = this.snap();
    const next = sanitizeX({ ...this.params, ...patch });
    let link = this.link, overrides = this.overrides;
    if (link && !xtalkLinkable(next)) {
      this.onNotice(`Verknüpfung mit ${link.name || 'der Lage'} gelöst: eine Nachbarlage wird mit eigenen Werten beschrieben`);
      link = null;
      overrides = [];
    } else if (link) {
      const lv = linkedValues(this.stack, link, next);
      if (!('error' in lv)) {
        if (next.topology !== lv.topology) {
          this.onNotice(`Verknüpfung mit ${this.stack.cu[lv.idx].name} gelöst: die Lage ergibt eine ${TOPO_NAME[lv.topology]}`);
          link = null;
          overrides = [];
        } else overrides = diffOverrides(next, lv.values);
      }
    }
    const prev = { p: this.params, l: this.link, o: this.overrides };
    this.params = next;
    this.link = link;
    this.overrides = overrides;
    if (this.snap() === before) {
      ({ p: this.params, l: this.link, o: this.overrides } = prev);
      return;
    }
    if (opts.history !== false) this.pushHistory(before, link !== prev.l);
    this.emit(true, false);
  }

  linkInfo(): (LinkedValues & { error?: undefined }) | { error: string } | null {
    if (!this.link) return null;
    return linkedValues(this.stack, this.link, this.params);
  }

  linkTo(layer: number): void {
    const s = this.stack;
    if (!s.cu[layer] || !xtalkLinkable(this.params)) return;
    const before = this.snap();
    const link: TraceLink = { id: s.cu[layer].id, layer, name: s.cu[layer].name };
    const r = this.linked(this.params, link, []);
    if (r.error) {
      this.onNotice(r.error);
      return;
    }
    this.params = r.params;
    this.link = link;
    this.overrides = [];
    this.pushHistory(before, true);
    this.emit(true, false);
  }

  unlink(): void {
    if (!this.link) return;
    const before = this.snap();
    this.link = null;
    this.overrides = [];
    this.pushHistory(before, true);
    this.emit(true, false);
  }

  resetOverrides(keys: LinkKey[] = this.overrides): void {
    if (!this.link || !keys.length) return;
    const before = this.snap();
    const overrides = this.overrides.filter((k) => !keys.includes(k));
    const r = this.linked(this.params, this.link, overrides);
    if (r.error) return;
    this.params = r.params;
    this.overrides = overrides;
    if (this.snap() === before) return;
    this.pushHistory(before, true);
    this.emit(true, false);
  }

  /** The shared stackup changed (here or in another tool): linked values follow. */
  refreshStack(s: Stackup): void {
    this.stack = s;
    if (!this.link) {
      this.emit(false, true);
      return;
    }
    const before = this.snap();
    const r = this.linked(this.params, this.link, this.overrides);
    if (!r.error) {
      this.params = r.params;
      if (r.idx !== null) this.link = { id: s.cu[r.idx].id, layer: r.idx, name: s.cu[r.idx].name };
    }
    this.emit(this.snap() !== before, true);
  }

  /** back to the defaults, without the link (one undo step) */
  reset(): void {
    const before = this.snap();
    this.params = sanitizeX(DEFAULT_X);
    this.link = null;
    this.overrides = [];
    if (this.snap() === before) return;
    this.pushHistory(before, true);
    this.emit(true, false);
  }

  /** Show a profile; each profile keeps its own undo history while the page is open. */
  loadState(st: XState, key: string): void {
    if (this.histKey) this.histories.set(this.histKey, { history: this.history, future: this.future });
    const h = this.histories.get(key) ?? { history: [], future: [] };
    this.history = h.history;
    this.future = h.future;
    this.histKey = key;
    this.params = sanitizeX({ ...DEFAULT_X, ...st.params });
    this.link = xtalkLinkable(this.params) ? st.link : null;
    this.overrides = this.link ? st.overrides : [];
    if (this.link) {
      const r = this.linked(this.params, this.link, this.overrides);
      if (!r.error) this.params = r.params;
      if (r.idx !== null) this.link = { id: this.stack.cu[r.idx].id, layer: r.idx, name: this.stack.cu[r.idx].name };
    }
    this.lastPush = 0;
    this.emit(true, false);
  }

  bindHistory(key: string): void {
    if (this.histKey) this.histories.set(this.histKey, { history: this.history, future: this.future });
    this.history = [];
    this.future = [];
    this.histKey = key;
    this.emit(false, true);
  }

  get state(): XState {
    return { params: { ...this.params }, link: this.link ? { ...this.link } : null, overrides: [...this.overrides] };
  }

  setUI(patch: Partial<XUI>): void {
    this.ui = sanitizeXUI({ ...this.ui, ...patch });
    this.emit(false, true);
  }

  undo(): void {
    const prev = this.history.pop();
    if (!prev) return;
    this.future.push(this.snap());
    this.restoreSnap(prev);
    this.emit(true, false);
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.history.push(this.snap());
    this.restoreSnap(next);
    this.emit(true, false);
  }

  shareURL(): string {
    const u = new URL(location.href);
    u.hash = 'x=' + encode({ v: 1, u: this.ui.unit, p: this.params });
    return u.toString();
  }

  private timer = 0;
  private persist(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      try {
        history.replaceState(null, '', '#x=' + encode({ v: 1, u: this.ui.unit, p: this.params }));
        localStorage.setItem('xtalk-ui', JSON.stringify(this.ui));
        localStorage.setItem('xtalk-params', JSON.stringify(this.params));
      } catch {
        /* ignore */
      }
    }, 250);
  }

  private load(): void {
    let raw: unknown = DEFAULT_X;
    try {
      const ui = localStorage.getItem('xtalk-ui');
      if (ui) this.ui = sanitizeXUI(JSON.parse(ui));
      else {
        // first visit: level and unit as in the trace tool
        const t = JSON.parse(localStorage.getItem('impedance-ui') ?? '{}');
        this.ui = sanitizeXUI({ ...this.ui, level: t.level, unit: t.unit });
      }
      const ps = localStorage.getItem('xtalk-params');
      if (ps) raw = { ...DEFAULT_X, ...JSON.parse(ps) };
    } catch {
      /* ignore */
    }
    const m = location.hash.match(/x=([^&]+)/);
    if (m) {
      const st = decode(m[1]);
      if (st?.p) {
        raw = { ...DEFAULT_X, ...st.p };
        if (st.u && ['mm', 'um', 'mil'].includes(st.u)) this.ui.unit = st.u;
        this.loadedFromHash = true;
      }
    }
    this.params = sanitizeX(raw);
  }

  importJSON(text: string): void {
    const o = JSON.parse(text);
    this.setParams(sanitizeX({ ...DEFAULT_X, ...(o.params ?? o) }));
  }
}

function encode(o: unknown): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(s: string): { p?: Partial<XParams>; u?: LengthUnit } | null {
  try {
    const o = JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))));
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}
