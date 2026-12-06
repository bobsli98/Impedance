// Computes the models of a channel's elements: the line figures of a trace
// profile (2D field solver), the line model of a via profile and the
// cross-section of an aggressor's crosstalk profile.

import { compute } from '../core/compute';
import { computeVia } from '../via/compute';
import { traceSummary } from '../suite/summaries';
import { condModel } from './loss';
import type { TraceModel } from './resolve';
import type { Params } from '../core/types';
import type { Stackup } from '../suite/stackup';
import type { ViaParams } from '../via/types';
import type { XParams } from '../xtalk/types';
import { xtSol } from './xtsolve';

export type ModelJob =
  | { id: number; kind: 'trace'; key: string; params: Params; levels: [number, number] }
  | { id: number; kind: 'via'; key: string; stack: Stackup; params: ViaParams; levels: number[] }
  | { id: number; kind: 'xtalk'; key: string; params: XParams; levels: number[] };

/** the line figures of a trace and its conductors */
function traceModel(params: Params, levels: [number, number], key: string): TraceModel {
  return { ...traceSummary(compute(params, levels), key, true), cond: condModel(params, levels) };
}

self.onmessage = (e: MessageEvent<ModelJob>) => {
  const j = e.data;
  try {
    const model = j.kind === 'trace' ? traceModel(j.params, j.levels, j.key) : j.kind === 'via' ? computeVia(j.stack, j.params, j.levels).odd : xtSol(j.params, j.levels);
    (self as unknown as Worker).postMessage({ id: j.id, ok: true, model });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: j.id, ok: false, error: String((err as Error).message ?? err) });
  }
};
