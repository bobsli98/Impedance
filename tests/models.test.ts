import { test, expect } from 'vitest';
import { compute } from '../src/core/compute';
import { estimate } from '../src/core/analytic';
import { modalEeff } from '../src/core/solve';
import { solveTarget, sensitivity } from '../src/core/batch';
import { DEFAULT_PARAMS, topologyDefaults } from '../src/app/defaults';
import { buildStructure } from '../src/core/structure';
import type { Params } from '../src/core/types';

const rel = (a: number, b: number) => Math.abs(a / b - 1);

test('Kirschning-Jansen matches the field solver for thin coupled microstrip', () => {
  const base: Params = { ...DEFAULT_PARAMS, topology: 'microstrip', diff: true, mask: false, etchMode: 'delta', etchDelta: 0, t: 0 };
  const cases = [
    { w: 0.2, s: 0.2, h1: 0.2, er1: 4.3 },
    { w: 0.1, s: 0.3, h1: 0.2, er1: 4.3 },
    { w: 0.3, s: 0.1, h1: 0.15, er1: 3.5 },
  ];
  for (const c of cases) {
    const p = { ...base, ...c };
    const r = compute(p, [3, 4]).best;
    const kj = estimate(p).find((e) => e.method === 'Kirschning-Jansen')!;
    expect(kj).toBeDefined();
    expect(rel(kj.zdiff!, r.zdiff!)).toBeLessThan(0.015);
    expect(rel(kj.zcomm!, r.zcomm!)).toBeLessThan(0.015);
    expect(rel(kj.eeffOdd!, r.eeffOdd!)).toBeLessThan(0.015);
    expect(rel(kj.eeffEven!, r.eeffEven!)).toBeLessThan(0.015);
  }
}, 60000);

test('thick coupled microstrip and asymmetric stripline pairs stay close to the solver', () => {
  const ms: Params = { ...DEFAULT_PARAMS, topology: 'microstrip', diff: true, mask: false, etchMode: 'delta', etchDelta: 0, ...topologyDefaults('microstrip', true) };
  const rm = compute(ms, [3, 4]).best;
  expect(rel(estimate(ms).find((e) => e.method === 'Kirschning-Jansen')!.zdiff!, rm.zdiff!)).toBeLessThan(0.03);
  const sl: Params = {
    ...DEFAULT_PARAMS, topology: 'stripline', diff: true, symmetric: false, etchMode: 'delta', etchDelta: 0,
    ...topologyDefaults('stripline', true), h1: 0.15, h2: 0.3, er1: 3.8, er2: 4.4,
  };
  const rs = compute(sl, [3, 4]).best;
  expect(rel(estimate(sl)[0].zdiff!, rs.zdiff!)).toBeLessThan(0.05);
}, 60000);

test('broadside wall model covers asymmetric stacks', () => {
  const p: Params = {
    ...DEFAULT_PARAMS, topology: 'broadside', diff: true, etchMode: 'delta', etchDelta: 0, t: 0.018,
    w: 0.1, h1: 0.15, h2: 0.25, hs: 0.2, er1: 3.6, er2: 4.2, ers: 4, offset: 0,
  };
  const r = compute(p, [3, 4]).best;
  const e = estimate(p)[0];
  expect(rel(e.zdiff!, r.zdiff!)).toBeLessThan(0.04);
  expect(e.note).toMatch(/Asymmetrisch/);
}, 60000);

test('modal εeff: eigenvalues of C₀⁻¹C', () => {
  // symmetric pair: reduces to the classic odd/even ratios
  const C = [3, -1, -1, 3], Cv = [1, -0.5, -0.5, 1];
  const m = modalEeff(C, Cv);
  expect(m.eOdd).toBeCloseTo(4 / 1.5, 12);
  expect(m.eEven).toBeCloseTo(2 / 0.5, 12);
  // homogeneous medium: both modes see εr, also for unequal conductors
  const Ch = [2.5, -0.7, -0.7, 1.9].map((x) => x * 3.3);
  const h = modalEeff(Ch, [2.5, -0.7, -0.7, 1.9]);
  expect(h.eOdd).toBeCloseTo(3.3, 10);
  expect(h.eEven).toBeCloseTo(3.3, 10);
});

test('solver εeff,odd/even agree with C/C₀ ratios for a symmetric pair', () => {
  const p: Params = { ...DEFAULT_PARAMS, topology: 'microstrip', diff: true, ...topologyDefaults('microstrip', true) };
  const r = compute(p, [2, 3]).fine;
  const [c11, c12] = r.C, [v11, v12] = r.C0;
  // (the mesh is mirror-symmetric only to ~1e-8, so compare relatively)
  expect(rel(r.eeffOdd!, (c11 - c12) / (v11 - v12))).toBeLessThan(1e-6);
  expect(rel(r.eeffEven!, (c11 + c12) / (v11 + v12))).toBeLessThan(1e-6);
}, 30000);

test('target search and sensitivity survive invalid geometry', () => {
  // narrow-side reference with etch: the bases already overlap at s = 0.05
  const p: Params = {
    ...DEFAULT_PARAMS, topology: 'microstrip', diff: true, ...topologyDefaults('microstrip', true),
    widthRef: 'narrow', etchMode: 'delta', etchDelta: 0.03, s: 0.05,
  };
  expect(() => compute(p, [1, 2])).toThrow();
  const r = solveTarget(p, 's', 'zdiff', 100);
  expect(r.ok).toBe(false);
  expect(r.message).toBeTruthy();
  // a forward/backward step that would make the conductors touch falls back to a one-sided difference
  const near = { ...p, s: 0.0612 };
  const sens = sensitivity(near, 's', 'zdiff', [1, 2]);
  expect(isFinite(sens.dzdx)).toBe(true);
  expect(sens.dzdx).toBeGreaterThan(0);
}, 60000);

test('embedded: the dielectric around the trace follows the side it was etched on', () => {
  const base: Params = { ...DEFAULT_PARAMS, topology: 'embedded', diff: false, ...topologyDefaults('embedded', false), er1: 3.5, er2: 4.5 };
  const lower = buildStructure({ ...base, traceOn: 'lower' });
  const upper = buildStructure({ ...base, traceOn: 'upper' });
  // etched on the substrate: the cover (εr₂) surrounds the trace, base at the bottom
  expect(lower.layers[0].y1).toBeCloseTo(base.h1, 12);
  expect(lower.traces[0].wb).toBeGreaterThan(lower.traces[0].wt);
  // etched on the cover's underside: the substrate (εr₁) surrounds it, base on top
  expect(upper.layers[0].y1).toBeCloseTo(base.h1 + base.t, 12);
  expect(upper.traces[0].wt).toBeGreaterThan(upper.traces[0].wb);
  const zl = compute({ ...base, traceOn: 'lower' }, [2, 3]).best.z0;
  const zu = compute({ ...base, traceOn: 'upper' }, [2, 3]).best.z0;
  expect(zu).toBeGreaterThan(zl); // lower εr around the flanks → higher impedance
}, 30000);
