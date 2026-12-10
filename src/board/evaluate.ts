// From the runs (what each stretch of trace sees) and the stackup to the
// impedance of every stretch, a summary per net and the findings: where a
// trace has no reference, crosses a gap or a split in its reference plane,
// changes its reference, jumps in impedance, leaves its pair partner or runs
// along a plane edge. And the discontinuities that are no stretch of trace
// (discont.ts): pads whose impedance is far from the line's, the unused part
// of a via's barrel (stub) and branches or open ends of a trace.

import { FAR, type Runs } from './analyze';
import { ZModel, type Cpw, type Process } from './zmodel';
import { bboxOf, type Discontinuities } from './discont';
import type { Bridge, Hole, Traces } from './types';
import { layerZ, spanDiel, type Stackup } from '../suite/stackup';

export interface Targets {
  /** single-ended target (Ω) */
  zse: number;
  /** differential target (Ω) */
  zdiff: number;
  /** tolerance (fraction, 0.1 = ±10 %) */
  tol: number;
  /** stretches shorter than this (mm) are left out, except gap crossings (pads, stubs and branches have bounds of their own) */
  minLen: number;
  /** sidewall etch per side (mm): the traces are trapezoids, as drawn at their base; 0: rectangular */
  etch: number;
  /** solder mask on the outer layers (mm): on the substrate (0: none) and on the trace; its εr */
  mask: number;
  maskTr: number;
  maskEr: number;
  /**
   * rise time of the signals (ps, 10–90 %): short discontinuities (pads, stubs, branches, short steps)
   * are listed when they reflect as much at this edge as a long line at the edge of the tolerance; 0: by their impedance alone
   */
  tr: number;
  /** largest delay difference between the two lines of a pair (ps); 0: not checked */
  skew: number;
}

/** etch and mask as the trace tool starts with them */
export const DEFAULT_TARGETS: Targets = { zse: 50, zdiff: 100, tol: 0.1, minLen: 1, etch: 0.0125, mask: 0.02, maskTr: 0.015, maskEr: 3.5, tr: 50, skew: 5 };

/** speed of light (mm/ps) */
export const C_MM_PS = 0.299792458;

/**
 * Peak reflection of a short stretch of impedance z (delay τ, ps) in a line of zn, at an edge of tr (ps, 10–90 %):
 * Γ while the stretch is longer than the edge; shorter, its excess inductance and capacitance,
 * τ·(z/zn − zn/z)/2, over the edge (a Gaussian edge's steepest slope is about 1/tr).
 */
export function reflection(z: number, zn: number, tau: number, tr: number): number {
  const g = (z - zn) / (z + zn);
  if (!(tr > 0)) return g;
  const k = (tau * (z / zn - zn / z)) / 2;
  return Math.sign(g) * Math.min(Math.abs(k) / tr, Math.abs(g));
}

/**
 * Peak reflection of an open stub of delay τ (ps) hanging on a line of the same impedance: at slow edges a capacitance
 * τ/Z, Z·C/(2·tr) = τ/(2·tr); at most the third of the junction (the line seen in parallel with the stub). 0 without an edge.
 */
export const stubReflection = (tau: number, tr: number): number => (tr > 0 ? -Math.min(tau / (2 * tr), 1 / 3) : 0);

/** the reflection of a long line at the edge of the tolerance: what a short discontinuity must reach to be listed */
export const reflLimit = (tol: number): number => tol / (2 + tol);

/** the fabrication the targets describe: etch and solder mask */
export const procOf = (tg: Targets): Process => ({ etch: tg.etch, mask: tg.mask > 0 ? { c1: tg.mask, c2: tg.maskTr, er: tg.maskEr } : null });

export type IssueKind = 'noref' | 'split' | 'slot' | 'void' | 'netchg' | 'retpath' | 'zstep' | 'unpaired' | 'skew' | 'pad' | 'branch' | 'stub' | 'antipad' | 'edge';
export const ISSUE_ORDER: IssueKind[] = ['noref', 'split', 'slot', 'netchg', 'void', 'retpath', 'zstep', 'unpaired', 'skew', 'pad', 'branch', 'edge', 'stub', 'antipad'];
export const SEVERITY: Record<IssueKind, 0 | 1 | 2> = { noref: 0, split: 0, slot: 0, netchg: 0, void: 1, retpath: 1, zstep: 1, unpaired: 1, skew: 1, pad: 1, branch: 1, edge: 2, stub: 2, antipad: 2 };

/** via stubs shorter than this (mm) are not listed: their quarter wave lies far above 50 GHz */
export const STUB_MIN = 0.5;
/** branches and open ends shorter than this (mm, at least twice the trace width) are not listed */
export const BRANCH_MIN = 0.3;
/** speed of light in mm·GHz */
const C0 = 299.792458;

