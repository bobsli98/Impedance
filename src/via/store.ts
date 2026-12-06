// State of the via page: via parameters and the board (both undoable, both in
// the share link) and the UI settings. The board is either a quick one (layer
// count, thickness, εr; kept with the via) or the suite's shared stackup.

import type { LengthUnit } from '../app/units';
import {
  loadStackup, saveStackup, sanitizeStackup, signalLayers, sanitizeQuick, quickStackup, DEFAULT_QUICK,
  type Stackup, type QuickStack,
} from '../suite/stackup';
import { DEFAULT_VIA } from './defaults';
import { remapLayers } from '../suite/project';
import type { ViaParams } from './types';

export type ViaView = 'side' | 'top';
export type ViaField = 'geometry' | 'emag' | 'potential';
export type ViaPrecision = 'standard' | 'high' | 'max';
export type ViaBottomTab = 'sparam' | 'tdr' | 'method';

export interface ViaUI {
  level: 'simple' | 'expert';
  unit: LengthUnit;
  view: ViaView;
  field: ViaField;
  /** height of the top view: 2·i = copper layer i, 2·i+1 = dielectric below it; −1 = the entry layer */
  cut: number;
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
  cut: -1,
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
  ui.cut = Math.max(-1, Math.round(ui.cut));
  return ui;
}

