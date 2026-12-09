// Channel tool: a signal path from the profiles of the other tools (traces,
// vias) and simple parts, cascaded. Lengths in mm, time in ps, frequencies in
// GHz, data rate in Gbit/s.

/**
 * which way an aggressor's signal runs: as the channel's (its far-end
 * crosstalk reaches the receiver) or against it (its near-end crosstalk)
 */
export type XtDir = 'fext' | 'next';

/** a neighbouring signal along a trace, from a crosstalk profile */
export interface XtAgg {
  /** id of the crosstalk profile */
  ref: string;
  /** coupled length (mm), at most the trace's */
  len: number;
  dir: XtDir;
}

/** a trace profile of the project, over a length */
export interface TraceEl {
  id: string;
  kind: 'trace';
  /** id of the trace profile */
  ref: string;
  len: number;
  /** an aggressor running alongside */
  xt?: XtAgg;
}

/** a via profile of the project */
export interface ViaEl {
  id: string;
  kind: 'via';
  ref: string;
}

/** a line with its own values (cable, connector, a trace without a profile) */
export interface LineEl {
  id: string;
  kind: 'line';
  name: string;
  /** single-ended, or differential in a differential channel */
  z: number;
  eeff: number;
  len: number;
  tand: number;
  /** conductor attenuation at 1 GHz (dB/m), growing with √f */
  ac: number;
  /** an open stub hanging off the path (a branch of the trace, the unused end of a via barrel), not a piece of it */
  stub?: boolean;
}

/** a lumped part: series R and L, shunt C to ground (per line of a pair) */
export interface PartEl {
  id: string;
  kind: 'part';
  name: string;
  /** pF, nH, Ω */
  c: number;
  l: number;
  r: number;
}

export type ChElement = TraceEl | ViaEl | LineEl | PartEl;
export type ElementKind = ChElement['kind'];

export interface ChannelParams {
  /** differential channel: pairs throughout, Sdd and differential impedance */
  diff: boolean;
  /** port impedance (single-ended, differential) */
  zRef: number;
  zRefDiff: number;
  /** 10–90 % rise time of the source (ps) */
  rise: number;
  /** NRZ data rate (Gbit/s); the Nyquist frequency is half of it */
  rate: number;
  /** upper end of the frequency plot (GHz) */
  fMax: number;
  /** loss tangent of traces whose dielectrics are not known from the stackup */
  tand: number;
  /** frequency (GHz) at which εr and tan δ hold (data sheet); the dielectrics follow the causal Djordjevic-Sarkar model around it */
  fRef: number;
  /** conductor losses of the traces (skin effect, roughness) */
  cond: boolean;
  /** conductivity of the copper (MS/m) */
  sigma: number;
  /** RMS roughness of the copper surfaces (µm) */
  rq: number;
  elements: ChElement[];
}

export const DEFAULT_CHANNEL: ChannelParams = {
  diff: false,
  zRef: 50,
  zRefDiff: 100,
  rise: 35,
  rate: 10,
  fMax: 20,
  tand: 0.02,
  fRef: 1,
  cond: true,
  sigma: 58,
  rq: 1,
  elements: [],
};
