// Shared types for geometry, solver and UI.
// All internal lengths are in millimetres.

export type Topology = 'microstrip' | 'embedded' | 'stripline' | 'broadside';
export type WidthRef = 'base' | 'narrow' | 'mid';
/** how the sidewall is specified; a rectangle is Δ = 0 (or θ = 90°) */
export type EtchMode = 'delta' | 'angle' | 'factor';

export interface Params {
  topology: Topology;
  diff: boolean;
  /** nominal trace width (at the reference side); both traces of a pair are equal */
  w: number;
  /** edge-to-edge spacing at the reference side (edge-coupled pairs) */
  s: number;
  /** copper thickness */
  t: number;
  widthRef: WidthRef;
  etchMode: EtchMode;
  etchDelta: number; // per side
  etchAngle: number; // degrees, sidewall angle vs. horizontal
  etchFactor: number; // T / delta
  /** dielectric below the trace(s) */
  h1: number;
  er1: number;
  /** dielectric above the trace(s) */
  h2: number;
  er2: number;
  /** broadside: separation between the traces */
  hs: number;
  ers: number;
  /** broadside: lateral offset between trace centres */
  offset: number;
  /** stripline: keep the trace centred */
  symmetric: boolean;
  /** stripline / embedded: the dielectric the trace was etched on (its base side) */
  traceOn: 'lower' | 'upper';
  /** broadside: the core (which carries both traces) lies between them */
  coreBetween: boolean;
  /** solder mask (microstrip) */
  mask: boolean;
  maskEr: number;
  c1: number; // over substrate
  c2: number; // over trace (top and sides)
  c3: number; // between the traces of a pair
  /** hatched reference planes ('top' only where there is an upper plane) */
  hatch: 'off' | 'bottom' | 'top' | 'both';
  /** 45: bars at ±45° to the trace, 90: along and across it */
  hatchAngle: number;
  /** centre-to-centre distance of the bars */
  hatchPitch: number;
  /** bar width */
  hatchBar: number;
  /** lateral position of a bar crossing relative to the trace (pair) centre */
  hatchOffset: number;
  /** dielectric behind a hatched plane, then air or a solid plane */
  hatchBackH: number;
  hatchBackEr: number;
  hatchBackGnd: boolean;
  /** coplanar ground: a ground strip on the trace's own layer, left and right (not broadside) */
  cpw: boolean;
  /** gap from the outer trace edge to the ground strip (reference side, like S); on the right when the left differs */
  cpwG: number;
  /** the left strip: at the same gap, at a gap of its own (cpwGL), or none (ground on one side only) */
  cpwLeft: 'same' | 'other' | 'none';
  cpwGL: number;
  /** width of each ground strip */
  cpwW: number;
}

/** where a dielectric lies: on the reference side of the trace (H₁), on the far side (H₂), between the two traces of a broadside pair (Hₛ) */
export type DielRole = 'lower' | 'upper' | 'between';

export interface DielectricLayer {
  y0: number;
  y1: number;
  er: number;
  name: string;
  role?: DielRole;
}

export interface TraceShape {
  /** centre x */
  cx: number;
  /** bottom y */
  yb: number;
  /** thickness */
  t: number;
  /** width at the bottom face */
  wb: number;
  /** width at the top face */
  wt: number;
  /** conductor number, 1-based (0 for a grounded trace) */
  cond: number;
  /** a trace tied to ground (guard trace): part of the reference, not a conductor of its own */
  ground?: boolean;
}

export interface MaskSpec {
  er: number;
  /** substrate surface the mask sits on */
  y0: number;
  c1: number;
  c2: number;
  c3: number;
}

export interface Structure {
  layers: DielectricLayer[];
  traces: TraceShape[];
  mask: MaskSpec | null;
  /** y of the upper reference plane, or null when the structure is open (air above) */
  topGround: number | null;
  nCond: number;
  /** smallest relevant geometric dimension, drives mesh density */
  minDim: number;
  /** a characteristic size of the whole structure */
  extent: number;
}

export interface MeshQuality {
  /** refinement level, 1 = coarse/live, 2 = normal, 3 = fine, 4 = very fine */
  level: number;
}

export interface SolveResult {
  nCond: number;
  /** Maxwell capacitance matrix with dielectrics, F/m (row-major nCond x nCond) */
  C: number[];
  /** Maxwell capacitance matrix in vacuum, F/m */
  C0: number[];
  /** inductance matrix, H/m */
  L: number[];
  // single-ended (or per-line for pairs)
  z0: number;
  eeff: number;
  // differential quantities (nCond === 2)
  zdiff?: number;
  zcomm?: number;
  zodd?: number;
  zeven?: number;
  eeffOdd?: number;
  eeffEven?: number;
  /** characteristic impedance matrix (nCond===2) */
  Zc?: number[];
  nodes: number;
  iterations: number;
  ms: number;
}

export interface FieldData {
  /** node coordinates [x0,y0,x1,y1,...] in mm */
  xy: Float32Array;
  tri: Uint32Array;
  /** potential per node, one array per mode */
  phi: Float32Array[];
  /** |E| per node (V/mm per V excitation), one array per mode */
  emag: Float32Array[];
  /** per-element Ex, Ey for each mode (packed ex,ey) */
  eTri: Float32Array[];
  /** per-element relative permittivity */
  erTri: Float32Array;
  /** a cut through a 3D solution: per-element Ez of each mode (the field across the cut) */
  ezTri?: Float32Array[];
  /** a cut through a 3D solution: per-element conductor (0 none, c conductor c, 255 ground) */
  solidTri?: Uint8Array;
  /** a cut through a 3D solution: its position along the line (mm) */
  cutZ?: number;
  /** names of the excitations, in the interface's language: for display only */
  modeNames: string[];
  /** conductor voltages of each excitation (conductor 1 first): what the views go by */
  modeW?: number[][];
  /** potential range of each mode (the colour scale of the potential view) */
  ranges?: [number, number][];
  bounds: { x0: number; x1: number; y0: number; y1: number };
}