export interface Issue {
  kind: IssueKind;
  net: number;
  layer: number;
  /** length of the stretch (mm) */
  len: number;
  /** where it is: the middle of the stretch, and its extent */
  x: number;
  y: number;
  box: [number, number, number, number];
  /** impedance there and the net's usual value (effective: differential for pairs) */
  z: number;
  zNet: number;
  /** reference layer / net involved (for the text) */
  refLayer: number;
  refNet: number;
  /** the usual reference net (for a change of reference net) */
  fromNet: number;
  /** what differs from the usual stretch of this net, for a jump in impedance; for a pad: the plane below it is cut out */
  cause: 'width' | 'ref' | 'gap' | 'layer' | 'cutout' | '';
  w: number;
  runs: number[];
  /** pads, stubs and branches: index into Discontinuities.pads / vias / branches */
  site?: number;
  /** stubs and branches: quarter-wave resonance (GHz); stubs: the layer the stub ends at, 'open': an open end */
  f?: number;
  end?: number;
  open?: boolean;
  /** a pad, via stub or tee on a single-ended net: there is one at nearly every pin, listed only for the nets asked for */
  minor?: boolean;
  /** pads, stubs, branches, steps: estimated peak reflection at the rise time of the targets (NaN without one) */
  refl?: number;
  /** skew: how much later this line of the pair arrives (ps); len is then its extra length of trace and via barrel (mm), refNet the partner */
  dt?: number;
  /**
   * return path at a via (site: the via): the return current leaves the plane fromLayer/fromNet for refLayer/refNet;
   * len is the distance to the nearest via (same net) or capacitor (between the two nets) that joins them, Infinity
   * when there is none within reach·4; reach is how near it should be
   */
  fromLayer?: number;
  reach?: number;
}

export interface NetSummary {
  net: number;
  diff: boolean;
  len: number;
  /** effective impedance: length-weighted median, min, max (Ω, NaN where no reference) */
  zMed: number;
  zMin: number;
  zMax: number;
  layers: number[];
  issues: number;
  /** delay along the whole net: traces and the via barrels between the layers it uses (ps); its length with the barrels (mm) */
  delay: number;
  path: number;
  /** pairs: delay minus the partner's (ps), NaN otherwise */
  skew: number;
}

export interface Evaluation {
  /** effective impedance per run (Ω), NaN without reference */
  zEff: Float64Array;
  /** single-ended impedance per run */
  zSe: Float64Array;
  /** per run: the pair is coupled there */
  coupled: Uint8Array;
  /** target of each run (Ω) */
  target: Float64Array;
  /** the issue a run belongs to (−1 none) */
  issueOf: Int32Array;
  issues: Issue[];
  nets: NetSummary[];
  model: ZModel;
  /** per run: the coplanar ground that counts (copper of a plane net beside it on its layer), null for none */
  cpw: (Cpw | null)[];
  /** per pad (Discontinuities.pads): effective impedance (NaN without reference), its target, its finding (−1 none) */
  padZ: Float64Array;
  padTarget: Float64Array;
  padIssue: Int32Array;
  /** per via (Discontinuities.vias): stub length (mm, the longer end), the layer it ends at (−1 none), its quarter-wave resonance (GHz) */
  stub: Float64Array;
  stubEnd: Int16Array;
  stubF: Float64Array;
}

export interface EvalInput {
  traces: Traces;
  runs: Runs;
  holes: Hole[];
  partner: Int32Array;
  nets: string[];
  disc?: Discontinuities;
  /** capacitors between two nets, for the return path at vias */
  caps?: Bridge[];
  /** nets that are planes or supplies: only their copper carries the return current between planes (all, if not given) */
  plane?: Uint8Array;
}

/** εeff of a trace on layer L without its references: the dielectric around it inside, the microstrip value outside */
function eeffOf(stack: Stackup, L: number, w: number): number {
  const nL = stack.cu.length;
  const inner = L > 0 && L < nL - 1;
  if (inner) return (stack.diel[L - 1].er * stack.diel[L - 1].h + stack.diel[L].er * stack.diel[L].h) / (stack.diel[L - 1].h + stack.diel[L].h);
  const dl = stack.diel[L === 0 ? 0 : nL - 2];
  if (!dl) return 1;
  return (dl.er + 1) / 2 + (dl.er - 1) / 2 / Math.sqrt(1 + (12 * dl.h) / Math.max(w, 1e-3));
}

const segLen = (T: Traces, s: number) => Math.hypot(T.xy[4 * s + 2] - T.xy[4 * s], T.xy[4 * s + 3] - T.xy[4 * s + 1]);

/** length-weighted median */
function wMedian(v: number[], w: number[]): number {
  const ix = v.map((_, i) => i).filter((i) => isFinite(v[i])).sort((a, b) => v[a] - v[b]);
  const tot = ix.reduce((s, i) => s + w[i], 0);
  let acc = 0;
  for (const i of ix) {
    acc += w[i];
    if (acc >= tot / 2) return v[i];
  }
  return NaN;
}

