// State of the via page: via parameters + the shared stackup (both undoable,
// both in the share link) and the UI settings.

import type { LengthUnit } from '../app/units';
import { loadStackup, saveStackup, sanitizeStackup, signalLayers, type Stackup } from '../suite/stackup';
import { DEFAULT_VIA } from './defaults';
import type { ViaParams } from './types';

export type ViaView = 'side' | 'top';
export type ViaField = 'geometry' | 'emag' | 'potential';
export type ViaPrecision = 'standard' | 'high' | 'max';
export type ViaBottomTab = 'sparam' | 'tdr' | 'method';
export type SliceKind = 'gap' | 'plane';

export interface ViaUI {
  level: 'simple' | 'expert';
  unit: LengthUnit;
  view: ViaView;
  field: ViaField;
  slice: SliceKind;
  colormap: 'inferno' | 'viridis' | 'turbo' | 'magma' | 'plasma';
  logScale: boolean;
  precision: ViaPrecision;
  targetOn: boolean;
  target: number;
  targetDiff: number;
  targetKey: 'antipad' | 'pad' | 'gndDist' | 'drill' | 'pitch';
  bottomTab: ViaBottomTab;
}

export const DEFAULT_VIA_UI: ViaUI = {
  level: 'simple',
  unit: 'mm',
  view: 'side',
  field: 'emag',
  slice: 'gap',
  colormap: 'inferno',
  logScale: true,
  precision: 'standard',
  targetOn: true,
  target: 50,
  targetDiff: 100,
  targetKey: 'antipad',
  bottomTab: 'sparam',
};

export const VIA_LEVELS: Record<ViaPrecision, number[]> = {
  standard: [2, 3],
  high: [3, 4],
  max: [4, 5],
};

const UI_ENUMS: Partial<Record<keyof ViaUI, readonly unknown[]>> = {
  level: ['simple', 'expert'],
  unit: ['mm', 'um', 'mil'],
  view: ['side', 'top'],
  field: ['geometry', 'emag', 'potential'],
  slice: ['gap', 'plane'],
  colormap: ['inferno', 'viridis', 'turbo', 'magma', 'plasma'],
  precision: ['standard', 'high', 'max'],
  targetKey: ['antipad', 'pad', 'gndDist', 'drill', 'pitch'],
  bottomTab: ['sparam', 'tdr', 'method'],
};

export function sanitizeViaUI(raw: Partial<ViaUI>): ViaUI {
  const ui = { ...DEFAULT_VIA_UI };
  for (const k of Object.keys(DEFAULT_VIA_UI) as (keyof ViaUI)[]) {
    const v = raw?.[k];
    const allowed = UI_ENUMS[k];
    const ok = allowed ? allowed.includes(v) : typeof v === typeof DEFAULT_VIA_UI[k] && (typeof v !== 'number' || isFinite(v));
    if (ok) (ui as Record<string, unknown>)[k] = v;
  }
  return ui;
}

const LIMITS: Partial<Record<keyof ViaParams, [number, number]>> = {
  drill: [0.02, 3],
  pad: [0.03, 5],
  antipad: [0.04, 8],
  pitch: [0.1, 10],
  gnd: [0, 8],
  gndDist: [0.1, 10],
  gndDrill: [0.02, 3],
  stubRest: [0, 2],
  bdDia: [0.05, 4],
  zRef: [1, 500],
  zRefDiff: [2, 1000],
  fEval: [0.01, 200],
  fMax: [1, 200],
  rise: [1, 500],
};

/** Repair via parameters (types, ranges) and make the layer choice consistent with the stackup. */
export function sanitizeVia(raw: Partial<ViaParams>, s: Stackup): ViaParams {
  const p = { ...DEFAULT_VIA } as ViaParams;
  for (const k of Object.keys(DEFAULT_VIA) as (keyof ViaParams)[]) {
    const v = raw?.[k];
    const d = DEFAULT_VIA[k];
    if (typeof d === 'number') {
      const x = typeof v === 'number' ? v : Number(v);
      if (v !== undefined && isFinite(x)) {
        const lim = LIMITS[k];
        (p as unknown as Record<string, unknown>)[k] = lim ? Math.min(lim[1], Math.max(lim[0], x)) : x;
      }
    } else if (typeof d === 'boolean') {
      if (typeof v === 'boolean') (p as unknown as Record<string, unknown>)[k] = v;
    } else if (typeof v === 'string') (p as unknown as Record<string, unknown>)[k] = v;
  }
  if (!['through', 'blind', 'micro'].includes(p.kind)) p.kind = 'through';
  if (!['round', 'oval'].includes(p.antipadShape)) p.antipadShape = 'oval';
  p.gnd = Math.round(p.gnd);
  const n = s.cu.length;
  const idx = (v: number) => Math.max(0, Math.min(n - 1, Math.round(v)));
  p.from = idx(p.from);
  p.to = idx(p.to);
  if (p.kind === 'through') {
    p.from = 0;
    p.to = n - 1;
  }
  if (p.to <= p.from) p.to = Math.min(n - 1, p.from + 1);
  if (p.to <= p.from) p.from = Math.max(0, p.to - 1);
  // entry/exit must be signal layers inside the span
  const sig = signalLayers(s).filter((i) => i >= p.from && i <= p.to);
  const near = (v: number, avoid?: number) => {
    const c = sig.filter((i) => i !== avoid);
    if (!c.length) return idx(v);
    return c.reduce((b, i) => (Math.abs(i - v) < Math.abs(b - v) ? i : b), c[0]);
  };
  p.entry = near(idx(p.entry));
  p.exit = near(idx(p.exit), p.entry);
  return p;
}

