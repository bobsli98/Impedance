// The field solver behind the formulas: every distinct cross-section of the
// board (a stretch of trace with its width, references and pair spacing, or a
// pad) is solved in the background with the field solver of the trace tool,
// by a pool of workers, the longest first. The results replace the formula in
// the impedance model as they come in (ZModel's `exact`), the findings follow.
// They are kept per stackup and process (etch, mask): the same cross-section on
// another board with the same build-up is not solved twice.

import type { Stackup } from '../suite/stackup';
import { workerName } from '../i18n';
import { traceParams, type Stretch } from './handoff';
import type { Discontinuities } from './discont';
import type { Runs } from './analyze';
import type { Traces } from './types';
import { zKey, toProcess, type Cpw, type Process } from './zmodel';

export interface Cut {
  /** the impedance model's key of the cross-section */
  key: string;
  s: Stretch;
  /** how much of the board has it (mm of trace; a pad counts its length) */
  len: number;
}

/**
 * The distinct cross-sections of the board, the most common first; pairs as
 * pairs where they are coupled. Of those with coplanar ground only the ones of
 * at least `short` mm in all (the length from which findings are listed) and,
 * for each trace (width, references, pair), the longest: along a ragged pour
 * edge the gap changes every few tenths of a millimetre, and a thousand slivers
 * would keep the solver busy for minutes. The model scales the formula of the
 * others to a solved one of nearly the same ground (ZModel's ratioOf).
 */
export function cutsOf(d: { traces: Traces; runs: Runs; disc?: Discontinuities }, cpw: readonly (Cpw | null)[] = [], short = 1): Cut[] {
  const T = d.traces, R = d.runs;
  const m = new Map<string, Cut>();
  const add = (L: number, w: number, refA: number, refB: number, gap: number, pw: number, len: number, cp: Cpw | null = null) => {
    if (refA < 0 && refB < 0) return;
    const key = zKey(L, w, refA, refB, gap, pw, cp);
    const c = m.get(key);
    if (c) c.len += len;
    else m.set(key, { key, s: { layer: L, w, refA, refB, gap: gap >= 0 ? gap : -1, pw: gap >= 0 ? pw : 0, cpw: cp }, len });
  };
  for (let i = 0; i < R.n; i++) {
    const s = R.seg[i];
    const len = Math.hypot(T.xy[4 * s + 2] - T.xy[4 * s], T.xy[4 * s + 3] - T.xy[4 * s + 1]) * (R.t1[i] - R.t0[i]);
    add(T.layer[s], T.w[s], R.refA[i], R.refB[i], R.gap[i], R.pw[i], len, cpw[i] ?? null);
  }
  for (const p of d.disc?.pads ?? []) if (!p.via) add(p.layer, p.w, p.refA, p.refB, p.gap, p.pw, p.len);
  const all = [...m.values()].sort((a, b) => b.len - a.len);
  const seen = new Set<string>();
  return all.filter((c) => {
    if (!c.s.cpw) return true;
    const base = c.key.split('|').slice(0, 6).join('|');
    const first = !seen.has(base);
    seen.add(base);
    return first || c.len >= short;
  });
}

/** the solver's answer for a cross-section: Zdiff for a coupled pair, else Z0 (Ω) */
export type Solved = Map<string, number>;

interface Job {
  sk: string;
  key: string;
}

export class Refiner {
  private workers: { w: Worker; job: Job | null }[] = [];
  private cache = new Map<string, Solved>();
  private sk = '';
  private stack: Stackup | null = null;
  private proc: Process = { etch: 0, mask: null };
  private queue: Cut[] = [];
  private keys = new Set<string>();
  /** called when results came in (at most every `every` ms) and when all are done */
  onResults: () => void = () => {};
  every = 1500;
  private timer = 0;

  /** the results so far for this stackup and process (etch, mask) */
  solved(stack: Stackup, proc: Process | number): Solved {
    return this.cache.get(stackKey(stack, toProcess(proc))) ?? new Map();
  }

  /** cross-sections solved and to solve of the current set */
  progress(): { done: number; total: number } {
    const m = this.cache.get(this.sk);
    let done = 0;
    for (const k of this.keys) if (m?.has(k)) done++;
    return { done, total: this.keys.size };
  }

  get running(): boolean {
    return this.queue.length > 0 || this.workers.some((x) => x.job);
  }

  /** solve the cross-sections not solved yet for this stackup and process (the queue of an earlier call is replaced) */
  start(stack: Stackup, proc: Process | number, cuts: Cut[]): void {
    this.proc = toProcess(proc);
    this.sk = stackKey(stack, this.proc);
    this.stack = stack;
    let m = this.cache.get(this.sk);
    if (!m) {
      this.cache.set(this.sk, (m = new Map()));
      // a few build-ups at most (each edit of the stackup is one)
      while (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value!);
    }
    this.keys = new Set(cuts.map((c) => c.key));
    const busy = new Set(this.workers.filter((x) => x.job?.sk === this.sk).map((x) => x.job!.key));
    this.queue = cuts.filter((c) => !m.has(c.key) && !busy.has(c.key));
    this.pump();
  }

  stop(): void {
    this.queue = [];
    this.keys = new Set();
    for (const x of this.workers) x.w.terminate();
    this.workers = [];
  }

  private pump(): void {
    if (!this.queue.length) return;
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
    while (this.workers.length < Math.min(n, this.queue.length + this.workers.filter((x) => x.job).length)) {
      const w = new Worker(new URL('./refine.worker.ts', import.meta.url), { type: 'module', name: workerName() });
      const slot = { w, job: null as Job | null };
      w.onmessage = (e: MessageEvent<{ z: number }>) => this.done(slot, e.data.z);
      w.onerror = () => this.done(slot, NaN);
      this.workers.push(slot);
    }
    for (const slot of this.workers) {
      if (slot.job) continue;
      const c = this.queue.shift();
      if (!c) break;
      const p = this.stack ? traceParams(this.stack, c.s, this.proc) : null;
      if (!p) {
        this.cache.get(this.sk)!.set(c.key, NaN);
        continue;
      }
      slot.job = { sk: this.sk, key: c.key };
      slot.w.postMessage({ p });
    }
  }

  private done(slot: { w: Worker; job: Job | null }, z: number): void {
    const job = slot.job;
    slot.job = null;
    if (job) this.cache.get(job.sk)?.set(job.key, z);
    this.pump();
    const all = !this.running;
    if (all) {
      clearTimeout(this.timer);
      this.timer = 0;
      // the pool is not needed until the next set
      for (const x of this.workers) x.w.terminate();
      this.workers = [];
      this.onResults();
    } else if (!this.timer)
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        this.onResults();
      }, this.every);
  }
}

const stackKey = (s: Stackup, p: Process) => JSON.stringify([s.cu.map((c) => c.t), s.diel.map((d) => [d.h, d.er, d.type]), p.etch, p.mask]);
