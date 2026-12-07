import { describe, test, expect } from 'vitest';
import { compute } from '../src/core/compute';
import { striplineCohn, coupledStripline, microstripHJ, broadsideCohn, striplineWheeler, estimate } from '../src/core/analytic';
import { DEFAULT_PARAMS } from '../src/app/defaults';
import type { Params } from '../src/core/types';

const base: Params = { ...DEFAULT_PARAMS, etchMode: 'delta', etchDelta: 0, mask: false };
const rel = (a: number, b: number) => Math.abs(a / b - 1);

describe('field solver vs. exact solutions', () => {
  test.each([
    [0.2, 0.2, 4.0],
    [0.1, 0.25, 3.5],
    [0.6, 0.15, 4.4],
  ])('centred stripline t=0, w=%f h=%f er=%f (Cohn, exact)', (w, h, er) => {
    const p: Params = { ...base, topology: 'stripline', diff: false, w, t: 0, h1: h, h2: h, er1: er, er2: er };
    const r = compute(p, [3, 4]);
    const exact = striplineCohn(w, 2 * h, er);
    expect(rel(r.best.z0, exact)).toBeLessThan(3e-4);
    expect(r.best.eeff).toBeCloseTo(er, 6);
    // the reported uncertainty must cover the true error
    expect(rel(r.best.z0, exact)).toBeLessThan(r.relErr * 3 + 1e-4);
  });

  test.each([
    [0.15, 0.1, 0.2],
    [0.1, 0.25, 0.2],
    [0.3, 0.05, 0.15],
  ])('edge-coupled stripline t=0, w=%f s=%f h=%f (Cohn, exact)', (w, s, h) => {
    const p: Params = { ...base, topology: 'stripline', diff: true, w, s, t: 0, h1: h, h2: h, er1: 4, er2: 4 };
    const r = compute(p, [3, 4]);
    const ex = coupledStripline(w, s, 2 * h, 0, 4);
    expect(rel(r.best.zodd!, ex.zodd)).toBeLessThan(3e-4);
    expect(rel(r.best.zeven!, ex.zeven)).toBeLessThan(3e-4);
    expect(r.best.zdiff!).toBeCloseTo(2 * r.best.zodd!, 9);
    expect(r.best.zcomm!).toBeCloseTo(r.best.zeven! / 2, 9);
  });

  test('microstrip t=0 agrees with Hammerstad-Jensen within its stated accuracy', () => {
    for (const [w, h] of [[0.3, 0.17], [0.1, 0.2], [1.0, 0.2]]) {
      const p: Params = { ...base, topology: 'microstrip', diff: false, w, t: 0, h1: h, er1: 4.3 };
      const r = compute(p, [3, 4]);
      const hj = microstripHJ(w, h, 0, 4.3);
      expect(rel(r.best.z0, hj.z0)).toBeLessThan(3e-3);
      expect(rel(r.best.eeff, hj.eeff)).toBeLessThan(3e-3);
    }
  });

  test.each([
    [0.5, 0.1],
    [0.8, 0.1],
    [0.4, 0.2],
  ])('broadside-coupled stripline t=0, w/b=%f s/b=%f (Cohn 1960, exact mapping)', (w, s) => {
    const h = (1 - s) / 2;
    const p: Params = { ...base, topology: 'broadside', diff: true, w, t: 0, h1: h, hs: s, h2: h, er1: 4, er2: 4, ers: 4, offset: 0 };
    const r = compute(p, [3, 4]);
    const ex = broadsideCohn(w, s, 1, 4);
    expect(rel(r.best.zodd!, ex.zodd)).toBeLessThan(2e-4);
    expect(rel(r.best.zeven!, ex.zeven)).toBeLessThan(2e-4);
    // the formula table shows it for zero thickness only
    const cohn = (q: Params) => estimate(q).find((e) => e.method.startsWith('Cohn 1960'));
    expect(cohn(p)?.zodd).toBeCloseTo(ex.zodd, 9);
    expect(cohn({ ...p, t: 0.005 })).toBeUndefined();
  });
});

describe('closed forms against published data', () => {
  // Rogers Corp., "Design equations for broadside and edgewise stripline" (Cohn 1960):
  // laminate, εr, outer and centre dielectric, width (inch) → coupling D (dB), Z₀ = √(Z₀e·Z₀o) (Ω)
  test.each([
    ['RT/duroid 5880', 2.2, 0.031, 0.005, 0.2, 1.47, 9.83],
    ['RT/duroid 6002', 2.94, 0.03, 0.005, 0.06, 1.88, 23.53],
    ['RT/duroid 6006', 6.15, 0.05, 0.01, 0.1, 2.22, 17.5],
    ['TMM 10', 9.2, 0.05, 0.015, 0.175, 2.82, 10.68],
  ])('broadside: formula and field solver reproduce the %s example', (_name, er, outer, center, w, D, Z0) => {
    const figs = (ze: number, zo: number) => ({ z0: Math.sqrt(ze * zo), d: 20 * Math.log10((ze + zo) / (ze - zo)) });
    const c = broadsideCohn(w, center, 2 * outer + center, er);
    const mm = 25.4;
    const p: Params = { ...base, topology: 'broadside', diff: true, w: w * mm, t: 0, h1: outer * mm, hs: center * mm, h2: outer * mm, er1: er, er2: er, ers: er, offset: 0 };
    const r = compute(p, [3, 4]).best;
    for (const f of [figs(c.zeven, c.zodd), figs(r.zeven!, r.zodd!)]) {
      expect(Math.abs(f.z0 - Z0)).toBeLessThan(0.015); // published to 0.01 Ω
      expect(Math.abs(f.d - D)).toBeLessThan(0.006); // and 0.01 dB
    }
  });
});

