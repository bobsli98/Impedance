// The board as read from an IPC-2581 file, reduced to what the impedance check
// needs: the copper layers top to bottom, their copper (traces, areas, pads),
// the drill holes and the stackup the file brings. All lengths in millimetres.

/** a shape in board coordinates, as it is painted onto its layer */
export type Shape =
  /** polygon with holes: rings[0] is the outline, the others are cut out (even-odd) */
  | { k: 'poly'; rings: Float64Array[] }
  | { k: 'circle'; x: number; y: number; r: number }
  /** a stroke with round ends (a trace segment) */
  | { k: 'cap'; x1: number; y1: number; x2: number; y2: number; r: number };

export interface Paint {
  shape: Shape;
  /** net index (see Board.nets) */
  net: number;
  /** adds copper (true) or clears it (false) */
  pos: boolean;
  /** a pad (of a component pin or a via), not a trace or an area */
  pad?: boolean;
}

export interface CopperLayer {
  name: string;
  /** layerFunction from the file (CONDUCTOR, PLANE, SIGNAL, MIXED …) */
  fn: string;
  /** negative artwork: the layer is copper everywhere except where drawn */
  negative: boolean;
  /** what is drawn on the layer, in file order */
  paint: Paint[];
}

/** the trace segments of all layers, one entry per straight piece (arcs are split into chords) */
export interface Traces {
  n: number;
  layer: Int16Array;
  net: Int32Array;
  /** x1, y1, x2, y2 per segment */
  xy: Float64Array;
  /** width */
  w: Float64Array;
  /** segments of one Polyline/Arc are numbered alike: a path through its pieces */
  path: Int32Array;
}

export interface Hole {
  x: number;
  y: number;
  d: number;
  net: number;
  /** copper layers it spans (indices into Board.copper) */
  from: number;
  to: number;
  plated: boolean;
}

/** a pad of a component pin, where the file names the component */
export interface Pin {
  comp: string;
  net: number;
  x: number;
  y: number;
  layer: number;
}

/** a capacitor between two nets (its pins' nets), at the middle of its pins: a way for the return current between two planes */
export interface Bridge {
  name: string;
  x: number;
  y: number;
  a: number;
  b: number;
}

/** the stackup as the file gives it, between the copper layers; thickness 0 where the file has none */
export interface FileStack {
  /** copper thickness per copper layer */
  t: number[];
  /** dielectric between copper i and i+1: thickness, εr and tan δ where known */
  diel: { h: number; er: number | null; tand: number | null; name: string; core: boolean }[];
  /** every thickness is known (> 0) */
  complete: boolean;
  /** solder mask on the top and bottom side as the stackup gives it (thickness in mm, εr if known), null where it has none */
  mask?: { top: FileMask | null; bottom: FileMask | null };
  /** every sheet of the stackup top to bottom, as the file lists it (for the layer stack tab) */
  sheets?: FileSheet[];
}

/** one sheet of a file's stackup */
export interface FileSheet {
  name: string;
  /** thickness, mm (0: not given) */
  t: number;
  er: number | null;
  tand: number | null;
  kind: 'copper' | 'plane' | 'core' | 'prepreg' | 'mask' | 'finish' | 'polyimide' | 'adhesive';
  material: string;
}

export interface FileMask {
  t: number;
  er: number | null;
}

export interface Board {
  /** what made the file */
  software: string;
  revision: string;
  units: string;
  copper: CopperLayer[];
  nets: string[];
  traces: Traces;
  holes: Hole[];
  /** board outline (and cut-outs), if the file has one */
  outline: Float64Array[];
  /** component pins on the copper layers (empty where the file does not name them) */
  pins: Pin[];
  /** extent of everything drawn */
  bbox: [number, number, number, number];
  stack: FileStack;
  /** things the reader skipped or guessed */
  notes: string[];
}
