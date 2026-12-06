/// <reference lib="webworker" />
import { computeVia } from './compute';
import { solveViaTarget } from './batch';
import { computeField3D } from './field3d';
import type { ViaRequest, ViaResponse } from './protocol';

const post = (m: ViaResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (ev: MessageEvent<ViaRequest>) => {
  const req = ev.data;
  try {
    if (req.type === 'solve') {
      const result = computeVia(req.stack, req.params, req.levels);
      post({ type: 'result', id: req.id, result });
    } else if (req.type === 'field3d') {
      const field = computeField3D(req.stack, req.params, { precision: req.precision });
      post({ type: 'field3d', id: req.id, field }, [field.x.buffer, field.y.buffer, field.z.buffer, field.phi.buffer, field.cell.buffer]);
    } else {
      const result = solveViaTarget(req.stack, req.params, req.key, req.target, req.levels, (x, z) => post({ type: 'targetStep', id: req.id, x, z }));
      post({ type: 'target', id: req.id, result });
    }
  } catch (e) {
    post({ type: 'error', id: req.id, message: String((e as Error).message ?? e) });
  }
};
