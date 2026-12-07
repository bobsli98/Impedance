import type { Params, Structure } from '../core/types';
import { combineResults, withHatch, type ComputeResult } from '../core/compute';
import { buildStructure } from '../core/structure';
import { planTasks, type TaskResult, type TaskSpec } from '../core/solve';
import { hatchParts, hatchSpec, combineHatch, type HatchCorrection, type HatchLevel, type HatchPart, type HatchPartResult } from '../core/hatch';
import type { WorkerRequest, WorkerResponse } from '../worker/protocol';
import { tl, workerName } from '../i18n';

function makeWorker(): Worker {
  return new Worker(new URL('../worker/solver.worker.ts', import.meta.url), { type: 'module', name: workerName() });
}

export const CORES = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));

/** drag: coarse while dragging · live: after release · final: precise (on demand) */
export type Stage = 'drag' | 'live' | 'final';
type ReqNoId = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;

export interface LiveUpdate<P = Params, R = ComputeResult> {
  stage: Stage;
  result?: R;
  error?: string;
  params: P;
}

/** a unit-cell part of a hatched plane, solved alongside the 2D excitations */
export interface HatchJob {
  part: HatchPart;
  level: HatchLevel;
  /** return the potentials of the cell (field picture) */
  field?: boolean;
}

/** how a parameter set becomes a structure, and its excitation results a result */
export interface SolveModel<P, R> {
  build(p: P): Structure;
  combine(st: Structure, levels: number[], results: TaskResult[], t0: number, p: P, hatch: HatchPartResult[], hatchError?: string): R;
  /** unit-cell parts for hatched planes at a stage */
  hatchJobs?(p: P, stage: Stage): HatchJob[];
}

/**
 * The trace model. Hatched planes add their unit-cell parts (live and
 * precise stage); while dragging, the last correction is applied as an
 * estimate.
 */
const hatchPartsNeeded = (p: Params): boolean => hatchSpec(p) !== null;

function traceModel(): SolveModel<Params, ComputeResult> {
  let last: { corr: HatchCorrection; level: HatchLevel } | null = null;
  return {
    build: buildStructure,
    hatchJobs: (p, stage) => {
      if (stage === 'drag') return [];
      return hatchPartsNeeded(p) ? hatchParts(p).map((part) => ({ part, level: stage === 'final' ? 'fine' : 'live', field: part === 'E' })) : [];
    },
    combine: (st, levels, results, t0, p, hatch, hatchError) => {
      const r = combineResults(st, levels, results, t0);
      if (hatchError) return { ...r, hatchError };
      if (hatch.length) {
        // the cell's potentials go to the field picture, not into the correction (kept with every result)
        const field = hatch.find((h) => h.field)?.field;
        const corr = combineHatch(hatch.map(({ field: _f, ...h }) => h));
        const level = hatch[0].level ?? 'live';
        last = { corr, level };
        const res = withHatch(r, corr, level);
        return field ? { ...res, hatchField: field } : res;
      }
      if (!hatchPartsNeeded(p)) return r;
      if (last && last.corr.nC === st.nCond) return withHatch(r, last.corr, last.level, true);
      return { ...r, hatchPending: true };
    },
  };
}

type Item = { t: 'task'; spec: TaskSpec } | { t: 'hatch'; job: HatchJob };

/**
 * Order of the work: the slowest unit-cell part first (it sets the time of
 * the job), then the 2D excitations (their result is shown meanwhile), then
 * the other unit-cell parts.
 */
function queue(hatch: HatchJob[], tasks: TaskSpec[]): Item[] {
  const h = hatch.map((job): Item => ({ t: 'hatch', job }));
  return [...h.slice(0, 1), ...tasks.map((spec): Item => ({ t: 'task', spec })), ...h.slice(1)];
}

interface Job<P> {
  id: number;
  st: Structure;
  params: P;
  stage: Stage;
  levels: number[];
  pending: Item[];
  running: number;
  results: TaskResult[];
  hatch: HatchPartResult[];
  hatchError?: string;
  /** excitation tasks of the job; with unit-cell parts the result is sent once without them first */
  nTasks: number;
  interim: boolean;
  failed: string | null;
  t0: number;
  cancelled: boolean;
}

interface Slot<P> {
  w: Worker;
  job: Job<P> | null;
  item?: Item;
}

