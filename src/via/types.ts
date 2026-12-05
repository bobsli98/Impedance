// Via tool: parameters and results. Lengths in mm, frequencies in GHz.

export type ViaKind = 'through' | 'blind' | 'micro';
export type AntipadShape = 'round' | 'oval';

export interface ViaParams {
  diff: boolean;
  kind: ViaKind;
  /** drill span: first and last copper layer the barrel connects (0-based) */
  from: number;
  to: number;
  /** layers where the signal trace enters and leaves */
  entry: number;
  exit: number;
  /** drill (barrel outer) diameter */
  drill: number;
  pad: number;
  antipad: number;
  /** pairs: one round antipad per via or a shared oval (stadium) */
  antipadShape: AntipadShape;
  /** keep non-functional pads on unused layers */
  nfp: boolean;
  /** centre distance of a pair */
  pitch: number;
  /** number of return (ground) vias */
  gnd: number;
  /** centre distance signal via – ground via */
  gndDist: number;
  gndDrill: number;
  /** remove the stub above the upper / below the lower signal layer */
  bdTop: boolean;
  bdBot: boolean;
  /** remaining stub after back-drilling */
  stubRest: number;
  /** back-drill diameter */
  bdDia: number;
  /** port reference impedance (single-ended, differential) */
  zRef: number;
  zRefDiff: number;
  /** frequency for the reported S-parameters */
  fEval: number;
  /** upper end of the frequency plot */
  fMax: number;
  /** 10–90 % rise time of the TDR step */
  rise: number;
}

/** One slice of the via's transmission-line model along z. */
export interface Slice {
  z0: number;
  z1: number;
  /** capacitance of the slice to ground (F), inductance (H) */
  C: number;
  L: number;
  tand: number;
  /** part of the signal path between the ports, or a stub */
  part: 'top' | 'path' | 'bot';
}

export interface ModeLine {
  slices: Slice[];
  /** totals over the signal path between the ports */
  Lpath: number;
  Cpath: number;
  /** stub totals (both stubs) */
  Cstub: number;
  Lstub: number;
  /** delay through the path (s) */
  tpath: number;
  /** one-way delay of the longer stub (s) */
  tstubTop: number;
  tstubBot: number;
  /** √(L/C) of the signal path */
  zpath: number;
  /** total charge on the via at 1 V (F) */
  Ctotal: number;
  /** equivalent radii used in the axisymmetric model */
  Rshell: number;
  rAp: number;
}

export interface RZField {
  r: Float64Array;
  z: Float64Array;
  /** potential per node (nr*nz, row-major by z) */
  u: Float32Array;
  /** cell material: 0 dielectric, 1 signal, 2 ground */
  cell: Uint8Array;
  er: Float32Array;
}

export interface SliceField {
  /** sampling grid */
  x0: number;
  y0: number;
  dx: number;
  nx: number;
  ny: number;
  /** |E| and potential per sample, NaN inside conductors */
  e: Float32Array;
  phi: Float32Array;
  label: string;
}

export interface ViaResult {
  diff: boolean;
  /** single-ended or odd mode (per via) */
  odd: ModeLine;
  /** even mode (pairs with return vias) */
  even?: ModeLine;
  /** headline: Z of the signal path (SE) or 2·Z_odd (pair) */
  zvia: number;
  zcm?: number;
  /** loop inductance and capacitance (SE), or the differential values */
  L: number;
  C: number;
  delay: number;
  /** quarter-wave resonance of the longer stub (GHz), Infinity without stub */
  fStub: number;
  /** stub length of the longer stub (mm) */
  stubLen: number;
  /** relative change between the two mesh levels */
  relErr: number;
  levels: number[];
  /** gap/plane equivalent radii from the 2D slices */
  slices2d?: { gapR: number[]; planeR: number[] };
  field?: { rz: RZField; top?: SliceField[] };
  warnings: string[];
  ms: number;
}
