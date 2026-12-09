// What each trace sees along its way: the nearest copper above and below
// that is wide enough to carry the return current (the reference), whose net
// it is, how far the trace runs from that copper's edge, and, for the two
// lines of a differential pair, the gap to the partner. All of this depends
// only on the layout; the impedance follows from it with the stackup
// (zmodel.ts), so the stackup can be changed without analysing again.

import { at, type Grid } from './raster';
import type { Board } from './types';
import type { CrossingsFn } from './edges';
import { makeEdges } from './edges';

/** stretches of trace with the same surroundings */
export interface Runs {
  n: number;
  /** trace segment index */
  seg: Int32Array;
  /** start and end along the segment (0…1) */
  t0: Float32Array;
  t1: Float32Array;
  /** copper layer of the reference above / below, −1 for none */
  refA: Int16Array;
  refB: Int16Array;
  /** net of that reference */
  netA: Int32Array;
  netB: Int32Array;
  /** distance from the trace edge to the reference's edge (mm, negative: the trace overhangs it; FAR: no edge near) */
  edgeA: Float32Array;
  edgeB: Float32Array;
  /** edge-to-edge gap to the pair partner, −1 when not coupled */
  gap: Float32Array;
  /** width of the partner trace */
  pw: Float32Array;
  /**
   * copper on the trace's own layer beside it, per side (A: left of the
   * direction of travel, B: right): the gap from the edge to it (mm, FAR: none
   * within reach), its net, its width across (capped). On the partner's side of
   * a pair the gap is counted from the partner's far edge.
   */
  sgA: Float32Array;
  sgB: Float32Array;
  snA: Int32Array;
  snB: Int32Array;
  swA: Float32Array;
  swB: Float32Array;
}

/** how far beside a trace copper on its own layer is looked for (mm) */
export const SIDE_REACH = 1.5;
/** widths of side copper are counted up to this (mm): wider is wide */
export const SIDE_WIDE = 1;

export const FAR = 99;

/** net names of the two lines of a differential pair: …_P/…_N, …P/…N, …+/…−, …_DP/…_DM, …_H/…_L, with a trailing index */
const PAIR_RULES: [RegExp, (m: RegExpExecArray) => string[]][] = [
  [/^(.*)([_.-])([Pp])(\d*)$/, (m) => [m[1] + m[2] + (m[3] === 'P' ? 'N' : 'n') + m[4]]],
  [/^(.*[^_.\-PpNn])P(\d*)$/, (m) => [m[1] + 'N' + m[2]]],
  [/^(.*)\+(\d*)$/, (m) => [m[1] + '-' + m[2]]],
  [/^(.*)([_.-]?)(DP)(\d*)$/i, (m) => [m[1] + m[2] + (m[3] === 'DP' ? 'DN' : 'dn') + m[4], m[1] + m[2] + (m[3] === 'DP' ? 'DM' : 'dm') + m[4]]],
  [/^(.*)([_.-])([Hh])$/, (m) => [m[1] + m[2] + (m[3] === 'H' ? 'L' : 'l')]],
];

/** partner net of each net (−1: not part of a pair) */
export function findPairs(nets: string[]): Int32Array {
  const ix = new Map(nets.map((n, i) => [n, i]));
  const partner = new Int32Array(nets.length).fill(-1);
  nets.forEach((name, i) => {
    if (!name || partner[i] >= 0) return;
    for (const [re, other] of PAIR_RULES) {
      const m = re.exec(name);
      if (!m) continue;
      const j = other(m).map((o) => ix.get(o)).find((x) => x !== undefined && x !== i);
      if (j !== undefined && partner[j] < 0) {
        partner[i] = j;
        partner[j] = i;
        return;
      }
    }
  });
  return partner;
}

export type ReferenceFn = (L: number, dir: -1 | 1, x: number, y: number, ux: number, uy: number, w: number, own: number, pnet: number) => [number, number, number];

/**
 * The reference on one side of a piece of copper (a trace, a pad) of width w
 * running along (ux, uy): the nearest layer with copper under the point that
 * extends far enough to both sides. Returns [layer, net, distance from the
 * copper's edge to the plane's edge] or [−1, −1, FAR].
 */
