// Three-dimensional electrostatic field of the via with its connection, for
// the field pictures.
//
// The axisymmetric model behind the numbers turns the return vias into a
// shell and has no room for the traces that lead to the pads, so its field
// looks like a pad stub on both sides. This solution holds the real layout:
// barrel, pads, the traces on the entry and exit layers (leaving in opposite
// directions, between the return vias), every return via, planes with round
// or oval antipads, and the back-drill.
//
// Finite integration on a graded rectilinear grid: every grid edge gets the
// conductance of the four cells around it (ε·area/length), conductors are
// resolved by cell centre (staircase). The box faces are natural (Neumann)
// boundaries, so a trace that leaves the box continues as a uniform line.
// MIC(0)-preconditioned conjugate gradients.

import type { Stackup } from '../suite/stackup';
import { mergeClose } from '../core/mesh';
import { buildViaGeom, holeRadius, type Band, type ViaGeom } from './geometry';
import { gndPositions, sigCentres, connection, blockedGnd, type Lane } from './slices';
import type { ViaParams } from './types';
import { tl } from '../i18n';

export type { Lane };

export const CELL_DIEL = 0, CELL_SIG = 1, CELL_GND = 2, CELL_NEG = 3;

export interface Field3D {
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** potential per node, index (k·ny + j)·nx + i */
  phi: Float32Array;
  /** per cell: dielectric, signal (+1 V), ground, signal (−1 V) */
  cell: Uint8Array;
  /** traces run along x (single via) or along y (pair) */
  axis: 'x' | 'y';
  /** the side cut: the plane through the (+) via along the traces (y = cut for axis x, x = cut for axis y) */
  cut: number;
  half: number;
  traceW: number;
  lanes: Lane[];
  /** return vias left out because a trace runs through them */
  omitted: number;
  nodes: number;
  iterations: number;
  ms: number;
}

export class FieldError extends Error {}

/** Grid density per precision setting (smaller = finer). */
const LEVEL_SCALE: Record<string, number> = { standard: 1, high: 0.8, max: 0.65 };

interface Zone {
  a: number;
  b: number;
  h: number;
}

/** Graded 1D grid through all required lines; cells grow by g away from the fine zones. */
function grid1d(lo: number, hi: number, lines: number[], zones: Zone[], hmax: number, g: number): number[] {
  const size = (x: number) => {
    let h = hmax;
    for (const z of zones) {
      const d = x < z.a ? z.a - x : x > z.b ? x - z.b : 0;
      h = Math.min(h, z.h + (g - 1) * d);
    }
    return h;
  };
  const ls = mergeClose([lo, hi, ...lines.filter((v) => v > lo && v < hi)].sort((a, b) => a - b), (hi - lo) * 1e-7);
  const out = [ls[0]];
  const M = 96;
  for (let s = 0; s + 1 < ls.length; s++) {
    const a = ls[s], b = ls[s + 1];
    const cum = [0];
    for (let m = 0; m < M; m++) cum.push(cum[m] + (b - a) / M / size(a + ((b - a) * (m + 0.5)) / M));
    const n = Math.max(1, Math.ceil(cum[M] - 1e-6));
    let m = 0;
    for (let q = 1; q < n; q++) {
      const target = (cum[M] * q) / n;
      while (m < M - 1 && cum[m + 1] < target) m++;
      const t = (target - cum[m]) / (cum[m + 1] - cum[m]);
      out.push(a + ((b - a) * (m + t)) / M);
    }
    out.push(b);
  }
  return out;
}

interface Model {
  g: ViaGeom;
  sig: [number, number][];
  gnd: [number, number][];
  lanes: Lane[];
  rAp: number;
  oval: boolean;
  rg: number;
}

function bandAt(g: ViaGeom, z: number): Band {
  for (const b of g.bands) if (z >= b.z0 && z <= b.z1) return b;
  return g.bands[g.bands.length - 1];
}

