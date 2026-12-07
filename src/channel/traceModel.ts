// The model of a trace profile in a channel: line figures, conductor losses
// (hatched reference planes from the precise unit cell) and where the field
// energy lies, which weights the dielectrics' loss tangents.

import { computeHatched } from '../core/compute';
import { traceSummary } from '../suite/summaries';
import { condModel } from './loss';
import { dielShares } from '../core/dielShare';
import type { TraceModel } from './resolve';
import type { Params } from '../core/types';

export function traceModelOf(params: Params, levels: [number, number], key: string): TraceModel {
  const r = computeHatched(params, levels, 'fine');
  return { ...traceSummary(r, key, true), cond: condModel(params, levels, r.hatch?.corr.loss), diel: dielShares(params, levels[1]) };
}
