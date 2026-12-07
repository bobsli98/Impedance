// Frequency and time response of the via from its slice model. Every slice is
// a short lossy line (Z = √(L/C), γl = jω√(LC(1 − j·tanδ))); the slices between
// the ports are cascaded, the stubs above and below hang as open-ended lines
// at the ports.

import type { ModeLine } from './types';

export type Cx = [number, number];
export const add = (a: Cx, b: Cx): Cx => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Cx, b: Cx): Cx => [a[0] - b[0], a[1] - b[1]];
export const mul = (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
export const div = (a: Cx, b: Cx): Cx => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
export const csqrt = (a: Cx): Cx => {
  const r = Math.hypot(a[0], a[1]);
  const re = Math.sqrt(Math.max(0, (r + a[0]) / 2));
  const im = Math.sign(a[1] || 1) * Math.sqrt(Math.max(0, (r - a[0]) / 2));
  return [re, im];
};
export const cosh = (a: Cx): Cx => [Math.cosh(a[0]) * Math.cos(a[1]), Math.sinh(a[0]) * Math.sin(a[1])];
export const sinh = (a: Cx): Cx => [Math.sinh(a[0]) * Math.cos(a[1]), Math.cosh(a[0]) * Math.sin(a[1])];
export const abs = (a: Cx) => Math.hypot(a[0], a[1]);

/** ABCD matrix [A, B, C, D] */
export type ABCD = [Cx, Cx, Cx, Cx];
export const I2: ABCD = [[1, 0], [0, 0], [0, 0], [1, 0]];
export function mulM(m: ABCD, n: ABCD): ABCD {
  return [add(mul(m[0], n[0]), mul(m[1], n[2])), add(mul(m[0], n[1]), mul(m[1], n[3])), add(mul(m[2], n[0]), mul(m[3], n[2])), add(mul(m[2], n[1]), mul(m[3], n[3]))];
}

function sliceABCD(L: number, C: number, tand: number, w: number): ABCD {
  if (!(L > 0) || !(C > 0)) {
    // degenerate slice: series L or shunt C only
    if (C > 0) return [[1, 0], [0, 0], [w * C * tand, w * C], [1, 0]];
    return [[1, 0], [0, w * Math.max(L, 0)], [0, 0], [1, 0]];
  }
  const Cc: Cx = [C, -C * tand]; // C(1 − j tanδ)
  const Z = csqrt(div([L, 0], Cc));
  const gl = mul([0, w], csqrt(mul([L, 0], Cc)));
  const ch = cosh(gl), sh = sinh(gl);
  return [ch, mul(Z, sh), div(sh, Z), ch];
}

/** Two-port of the via for one mode at angular frequency w. */
export function viaABCD(line: ModeLine, w: number): ABCD {
  let path = I2;
  const top: ModeLine['slices'] = [], bot: ModeLine['slices'] = [];
  for (const s of line.slices) {
    if (s.part === 'path') path = mulM(path, sliceABCD(s.L, s.C, s.tand, w));
    else if (s.part === 'top') top.push(s);
    else bot.push(s);
  }
  // stub input admittance: chain from the port outwards, open at the far end (Y = C/A)
  const stubY = (sl: ModeLine['slices']): Cx => {
    let m = I2;
    for (const s of sl) m = mulM(m, sliceABCD(s.L, s.C, s.tand, w));
    return abs(m[0]) > 0 ? div(m[2], m[0]) : [0, 0];
  };
  const yTop = stubY([...top].reverse());
  const yBot = stubY(bot);
  const shunt = (y: Cx): ABCD => [[1, 0], [0, 0], y, [1, 0]];
  return mulM(mulM(shunt(yTop), path), shunt(yBot));
}

export interface SParams {
  s11: Cx;
  s21: Cx;
}

export function sParams(line: ModeLine, fGHz: number, z0: number): SParams {
  const w = 2 * Math.PI * fGHz * 1e9;
  const [A, B, C, D] = viaABCD(line, Math.max(w, 1));
  const Bz = div(B, [z0, 0]), Cz = mul(C, [z0, 0]);
  const den = add(add(A, Bz), add(Cz, D));
  return { s11: div(sub(sub(add(A, Bz), Cz), D), den), s21: div([2, 0], den) };
}

export const dB = (c: Cx) => 20 * Math.log10(Math.max(abs(c), 1e-12));

/**
 * Frequency (GHz) of the first transmission notch of a stub, searched around
 * its quarter-wave estimate `fQW`: the pads and the barrel's capacitance load
 * the stub, so the notch lies somewhat lower. The notch is where the stub's
 * input impedance vanishes, independent of the port impedance. null when
 * there is no clear notch in the range.
 */
export function stubNotch(line: ModeLine, fQW: number, z0 = 50): number | null {
  if (!(fQW > 0) || !isFinite(fQW)) return null;
  const mag = (f: number) => abs(sParams(line, f, z0).s21);
  const lo = 0.25 * fQW, hi = 1.3 * fQW, n = 240;
  let best = -1, bm = Infinity;
  const fs: number[] = [];
  for (let i = 0; i <= n; i++) {
    const f = lo + ((hi - lo) * i) / n;
    fs.push(f);
    const m = mag(f);
    if (m < bm) [bm, best] = [m, i];
  }
  if (best <= 0 || best >= n) return null;
  // golden section between the neighbours of the coarse minimum
  let a = fs[best - 1], b = fs[best + 1];
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a), d = a + g * (b - a);
  let mc = mag(c), md = mag(d);
  for (let k = 0; k < 60 && b - a > 1e-9 * fQW; k++) {
    if (mc < md) {
      b = d;
      d = c;
      md = mc;
      c = b - g * (b - a);
      mc = mag(c);
    } else {
      a = c;
      c = d;
      mc = md;
      d = a + g * (b - a);
      md = mag(d);
    }
  }
  const f = (a + b) / 2;
  return mag(f) < 0.5 ? f : null; // at least 6 dB down
}