const LIMITS: Partial<Record<keyof ViaParams, [number, number]>> = {
  drill: [0.02, 3],
  traceW: [0.02, 3],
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

export type StackMode = 'quick' | 'shared';

interface Snapshot {
  p: ViaParams;
  m: StackMode;
  q: QuickStack;
  s: Stackup;
}

const BOARD_KEY = 'via-board';

/** what a via profile keeps of the page */
export interface ViaState {
  params: ViaParams;
  mode: StackMode;
  quick: QuickStack;
  /** ids of the copper layers the indices in `params` refer to */
  ids?: string[];
}

export class ViaStore {
  params: ViaParams;
  /** where the board comes from */
  stackMode: StackMode = 'quick';
  quick: QuickStack = sanitizeQuick(DEFAULT_QUICK);
  /** the suite's shared stackup (saved for all tools when changed here) */
  shared: Stackup;
  ui: ViaUI;
  /** the page was opened with a share link */
  loadedFromHash = false;
  private quickCache: { key: string; stack: Stackup } | null = null;
  private listeners: Listener[] = [];
  private history: string[] = [];
  private future: string[] = [];
  private histories = new Map<string, { history: string[]; future: string[] }>();
  private histKey = '';
  private lastPush = 0;
  private dragging = false;
  private dragPushed = false;

  /** the board the via is computed in */
  get stack(): Stackup {
    if (this.stackMode === 'shared') return this.shared;
    const key = JSON.stringify(this.quick);
    if (this.quickCache?.key !== key) this.quickCache = { key, stack: quickStackup(this.quick) };
    return this.quickCache.stack;
  }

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
    this.shared = loadStackup();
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
    return JSON.stringify({ p: this.params, m: this.stackMode, q: this.quick, s: this.shared } as Snapshot);
  }

  private pushHistory(before: string, force = false): void {
    const now = performance.now();
    const push = this.dragging ? !this.dragPushed : force || now - this.lastPush > 600;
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

  /** Use (and change) the shared stackup. The via keeps its layers when layers are inserted or removed. */
  setStack(stack: Stackup, patch: Partial<ViaParams> = {}): void {
    const next = sanitizeStackup(stack);
    const ids = this.stack.cu.map((c) => c.id);
    const { from, to, entry, exit } = remapLayers(this.params, ids, next);
    this.changeBoard(() => {
      this.shared = next;
      this.stackMode = 'shared';
      saveStackup(this.shared);
    }, { from, to, entry, exit, ...patch });
  }

  /** Change the quick board; `use` also switches to it. */
  setQuick(patch: Partial<QuickStack>, viaPatch: Partial<ViaParams> = {}, use = false): void {
    this.changeBoard(() => {
      this.quick = sanitizeQuick({ ...this.quick, ...patch });
      if (use) this.stackMode = 'quick';
    }, viaPatch);
  }

  setStackMode(m: StackMode): void {
    if (m === this.stackMode) return;
    this.changeBoard(() => {
      if (m === 'shared') this.shared = loadStackup();
      this.stackMode = m;
    });
  }

  private changeBoard(apply: () => void, patch: Partial<ViaParams> = {}): void {
    const before = this.snap();
    apply();
    const next = sanitizeVia({ ...this.params, ...patch }, this.stack);
    if (this.snap() === before && JSON.stringify(next) === JSON.stringify(this.params)) return;
    this.params = next;
    // a board change is its own undo step, except while dragging a slider
    this.pushHistory(before, true);
    this.emit(true, false);
  }

  /** park the undo history of the current profile, take the one of `key` */
  private swapHistory(key: string, fresh: boolean): void {
    if (this.histKey) this.histories.set(this.histKey, { history: this.history, future: this.future });
    const h = (!fresh && this.histories.get(key)) || { history: [], future: [] };
    this.history = this.rebase(h.history);
    this.future = this.rebase(h.future);
    this.histKey = key;
    this.lastPush = 0;
  }

  /**
   * Undo steps with the current shared stackup. Undo takes back what was done
   * in this profile; a stackup changed meanwhile (in another profile, the
   * other tool or another tab) is not turned back by it.
   */
  private rebase(entries: string[]): string[] {
    const s = JSON.stringify(this.shared);
    return entries.map((j) => {
      const o = JSON.parse(j) as Snapshot;
      if (JSON.stringify(o.s) === s) return j;
      // the via stays on its layers
      const p = o.m === 'shared' && o.s?.cu ? remapLayers(o.p, o.s.cu.map((c) => c.id), this.shared) : o.p;
      return JSON.stringify({ ...o, p, s: this.shared });
    });
  }

  /** Show a profile; each profile keeps its own undo history. */
  loadState(st: ViaState, key: string): void {
    // the stored stackup (one brought along by a link is dropped here)
    this.shared = loadStackup();
    this.swapHistory(key, false);
    this.stackMode = st.mode === 'shared' ? 'shared' : 'quick';
    this.quick = sanitizeQuick(st.quick);
    this.params = sanitizeVia(remapLayers({ ...DEFAULT_VIA, ...st.params }, st.ids, this.stack), this.stack);
    this.emit(true, true);
  }

  /** The current values become a new profile with a fresh history. */
  bindHistory(key: string): void {
    this.swapHistory(key, true);
    this.emit(false, true);
  }

  get state(): ViaState {
    return { params: { ...this.params }, mode: this.stackMode, quick: structuredClone(this.quick), ids: this.stack.cu.map((c) => c.id) };
  }

  /** the shared stackup changed elsewhere (other tool, other tab) */
  refreshShared(s: Stackup): void {
    if (JSON.stringify(s) === JSON.stringify(this.shared)) return;
    const ids = this.shared.cu.map((c) => c.id);
    this.shared = sanitizeStackup(s);
    this.history = this.rebase(this.history);
    this.future = this.rebase(this.future);
    if (this.stackMode !== 'shared') return;
    this.params = sanitizeVia(remapLayers(this.params, ids, this.shared), this.stack);
    this.emit(true, false);
  }

  setUI(patch: Partial<ViaUI>): void {
    this.ui = sanitizeViaUI({ ...this.ui, ...patch });
    this.emit(false, true);
  }

  private restore(json: string): void {
    const o = JSON.parse(json) as Snapshot;
    const sharedChanged = JSON.stringify(o.s) !== JSON.stringify(this.shared);
    this.stackMode = o.m === 'shared' ? 'shared' : 'quick';
    this.quick = sanitizeQuick(o.q);
    this.shared = sanitizeStackup(o.s);
    this.params = sanitizeVia(o.p, this.stack);
    if (sharedChanged) saveStackup(this.shared);
  }

  /** what goes into the link: the quick board, or the stackup in use */
  private linkState(): object {
    return {
      v: 2,
      u: this.ui.unit,
      p: this.params,
      m: this.stackMode,
      ...(this.stackMode === 'quick' ? { q: this.quick } : { s: this.shared }),
    };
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
    u.hash = 'v=' + encode(this.linkState());
    return u.toString();
  }

  private timer = 0;
  private persist(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      try {
        history.replaceState(null, '', '#v=' + encode(this.linkState()));
        localStorage.setItem('via-ui', JSON.stringify(this.ui));
        localStorage.setItem('via-params', JSON.stringify(this.params));
        localStorage.setItem(BOARD_KEY, JSON.stringify({ m: this.stackMode, q: this.quick }));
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
      const b = JSON.parse(localStorage.getItem(BOARD_KEY) ?? 'null');
      if (b) {
        this.stackMode = b.m === 'shared' ? 'shared' : 'quick';
        this.quick = sanitizeQuick(b.q);
      }
    } catch {
      /* ignore */
    }
    const m = location.hash.match(/v=([^&]+)/);
    if (m) {
      const st = decode(m[1]);
      if (st) {
        // a link with a stackup brings it along (shown, not saved until changed)
        if (st.q) {
          this.quick = sanitizeQuick(st.q);
          this.stackMode = 'quick';
        }
        if (st.s) {
          this.shared = sanitizeStackup(st.s);
          this.stackMode = 'shared';
        }
        if (st.p) raw = { ...DEFAULT_VIA, ...st.p };
        if (st.u && ['mm', 'um', 'mil'].includes(st.u)) this.ui.unit = st.u;
        this.loadedFromHash = true;
      }
    }
    this.params = sanitizeVia(raw, this.stack);
  }

  importJSON(text: string): void {
    const o = JSON.parse(text);
    const params = { ...DEFAULT_VIA, ...(o.params ?? {}) };
    if (o.board?.mode === 'quick' && o.board.quick) this.setQuick(sanitizeQuick(o.board.quick), params, true);
    else this.setStack(o.stackup ? sanitizeStackup(o.stackup) : this.stack, params);
  }
}

function encode(o: unknown): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(s: string): { p?: Partial<ViaParams>; s?: unknown; q?: unknown; u?: LengthUnit } | null {
  try {
    const json = decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
    const o = JSON.parse(json);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}