/** Material of the cell with centre (x, y) in band b at height z: [kind, εr]. */
function classify(m: Model, b: Band | null, x: number, y: number, z: number): [number, number] {
  const g = m.g;
  if (!b) return [CELL_DIEL, 1];
  for (let s = 0; s < m.sig.length; s++) {
    const r = Math.hypot(x - m.sig[s][0], y - m.sig[s][1]);
    const kind = s === 0 ? CELL_SIG : CELL_NEG;
    if (z >= g.z0 && z <= g.z1) {
      if (r < g.a) return [kind, 1];
      if (r < g.rPad && b.kind === 'cu' && g.pads.some((pd) => pd.layer === b.idx)) return [kind, 1];
    }
  }
  if (b.kind === 'cu') for (const l of m.lanes) if (l.layer === b.idx && x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1) return [l.via === 0 ? CELL_SIG : CELL_NEG, 1];
  for (const [gx, gy] of m.gnd) if (Math.hypot(x - gx, y - gy) < m.rg) return [CELL_GND, 1];
  if (b.plane) {
    if (!b.drilled) return [CELL_GND, 1];
    const rh = holeRadius(g, b, m.rAp);
    let inHole: boolean;
    if (m.oval && rh === m.rAp) {
      const hl = Math.abs(m.sig[0][0]);
      inHole = Math.hypot(Math.max(Math.abs(x) - hl, 0), y) < rh;
    } else inHole = m.sig.some(([sx, sy]) => Math.hypot(x - sx, y - sy) < rh);
    if (!inHole) return [CELL_GND, 1];
  }
  for (const h of g.holes) if (z >= h.z0 && z <= h.z1 && m.sig.some(([sx, sy]) => Math.hypot(x - sx, y - sy) < h.r)) return [CELL_DIEL, 1];
  return [CELL_DIEL, b.er];
}

export interface Field3DOptions {
  precision?: 'standard' | 'high' | 'max';
  tol?: number;
  maxNodes?: number;
  /** also return the capacitance (testing) */
  energy?: boolean;
}

