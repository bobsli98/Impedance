// Hatched (cross-hatched) reference planes.
//
// The 2D cross-section solver assumes solid planes. A hatched plane is
// periodic along the line, so its effect is computed on one unit cell in
// 3D: the slice between two mirror planes of the pattern (a bar centre and
// the next hole centre). Finite integration on a rectilinear grid gives
//
//  · the capacitance matrix with dielectrics (and in vacuum): Laplace for
//    the potential, conductors at fixed potentials, the mirror planes are
//    natural (Neumann) boundaries;
//  · the inverse inductance matrix from magnetostatics: at the frequencies
//    of interest the conductors are perfect (skin effect), so B vanishes in
//    them, the vector potential there is a gradient, and since the flux
//    through each closed hole of a perfect conductor is zero it can be
//    gauged to a·ẑ in a conductor carrying the flux a per length (0 in the
//    planes). The free edges follow from curl-curl with a grad-div gauge
//    term at the nodes clear of all conductors; on the mirror planes the
//    tangential vector potential vanishes (the current crosses them);
//  · the conductor loss as the surface integral ½·Rs·∮|Ht|².
//
// Holes let the magnetic field through more easily than the electric one,
// so L rises more than C falls: L·C0·c² > 1, and Z and εeff both grow.
//
// The unit-cell grid cannot match the accuracy of the 2D solver, so only
// the change is taken from it: the same grid without the hatch (the solid
// planes, z-invariant: a single cell layer) gives the reference, and
//   X(hatched) = X(2D solver) + [X_3D(hatched) − X_3D(solid)]
// for C, C0 and Γ = L⁻¹; the conductor loss is scaled by the ratio of the
// two surface integrals.

import type { Params, Structure, TraceShape, SolveResult } from './types';
import { buildStructure, inMask, hatchedPlanes } from './structure';
export { hasTopPlane, hatchedPlanes, hatchOn } from './structure';
import { grid1d, stencil7, micFactor, micApply, stencilApply, pcg, type Zone, type Stencil7 } from './fit3d';
import { EPS0, C0 as C_LIGHT, modalEeff } from './solve';
import { tl } from '../i18n';

export const MU0 = 4e-7 * Math.PI;

export type HatchPlanes = 'off' | 'bottom' | 'top' | 'both';

export class HatchError extends Error {}

export interface HatchSpec {
  bottom: boolean;
  top: boolean;
  /** 45: bars at ±45° to the line, 90: bars along and across it */
  angle: 45 | 90;
  /** centre-to-centre distance of the bars (mm) */
  pitch: number;
  /** bar width (mm) */
  bar: number;
  /** lateral position of a bar crossing relative to the trace (pair) centre (mm) */
  offset: number;
  /** dielectric behind a hatched plane (mm, εr), then air or a solid plane */
  backH: number;
  backEr: number;
  backGnd: boolean;
  /** copper thickness of the planes (mm) */
  tp: number;
}

/** The hatch of a parameter set, or null for solid planes. */
export function hatchSpec(p: Params): HatchSpec | null {
  const { bottom, top } = hatchedPlanes(p);
  if (!top && !bottom) return null;
  if (!(p.hatchBar < p.hatchPitch)) return null; // no holes: a solid plane
  return {
    bottom,
    top,
    angle: p.hatchAngle === 90 ? 90 : 45,
    pitch: p.hatchPitch,
    bar: p.hatchBar,
    offset: p.hatchOffset,
    backH: Math.max(0, p.hatchBackH),
    backEr: Math.max(1, p.hatchBackEr),
    backGnd: !!p.hatchBackGnd,
    tp: p.t > 0 ? p.t : 0.018,
  };
}

/** Copper share of a hatched plane. */
export function hatchFill(pitch: number, bar: number): number {
  const o = Math.max(0, pitch - bar) / pitch;
  return 1 - o * o;
}

/** Length of the unit cell between two mirror planes (mm). */
export const cellLength = (h: Pick<HatchSpec, 'angle' | 'pitch'>): number => (h.angle === 90 ? h.pitch / 2 : h.pitch / Math.SQRT2);

/** Distance of u to the nearest multiple of P. */
function dist(u: number, P: number): number {
  return Math.abs(u - P * Math.round(u / P));
}

/** Is the hatched plane copper at (x, z)? z = 0 is a bar centre (90°) or a bar crossing (45°). */
export function hatchCopper(h: Pick<HatchSpec, 'angle' | 'pitch' | 'bar' | 'offset'>, x: number, z: number): boolean {
  const P = h.pitch, b2 = h.bar / 2, xr = x - h.offset;
  if (h.angle === 90) return dist(xr, P) < b2 || dist(z, P) < b2;
  return dist((xr - z) / Math.SQRT2, P) < b2 || dist((xr + z) / Math.SQRT2, P) < b2;
}

// ---------------------------------------------------------------------------
// unit-cell model

/** weight of the gauge term against curl-curl (fastest convergence about here) */
const TAU = 0.25;
const K_DIEL = 0, K_GND = 1; // conductor c (1-based) is kind 1 + c

interface Layout {
  st: Structure;
  hs: HatchSpec;
  nC: number;
  /** y ranges */
  yBot: number;
  yTop: number;
  /** top plane (stripline, broadside) */
  T: number | null;
}

function inTrace(tr: TraceShape, x: number, y: number, tEff: number): boolean {
  if (y < tr.yb || y > tr.yb + tEff) return false;
  const s = tEff > 0 ? (y - tr.yb) / tEff : 0;
  const half = (tr.wb + (tr.wt - tr.wb) * s) / 2;
  return Math.abs(x - tr.cx) <= half;
}

/**
 * The hatch at a cell centre; with snap (45°) decided at the centre of the
 * lattice cell around it, so cells split by other lines do not change the
 * staircase of the bars.
 */
function copperAt(hs: HatchSpec, x: number, z: number, snap: number): boolean {
  if (snap > 0) {
    x = hs.offset + (Math.floor((x - hs.offset) / snap) + 0.5) * snap;
    z = (Math.floor(z / snap) + 0.5) * snap;
  }
  return hatchCopper(hs, x, z);
}

/** Material of the cell with centre (x, y, z): [kind, εr]. */
function material(L: Layout, hatched: boolean, vacuum: boolean, x: number, y: number, z: number, snap = 0): [number, number] {
  const { st, hs } = L;
  const er = (v: number): [number, number] => [K_DIEL, vacuum ? 1 : v];
  for (const tr of st.traces) if (inTrace(tr, x, y, tr.t > 0 ? tr.t : TSHEET)) return [tr.ground ? K_GND : 1 + tr.cond, 1];
  // lower plane and what lies behind it
  if (y < 0) {
    if (y >= -hs.tp) return hatched && hs.bottom && !copperAt(hs, x, z, snap) ? er(hs.backEr) : [K_GND, 1];
    if (y >= -hs.tp - hs.backH) return er(hs.backEr);
    return hs.backGnd ? [K_GND, 1] : er(1);
  }
  if (L.T !== null && y > L.T) {
    const d = y - L.T;
    if (d <= hs.tp) return hatched && hs.top && !copperAt(hs, x, z, snap) ? er(hs.backEr) : [K_GND, 1];
    if (d <= hs.tp + hs.backH) return er(hs.backEr);
    return hs.backGnd ? [K_GND, 1] : er(1);
  }
  for (const l of st.layers) if (y >= l.y0 && y <= l.y1) return er(l.er);
  if (st.mask && inMask(st, x, y)) return er(st.mask.er);
  return er(1);
}

/** thickness given to traces without thickness in the 3D model (mm) */
const TSHEET = 0.004;