export interface Sweep {
  f: number[];
  s11: number[];
  s21: number[];
}

export function sweep(line: ModeLine, fMax: number, z0: number, n = 241): Sweep {
  const f: number[] = [], s11: number[] = [], s21: number[] = [];
  for (let i = 0; i < n; i++) {
    const fi = (fMax * (i + 0.5)) / n;
    const s = sParams(line, fi, z0);
    f.push(fi);
    s11.push(dB(s.s11));
    s21.push(dB(s.s21));
  }
  return { f, s11, s21 };
}

// radix-2 complex FFT in place (inverse with sign = +1)
export function fft(re: Float64Array, im: Float64Array, sign: number): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

export interface TDR {
  /** time in ps (relative to the incident edge at the via) */
  t: number[];
  z: number[];
}

/**
 * TDR impedance seen from port 1 (port 2 terminated in z0) for a Gaussian
 * step with the given 10–90 % rise time.
 */
export function tdr(line: ModeLine, z0: number, risePs: number, tEndPs: number): TDR {
  const N = 4096;
  const df = 0.5e9; // window 2 ns
  const dt = 1 / (N * df);
  const sigma = (risePs * 1e-12) / 2.563;
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let k = 0; k <= N / 2; k++) {
    const f = k * df;
    const G = Math.exp(-2 * Math.PI * Math.PI * sigma * sigma * f * f);
    if (G < 1e-9) break;
    const s = k === 0 ? sParams(line, 1e-3, z0).s11 : sParams(line, f / 1e9, z0).s11;
    re[k] = s[0] * G;
    im[k] = s[1] * G;
    if (k > 0 && k < N / 2) {
      re[N - k] = s[0] * G;
      im[N - k] = -s[1] * G;
    }
  }
  fft(re, im, 1);
  // impulse response h[n] = df·Σ X e^{+j..}; step = Σ h·dt = Σ (1/N)·…
  const t: number[] = [], z: number[] = [];
  const pre = Math.ceil((3 * sigma) / dt);
  const nEnd = Math.min(N / 2, Math.ceil((tEndPs * 1e-12) / dt));
  let acc = 0;
  // start the running sum a few σ before t = 0 (the wrapped tail holds the negative times)
  for (let n = -pre * 2; n < -pre; n++) acc += re[(n + N) % N] / N;
  for (let n = -pre; n <= nEnd; n++) {
    acc += re[(n + N) % N] / N;
    const rho = Math.max(-0.99, Math.min(0.99, acc));
    t.push(n * dt * 1e12);
    z.push((z0 * (1 + rho)) / (1 - rho));
  }
  return { t, z };
}

/** Local impedance √(L/C) of each slice (for the profile next to the side view). */
export function profile(line: ModeLine): { z0: number; z1: number; zl: number; part: string }[] {
  return line.slices.map((s) => ({ z0: s.z0, z1: s.z1, zl: Math.sqrt(s.L / s.C), part: s.part }));
}
