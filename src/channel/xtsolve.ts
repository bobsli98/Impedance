// The cross-section of an aggressor's crosstalk profile, solved for the
// channel (in a worker): only the per-unit-length matrices are kept.

import type { XParams } from '../xtalk/types';
import { solveX } from '../xtalk/solve';
import type { XtSol } from './xt';

export function xtSol(params: XParams, levels: number[]): XtSol {
  const s = solveX(params, levels);
  return { C: Array.from(s.C), Cv: Array.from(s.Cv), layout: s.layout, relErr: s.relErr };
}
