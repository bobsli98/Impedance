// The channel as a cascade of two-ports: traces as lines (with the dielectric
// loss of their tan δ, causal after Djordjevic-Sarkar), vias as their slice model from the via tool, parts as
// a T of series R+L and shunt C. Frequency response from the ABCD chain, time
// responses (TDR, step at the output) by FFT of a Gaussian edge, the eye from
// superposed step responses of a PRBS7 pattern.
//
// A differential channel is computed in the odd mode: every element per line
// (half the differential impedance), the ports at Z_ref,diff/2. For pairs
// that are symmetric this gives Sdd exactly.

import type { ModeLine } from '../via/types';
import { viaABCD, mulM, I2, add, sub, mul, div, csqrt, cosh, sinh, abs, fft, type Cx, type ABCD } from '../via/line';
import { condZ } from './loss';

/** the conductors of a line: ∂L/∂n (H/m per m) and cross-section (mm²) from the field solver, conductivity (S/m), RMS roughness (µm) */
export interface Cond {
  dLdn: number;
  area: number;
  sigma: number;
  rq: number;
}

/** speed of light in mm/ps */
export const C0 = 0.299792458;

export type Seg =
  /**
   * a line: impedance per line (Ω), εeff, length (mm), tan δ, its conductors.
   * With fRef (GHz) z, εeff and tan δ hold there and the dielectric follows the
   * causal Djordjevic-Sarkar model; without, εr and tan δ are constant.
   * shunt: an open stub hanging off the path (no delay along it).
   */
  | { kind: 'line'; z: number; eeff: number; len: number; tand: number; fRef?: number; cond?: Cond; shunt?: boolean }
  /** a via (its odd/single-ended mode) */
  | { kind: 'via'; line: ModeLine }
  /** series R (Ω) and L (H), shunt C (F) */
  | { kind: 'part'; c: number; l: number; r: number };

/** one-way delay of a segment (ps) */
export function segDelay(s: Seg): number {
  if (s.kind === 'line') return s.shunt ? 0 : (s.len * Math.sqrt(s.eeff)) / C0;
  if (s.kind === 'via') return s.line.tpath * 1e12;
  return Math.sqrt(Math.max(0, s.l * s.c)) * 1e12;
}

/** the impedance a segment shows (per line); parts have none */
export function segZ(s: Seg): number | null {
  if (s.kind === 'line') return s.shunt ? null : s.z;
  if (s.kind === 'via') return s.line.zpath;
  return null;
}

// ---------------------------------------------------------------- dielectric
/**
 * Djordjevic-Sarkar (wideband Debye): ε(ω) = ε∞ + Δε·L(ω) with
 * L(ω) = log₁₀((ω₂ + jω)/(ω₁ + jω))/(m₂ − m₁), ω₁ = 10⁴, ω₂ = 10¹³ rad/s.
 * A continuum of Debye poles between ω₁ and ω₂: tan δ is nearly flat in
 * between, ε′ falls by about 1.47·tan δ per decade, and ε″ and ε′ belong
 * together (Kramers-Kronig), so the line is causal. Fitted to ε′ and tan δ at
 * ω_ref: ε(ω)/ε′(ω_ref) = 1 − tan δ·D(ω) with D = (L − Re L_ref)/Im L_ref,
 * D(ω_ref) = j. Linear in tan δ, so a line with several dielectrics takes its
 * energy-weighted tan δ.
 */
const DS_M1 = 4, DS_M2 = 13;
function dsL(w: number): Cx {
  const w1 = 10 ** DS_M1, w2 = 10 ** DS_M2, m = DS_M2 - DS_M1;
  return [Math.log10((w2 * w2 + w * w) / (w1 * w1 + w * w)) / (2 * m), (Math.atan(w / w2) - Math.atan(w / w1)) / (Math.LN10 * m)];
}

/** ε(ω)/ε′(ω_ref) of a dielectric with tan δ at fRef (GHz): 1 − j·tanδ at fRef */
export function dielFactor(tand: number, w: number, fRef?: number): Cx {
  if (fRef === undefined || !(tand > 0)) return [1, -tand];
  const [lr, li] = dsL(2 * Math.PI * fRef * 1e9);
  const [l0, l1] = dsL(w);
  return [1 - (tand * (l0 - lr)) / li, -(tand * l1) / li];
}