type Listener = (what: { params: boolean; ui: boolean }) => void;

interface Snapshot {
  p: ViaParams;
  s: Stackup;
}

export class ViaStore {
  params: ViaParams;
  stack: Stackup;
  ui: ViaUI;
  private listeners: Listener[] = [];
  private history: string[] = [];
  private future: string[] = [];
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
    this.stack = loadStackup();
    this.params = sanitizeVia(DEFAULT_VIA, this.stack);
    this.ui = { ...DEFAULT_VIA_UI };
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
    return JSON.stringify({ p: this.params, s: this.stack } as Snapshot);
  }

  private pushHistory(before: string): void {
    const now = performance.now();
    const push = this.dragging ? !this.dragPushed : now - this.lastPush > 600;
    if (!push) return;
    this.history.push(before);
    if (this.history.length > 200) this.history.shift();
    this.future = [];
    this.lastPush = now;
    if (this.dragging) this.dragPushed = true;
  }

  setParams(patch: Partial<ViaParams>): void {
    const before = this.snap();
    const next = sanitizeVia({ ...this.params, ...patch }, this.stack);
    if (JSON.stringify(next) === JSON.stringify(this.params)) return;
    this.pushHistory(before);
    this.params = next;
    this.emit(true, false);
  }

  setStack(stack: Stackup, patch: Partial<ViaParams> = {}): void {
    const before = this.snap();
    const s = sanitizeStackup(stack);
    const next = sanitizeVia({ ...this.params, ...patch }, s);
    if (JSON.stringify(s) === JSON.stringify(this.stack) && JSON.stringify(next) === JSON.stringify(this.params)) return;
    this.lastPush = 0;
    this.pushHistory(before);
    this.stack = s;
    this.params = next;
    saveStackup(s);
    this.emit(true, false);
  }

  setUI(patch: Partial<ViaUI>): void {
    this.ui = sanitizeViaUI({ ...this.ui, ...patch });
    this.emit(false, true);
  }

  private restore(json: string): void {
    const o = JSON.parse(json) as Snapshot;
    this.stack = sanitizeStackup(o.s);
    this.params = sanitizeVia(o.p, this.stack);
    saveStackup(this.stack);
  }

  undo(): void {
    const prev = this.history.pop();
    if (!prev) return;
    this.future.push(this.snap());
    this.restore(prev);
    this.emit(true, false);
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.history.push(this.snap());
    this.restore(next);
    this.emit(true, false);
  }

  shareURL(): string {
    const u = new URL(location.href);
    u.hash = 'v=' + encode({ v: 1, u: this.ui.unit, p: this.params, s: this.stack });
    return u.toString();
  }

  private timer = 0;
  private persist(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      try {
        history.replaceState(null, '', '#v=' + encode({ v: 1, u: this.ui.unit, p: this.params, s: this.stack }));
        localStorage.setItem('via-ui', JSON.stringify(this.ui));
        localStorage.setItem('via-params', JSON.stringify(this.params));
      } catch {
        /* ignore */
      }
    }, 250);
  }

  private load(): void {
    let raw: Partial<ViaParams> = DEFAULT_VIA;
    try {
      const ui = localStorage.getItem('via-ui');
      if (ui) this.ui = sanitizeViaUI(JSON.parse(ui));
      else {
        // first visit: take level and unit from the trace tool
        const t = JSON.parse(localStorage.getItem('impedance-ui') ?? '{}');
        this.ui = sanitizeViaUI({ ...this.ui, level: t.level, unit: t.unit });
      }
      const ps = localStorage.getItem('via-params');
      if (ps) raw = { ...DEFAULT_VIA, ...JSON.parse(ps) };
    } catch {
      /* ignore */
    }
    const m = location.hash.match(/v=([^&]+)/);
    if (m) {
      const st = decode(m[1]);
      if (st) {
        if (st.s) this.stack = sanitizeStackup(st.s);
        if (st.p) raw = { ...DEFAULT_VIA, ...st.p };
        if (st.u && ['mm', 'um', 'mil'].includes(st.u)) this.ui.unit = st.u;
      }
    }
    this.params = sanitizeVia(raw, this.stack);
  }

  importJSON(text: string): void {
    const o = JSON.parse(text);
    const s = o.stackup ? sanitizeStackup(o.stackup) : this.stack;
    this.setStack(s, { ...DEFAULT_VIA, ...(o.params ?? {}) });
  }
}

function encode(o: unknown): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(s: string): { p?: Partial<ViaParams>; s?: unknown; u?: LengthUnit } | null {
  try {
    const json = decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
    const o = JSON.parse(json);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}
