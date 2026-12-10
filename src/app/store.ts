import type { Params } from '../core/types';
import type { LengthUnit } from './units';
import { DEFAULT_PARAMS } from './defaults';
import { sanitize } from './paramDefs';
import { loadStackup, type Stackup } from '../suite/stackup';
import { applyLink, followLink, linkedValues, makeLink, relink, type LinkKey, type LinkedValues, type TraceLink } from '../suite/project';
import { tl } from '../i18n';

/** the editable state of one profile (undoable as a whole) */
export interface TraceState {
  params: Params;
  link: TraceLink | null;
  overrides: LinkKey[];
}

export type ViewMode = 'geometry' | 'emag' | 'potential' | 'energy';
export type Colormap = 'inferno' | 'viridis' | 'turbo' | 'magma' | 'plasma';
export type Precision = 'standard' | 'high' | 'max';
/** simple: the essentials only; expert: every setting and analysis */
export type Level = 'simple' | 'expert';

export interface UIState {
  level: Level;
  unit: LengthUnit;
  view: ViewMode;
  mode: number;
  showLines: boolean;
  showContours: boolean;
  showMesh: boolean;
  showDims: boolean;
  logScale: boolean;
  animate: boolean;
  colormap: Colormap;
  precision: Precision;
  targetOn: boolean;
  target: number;
  targetDiff: number;
  bottomTab: 'sweep' | 'tol' | 'formulas';
  lineDensity: number;
  /** run the precise solver automatically after every change */
  autoPrecise: boolean;
  /** detail lens on the trace flank */
  lens: 'auto' | 'on' | 'off';
  /** hatched plane: position of the cut across the line in the unit cell (0 … 1) */
  hatchCut: number;
}

export const DEFAULT_UI: UIState = {
  level: 'simple',
  unit: 'mm',
  view: 'emag',
  mode: 0,
  showLines: true,
  showContours: false,
  showMesh: false,
  showDims: true,
  logScale: true,
  animate: false,
  colormap: 'inferno',
  precision: 'standard',
  targetOn: true,
  target: 50,
  targetDiff: 100,
  bottomTab: 'sweep',
  lineDensity: 1,
  autoPrecise: false,
  lens: 'auto',
  hatchCut: 0.5,
};

export const PRECISION_LEVELS: Record<Precision, [number, number]> = {
  standard: [3, 4],
  high: [4, 5],
  max: [5, 6],
};

type Listener = (what: { params: boolean; ui: boolean }) => void;

const UI_PERSIST: (keyof UIState)[] = ['level', 'unit', 'view', 'showLines', 'showContours', 'showMesh', 'showDims', 'logScale', 'colormap', 'precision', 'targetOn', 'target', 'targetDiff', 'animate', 'lineDensity', 'autoPrecise', 'lens'];

const TOPO_NAME = { microstrip: 'Microstrip', embedded: 'Embedded Microstrip', stripline: 'Stripline', broadside: tl('Broadside-Stripline') } as const;

export class Store {
  params: Params;
  ui: UIState;
  /** the signal layer of the shared stackup the trace follows, if any */
  link: TraceLink | null = null;
  /** linked values changed here (they stay local, the stackup is not touched) */
  overrides: LinkKey[] = [];
  /** the shared stackup (read only here) */
  stack: Stackup = loadStackup();
  /** the parameters came from a shared link */
  loadedFromHash = false;
  /** a message for the user, e.g. when a link was released */
  onNotice: (msg: string) => void = () => {};
  private listeners: Listener[] = [];
  private history: string[] = [];
  private future: string[] = [];
  private histories = new Map<string, { history: string[]; future: string[] }>();
  private histKey = '';
  private lastHistoryPush = 0;
  private dragging = false;
  private dragPushed = false;

  /** true while the user drags a slider or handle; a whole drag is one undo step */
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
    this.params = { ...DEFAULT_PARAMS };
    this.ui = { ...DEFAULT_UI };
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

