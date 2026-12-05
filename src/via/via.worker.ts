/// <reference lib="webworker" />
import { computeVia } from './compute';
import { solveViaTarget } from './batch';
import type { ViaRequest, ViaResponse } from './protocol';

const post = (m: ViaResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (ev: MessageEvent<ViaRequest>) => {
  const req = ev.data;
  try {
    if (req.type === 'solve') {
      const result = computeVia(req.stack, req.params, req.levels, { wantField: req.field });
      const transfer: Transferable[] = [];
      const f = result.field;
      if (f) {
        transfer.push(f.rz.u.buffer, f.rz.cell.buffer, f.rz.er.buffer, f.rz.r.buffer, f.rz.z.buffer);
        for (const s of f.top ?? []) transfer.push(s.e.buffer, s.phi.buffer);
      }
      post({ type: 'result', id: req.id, result }, transfer);
    } else {
      const result = solveViaTarget(req.stack, req.params, req.key, req.target, req.levels, (x, z) => post({ type: 'targetStep', id: req.id, x, z }));
      post({ type: 'target', id: req.id, result });
    }
  } catch (e) {
    post({ type: 'error', id: req.id, message: String((e as Error).message ?? e) });
  }
};