export function computeField3D(stack: Stackup, p: ViaParams, o: Field3DOptions = {}): Field3D & { C?: number } {
  const t0 = performance.now();
  const g = buildViaGeom(stack, p);
  const { axis, half, lanes } = connection(p);
  const sig = sigCentres(p);
  const rg = p.gndDrill / 2;
  const rAp = p.antipad / 2;
  const oval = p.diff && p.antipadShape === 'oval';

  // ---- resolution: the smallest feature and the smallest gap between conductors
  const gaps = [g.a, p.traceW, rAp - g.a];
  if (g.pads.length) gaps.push(rAp - g.rPad);
  const allGnd = gndPositions(p);
  if (allGnd.length) gaps.push(rg * 2);
  for (const [gx, gy] of allGnd) for (const [sx, sy] of sig) gaps.push(Math.hypot(gx - sx, gy - sy) - rg - Math.max(g.a, g.rPad));
  if (p.diff) gaps.push(p.pitch - 2 * Math.max(g.a, g.rPad), p.pitch - g.rPad - p.traceW / 2);
  const scale = LEVEL_SCALE[o.precision ?? 'standard'] ?? 1;
  let hf = Math.min(g.a / 3, p.traceW / 2.5, ...gaps.filter((v) => v > 0).map((v) => v / 2.5)) * scale;
  hf = Math.max(hf, half / 400);
  // traces through a return via: leave that via out of the picture
  const blocked = blockedGnd(p, lanes, 1.5 * hf);
  const gnd = allGnd.filter((_, i) => !blocked[i]);
  const model: Model = { g, sig, gnd, lanes, rAp, oval, rg };

  const maxNodes = o.maxNodes ?? 700_000;
  let x: number[] = [], y: number[] = [], z: number[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    const G = 1.3;
    const hmax = half / 5;
    const zonesX: Zone[] = [], zonesY: Zone[] = [];
    const linesX: number[] = [0], linesY: number[] = [0];
    const viaR = Math.max(rAp, g.rPad, ...g.holes.map((h) => h.r)) + hf;
    for (const [sx, sy] of sig) {
      linesX.push(sx);
      linesY.push(sy);
      zonesX.push({ a: sx - viaR, b: sx + viaR, h: hf });
      zonesY.push({ a: sy - viaR, b: sy + viaR, h: hf });
    }
    for (const [gx, gy] of gnd) {
      zonesX.push({ a: gx - rg - hf, b: gx + rg + hf, h: hf });
      zonesY.push({ a: gy - rg - hf, b: gy + rg + hf, h: hf });
    }
    for (const l of lanes) {
      if (axis === 'x') {
        linesY.push(l.y0, l.y1);
        zonesY.push({ a: l.y0 - hf, b: l.y1 + hf, h: hf });
      } else {
        linesX.push(l.x0, l.x1);
        zonesX.push({ a: l.x0 - hf, b: l.x1 + hf, h: hf });
      }
    }
    x = grid1d(-half, half, linesX, zonesX, hmax, G);
    y = grid1d(-half, half, linesY, zonesY, hmax, G);
    // z: every band boundary, the barrel ends and the back-drill; fine at the copper
    const air = Math.max(0.25, half * 0.35);
    const linesZ = [0, g.H, g.z0, g.z1, ...g.bands.flatMap((b) => [b.z0, b.z1]), ...g.holes.flatMap((h) => [h.z0, h.z1])];
    const zonesZ: Zone[] = g.bands.filter((b) => b.kind === 'cu').map((b) => ({ a: b.z0, b: b.z1, h: hf }));
    z = grid1d(-air, g.H + air, linesZ, zonesZ, Math.max(2.2 * hf, Math.min(hmax, 0.06)), G);
    if (x.length * y.length * z.length <= maxNodes) break;
    hf *= 1.2;
  }

  const sol = solveGrid(x, y, z, (xc, yc, zc) => classify(model, zc < 0 || zc > g.H ? null : bandAt(g, zc), xc, yc, zc), o);
  const out: Field3D & { C?: number } = {
    x: Float64Array.from(x),
    y: Float64Array.from(y),
    z: Float64Array.from(z),
    phi: sol.phi,
    cell: sol.cell,
    axis,
    cut: axis === 'x' ? 0 : sig[0][0],
    half,
    traceW: p.traceW,
    lanes,
    omitted: blocked.filter(Boolean).length,
    nodes: sol.phi.length,
    iterations: sol.iterations,
    ms: 0,
    C: sol.C,
  };
  out.ms = performance.now() - t0;
  return out;
}

export interface GridSolution {
  phi: Float32Array;
  cell: Uint8Array;
  iterations: number;
  /** capacitance at 1 V (F), with options.energy */
  C?: number;
}

/**
 * Potential on a rectilinear grid (lengths in mm). material(x, y, z) gives the
 * kind and εr of the cell with that centre; signal cells are held at +1 V,
 * CELL_NEG at −1 V, ground at 0. Natural boundaries on the box faces.
 */