/**
 * Per run the coplanar ground that counts: copper beside the trace on its own
 * layer that belongs to a plane net (ground or a supply, decoupled to it), not
 * farther than CPW_REACH heights from it. A pair has it on its outer sides.
 */
export function coplanarOf(d: Pick<EvalInput, 'traces' | 'runs' | 'plane' | 'nets'>, model: ZModel): (Cpw | null)[] {
  const { traces: T, runs: R } = d;
  const out: (Cpw | null)[] = new Array(R.n).fill(null);
  if (!R.sgA) return out;
  // copper without a net is floating, not ground
  const isPlane = (net: number) => net >= 0 && !!d.nets[net] && (!d.plane || d.plane[net] === 1);
  for (let i = 0; i < R.n; i++) {
    const sides: { g: number; wg: number }[] = [];
    if (R.sgA[i] < FAR && isPlane(R.snA[i])) sides.push({ g: R.sgA[i], wg: R.swA[i] });
    if (R.sgB[i] < FAR && isPlane(R.snB[i])) sides.push({ g: R.sgB[i], wg: R.swB[i] });
    if (sides.length) out[i] = model.coplanar(T.layer[R.seg[i]], R.refA[i], R.refB[i], sides);
  }
  return out;
}

/** exact: field-solver values by cross-section (refine.ts), in place of the formulas */
export function evaluate(d: EvalInput, stack: Stackup, tg: Targets, exact?: ReadonlyMap<string, number>): Evaluation {
  const { traces: T, runs: R } = d;
  const model = new ZModel(stack, procOf(tg), exact);
  const n = R.n;
  const zEff = new Float64Array(n), zSe = new Float64Array(n), target = new Float64Array(n);
  const coupled = new Uint8Array(n);
  const len = new Float64Array(n);
  /** delay per run (ps) */
  const delay = new Float64Array(n);
  const cpw = coplanarOf(d, model);
  for (let i = 0; i < n; i++) {
    const s = R.seg[i];
    const v = model.get(T.layer[s], T.w[s], R.refA[i], R.refB[i], R.gap[i], R.pw[i], cpw[i]);
    const diff = d.partner[T.net[s]] >= 0;
    zSe[i] = v.z;
    coupled[i] = isFinite(v.zd) ? 1 : 0;
    zEff[i] = diff ? (isFinite(v.zd) ? v.zd : 2 * v.z) : v.z;
    target[i] = diff ? tg.zdiff : tg.zse;
    len[i] = segLen(T, s) * (R.t1[i] - R.t0[i]);
    delay[i] = (len[i] * Math.sqrt(isFinite(v.eeff) ? v.eeff : eeffOf(stack, T.layer[s], T.w[s]))) / C_MM_PS;
  }

  // ---------------------------------------------------------------- per net: usual references, impedance
  interface Acc {
    runs: number[];
  }
  const byNet = new Map<number, Acc>();
  for (let i = 0; i < n; i++) {
    const net = T.net[R.seg[i]];
    let a = byNet.get(net);
    if (!a) byNet.set(net, (a = { runs: [] }));
    a.runs.push(i);
  }
  /** usual (by length) reference layer+net on each side, per net and layer */
  const usual = new Map<string, { a: [number, number]; b: [number, number]; w: number; gap: number }>();
  const mode = (m: Map<string, number>) => {
    let best = '', bv = -1;
    for (const [k, v] of m) if (v > bv) [best, bv] = [k, v];
    return best;
  };
  // reference layers: the planes of the stackup (all layers, if it marks none). Copper
  // poured on a signal layer near a trace changes its impedance, but a gap in it is no
  // reference crossed while a plane lies behind it.
  const planeL = stack.cu.map((c) => c.role === 'plane');
  const anyPlane = planeL.some(Boolean);
  const isRefL = (k: number) => k >= 0 && (!anyPlane || !!planeL[k]);
  const zNet = new Map<number, number>();
  const nets: NetSummary[] = [];
  for (const [net, a] of byNet) {
    type Tally = Map<string, number>;
    const perLayer = new Map<number, { A: Tally; B: Tally; Ar: Tally; Br: Tally; W: Tally; G: Tally }>();
    for (const i of a.runs) {
      const L = T.layer[R.seg[i]];
      let p = perLayer.get(L);
      if (!p) perLayer.set(L, (p = { A: new Map(), B: new Map(), Ar: new Map(), Br: new Map(), W: new Map(), G: new Map() }));
      const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + len[i]);
      add(p.A, `${R.refA[i]},${R.netA[i]}`);
      add(p.B, `${R.refB[i]},${R.netB[i]}`);
      // the usual reference is a reference layer wherever the trace sees one on that side
      if (isRefL(R.refA[i])) add(p.Ar, `${R.refA[i]},${R.netA[i]}`);
      if (isRefL(R.refB[i])) add(p.Br, `${R.refB[i]},${R.netB[i]}`);
      add(p.W, String(T.w[R.seg[i]]));
      add(p.G, String(R.gap[i]));
    }
    for (const [L, p] of perLayer) {
      const pa = mode(p.Ar.size ? p.Ar : p.A).split(',').map(Number), pb = mode(p.Br.size ? p.Br : p.B).split(',').map(Number);
      usual.set(`${net}|${L}`, { a: [pa[0], pa[1]], b: [pb[0], pb[1]], w: Number(mode(p.W)), gap: Number(mode(p.G)) });
    }
    const zs = a.runs.map((i) => zEff[i]), ws = a.runs.map((i) => len[i]);
    const med = wMedian(zs, ws);
    zNet.set(net, med);
    let lo = Infinity, hi = -Infinity, tot = 0;
    for (const i of a.runs) {
      tot += len[i];
      if (len[i] < tg.minLen / 4 && a.runs.length > 1) continue; // slivers do not set the range
      if (isFinite(zEff[i])) [lo, hi] = [Math.min(lo, zEff[i]), Math.max(hi, zEff[i])];
    }
    nets.push({
      net,
      diff: d.partner[net] >= 0,
      len: tot,
      zMed: med,
      zMin: isFinite(lo) ? lo : NaN,
      zMax: isFinite(hi) ? hi : NaN,
      layers: [...perLayer.keys()].sort((x, y) => x - y),
      issues: 0,
      delay: a.runs.reduce((t, i) => t + delay[i], 0),
      path: tot,
      skew: NaN,
    });
  }

  // ---------------------------------------------------------------- holes, for antipads
  const HB = 1;
  const holeGrid = new Map<string, Hole[]>();
  for (const h of d.holes) {
    const k = `${Math.floor(h.x / HB)},${Math.floor(h.y / HB)}`;
    let a = holeGrid.get(k);
    if (!a) holeGrid.set(k, (a = []));
    a.push(h);
  }
  /** a hole through layer refL near the point: the copper missing there is its antipad (a blind via need not reach the trace's layer) */
  const nearHole = (x: number, y: number, refL: number) => {
    const i0 = Math.floor(x / HB), j0 = Math.floor(y / HB);
    for (let i = i0 - 1; i <= i0 + 1; i++)
      for (let j = j0 - 1; j <= j0 + 1; j++)
        for (const h of holeGrid.get(`${i},${j}`) ?? []) if (h.from <= refL && h.to >= refL && Math.hypot(h.x - x, h.y - y) < h.d / 2 + 0.6) return true;
    return false;
  };

  // ---------------------------------------------------------------- classify the runs
  const kind: (IssueKind | null)[] = new Array(n).fill(null);
  const ref = new Int32Array(n).fill(-1), refNet = new Int32Array(n).fill(-1), fromNet = new Int32Array(n).fill(-1);
  const cause: Issue['cause'][] = new Array(n).fill('');
  const point = (i: number): [number, number] => {
    const s = R.seg[i], t = (R.t0[i] + R.t1[i]) / 2;
    return [T.xy[4 * s] + (T.xy[4 * s + 2] - T.xy[4 * s]) * t, T.xy[4 * s + 1] + (T.xy[4 * s + 3] - T.xy[4 * s + 1]) * t];
  };
  for (let i = 0; i < n; i++) {
    const s = R.seg[i], net = T.net[s], L = T.layer[s];
    const u = usual.get(`${net}|${L}`)!;
    if (R.refA[i] < 0 && R.refB[i] < 0) {
      // over the antipad of a via no plane is left: a short stretch there is the usual breakout
      // (the antipads of the planes next to the trace's layer, which are its usual references)
      const [x, y] = point(i);
      const u0 = usual.get(`${net}|${L}`)!;
      const near = [u0.a[0], u0.b[0], L - 1, L + 1].some((r) => r >= 0 && nearHole(x, y, r));
      kind[i] = len[i] < 2.5 && near ? 'antipad' : 'noref';
      continue;
    }
    // each side against the usual reference of this net on this layer
    let k: IssueKind | null = null;
    for (const [r, rn, ur] of [
      [R.refA[i], R.netA[i], u.a],
      [R.refB[i], R.netB[i], u.b],
    ] as [number, number, [number, number]][]) {
      // copper on a layer that is no reference layer: no gap, split or change of net in it
      if (ur[0] < 0 || k === 'netchg' || !isRefL(ur[0])) continue;
      if (r === ur[0] && rn !== ur[1]) {
        k = 'netchg';
        ref[i] = r;
        refNet[i] = rn;
        fromNet[i] = ur[1];
      } else if (r !== ur[0] && !k && !(r >= 0 && Math.abs(r - L) < Math.abs(ur[0] - L))) {
        // (copper nearer than the usual reference, e.g. a wide trace crossing, is no gap)
        k = 'void';
        ref[i] = ur[0];
        refNet[i] = ur[1];
        const [x, y] = point(i);
        if (nearHole(x, y, ur[0])) k = 'antipad';
      }
    }
    if (k) {
      kind[i] = k;
      continue;
    }
    if (d.partner[net] >= 0 && u.gap >= 0 && !coupled[i]) {
      kind[i] = 'unpaired';
      continue;
    }
    const zn = zNet.get(net)!;
    if (isFinite(zEff[i]) && isFinite(zn) && Math.abs(zEff[i] - zn) > tg.tol * zn) {
      kind[i] = 'zstep';
      cause[i] = T.w[s] !== u.w ? 'width' : R.gap[i] !== u.gap ? 'gap' : 'layer';
      continue;
    }
    const v = model.get(L, T.w[s], R.refA[i], R.refB[i], R.gap[i], R.pw[i], cpw[i]);
    const eA = isRefL(R.refA[i]) && R.edgeA[i] < FAR && R.edgeA[i] < 2 * v.hA;
    const eB = isRefL(R.refB[i]) && R.edgeB[i] < FAR && R.edgeB[i] < 2 * v.hB;
    // the edge of an antipad next to the trace is no plane edge
    if ((eA || eB) && !nearHole(...point(i), eA ? R.refA[i] : R.refB[i])) {
      kind[i] = 'edge';
      ref[i] = eA ? R.refA[i] : R.refB[i];
      refNet[i] = eA ? R.netA[i] : R.netB[i];
    }
  }

  // ---------------------------------------------------------------- stretches: neighbouring runs of one path
  const issues: Issue[] = [];
  const issueOf = new Int32Array(n).fill(-1);
  const contiguous = (i: number, j: number) => {
    const a = R.seg[i], b = R.seg[j];
    if (a === b) return Math.abs(R.t1[i] - R.t0[j]) < 1e-6;
    return T.path[a] === T.path[b] && b === a + 1 && R.t1[i] > 0.999 && R.t0[j] < 0.001;
  };
  let i = 0;
  while (i < n) {
    const k = kind[i];
    if (!k) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && kind[j + 1] === k && contiguous(j, j + 1) && refNet[j + 1] === refNet[i]) j++;
    let L = 0;
    const list: number[] = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, zMax = NaN, zl = 0;
    for (let q = i; q <= j; q++) {
      L += len[q];
      list.push(q);
      const s = R.seg[q];
      for (const t of [R.t0[q], R.t1[q]]) {
        const x = T.xy[4 * s] + (T.xy[4 * s + 2] - T.xy[4 * s]) * t, y = T.xy[4 * s + 1] + (T.xy[4 * s + 3] - T.xy[4 * s + 1]) * t;
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
      if (len[q] > zl) [zl, zMax] = [len[q], zEff[q]];
    }
    // a short gap between two stretches on the same reference layer: a slot or split crossed
    let kk: IssueKind = k;
    if (k === 'void') {
      const before = i > 0 && contiguous(i - 1, i) ? i - 1 : -1;
      const after = j + 1 < n && contiguous(j, j + 1) ? j + 1 : -1;
      const onRef = (q: number) => q >= 0 && (R.refA[q] === ref[i] || R.refB[q] === ref[i]);
      if (onRef(before) && onRef(after)) {
        const nb = R.refA[before] === ref[i] ? R.netA[before] : R.netB[before];
        const na = R.refA[after] === ref[i] ? R.netA[after] : R.netB[after];
        kk = nb === na ? 'slot' : 'split';
      }
    }
    const keep = kk === 'slot' || kk === 'split' || L >= (kk === 'unpaired' ? 2 * tg.minLen : tg.minLen);
    if (keep) {
      const s = R.seg[i];
      const mid = list[Math.floor(list.length / 2)];
      const [mx, my] = point(mid);
      const idx = issues.length;
      for (const q of list) issueOf[q] = idx;
      issues.push({
        kind: kk,
        net: T.net[s],
        layer: T.layer[s],
        len: L,
        x: mx,
        y: my,
        box: [x0, y0, x1, y1],
        z: zMax,
        zNet: zNet.get(T.net[s]) ?? NaN,
        refLayer: ref[i],
        refNet: refNet[i],
        fromNet: fromNet[i],
        cause: cause[i],
        w: T.w[s],
        runs: list,
      });
    }
    i = j + 1;
  }
  // short steps against the edge: by their reflection
  if (tg.tr > 0) {
    const lim0 = reflLimit(tg.tol);
    for (let k = issues.length - 1; k >= 0; k--) {
      const is = issues[k];
      if (is.kind !== 'zstep' || !isFinite(is.z) || !isFinite(is.zNet)) continue;
      let tau = 0;
      for (const q of is.runs) tau += delay[q];
      is.refl = reflection(is.z, is.zNet, tau, tg.tr);
      if (Math.abs(is.refl) < lim0) issues.splice(k, 1);
    }
  }
  // ---------------------------------------------------------------- pads, via stubs, branches
  const D = d.disc ?? { pads: [], vias: [], branches: [] };
  const padZ = new Float64Array(D.pads.length).fill(NaN), padTarget = new Float64Array(D.pads.length);
  const lz = layerZ(stack);
  const nL = stack.cu.length;
  const lim = reflLimit(tg.tol);
  const mark = (is: Omit<Issue, 'zNet' | 'refLayer' | 'refNet' | 'fromNet' | 'cause' | 'runs'> & Partial<Issue>) =>
    issues.push({ zNet: NaN, refLayer: -1, refNet: -1, fromNet: -1, cause: '', runs: [], ...is });
  D.pads.forEach((p, i) => {
    const diff = d.partner[p.net] >= 0;
    const v = model.get(p.layer, p.w, p.refA, p.refB, p.gap, p.pw);
    padZ[i] = diff ? (isFinite(v.zd) ? v.zd : 2 * v.z) : v.z;
    padTarget[i] = diff ? tg.zdiff : tg.zse;
    const zn = zNet.get(p.net) ?? NaN;
    // the pads of vias belong to the via; a pad without reference sits on a trace without one (reported there)
    if (p.via || !isFinite(padZ[i]) || !isFinite(zn) || Math.abs(padZ[i] - zn) <= tg.tol * zn) return;
    // short against the edge: by its reflection
    const refl = reflection(padZ[i], zn, (p.len * Math.sqrt(isFinite(v.eeff) ? v.eeff : eeffOf(stack, p.layer, p.w))) / C_MM_PS, tg.tr);
    if (tg.tr > 0 && Math.abs(refl) < lim) return;
    // a reference farther than the trace's usual one: the plane is cut out below the pad
    const u = usual.get(`${p.net}|${p.layer}`);
    const far = (r: number, ur: number) => ur >= 0 && (r < 0 || Math.abs(r - p.layer) > Math.abs(ur - p.layer));
    const cut = !!u && (far(p.refA, u.a[0]) || far(p.refB, u.b[0]));
    mark({ kind: 'pad', net: p.net, layer: p.layer, len: p.len, x: p.x, y: p.y, box: bboxOf(p.shape), z: padZ[i], zNet: zn, w: p.w, cause: cut ? 'cutout' : '', site: i, minor: !diff, refl: tg.tr > 0 ? refl : NaN });
  });
  const stub = new Float64Array(D.vias.length), stubEnd = new Int16Array(D.vias.length).fill(-1), stubF = new Float64Array(D.vias.length).fill(NaN);
  D.vias.forEach((v, i) => {
    if (v.from < 0 || v.to >= nL) return;
    const up = v.lo > v.from ? lz.cuTop[v.lo] - lz.cuTop[v.from] : 0;
    const dn = v.hi < v.to ? lz.cuBot[v.to] - lz.cuBot[v.hi] : 0;
    const [len, end, at] = up >= dn ? [up, v.from, v.lo] : [dn, v.to, v.hi];
    stub[i] = len;
    if (!(len > 0)) return;
    stubEnd[i] = end;
    const er = spanDiel(stack, Math.min(end, at), Math.max(end, at)).er;
    stubF[i] = C0 / (4 * len * Math.sqrt(er));
    const refl = stubReflection((len * Math.sqrt(er)) / C_MM_PS, tg.tr);
    if (tg.tr > 0 ? -refl < lim : len < STUB_MIN) return;
    const r = 0.3;
    mark({ kind: 'stub', net: v.net, layer: at, len, x: v.x, y: v.y, box: [v.x - r, v.y - r, v.x + r, v.y + r], z: NaN, w: 0, site: i, end, f: stubF[i], minor: d.partner[v.net] < 0, refl: tg.tr > 0 ? refl : NaN });
  });
  D.branches.forEach((b, i) => {
    if (b.stub < Math.max(BRANCH_MIN, 2 * b.w)) return;
    const e = eeffOf(stack, b.layer, b.w);
    const refl = stubReflection((b.stub * Math.sqrt(e)) / C_MM_PS, tg.tr);
    if (tg.tr > 0 && -refl < lim) return;
    mark({ kind: 'branch', net: b.net, layer: b.layer, len: b.stub, x: b.x, y: b.y, box: b.box, z: NaN, zNet: zNet.get(b.net) ?? NaN, w: b.w, site: i, open: b.kind === 'open', f: C0 / (4 * b.stub * Math.sqrt(e)), minor: b.kind === 'tee' && d.partner[b.net] < 0, refl: tg.tr > 0 ? refl : NaN });
  });

  // ---------------------------------------------------------------- return path at the vias
  returnPaths(d, stack, tg, usual, len, mark);

  // ---------------------------------------------------------------- skew of the pairs: traces and via barrels
  const sumOf = new Map(nets.map((s) => [s.net, s]));
  for (const v of D.vias) {
    const s = sumOf.get(v.net);
    if (!s || !(v.hi > v.lo) || v.hi >= nL) continue;
    const h = Math.abs((lz.cuTop[v.hi] + lz.cuBot[v.hi]) / 2 - (lz.cuTop[v.lo] + lz.cuBot[v.lo]) / 2);
    s.delay += (h * Math.sqrt(spanDiel(stack, v.lo, v.hi).er)) / C_MM_PS;
    s.path += h;
  }
  for (const s of nets) {
    const o = sumOf.get(d.partner[s.net]);
    if (!s.diff || !o) continue;
    s.skew = s.delay - o.delay;
    if (!(tg.skew > 0) || !(s.skew > tg.skew)) continue;
    // where: on the later line, nearest the middle of the pair
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const mine = byNet.get(s.net)!.runs;
    for (const q of [...mine, ...byNet.get(o.net)!.runs]) {
      const g = R.seg[q];
      for (const k of [0, 2]) [x0, y0, x1, y1] = [Math.min(x0, T.xy[4 * g + k]), Math.min(y0, T.xy[4 * g + k + 1]), Math.max(x1, T.xy[4 * g + k]), Math.max(y1, T.xy[4 * g + k + 1])];
    }
    let best = mine[0], bd = Infinity;
    for (const q of mine) {
      const [x, y] = point(q);
      const dd = Math.hypot(x - (x0 + x1) / 2, y - (y0 + y1) / 2);
      if (dd < bd) [best, bd] = [q, dd];
    }
    const [mx, my] = point(best);
    const lay = new Map<number, number>();
    for (const q of mine) lay.set(T.layer[R.seg[q]], (lay.get(T.layer[R.seg[q]]) ?? 0) + len[q]);
    mark({ kind: 'skew', net: s.net, layer: [...lay].sort((a, b) => b[1] - a[1])[0][0], len: s.path - o.path, x: mx, y: my, box: [x0, y0, x1, y1], z: NaN, w: 0, refNet: o.net, dt: s.skew });
  }

  // most important first: the pairs' before the minor ones; among pads the largest jump over the longest pad
  const weight = (is: Issue) => (is.minor ? 0 : 1e6) + (is.refl !== undefined && isFinite(is.refl) ? 1e3 * Math.abs(is.refl) : is.dt !== undefined ? is.dt : is.kind === 'pad' ? (is.len * Math.abs(is.z - is.zNet)) / is.zNet : is.len);
  issues.sort((a, b) => SEVERITY[a.kind] - SEVERITY[b.kind] || ISSUE_ORDER.indexOf(a.kind) - ISSUE_ORDER.indexOf(b.kind) || weight(b) - weight(a));
  // the runs and sites point at the sorted issues
  issueOf.fill(-1);
  issues.forEach((is, k) => is.runs.forEach((q) => (issueOf[q] = k)));
  const padIssue = new Int32Array(D.pads.length).fill(-1);
  issues.forEach((is, k) => is.kind === 'pad' && (padIssue[is.site!] = k));
  for (const is of issues) {
    if (is.kind === 'antipad' || is.minor) continue;
    const s = sumOf.get(is.net);
    if (s) s.issues++;
    // a skew is the pair's
    const o = is.kind === 'skew' ? sumOf.get(is.refNet) : undefined;
    if (o) o.issues++;
  }
  return { zEff, zSe, coupled, target, issueOf, issues, nets, model, cpw, padZ, padTarget, padIssue, stub, stubEnd, stubF };
}

