// Building blocks for finite integration on rectilinear 3D grids: graded
// grid lines, a modified incomplete Cholesky preconditioner for 7-point
// lattice stencils, and preconditioned conjugate gradients with operator
// callbacks.

import { mergeClose } from './mesh';

export interface Zone {
  a: number;
  b: number;
  /** cell size inside [a, b]; it grows by the factor g per unit length outside */
  h: number;
}

/** Graded 1D grid through all required lines; cells grow by g away from the fine zones. */
export function grid1d(lo: number, hi: number, lines: number[], zones: Zone[], hmax: number, g: number): number[] {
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

/**
 * Symmetric 7-point stencil on an nx·ny·nz lattice (index (k·ny + j)·nx + i):
 * diagonal and the conductances to the +x, +y, +z neighbours (the matrix
 * entries are their negatives). Unused entries are 0.
 */
export interface Stencil7 {
  nx: number;
  ny: number;
  nz: number;
  diag: Float64Array;
  gx: Float64Array;
  gy: Float64Array;
  gz: Float64Array;
}

export function stencil7(nx: number, ny: number, nz: number): Stencil7 {
  const N = nx * ny * nz;
  return { nx, ny, nz, diag: new Float64Array(N), gx: new Float64Array(N), gy: new Float64Array(N), gz: new Float64Array(N) };
}

/** MIC(0) factor (inverse square roots of the pivots), τ = 0.97 with a safety floor. */
export function micFactor(s: Stencil7): Float64Array {
  const { nx, ny, diag, gx, gy, gz } = s;
  const nxy = nx * ny, N = diag.length;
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
  return pc;
}

/** z = (LLᵀ)⁻¹ r with the MIC factor; q is scratch of the same length. */
export function micApply(s: Stencil7, pc: Float64Array, r: Float64Array, z: Float64Array, q: Float64Array, off = 0): void {
  const { nx, ny, gx, gy, gz } = s;
  const nxy = nx * ny, N = pc.length;
  for (let n = 0; n < N; n++) {
    let t = r[off + n];
    if (n >= 1) t += gx[n - 1] * pc[n - 1] * q[n - 1];
    if (n >= nx) t += gy[n - nx] * pc[n - nx] * q[n - nx];
    if (n >= nxy) t += gz[n - nxy] * pc[n - nxy] * q[n - nxy];
    q[n] = t * pc[n];
  }
  for (let n = N - 1; n >= 0; n--) {
    let t = q[n];
    if (n + 1 < N) t += gx[n] * pc[n] * z[off + n + 1];
    if (n + nx < N) t += gy[n] * pc[n] * z[off + n + nx];
    if (n + nxy < N) t += gz[n] * pc[n] * z[off + n + nxy];
    z[off + n] = t * pc[n];
  }
}

/** out = A v for a 7-point stencil. */
export function stencilApply(s: Stencil7, v: Float64Array, out: Float64Array): void {
  const { nx, ny, diag, gx, gy, gz } = s;
  const nxy = nx * ny, N = diag.length;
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
}

/**
 * Preconditioned conjugate gradients for A x = b (x holds the start value).
 * Stops at |r| ≤ tol·|b|; returns the number of iterations.
 */
export function pcg(
  N: number,
  A: (v: Float64Array, out: Float64Array) => void,
  M: (r: Float64Array, z: Float64Array) => void,
  b: Float64Array,
  x: Float64Array,
  tol: number,
  maxIt: number,
): number {
  const r = new Float64Array(N), zv = new Float64Array(N), pv = new Float64Array(N), Ap = new Float64Array(N);
  A(x, Ap);
  let bn = 0;
  for (let n = 0; n < N; n++) {
    r[n] = b[n] - Ap[n];
    bn += b[n] * b[n];
  }
  bn = Math.sqrt(bn);
  if (!(bn > 0)) return 0;
  M(r, zv);
  pv.set(zv);
  let rz = 0;
  for (let n = 0; n < N; n++) rz += r[n] * zv[n];
  let k = 0;
  for (; k < maxIt; k++) {
    let rn = 0;
    for (let n = 0; n < N; n++) rn += r[n] * r[n];
    if (Math.sqrt(rn) <= tol * bn) break;
    A(pv, Ap);
    let pAp = 0;
    for (let n = 0; n < N; n++) pAp += pv[n] * Ap[n];
    if (!(pAp > 0)) break;
    const alpha = rz / pAp;
    for (let n = 0; n < N; n++) {
      x[n] += alpha * pv[n];
      r[n] -= alpha * Ap[n];
    }
    M(r, zv);
    let rz2 = 0;
    for (let n = 0; n < N; n++) rz2 += r[n] * zv[n];
    const beta = rz2 / rz;
    rz = rz2;
    for (let n = 0; n < N; n++) pv[n] = zv[n] + beta * pv[n];
  }
  return k;
}