/**
 * Parallel solver: one parameter set is split into independent excitation
 * tasks (mesh level x medium x conductor) that run on a pool of workers.
 * Newer requests supersede older ones (latest wins); after a fast "live"
 * stage the high-precision "final" stage follows automatically.
 */
export class LiveSolver<P = Params, R = ComputeResult> {
  private workers: Slot<P>[] = [];
  private job: Job<P> | null = null;
  private nextId = 1;
  private latestKey = '';
  /** precise results by parameter set, so undo/redo and toggling are instant */
  private finalCache = new Map<string, R>();
  busyChanged: (busy: boolean, stage: Stage | null) => void = () => {};

  constructor(
    private onUpdate: (u: LiveUpdate<P, R>) => void,
    private levels: () => { drag: [number, number]; live: [number, number]; final: [number, number] },
    private isInteracting: () => boolean,
    private autoPrecise: () => boolean = () => false,
    private model: SolveModel<P, R> = traceModel() as unknown as SolveModel<P, R>,
  ) {
    for (let i = 0; i < CORES; i++) {
      const slot: Slot<P> = { w: null as unknown as Worker, job: null };
      this.spawn(slot);
      this.workers.push(slot);
    }
  }

  private spawn(slot: Slot<P>): void {
    const w = makeWorker();
    slot.w = w;
    slot.job = null;
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => this.handle(slot, ev.data);
    w.onerror = (e) => {
      console.error(e);
      const j = slot.job;
      slot.job = null;
      slot.item = undefined;
      if (j) {
        j.running--;
        j.failed = tl('Worker-Fehler');
        this.check(j);
      }
      this.pump();
    };
  }

  /**
   * Drop a superseded job. Cheap tasks may finish (their workers keep warm
   * caches); workers busy with expensive fine-mesh tasks are replaced at once,
   * otherwise a precise run would block live updates for seconds.
   */
  private supersede(job: Job<P>): void {
    job.cancelled = true;
    job.pending = [];
    const fine = Math.max(...job.levels) >= 4;
    for (const slot of this.workers) {
      if (slot.job !== job || !(fine || slot.item?.t === 'hatch')) continue;
      slot.w.terminate();
      this.spawn(slot);
    }
  }

  /** live update: coarse while interacting, otherwise the finer live stage */
  request(params: P): void {
    this.start(params, this.isInteracting() ? 'drag' : 'live');
  }

  /** run the precise stage for the current parameters */
  refine(params: P): void {
    this.start(params, 'final');
  }

  private cacheKey(params: P): string {
    const f = this.levels().final;
    return f.join(',') + '|' + JSON.stringify(params);
  }

  private start(params: P, stage: Stage): void {
    const key = JSON.stringify(params);
    this.latestKey = key;
    const cached = this.finalCache.get(this.cacheKey(params));
    if (cached && stage !== 'drag') {
      if (this.job) {
        this.supersede(this.job);
        this.job = null;
      }
      this.onUpdate({ stage: 'final', result: cached, params });
      this.busyChanged(false, null);
      return;
    }
    if (this.job && !this.job.cancelled) this.supersede(this.job);
    let st: Structure;
    try {
      st = this.model.build(params);
    } catch (e) {
      this.onUpdate({ stage, error: String((e as Error).message ?? e), params });
      return;
    }
    const lv = this.levels();
    const levels = lv[stage];
    const tasks = planTasks(st, levels, true);
    const job: Job<P> = {
      id: this.nextId++,
      st,
      params,
      stage,
      levels,
      pending: queue(this.model.hatchJobs?.(params, stage) ?? [], tasks),
      running: 0,
      results: [],
      hatch: [],
      nTasks: tasks.length,
      interim: false,
      failed: null,
      t0: performance.now(),
      cancelled: false,
    };
    this.job = job;
    this.busyChanged(true, stage);
    this.pump();
  }

  private pump(): void {
    const job = this.job;
    if (!job || job.cancelled) return;
    for (const slot of this.workers) {
      if (slot.job) continue;
      const item = job.pending.shift();
      if (!item) break;
      slot.job = job;
      slot.item = item;
      job.running++;
      const req: WorkerRequest =
        item.t === 'task'
          ? { type: 'task', id: job.id, st: job.st, spec: item.spec }
          : { type: 'hatch', id: job.id, params: job.params as unknown as Params, part: item.job.part, level: item.job.level, field: item.job.field };
      slot.w.postMessage(req);
    }
  }