  private restoreSnap(json: string): void {
    const o = JSON.parse(json);
    // older entries hold the parameters only
    if (o && o.p) {
      this.params = o.p;
      this.link = o.l ?? null;
      this.overrides = o.o ?? [];
    } else this.params = o;
    // undo takes back edits, not stackup changes: linked values stay current
    if (this.link) {
      const r = applyLink(this.params, this.link, this.overrides, this.stack);
      if (!r.error) {
        sanitize(r.params);
        this.params = r.params;
      }
    }
  }

  private pushHistory(before: string, force = false): void {
    const now = performance.now();
    // typing/nudging in quick succession is merged; a drag is a single step
    const push = force || (this.dragging ? !this.dragPushed : now - this.lastHistoryPush > 600);
    if (!push) return;
    this.history.push(before);
    if (this.history.length > 200) this.history.shift();
    this.future = [];
    this.lastHistoryPush = now;
    if (this.dragging) this.dragPushed = true;
  }

  setParams(patch: Partial<Params>, opts: { history?: boolean } = {}): void {
    const before = this.snap();
    const next = { ...this.params, ...patch };
    sanitize(next);
    // another line type takes the layers it needs or releases the link
    const f = followLink(this.stack, this.link, this.overrides, this.params.topology, next, TOPO_NAME);
    const link = f.link;
    sanitize(f.params);
    const prev = { p: this.params, l: this.link, o: this.overrides };
    this.params = f.params;
    this.link = link;
    this.overrides = f.overrides;
    if (f.notice) this.onNotice(f.notice);
    if (this.snap() === before) {
      ({ p: this.params, l: this.link, o: this.overrides } = prev);
      return;
    }
    if (opts.history !== false) this.pushHistory(before, link !== prev.l);
    this.emit(true, false);
  }

  // ----- link to a layer of the shared stackup
  /** what the link currently provides (null without a link) */
  linkInfo(): (LinkedValues & { error?: undefined }) | { error: string } | null {
    if (!this.link) return null;
    return linkedValues(this.stack, this.link, this.params);
  }

