// Computes the profiles for the report that have no current result.

import { compute } from '../core/compute';
import { computeVia } from '../via/compute';
import type { Params } from '../core/types';
import type { ViaParams } from '../via/types';
import type { Stackup } from './stackup';
import { traceSummary, viaSummary, xtalkSummary } from './summaries';
import type { XParams } from '../xtalk/types';
import { solveX } from '../xtalk/solve';
import { analyse } from '../xtalk/mtl';

export type ReportJob =
  | { id: number; kind: 'trace'; key: string; params: Params; levels: [number, number] }
  | { id: number; kind: 'via'; key: string; stack: Stackup; params: ViaParams; levels: number[] }
  | { id: number; kind: 'xtalk'; key: string; params: XParams; levels: number[] };

function summarise(j: ReportJob) {
  if (j.kind === 'trace') return traceSummary(compute(j.params, j.levels), j.key, true);
  if (j.kind === 'via') return viaSummary(computeVia(j.stack, j.params, j.levels), j.params, j.key, true);
  const sol = solveX(j.params, j.levels);
  return xtalkSummary(sol, analyse(sol.C, sol.Cv, sol.layout, j.params).fig, j.key, true);
}

self.onmessage = (e: MessageEvent<ReportJob>) => {
  const j = e.data;
  try {
    const summary = summarise(j);
    (self as unknown as Worker).postMessage({ id: j.id, ok: true, summary });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: j.id, ok: false, error: String((err as Error).message ?? err) });
  }
};
