import { describe, test, expect } from 'vitest';
import { modal, sMatrix } from '../src/xtalk/mtl';
import { abcdToS, pairToSingle, touchstone, freqGrid, type SMatrix } from '../src/suite/touchstone';
import type { Cx, ABCD } from '../src/via/line';

const c0 = 299792458;
const close = (a: Cx, b: Cx, tol = 1e-9) => {
  expect(a[0]).toBeCloseTo(b[0], -Math.log10(tol));
  expect(a[1]).toBeCloseTo(b[1], -Math.log10(tol));
};
const cdiv = (a: Cx, b: Cx): Cx => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const cmul = (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];

/** one line of impedance z and effective permittivity e as per-unit-length matrices */
const line = (z: number, e: number) => {
  const v = c0 / Math.sqrt(e), C = 1 / (z * v);
  return { C: [C], Cv: [C / e], v };
};

/** S of a uniform lossless line, both ends at r0: textbook formula */
function lineS(z: number, th: number, r0: number): { s11: Cx; s21: Cx } {
  const g = (z - r0) / (z + r0);
  const e2: Cx = [Math.cos(2 * th), -Math.sin(2 * th)], e1: Cx = [Math.cos(th), -Math.sin(th)];
  const den: Cx = [1 - g * g * e2[0], -g * g * e2[1]];
  return { s11: cdiv([g * (1 - e2[0]), -g * e2[1]], den), s21: cdiv(cmul([1 - g * g, 0], e1), den) };
}

const toS = (r: { re: Float64Array; im: Float64Array }, N: number): SMatrix =>
  Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => [r.re[i * N + j], r.im[i * N + j]] as Cx));

describe('Touchstone: S-parameters', () => {
  test('two-port from the chain matrix: a line, mismatched and matched', () => {
    const z = 62, th = 1.234;
    const abcd: ABCD = [[Math.cos(th), 0], [0, z * Math.sin(th)], [0, Math.sin(th) / z], [Math.cos(th), 0]];
    for (const r0 of [50, 62]) {
      const S = abcdToS(abcd, r0), ref = lineS(z, th, r0);
      close(S[0][0], ref.s11);
      close(S[1][0], ref.s21);
      close(S[0][1], S[1][0]);
      close(S[1][1], S[0][0]);
    }
  });

  test('multiconductor section of one line equals the textbook line', () => {
    const l = line(42, 3.7);
    const m = modal(l.C, l.Cv, 1);
    const lenMm = 37, f = 3.3;
    const th = (2 * Math.PI * f * 1e9 * lenMm * 1e-3) / l.v;
    for (const r0 of [50, 42, 25]) {
      const S = toS(sMatrix(m, lenMm, f, r0), 2), ref = lineS(42, th, r0);
      close(S[0][0], ref.s11);
      close(S[1][0], ref.s21);
      close(S[0][1], ref.s21);
      close(S[1][1], ref.s11);
    }
  });

  test('uncoupled lines stay apart, at a resonance too', () => {
    const a = line(50, 4), b = line(70, 3);
    const m = modal([a.C[0], 0, 0, b.C[0]], [a.Cv[0], 0, 0, b.Cv[0]], 2);
    // f where line a is exactly half a wavelength long
    const lenMm = 20, f = a.v / (2 * lenMm * 1e-3) / 1e9;
    const S = toS(sMatrix(m, lenMm, f, 50), 4);
    for (const [i, j] of [[0, 1], [0, 3], [1, 2], [2, 3]]) expect(Math.hypot(...S[i][j])).toBeLessThan(1e-9);
    const thb = (2 * Math.PI * f * 1e9 * lenMm * 1e-3) / b.v;
    close(S[3][1], lineS(70, thb, 50).s21);
    close(S[2][0], [-1, 0], 1e-8);
  });

  test('coupled pair: reciprocal and lossless, coupling where expected', () => {
    // two coupled 50 Ω-ish microstrips (inhomogeneous: two mode velocities)
    const C = [1.2e-10, -1.5e-11, -1.5e-11, 1.2e-10], Cv = [3.6e-11, -7e-12, -7e-12, 3.6e-11];
    const m = modal(C, Cv, 2);
    for (const f of [0.1, 2.7, 9.9]) {
      const S = toS(sMatrix(m, 50, f, 50), 4);
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) {
          close(S[i][j], S[j][i], 1e-9);
          // SᴴS = I
          let re = 0, im = 0;
          for (let k = 0; k < 4; k++) {
            const a = S[k][i], b = S[k][j];
            re += a[0] * b[0] + a[1] * b[1];
            im += a[0] * b[1] - a[1] * b[0];
          }
          expect(re).toBeCloseTo(i === j ? 1 : 0, 9);
          expect(im).toBeCloseTo(0, 9);
        }
      // near-end coupling (S21) and far-end coupling (S41) are small, thru (S31) is large
      expect(Math.hypot(...S[1][0])).toBeLessThan(0.3);
      expect(Math.hypot(...S[2][0])).toBeGreaterThan(0.6);
    }
  });

  test('pair as four single-ended ports', () => {
    const sd: SMatrix = [[[0.1, 0], [0.9, -0.2]], [[0.9, -0.2], [0.05, 0.01]]];
    const S = pairToSingle(sd, sd);
    // the same response in both modes: P and N do not couple
    expect(Math.hypot(...S[0][1])).toBe(0);
    expect(Math.hypot(...S[0][3])).toBe(0);
    close(S[2][0], sd[1][0]);
    close(S[3][1], sd[1][0]);
    const sc: SMatrix = [[[0, 0], [1, 0]], [[1, 0], [0, 0]]];
    const T = pairToSingle(sd, sc);
    // differential drive (P +, N −) recovers sd
    close([(T[2][0][0] - T[2][1][0]), T[2][0][1] - T[2][1][1]], sd[1][0]);
  });
});

