// Linear-triangle FEM for the 2D Laplace equation div(er grad phi) = 0
// on the structured mesh, stored as a 9-point stencil per node.
//
// Slot layout (di, dk) -> s = (dk+1)*3 + (di+1):
//   SW=0 S=1 SE=2 / W=3 C=4 E=5 / NW=6 N=7 NE=8

import type { Mesh } from './mesh';
import { tl } from '../i18n';

export type Stencil = Float64Array; // length 9*N

/** Local node offsets (di,dk) of the two triangles of a quad, per diagonal type. */
const TRI_OFFS: [number, number][][][] = [
  [
    [[0, 0], [1, 0], [1, 1]],
    [[0, 0], [1, 1], [0, 1]],
  ],
  [
    [[0, 0], [1, 0], [0, 1]],
    [[1, 0], [1, 1], [0, 1]],
  ],
];

export function triNodes(m: Mesh, q: number, which: 0 | 1): [number, number, number] {
  const nxq = m.nx - 1;
  const k = Math.floor(q / nxq), i = q - k * nxq;
  const o = TRI_OFFS[m.diag[q]][which];
  return [
    (k + o[0][1]) * m.nx + i + o[0][0],
    (k + o[1][1]) * m.nx + i + o[1][0],
    (k + o[2][1]) * m.nx + i + o[2][0],
  ];
}

/** Assemble the stiffness stencil. If vacuum is true, all permittivities are 1. */
export function assemble(m: Mesh, vacuum: boolean): Stencil {
  const { nx, ny, x, y } = m;
  const K = new Float64Array(nx * ny * 9);
  const nxq = nx - 1;
  const n = [0, 0, 0], di = [0, 0, 0], dk = [0, 0, 0];
  const b = [0, 0, 0], c = [0, 0, 0];
  for (let k = 0; k < ny - 1; k++) {
    for (let i = 0; i < nxq; i++) {
      const q = k * nxq + i;
      const offs = TRI_OFFS[m.diag[q]];
      for (let w = 0; w < 2; w++) {
        const o = offs[w];
        for (let a = 0; a < 3; a++) {
          di[a] = o[a][0];
          dk[a] = o[a][1];
          n[a] = (k + dk[a]) * nx + i + di[a];
        }
        const x0 = x[n[0]], y0 = y[n[0]], x1 = x[n[1]], y1 = y[n[1]], x2 = x[n[2]], y2 = y[n[2]];
        b[0] = y1 - y2; b[1] = y2 - y0; b[2] = y0 - y1;
        c[0] = x2 - x1; c[1] = x0 - x2; c[2] = x1 - x0;
        const A2 = x0 * b[0] + x1 * b[1] + x2 * b[2]; // 2*area (signed)
        const area2 = Math.abs(A2);
        if (area2 <= 0) continue;
        const e = vacuum ? 1 : m.er[2 * q + w];
        const f = e / (2 * area2);
        for (let a = 0; a < 3; a++) {
          for (let bb = 0; bb < 3; bb++) {
            const v = f * (b[a] * b[bb] + c[a] * c[bb]);
            const s = (dk[bb] - dk[a] + 1) * 3 + (di[bb] - di[a] + 1);
            K[n[a] * 9 + s] += v;
          }
        }
      }
    }
  }
  return K;
}

/**
 * y = K x. Stencil entries that would point outside the grid are always zero,
 * so only the first and last row need explicit bounds handling.
 */
export function matvec(K: Stencil, nx: number, ny: number, xv: Float64Array, out: Float64Array): void {
  const N = nx * ny;
  const generic = (k: number, i: number) => {
    {
      const n = k * nx + i;
      const o = n * 9;
      let s = 0;
      for (let dk = -1; dk <= 1; dk++) {
        const kk = k + dk;
        if (kk < 0 || kk >= ny) continue;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          if (ii < 0 || ii >= nx) continue;
          s += K[o + (dk + 1) * 3 + di + 1] * xv[kk * nx + ii];
        }
      }
      out[n] = s;
    }
  };
  for (let i = 0; i < nx; i++) {
    generic(0, i);
    if (ny > 1) generic(ny - 1, i);
  }
  if (ny < 3) return;
  generic(1, 0);
  generic(ny - 2, nx - 1);
  const end = N - nx - 1;
  for (let n = nx + 1; n < end; n++) {
    const o = n * 9;
    const md = n - nx, mu = n + nx;
    out[n] =
      K[o] * xv[md - 1] + K[o + 1] * xv[md] + K[o + 2] * xv[md + 1] +
      K[o + 3] * xv[n - 1] + K[o + 4] * xv[n] + K[o + 5] * xv[n + 1] +
      K[o + 6] * xv[mu - 1] + K[o + 7] * xv[mu] + K[o + 8] * xv[mu + 1];
  }
}