export interface HatchGrid {
  x: number[];
  y: number[];
  /** the unit cell along the line */
  z: number[];
  Lc: number;
  /** 45°: the lattice the pattern is decided on */
  snap?: number;
  /** the traces with their edges on the grid (moved onto a nearby line of the pattern) */
  traces?: TraceShape[];
}

/**
 * Grid per precision: resolution (fraction of the base cell sizes) and node
 * cap, for the electric parts and for the magnetic part. The magnetic part
 * only gives the ratio of magnetic to electric leakage (it converges on
 * coarse grids) and the loss ratios, so it runs coarser.
 */
export const HATCH_LEVELS = {
  live: { e: 0.35, eMax: 120_000, m: 0.7, mMax: 30_000 },
  fine: { e: 0.25, eMax: 300_000, m: 0.5, mMax: 80_000 },
};
export type HatchLevel = keyof typeof HATCH_LEVELS;

function layout(st0: Structure, hs: HatchSpec): Layout {
  // the traces as rectangles of the same cross-section: the slanted sides of
  // an etched trace would make a staircase on the grid that changes with the
  // width, and the trace shape drops out of the ratios taken from the cell
  const st: Structure = { ...st0, traces: st0.traces.map((tr) => ({ ...tr, wb: (tr.wb + tr.wt) / 2, wt: (tr.wb + tr.wt) / 2 })) };
  const nC = st.nCond;
  let syMax = 0;
  for (const tr of st.traces) syMax = Math.max(syMax, tr.yb + Math.max(tr.t, TSHEET));
  for (const l of st.layers) syMax = Math.max(syMax, l.y1);
  if (st.mask) for (const tr of st.traces) syMax = Math.max(syMax, tr.yb + tr.t + st.mask.c2, st.mask.y0 + st.mask.c1);
  const T = st.topGround;
  const span = Math.max(...st.traces.map((tr) => Math.abs(tr.cx) + Math.max(tr.wb, tr.wt) / 2)) * 2;
  // how far the field reaches behind a hatched plane (hole leakage, and for 45° the line's own scale)
  const reach = Math.max(1.5 * hs.pitch, 2 * Math.min(...st.traces.map((tr) => tr.yb)) + span / 2);
  const back = (on: boolean) => (on ? hs.tp + hs.backH + (hs.backGnd ? Math.max(hs.tp, 0.01) : Math.max(reach - hs.backH, reach * 0.5)) : hs.tp);
  const yBot = -back(hs.bottom);
  const yTop = T !== null ? T + back(hs.top) : syMax + Math.max(3 * syMax, span);
  return { st, hs, nC, yBot, yTop, T };
}

function buildGrid(L: Layout, budget: number, scale: number): HatchGrid {
  const { st, hs } = L;
  const P = hs.pitch, b = hs.bar, hole = P - b;
  const Lc = cellLength(hs);
  const span = Math.max(...st.traces.map((tr) => Math.abs(tr.cx) + Math.max(tr.wb, tr.wt) / 2)) * 2;
  const hRef = L.T ?? Math.max(...st.traces.map((tr) => tr.yb + tr.t));
  const X = span / 2 + Math.max(4 * hRef, 1.5 * P);
  // feature sizes
  const ws: number[] = [], gaps: number[] = [];
  for (const tr of st.traces) ws.push(Math.min(tr.wb, tr.wt));
  for (let i = 0; i < st.traces.length; i++)
    for (let j = i + 1; j < st.traces.length; j++) {
      const a = st.traces[i], c = st.traces[j];
      const gx = Math.abs(c.cx - a.cx) - (Math.max(a.wb, a.wt) + Math.max(c.wb, c.wt)) / 2;
      const gy = Math.abs(c.yb - a.yb) - Math.max(a.t, TSHEET);
      if (gx > 0) gaps.push(gx);
      if (gy > 0) gaps.push(gy);
    }
  const hBelow = Math.min(...st.traces.map((tr) => tr.yb));
  const hAbove = L.T !== null ? Math.min(...st.traces.map((tr) => L.T! - tr.yb - Math.max(tr.t, TSHEET))) : Infinity;
  // start fine and coarsen until the grid fits the budget
  const hf0 = Math.min(...ws.map((w) => w / 4), ...gaps.map((g) => g / 3), hBelow / 3, hAbove / 3);
  const hh0 = Math.min(Math.min(b, hole) / (hs.angle === 90 ? 2 : 3), Lc / 4);
  let hf = hf0 * scale, hh = hh0 * scale;
  const G = 1.3;
  // the hatch is resolved out to here
  const Xh = span / 2 + 2 * Math.min(hRef, 2 * hBelow) + P / 2;
  let x: number[] = [], y: number[] = [], z: number[] = [];
  let snap = 0;
  let traces = st.traces;
  for (let attempt = 0; attempt < 60; attempt++) {
    // x: the lines of the pattern (45°: uniform cells on its lattice, Lc = n·h,
    // so the staircase of the bars does not change when the trace moves or
    // widens; 90°: the bar edges), trace edges, fine over the traces and
    // over the hatch near them
    const nz = Math.max(4, Math.ceil(Lc / hh - 1e-9));
    const h45 = Lc / nz;
    snap = hs.angle === 90 ? 0 : h45;
    const pattern: number[] = [];
    if (hs.angle === 90)
      for (let m = Math.floor((-X - hs.offset) / P) - 1; m <= Math.ceil((X - hs.offset) / P) + 1; m++)
        pattern.push(hs.offset + m * P - b / 2, hs.offset + m * P + b / 2);
    else for (let m = Math.ceil((-Xh - hs.offset) / h45); hs.offset + m * h45 <= Xh; m++) pattern.push(hs.offset + m * h45);
    // a trace edge close to a line of the pattern would leave a sliver of a
    // cell (slow and poorly conditioned): it moves onto the line. The cell
    // gives ratios, which hardly change with such a small change of width.
    const near = 0.25 * (hs.angle === 90 ? Math.min(hh, b / 2) : h45);
    const onto = (e: number) => {
      let best = e, d = near;
      for (const q of pattern) if (Math.abs(q - e) < d) (d = Math.abs(q - e)), (best = q);
      return best;
    };
    traces = st.traces.map((tr) => {
      const l = onto(tr.cx - tr.wb / 2), r = onto(tr.cx + tr.wb / 2);
      return r - l > tr.wb / 2 ? { ...tr, cx: (l + r) / 2, wb: r - l, wt: r - l } : tr;
    });
    const linesX: number[] = [...pattern];
    const zonesX: Zone[] = [];
    for (const tr of traces) {
      linesX.push(tr.cx - tr.wb / 2, tr.cx + tr.wb / 2);
      const hw = tr.wb / 2;
      zonesX.push({ a: tr.cx - hw - hf, b: tr.cx + hw + hf, h: hf });
    }
    zonesX.push({ a: -Xh, b: Xh, h: hh });
    x = grid1d(-X, X, linesX, zonesX, Math.max(X / 8, hh), G);
    // y: every interface; fine at the traces and at the hatched planes
    const linesY = [L.yBot, L.yTop, 0, -hs.tp, -hs.tp - hs.backH];
    const zonesY: Zone[] = [];
    for (const tr of st.traces) {
      linesY.push(tr.yb, tr.yb + Math.max(tr.t, TSHEET));
      zonesY.push({ a: tr.yb, b: tr.yb + Math.max(tr.t, TSHEET), h: hf });
    }
    for (const l of st.layers) linesY.push(l.y0, l.y1);
    if (st.mask) linesY.push(st.mask.y0 + st.mask.c1);
    const hp = Math.min(hh, hBelow / 3);
    if (hs.bottom) zonesY.push({ a: -hs.tp, b: 0, h: hp });
    else zonesY.push({ a: 0, b: 0, h: Math.max(hf, hBelow / 4) });
    if (L.T !== null) {
      linesY.push(L.T, L.T + hs.tp, L.T + hs.tp + hs.backH);
      zonesY.push(hs.top ? { a: L.T, b: L.T + hs.tp, h: Math.min(hh, hAbove / 3) } : { a: L.T, b: L.T, h: Math.max(hf, hAbove / 4) });
    }
    y = grid1d(L.yBot, L.yTop, linesY, zonesY, Math.max((L.yTop - L.yBot) / 8, hh), G);
    // z: the unit cell, about uniform
    z = hs.angle === 90 ? grid1d(0, Lc, [b / 2], [{ a: 0, b: Lc, h: hh }], hh, G) : Array.from({ length: nz + 1 }, (_, k) => (Lc * k) / nz);
    if (x.length * y.length * z.length <= budget) break;
    hf = Math.min(hf * 1.1, Math.max(hf0, hBelow / 2));
    hh = Math.min(hh * 1.1, Lc / 2);
  }
  return { x, y, z, Lc, snap, traces };
}