export function makeReference(nL: number, g: Grid, rasters: Uint16Array[]): ReferenceFn {
  const c = g.c;
  const maxProbe = Math.min(3, Math.max(1, 60 * c));
  const kMax = Math.ceil(maxProbe / c);
  return (L, dir, x, y, ux, uy, w, own, pnet) => {
    const nx = -uy, ny = ux;
    for (let k = L + dir; k >= 0 && k < nL; k += dir) {
      const r = rasters[k];
      const v = at(g, r, x, y);
      // the trace's own copper elsewhere (its via pads) and its pair partner's are no reference
      if (!v || v - 1 === own || v - 1 === pnet) continue;
      // extent of this copper across the trace and along it, both ways from the point
      const reach = (dx: number, dy: number, lim: number) => {
        const kk = Math.min(kMax, Math.ceil(lim / c));
        for (let q = 1; q <= kk; q++) if (!at(g, r, x + dx * q * c, y + dy * q * c)) return (q - 0.5) * c;
        return kk >= kMax ? maxProbe : lim;
      };
      const e = [reach(nx, ny, maxProbe), reach(-nx, -ny, maxProbe)];
      // a narrow strip (a trace running below, a pad) is no reference plane: look further
      // (for a wide trace or a pad: copper as far as the probe reaches)
      const wq = Math.min(w, 0.6 * maxProbe);
      if (e[0] + e[1] < 3 * wq) continue;
      // nor is a trace crossing below: copper that is narrow along the trace
      const need = 1.5 * wq;
      if (reach(ux, uy, need) + reach(-ux, -uy, need) < 2 * need - c) continue;
      const edge = Math.min(e[0], e[1]) >= maxProbe ? FAR : Math.min(e[0], e[1]) - w / 2;
      return [k, v - 1, edge];
    }
    return [-1, -1, FAR];
  };
}

export interface AnalyzeOptions {
  /** nets whose traces are not analysed (planes, supplies) */
  skip?: Set<number>;
  /** measure gaps to copper beside a trace on the drawn outlines (default), not only to the raster cell */
  exact?: boolean;
  progress?: (f: number) => void;
}