/** characteristic impedance and γ·ℓ of a line at ω > 0 */
function lineProp(z: number, eeff: number, lenMm: number, tand: number, w: number, cond?: Cond, fRef?: number): { Z: Cx; gl: Cx } {
  // series Z' = jωL·a with a = 1 + (R + jX)/(jωL), shunt Y' = jωC·k with k = ε(ω)/ε′(ω_ref)
  const k = dielFactor(tand, w, fRef);
  let a: Cx = [1, 0];
  if (cond) {
    const [r, x] = condZ(w / (2 * Math.PI), cond.dLdn, cond.area, cond.sigma, cond.rq);
    const wl = (w * z * Math.sqrt(eeff)) / (C0 * 1e9); // ωL per metre, L = z√εeff/c (c = C0·1e9 m/s)
    a = [1 + x / wl, -r / wl];
  }
  return {
    Z: mul([z, 0], csqrt(div(a, k))),
    gl: mul([0, (w * lenMm * 1e-12 * Math.sqrt(eeff)) / C0], csqrt(mul(a, k))),
  };
}

function lineABCD(z: number, eeff: number, lenMm: number, tand: number, w: number, cond?: Cond, fRef?: number): ABCD {
  if (!(lenMm > 0)) return I2;
  if (!(w > 0)) {
    // DC: the resistance of the conductors only
    const r = cond ? condZ(0, cond.dLdn, cond.area, cond.sigma, cond.rq)[0] : 0;
    return [[1, 0], [r * lenMm * 1e-3, 0], [0, 0], [1, 0]];
  }
  const { Z, gl } = lineProp(z, eeff, lenMm, tand, w, cond, fRef);
  const ch = cosh(gl), sh = sinh(gl);
  return [ch, mul(Z, sh), div(sh, Z), ch];
}

/** attenuation of a matched line at f (GHz), dB: all of it and the part of the conductors */
export function lineLoss(s: Extract<Seg, { kind: 'line' }>, fGHz: number): { total: number; cond: number } {
  const w = 2 * Math.PI * Math.max(fGHz, 1e-3) * 1e9;
  const nep = 20 / Math.LN10;
  const total = lineProp(s.z, s.eeff, s.len, s.tand, w, s.cond, s.fRef).gl[0] * nep;
  const diel = s.cond ? lineProp(s.z, s.eeff, s.len, s.tand, w, undefined, s.fRef).gl[0] * nep : total;
  return { total, cond: total - diel };
}

/** the chain without conductor losses */
export const withoutCond = (segs: Seg[]): Seg[] => segs.map((x) => (x.kind === 'line' && x.cond ? { ...x, cond: undefined } : x));

function partABCD(s: Extract<Seg, { kind: 'part' }>, w: number): ABCD {
  // T: half the series impedance on each side of the shunt capacitance
  const zh: Cx = [s.r / 2, (w * s.l) / 2];
  const y: Cx = [0, w * s.c];
  const ser: ABCD = [[1, 0], zh, [0, 0], [1, 0]];
  const sh: ABCD = [[1, 0], [0, 0], y, [1, 0]];
  return mulM(mulM(ser, sh), ser);
}

/** an open stub across the path: its input admittance tanh(γℓ)/Z in shunt */
function stubABCD(s: Extract<Seg, { kind: 'line' }>, w: number): ABCD {
  if (!(s.len > 0) || !(w > 0)) return I2;
  const { Z, gl } = lineProp(s.z, s.eeff, s.len, s.tand, w, s.cond, s.fRef);
  return [[1, 0], [0, 0], div(sinh(gl), mul(Z, cosh(gl))), [1, 0]];
}

export function segABCD(s: Seg, w: number): ABCD {
  if (s.kind === 'line') return s.shunt ? stubABCD(s, w) : lineABCD(s.z, s.eeff, s.len, s.tand, w, s.cond, s.fRef);
  if (s.kind === 'via') return viaABCD(s.line, w);
  return partABCD(s, w);
}

export function chainABCD(segs: Seg[], w: number): ABCD {
  let m = I2;
  for (const s of segs) m = mulM(m, segABCD(s, w));
  return m;
}

export interface SPoint {
  s11: Cx;
  s21: Cx;
  s22: Cx;
}

/** S-parameters of the chain at f (GHz), both ports at z0 */
export function chainS(segs: Seg[], fGHz: number, z0: number): SPoint {
  const w = 2 * Math.PI * Math.max(fGHz, 1e-3) * 1e9;
  const [A, B, C, D] = chainABCD(segs, w);
  const Bz = div(B, [z0, 0]), Cz = mul(C, [z0, 0]);
  const den = add(add(A, Bz), add(Cz, D));
  return {
    s11: div(sub(sub(add(A, Bz), Cz), D), den),
    s21: div([2, 0], den),
    s22: div(add(sub(Bz, A), sub(D, Cz)), den),
  };
}

export const dB = (c: Cx): number => 20 * Math.log10(Math.max(abs(c), 1e-12));

