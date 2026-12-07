// The model of a trace profile in a channel: line figures and conductor
// losses, with hatched reference planes from the precise unit cell.

import { computeHatched } from '../core/compute';
import { traceSummary } from '../suite/summaries';
import { condModel } from './loss';
import type { TraceModel } from './resolve';
import type { Params } from '../core/types';

export function traceModelOf(params: Params, levels: [number, number], key: string): TraceModel {
  const r = computeHatched(params, levels, 'fine');
  return { ...traceSummary(r, key, true), cond: condModel(params, levels, r.hatch?.corr.loss) };
}