export function analyze(b: Board, g: Grid, rasters: Uint16Array[], partner: Int32Array, opts: AnalyzeOptions = {}): Runs {
  const T = b.traces;
  const nL = b.copper.length;
  const c = g.c;
  const step = c;

  // segments of pair nets, bucketed per layer for the partner search
  const BK = 0.5;
  const buckets = new Map<string, number[]>();
  const bkey = (l: number, i: number, j: number) => `${l}:${i}:${j}`;
  for (let s = 0; s < T.n; s++) {
    if (partner[T.net[s]] < 0) continue;
    const x1 = T.xy[4 * s], y1 = T.xy[4 * s + 1], x2 = T.xy[4 * s + 2], y2 = T.xy[4 * s + 3];
    const r = T.w[s] / 2;
    const i0 = Math.floor((Math.min(x1, x2) - r) / BK), i1 = Math.floor((Math.max(x1, x2) + r) / BK);
    const j0 = Math.floor((Math.min(y1, y2) - r) / BK), j1 = Math.floor((Math.max(y1, y2) + r) / BK);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = bkey(T.layer[s], i, j);
        let a = buckets.get(k);
        if (!a) buckets.set(k, (a = []));
        a.push(s);
      }
  }

  // growable output
  let cap = 4096, n = 0;
  let o = alloc(cap);
  const push = (seg: number, t0: number, t1: number, rec: Rec) => {
    if (n === cap) {
      cap *= 2;
      const p = alloc(cap);
      for (const k of Object.keys(p) as (keyof Out)[]) (p[k] as Float32Array).set(o[k] as Float32Array);
      o = p;
    }
    o.seg[n] = seg;
    o.t0[n] = t0;
    o.t1[n] = t1;
    o.refA[n] = rec.refA;
    o.refB[n] = rec.refB;
    o.netA[n] = rec.netA;
    o.netB[n] = rec.netB;
    o.edgeA[n] = rec.edgeA;
    o.edgeB[n] = rec.edgeB;
    o.gap[n] = rec.gap;
    o.pw[n] = rec.pw;
    o.sgA[n] = rec.sgA;
    o.sgB[n] = rec.sgB;
    o.snA[n] = rec.snA;
    o.snB[n] = rec.snB;
    o.swA[n] = rec.swA;
    o.swB[n] = rec.swB;
    n++;
  };

  const reference = makeReference(nL, g, rasters);
  const side = makeSide(g, rasters, opts.exact === false ? undefined : makeEdges(b), b.copper.map((l) => l.negative));

  const q = (v: number, d: number) => Math.round(v / d) * d;
  const tick = Math.max(1, Math.floor(T.n / 50));
  for (let s = 0; s < T.n; s++) {
    if (opts.progress && s % tick === 0) opts.progress(s / T.n);
    const net = T.net[s];
    if (opts.skip?.has(net)) continue;
    const L = T.layer[s];
    const x1 = T.xy[4 * s], y1 = T.xy[4 * s + 1], x2 = T.xy[4 * s + 2], y2 = T.xy[4 * s + 3];
    const w = T.w[s];
    const len = Math.hypot(x2 - x1, y2 - y1);
    const ux = len > 0 ? (x2 - x1) / len : 1, uy = len > 0 ? (y2 - y1) / len : 0;
    const ns = Math.max(1, Math.round(len / step));
    const pnet = partner[net];
    let cur: Rec | null = null;
    let start = 0;
    for (let i = 0; i < ns; i++) {
      const t = (i + 0.5) / ns;
      const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
      const [refA, netA, edgeA] = reference(L, -1, x, y, ux, uy, w, net, pnet);
      const [refB, netB, edgeB] = reference(L, 1, x, y, ux, uy, w, net, pnet);
      let gap = -1, pw = 0, pside = 0;
      if (pnet >= 0) {
        // the partner: a parallel segment of the other net alongside
        let best = Infinity;
        const reach = Math.min(1.5, 4 * w + 0.2);
        const maxGap = Math.max(3 * w, 0.15);
        // every bucket the partner's copper can be in (segments are bucketed with their width)
        const nb = Math.ceil(Math.min(reach, maxGap + w / 2) / BK), bi = Math.floor(x / BK), bj = Math.floor(y / BK);
        const cand = new Set<number>();
        for (let di = -nb; di <= nb; di++)
          for (let dj = -nb; dj <= nb; dj++) for (const z of buckets.get(bkey(L, bi + di, bj + dj)) ?? []) cand.add(z);
        for (const z of cand) {
          if (T.net[z] !== pnet) continue;
          const ax = T.xy[4 * z], ay = T.xy[4 * z + 1], bx = T.xy[4 * z + 2], by = T.xy[4 * z + 3];
          const lz = Math.hypot(bx - ax, by - ay);
          if (lz <= 0) continue;
          const vx = (bx - ax) / lz, vy = (by - ay) / lz;
          if (Math.abs(vx * ux + vy * uy) < 0.96) continue;
          const tp = ((x - ax) * vx + (y - ay) * vy) / lz;
          if (tp < -0.02 || tp > 1.02) continue;
          const d = Math.abs((x - ax) * vy - (y - ay) * vx);
          const gp = d - (w + T.w[z]) / 2;
          if (gp > 0 && d < reach && gp < best) {
            best = gp;
            pw = T.w[z];
            // which side of this trace the partner runs on (+1: left, along the normal)
            const px = ax + vx * tp * lz, py = ay + vy * tp * lz;
            pside = (px - x) * -uy + (py - y) * ux >= 0 ? 1 : -1;
          }
        }
        if (best < Infinity && best <= maxGap) gap = q(best, 0.005);
        else (pw = 0), (pside = 0);
      }
      // copper beside the trace on its own layer, both ways (past the partner on its side)
      const sideA = side(L, x, y, -uy, ux, ux, uy, w, net, pnet, pside === 1 ? w / 2 + gap + pw : w / 2);
      const sideB = side(L, x, y, uy, -ux, ux, uy, w, net, pnet, pside === -1 ? w / 2 + gap + pw : w / 2);
      const rec: Rec = {
        refA,
        refB,
        netA,
        netB,
        edgeA: edgeA >= FAR ? FAR : q(edgeA, 0.05),
        edgeB: edgeB >= FAR ? FAR : q(edgeB, 0.05),
        gap,
        pw,
        sgA: sideA[0],
        sgB: sideB[0],
        snA: sideA[1],
        snB: sideB[1],
        swA: sideA[2],
        swB: sideB[2],
      };
      if (!cur) {
        cur = rec;
        start = 0;
      } else if (!same(cur, rec)) {
        push(s, start, i / ns, cur);
        cur = rec;
        start = i / ns;
      }
    }
    if (cur) push(s, start, 1, cur);
  }
  const cut = <A extends Float32Array | Int32Array | Int16Array>(a: A) => a.slice(0, n) as A;
  return {
    n,
    seg: cut(o.seg),
    t0: cut(o.t0),
    t1: cut(o.t1),
    refA: cut(o.refA),
    refB: cut(o.refB),
    netA: cut(o.netA),
    netB: cut(o.netB),
    edgeA: cut(o.edgeA),
    edgeB: cut(o.edgeB),
    gap: cut(o.gap),
    pw: cut(o.pw),
    sgA: cut(o.sgA),
    sgB: cut(o.sgB),
    snA: cut(o.snA),
    snB: cut(o.snB),
    swA: cut(o.swA),
    swB: cut(o.swB),
  };
}

