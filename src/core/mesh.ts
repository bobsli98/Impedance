// Structured, graded, boundary-conforming triangular mesh.
//
// The mesh is logically rectangular (nx * ny nodes). Rows are horizontal lines
// that include every horizontal interface (planes, dielectric interfaces, trace
// bottom/top, solder-mask levels). Columns follow "tracks": piecewise-linear
// curves x(y) that run along the slanted trapezoid sidewalls and mask flanks,
// so every material/conductor boundary coincides with mesh edges exactly.

import type { Structure } from './types';
import { inMask, maskBaseAt, pairOf } from './structure';
import { tl } from '../i18n';

export interface MeshOptions {
  level: number; // 1..8, node count roughly doubles per level
  /** boundary condition on the far boundary of open structures */
  openBC?: 'dirichlet' | 'neumann';
  /** multiplier on the far-boundary distance */
  farFactor?: number;
  /** override of the corner refinement factor (testing) */
  cornerFactor?: number;
  /** explicit mesh parameters (testing) */
  custom?: { nRes: number; tRes: number; g: number; cf: number };
}

export interface Mesh {
  nx: number;
  ny: number;
  x: Float64Array;
  y: Float64Array;
  /** per quad: 0 = diagonal (i,k)-(i+1,k+1), 1 = (i+1,k)-(i,k+1) */
  diag: Uint8Array;
  /** relative permittivity per triangle (2 per quad, quad-major) */
  er: Float64Array;
  /** per node: -1 free, 0 ground, c >= 1 conductor c */
  fixed: Int32Array;
  bounds: { x0: number; x1: number; y0: number; y1: number };
}

interface TrackPt {
  y: number;
  x: number;
}
interface Track {
  pts: TrackPt[];
  h: number;
  kind: 'bound' | 'edge' | 'mask';
  /** ids of trace edges carried by this track, e.g. "1L", "2R" */
  ids: string[];
}

export interface Feat {
  p: number;
  h: number;
}

function sizeAt(x: number, feats: Feat[], g: number, hmax: number): number {
  let h = hmax;
  for (const f of feats) {
    const v = f.h + (g - 1) * Math.abs(x - f.p);
    if (v < h) h = v;
  }
  return h;
}

/** Interior node positions of a graded subdivision of [a,b]. */
export function subdivide(a: number, b: number, feats: Feat[], g: number, hmax: number): number[] {
  const L = b - a;
  if (L <= 0) return [];
  const xs: number[] = [a];
  const F: number[] = [0];
  let x = a;
  let acc = 0;
  let guard = 0;
  while (x < b && guard++ < 200000) {
    const h = sizeAt(x, feats, g, hmax);
    // a floor against stalling; it must not jump over the interval (a tiny
    // corner cell next to a long air gap would leave the gap a single cell)
    const dx = Math.min(Math.max(h * 0.25, L * 1e-9), b - x);
    const hm = sizeAt(x + dx / 2, feats, g, hmax);
    x += dx;
    acc += dx / hm;
    xs.push(x);
    F.push(acc);
  }
  const n = Math.max(1, Math.ceil(acc - 0.2));
  const out: number[] = [];
  let j = 0;
  for (let k = 1; k < n; k++) {
    const target = (acc * k) / n;
    while (j < F.length - 2 && F[j + 1] < target) j++;
    const f0 = F[j], f1 = F[j + 1];
    const t = f1 > f0 ? (target - f0) / (f1 - f0) : 0;
    out.push(xs[j] + t * (xs[j + 1] - xs[j]));
  }
  return out;
}

function trackX(tr: Track, y: number): number {
  const p = tr.pts;
  if (y <= p[0].y) return p[0].x;
  const last = p[p.length - 1];
  if (y >= last.y) return last.x;
  for (let i = 0; i + 1 < p.length; i++) {
    if (y <= p[i + 1].y) {
      const a = p[i], b = p[i + 1];
      if (b.y === a.y) return b.x;
      return a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
    }
  }
  return last.x;
}

function trackRef(tr: Track): number {
  let s = 0;
  for (const p of tr.pts) s += p.x;
  return s / tr.pts.length;
}