export interface ChSweep {
  f: number[];
  s11: number[];
  s21: number[];
}

export function chainSweep(segs: Seg[], fMax: number, z0: number, n = 301): ChSweep {
  const f: number[] = [], s11: number[] = [], s21: number[] = [];
  for (let i = 0; i < n; i++) {
    const fi = (fMax * (i + 0.5)) / n;
    const s = chainS(segs, fi, z0);
    f.push(fi);
    s11.push(dB(s.s11));
    s21.push(dB(s.s21));
  }
  return { f, s11, s21 };
}

/** start and end (one-way, ps) of each segment along the channel */
export function segWindows(segs: Seg[]): { t0: number; t1: number }[] {
  let t = 0;
  return segs.map((s) => {
    const t0 = t;
    t += segDelay(s);
    return { t0, t1: t };
  });
}

export interface ChTime {
  /** time (ps): the incident edge crosses 50 % at the input at t = 0 */
  t: number[];
  /** reflection seen at port 1 (port 2 terminated in z0) */
  rho: number[];
  /** wave at port 2 relative to the incident step */
  v2: number[];
  dt: number;
}

const nextPow2 = (n: number) => Math.pow(2, Math.ceil(Math.log2(Math.max(2, n))));

/**
 * Step responses for a Gaussian edge with the given 10–90 % rise time: the
 * reflection at the input (TDR) and the transmitted wave at the output.
 */
export function chainTime(segs: Seg[], z0: number, risePs: number): ChTime {
  const tau = segs.reduce((a, s) => a + segDelay(s), 0);
  const sigma = Math.max(risePs, 1) / 2.563;
  // long enough for the round trip and its reflections, so that nothing wraps
  const T = Math.max(2000, 2 * (2 * tau + 8 * risePs) + 500);
  const df = 1000 / T; // GHz
  const fNeed = (1.0245 / sigma) * 1000; // where the Gaussian falls below 1e-9
  const N = Math.min(65536, Math.max(1024, nextPow2(Math.ceil((2 * fNeed) / df) + 2)));
  const dt = T / N;
  const r1 = new Float64Array(N), i1 = new Float64Array(N);
  const r2 = new Float64Array(N), i2 = new Float64Array(N);
  for (let k = 0; k <= N / 2; k++) {
    const f = k * df;
    const G = Math.exp(-2 * Math.PI * Math.PI * (sigma * 1e-3) * (sigma * 1e-3) * f * f);
    if (G < 1e-9) break;
    const s = chainS(segs, f, z0);
    r1[k] = s.s11[0] * G;
    i1[k] = s.s11[1] * G;
    r2[k] = s.s21[0] * G;
    i2[k] = s.s21[1] * G;
    if (k > 0 && k < N / 2) {
      r1[N - k] = r1[k];
      i1[N - k] = -i1[k];
      r2[N - k] = r2[k];
      i2[N - k] = -i2[k];
    }
  }
  fft(r1, i1, 1);
  fft(r2, i2, 1);
  const pre = Math.ceil((3 * sigma) / dt);
  const nEnd = Math.floor(N / 2) - pre;
  const t: number[] = [], rho: number[] = [], v2: number[] = [];
  let a1 = 0, a2 = 0;
  // the running sum starts a few σ before t = 0 (negative times sit at the end of the array)
  for (let n = -pre * 2; n < -pre; n++) {
    a1 += r1[(n + N) % N] / N;
    a2 += r2[(n + N) % N] / N;
  }
  for (let n = -pre; n <= nEnd; n++) {
    a1 += r1[(n + N) % N] / N;
    a2 += r2[(n + N) % N] / N;
    t.push(n * dt);
    rho.push(a1);
    v2.push(a2);
  }
  return { t, rho, v2, dt };
}

/** TDR impedance from the reflection (per line; ×2 for the differential value) */
export const zOfRho = (rho: number, z0: number): number => {
  const r = Math.max(-0.995, Math.min(0.995, rho));
  return (z0 * (1 + r)) / (1 - r);
};

// ---------------------------------------------------------------- eye
/** PRBS7 (x⁷ + x⁶ + 1), one period of 127 bits */
export function prbs7(): number[] {
  let s = 0x7f;
  const out: number[] = [];
  for (let i = 0; i < 127; i++) {
    const b = ((s >> 6) ^ (s >> 5)) & 1;
    s = ((s << 1) | b) & 0x7f;
    out.push(b);
  }
  return out;
}

