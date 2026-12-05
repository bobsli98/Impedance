// Computes the profiles for the report that have no current result.

import { compute } from '../core/compute';
import { computeVia } from '../via/compute';
import type { Params } from '../core/types';
import type { ViaParams } from '../via/types';
import type { Stackup } from './stackup';
import { traceSummary, viaSummary } from './summaries';

export type ReportJob =
  | { id: number; kind: 'trace'; key: string; params: Params; levels: [number, number] }
  | { id: number; kind: 'via'; key: string; stack: Stackup; params: ViaParams; levels: number[] };

self.onmessage = (e: MessageEvent<ReportJob>) => {
  const j = e.data;
  try {
    const summary = j.kind === 'trace' ? traceSummary(compute(j.params, j.levels), j.key, true) : viaSummary(computeVia(j.stack, j.params, j.levels), j.params, j.key, true);
    (self as unknown as Worker).postMessage({ id: j.id, ok: true, summary });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: j.id, ok: false, error: String((err as Error).message ?? err) });
  }
};