  /** link to one layer, or to two neighbouring layers (broadside: trace 1 on `layer`, trace 2 on `pair`); rigid-flex: in zone `zone` */
  linkTo(layer: number, pair?: number, zone?: string): void {
    const s = this.stack;
    if (!s.cu[layer] || (pair !== undefined && !s.cu[pair])) return;
    const before = this.snap();
    const link = makeLink(s, layer, pair, zone);
    const topology = pair !== undefined ? 'broadside' : this.params.topology;
    const r = applyLink({ ...this.params, topology, diff: topology === 'broadside' ? true : this.params.diff }, link, [], s);
    if (r.error) {
      this.onNotice(r.error);
      return;
    }
    sanitize(r.params);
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

  /** back to the stackup's value for one key (or all) */
  resetOverrides(keys: LinkKey[] = this.overrides): void {
    if (!this.link || !keys.length) return;
    const before = this.snap();
    const overrides = this.overrides.filter((k) => !keys.includes(k));
    const r = applyLink(this.params, this.link, overrides, this.stack);
    if (r.error) return;
    sanitize(r.params);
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
    const r = applyLink(this.params, this.link, this.overrides, s);
    if (!r.error) {
      sanitize(r.params);
      this.params = r.params;
      // the layer moved or was renamed: show where it is now
      this.link = relink(s, this.link, r);
    }
    this.emit(this.snap() !== before, true);
  }

  /**
   * Load the state of a profile. Each profile keeps its own undo history
   * while the page is open (`key` names it).
   */
  loadState(st: TraceState, key: string): void {
    if (this.histKey) this.histories.set(this.histKey, { history: this.history, future: this.future });
    const h = this.histories.get(key) ?? { history: [], future: [] };
    this.history = h.history;
    this.future = h.future;
    this.histKey = key;
    const p = { ...DEFAULT_PARAMS, ...st.params };
    sanitize(p);
    this.params = p;
    this.link = st.link;
    this.overrides = st.overrides;
    if (this.link) {
      const r = applyLink(this.params, this.link, this.overrides, this.stack);
      if (!r.error) {
        sanitize(r.params);
        this.params = r.params;
      }
      this.link = relink(this.stack, this.link, r);
    }
    this.lastHistoryPush = 0;
    this.emit(true, false);
  }

  /** start a fresh undo history for a profile that was just created */
  bindHistory(key: string): void {
    if (this.histKey) this.histories.set(this.histKey, { history: this.history, future: this.future });
    this.history = [];
    this.future = [];
    this.histKey = key;
    this.emit(false, true);
  }

  get state(): TraceState {
    return { params: { ...this.params }, link: this.link ? { ...this.link } : null, overrides: [...this.overrides] };
  }

  setUI(patch: Partial<UIState>): void {
    this.ui = { ...this.ui, ...patch };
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

  // ----- persistence: URL hash (params + unit) and localStorage (ui)
  shareURL(): string {
    const u = new URL(location.href);
    u.hash = 'p=' + encodeState(this.params, this.ui.unit);
    return u.toString();
  }

  private persistTimer = 0;
  private persist(): void {
    clearTimeout(this.persistTimer);
    this.persistTimer = window.setTimeout(() => {
      try {
        history.replaceState(null, '', '#p=' + encodeState(this.params, this.ui.unit));
        const ui: Partial<UIState> = {};
        for (const k of UI_PERSIST) (ui as Record<string, unknown>)[k] = this.ui[k];
        localStorage.setItem('impedance-ui', JSON.stringify(ui));
        localStorage.setItem('impedance-params', JSON.stringify(this.params));
      } catch {
        /* ignore */
      }
    }, 250);
  }

  private load(): void {
    try {
      const ui = localStorage.getItem('impedance-ui');
      if (ui) this.ui = { ...this.ui, ...JSON.parse(ui) };
      const ps = localStorage.getItem('impedance-params');
      if (ps) this.params = { ...this.params, ...JSON.parse(ps) };
    } catch {
      /* ignore */
    }
    const m = location.hash.match(/p=([^&]+)/);
    if (m) {
      const st = decodeState(m[1]);
      if (st) {
        this.params = { ...DEFAULT_PARAMS, ...st.params };
        if (st.unit) this.ui.unit = st.unit;
        this.loadedFromHash = true;
      }
    }
    sanitize(this.params);
    this.ui = sanitizeUI(this.ui);
  }

  importJSON(text: string): void {
    const o = JSON.parse(text);
    const p = o.params ?? o;
    this.setParams({ ...DEFAULT_PARAMS, ...p });
  }
}

function encodeState(p: Params, unit: LengthUnit): string {
  const json = JSON.stringify({ v: 1, u: unit, p });
  return btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const UI_ENUMS: Partial<Record<keyof UIState, readonly unknown[]>> = {
  level: ['simple', 'expert'],
  unit: ['mm', 'um', 'mil'],
  view: ['geometry', 'emag', 'potential', 'energy'],
  colormap: ['inferno', 'viridis', 'turbo', 'magma', 'plasma'],
  precision: ['standard', 'high', 'max'],
  bottomTab: ['sweep', 'tol', 'formulas'],
  lens: ['auto', 'on', 'off'],
};

/** Stored UI state may come from an older version or a foreign link: keep only well-typed values. */
export function sanitizeUI(raw: Partial<UIState>): UIState {
  const ui = { ...DEFAULT_UI };
  for (const k of Object.keys(DEFAULT_UI) as (keyof UIState)[]) {
    const v = raw[k];
    const allowed = UI_ENUMS[k];
    const ok = allowed ? allowed.includes(v) : typeof v === typeof DEFAULT_UI[k] && (typeof v !== 'number' || isFinite(v));
    if (ok) (ui as Record<string, unknown>)[k] = v;
  }
  return ui;
}

function decodeState(s: string): { params: Partial<Params>; unit?: LengthUnit } | null {
  try {
    const b = s.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(escape(atob(b)));
    const o = JSON.parse(json);
    return { params: o.p, unit: o.u };
  } catch {
    return null;
  }
}
