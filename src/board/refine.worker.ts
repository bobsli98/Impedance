/// <reference lib="webworker" />
// One cross-section of the board with the field solver of the trace tool
// (refine.ts hands them out): the parameters in, the impedance out (Zdiff for
// a pair, else Z0; NaN if it fails).

import { compute, headline } from '../core/compute';
import { DEFAULT_PARAMS } from '../app/defaults';
import { sanitize } from '../app/paramDefs';
import type { Params } from '../core/types';

self.onmessage = (ev: MessageEvent<{ p: Partial<Params> }>) => {
  let z = NaN;
  try {
    const q = { ...DEFAULT_PARAMS, ...ev.data.p } as Params;
    sanitize(q);
    z = headline(compute(q, [2, 3]).best);
  } catch {
    /* reported as NaN: the formula stays */
  }
  (self as unknown as Worker).postMessage({ z });
};
