import type { Params } from '../core/types';
import type { LengthUnit } from './units';
import { DEFAULT_PARAMS } from './defaults';
import { sanitize } from './paramDefs';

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
};

export const PRECISION_LEVELS: Record<Precision, [number, number]> = {
  standard: [3, 4],
  high: [4, 5],
  max: [5, 6],
};

type Listener = (what: { params: boolean; ui: boolean }) => void;

const UI_PERSIST: (keyof UIState)[] = ['level', 'unit', 'view', 'showLines', 'showContours', 'showMesh', 'showDims', 'logScale', 'colormap', 'precision', 'targetOn', 'target', 'targetDiff', 'animate', 'lineDensity', 'autoPrecise', 'lens'];

export class Store {
  params: Params;
  ui: UIState;
  private listeners: Listener[] = [];
  private history: string[] = [];
  private future: string[] = [];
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

  setParams(patch: Partial<Params>, opts: { history?: boolean } = {}): void {
    const before = JSON.stringify(this.params);
    const next = { ...this.params, ...patch };
    sanitize(next);
    if (JSON.stringify(next) === before) return;
    const now = performance.now();
    // typing/nudging in quick succession is merged; a drag is a single step
    const push = this.dragging ? !this.dragPushed : now - this.lastHistoryPush > 600;
    if (opts.history !== false && push) {
      this.history.push(before);
      if (this.history.length > 200) this.history.shift();
      this.future = [];
      this.lastHistoryPush = now;
      if (this.dragging) this.dragPushed = true;
    }
    this.params = next;
    this.emit(true, false);
  }

  setUI(patch: Partial<UIState>): void {
    this.ui = { ...this.ui, ...patch };
    this.emit(false, true);
  }

  undo(): void {
    const prev = this.history.pop();
    if (!prev) return;
    this.future.push(JSON.stringify(this.params));
    this.params = JSON.parse(prev);
    this.emit(true, false);
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.history.push(JSON.stringify(this.params));
    this.params = JSON.parse(next);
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