/** how near a stitching via should be to a signal via (mm): the way there and back a third of the edge's length; without an edge 1.27 mm (50 mil) */
export function stitchReach(stack: Stackup, tr: number): number {
  if (!(tr > 0)) return 1.27;
  const er = spanDiel(stack, 0, stack.cu.length - 1).er;
  return Math.max(0.25, (tr * C_MM_PS) / Math.sqrt(er) / 6);
}
/** a capacitor between two planes may be farther: three times */
export const CAP_REACH = 3;

/**
 * Where a signal changes layers at a via, its return current changes planes too. Each plane it leaves (above or
 * below the trace at the via on its first layer) must be joined to one it arrives at (on its last layer): the same
 * plane, a via of the same net through both planes, or a capacitor between the two nets, near enough.
 */
function returnPaths(
  d: EvalInput,
  stack: Stackup,
  tg: Targets,
  usual: Map<string, { a: [number, number]; b: [number, number] }>,
  len: Float64Array,
  mark: (is: Omit<Issue, 'zNet' | 'refLayer' | 'refNet' | 'fromNet' | 'cause' | 'runs'> & Partial<Issue>) => void,
): void {
  const D = d.disc;
  if (!D || !D.vias.length) return;
  const { traces: T, runs: R } = d;
  const rVia = stitchReach(stack, tg.tr), rCap = CAP_REACH * rVia;
  // the runs of each segment along it
  const bySeg = new Map<number, number[]>();
  for (let i = 0; i < R.n; i++) {
    const a = bySeg.get(R.seg[i]);
    if (a) a.push(i);
    else bySeg.set(R.seg[i], [i]);
  }
  for (const a of bySeg.values()) a.sort((x, y) => R.t0[x] - R.t0[y]);
  // segments by net
  const segsOf = new Map<number, number[]>();
  for (let s = 0; s < T.n; s++) {
    const a = segsOf.get(T.net[s]);
    if (a) a.push(s);
    else segsOf.set(T.net[s], [s]);
  }
  // plated holes by cell, for the stitching vias
  const HB = 1;
  const grid = new Map<string, Hole[]>();
  for (const h of d.holes) {
    if (!h.plated) continue;
    const k = `${Math.floor(h.x / HB)},${Math.floor(h.y / HB)}`;
    const a = grid.get(k);
    if (a) a.push(h);
    else grid.set(k, [h]);
  }
  const nearestVia = (x: number, y: number, net: number, l0: number, l1: number, rMax: number) => {
    let best = Infinity;
    const n = Math.ceil(rMax / HB);
    const i0 = Math.floor(x / HB), j0 = Math.floor(y / HB);
    for (let i = i0 - n; i <= i0 + n; i++)
      for (let j = j0 - n; j <= j0 + n; j++)
        for (const h of grid.get(`${i},${j}`) ?? []) if (h.net === net && h.from <= l0 && h.to >= l1) best = Math.min(best, Math.hypot(h.x - x, h.y - y));
    return best <= rMax ? best : Infinity;
  };
  const caps = d.caps ?? [];
  const nearestCap = (x: number, y: number, a: number, b: number, rMax: number) => {
    let best = Infinity;
    for (const c of caps) if ((c.a === a && c.b === b) || (c.a === b && c.b === a)) best = Math.min(best, Math.hypot(c.x - x, c.y - y));
    return best <= rMax ? best : Infinity;
  };
  /** the planes of the trace leaving the via on layer L: from the trace there (past the antipad), else the net's usual ones */
  const planesAt = (x: number, y: number, net: number, L: number, r: number): [number, number][] => {
    for (const s of segsOf.get(net) ?? []) {
      if (T.layer[s] !== L) continue;
      const at0 = Math.hypot(T.xy[4 * s] - x, T.xy[4 * s + 1] - y) < r, at1 = Math.hypot(T.xy[4 * s + 2] - x, T.xy[4 * s + 3] - y) < r;
      if (!at0 && !at1) continue;
      const rs = bySeg.get(s) ?? [];
      const order = at0 ? rs : [...rs].reverse();
      let walked = 0;
      for (const i of order) {
        if (R.refA[i] >= 0 || R.refB[i] >= 0) {
          const out: [number, number][] = [];
          if (R.refA[i] >= 0) out.push([R.refA[i], R.netA[i]]);
          if (R.refB[i] >= 0) out.push([R.refB[i], R.netB[i]]);
          return out;
        }
        walked += len[i];
        if (walked > 3) break;
      }
    }
    const u = usual.get(`${net}|${L}`);
    if (!u) return [];
    return [u.a, u.b].filter((p) => p[0] >= 0).map((p) => [p[0], p[1]] as [number, number]);
  };
  // (another signal's wide copper taken as reference is no plane to join)
  const isPlane = (p: [number, number]) => !d.plane || d.plane[p[1]] === 1;
  D.vias.forEach((v, site) => {
    if (!(v.hi > v.lo)) return;
    const hole = d.holes[v.hole];
    const r = Math.max((hole?.d ?? 0.3) / 2 + 0.5, 0.6);
    const S = planesAt(v.x, v.y, v.net, v.lo, r).filter(isPlane), E = planesAt(v.x, v.y, v.net, v.hi, r).filter(isPlane);
    if (!S.length || !E.length) return;
    let worst: { s: [number, number]; e: [number, number]; dist: number; reach: number } | null = null;
    for (const p of S) {
      if (E.some((q) => q[0] === p[0] && q[1] === p[1])) continue; // the same plane
      let best: { e: [number, number]; dist: number; reach: number } | null = null;
      for (const q of E) {
        const same = q[1] === p[1];
        const reach = same ? rVia : rCap;
        const dist = same ? nearestVia(v.x, v.y, p[1], Math.min(p[0], q[0]), Math.max(p[0], q[0]), 4 * reach) : nearestCap(v.x, v.y, p[1], q[1], 4 * reach);
        if (!best || dist / reach < best.dist / best.reach) best = { e: q, dist, reach };
      }
      if (best && best.dist > best.reach && (!worst || best.dist / best.reach > worst.dist / worst.reach)) worst = { s: p, ...best };
    }
    if (!worst) return;
    const rr = 0.3;
    mark({
      kind: 'retpath',
      net: v.net,
      layer: v.lo,
      len: worst.dist,
      x: v.x,
      y: v.y,
      box: [v.x - rr, v.y - rr, v.x + rr, v.y + rr],
      z: NaN,
      w: 0,
      site,
      fromLayer: worst.s[0],
      fromNet: worst.s[1],
      refLayer: worst.e[0],
      refNet: worst.e[1],
      reach: worst.reach,
      minor: d.partner[v.net] < 0,
    });
  });
}