/**
 * The first copper of another net beside a trace on its own layer, looking
 * along (nx, ny) from `from` (mm from the trace's centre line: its edge, or the
 * partner's far edge): [gap from `from` to its edge, its net, its width across].
 * Copper that is short along the trace (a pad, a via) is looked past. The edge
 * lies between two cell centres: the gap is good to half a cell.
 */
/**
 * The copper beside a trace on its own layer, looking along (nx, ny) from
 * `from` off its centre line: [gap, net, width]. Found in the raster; where
 * the drawn outlines are given, the gap and the width are measured on them.
 */
export function makeSide(g: Grid, rasters: Uint16Array[], edges?: CrossingsFn, negative: boolean[] = []) {
  const c = g.c;
  const K = Math.ceil(SIDE_REACH / c);
  const none: [number, number, number] = [FAR, -1, 0];
  const kw = Math.ceil(SIDE_WIDE / c);
  return (L: number, x: number, y: number, nx: number, ny: number, ux: number, uy: number, w: number, own: number, pnet: number, from: number): [number, number, number] => {
    const r = rasters[L];
    for (let q = 1; q <= K; q++) {
      const d = from + (q - 0.5) * c;
      const px = x + nx * d, py = y + ny * d;
      const v = at(g, r, px, py);
      if (!v || v - 1 === own || v - 1 === pnet) continue;
      // along the trace, both ways: a strip or an area, not a pad
      const need = Math.max(1.5 * w, 0.25);
      const kk = Math.ceil(need / c);
      let along = 0;
      for (const s of [1, -1]) {
        let k = 1;
        while (k <= kk && at(g, r, px + s * ux * k * c, py + s * uy * k * c) === v) k++;
        along += (k - 1) * c;
      }
      if (along < 2 * need - 2 * c) continue;
      // its width across, up to "wide"
      let k = 1;
      while (k < kw && at(g, r, px + nx * k * c, py + ny * k * c) === v) k++;
      // the raster's guess: the edge half-way between the last free sample and the first in copper
      let gap = (q - 1) * c;
      let wd = k >= kw ? SIDE_WIDE : k * c;
      let exact = false;
      if (edges && !negative[L]) {
        const ox = x + nx * from, oy = y + ny * from;
        const near = (xs: number[], s: number) => xs.reduce((b, z) => (isNaN(b) || Math.abs(z - s) < Math.abs(b - s) ? z : b), NaN);
        const s = near(edges(L, ox, oy, nx, ny, Math.max(-c, gap - 1.5 * c), gap + 1.5 * c, v - 1), gap);
        if (!isNaN(s)) {
          gap = s;
          exact = true;
          if (wd < SIDE_WIDE) {
            const e = near(edges(L, ox, oy, nx, ny, s + wd - 1.5 * c, s + wd + 1.5 * c, v - 1), s + wd);
            if (!isNaN(e) && e > s) wd = Math.min(SIDE_WIDE, e - s);
          }
        }
      }
      // copper that touches the trace is part of it (a teardrop, a fill), not beside it;
      // in the raster alone a gap below one cell cannot be told from touching
      if (exact ? gap < 0.005 : q === 1) return none;
      return [Math.round(gap * 200) / 200, v - 1, wd >= SIDE_WIDE ? SIDE_WIDE : Math.max(0.01, Math.round(wd * 100) / 100)];
    }
    return none;
  };
}

