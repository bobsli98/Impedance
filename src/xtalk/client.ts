// Pool of workers that solve whole cross-sections, one per request. Used by
// the sweeps and the spacing search; cancel() drops everything running.

import { CORES } from '../app/solverClient';
import type { XParams } from './types';
import type { XWorkerRequest, XWorkerResponse } from './xtalk.worker';

export type XPoint = Extract<XWorkerResponse, { ok: true }> | Extract<XWorkerResponse, { ok: false }>;

interface Slot {
  w: Worker;
  busy: boolean;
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
      if (!slot && this.slots.length < CORES) {
        const w = new Worker(new URL('./xtalk.worker.ts', import.meta.url), { type: 'module' });
        slot = { w, busy: false };
        const sl = slot;
        w.onmessage = (ev: MessageEvent<XWorkerResponse>) => {
          sl.busy = false;
          const f = this.pending.get(ev.data.id);
          this.pending.delete(ev.data.id);
          f?.(ev.data);
          this.pump();
        };
        w.onerror = () => {
          sl.busy = false;
          this.pump();
        };
        this.slots.push(slot);
      }
      if (!slot) return;
      const job = this.queue.shift()!;
      const id = ++this.seq;
      this.pending.set(id, job.done);
      slot.busy = true;
      slot.w.postMessage({ ...job.req, id } as XWorkerRequest);
    }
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
    for (const f of open) f({ id: 0, ok: false, error: 'abgebrochen' });
  }
}
