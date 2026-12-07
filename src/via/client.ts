// Worker clients: a live solver (latest request wins) and a batch runner for
// the target search.

import type { Stackup } from '../suite/stackup';
import type { ViaParams, ViaResult } from './types';
import type { ViaRequest, ViaResponse } from './protocol';
import type { ViaTargetKey, ViaTargetResult } from './batch';
import type { Field3D } from './field3d';
import { tl, workerName } from '../i18n';

function makeWorker(): Worker {
  return new Worker(new URL('./via.worker.ts', import.meta.url), { type: 'module', name: workerName() });
}

export type ViaStage = 'drag' | 'live' | 'final';

export interface ViaUpdate {
  stage: ViaStage;
  result?: ViaResult;
  error?: string;
  key: string;
}

interface Pending {
  stack: Stackup;
  params: ViaParams;
  stage: ViaStage;
  key: string;
}

export class ViaLiveSolver {
  private w: Worker;
  private busy: Pending | null = null;
  private queued: Pending | null = null;
  private id = 0;
  private cache = new Map<string, ViaResult>();
  busyChanged: (busy: boolean, stage: ViaStage | null) => void = () => {};

  constructor(
    private onUpdate: (u: ViaUpdate) => void,
    private levels: () => Record<ViaStage, number[]>,
    private interacting: () => boolean,
  ) {
    this.w = this.spawn();
  }

  private spawn(): Worker {
    const w = makeWorker();
    w.onmessage = (ev: MessageEvent<ViaResponse>) => this.handle(ev.data);
    w.onerror = (e) => {
      console.error(e);
      const b = this.busy;
      this.busy = null;
      if (b) this.onUpdate({ stage: b.stage, error: tl('Worker-Fehler'), key: b.key });
      this.pump();
    };
    return w;
  }

  private keyOf(stack: Stackup, params: ViaParams, stage: ViaStage): string {
    return JSON.stringify([stack, params, this.levels()[stage]]);
  }

  /** live update; a precise run follows automatically */
  request(stack: Stackup, params: ViaParams): void {
    this.submit(stack, params, this.interacting() ? 'drag' : 'live');
  }

  refine(stack: Stackup, params: ViaParams): void {
    this.submit(stack, params, 'final');
  }

  private submit(stack: Stackup, params: ViaParams, stage: ViaStage): void {
    const key = this.keyOf(stack, params, stage);
    const hit = this.cache.get(key);
    if (hit) {
      this.queued = null;
      this.onUpdate({ stage, result: hit, key });
      if (stage !== 'final' && !this.interacting()) this.submit(stack, params, 'final');
      return;
    }
    const job: Pending = { stack: structuredClone(stack), params: { ...params }, stage, key };
    if (this.busy) {
      // a slow precise run must not block live updates
      if (this.busy.stage === 'final' && stage !== 'final') {
        this.w.terminate();
        this.w = this.spawn();
        this.busy = null;
      } else {
        this.queued = job;
        return;
      }
    }
    this.queued = job;
    this.pump();
  }

  private pump(): void {
    if (this.busy || !this.queued) {
      if (!this.busy) this.busyChanged(false, null);
      return;
    }
    const job = this.queued;
    this.queued = null;
    this.busy = job;
    this.busyChanged(true, job.stage);
    const req: ViaRequest = { type: 'solve', id: ++this.id, stack: job.stack, params: job.params, levels: this.levels()[job.stage] };
    this.w.postMessage(req);
  }

  private handle(m: ViaResponse): void {
    const job = this.busy;
    this.busy = null;
    if (!job) return this.pump();
    if (m.type === 'result') {
      if (job.stage === 'final') {
        this.cache.set(job.key, m.result);
        if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value as string);
      }
      this.onUpdate({ stage: job.stage, result: m.result, key: job.key });
      // follow a live result with the precise one, unless something newer is waiting
      if (job.stage !== 'final' && !this.queued && !this.interacting()) this.submit(job.stack, job.params, 'final');
    } else if (m.type === 'error') this.onUpdate({ stage: job.stage, error: m.message, key: job.key });
    this.pump();
  }
}

/**
 * The 3D field for the pictures, in a worker of its own so it never holds up
 * the numbers. The newest request wins: a running one is dropped.
 */
export class ViaFieldSolver {
  private w: Worker | null = null;
  private id = 0;
  private running: string | null = null;
  private cache: { key: string; field: Field3D } | null = null;

  constructor(private onDone: (key: string, field: Field3D | null, error?: string) => void) {}

  /** key identifies the request (stack, params, precision) */
  request(key: string, stack: Stackup, params: ViaParams, precision: 'standard' | 'high' | 'max'): void {
    if (this.cache?.key === key) return this.onDone(key, this.cache.field);
    if (this.running === key) return;
    this.cancel();
    const w = (this.w = makeWorker());
    const id = ++this.id;
    this.running = key;
    w.onmessage = (ev: MessageEvent<ViaResponse>) => {
      const m = ev.data;
      if (m.id !== id) return;
      this.cancel();
      if (m.type === 'field3d') {
        this.cache = { key, field: m.field };
        this.onDone(key, m.field);
      } else if (m.type === 'error') this.onDone(key, null, m.message);
    };
    w.onerror = () => {
      this.cancel();
      this.onDone(key, null, tl('Worker-Fehler'));
    };
    const req: ViaRequest = { type: 'field3d', id, stack: structuredClone(stack), params: { ...params }, precision };
    w.postMessage(req);
  }

  cancel(): void {
    this.w?.terminate();
    this.w = null;
    this.running = null;
  }
}

export class ViaBatch {
  private w: Worker | null = null;
  private id = 0;

  target(
    stack: Stackup,
    params: ViaParams,
    key: ViaTargetKey,
    target: number,
    levels: number[],
    onStep: (x: number, z: number) => void,
  ): Promise<ViaTargetResult> {
    this.cancel();
    const w = (this.w = makeWorker());
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      w.onmessage = (ev: MessageEvent<ViaResponse>) => {
        const m = ev.data;
        if (m.id !== id) return;
        if (m.type === 'targetStep') onStep(m.x, m.z);
        else if (m.type === 'target') {
          resolve(m.result);
          this.cancel();
        } else if (m.type === 'error') {
          reject(new Error(m.message));
          this.cancel();
        }
      };
      w.onerror = () => {
        reject(new Error(tl('Worker-Fehler')));
        this.cancel();
      };
      const req: ViaRequest = { type: 'target', id, stack: structuredClone(stack), params: { ...params }, key, target, levels };
      w.postMessage(req);
    });
  }

  get running(): boolean {
    return this.w !== null;
  }

  cancel(): void {
    this.w?.terminate();
    this.w = null;
  }
}