export function solveGrid(
  x: number[], y: number[], z: number[],
  material: (x: number, y: number, z: number) => [number, number],
  o: { tol?: number; energy?: boolean } = {},
): GridSolution {
  const nx = x.length, ny = y.length, nz = z.length;
  const nxy = nx * ny, N = nxy * nz;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cell = new Uint8Array(cx * cy * cz);
  const val = new Float64Array(N);
  const fixed = new Uint8Array(N); // 0 free, else conductor kind
  const gxr = new Float64Array(N), gyr = new Float64Array(N), gzr = new Float64Array(N);
  const potOf = (kind: number) => (kind === CELL_SIG ? 1 : kind === CELL_NEG ? -1 : 0);

  for (let k = 0; k < cz; k++) {
    const zc = (z[k] + z[k + 1]) / 2;
    const dz = z[k + 1] - z[k];
    for (let j = 0; j < cy; j++) {
      const yc = (y[j] + y[j + 1]) / 2;
      const dy = y[j + 1] - y[j];
      for (let i = 0; i < cx; i++) {
        const xc = (x[i] + x[i + 1]) / 2;
        const dx = x[i + 1] - x[i];
        const [kind, er] = material(xc, yc, zc);
        const q = (k * cy + j) * cx + i;
        cell[q] = kind;
        const n = (k * ny + j) * nx + i;
        if (kind !== CELL_DIEL) {
          for (const c of [n, n + 1, n + nx, n + nx + 1, n + nxy, n + nxy + 1, n + nxy + nx, n + nxy + nx + 1]) {
            if (fixed[c] && fixed[c] !== kind) {
              if (fixed[c] === CELL_GND || kind === CELL_GND) throw new FieldError(tl('Signal und Masse berühren sich im Feldmodell (Abstand zu klein)'));
              throw new FieldError(tl('Die beiden Signal-Vias berühren sich im Feldmodell (Abstand zu klein)'));
            }
            fixed[c] = kind;
            val[c] = potOf(kind);
          }
          continue;
        }
        const ax = (er * dy * dz) / (4 * dx), ay = (er * dx * dz) / (4 * dy), az = (er * dx * dy) / (4 * dz);
        gxr[n] += ax;
        gxr[n + nx] += ax;
        gxr[n + nxy] += ax;
        gxr[n + nxy + nx] += ax;
        gyr[n] += ay;
        gyr[n + 1] += ay;
        gyr[n + nxy] += ay;
        gyr[n + nxy + 1] += ay;
        gzr[n] += az;
        gzr[n + 1] += az;
        gzr[n + nx] += az;
        gzr[n + nx + 1] += az;
      }
    }
  }

  // ---- system for the free nodes: A x = b with the conductors moved to the right-hand side
  const diag = new Float64Array(N), rhs = new Float64Array(N);
  const gx = new Float64Array(N), gy = new Float64Array(N), gz = new Float64Array(N);
  const link = (n: number, m: number, c: number, out: Float64Array) => {
    if (!c) return;
    const fn = fixed[n], fm = fixed[m];
    if (!fn) {
      diag[n] += c;
      if (fm) rhs[n] += c * val[m];
    }
    if (!fm) {
      diag[m] += c;
      if (fn) rhs[m] += c * val[n];
    }
    if (!fn && !fm) out[n] = c;
  };
  for (let n = 0; n < N; n++) {
    const i = n % nx, j = ((n - i) / nx) % ny;
    if (i < cx) link(n, n + 1, gxr[n], gx);
    if (j < cy) link(n, n + nx, gyr[n], gy);
    if (n + nxy < N) link(n, n + nxy, gzr[n], gz);
  }
  const sol = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    if (fixed[n]) {
      diag[n] = 1;
      rhs[n] = val[n];
      sol[n] = val[n];
    } else if (!(diag[n] > 0)) {
      // isolated node (enclosed by conductors on all sides)
      diag[n] = 1;
      rhs[n] = 0;
    }
  }
  const it = pcg(nx, ny, nz, diag, gx, gy, gz, rhs, sol, o.tol ?? 1e-6, 4000);

  const res: GridSolution = { phi: Float32Array.from(sol), cell, iterations: it };
  if (o.energy) {
    // C = 2W/V² with W = ½ Σ G·Δφ² (lengths in mm: ε0·1e-3)
    let w = 0;
    for (let n = 0; n < N; n++) {
      const i = n % nx, j = ((n - i) / nx) % ny;
      if (i < cx) w += gxr[n] * (sol[n + 1] - sol[n]) ** 2;
      if (j < cy) w += gyr[n] * (sol[n + nx] - sol[n]) ** 2;
      if (n + nxy < N) w += gzr[n] * (sol[n + nxy] - sol[n]) ** 2;
    }
    res.C = w * 8.8541878128e-12 * 1e-3;
  }
  return res;
}

/**
 * Conjugate gradients with a modified incomplete Cholesky preconditioner for
 * the 7-point stencil (diag − couplings to +x, +y, +z neighbours).
 */