/** System matrix with Dirichlet rows/cols removed (identity on fixed nodes). */
export function dirichletMatrix(K: Stencil, m: Mesh): Stencil {
  const { nx, ny, fixed } = m;
  const A = Float64Array.from(K);
  const off = [-nx - 1, -nx, -nx + 1, -1, 0, 1, nx - 1, nx, nx + 1];
  for (let k = 0; k < ny; k++) {
    for (let i = 0; i < nx; i++) {
      const n = k * nx + i;
      const o = n * 9;
      if (fixed[n] >= 0) {
        for (let s = 0; s < 9; s++) A[o + s] = 0;
        A[o + 4] = 1;
        continue;
      }
      for (let s = 0; s < 9; s++) {
        if (s === 4) continue;
        const di = (s % 3) - 1, dk = Math.floor(s / 3) - 1;
        const ii = i + di, kk = k + dk;
        if (ii < 0 || ii >= nx || kk < 0 || kk >= ny) {
          A[o + s] = 0;
          continue;
        }
        if (fixed[n + off[s]] >= 0) A[o + s] = 0;
      }
    }
  }
  return A;
}

export interface IC {
  sw: Float64Array;
  s: Float64Array;
  se: Float64Array;
  w: Float64Array;
  d: Float64Array; // stores 1/diag
}

/**
 * Incomplete Cholesky factorisation on the 9-point pattern, with
 * relaxed "modified" diagonal compensation (MIC) to accelerate PCG.
 */
export function factorIC(A: Stencil, nx: number, ny: number, relax = 0): IC {
  const N = nx * ny;
  for (let attempt = 0; attempt < 8; attempt++) {
    const shift = attempt === 0 ? 0 : 1e-3 * Math.pow(4, attempt - 1);
    const sw = new Float64Array(N), s = new Float64Array(N), se = new Float64Array(N), w = new Float64Array(N);
    const d = new Float64Array(N); // diag of L
    const comp = new Float64Array(N); // accumulated compensation for MIC
    let ok = true;
    for (let k = 0; k < ny && ok; k++) {
      for (let i = 0; i < nx; i++) {
        const n = k * nx + i;
        const o = n * 9;
        let lsw = 0, ls = 0, lse = 0, lw = 0;
        if (k > 0) {
          const m2 = n - nx;
          if (i > 0) lsw = A[o] / d[m2 - 1];
          ls = (A[o + 1] - lsw * w[m2]) / d[m2];
          if (i < nx - 1) lse = (A[o + 2] - ls * w[m2 + 1]) / d[m2 + 1];
        }
        if (i > 0) {
          const m4 = n - 1;
          lw = (A[o + 3] - lsw * s[m4] - ls * se[m4]) / d[m4];
        }
        sw[n] = lsw; s[n] = ls; se[n] = lse; w[n] = lw;
        // dropped fill-ins (MIC): products L[n,p] * L[q,p] with q not a neighbour of n
        // they are lumped onto the diagonals of n (and q, below) to preserve row sums
        let dv = A[o + 4] * (1 + shift) - lsw * lsw - ls * ls - lse * lse - lw * lw - relax * comp[n];
        if (!(dv > 1e-300)) {
          ok = false;
          break;
        }
        const dn = Math.sqrt(dv);
        d[n] = dn;
        // fill produced by column n into later rows that are not neighbours:
        // rows that have n as a lower neighbour: n+1 (W), n+nx-1 (SE), n+nx (S), n+nx+1 (SW).
        // Their mutual couplings via n that are outside the 9-point pattern:
        //   (n+1) & (n+nx-1): offset dx=-2 -> dropped
        //   (n+nx-1) & (n+nx+1): dx=2 -> dropped
        // The magnitudes are only known once those rows are factorised; we use
        // the classical approximation with A entries scaled by 1/d^2.
        if (relax > 0) {
          const inv = 1 / (dn * dn);
          const aE = i < nx - 1 ? A[o + 5] : 0; // couples n+1
          const aNW = k < ny - 1 && i > 0 ? A[o + 6] : 0; // couples n+nx-1
          const aNE = k < ny - 1 && i < nx - 1 ? A[o + 8] : 0; // couples n+nx+1
          const f1 = aE * aNW * inv;
          const f2 = aNW * aNE * inv;
          if (f1 !== 0) {
            comp[n + 1] += f1;
            comp[n + nx - 1] += f1;
          }
          if (f2 !== 0) {
            comp[n + nx - 1] += f2;
            comp[n + nx + 1] += f2;
          }
        }
      }
    }
    if (ok) {
      for (let n = 0; n < N; n++) d[n] = 1 / d[n];
      return { sw, s, se, w, d };
    }
    if (attempt === 0) relax = 0;
  }
  throw new Error(tl('IC-Faktorisierung fehlgeschlagen'));
}