interface Cells {
  nx: number;
  ny: number;
  nz: number;
  kind: Uint8Array;
  er: Float64Array;
}

function classify(g: { x: number[]; y: number[]; z: number[] }, mat: (x: number, y: number, z: number) => [number, number]): Cells {
  const nx = g.x.length, ny = g.y.length, nz = g.z.length;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const kind = new Uint8Array(cx * cy * cz), er = new Float64Array(cx * cy * cz);
  for (let k = 0; k < cz; k++) {
    const zc = (g.z[k] + g.z[k + 1]) / 2;
    for (let j = 0; j < cy; j++) {
      const yc = (g.y[j] + g.y[j + 1]) / 2;
      for (let i = 0; i < cx; i++) {
        const q = (k * cy + j) * cx + i;
        const [kd, e] = mat((g.x[i] + g.x[i + 1]) / 2, yc, zc);
        kind[q] = kd;
        er[q] = e;
      }
    }
  }
  return { nx, ny, nz, kind, er };
}

const diffs = (v: number[]): Float64Array => Float64Array.from(v.slice(1).map((a, i) => a - v[i]));
/** dual lengths at the nodes (halves on the boundary) */
function duals(d: Float64Array): Float64Array {
  const n = d.length + 1, D = new Float64Array(n);
  for (let i = 0; i < n; i++) D[i] = ((i > 0 ? d[i - 1] : 0) + (i < n - 1 ? d[i] : 0)) / 2;
  return D;
}

/** conductor kind per node (0 = free); throws when two conductors touch */
function nodeKinds(c: Cells): Uint8Array {
  const { nx, ny, nz, kind } = c;
  const nxy = nx * ny;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const nk = new Uint8Array(nxy * nz);
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        const kd = kind[(k * cy + j) * cx + i];
        if (kd === K_DIEL) continue;
        const n = (k * ny + j) * nx + i;
        for (const m of [n, n + 1, n + nx, n + nx + 1, n + nxy, n + nxy + 1, n + nxy + nx, n + nxy + nx + 1]) {
          if (nk[m] && nk[m] !== kd) throw new HatchError(tl('Leiter berühren sich im 3D-Modell der gehachten Fläche (Abstand zu klein)'));
          nk[m] = kd;
        }
      }
  return nk;
}

interface Solved {
  /** capacitance or inverse-inductance matrix per length (F/m or 1/(H/m)) */
  M: number[];
  /** surface integrals of |Bt|² per length for excitation pairs (loss) on the traces and on the planes, magnetic only */
  S?: number[];
  SG?: number[];
  iterations: number;
  nodes: number;
  /** the solutions per conductor (start values for a similar problem on the same grid) */
  sols: Float64Array[];
}

/** Electrostatics: Maxwell capacitance matrix per length (F/m). */
function electric(g: HatchGrid, c: Cells, nC: number, tol: number, start?: Float64Array[]): Solved {
  const { nx, ny, nz } = c;
  const nxy = nx * ny, N = nxy * nz;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const dx = diffs(g.x), dy = diffs(g.y), dz = diffs(g.z);
  const nk = nodeKinds(c);
  // edge conductances εr·area/length from the dielectric cells around each edge
  const gxr = new Float64Array(N), gyr = new Float64Array(N), gzr = new Float64Array(N);
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        const q = (k * cy + j) * cx + i;
        if (c.kind[q] !== K_DIEL) continue;
        const e = c.er[q];
        const n = (k * ny + j) * nx + i;
        const ax = (e * dy[j] * dz[k]) / (4 * dx[i]), ay = (e * dx[i] * dz[k]) / (4 * dy[j]), az = (e * dx[i] * dy[j]) / (4 * dz[k]);
        gxr[n] += ax; gxr[n + nx] += ax; gxr[n + nxy] += ax; gxr[n + nxy + nx] += ax;
        gyr[n] += ay; gyr[n + 1] += ay; gyr[n + nxy] += ay; gyr[n + nxy + 1] += ay;
        gzr[n] += az; gzr[n + 1] += az; gzr[n + nx] += az; gzr[n + nx + 1] += az;
      }
  // free-node system
  const s = stencil7(nx, ny, nz);
  for (let n = 0; n < N; n++) {
    const i = n % nx, j = ((n - i) / nx) % ny;
    const link = (m: number, cnd: number, out: Float64Array) => {
      if (!cnd) return;
      if (!nk[n]) s.diag[n] += cnd;
      if (!nk[m]) s.diag[m] += cnd;
      if (!nk[n] && !nk[m]) out[n] = cnd;
    };
    if (i < cx) link(n + 1, gxr[n], s.gx);
    if (j < cy) link(n + nx, gyr[n], s.gy);
    if (n + nxy < N) link(n + nxy, gzr[n], s.gz);
  }
  for (let n = 0; n < N; n++) if (nk[n] || !(s.diag[n] > 0)) s.diag[n] = 1;
  const pc = micFactor(s);
  const q = new Float64Array(N);
  const phis: Float64Array[] = [];
  let iterations = 0;
  for (let cond = 1; cond <= nC; cond++) {
    const val = (n: number) => (nk[n] === 1 + cond ? 1 : 0);
    const rhs = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      if (nk[n]) continue;
      const i = n % nx, j = ((n - i) / nx) % ny, k = (n - j * nx - i) / nxy;
      if (i > 0 && nk[n - 1]) rhs[n] += gxr[n - 1] * val(n - 1);
      if (i < cx && nk[n + 1]) rhs[n] += gxr[n] * val(n + 1);
      if (j > 0 && nk[n - nx]) rhs[n] += gyr[n - nx] * val(n - nx);
      if (j < cy && nk[n + nx]) rhs[n] += gyr[n] * val(n + nx);
      if (k > 0 && nk[n - nxy]) rhs[n] += gzr[n - nxy] * val(n - nxy);
      if (k < cz && nk[n + nxy]) rhs[n] += gzr[n] * val(n + nxy);
    }
    const xs = new Float64Array(N);
    if (start) for (let n = 0; n < N; n++) xs[n] = nk[n] ? 0 : start[cond - 1][n];
    iterations += pcg(N, (v, out) => stencilApply(s, v, out), (r, zv) => micApply(s, pc, r, zv, q), rhs, xs, tol, 6000);
    for (let n = 0; n < N; n++) if (nk[n]) xs[n] = val(n);
    phis.push(xs);
  }
  // C_ab = Σ G·Δφa·Δφb (energy products)
  const M = new Array(nC * nC).fill(0);
  for (let a = 0; a < nC; a++)
    for (let b = a; b < nC; b++) {
      const pa = phis[a], pb = phis[b];
      let w = 0;
      for (let n = 0; n < N; n++) {
        const i = n % nx, j = ((n - i) / nx) % ny;
        if (i < cx && gxr[n]) w += gxr[n] * (pa[n + 1] - pa[n]) * (pb[n + 1] - pb[n]);
        if (j < cy && gyr[n]) w += gyr[n] * (pa[n + nx] - pa[n]) * (pb[n + nx] - pb[n]);
        if (n + nxy < N && gzr[n]) w += gzr[n] * (pa[n + nxy] - pa[n]) * (pb[n + nxy] - pb[n]);
      }
      M[a * nC + b] = M[b * nC + a] = (EPS0 * w) / g.Lc;
    }
  return { M, iterations, nodes: N, sols: phis };
}