describe('field solver vs. thick-strip formulas', () => {
  test.each([
    [0.2, 0.2, 0.035],
    [0.1, 0.15, 0.035],
    [0.15, 0.1, 0.018],
    [0.5, 0.2, 0.07],
  ])('centred stripline w=%f h=%f t=%f within the 0.5 % of Wheeler 1978', (w, h, t) => {
    const p: Params = { ...base, topology: 'stripline', diff: false, w, t, h1: h, h2: h, er1: 4, er2: 4, symmetric: true };
    expect(rel(compute(p, [3, 4]).best.z0, striplineWheeler(w, 2 * h + t, t, 4))).toBeLessThan(6e-3);
  });

  test('thick microstrip within the accuracy of Hammerstad-Jensen', () => {
    for (const [w, h, t] of [[0.3, 0.17, 0.035], [0.1, 0.1, 0.035], [1.0, 0.5, 0.035], [0.3, 0.2, 0.07]]) {
      const p: Params = { ...base, topology: 'microstrip', diff: false, w, t, h1: h, er1: 4.3 };
      const r = compute(p, [3, 4]).best;
      const hj = microstripHJ(w, h, t, 4.3);
      expect(rel(r.z0, hj.z0)).toBeLessThan(3e-3);
      expect(rel(r.eeff, hj.eeff)).toBeLessThan(5e-3);
    }
  });
});

describe('convergence', () => {
  test('Richardson extrapolation converges with refinement', () => {
    const p: Params = { ...base, topology: 'stripline', w: 0.2, t: 0, h1: 0.2, h2: 0.2, er1: 4, er2: 4 };
    const exact = striplineCohn(0.2, 0.4, 4);
    const e1 = rel(compute(p, [2, 3]).best.z0, exact);
    const e2 = rel(compute(p, [4, 5]).best.z0, exact);
    expect(e2).toBeLessThan(e1);
    expect(e2).toBeLessThan(5e-5);
  });
});

describe('physical consistency', () => {
  test('symmetric pair: equal self terms, odd < even', () => {
    for (const topology of ['microstrip', 'embedded', 'stripline', 'broadside'] as const) {
      const p: Params = { ...DEFAULT_PARAMS, topology, diff: true, mask: topology === 'microstrip' };
      const r = compute(p, [2, 3]).best;
      if (topology !== 'broadside') expect(rel(r.Zc![0], r.Zc![3])).toBeLessThan(1e-6);
      expect(r.zodd!).toBeLessThan(r.zeven!);
      expect(r.C[1]).toBeLessThan(0); // Maxwell mutual capacitance is negative
    }
  });

  test('stripline: the trace orientation does not matter for a homogeneous dielectric', () => {
    const p: Params = { ...DEFAULT_PARAMS, topology: 'stripline', diff: false };
    const a = compute({ ...p, traceOn: 'lower' }, [3, 4]).best.z0;
    const b = compute({ ...p, traceOn: 'upper' }, [3, 4]).best.z0;
    expect(rel(a, b)).toBeLessThan(1e-6);
  });

  test('etch: Δ = 0 and θ = 90° both give the rectangle, more etch raises Z', () => {
    const p: Params = { ...DEFAULT_PARAMS, topology: 'microstrip', mask: false };
    const rect = compute({ ...p, etchMode: 'delta', etchDelta: 0 }, [2, 3]).best.z0;
    const a90 = compute({ ...p, etchMode: 'angle', etchAngle: 90 }, [2, 3]).best.z0;
    const d1 = compute({ ...p, etchMode: 'delta', etchDelta: 0.015 }, [2, 3]).best.z0;
    expect(rel(rect, a90)).toBeLessThan(1e-9);
    expect(d1).toBeGreaterThan(rect);
  });

  test('solder mask lowers the impedance and raises eeff', () => {
    const p: Params = { ...DEFAULT_PARAMS, topology: 'microstrip' };
    const a = compute({ ...p, mask: false }, [2, 3]).best;
    const b = compute({ ...p, mask: true }, [2, 3]).best;
    expect(b.z0).toBeLessThan(a.z0);
    expect(b.eeff).toBeGreaterThan(a.eeff);
  });

  test('asymmetric stripline with mixed dielectrics lies between the bounds', () => {
    const p: Params = { ...DEFAULT_PARAMS, topology: 'stripline', symmetric: false, h1: 0.15, h2: 0.3, er1: 3.5, er2: 4.5 };
    const r = compute(p, [3, 4]).best;
    expect(r.eeff).toBeGreaterThan(3.5);
    expect(r.eeff).toBeLessThan(4.5);
  });

  test('wider trace gives lower impedance (monotonic)', () => {
    const p: Params = { ...DEFAULT_PARAMS, topology: 'embedded' };
    const zs = [0.1, 0.2, 0.4].map((w) => compute({ ...p, w }, [2, 3]).best.z0);
    expect(zs[0]).toBeGreaterThan(zs[1]);
    expect(zs[1]).toBeGreaterThan(zs[2]);
  });
});
