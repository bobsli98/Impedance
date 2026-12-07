// Lossless multiconductor transmission line: modal decomposition of the
// per-unit-length matrices, terminations, a time-domain simulation by the
// method of characteristics (exact for lossless lines up to the sampling of
// the delays) and the frequency response.

import type { XLayout, XParams, Role } from './types';
import { tl } from '../i18n';

export const C0 = 299792458;

// ------------------------------------------------------------ small dense algebra (row-major)
type M = Float64Array;

function mul(A: M, B: M, n: number): M {
  const C = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < n; k++) {
      const a = A[i * n + k];
      if (a === 0) continue;
      for (let j = 0; j < n; j++) C[i * n + j] += a * B[k * n + j];
    }
  return C;
}

function transpose(A: M, n: number): M {
  const T = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) T[j * n + i] = A[i * n + j];
  return T;
}

/** Inverse by Gauss–Jordan elimination with partial pivoting. */
export function inverse(A: ArrayLike<number>, n: number): M {
  const a = Float64Array.from(A);
  const inv = new Float64Array(n * n);
  for (let i = 0; i < n; i++) inv[i * n + i] = 1;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]) > Math.abs(a[p * n + c])) p = r;
    if (Math.abs(a[p * n + c]) < 1e-300) throw new Error(tl('singuläre Matrix'));
    if (p !== c)
      for (let j = 0; j < n; j++) {
        [a[c * n + j], a[p * n + j]] = [a[p * n + j], a[c * n + j]];
        [inv[c * n + j], inv[p * n + j]] = [inv[p * n + j], inv[c * n + j]];
      }
    const d = 1 / a[c * n + c];
    for (let j = 0; j < n; j++) {
      a[c * n + j] *= d;
      inv[c * n + j] *= d;
    }
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r * n + c];
      if (f === 0) continue;
      for (let j = 0; j < n; j++) {
        a[r * n + j] -= f * a[c * n + j];
        inv[r * n + j] -= f * inv[c * n + j];
      }
    }
  }
  return inv;
}

/** Lower Cholesky factor of a symmetric positive definite matrix. */
function cholesky(A: ArrayLike<number>, n: number): M {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (!(s > 0)) throw new Error(tl('Kapazitätsmatrix nicht positiv definit'));
        L[i * n + i] = Math.sqrt(s);
      } else L[i * n + j] = s / L[j * n + j];
    }
  return L;
}

/** Eigen decomposition of a symmetric matrix (cyclic Jacobi): values and column eigenvectors. */
function jacobi(A0: M, n: number): { vals: Float64Array; vecs: M } {
  const A = Float64Array.from(A0);
  const V = new Float64Array(n * n);
  for (let i = 0; i < n; i++) V[i * n + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0, diag = 0;
    for (let i = 0; i < n; i++) {
      diag += A[i * n + i] ** 2;
      for (let j = i + 1; j < n; j++) off += A[i * n + j] ** 2;
    }
    if (off <= 1e-30 * diag) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        const apq = A[p * n + q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (A[q * n + q] - A[p * n + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k * n + p], akq = A[k * n + q];
          A[k * n + p] = c * akp - s * akq;
          A[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p * n + k], aqk = A[q * n + k];
          A[p * n + k] = c * apk - s * aqk;
          A[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k * n + p], vkq = V[k * n + q];
          V[k * n + p] = c * vkp - s * vkq;
          V[k * n + q] = s * vkp + c * vkq;
        }
      }
  }
  const vals = new Float64Array(n);
  for (let i = 0; i < n; i++) vals[i] = A[i * n + i];
  return { vals, vecs: V };
}

const quad = (u: ArrayLike<number>, A: ArrayLike<number>, w: ArrayLike<number>, n: number) => {
  let s = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) s += u[i] * A[i * n + j] * w[j];
  return s;
};

// ------------------------------------------------------------ modes
export interface Modal {
  n: number;
  /** modal voltage vectors (columns): V = T·Vm */
  T: M;
  Ti: M;
  /** mode velocities (m/s) and effective permittivities */
  v: Float64Array;
  eeff: Float64Array;
  /** characteristic admittance and impedance matrices */
  Yc: M;
  Zc: M;
  /** per-unit-length matrices (H/m, F/m) */
  L: M;
  C: M;
}