function yRange(tr: Track): [number, number] {
  return [tr.pts[0].y, tr.pts[tr.pts.length - 1].y];
}

/**
 * Mesh density is controlled by a single scale factor s; all sizes scale
 * uniformly with 1/s so that the discretisation error behaves like C/s^2 and
 * Richardson extrapolation between levels is meaningful.
 */
export function levelScale(level: number): number {
  return Math.pow(2, (level - 1) / 2);
}
function levelParams(level: number) {
  const s = levelScale(level);
  return { nRes: 5 * s, tRes: 2 * s, g: 1 + 0.4 / s, cf: 0.05 / s };
}

export function buildMesh(st: Structure, opts: MeshOptions): Mesh {
  const lp = opts.custom ?? levelParams(opts.level);
  const g = lp.g;
  const open = st.topGround === null;
  const openBC = opts.openBC ?? 'dirichlet';
  const far = opts.farFactor ?? 1;

  // ---------- characteristic sizes ----------
  const t = st.traces[0]?.t ?? 0;
  const dimsNoT: number[] = [];
  for (const tr of st.traces) dimsNoT.push(Math.max(tr.wb, tr.wt));
  // gaps between the traces (side by side and one above the other)
  for (let i = 0; i < st.traces.length; i++)
    for (let j = i + 1; j < st.traces.length; j++) {
      const a = st.traces[i], b = st.traces[j];
      const gap = Math.abs(b.cx - a.cx) - (Math.max(a.wb, a.wt) + Math.max(b.wb, b.wt)) / 2;
      if (gap > 0) dimsNoT.push(gap);
      const dy = Math.abs(b.yb - a.yb) - t;
      if (dy > 0) dimsNoT.push(dy);
    }
  for (const tr of st.traces) dimsNoT.push(tr.yb); // height above bottom plane
  if (st.topGround !== null) for (const tr of st.traces) dimsNoT.push(st.topGround - tr.yb - tr.t);
  if (st.mask) {
    if (st.mask.c1 > 0) dimsNoT.push(st.mask.c1 * 2);
    if (st.mask.c2 > 0) dimsNoT.push(st.mask.c2 * 2);
  }
  const Lg = Math.min(...dimsNoT.filter((d) => d > 0));
  let hEdge = Lg / lp.nRes;
  if (t > 0) hEdge = Math.min(hEdge, t / lp.tRes);
  const hCorner = hEdge * (opts.cornerFactor ?? lp.cf);

  // structure extents
  let sxMin = Infinity, sxMax = -Infinity, syMax = 0;
  for (const tr of st.traces) {
    sxMin = Math.min(sxMin, tr.cx - Math.max(tr.wb, tr.wt) / 2);
    sxMax = Math.max(sxMax, tr.cx + Math.max(tr.wb, tr.wt) / 2);
    syMax = Math.max(syMax, tr.yb + tr.t);
  }
  for (const l of st.layers) syMax = Math.max(syMax, l.y1);
  if (st.mask) for (const tr of st.traces) syMax = Math.max(syMax, tr.yb + tr.t + st.mask.c2, st.mask.y0 + st.mask.c1);
  const span = sxMax - sxMin;

  let X: number, yTop: number, hmax: number;
  if (open) {
    const R = far * Math.max(200 * syMax, 40 * span, 40 * Lg);
    X = span / 2 + R;
    yTop = syMax + R;
    hmax = R / 6;
  } else {
    const b = st.topGround!;
    X = span / 2 + far * 9 * b;
    yTop = b;
    hmax = b / 2;
  }

  // ---------- rows (y) ----------
  const levels = new Set<number>([0, yTop]);
  const yFeats: Feat[] = [{ p: 0, h: Math.max(hEdge * 3, Lg / 4) }];
  for (const tr of st.traces) {
    levels.add(tr.yb);
    levels.add(tr.yb + tr.t);
    yFeats.push({ p: tr.yb, h: hCorner }, { p: tr.yb + tr.t, h: hCorner });
  }
  for (const l of st.layers) {
    for (const y of [l.y0, l.y1]) {
      if (y > 0 && y < yTop) {
        levels.add(y);
        yFeats.push({ p: y, h: hEdge * 2 });
      }
    }
  }
  if (st.mask) {
    const m = st.mask;
    const ml = [m.y0 + m.c1];
    if (pairOf(st)) ml.push(m.y0 + m.c3);
    for (const tr of st.traces) ml.push(tr.yb + tr.t + m.c2);
    for (const y of ml) {
      levels.add(y);
      yFeats.push({ p: y, h: hEdge * 1.5 });
    }
  }
  if (st.topGround !== null) yFeats.push({ p: yTop, h: Math.max(hEdge * 3, Lg / 4) });
  const lv = mergeClose([...levels].filter((y) => y >= 0 && y <= yTop).sort((a, b) => a - b), yTop * 1e-9);
  const Y: number[] = [];
  for (let i = 0; i < lv.length; i++) {
    Y.push(lv[i]);
    if (i + 1 < lv.length) Y.push(...subdivide(lv[i], lv[i + 1], yFeats, g, hmax));
  }
  const ny = Y.length;
  const rowOf = (y: number): number => {
    let best = 0, bd = Infinity;
    for (let k = 0; k < ny; k++) {
      const d = Math.abs(Y[k] - y);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return best;
  };

  // ---------- tracks (x) ----------
  let tracks: Track[] = [];
  tracks.push({ pts: [{ y: 0, x: -X }], h: hmax, kind: 'bound', ids: [] });
  tracks.push({ pts: [{ y: 0, x: X }], h: hmax, kind: 'bound', ids: [] });
  st.traces.forEach((tr, ti) => {
    const yt = tr.yb + tr.t;
    const L: TrackPt[] = tr.t > 0 ? [{ y: tr.yb, x: tr.cx - tr.wb / 2 }, { y: yt, x: tr.cx - tr.wt / 2 }] : [{ y: tr.yb, x: tr.cx - tr.wb / 2 }];
    const R: TrackPt[] = tr.t > 0 ? [{ y: tr.yb, x: tr.cx + tr.wb / 2 }, { y: yt, x: tr.cx + tr.wt / 2 }] : [{ y: tr.yb, x: tr.cx + tr.wb / 2 }];
    tracks.push({ pts: L, h: hCorner, kind: 'edge', ids: [`${ti}L`] });
    tracks.push({ pts: R, h: hCorner, kind: 'edge', ids: [`${ti}R`] });
  });
  if (st.mask) {
    const m = st.mask;
    for (const tr of st.traces) {
      const top = tr.yb + tr.t + m.c2;
      // the base coat just outside each foot (c3 between the traces of a pair)
      const half = Math.max(tr.wb, tr.wt) / 2, eps = 1e-9;
      const leftBase = maskBaseAt(st, tr.cx - half - eps);
      const rightBase = maskBaseAt(st, tr.cx + half + eps);
      if (m.c2 <= 0) continue;
      if (m.y0 + leftBase < top)
        tracks.push({
          pts: [{ y: m.y0, x: tr.cx - tr.wb / 2 - m.c2 }, { y: top, x: tr.cx - tr.wt / 2 - m.c2 }],
          h: hEdge * 1.5,
          kind: 'mask',
          ids: [],
        });
      if (m.y0 + rightBase < top)
        tracks.push({
          pts: [{ y: m.y0, x: tr.cx + tr.wb / 2 + m.c2 }, { y: top, x: tr.cx + tr.wt / 2 + m.c2 }],
          h: hEdge * 1.5,
          kind: 'mask',
          ids: [],
        });
    }
  }
  // overlapping conductors can still mesh, but would merge into one: refuse
  const ov = overlapReason(st);
  if (ov) throw new Error(ov);
  try {
    tracks = organizeTracks(tracks, Y, hEdge * 0.3);
  } catch (e) {
    throw new Error(invalidReason(st) ?? (e as Error).message);
  }

  // x features from track reference positions
  const refs = tracks.map(trackRef);
  const xFeats: Feat[] = tracks.map((tr, j) => ({ p: refs[j], h: tr.h }));
  const fracs: number[][] = [];
  for (let j = 0; j + 1 < tracks.length; j++) {
    const a = refs[j], b = refs[j + 1];
    const pts = subdivide(a, b, xFeats, g, hmax);
    fracs.push(pts.map((p) => (p - a) / (b - a)));
  }
  const trackCol: number[] = [0];
  for (let j = 0; j < fracs.length; j++) trackCol.push(trackCol[j] + fracs[j].length + 1);
  const nx = trackCol[trackCol.length - 1] + 1;

  const N = nx * ny;
  const xs = new Float64Array(N);
  const ys = new Float64Array(N);
  const tx = new Float64Array(tracks.length);
  for (let k = 0; k < ny; k++) {
    const y = Y[k];
    for (let j = 0; j < tracks.length; j++) tx[j] = trackX(tracks[j], y);
    for (let j = 0; j < tracks.length; j++) {
      const c = trackCol[j];
      xs[k * nx + c] = tx[j];
      ys[k * nx + c] = y;
      if (j + 1 < tracks.length) {
        const fr = fracs[j];
        const a = tx[j], b = tx[j + 1];
        for (let q = 0; q < fr.length; q++) {
          const n = k * nx + c + 1 + q;
          xs[n] = a + (b - a) * fr[q];
          ys[n] = y;
        }
      }
    }
  }

  // ---------- fixed nodes ----------
  const fixed = new Int32Array(N).fill(-1);
  for (let i = 0; i < nx; i++) fixed[i] = 0; // bottom plane
  if (st.topGround !== null || openBC === 'dirichlet') for (let i = 0; i < nx; i++) fixed[(ny - 1) * nx + i] = 0;
  if (open && openBC === 'dirichlet') {
    for (let k = 0; k < ny; k++) {
      fixed[k * nx] = 0;
      fixed[k * nx + nx - 1] = 0;
    }
  }
  const colOfId = (id: string): number => {
    const j = tracks.findIndex((tr) => tr.ids.includes(id));
    if (j < 0) throw new Error('track missing ' + id);
    return trackCol[j];
  };
  st.traces.forEach((tr, ti) => {
    const kb = rowOf(tr.yb), kt = rowOf(tr.yb + tr.t);
    const cl = colOfId(`${ti}L`), cr = colOfId(`${ti}R`);
    // a grounded (guard) trace is part of the reference
    const v = tr.ground ? 0 : tr.cond;
    for (let k = kb; k <= kt; k++) for (let i = cl; i <= cr; i++) fixed[k * nx + i] = v;
  });

  // ---------- elements ----------
  const nq = (nx - 1) * (ny - 1);
  const diag = new Uint8Array(nq);
  const er = new Float64Array(nq * 2);
  const layerEr = (y: number): number => {
    for (const l of st.layers) if (y >= l.y0 && y < l.y1) return l.er;
    return 1;
  };
  const matAt = (x: number, y: number): number => {
    if (st.mask && inMask(st, x, y)) return st.mask.er;
    return layerEr(y);
  };
  for (let k = 0; k < ny - 1; k++) {
    for (let i = 0; i < nx - 1; i++) {
      const q = k * (nx - 1) + i;
      const n00 = k * nx + i, n10 = n00 + 1, n01 = n00 + nx, n11 = n01 + 1;
      const d0 = (xs[n11] - xs[n00]) ** 2 + (ys[n11] - ys[n00]) ** 2;
      const d1 = (xs[n01] - xs[n10]) ** 2 + (ys[n01] - ys[n10]) ** 2;
      const dg = d0 <= d1 ? 0 : 1;
      diag[q] = dg;
      let ta: number[], tb: number[];
      if (dg === 0) {
        ta = [n00, n10, n11];
        tb = [n00, n11, n01];
      } else {
        ta = [n00, n10, n01];
        tb = [n10, n11, n01];
      }
      er[2 * q] = matAt((xs[ta[0]] + xs[ta[1]] + xs[ta[2]]) / 3, (ys[ta[0]] + ys[ta[1]] + ys[ta[2]]) / 3);
      er[2 * q + 1] = matAt((xs[tb[0]] + xs[tb[1]] + xs[tb[2]]) / 3, (ys[tb[0]] + ys[tb[1]] + ys[tb[2]]) / 3);
    }
  }

  return { nx, ny, x: xs, y: ys, diag, er, fixed, bounds: { x0: -X, x1: X, y0: 0, y1: yTop } };
}

export function mergeClose(v: number[], tol: number): number[] {
  const out: number[] = [];
  for (const x of v) if (!out.length || x - out[out.length - 1] > tol) out.push(x);
  return out;
}

/** why the tracks of a structure cannot be laid out, in words the user can act on */
function invalidReason(st: Structure): string | null {
  const um = (v: number) => `${Math.round(v * 1000 * 10) / 10} µm`;
  for (const tr of st.traces) {
    const lo = Math.min(tr.wb, tr.wt), hi = Math.max(tr.wb, tr.wt);
    if (tr.t > 0 && lo < 0.15 * hi)
      return tl`Geometrie ungültig: Der Leiter ist fast dreieckig (schmale Seite ${um(lo)} bei ${um(hi)} Basis) – W vergrößern oder den Ätzabtrag verringern.`;
  }
  return overlapReason(st, um);
}

/** traces that overlap or touch (or, with `um`, come closer than 1 µm side by side) */
function overlapReason(st: Structure, um?: (v: number) => string): string | null {
  for (let i = 0; i < st.traces.length; i++)
    for (let j = i + 1; j < st.traces.length; j++) {
      const a = st.traces[i], b = st.traces[j];
      const wa = Math.max(a.wb, a.wt) / 2, wb = Math.max(b.wb, b.wt) / 2;
      const gapX = Math.abs(a.cx - b.cx) - wa - wb;
      const gapY = Math.max(a.yb, b.yb) - Math.min(a.yb + a.t, b.yb + b.t);
      const gnd = a.ground || b.ground;
      if (gapX <= 0 && gapY <= 0)
        return gnd ? tl('Geometrie ungültig: Leiter und Massestreifen berühren sich – G vergrößern.') : tl('Geometrie ungültig: Die Leiter überlappen oder berühren sich – Abstand vergrößern.');
      if (um && gapY <= 0 && gapX < 1e-3)
        return gnd
          ? tl`Geometrie ungültig: Der Massestreifen kommt dem Leiter an der breiten Seite zu nahe (${um(Math.max(0, gapX))}) – G vergrößern.`
          : tl`Geometrie ungültig: Die Leiter kommen sich an der breiten Seite zu nahe (${um(Math.max(0, gapX))}) – S vergrößern.`;
    }
  return null;
}

/**
 * Sort tracks left to right, merge tracks that come too close but live in
 * disjoint y-bands (e.g. stacked broadside edges), drop mask tracks that would
 * collide, and verify that no two tracks cross on any row.
 */
function organizeTracks(tracks: Track[], Y: number[], tol: number): Track[] {
  let list = [...tracks].sort((a, b) => trackRef(a) - trackRef(b));
  for (let pass = 0; pass < 20; pass++) {
    let changed = false;
    for (let j = 0; j + 1 < list.length; j++) {
      const a = list[j], b = list[j + 1];
      let minGap = Infinity;
      for (const y of Y) minGap = Math.min(minGap, trackX(b, y) - trackX(a, y));
      if (minGap > tol) continue;
      const [a0, a1] = yRange(a), [b0, b1] = yRange(b);
      const disjoint = a1 < b0 || b1 < a0;
      if (a.kind === 'mask' || b.kind === 'mask') {
        list.splice(a.kind === 'mask' ? j : j + 1, 1);
        changed = true;
        break;
      }
      if (disjoint && a.kind === 'edge' && b.kind === 'edge') {
        const pts = [...a.pts, ...b.pts].sort((p, q) => p.y - q.y);
        const merged: Track = { pts, h: Math.min(a.h, b.h), kind: 'edge', ids: [...a.ids, ...b.ids] };
        list.splice(j, 2, merged);
        list = list.sort((p, q) => trackRef(p) - trackRef(q));
        changed = true;
        break;
      }
      throw new Error(tl('Geometrie ungültig: Leiter überlappen oder berühren sich.'));
    }
    if (!changed) break;
  }
  return list;
}