  private handle(slot: Slot<P>, msg: WorkerResponse): void {
    const job = slot.job;
    const item = slot.item;
    slot.job = null;
    slot.item = undefined;
    if (job) {
      job.running--;
      if (msg.type === 'task') job.results.push(msg.result);
      else if (msg.type === 'hatch') job.hatch.push(msg.result);
      // a failed unit cell leaves the solid-plane result, with the reason
      else if (msg.type === 'error' && item?.t === 'hatch') job.hatchError = msg.message;
      else if (msg.type === 'error') {
        job.failed = msg.message;
        job.pending = [];
      }
      this.check(job);
    }
    this.pump();
  }

  private check(job: Job<P>): void {
    if (job.cancelled || job !== this.job) return;
    if (job.failed && job.running === 0) {
      this.job = null;
      this.onUpdate({ stage: job.stage, error: job.failed, params: job.params });
      this.busyChanged(false, null);
      return;
    }
    if (job.pending.length || job.running) {
      // the 2D part is done, the unit cell is not: show it with the last correction meanwhile
      if (!job.interim && job.stage !== 'drag' && job.results.length === job.nTasks && !job.failed) {
        job.interim = true;
        try {
          this.onUpdate({ stage: 'drag', result: this.model.combine(job.st, job.levels, job.results, job.t0, job.params, []), params: job.params });
        } catch {
          /* the full result reports it */
        }
      }
      return;
    }
    this.job = null;
    let result: R;
    try {
      result = this.model.combine(job.st, job.levels, job.results, job.t0, job.params, job.hatch, job.hatchError);
    } catch (e) {
      this.onUpdate({ stage: job.stage, error: String((e as Error).message ?? e), params: job.params });
      this.busyChanged(false, null);
      return;
    }
    if (job.stage === 'final') {
      this.finalCache.set(this.cacheKey(job.params), result);
      if (this.finalCache.size > 40) this.finalCache.delete(this.finalCache.keys().next().value!);
    }
    this.onUpdate({ stage: job.stage, result, params: job.params });
    const latest = JSON.stringify(job.params) === this.latestKey;
    if (latest && !this.isInteracting()) {
      if (job.stage === 'drag') return this.start(job.params, 'live');
      if (job.stage === 'live' && this.autoPrecise()) return this.start(job.params, 'final');
    }
    this.busyChanged(false, null);
  }
}

/**
 * Runs one batch job at a time on dedicated workers; starting a new job
 * cancels the old one. Sweeps and sensitivity analyses are split across
 * several workers.
 */
export class BatchRunner {
  private workers: Worker[] = [];
  private nextId = 1;
  private activeId = 0;

  run(req: ReqNoId, onMsg: (m: WorkerResponse) => void): () => void {
    this.cancel();
    const id = this.nextId++;
    this.activeId = id;
    let parts: ReqNoId[] = [req.type === 'sens' ? { ...req, nominal: true } : req];
    const n = CORES;
    if (req.type === 'sweep' && req.values.length > 1) {
      parts = [];
      for (let k = 0; k < Math.min(n, req.values.length); k++) {
        const idx = req.indices.filter((_, i) => i % n === k);
        parts.push({ ...req, values: idx.map((i) => req.values[req.indices.indexOf(i)]), indices: idx });
      }
    } else if (req.type === 'sens' && req.keys.length > 1) {
      parts = [];
      for (let k = 0; k < Math.min(n, req.keys.length); k++) parts.push({ ...req, keys: req.keys.filter((_, i) => i % n === k), nominal: k === 0 });
    }
    let open = parts.length;
    for (const part of parts) {
      const w = makeWorker();
      this.workers.push(w);
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const m = ev.data;
        if (m.id !== this.activeId) return;
        if (m.type === 'error') {
          this.cancel();
          onMsg(m);
          return;
        }
        if (m.type === 'done' || m.type === 'target') {
          w.terminate();
          this.workers = this.workers.filter((x) => x !== w);
          if (--open > 0) return;
          this.activeId = 0;
        }
        onMsg(m);
      };
      w.postMessage({ ...part, id } as WorkerRequest);
    }
    return () => this.cancel();
  }

  get running(): boolean {
    return this.workers.length > 0;
  }

  cancel(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
    this.activeId = 0;
  }
}