/**
 * Magnetostatics with perfect conductors: inverse inductance matrix per
 * length (1/(H/m)) and the surface integrals of |Bt|² (loss).
 */
function magnetic(g: HatchGrid, c: Cells, nC: number, tol: number, start?: Float64Array[]): Solved {
  const { nx, ny, nz, kind } = c;
  const nxy = nx * ny, N = nxy * nz;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const dx = diffs(g.x), dy = diffs(g.y), dz = diffs(g.z);
  const Dx = duals(dx), Dy = duals(dy), Dz = duals(dz);
  const idx = dx.map((v) => 1 / v), idy = dy.map((v) => 1 / v), idz = dz.map((v) => 1 / v);
  const N3 = 3 * N, OY = N, OZ = 2 * N;
  // fixed edges: every edge of a conductor cell, the tangential edges on the mirror planes, unused slots
  const fixed = new Uint8Array(N3);
  const zCond = new Uint8Array(N); // conductor kind of a fixed z-edge
  for (let n = 0; n < N; n++) {
    const i = n % nx, j = ((n - i) / nx) % ny, k = (n - j * nx - i) / nxy;
    if (i === cx) fixed[n] = 1;
    if (j === cy) fixed[OY + n] = 1;
    if (k === cz) fixed[OZ + n] = 1;
    if (k === 0 || k === cz) fixed[n] = fixed[OY + n] = 1;
  }
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        const kd = kind[(k * cy + j) * cx + i];
        if (kd === K_DIEL) continue;
        const n = (k * ny + j) * nx + i;
        for (const m of [n, n + nx, n + nxy, n + nxy + nx]) fixed[m] = 1;
        for (const m of [n, n + 1, n + nxy, n + nxy + 1]) fixed[OY + m] = 1;
        for (const m of [n, n + 1, n + nx, n + nx + 1]) {
          if (zCond[m] && zCond[m] !== kd) throw new HatchError(tl('Leiter berühren sich im 3D-Modell der gehachten Fläche (Abstand zu klein)'));
          zCond[m] = kd;
          fixed[OZ + m] = 1;
        }
      }
  // gauge nodes: every incident edge free
  const gauge: number[] = [];
  for (let n = 0; n < N; n++) {
    const i = n % nx, j = ((n - i) / nx) % ny, k = (n - j * nx - i) / nxy;
    if (i < cx && fixed[n]) continue;
    if (i > 0 && fixed[n - 1]) continue;
    if (j < cy && fixed[OY + n]) continue;
    if (j > 0 && fixed[OY + n - nx]) continue;
    if (k < cz && fixed[OZ + n]) continue;
    if (k > 0 && fixed[OZ + n - nxy]) continue;
    if (k === 0 || k === cz) continue;
    gauge.push(n);
  }
  const gN = Int32Array.from(gauge);

  /** out = K v (curl-curl plus grad-div at the gauge nodes), all entries */
  const raw = (v: Float64Array, out: Float64Array) => {
    out.fill(0);
    // faces normal to z: b = ax(n) + ay(n+1) − ax(n+nx) − ay(n)
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < cy; j++) {
        const base = (k * ny + j) * nx, wkj = Dz[k] * idy[j];
        for (let i = 0; i < cx; i++) {
          const n = base + i;
          const b = v[n] + v[OY + n + 1] - v[n + nx] - v[OY + n];
          if (b === 0) continue;
          const wb = wkj * idx[i] * b;
          out[n] += wb; out[OY + n + 1] += wb; out[n + nx] -= wb; out[OY + n] -= wb;
        }
      }
    // faces normal to x: b = ay(n) + az(n+nx) − ay(n+nxy) − az(n)
    for (let k = 0; k < cz; k++)
      for (let j = 0; j < cy; j++) {
        const base = (k * ny + j) * nx, wkj = idz[k] * idy[j];
        for (let i = 0; i < nx; i++) {
          const n = base + i;
          const b = v[OY + n] + v[OZ + n + nx] - v[OY + n + nxy] - v[OZ + n];
          if (b === 0) continue;
          const wb = wkj * Dx[i] * b;
          out[OY + n] += wb; out[OZ + n + nx] += wb; out[OY + n + nxy] -= wb; out[OZ + n] -= wb;
        }
      }
    // faces normal to y: b = az(n) + ax(n+nxy) − az(n+1) − ax(n)
    for (let k = 0; k < cz; k++)
      for (let j = 0; j < ny; j++) {
        const base = (k * ny + j) * nx, wkj = idz[k] * Dy[j];
        for (let i = 0; i < cx; i++) {
          const n = base + i;
          const b = v[OZ + n] + v[n + nxy] - v[OZ + n + 1] - v[n];
          if (b === 0) continue;
          const wb = wkj * idx[i] * b;
          out[OZ + n] += wb; out[n + nxy] += wb; out[OZ + n + 1] -= wb; out[n] -= wb;
        }
      }
    // grad-div
    for (let t = 0; t < gN.length; t++) {
      const n = gN[t];
      const i = n % nx, j = ((n - i) / nx) % ny, k = (n - j * nx - i) / nxy;
      const ayz = Dy[j] * Dz[k], axz = Dx[i] * Dz[k], axy = Dx[i] * Dy[j];
      const cxp = i < cx ? ayz * idx[i] : 0, cxm = i > 0 ? ayz * idx[i - 1] : 0;
      const cyp = j < cy ? axz * idy[j] : 0, cym = j > 0 ? axz * idy[j - 1] : 0;
      const czp = k < cz ? axy * idz[k] : 0, czm = k > 0 ? axy * idz[k - 1] : 0;
      const d = cxp * v[n] - (cxm ? cxm * v[n - 1] : 0) + cyp * v[OY + n] - (cym ? cym * v[OY + n - nx] : 0) + czp * v[OZ + n] - (czm ? czm * v[OZ + n - nxy] : 0);
      if (d === 0) continue;
      const tt = (TAU * d) / (axy * Dz[k]);
      if (cxp) out[n] += cxp * tt;
      if (cxm) out[n - 1] -= cxm * tt;
      if (cyp) out[OY + n] += cyp * tt;
      if (cym) out[OY + n - nx] -= cym * tt;
      if (czp) out[OZ + n] += czp * tt;
      if (czm) out[OZ + n - nxy] -= czm * tt;
    }
  };

  // block preconditioner: per component the couplings to the same component (7-point)
  const blocks: Stencil7[] = [stencil7(nx, ny, nz), stencil7(nx, ny, nz), stencil7(nx, ny, nz)];
  const pair = (bl: number, e1: number, e2: number, w: number, dir: 'gx' | 'gy' | 'gz') => {
    // edges e1 (sign +) and e2 (sign −) share a face or node with weight w; e2 = e1 + stride
    const B = blocks[bl], off = bl * N;
    const f1 = fixed[off + e1], f2 = fixed[off + e2];
    if (!f1) B.diag[e1] += w;
    if (!f2) B.diag[e2] += w;
    if (!f1 && !f2) B[dir][e1] += w;
  };
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        const n = (k * ny + j) * nx + i, w = Dz[k] * idy[j] * idx[i];
        pair(0, n, n + nx, w, 'gy');
        pair(1, n, n + 1, w, 'gx');
      }
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < nx; i++) {
        const n = (k * ny + j) * nx + i, w = idz[k] * idy[j] * Dx[i];
        pair(1, n, n + nxy, w, 'gz');
        pair(2, n, n + nx, w, 'gy');
      }
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < cx; i++) {
        const n = (k * ny + j) * nx + i, w = idz[k] * Dy[j] * idx[i];
        pair(2, n, n + 1, w, 'gx');
        pair(0, n, n + nxy, w, 'gz');
      }
  for (let t = 0; t < gN.length; t++) {
    const n = gN[t];
    const i = n % nx, j = ((n - i) / nx) % ny, k = (n - j * nx - i) / nxy;
    const V = (Dx[i] * Dy[j] * Dz[k]) / TAU;
    const ayz = Dy[j] * Dz[k], axz = Dx[i] * Dz[k], axy = Dx[i] * Dy[j];
    const add = (bl: number, ep: number, cp: number, em: number, cm: number, dir: 'gx' | 'gy' | 'gz') => {
      const B = blocks[bl];
      if (cp) B.diag[ep] += (cp * cp) / V;
      if (cm) B.diag[em] += (cm * cm) / V;
      if (cp && cm) B[dir][em] += (cp * cm) / V;
    };
    add(0, n, i < cx ? ayz * idx[i] : 0, n - 1, i > 0 ? ayz * idx[i - 1] : 0, 'gx');
    add(1, n, j < cy ? axz * idy[j] : 0, n - nx, j > 0 ? axz * idy[j - 1] : 0, 'gy');
    add(2, n, k < cz ? axy * idz[k] : 0, n - nxy, k > 0 ? axy * idz[k - 1] : 0, 'gz');
  }
  for (let bl = 0; bl < 3; bl++) {
    const B = blocks[bl];
    for (let n = 0; n < N; n++) if (fixed[bl * N + n] || !(B.diag[n] > 0)) B.diag[n] = 1;
  }
  const pcs = blocks.map((B) => micFactor(B));
  const scratch = new Float64Array(N);
  const precond = (r: Float64Array, zv: Float64Array) => {
    for (let bl = 0; bl < 3; bl++) micApply(blocks[bl], pcs[bl], r, zv, scratch, bl * N);
  };
  const op = (v: Float64Array, out: Float64Array) => {
    raw(v, out);
    for (let e = 0; e < N3; e++) if (fixed[e]) out[e] = v[e];
  };

  // one solve per conductor: flux 1 per length on it (z-edges a = dz), 0 elsewhere
  const sols: Float64Array[] = [];
  let iterations = 0;
  const tmp = new Float64Array(N3);
  for (let cond = 1; cond <= nC; cond++) {
    const ad = new Float64Array(N3);
    for (let n = 0; n < N; n++) if (zCond[n] === 1 + cond) ad[OZ + n] = dz[(n - (n % nxy)) / nxy];
    raw(ad, tmp);
    const rhs = new Float64Array(N3);
    for (let e = 0; e < N3; e++) if (!fixed[e]) rhs[e] = -tmp[e];
    const xs = new Float64Array(N3);
    if (start) for (let e = 0; e < N3; e++) xs[e] = fixed[e] ? 0 : start[cond - 1][e];
    const itc = pcg(N3, op, precond, rhs, xs, tol, 8000);
    iterations += itc;
    for (let e = 0; e < N3; e++) if (fixed[e]) xs[e] = ad[e];
    sols.push(xs);
  }

  // face fluxes per solution, energies and the surface integrals
  const fluxes = sols.map((v) => {
    const bz = new Float64Array(N), bx = new Float64Array(N), by = new Float64Array(N);
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < cy; j++)
        for (let i = 0; i < cx; i++) {
          const n = (k * ny + j) * nx + i;
          bz[n] = v[n] + v[OY + n + 1] - v[n + nx] - v[OY + n];
        }
    for (let k = 0; k < cz; k++)
      for (let j = 0; j < cy; j++)
        for (let i = 0; i < nx; i++) {
          const n = (k * ny + j) * nx + i;
          bx[n] = v[OY + n] + v[OZ + n + nx] - v[OY + n + nxy] - v[OZ + n];
        }
    for (let k = 0; k < cz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < cx; i++) {
          const n = (k * ny + j) * nx + i;
          by[n] = v[OZ + n] + v[n + nxy] - v[OZ + n + 1] - v[n];
        }
    return { bx, by, bz };
  });
  const M = new Array(nC * nC).fill(0);
  for (let a = 0; a < nC; a++)
    for (let b = a; b < nC; b++) {
      const fa = fluxes[a], fb = fluxes[b];
      let e = 0;
      for (let n = 0; n < N; n++) {
        const i = n % nx, j = ((n - i) / nx) % ny, k = (n - j * nx - i) / nxy;
        if (i < cx && j < cy) e += Dz[k] * idx[i] * idy[j] * fa.bz[n] * fb.bz[n];
        if (j < cy && k < cz) e += Dx[i] * idy[j] * idz[k] * fa.bx[n] * fb.bx[n];
        if (i < cx && k < cz) e += Dy[j] * idx[i] * idz[k] * fa.by[n] * fb.by[n];
      }
      M[a * nC + b] = M[b * nC + a] = e / (MU0 * g.Lc);
    }
  // |Bt|² on the conductor surfaces, B taken in the adjacent cell; traces and planes apart
  const S = new Array(nC * nC).fill(0), SG = new Array(nC * nC).fill(0);
  const kindAt = (i: number, j: number, k: number) => (i >= 0 && j >= 0 && k >= 0 && i < cx && j < cy && k < cz ? kind[(k * cy + j) * cx + i] : K_DIEL);
  const Bc = new Float64Array(3 * nC);
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        if (kind[(k * cy + j) * cx + i] !== K_DIEL) continue;
        const nb = [kindAt(i - 1, j, k), kindAt(i + 1, j, k), kindAt(i, j - 1, k), kindAt(i, j + 1, k), kindAt(i, j, k - 1), kindAt(i, j, k + 1)];
        if (nb.every((v) => v === K_DIEL)) continue;
        const n = (k * ny + j) * nx + i;
        for (let a = 0; a < nC; a++) {
          const f = fluxes[a];
          Bc[3 * a] = (f.bx[n] + f.bx[n + 1]) / (2 * dy[j] * dz[k]);
          Bc[3 * a + 1] = (f.by[n] + f.by[n + nx]) / (2 * dx[i] * dz[k]);
          Bc[3 * a + 2] = (f.bz[n] + f.bz[n + nxy]) / (2 * dx[i] * dy[j]);
        }
        for (let d = 0; d < 6; d++) {
          if (nb[d] === K_DIEL) continue;
          const axis = d >> 1; // normal of the conductor face
          const area = axis === 0 ? dy[j] * dz[k] : axis === 1 ? dx[i] * dz[k] : dx[i] * dy[j];
          const t1 = (axis + 1) % 3, t2 = (axis + 2) % 3;
          const out = nb[d] === K_GND ? SG : S;
          for (let a = 0; a < nC; a++)
            for (let b = a; b < nC; b++) {
              const v = area * (Bc[3 * a + t1] * Bc[3 * b + t1] + Bc[3 * a + t2] * Bc[3 * b + t2]);
              out[a * nC + b] += v;
              if (b !== a) out[b * nC + a] += v;
            }
        }
      }
  for (let e = 0; e < S.length; e++) {
    S[e] /= g.Lc;
    SG[e] /= g.Lc;
  }
  return { M, S, SG, iterations, nodes: N3, sols };
}