/**
 * Modes of the line from the Maxwell capacitance matrices with (C) and without
 * dielectrics (Cv): L = Cv⁻¹/c₀², and the modes solve C·x = εeff·Cv·x (a
 * symmetric-definite problem, so the modes are real and Cv-orthonormal).
 */
export function modal(Cin: ArrayLike<number>, Cvin: ArrayLike<number>, n: number): Modal {
  const C = Float64Array.from(Cin), Cv = Float64Array.from(Cvin);
  const R = cholesky(Cv, n);
  const Ri = inverse(R, n);
  const A = mul(mul(Ri, C, n), transpose(Ri, n), n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) A[i * n + j] = A[j * n + i] = (A[i * n + j] + A[j * n + i]) / 2;
  const { vals, vecs } = jacobi(A, n);
  const T = mul(transpose(Ri, n), vecs, n);
  const Ti = mul(transpose(T, n), Cv, n);
  const eeff = Float64Array.from(vals);
  const v = eeff.map((e) => C0 / Math.sqrt(e));
  const CT = mul(C, T, n);
  for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) CT[i * n + k] *= v[k];
  const Yc = mul(CT, Ti, n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) Yc[i * n + j] = Yc[j * n + i] = (Yc[i * n + j] + Yc[j * n + i]) / 2;
  const Zc = inverse(Yc, n);
  const L = inverse(Cv, n).map((x) => x / (C0 * C0));
  return { n, T, Ti, v, eeff, Yc, Zc, L, C };
}

// ------------------------------------------------------------ terminations and drive
export interface LineSetup {
  n: number;
  /** conductance matrices of the terminations at the near and the far end */
  G0: M;
  Gl: M;
  /** open-circuit source voltages behind G0 for a launched aggressor step of 1 V */
  Vs: Float64Array;
  /** read-out vectors: aggressor and victim voltage (pairs: differential), victim common mode */
  agg: Float64Array;
  vic: Float64Array;
  vicCm: Float64Array | null;
  /** the lines' own impedances (pairs: differential), Ω */
  zA: number;
  zV: number;
  /** round trips until reflections between mismatched ends have died down (≥ 2) */
  roundTrips: number;
}

function groupIdx(layout: XLayout, role: Role): number[] {
  const out: number[] = [];
  layout.conds.forEach((c, i) => c.role === role && out.push(i));
  return out;
}

/** read-out vector of a group: the line voltage, or + minus − for a pair */
function readVec(layout: XLayout, idx: number[], n: number): Float64Array {
  const u = new Float64Array(n);
  for (const i of idx) u[i] = layout.conds[i].sign;
  return u;
}

/** impedance of a group as one line: Z of a single line, Z_diff of a pair */
export function groupZ(m: Modal, layout: XLayout, role: Role): number {
  const idx = groupIdx(layout, role);
  const u = readVec(layout, idx, m.n);
  return quad(u, m.Zc, u, m.n);
}

