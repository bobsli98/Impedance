/// <reference lib="webworker" />
import { compute, quantity } from '../core/compute';
import { runTask } from '../core/solve';
import { sweepPoint, solveTarget, sensitivity } from '../core/batch';
import type { WorkerRequest, WorkerResponse } from './protocol';

const post = (m: WorkerResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    switch (req.type) {
      case 'solve': {
        const r = compute(req.params, req.levels, req.field);
        const transfer: Transferable[] = [];
        if (r.field) {
          const f = r.field;
          transfer.push(f.xy.buffer, f.tri.buffer, f.erTri.buffer);
          f.phi.forEach((a) => transfer.push(a.buffer));
          f.emag.forEach((a) => transfer.push(a.buffer));
          f.eTri.forEach((a) => transfer.push(a.buffer));
        }
        post({ type: 'solve', id: req.id, result: r }, transfer);
        break;
      }
      case 'task': {
        const r = runTask(req.st, req.spec);
        const transfer: Transferable[] = [];
        if (r.field) {
          const f = r.field;
          transfer.push(f.xy.buffer, f.tri.buffer, f.erTri.buffer, f.inside.buffer, f.u.buffer);
        }
        post({ type: 'task', id: req.id, result: r }, transfer);
        break;
      }
      case 'sweep': {
        for (let i = 0; i < req.values.length; i++) {
          const pt = sweepPoint(req.params, req.key, req.values[i], req.levels, req.quantity);
          post({ type: 'sweepPoint', id: req.id, index: req.indices[i], point: pt });
        }
        post({ type: 'done', id: req.id });
        break;
      }
      case 'target': {
        const r = solveTarget(req.params, req.key, req.quantity, req.target, (x, z) =>
          post({ type: 'targetStep', id: req.id, x, z }),
        );
        post({ type: 'target', id: req.id, result: r });
        break;
      }
      case 'sens': {
        if (req.nominal) post({ type: 'nominal', id: req.id, z: quantity(compute(req.params, req.levels).best, req.quantity) });
        for (const key of req.keys) {
          const s = sensitivity(req.params, key, req.quantity, req.levels);
          post({ type: 'sens', id: req.id, result: s });
        }
        post({ type: 'done', id: req.id });
        break;
      }
    }
  } catch (e) {
    post({ type: 'error', id: req.id, message: String((e as Error).message ?? e) });
  }
};