// ---------------------------------------------------------------------------
// Wheeler's rule on the grid: the plane surfaces lie on grid lines (all of
// them for 90°, the faces for 45°), so receding them is a shift of those
// lines by δ with the cells kept. The derivative of the discrete inductance
// converges like the inductance itself, unlike a surface integral of |Ht|²
// over the singular bar edges.

interface Move {
  axis: 0 | 1 | 2;
  at: number;
  /** direction into the metal */
  dir: 1 | -1;
}

/** the plane surfaces: faces (top and bottom) and, for 90°, the bar edges */
function planeMoves(L: Layout, hatched: boolean, which: 'all' | 'faces' | 'edges' = 'all'): Move[] {
  const { hs } = L;
  const mv: Move[] = [];
  if (which !== 'faces' && hatched && hs.angle === 90) {
    const P = hs.pitch, b = hs.bar;
    for (let m = -400; m <= 400; m++) {
      const c = hs.offset + m * P;
      mv.push({ axis: 0, at: c - b / 2, dir: 1 }, { axis: 0, at: c + b / 2, dir: -1 });
    }
    mv.push({ axis: 2, at: b / 2, dir: -1 });
  }
  if (which === 'edges') return mv;
  mv.push({ axis: 1, at: 0, dir: -1 });
  if (L.T !== null) mv.push({ axis: 1, at: L.T, dir: 1 });
  if (!hatched) return mv;
  if (hs.bottom) {
    mv.push({ axis: 1, at: -hs.tp, dir: 1 });
    if (hs.backGnd) mv.push({ axis: 1, at: -hs.tp - hs.backH, dir: -1 });
  }
  if (hs.top && L.T !== null) {
    mv.push({ axis: 1, at: L.T + hs.tp, dir: -1 });
    if (hs.backGnd) mv.push({ axis: 1, at: L.T + hs.tp + hs.backH, dir: 1 });
  }
  return mv;
}