export function setupLines(m: Modal, layout: XLayout, p: Pick<XParams, 'term' | 'rSrc' | 'rLoad' | 'rNear' | 'rFar'>): LineSetup {
  const n = m.n;
  const G0 = new Float64Array(n * n), Gl = new Float64Array(n * n), Vs = new Float64Array(n);
  const roles: Role[] = ['a', 'v', 'a2'];
  const zOf: Partial<Record<Role, number>> = {};
  /** largest |Γ_near·Γ_far| of a line: how slowly its reflections decay */
  let ring = 0;
  const gamma = (r: number, z: number) => Math.abs((r - z) / (r + z));
  for (const role of roles) {
    const idx = groupIdx(layout, role);
    if (!idx.length) continue;
    const k = idx.length;
    const z = groupZ(m, layout, role);
    zOf[role] = z;
    // the group's own block of Zc: a matched termination for both modes of a pair
    const blk = new Float64Array(k * k);
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) blk[i * k + j] = m.Zc[idx[i] * n + idx[j]];
    const matched = inverse(blk, k);
    const put = (G: M, ohms: number | null) => {
      for (let i = 0; i < k; i++)
        for (let j = 0; j < k; j++) {
          // a resistor R to ground, or a pair's R as two R/2 to ground
          const g = ohms === null ? matched[i * k + j] : i === j ? (k === 2 ? 2 : 1) / ohms : 0;
          G[idx[i] * n + idx[j]] = g;
        }
    };
    const aggr = role !== 'v';
    if (p.term === 'matched') {
      put(G0, null);
      put(Gl, null);
    } else if (p.term === 'series') {
      // series-terminated drivers (quiet for the victim), high-impedance receivers
      put(G0, null);
    } else {
      put(G0, aggr ? p.rSrc : p.rNear);
      put(Gl, aggr ? p.rLoad : p.rFar);
      ring = Math.max(ring, gamma(aggr ? p.rSrc : p.rNear, z) * gamma(aggr ? p.rLoad : p.rFar, z));
    }
    if (aggr) {
      // the source behind its termination launches a step of 1 V into a line of impedance z
      const rs = p.term === 'custom' ? p.rSrc : z;
      const vsrc = (z + rs) / z;
      if (k === 1) Vs[idx[0]] = layout.conds[idx[0]].sign * vsrc;
      else idx.forEach((i) => (Vs[i] = (layout.conds[i].sign * vsrc) / 2));
    }
  }
  const vi = groupIdx(layout, 'v');
  let vicCm: Float64Array | null = null;
  if (vi.length === 2) {
    vicCm = new Float64Array(n);
    vi.forEach((i) => (vicCm![i] = 0.5));
  }
  return {
    n, G0, Gl, Vs,
    agg: readVec(layout, groupIdx(layout, 'a'), n),
    vic: readVec(layout, vi, n),
    vicCm,
    zA: zOf.a ?? NaN,
    zV: zOf.v ?? NaN,
    // until the ringing is below 2 % (at most 30 round trips)
    roundTrips: ring > 0.02 ? Math.min(30, Math.max(2, Math.ceil(Math.log(0.02) / Math.log(Math.min(ring, 0.999))))) : 2,
  };
}

// ------------------------------------------------------------ time domain
/** 10–90 % time of the raised-cosine edge relative to its full duration */
export const EDGE_10_90 = (Math.acos(-0.8) - Math.acos(0.8)) / Math.PI;

export interface Waves {
  /** time step and number of samples (ps) */
  dt: number;
  count: number;
  /** victim near and far end, aggressor near and far end (for 1 V launched) */
  vNear: Float32Array;
  vFar: Float32Array;
  aNear: Float32Array;
  aFar: Float32Array;
  /** common mode of a victim pair */
  cmNear: Float32Array | null;
  cmFar: Float32Array | null;
  /** duration of the edge (0–100 %), ps */
  edge: number;
}

/**
 * Step response by the method of characteristics: in modal coordinates each
 * mode is a delay line; at both ends the terminations couple the modes,
 * V = (G + Yc)⁻¹·(J + 2·Yc·T·w) with w the waves arriving from the other end.
 */