/** z = (L L^T)^-1 r. Coefficients reaching outside the grid are zero. */
export function applyIC(P: IC, nx: number, ny: number, r: Float64Array, z: Float64Array): void {
  const { sw, s, se, w, d } = P;
  const N = nx * ny;
  // forward: L y = r (first row has only west neighbours)
  z[0] = r[0] * d[0];
  for (let n = 1; n < nx; n++) z[n] = (r[n] - w[n] * z[n - 1]) * d[n];
  for (let n = nx; n < N; n++) {
    const m = n - nx;
    const zm1 = m > 0 ? z[m - 1] : 0;
    const zp1 = m + 1 < N ? z[m + 1] : 0;
    z[n] = (r[n] - sw[n] * zm1 - s[n] * z[m] - se[n] * zp1 - w[n] * z[n - 1]) * d[n];
  }
  // backward: L^T z = y
  const last = N - nx;
  for (let n = N - 1; n >= last; n--) {
    const v = n + 1 < N ? z[n] - w[n + 1] * z[n + 1] : z[n];
    z[n] = v * d[n];
  }
  if (last >= 1) {
    const n = last - 1, m = n + nx;
    z[n] = (z[n] - w[n + 1] * z[n + 1] - s[m] * z[m] - se[m - 1] * z[m - 1]) * d[n];
  }
  for (let n = last - 2; n >= 0; n--) {
    const m = n + nx;
    const v = z[n] - w[n + 1] * z[n + 1] - sw[m + 1] * z[m + 1] - s[m] * z[m] - se[m - 1] * z[m - 1];
    z[n] = v * d[n];
  }
}

export interface PCGResult {
  x: Float64Array;
  iterations: number;
  residual: number;
}

/** Preconditioned conjugate gradients on A x = b, starting from x (modified in place). */
export function pcg(
  A: Stencil,
  P: IC,
  nx: number,
  ny: number,
  b: Float64Array,
  x: Float64Array,
  tol = 1e-10,
  maxIt = 5000,
): PCGResult {
  const N = nx * ny;
  const r = new Float64Array(N), z = new Float64Array(N), p = new Float64Array(N), Ap = new Float64Array(N);
  matvec(A, nx, ny, x, Ap);
  let bn = 0;
  for (let n = 0; n < N; n++) {
    r[n] = b[n] - Ap[n];
    bn += b[n] * b[n];
  }
  bn = Math.sqrt(bn) || 1;
  applyIC(P, nx, ny, r, z);
  p.set(z);
  let rz = 0;
  for (let n = 0; n < N; n++) rz += r[n] * z[n];
  let it = 0;
  let rr = 0;
  for (let n = 0; n < N; n++) rr += r[n] * r[n];
  let res = Math.sqrt(rr) / bn;
  for (; it < maxIt && res >= tol; it++) {
    matvec(A, nx, ny, p, Ap);
    let pAp = 0;
    for (let n = 0; n < N; n++) pAp += p[n] * Ap[n];
    const alpha = rz / pAp;
    rr = 0;
    for (let n = 0; n < N; n++) {
      x[n] += alpha * p[n];
      const rn = r[n] - alpha * Ap[n];
      r[n] = rn;
      rr += rn * rn;
    }
    res = Math.sqrt(rr) / bn;
    if (res < tol) {
      it++;
      break;
    }
    applyIC(P, nx, ny, r, z);
    let rz2 = 0;
    for (let n = 0; n < N; n++) rz2 += r[n] * z[n];
    const beta = rz2 / rz;
    rz = rz2;
    for (let n = 0; n < N; n++) p[n] = z[n] + beta * p[n];
  }
  return { x, iterations: it, residual: res };
}

/**
 * Solve for the potential with the conductor potentials given by
 * volts[c] (c = 0 ground, 1..nCond). Returns full nodal potential.
 */
export function solvePotential(
  A: Stencil,
  K: Stencil,
  P: IC,
  m: Mesh,
  volts: number[],
  guess?: Float64Array,
  tol = 1e-10,
): PCGResult {
  const { nx, ny, fixed } = m;
  const N = nx * ny;
  const uF = new Float64Array(N);
  for (let n = 0; n < N; n++) if (fixed[n] > 0) uF[n] = volts[fixed[n]] ?? 0;
  // b = -K uF on free rows, uF on fixed rows
  const b = new Float64Array(N);
  matvec(K, nx, ny, uF, b);
  for (let n = 0; n < N; n++) b[n] = fixed[n] >= 0 ? uF[n] : -b[n];
  // careful: K uF on free rows includes free-free couplings with uF=0 there, fine
  const x = new Float64Array(N);
  if (guess) x.set(guess);
  for (let n = 0; n < N; n++) if (fixed[n] >= 0) x[n] = uF[n];
  return pcg(A, P, nx, ny, b, x, tol);
}

/** u^T K v */
export function energyProduct(K: Stencil, m: Mesh, u: Float64Array, v: Float64Array): number {
  const N = m.nx * m.ny;
  const t = new Float64Array(N);
  matvec(K, m.nx, m.ny, v, t);
  let s = 0;
  for (let n = 0; n < N; n++) s += u[n] * t[n];
  return s;
}