/** indices of the moved grid lines, and the smallest cell next to one */
function moveIndex(g: HatchGrid, moves: Move[], keep: number[] = []): { idx: [number, number, number][]; hmin: number } {
  const ax = [g.x, g.y, g.z];
  const idx: [number, number, number][] = [];
  let hmin = Infinity;
  for (const m of moves) {
    const v = ax[m.axis];
    const tol = (v[v.length - 1] - v[0]) * 1e-6;
    // a bar edge on a trace edge stays (the trace must not change)
    if (m.axis === 0 && keep.some((k) => Math.abs(k - m.at) <= tol)) continue;
    for (let i = 1; i < v.length - 1; i++)
      if (Math.abs(v[i] - m.at) <= tol) {
        idx.push([m.axis, i, m.dir]);
        hmin = Math.min(hmin, v[i] - v[i - 1], v[i + 1] - v[i]);
      }
  }
  return { idx, hmin };
}

function shiftGrid(g: HatchGrid, idx: [number, number, number][], d: number): HatchGrid {
  const ax = [g.x.slice(), g.y.slice(), g.z.slice()];
  for (const [a, i, dir] of idx) ax[a][i] += dir * d;
  return { x: ax[0], y: ax[1], z: ax[2], Lc: g.Lc, snap: g.snap };
}

/** Γ and dΓ/dn (per mm of recession of the moved surfaces) from two shifted solves */
function magneticWheeler(g: HatchGrid, c: Cells, idx: [number, number, number][], d: number, nC: number, tol: number, start?: Float64Array[]) {
  const a = magnetic(shiftGrid(g, idx, d), c, nC, tol, start);
  const b = magnetic(shiftGrid(g, idx, -d), c, nC, tol, a.sols);
  return {
    M: a.M.map((v, i) => (v + b.M[i]) / 2),
    dM: a.M.map((v, i) => (v - b.M[i]) / (2 * d)),
    S: a.S!.map((v, i) => (v + b.S![i]) / 2),
    iterations: a.iterations + b.iterations,
    nodes: a.nodes,
    sols: b.sols,
  };
}

function inv(M: number[]): number[] {
  if (M.length === 1) return [1 / M[0]];
  const [a, b, c, d] = M;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det];
}
function mul(A: number[], B: number[]): number[] {
  if (A.length === 1) return [A[0] * B[0]];
  return [A[0] * B[0] + A[1] * B[2], A[0] * B[1] + A[1] * B[3], A[2] * B[0] + A[3] * B[2], A[2] * B[1] + A[3] * B[3]];
}
/** dL/dn = −L·(dΓ/dn)·L */
const dInductance = (G: number[], dG: number[]): number[] => {
  const L = inv(G);
  return mul(mul(L, dG), L).map((v) => -v);
};
/** a matrix seen by the line alone, and per line in the odd mode */
const seOf = (M: number[]) => M[0];
const oddOf = (M: number[]) => (M[0] + M[3] - M[1] - M[2]) / 2;

/** loss factor S(a)/I(a)² of a flux pattern a (I from Γ) */
function lossFactor(G: number[], S: number[], a: number[], nC: number): number {
  const I = new Array(nC).fill(0);
  let s = 0;
  for (let i = 0; i < nC; i++)
    for (let j = 0; j < nC; j++) {
      I[i] += G[i * nC + j] * a[j];
      s += a[i] * S[i * nC + j] * a[j];
    }
  const cur = nC === 1 || a[1] === 0 ? I[0] : (I[0] - I[1]) / 2;
  return s / (cur * cur);
}

// ---------------------------------------------------------------------------
// the correction

/**
 * E, E0: capacitance with and without dielectrics; M: magnetostatics and
 * loss; at 45° M and Mh for the narrower and the wider bar of the lattice
 * (see variants) and M9 for the edge share of the loss.
 */
export type HatchPart = 'E' | 'E0' | 'M' | 'Mh' | 'M9';

/** conductor loss with the hatch relative to solid planes, split into the traces and the planes */
export interface HatchLoss {
  traceSe: number;
  planeSe: number;
  traceOdd?: number;
  planeOdd?: number;
}

/** One part of the unit-cell solution: the hatched cell and its solid reference. */
export interface HatchPartResult {
  part: HatchPart;
  level: HatchLevel;
  nC: number;
  /** C (E), C0 (E0) or Γ (M) of the hatched cell and of the solid reference */
  hatched: number[];
  solid: number[];
  /** M: vacuum capacitance of the hatched cell on the same grid (magnetic against electric leakage) */
  c0?: number[];
  /** M: loss ratios; M9: the factor of the edges on the plane loss */
  loss?: HatchLoss;
  /** M, Mh: weight of the bar solved for */
  w?: number;
  /** E with HatchOptions.field: the potentials of the cell (field picture) */
  field?: HatchCellField;
  nodes: number;
  cells: number;
  iterations: number;
  ms: number;
}

/** the parts of the unit-cell solution, slowest first */
export function hatchParts(p: Params): HatchPart[] {
  return hatchSpec(p)?.angle === 45 ? ['M', 'Mh', 'M9', 'E', 'E0'] : ['M', 'E', 'E0'];
}

export interface HatchOptions {
  /** grid resolution instead of the level's (testing) */
  scale?: number;
  tol?: number;
  /** E: return the potentials of the cell for the field picture */
  field?: boolean;
}