export function simulate(m: Modal, s: LineSetup, lenMm: number, risePs: number, tEndPs?: number): Waves {
  const n = m.n;
  const len = lenMm * 1e-3;
  const tau = Array.from(m.v, (v) => (len / v) * 1e12); // ps
  const tauMin = Math.min(...tau), tauMax = Math.max(...tau);
  const edge = risePs / EDGE_10_90;
  const tEnd = tEndPs ?? 2 * s.roundTrips * tauMax + 2 * edge + 20;
  let dt = Math.min(risePs / 40, tauMin);
  if (tEnd / dt > 400000) dt = Math.min(tauMin, tEnd / 400000);
  const count = Math.ceil(tEnd / dt) + 1;
  const I = (A: M, B: M) => {
    const S = new Float64Array(n * n);
    for (let i = 0; i < n * n; i++) S[i] = A[i] + B[i];
    return inverse(S, n);
  };
  const K0 = I(m.Yc, s.G0), Kl = I(m.Yc, s.Gl);
  const B = mul(m.Yc, m.T, n).map((x) => 2 * x);
  const K0B = mul(K0, B, n), KlB = mul(Kl, B, n);
  // V0 at a source of 1: K0·G0·Vs
  const J = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) J[i] += s.G0[i * n + j] * s.Vs[j];
  const K0J = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) K0J[i] += K0[i * n + j] * J[j];
  const fwd = new Float64Array(n * count), bwd = new Float64Array(n * count);
  const out = {
    vNear: new Float32Array(count), vFar: new Float32Array(count), aNear: new Float32Array(count), aFar: new Float32Array(count),
    cmNear: s.vicCm ? new Float32Array(count) : null, cmFar: s.vicCm ? new Float32Array(count) : null,
  };
  const delay = tau.map((t) => t / dt);
  const w0 = new Float64Array(n), wl = new Float64Array(n), V0 = new Float64Array(n), Vl = new Float64Array(n);
  const at = (hist: Float64Array, mode: number, x: number) => {
    if (x < 0) return 0;
    const i = Math.floor(x), f = x - i;
    const a = hist[i * n + mode];
    return f > 0 ? a + f * (hist[(i + 1) * n + mode] - a) : a;
  };
  const dot = (u: Float64Array, v: Float64Array) => {
    let r = 0;
    for (let i = 0; i < n; i++) r += u[i] * v[i];
    return r;
  };
  for (let k = 0; k < count; k++) {
    const t = k * dt;
    const src = t <= 0 ? 0 : t >= edge ? 1 : 0.5 * (1 - Math.cos((Math.PI * t) / edge));
    for (let q = 0; q < n; q++) {
      w0[q] = at(bwd, q, k - delay[q]);
      wl[q] = at(fwd, q, k - delay[q]);
    }
    for (let i = 0; i < n; i++) {
      let a = src * K0J[i], b = 0;
      for (let j = 0; j < n; j++) {
        a += K0B[i * n + j] * w0[j];
        b += KlB[i * n + j] * wl[j];
      }
      V0[i] = a;
      Vl[i] = b;
    }
    for (let q = 0; q < n; q++) {
      let a = -w0[q], b = -wl[q];
      for (let j = 0; j < n; j++) {
        a += m.Ti[q * n + j] * V0[j];
        b += m.Ti[q * n + j] * Vl[j];
      }
      fwd[k * n + q] = a;
      bwd[k * n + q] = b;
    }
    out.vNear[k] = dot(s.vic, V0);
    out.vFar[k] = dot(s.vic, Vl);
    out.aNear[k] = dot(s.agg, V0);
    out.aFar[k] = dot(s.agg, Vl);
    if (s.vicCm) {
      out.cmNear![k] = dot(s.vicCm, V0);
      out.cmFar![k] = dot(s.vicCm, Vl);
    }
  }
  return { dt, count, edge, ...out };
}

// ------------------------------------------------------------ frequency domain
export interface Spectrum {
  /** GHz */
  f: Float64Array;
  /** |V_victim/V_launched| near and far end, aggressor transmission (linear) */
  next: Float64Array;
  fext: Float64Array;
  thru: Float64Array;
}

/** Complex Gaussian elimination (in place) for a system of size N. */
function csolve(re: Float64Array, im: Float64Array, br: Float64Array, bi: Float64Array, N: number): void {
  for (let c = 0; c < N; c++) {
    let p = c, best = 0;
    for (let r = c; r < N; r++) {
      const m = re[r * N + c] ** 2 + im[r * N + c] ** 2;
      if (m > best) (best = m), (p = r);
    }
    if (best === 0) throw new Error(tl('singuläres System'));
    if (p !== c) {
      for (let j = 0; j < N; j++) {
        [re[c * N + j], re[p * N + j]] = [re[p * N + j], re[c * N + j]];
        [im[c * N + j], im[p * N + j]] = [im[p * N + j], im[c * N + j]];
      }
      [br[c], br[p]] = [br[p], br[c]];
      [bi[c], bi[p]] = [bi[p], bi[c]];
    }
    const pr = re[c * N + c], pi = im[c * N + c], d = pr * pr + pi * pi;
    for (let r = c + 1; r < N; r++) {
      const ar = re[r * N + c], ai = im[r * N + c];
      if (ar === 0 && ai === 0) continue;
      const fr = (ar * pr + ai * pi) / d, fi = (ai * pr - ar * pi) / d;
      for (let j = c; j < N; j++) {
        const xr = re[c * N + j], xi = im[c * N + j];
        re[r * N + j] -= fr * xr - fi * xi;
        im[r * N + j] -= fr * xi + fi * xr;
      }
      const yr = br[c], yi = bi[c];
      br[r] -= fr * yr - fi * yi;
      bi[r] -= fr * yi + fi * yr;
    }
  }
  for (let r = N - 1; r >= 0; r--) {
    let sr = br[r], si = bi[r];
    for (let j = r + 1; j < N; j++) {
      const ar = re[r * N + j], ai = im[r * N + j];
      sr -= ar * br[j] - ai * bi[j];
      si -= ar * bi[j] + ai * br[j];
    }
    const pr = re[r * N + r], pi = im[r * N + r], d = pr * pr + pi * pi;
    br[r] = (sr * pr + si * pi) / d;
    bi[r] = (si * pr - sr * pi) / d;
  }
}

