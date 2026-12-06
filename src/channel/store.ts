// State of the channel page: the parameters of the shown channel profile
// (undoable as a whole, one history per profile) and the UI settings.

import type { LengthUnit } from '../app/units';
import { newId } from '../suite/project';
import { sanitizeChannel } from './resolve';
import { DEFAULT_CHANNEL, type ChannelParams, type ChElement } from './types';

export type ChBottomTab = 'tdr' | 'sparam' | 'step' | 'eye' | 'method';

export interface ChUI {
  level: 'simple' | 'expert';
  unit: LengthUnit;
  bottomTab: ChBottomTab;
}

export const DEFAULT_CHUI: ChUI = {
  level: 'simple',
  unit: 'mm',
  bottomTab: 'tdr',
};

const UI_ENUMS: Partial<Record<keyof ChUI, readonly unknown[]>> = {
  level: ['simple', 'expert'],
  unit: ['mm', 'um', 'mil'],
  bottomTab: ['tdr', 'sparam', 'step', 'eye', 'method'],
};

export function sanitizeChUI(raw: Partial<ChUI>): ChUI {
  const ui = { ...DEFAULT_CHUI };
  for (const k of Object.keys(DEFAULT_CHUI) as (keyof ChUI)[]) {
    const v = raw?.[k];
    const allowed = UI_ENUMS[k];
    const ok = allowed ? allowed.includes(v) : typeof v === typeof DEFAULT_CHUI[k];
    if (ok) (ui as unknown as Record<string, unknown>)[k] = v;
  }
  return ui;
}

type Listener = (what: { params: boolean; ui: boolean }) => void;

/** an element without its id (the store gives it one) */
export type NewElement = ChElement extends infer E ? (E extends ChElement ? Omit<E, 'id'> : never) : never;

export class ChStore {
  params: ChannelParams = sanitizeChannel(DEFAULT_CHANNEL);
  ui: ChUI = { ...DEFAULT_CHUI };
  private listeners: Listener[] = [];
  private history: string[] = [];
  private future: string[] = [];
  private histories = new Map<string, { history: string[]; future: string[] }>();
  private histKey = '';
  private lastPush = 0;
  private dragging = false;
  private dragPushed = false;

  constructor() {
    try {
      const ui = localStorage.getItem('channel-ui');
      if (ui) this.ui = sanitizeChUI(JSON.parse(ui));
      else {
        // first visit: level and unit as in the trace tool
        const t = JSON.parse(localStorage.getItem('impedance-ui') ?? '{}');
        this.ui = sanitizeChUI({ ...this.ui, level: t.level, unit: t.unit });
      }
    } catch {
      /* ignore */
    }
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

  subscribe(fn: Listener): void {
    this.listeners.push(fn);
  }

  private emit(params: boolean, ui: boolean): void {
    for (const l of this.listeners) l({ params, ui });
    if (ui) {
      try {
        localStorage.setItem('channel-ui', JSON.stringify(this.ui));
      } catch {
        /* ignore */
      }
    }
  }

  private snap(): string {
    return JSON.stringify(this.params);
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

  /** change settings; `force` makes it a step of its own in the history */
  setParams(patch: Partial<ChannelParams>, force = false): void {
    const before = this.snap();
    this.params = sanitizeChannel({ ...this.params, ...patch });
    if (this.snap() === before) return;
    this.pushHistory(before, force);
    this.emit(true, false);
  }

  // ------------------------------------------------------------ elements
  private setElements(list: ChElement[], force: boolean): void {
    this.setParams({ elements: list }, force);
  }

  /** add an element (at the end, or at `at`); returns its id */
  addElement(e: NewElement, at = this.params.elements.length): string {
    const id = newId();
    const list = [...this.params.elements];
    list.splice(Math.max(0, Math.min(list.length, at)), 0, { ...e, id } as ChElement);
    this.setElements(list, true);
    return id;
  }

  /** a different profile is a step of its own (or what `step` says); values typed or dragged merge */
  updateElement(id: string, patch: Partial<Omit<ChElement, 'id' | 'kind'>>, step = 'ref' in patch): void {
    const list = this.params.elements.map((e) => (e.id === id ? ({ ...e, ...patch } as ChElement) : e));
    this.setElements(list, step);
  }

  moveElement(id: string, dir: -1 | 1): void {
    const list = [...this.params.elements];
    const i = list.findIndex((e) => e.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.setElements(list, true);
  }

  removeElement(id: string): void {
    this.setElements(
      this.params.elements.filter((e) => e.id !== id),
      true,
    );
  }

  duplicateElement(id: string): string | null {
    const i = this.params.elements.findIndex((e) => e.id === id);
    if (i < 0) return null;
    const { id: _old, ...rest } = this.params.elements[i];
    return this.addElement(rest as NewElement, i + 1);
  }

  setUI(patch: Partial<ChUI>): void {
    this.ui = sanitizeChUI({ ...this.ui, ...patch });
    this.emit(false, true);
  }

  undo(): void {
    const prev = this.history.pop();
    if (!prev) return;
    this.future.push(this.snap());
    this.params = sanitizeChannel(JSON.parse(prev));
    this.emit(true, false);
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.history.push(this.snap());
    this.params = sanitizeChannel(JSON.parse(next));
    this.emit(true, false);
  }

  /** back to the defaults: an empty chain (one undo step) */
  reset(): void {
    const before = this.snap();
    this.params = sanitizeChannel(DEFAULT_CHANNEL);
    if (this.snap() === before) return;
    this.pushHistory(before, true);
    this.emit(true, false);
  }

  /** Show a profile; each profile keeps its own undo history while the page is open. */
  loadState(params: ChannelParams, key: string): void {
    if (this.histKey) this.histories.set(this.histKey, { history: this.history, future: this.future });
    const h = this.histories.get(key) ?? { history: [], future: [] };
    this.history = h.history;
    this.future = h.future;
    this.histKey = key;
    this.params = sanitizeChannel(params);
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

  importJSON(text: string): void {
    const o = JSON.parse(text);
    const before = this.snap();
    this.params = sanitizeChannel(o.params ?? o);
    if (this.snap() === before) return;
    this.pushHistory(before, true);
    this.emit(true, false);
  }
}
