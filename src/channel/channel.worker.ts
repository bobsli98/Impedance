// Computes the models of a channel's elements: the line figures of a trace
// profile (2D field solver) and the line model of a via profile.

import { compute } from '../core/compute';
import { computeVia } from '../via/compute';
import { traceSummary } from '../suite/summaries';
import type { Params } from '../core/types';
import type { Stackup } from '../suite/stackup';
import type { ViaParams } from '../via/types';

export type ModelJob =
  | { id: number; kind: 'trace'; key: string; params: Params; levels: [number, number] }
  | { id: number; kind: 'via'; key: string; stack: Stackup; params: ViaParams; levels: number[] };

self.onmessage = (e: MessageEvent<ModelJob>) => {
  const j = e.data;
  try {
    const model = j.kind === 'trace' ? traceSummary(compute(j.params, j.levels), j.key, true) : computeVia(j.stack, j.params, j.levels).odd;
    (self as unknown as Worker).postMessage({ id: j.id, ok: true, model });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: j.id, ok: false, error: String((err as Error).message ?? err) });
  }
};