/**
 * Frequency response with the modal wave amplitudes as unknowns: a forward
 * waves at z = 0, b backward waves at z = ℓ, so that no line resonance makes
 * the system singular.
 */
export function spectrum(m: Modal, s: LineSetup, lenMm: number, fMaxGHz: number, points?: number): Spectrum {
  const n = m.n, N = 2 * n;
  const len = lenMm * 1e-3;
  const vMin = Math.min(...m.v);
  // enough points per ripple of |NEXT| (period v/2ℓ)
  const ripple = vMin / (2 * len) / 1e9;
  const count = points ?? Math.max(400, Math.min(4000, Math.ceil((24 * fMaxGHz) / ripple)));
  const P = mul(m.Yc, m.T, n), Q0 = mul(s.G0, m.T, n), Ql = mul(s.Gl, m.T, n);
  const J = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) J[i] += s.G0[i * n + j] * s.Vs[j];
  const f = new Float64Array(count), next = new Float64Array(count), fext = new Float64Array(count), thru = new Float64Array(count);
  const re = new Float64Array(N * N), im = new Float64Array(N * N), br = new Float64Array(N), bi = new Float64Array(N);
  const dr = new Float64Array(n), di = new Float64Array(n);
  const V0r = new Float64Array(n), V0i = new Float64Array(n), Vlr = new Float64Array(n), Vli = new Float64Array(n);
  for (let k = 0; k < count; k++) {
    const fg = (fMaxGHz * (k + 1)) / count;
    f[k] = fg;
    const w = 2 * Math.PI * fg * 1e9;
    for (let q = 0; q < n; q++) {
      const ph = (w * len) / m.v[q];
      dr[q] = Math.cos(ph);
      di[q] = -Math.sin(ph);
    }
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < n; i++)
      for (let q = 0; q < n; q++) {
        const p = P[i * n + q], a0 = Q0[i * n + q], al = Ql[i * n + q];
        // near end: (P + Q0)·a + (Q0 − P)·D·b = J
        re[i * N + q] = p + a0;
        re[i * N + n + q] = (a0 - p) * dr[q];
        im[i * N + n + q] = (a0 - p) * di[q];
        // far end: (P − Ql)·D·a − (P + Ql)·b = 0
        re[(n + i) * N + q] = (p - al) * dr[q];
        im[(n + i) * N + q] = (p - al) * di[q];
        re[(n + i) * N + n + q] = -(p + al);
      }
    br.fill(0);
    bi.fill(0);
    for (let i = 0; i < n; i++) br[i] = J[i];
    csolve(re, im, br, bi, N);
    // V0 = T·(a + D·b), Vl = T·(D·a + b)
    V0r.fill(0); V0i.fill(0); Vlr.fill(0); Vli.fill(0);
    for (let q = 0; q < n; q++) {
      const ar = br[q], ai = bi[q], bR = br[n + q], bI = bi[n + q];
      const dbr = dr[q] * bR - di[q] * bI, dbi = dr[q] * bI + di[q] * bR;
      const dar = dr[q] * ar - di[q] * ai, dai = dr[q] * ai + di[q] * ar;
      for (let i = 0; i < n; i++) {
        const t = m.T[i * n + q];
        V0r[i] += t * (ar + dbr);
        V0i[i] += t * (ai + dbi);
        Vlr[i] += t * (dar + bR);
        Vli[i] += t * (dai + bI);
      }
    }
    const mag = (u: Float64Array, xr: Float64Array, xi: Float64Array) => {
      let r = 0, i2 = 0;
      for (let i = 0; i < n; i++) (r += u[i] * xr[i]), (i2 += u[i] * xi[i]);
      return Math.hypot(r, i2);
    };
    next[k] = mag(s.vic, V0r, V0i);
    fext[k] = mag(s.vic, Vlr, Vli);
    thru[k] = mag(s.agg, Vlr, Vli);
  }
  return { f, next, fext, thru };
}

