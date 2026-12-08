// From the runs (what each stretch of trace sees) and the stackup to the
// impedance of every stretch, a summary per net and the findings: where a
// trace has no reference, crosses a gap or a split in its reference plane,
// changes its reference, jumps in impedance, leaves its pair partner or runs
// along a plane edge.

import { FAR, type Runs } from './analyze';
import { ZModel } from './zmodel';
import type { Hole, Traces } from './types';
import type { Stackup } from '../suite/stackup';

export interface Targets {
  /** single-ended target (Ω) */
  zse: number;
  /** differential target (Ω) */
  zdiff: number;
  /** tolerance (fraction, 0.1 = ±10 %) */
  tol: number;
  /** findings shorter than this (mm) are left out, except gap crossings */
  minLen: number;
  /** sidewall etch per side (mm): the traces are trapezoids, as drawn at their base; 0: rectangular */
  etch: number;
}

/** the etch as the trace tool starts with it */
export const DEFAULT_TARGETS: Targets = { zse: 50, zdiff: 100, tol: 0.1, minLen: 1, etch: 0.0125 };

export type IssueKind = 'noref' | 'split' | 'slot' | 'void' | 'netchg' | 'zstep' | 'unpaired' | 'antipad' | 'edge';
export const ISSUE_ORDER: IssueKind[] = ['noref', 'split', 'slot', 'netchg', 'void', 'zstep', 'unpaired', 'edge', 'antipad'];
export const SEVERITY: Record<IssueKind, 0 | 1 | 2> = { noref: 0, split: 0, slot: 0, netchg: 0, void: 1, zstep: 1, unpaired: 1, edge: 2, antipad: 2 };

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
  /** what differs from the usual stretch of this net, for a jump in impedance */
  cause: 'width' | 'ref' | 'gap' | 'layer' | '';
  w: number;
  runs: number[];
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
}

export interface EvalInput {
  traces: Traces;
  runs: Runs;
  holes: Hole[];
  partner: Int32Array;
  nets: string[];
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

export function evaluate(d: EvalInput, stack: Stackup, tg: Targets): Evaluation {
  const { traces: T, runs: R } = d;
  const model = new ZModel(stack, tg.etch);
  const n = R.n;
  const zEff = new Float64Array(n), zSe = new Float64Array(n), target = new Float64Array(n);
  const coupled = new Uint8Array(n);
  const len = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = R.seg[i];
    const v = model.get(T.layer[s], T.w[s], R.refA[i], R.refB[i], R.gap[i], R.pw[i]);
    const diff = d.partner[T.net[s]] >= 0;
    zSe[i] = v.z;
    coupled[i] = isFinite(v.zd) ? 1 : 0;
    zEff[i] = diff ? (isFinite(v.zd) ? v.zd : 2 * v.z) : v.z;
    target[i] = diff ? tg.zdiff : tg.zse;
    len[i] = segLen(T, s) * (R.t1[i] - R.t0[i]);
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
  const zNet = new Map<number, number>();
  const nets: NetSummary[] = [];
  for (const [net, a] of byNet) {
    const perLayer = new Map<number, { A: Map<string, number>; B: Map<string, number>; W: Map<string, number>; G: Map<string, number> }>();
    for (const i of a.runs) {
      const L = T.layer[R.seg[i]];
      let p = perLayer.get(L);
      if (!p) perLayer.set(L, (p = { A: new Map(), B: new Map(), W: new Map(), G: new Map() }));
      const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + len[i]);
      add(p.A, `${R.refA[i]},${R.netA[i]}`);
      add(p.B, `${R.refB[i]},${R.netB[i]}`);
      add(p.W, String(T.w[R.seg[i]]));
      add(p.G, String(R.gap[i]));
    }
    for (const [L, p] of perLayer) {
      const pa = mode(p.A).split(',').map(Number), pb = mode(p.B).split(',').map(Number);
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
      if (ur[0] < 0 || k === 'netchg') continue;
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
    const v = model.get(L, T.w[s], R.refA[i], R.refB[i], R.gap[i], R.pw[i]);
    const eA = R.refA[i] >= 0 && R.edgeA[i] < FAR && R.edgeA[i] < 2 * v.hA;
    const eB = R.refB[i] >= 0 && R.edgeB[i] < FAR && R.edgeB[i] < 2 * v.hB;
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
  issues.sort((a, b) => SEVERITY[a.kind] - SEVERITY[b.kind] || ISSUE_ORDER.indexOf(a.kind) - ISSUE_ORDER.indexOf(b.kind) || b.len - a.len);
  // the runs point at the sorted issues
  issueOf.fill(-1);
  issues.forEach((is, k) => is.runs.forEach((q) => (issueOf[q] = k)));
  const byNetIx = new Map(nets.map((s) => [s.net, s]));
  for (const is of issues) {
    const s = byNetIx.get(is.net);
    if (s && is.kind !== 'antipad') s.issues++;
  }
  return { zEff, zSe, coupled, target, issueOf, issues, nets, model };
}