/**
 * The electric solution of the hatched cell (part E), for the field picture:
 * node potentials per conductor (conductor c at 1 V, the others at 0 V) on
 * the grid, node index (k·ny + j)·nx + i, and the cells' materials.
 */
export interface HatchCellField {
  x: Float64Array;
  y: Float64Array;
  /** along the line, 0 … Lc (mirror planes at both ends) */
  z: Float64Array;
  u: Float32Array[];
  /** per cell: 0 dielectric, 1 ground, 1 + c conductor c */
  kind: Uint8Array;
  er: Float32Array;
}

/** the layout with the traces as the grid has them */
const onGrid = (L: Layout, g: HatchGrid): Layout => (g.traces ? { ...L, st: { ...L.st, traces: g.traces } } : L);

/** The grid of the electric or magnetic parts (diagnostics, tests). */
export function hatchGrid(p: Params, level: HatchLevel = 'live', kind: 'E' | 'M' = 'E'): HatchGrid {
  const hs = hatchSpec(p);
  if (!hs) throw new HatchError(tl('Keine gehachte Fläche'));
  const L = layout(buildStructure(p), hs);
  const lv = HATCH_LEVELS[level];
  return kind === 'M' ? buildGrid(L, lv.mMax, lv.m) : buildGrid(L, lv.eMax, lv.e);
}

export function solveHatchPart(p: Params, part: HatchPart, level: HatchLevel = 'live', o: HatchOptions = {}): HatchPartResult {
  const t0 = performance.now();
  const st = buildStructure(p);
  const hs = hatchSpec(p);
  if (!hs) throw new HatchError(tl('Keine gehachte Fläche'));
  const tol = o.tol ?? (part === 'E' || part === 'E0' ? 1e-7 : 1e-5);
  const lv = HATCH_LEVELS[level];
  if (part === 'M9') return edgeShare(st, hs, level, o, tol, t0);
  const mag = part === 'M' || part === 'Mh';
  const L0 = layout(st, hs);
  const g = mag ? buildGrid(L0, o.scale ? Infinity : lv.mMax, o.scale ?? lv.m) : buildGrid(L0, o.scale ? Infinity : lv.eMax, o.scale ?? lv.e);
  const L = onGrid(L0, g);
  const vacuum = part !== 'E';
  const all = variants(L, g);
  const vs = !mag ? all : part === 'M' ? all.slice(0, 1) : all.slice(1);
  const cells3 = vs.map((v) => classify(g, (x, y, z) => material(v.L, true, vacuum, x, y, z, g.snap)));
  const g2: HatchGrid = { x: g.x, y: g.y, z: [0, g.Lc], Lc: g.Lc };
  const cells2 = classify(g2, (x, y) => material(L, false, vacuum, x, y, 0));
  const nC = st.nCond;
  if (!vs.length) {
    // Mh with the bar on the lattice: nothing to add
    const z = new Array(nC * nC).fill(0);
    const loss: HatchLoss = { traceSe: 0, planeSe: 0, ...(nC > 1 ? { traceOdd: 0, planeOdd: 0 } : {}) };
    return { part, level, nC, hatched: z, solid: z, c0: z, loss, w: 0, nodes: 0, cells: 0, iterations: 0, ms: performance.now() - t0 };
  }
  const cells = cells3[0].kind.length;
  if (!mag) {
    const h: Solved[] = [];
    for (const c of cells3) h.push(electric(g, c, nC, tol, h[h.length - 1]?.sols));
    const s = electric(g2, cells2, nC, tol);
    const iterations = h.reduce((a, r) => a + r.iterations, s.iterations);
    const res: HatchPartResult = { part, level, nC, hatched: blend(vs, h.map((r) => r.M)), solid: s.M, nodes: h[0].nodes, cells, iterations, ms: performance.now() - t0 };
    if (o.field && part === 'E') res.field = cellField(g, vs, h, cells3);
    return res;
  }
  // trace edges stay where they are
  const keep = L.st.traces.flatMap((tr) => [tr.cx - tr.wb / 2, tr.cx + tr.wb / 2]);
  const m3 = moveIndex(g, planeMoves(L, true), keep), m2 = moveIndex(g2, planeMoves(L, false), keep);
  const d = 0.1 * Math.min(m3.hmin, m2.hmin);
  const s = magneticWheeler(g2, cells2, m2.idx, d, nC, tol);
  const dLs = dInductance(s.M, s.dM);
  const se = [1, ...(nC > 1 ? [0] : [])];
  let iterations = s.iterations;
  const per = cells3.map((c) => {
    const h = magneticWheeler(g, c, m3.idx, d, nC, tol);
    const e0 = electric(g, c, nC, tol);
    iterations += h.iterations + e0.iterations;
    // plane loss (Wheeler) and trace loss (surface integral, the trace corners cancel)
    const dLh = dInductance(h.M, h.dM);
    const loss = [lossFactor(h.M, h.S, se, nC) / lossFactor(s.M, s.S, se, nC), seOf(dLh) / seOf(dLs)];
    if (nC > 1) loss.push(lossFactor(h.M, h.S, [1, -1], nC) / lossFactor(s.M, s.S, [1, -1], nC), oddOf(dLh) / oddOf(dLs));
    return { M: h.M, c0: e0.M, loss, nodes: h.nodes };
  });
  const [r] = per;
  const loss: HatchLoss = { traceSe: r.loss[0], planeSe: r.loss[1] };
  if (nC > 1) {
    loss.traceOdd = r.loss[2];
    loss.planeOdd = r.loss[3];
  }
  return { part, level, nC, hatched: r.M, solid: s.M, c0: r.c0, loss, w: vs[0].w, nodes: r.nodes, cells, iterations, ms: performance.now() - t0 };
}

/** the potentials of the variants blended like the results; the materials of the heavier one */
function cellField(g: HatchGrid, vs: { w: number }[], h: Solved[], cells: Cells[]): HatchCellField {
  const nC = h[0].sols.length, N = h[0].sols[0].length;
  const u: Float32Array[] = [];
  for (let c = 0; c < nC; c++) {
    const uc = new Float32Array(N);
    vs.forEach((v, j) => {
      const s = h[j].sols[c];
      for (let n = 0; n < N; n++) uc[n] += v.w * s[n];
    });
    u.push(uc);
  }
  const main = cells[vs.length > 1 && vs[1].w > vs[0].w ? 1 : 0];
  return { x: Float64Array.from(g.x), y: Float64Array.from(g.y), z: Float64Array.from(g.z), u, kind: main.kind.slice(), er: Float32Array.from(main.er) };
}

/**
 * The hatches the cell is solved for, with weights. At 45° the bars are
 * staircases on the lattice of the grid (cell size a): a bar holds a whole
 * number of diagonal rows of cells, each a/√2 wide, and its width could only
 * change in steps of √2·a. The cell is solved for the two bars of 2k+1 and
 * 2k+3 rows next to the bar and the results are interpolated, so they follow
 * the bar width smoothly.
 */
function variants(L: Layout, g: HatchGrid): { L: Layout; w: number }[] {
  if (!g.snap) return [{ L, w: 1 }];
  const d = g.snap / Math.SQRT2, b = L.hs.bar;
  const k = Math.max(0, Math.floor((b / d - 1) / 2));
  const t = Math.min(1, Math.max(0, (b - (2 * k + 1) * d) / (2 * d)));
  const at = (rows: number): Layout => ({ ...L, hs: { ...L.hs, bar: rows * d } });
  if (t < 1e-6) return [{ L: at(2 * k + 1), w: 1 }];
  if (t > 1 - 1e-6) return [{ L: at(2 * k + 3), w: 1 }];
  return [
    { L: at(2 * k + 1), w: 1 - t },
    { L: at(2 * k + 3), w: t },
  ];
}