// ------------------------------------------------------------ S-matrix (Touchstone)
/**
 * S-matrix of the coupled section (lossless) with all 2n ports at r0 (Ω):
 * ports 1…n are the near ends of the conductors, n+1…2n their far ends.
 * Built from the chain matrix of the modal line, which, unlike the admittance
 * matrix, stays finite at the line resonances:
 *   V₀ = T·cos θ·T⁻¹·V_ℓ + j·T·sin θ·K⁻¹·I_ℓ,   I₀ = j·K·sin θ·T⁻¹·V_ℓ + K·cos θ·K⁻¹·I_ℓ
 * with K = C·T·diag(v) (modal to line currents) and θ_q = ω·ℓ/v_q. Returned
 * row by row (S[i·2n + j] = S_ij), real and imaginary parts apart.
 */
export function sMatrix(m: Modal, lenMm: number, fGHz: number, r0: number): { re: Float64Array; im: Float64Array } {
  const n = m.n, N = 2 * n;
  const w = 2 * Math.PI * fGHz * 1e9, len = lenMm * 1e-3;
  const K = mul(m.C, m.T, n);
  for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) K[i * n + k] *= m.v[k];
  const Ki = inverse(K, n);
  const cs = new Float64Array(n), sn = new Float64Array(n);
  for (let q = 0; q < n; q++) {
    const th = (w * len) / m.v[q];
    cs[q] = Math.cos(th);
    sn[q] = Math.sin(th);
  }
  // L·diag(d)·R
  const ldr = (L: M, d: Float64Array, R: M) => {
    const out = new Float64Array(n * n);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        let s = 0;
        for (let q = 0; q < n; q++) s += L[i * n + q] * d[q] * R[q * n + j];
        out[i * n + j] = s;
      }
    return out;
  };
  const A = ldr(m.T, cs, m.Ti), Bim = ldr(m.T, sn, Ki), Cim = ldr(K, sn, m.Ti), D = ldr(K, cs, Ki);
  // incident and reflected waves at the ports (up to a common factor) from u = [V_ℓ; I_ℓ]:
  // a = P·u, b = Q·u with the far-end currents into the ports being −I_ℓ
  const Pr = new Float64Array(N * N), Pi = new Float64Array(N * N), Qr = new Float64Array(N * N), Qi = new Float64Array(N * N);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const a = A[i * n + j], c = r0 * Cim[i * n + j], d = r0 * D[i * n + j], b = Bim[i * n + j];
      Pr[i * N + j] = a;
      Pi[i * N + j] = c;
      Qr[i * N + j] = a;
      Qi[i * N + j] = -c;
      Pr[i * N + n + j] = d;
      Pi[i * N + n + j] = b;
      Qr[i * N + n + j] = -d;
      Qi[i * N + n + j] = b;
    }
    Pr[(n + i) * N + i] = 1;
    Qr[(n + i) * N + i] = 1;
    Pr[(n + i) * N + n + i] = -r0;
    Qr[(n + i) * N + n + i] = r0;
  }
  // S = Q·P⁻¹  ⇔  Pᵀ·(row c of S)ᵀ = (row c of Q)ᵀ
  const re = new Float64Array(N * N), im = new Float64Array(N * N);
  const tr = new Float64Array(N * N), ti = new Float64Array(N * N), br = new Float64Array(N), bi = new Float64Array(N);
  for (let c = 0; c < N; c++) {
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        tr[i * N + j] = Pr[j * N + i];
        ti[i * N + j] = Pi[j * N + i];
      }
    for (let k = 0; k < N; k++) {
      br[k] = Qr[c * N + k];
      bi[k] = Qi[c * N + k];
    }
    csolve(tr, ti, br, bi, N);
    for (let k = 0; k < N; k++) {
      re[c * N + k] = br[k];
      im[c * N + k] = bi[k];
    }
  }
  return { re, im };
}