describe('Touchstone: file', () => {
  const S2 = (): SMatrix => [[[0.1, 0.2], [0.9, -0.3]], [[0.9, -0.3], [0.1, 0.2]]];
  test('two-port on one line per frequency, in the order S11 S21 S12 S22', () => {
    const txt = touchstone({ title: 'Via L1→L3 – Prüfung', ports: ['L1', 'L3'], r0: 50, f: [1, 2], S: S2 });
    const lines = txt.trim().split('\n');
    expect(lines.filter((l) => l.startsWith('#'))).toEqual(['# GHz S RI R 50']);
    expect(lines.every((l) => /^[\x20-\x7e]*$/.test(l))).toBe(true);
    expect(lines[0]).toBe('! Via L1->L3 - Pruefung');
    const data = lines.filter((l) => !/^[!#]/.test(l));
    expect(data).toHaveLength(2);
    expect(data[0].split(' ').map(Number)).toEqual([1, 0.1, 0.2, 0.9, -0.3, 0.9, -0.3, 0.1, 0.2]);
  });
  test('more ports: one row per line, wrapped after four values', () => {
    const n = 6;
    const S = (): SMatrix => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => [i, j] as Cx));
    const txt = touchstone({ title: 't', ports: Array.from({ length: n }, (_, i) => `p${i}`), r0: 50, f: [5], S });
    const data = txt.trim().split('\n').filter((l) => !/^[!#]/.test(l));
    expect(data).toHaveLength(12);
    expect(data[0].trim().split(' ').map(Number)).toEqual([5, 0, 0, 0, 1, 0, 2, 0, 3]);
    expect(data[1].trim().split(' ').map(Number)).toEqual([0, 4, 0, 5]);
    expect(data[2].trim().split(' ').map(Number)).toEqual([1, 0, 1, 1, 1, 2, 1, 3]);
  });
  test('frequency grid follows the delay', () => {
    expect(freqGrid(20)).toHaveLength(1000);
    expect(freqGrid(20)[999]).toBe(20);
    // 5 ns of delay ripples every 0.2 GHz: 20 points per ripple
    expect(freqGrid(20, 5000).length).toBe(2000);
  });
});