export interface Eye {
  /** unit interval (ps) */
  ui: number;
  /** offset from the bit centre (ps), −UI … +UI */
  tau: number[];
  /** one trace per bit, over tau (fraction of the incident step) */
  traces: Float32Array[];
  /** best opening and where (offset from the nominal centre, ps) */
  height: number;
  at: number;
  /** lowest "1" and highest "0" at the best instant (fraction of the incident step) */
  top: number;
  bottom: number;
  /** horizontal opening (ps) */
  width: number;
  /** where it is open around the best instant (offsets, ps) */
  span: [number, number];
  /** 50 % arrival of a single edge (ps) */
  t50: number;
  /** settled level (fraction of the incident step) */
  level: number;
}

/**
 * The eye from the output step response: an NRZ PRBS7 pattern is the sum of
 * shifted step responses, one per transition. Eye opening: the smallest
 * one minus the largest zero at a sampling instant.
 */
export function eyeOf(time: Pick<ChTime, 't' | 'v2' | 'dt'>, uiPs: number, nTau = 121): Eye {
  const { t, v2, dt } = time;
  const level = v2[v2.length - 1];
  const t0 = t[0];
  const at = (x: number): number => {
    const u = (x - t0) / dt;
    if (u <= 0) return 0;
    if (u >= v2.length - 1) return level;
    const i = Math.floor(u);
    return v2[i] + (v2[i + 1] - v2[i]) * (u - i);
  };
  let t50 = 0;
  for (let i = 1; i < v2.length; i++)
    if (v2[i] >= level / 2) {
      t50 = t[i - 1] + ((level / 2 - v2[i - 1]) / (v2[i] - v2[i - 1] || 1)) * dt;
      break;
    }
  // the response keeps changing until its reflections have died out
  let settle = t[t.length - 1];
  for (let i = v2.length - 1; i > 0; i--)
    if (Math.abs(v2[i] - level) > 0.002 * Math.max(Math.abs(level), 1e-3)) {
      settle = t[i];
      break;
    }
  const memory = Math.max(uiPs, settle - t0 + uiPs);
  const lead = Math.min(400, Math.ceil(memory / uiPs) + 2);
  const p = prbs7();
  const bits: number[] = [];
  for (let k = 0; k < lead + 127; k++) bits.push(p[(k - lead + 127 * 8) % 127]);
  const trans: { k: number; d: number }[] = [];
  bits.forEach((b, k) => {
    const prev = k ? bits[k - 1] : 0;
    if (b !== prev) trans.push({ k, d: b - prev });
  });
  const tau: number[] = [];
  for (let j = 0; j < nTau; j++) tau.push(-uiPs + (2 * uiPs * j) / (nTau - 1));
  const traces: Float32Array[] = [];
  const ones: number[][] = [], zeros: number[][] = [];
  for (let m = lead; m < bits.length; m++) {
    const tr = new Float32Array(nTau);
    const centre = t50 + (m + 0.5) * uiPs;
    for (let j = 0; j < nTau; j++) {
      const x = centre + tau[j];
      let v = 0;
      for (const e of trans) {
        const dx = x - e.k * uiPs;
        if (dx < t0) break;
        v += e.d * at(dx);
      }
      tr[j] = v;
    }
    traces.push(tr);
    (bits[m] ? ones : zeros).push(Array.from(tr));
  }
  // the opening at every offset within ±UI/2 (the neighbouring bits do the rest of the picture)
  let height = -Infinity, best = 0;
  const los: number[] = [], his: number[] = [];
  const open: number[] = tau.map((_, j) => {
    if (Math.abs(tau[j]) > uiPs / 2 + 1e-9 || !ones.length || !zeros.length) return -Infinity;
    let lo = Infinity, hi = -Infinity;
    for (const o of ones) lo = Math.min(lo, o[j]);
    for (const z of zeros) hi = Math.max(hi, z[j]);
    los[j] = lo;
    his[j] = hi;
    return lo - hi;
  });
  open.forEach((v, j) => {
    if (v > height) {
      height = v;
      best = j;
    }
  });
  // horizontal opening: the span around the best instant where the eye is open
  let a = best, b = best;
  if (height > 0) {
    while (a > 0 && open[a - 1] > 0) a--;
    while (b < nTau - 1 && open[b + 1] > 0) b++;
  }
  const step = (2 * uiPs) / (nTau - 1);
  const width = height > 0 ? tau[b] - tau[a] + step : 0;
  return {
    ui: uiPs,
    tau,
    traces,
    height: Math.max(height, 0),
    at: tau[best],
    top: los[best] ?? level,
    bottom: his[best] ?? 0,
    width: Math.min(width, uiPs),
    span: height > 0 ? [tau[a] - step / 2, tau[b] + step / 2] : [tau[best], tau[best]],
    t50,
    level,
  };
}