// ------------------------------------------------------------ coupling figures
export interface Coupling {
  /** backward (near-end) coupling coefficient: ¼·(Lm/L + Cm/C) */
  kb: number;
  /** forward coupling coefficient per length: ½·(Cm/C − Lm/L)/v, ps/mm */
  kf: number;
  /** the aggressor's delay (ps/mm) */
  tpd: number;
  lm: number;
  cm: number;
}

/**
 * Classic coupling figures of the aggressor (as one line or as a pair's
 * differential mode) on the victim, from the per-unit-length matrices.
 */
export function coupling(m: Modal, s: LineSetup): Coupling {
  const n = m.n;
  const ua = s.agg, uv = s.vic;
  const lm = quad(ua, m.L, uv, n) / Math.sqrt(quad(ua, m.L, ua, n) * quad(uv, m.L, uv, n));
  const cm = -quad(ua, m.C, uv, n) / Math.sqrt(quad(ua, m.C, ua, n) * quad(uv, m.C, uv, n));
  let u2 = 0;
  for (let i = 0; i < n; i++) u2 += ua[i] * ua[i];
  const tpd = Math.sqrt(quad(ua, m.L, ua, n) * quad(ua, m.C, ua, n)) / u2; // s/m
  return { kb: (lm + cm) / 4, kf: ((cm - lm) / 2) * tpd * 1e9, tpd: tpd * 1e9, lm, cm };
}

// ------------------------------------------------------------ figures of a simulation
export interface XFigures {
  /** peak victim voltage at the near and the far end, relative to the launched aggressor step */
  next: number;
  fext: number;
  /** signed values at the peaks and their times (ps) */
  nextSigned: number;
  fextSigned: number;
  nextAt: number;
  fextAt: number;
  /** common mode of a victim pair (peak) */
  cmNext?: number;
  cmFext?: number;
  /** aggressor delay over the coupled length (ps) and saturation length of NEXT (mm) */
  td: number;
  lsat: number;
  zA: number;
  zV: number;
  coupling: Coupling;
}

export function peak(a: Float32Array): { v: number; at: number } {
  let best = 0, at = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]) > Math.abs(best)) (best = a[i]), (at = i);
  return { v: best, at };
}

export function figures(m: Modal, s: LineSetup, w: Waves, lenMm: number, risePs: number): XFigures {
  const c = coupling(m, s);
  const ne = peak(w.vNear), fe = peak(w.vFar);
  return {
    next: Math.abs(ne.v),
    fext: Math.abs(fe.v),
    nextSigned: ne.v,
    fextSigned: fe.v,
    nextAt: ne.at * w.dt,
    fextAt: fe.at * w.dt,
    cmNext: w.cmNear ? Math.abs(peak(w.cmNear).v) : undefined,
    cmFext: w.cmFar ? Math.abs(peak(w.cmFar).v) : undefined,
    td: c.tpd * lenMm,
    lsat: risePs / c.tpd / 2,
    zA: s.zA,
    zV: s.zV,
    coupling: c,
  };
}

/** Everything the page shows for a solved cross-section and a signal. */
export interface XAnalysis {
  modal: Modal;
  setup: LineSetup;
  waves: Waves;
  fig: XFigures;
}

export function analyse(C: ArrayLike<number>, Cv: ArrayLike<number>, layout: XLayout, p: Pick<XParams, 'len' | 'rise' | 'term' | 'rSrc' | 'rLoad' | 'rNear' | 'rFar'>): XAnalysis {
  const n = layout.conds.length;
  const md = modal(C, Cv, n);
  const setup = setupLines(md, layout, p);
  const waves = simulate(md, setup, p.len, p.rise);
  return { modal: md, setup, waves, fig: figures(md, setup, waves, p.len, p.rise) };
}