function pcg(
  nx: number, ny: number, nz: number,
  diag: Float64Array, gx: Float64Array, gy: Float64Array, gz: Float64Array,
  b: Float64Array, x: Float64Array, tol: number, maxIt: number,
): number {
  const nxy = nx * ny, N = nxy * nz;
  // MIC(0) with τ = 0.97 and a safety floor
  const pc = new Float64Array(N);
  const tau = 0.97, sigma = 0.25;
  for (let n = 0; n < N; n++) {
    let e = diag[n];
    if (n >= 1) {
      const c = gx[n - 1] * pc[n - 1];
      e -= c * c + tau * gx[n - 1] * (gy[n - 1] + gz[n - 1]) * pc[n - 1] * pc[n - 1];
    }
    if (n >= nx) {
      const c = gy[n - nx] * pc[n - nx];
      e -= c * c + tau * gy[n - nx] * (gx[n - nx] + gz[n - nx]) * pc[n - nx] * pc[n - nx];
    }
    if (n >= nxy) {
      const c = gz[n - nxy] * pc[n - nxy];
      e -= c * c + tau * gz[n - nxy] * (gx[n - nxy] + gy[n - nxy]) * pc[n - nxy] * pc[n - nxy];
    }
    if (e < sigma * diag[n]) e = diag[n];
    pc[n] = 1 / Math.sqrt(e);
  }
  const matvec = (v: Float64Array, out: Float64Array) => {
    for (let n = 0; n < N; n++) out[n] = diag[n] * v[n];
    for (let n = 0; n < N - 1; n++) {
      const c = gx[n];
      if (c) {
        out[n] -= c * v[n + 1];
        out[n + 1] -= c * v[n];
      }
    }
    for (let n = 0; n < N - nx; n++) {
      const c = gy[n];
      if (c) {
        out[n] -= c * v[n + nx];
        out[n + nx] -= c * v[n];
      }
    }
    for (let n = 0; n < N - nxy; n++) {
      const c = gz[n];
      if (c) {
        out[n] -= c * v[n + nxy];
        out[n + nxy] -= c * v[n];
      }
    }
  };
  const q = new Float64Array(N);
  const apply = (r: Float64Array, zv: Float64Array) => {
    for (let n = 0; n < N; n++) {
      let t = r[n];
      if (n >= 1) t += gx[n - 1] * pc[n - 1] * q[n - 1];
      if (n >= nx) t += gy[n - nx] * pc[n - nx] * q[n - nx];
      if (n >= nxy) t += gz[n - nxy] * pc[n - nxy] * q[n - nxy];
      q[n] = t * pc[n];
    }
    for (let n = N - 1; n >= 0; n--) {
      let t = q[n];
      if (n + 1 < N) t += gx[n] * pc[n] * zv[n + 1];
      if (n + nx < N) t += gy[n] * pc[n] * zv[n + nx];
      if (n + nxy < N) t += gz[n] * pc[n] * zv[n + nxy];
      zv[n] = t * pc[n];
    }
  };
  const r = new Float64Array(N), zv = new Float64Array(N), pv = new Float64Array(N), Ap = new Float64Array(N);
  matvec(x, Ap);
  let bn = 0;
  for (let n = 0; n < N; n++) {
    r[n] = b[n] - Ap[n];
    bn += b[n] * b[n];
  }
  bn = Math.sqrt(bn) || 1;
  apply(r, zv);
  pv.set(zv);
  let rz = 0;
  for (let n = 0; n < N; n++) rz += r[n] * zv[n];
  let k = 0;
  for (; k < maxIt; k++) {
    let rn = 0;
    for (let n = 0; n < N; n++) rn += r[n] * r[n];
    if (Math.sqrt(rn) <= tol * bn) break;
    matvec(pv, Ap);
    let pAp = 0;
    for (let n = 0; n < N; n++) pAp += pv[n] * Ap[n];
    if (!(pAp > 0)) break;
    const alpha = rz / pAp;
    for (let n = 0; n < N; n++) {
      x[n] += alpha * pv[n];
      r[n] -= alpha * Ap[n];
    }
    apply(r, zv);
    let rz2 = 0;
    for (let n = 0; n < N; n++) rz2 += r[n] * zv[n];
    const beta = rz2 / rz;
    rz = rz2;
    for (let n = 0; n < N; n++) pv[n] = zv[n] + beta * pv[n];
  }
  return k;
}
