// Pool of workers that solve whole cross-sections, one per request. Used by
// the sweeps and the spacing search; cancel() drops everything running.

import { CORES } from '../app/solverClient';
import type { XParams } from './types';
import type { XWorkerRequest, XWorkerResponse } from './xtalk.worker';
import { tl, workerName } from '../i18n';

export type XPoint = Extract<XWorkerResponse, { ok: true }> | Extract<XWorkerResponse, { ok: false }>;

interface Slot {
  w: Worker;
  busy: boolean;
  /** the request it is working on */
  id: number;
}

export class XBatch {
  private slots: Slot[] = [];
  private queue: { req: Omit<XWorkerRequest, 'id'>; done: (r: XPoint) => void }[] = [];
  private pending = new Map<number, (r: XPoint) => void>();
  private seq = 0;

  /** solve one cross-section */
  solve(params: XParams, levels: number[]): Promise<XPoint> {
    return new Promise((done) => {
      this.queue.push({ req: { params: { ...params }, levels }, done });
      this.pump();
    });
  }

  private pump(): void {
    while (this.queue.length) {
      let slot = this.slots.find((s) => !s.busy);
      if (!slot && this.slots.length < CORES) slot = this.spawn();
      if (!slot) return;
      const job = this.queue.shift()!;
      const id = ++this.seq;
      this.pending.set(id, job.done);
      slot.busy = true;
      slot.id = id;
      slot.w.postMessage({ ...job.req, id } as XWorkerRequest);
    }
  }

  private spawn(): Slot {
    const w = new Worker(new URL('./xtalk.worker.ts', import.meta.url), { type: 'module', name: workerName() });
    const slot: Slot = { w, busy: false, id: 0 };
    const finish = (id: number, r: XPoint) => {
      slot.busy = false;
      const f = this.pending.get(id);
      this.pending.delete(id);
      f?.(r);
      this.pump();
    };
    w.onmessage = (ev: MessageEvent<XWorkerResponse>) => finish(ev.data.id, ev.data);
    // a crashed worker (e.g. out of memory): its request fails, the worker is replaced
    w.onerror = (ev) => {
      ev.preventDefault();
      w.terminate();
      this.slots = this.slots.filter((s) => s !== slot);
      finish(slot.id, { id: slot.id, ok: false, error: ev.message || tl('Rechenfehler im Worker') });
    };
    this.slots.push(slot);
    return slot;
  }

  get running(): boolean {
    return this.pending.size > 0 || this.queue.length > 0;
  }

  /** stop everything; open requests resolve with an error */
  cancel(): void {
    for (const s of this.slots) s.w.terminate();
    this.slots = [];
    const open = [...this.pending.values(), ...this.queue.map((q) => q.done)];
    this.pending.clear();
    this.queue = [];
    for (const f of open) f({ id: 0, ok: false, error: tl('abgebrochen') });
  }
}