function blend(vs: { w: number }[], xs: number[][]): number[] {
  return xs[0].map((_, i) => xs.reduce((a, x, j) => a + vs[j].w * x[i], 0));
}

/**
 * The 45° bar edges are staircases and cannot be moved: their share of the
 * plane loss is taken from the same bars at 90°, edges against faces.
 */
function edgeShare(st: Structure, hs: HatchSpec, level: HatchLevel, o: HatchOptions, tol: number, t0: number): HatchPartResult {
  const nC = st.nCond;
  const lv = HATCH_LEVELS[level];
  const L90 = layout(st, { ...hs, angle: 90 });
  const g9 = buildGrid(L90, o.scale ? Infinity : lv.mMax, o.scale ?? lv.m);
  const L9 = onGrid(L90, g9);
  const keep = L9.st.traces.flatMap((tr) => [tr.cx - tr.wb / 2, tr.cx + tr.wb / 2]);
  const c9 = classify(g9, (x, y, z) => material(L9, true, true, x, y, z));
  const mf = moveIndex(g9, planeMoves(L9, true, 'faces'), keep), me = moveIndex(g9, planeMoves(L9, true, 'edges'), keep);
  const d9 = 0.1 * Math.min(mf.hmin, me.hmin);
  const f = magneticWheeler(g9, c9, mf.idx, d9, nC, tol), e = magneticWheeler(g9, c9, me.idx, d9, nC, tol);
  const dLf = dInductance(f.M, f.dM), dLe = dInductance(e.M, e.dM);
  const loss: HatchLoss = { traceSe: 1, planeSe: 1 + seOf(dLe) / seOf(dLf) };
  if (nC > 1) {
    loss.traceOdd = 1;
    loss.planeOdd = 1 + oddOf(dLe) / oddOf(dLf);
  }
  return { part: 'M9', level, nC, hatched: f.M, solid: f.M, loss, nodes: f.nodes, cells: c9.kind.length, iterations: f.iterations + e.iterations, ms: performance.now() - t0 };
}

/** The effect of the hatch on a solid-plane result. */
export interface HatchCorrection {
  nC: number;
  /** C and C0 of the hatched unit cell and of its solid reference (F/m) */
  C: { hatched: number[]; solid: number[] };
  C0: { hatched: number[]; solid: number[] };
  /** Γ·(c²·C0)⁻¹ of the hatched cell: the magnetic field leaks more than the electric one */
  K: number[];
  loss: HatchLoss;
  /** the unit-cell values (diagnostics) */
  raw: Record<HatchPart, HatchPartResult>;
  nodes: number;
  iterations: number;
  ms: number;
}

export function combineHatch(parts: HatchPartResult[]): HatchCorrection {
  const by = Object.fromEntries(parts.map((r) => [r.part, r])) as Record<HatchPart, HatchPartResult>;
  const e = by.E, e0 = by.E0, m9 = by.M9;
  const m = mixMagnetic([by.M, by.Mh].filter((r) => r && r.w !== 0));
  const c2 = C_LIGHT * C_LIGHT;
  const loss = { ...m.loss! };
  if (m9) {
    loss.planeSe *= m9.loss!.planeSe;
    if (loss.planeOdd !== undefined) loss.planeOdd *= m9.loss!.planeOdd ?? 1;
  }
  return {
    nC: m.nC,
    C: { hatched: e.hatched, solid: e.solid },
    C0: { hatched: e0.hatched, solid: e0.solid },
    K: mul(m.hatched, inv(m.c0!.map((v) => v * c2))),
    loss,
    raw: by,
    nodes: parts.reduce((s, r) => s + r.nodes, 0),
    iterations: parts.reduce((s, r) => s + r.iterations, 0),
    ms: Math.max(...parts.map((r) => r.ms)),
  };
}

/** M and Mh blended with their weights */
function mixMagnetic(ms: HatchPartResult[]): HatchPartResult {
  if (ms.length === 1) return ms[0];
  const W = ms.reduce((a, r) => a + r.w!, 0);
  const mix = (f: (r: HatchPartResult) => number[]) => f(ms[0]).map((_, i) => ms.reduce((a, r) => a + r.w! * f(r)[i], 0) / W);
  const keys = Object.keys(ms[0].loss!) as (keyof HatchLoss)[];
  const loss = Object.fromEntries(keys.map((k) => [k, ms.reduce((a, r) => a + r.w! * r.loss![k]!, 0) / W])) as unknown as HatchLoss;
  return { ...ms[0], hatched: mix((r) => r.hatched), c0: mix((r) => r.c0!), loss, w: W };
}

export function hatchCorrection(p: Params, level: HatchLevel = 'live'): HatchCorrection {
  return combineHatch(hatchParts(p).map((part) => solveHatchPart(p, part, level)));
}

/** Line parameters from C and L (any L, not only the vacuum one). */
export function lineParamsLC(nC: number, C: number[], C0: number[], L: number[]): Omit<SolveResult, 'nodes' | 'iterations' | 'ms'> {
  const c2 = C_LIGHT * C_LIGHT;
  if (nC === 1) return { nCond: 1, C, C0, L, z0: Math.sqrt(L[0] / C[0]), eeff: c2 * L[0] * C[0] };
  const LC = mul(L, C);
  // S = sqrt(LC), Zc = S⁻¹ L
  const [a, b, c, d] = LC;
  const s = Math.sqrt(Math.max(a * d - b * c, 0));
  const t = Math.sqrt(a + d + 2 * s);
  const S = [(a + s) / t, b / t, c / t, (d + s) / t];
  const Zc = mul(inv(S), L);
  const zdiff = Zc[0] + Zc[3] - Zc[1] - Zc[2];
  const zcomm = (Zc[0] + Zc[3] + Zc[1] + Zc[2]) / 4;
  // modal εeff: eigenvalues of c²·L·C, written as Cv⁻¹C with Cv = Γ/c²
  const G = inv(L);
  const { eOdd, eEven } = modalEeff(C, G.map((v) => v / c2));
  return { nCond: 2, C, C0, L, z0: Zc[0], eeff: (c2 * C[0]) / G[0], zdiff, zcomm, zodd: zdiff / 2, zeven: zcomm * 2, eeffOdd: eOdd, eeffEven: eEven, Zc };
}

/**
 * The change of a capacitance matrix by the hatch, carried over to the 2D
 * solver's matrix: X + S·(X3 − X2)·S with S = diag(√(Xii/X2ii)). For one
 * line that is X·X3/X2 – relative, so the staircase of the traces on the
 * grid (the same in X3 and X2) drops out.
 */
function carry(X: number[], c: { hatched: number[]; solid: number[] }): number[] {
  const n = Math.round(Math.sqrt(X.length));
  const S = Array.from({ length: n }, (_, i) => Math.sqrt(X[i * n + i] / c.solid[i * n + i]));
  return X.map((v, k) => v + S[Math.floor(k / n)] * S[k % n] * (c.hatched[k] - c.solid[k]));
}

/** The solid-plane result with the hatch applied. */
export function applyHatch(r: SolveResult, h: HatchCorrection): SolveResult {
  const c2 = C_LIGHT * C_LIGHT;
  const C = carry(r.C, h.C);
  const C0 = carry(r.C0, h.C0);
  const G = mul(h.K, C0.map((v) => v * c2));
  if (G.length === 4) G[1] = G[2] = (G[1] + G[2]) / 2;
  return { ...lineParamsLC(r.nCond, C, C0, inv(G)), nodes: r.nodes + h.nodes, iterations: r.iterations + h.iterations, ms: r.ms };
}
