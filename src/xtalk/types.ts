// Crosstalk between an aggressor and a victim line in the same cross-section.
// All lengths in mm, rise time in ps, resistances in Ω, frequencies in GHz.

import type { Params } from '../core/types';
import type { FieldData } from '../core/types';

/** how the line ends are terminated */
export type XTerm = 'matched' | 'series' | 'custom';

/**
 * The trace tool's cross-section (dielectrics, copper, etching, solder mask),
 * whose `diff`, `w` and `s` describe the aggressor, plus the victim, the
 * arrangement and the signal. On 'broadside' (here: the victim on the
 * neighbouring layer, a dual stripline) `offset` is the lateral offset
 * between the aggressor and the victim.
 */
export interface XParams extends Params {
  /** the victim is built like the aggressor */
  vicSame: boolean;
  vicDiff: boolean;
  wv: number;
  sv: number;
  /** edge-to-edge spacing aggressor ↔ victim on the same layer */
  gap: number;
  /** a second, identical aggressor on the other side of the victim */
  both: boolean;
  /** a grounded guard trace in the middle of the spacing */
  guard: boolean;
  wg: number;
  /** coupled length (mm) */
  len: number;
  /** 10–90 % rise time of the aggressor step (ps) */
  rise: number;
  /** aggressor step at the line input (mV; differential for a pair) */
  swing: number;
  term: XTerm;
  /** custom terminations (Ω; pairs: differential, as two R/2 to ground) */
  rSrc: number;
  rLoad: number;
  rNear: number;
  rFar: number;
  /** upper end of the frequency plot (GHz) */
  fMax: number;
}

/** parameters that only change the line model, not the cross-section */
export const SIGNAL_KEYS = ['len', 'rise', 'swing', 'term', 'rSrc', 'rLoad', 'rNear', 'rFar', 'fMax'] as const;
export type SignalKey = (typeof SIGNAL_KEYS)[number];

/** a line group: the aggressor, the victim or the second aggressor */
export type Role = 'a' | 'v' | 'a2';

export interface CondInfo {
  role: Role;
  /** polarity within a pair (+1 for single lines) */
  sign: 1 | -1;
}

export interface XLayout {
  /** per conductor (conductor c is index c−1) */
  conds: CondInfo[];
  aggDiff: boolean;
  vicDiff: boolean;
  /** number of guard traces */
  guards: number;
  /** the victim lies on the neighbouring layer */
  stacked: boolean;
}

/** solved cross-section: per-unit-length matrices (F/m), extrapolated */
export interface XSolve {
  n: number;
  C: number[];
  Cv: number[];
  /** finest mesh level (for the uncertainty) */
  Cfine: number[];
  relErr: number;
  levels: number[];
  nodes: number;
  ms: number;
  layout: XLayout;
  field?: FieldData;
}
