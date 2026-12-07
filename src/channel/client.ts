// The models of the channel's elements: computed in a worker, kept in memory
// and (a few dozen) in the browser storage, so that opening the page again or
// switching profiles does not compute them again.

import type { ModeLine } from '../via/types';
import { PRECISION_LEVELS } from '../app/store';
import { VIA_LEVELS } from '../via/store';
import { X_LEVELS } from '../xtalk/store';
import type { ElInput, ElModels, TraceModel } from './resolve';
import type { ModelJob } from './channel.worker';
import type { XtSol } from './xt';
import { workerName } from '../i18n';

type Model = TraceModel | ModeLine | XtSol;
type Job = ModelJob extends infer J ? (J extends ModelJob ? Omit<J, 'id'> : never) : never;
type Reply = { id: number; ok: true; model: Model } | { id: number; ok: false; error: string };

// v2: the trace models carry their conductors
const CACHE_KEY = 'channel-models3';
const CACHE_MAX = 40;

export class ModelCache implements ElModels {
  private worker: Worker | null = null;
  private seq = 0;
  private mem = new Map<string, Model>();
  private errors = new Map<string, string>();
  private pending = new Set<string>();
  private queue: Job[] = [];
  private running = false;
  /** a model arrived (or failed) */
  onChange: () => void = () => {};

  constructor() {
    try {
      for (const k of ['channel-models', 'channel-models2']) localStorage.removeItem(k);
      const o = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '[]');
      if (Array.isArray(o)) for (const [k, v] of o) if (typeof k === 'string' && v && typeof v === 'object') this.mem.set(k, v);
    } catch {
      /* ignore */
    }
  }

  trace = (key: string): TraceModel | undefined => this.mem.get(key) as TraceModel | undefined;
  via = (key: string): ModeLine | undefined => this.mem.get(key) as ModeLine | undefined;
  xtalk = (key: string): XtSol | undefined => this.mem.get(key) as XtSol | undefined;

  error(key: string): string | undefined {
    return this.errors.get(key);
  }

  isPending(key: string): boolean {
    return this.pending.has(key);
  }

  get busy(): boolean {
    return this.pending.size > 0;
  }

  /** request what is missing of these inputs; returns whether all are there */
  need(inputs: ElInput[]): boolean {
    let all = true;
    for (const inp of inputs) {
      if (inp.kind === 'trace' && inp.xt && !this.xtalk(inp.xt.key)) {
        all = false;
        const k = inp.xt.key;
        if (!this.pending.has(k) && !this.errors.has(k)) {
          this.pending.add(k);
          this.queue.push({ kind: 'xtalk', key: k, params: inp.xt.params, levels: X_LEVELS.standard });
        }
      }
      if (inp.kind === 'trace') {
        if (this.trace(inp.key)) continue;
        all = false;
        if (this.pending.has(inp.key) || this.errors.has(inp.key)) continue;
        this.pending.add(inp.key);
        this.queue.push({ kind: 'trace', key: inp.key, params: inp.params, levels: PRECISION_LEVELS.standard });
      } else if (inp.kind === 'via') {
        if (this.via(inp.key)) continue;
        all = false;
        if (this.pending.has(inp.key) || this.errors.has(inp.key)) continue;
        this.pending.add(inp.key);
        this.queue.push({ kind: 'via', key: inp.key, stack: inp.stack, params: inp.params, levels: VIA_LEVELS.standard });
      }
    }
    this.pump();
    return all;
  }

  /** drop queued jobs no longer needed (the chain changed meanwhile) */
  prune(keep: Set<string>): void {
    this.queue = this.queue.filter((j) => {
      if (keep.has(j.key)) return true;
      this.pending.delete(j.key);
      return false;
    });
  }

  private pump(): void {
    if (this.running) return;
    const j = this.queue.shift();
    if (!j) return;
    this.running = true;
    if (!this.worker) this.worker = new Worker(new URL('./channel.worker.ts', import.meta.url), { type: 'module', name: workerName() });
    const id = ++this.seq;
    this.worker.onmessage = (e: MessageEvent<Reply>) => {
      if (e.data.id !== id) return;
      this.running = false;
      this.pending.delete(j.key);
      if (e.data.ok) {
        this.mem.set(j.key, e.data.model);
        this.save();
      } else this.errors.set(j.key, e.data.error);
      this.onChange();
      this.pump();
    };
    this.worker.postMessage({ ...j, id });
  }

  private timer = 0;
  private save(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      // the newest last
      const list = [...this.mem.entries()].slice(-CACHE_MAX);
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(list));
      } catch {
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(list.slice(-8)));
        } catch {
          /* full: memory only */
        }
      }
    }, 400);
  }
}