interface Rec {
  refA: number;
  refB: number;
  netA: number;
  netB: number;
  edgeA: number;
  edgeB: number;
  gap: number;
  pw: number;
  sgA: number;
  sgB: number;
  snA: number;
  snB: number;
  swA: number;
  swB: number;
}
/** copper beside within 3 % (5 µm) of the stretch's first value counts as the same: an edge that wanders a little does not cut the trace into slivers */
const nearGap = (a: number, b: number) => a === b || (a < FAR && b < FAR && Math.abs(a - b) <= Math.max(0.005, 0.03 * Math.min(a, b)));
const nearWidth = (a: number, b: number) => a === b || Math.abs(a - b) <= Math.max(0.01, 0.05 * Math.min(a, b));
const same = (a: Rec, b: Rec) =>
  a.refA === b.refA && a.refB === b.refB && a.netA === b.netA && a.netB === b.netB && a.edgeA === b.edgeA && a.edgeB === b.edgeB && a.gap === b.gap && a.pw === b.pw &&
  a.snA === b.snA && a.snB === b.snB && nearGap(a.sgA, b.sgA) && nearGap(a.sgB, b.sgB) && nearWidth(a.swA, b.swA) && nearWidth(a.swB, b.swB);

type Out = Omit<Runs, 'n'>;
function alloc(n: number): Out {
  return {
    seg: new Int32Array(n),
    t0: new Float32Array(n),
    t1: new Float32Array(n),
    refA: new Int16Array(n),
    refB: new Int16Array(n),
    netA: new Int32Array(n),
    netB: new Int32Array(n),
    edgeA: new Float32Array(n),
    edgeB: new Float32Array(n),
    gap: new Float32Array(n),
    pw: new Float32Array(n),
    sgA: new Float32Array(n),
    sgB: new Float32Array(n),
    snA: new Int32Array(n),
    snB: new Int32Array(n),
    swA: new Float32Array(n),
    swB: new Float32Array(n),
  };
}

/**
 * Nets that are planes rather than signals: those that fill areas (a copper
 * area of some size). Their traces are not analysed.
 */
export function planeNets(b: Board, minArea = 4): Set<number> {
  const out = new Set<number>();
  for (const l of b.copper)
    for (const p of l.paint) {
      // a large pad (an edge-connector finger, a USB plug's contact) is no plane: its net is a signal
      if (!p.pos || p.pad || p.shape.k !== 'poly' || out.has(p.net)) continue;
      const r = p.shape.rings[0];
      let a = 0;
      for (let i = 0, n = r.length / 2; i < n; i++) {
        const j = (i + 1) % n;
        a += r[2 * i] * r[2 * j + 1] - r[2 * j] * r[2 * i + 1];
      }
      if (Math.abs(a / 2) >= minArea) out.add(p.net);
    }
  return out;
}

/**
 * A negative plane has no net in the file: it gets the net of the vias that
 * connect to it, by majority. A via is connected when nothing is cleared
 * around it wider than its drill (an antipad is), or when it has a thermal.
 */
export function planeNetsFromVias(b: Board, rasters: Uint16Array[], synth: number[]): Map<number, number> {
  const resolved = new Map<number, number>();
  const key = (x: number, y: number) => `${Math.round(x * 500)},${Math.round(y * 500)}`;
  b.copper.forEach((l, k) => {
    if (!l.negative) return;
    // the clearances centred on a point: the largest circle radius, or Infinity for any other shape
    const clear = new Map<string, number>();
    for (const p of l.paint) {
      if (p.pos) continue;
      const s = p.shape;
      if (s.k === 'circle') clear.set(key(s.x, s.y), Math.max(clear.get(key(s.x, s.y)) ?? 0, s.r));
      else if (s.k === 'poly' && s.rings.length > 1) {
        // a ring (thermal relief, donut): connected, recorded as radius 0
        const r = s.rings[0];
        let x = 0, y = 0;
        for (let i = 0; i < r.length; i += 2) [x, y] = [x + r[i], y + r[i + 1]];
        const c = key((2 * x) / r.length, (2 * y) / r.length);
        if (!clear.has(c)) clear.set(c, 0);
      }
    }
    const votes = new Map<number, number>();
    for (const h of b.holes) {
      if (k < h.from || k > h.to || !h.plated || !b.nets[h.net]) continue;
      const r = clear.get(key(h.x, h.y));
      if (r === undefined || r <= h.d / 2 + 0.02) votes.set(h.net, (votes.get(h.net) ?? 0) + 1);
    }
    let best = -1, n = 0;
    for (const [net, v] of votes) if (v > n) [best, n] = [net, v];
    // a few stray vias are no evidence
    if (best < 0 || n < 3) return;
    resolved.set(synth[k], best);
    const ras = rasters[k], from = synth[k] + 1, to = Math.min(best + 1, 65535);
    for (let i = 0; i < ras.length; i++) if (ras[i] === from) ras[i] = to;
  });
  return resolved;
}
