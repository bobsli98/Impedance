import { test, expect } from 'vitest';
import { solveTarget, sensitivity } from '../src/core/batch';
import { compute } from '../src/core/compute';
import { estimate } from '../src/core/analytic';
import { buildStructure, trapWidths } from '../src/core/structure';
import { DEFAULT_PARAMS, topologyDefaults } from '../src/app/defaults';
import { toUnit, fromUnit, fmt } from '../src/app/units';
import type { Params, Topology } from '../src/core/types';

test('target solver reaches 50 Ω and 100 Ω', () => {
  const p: Params = { ...DEFAULT_PARAMS, topology: 'microstrip' };
  const r = solveTarget(p, 'w', 'z0', 50);
  expect(r.ok).toBe(true);
  const check = compute({ ...p, w: r.value }, [3, 4]).best.z0;
  expect(Math.abs(check - 50)).toBeLessThan(0.01);
  const pd: Params = { ...DEFAULT_PARAMS, topology: 'stripline', diff: true, ...topologyDefaults('stripline', true) };
  const rd = solveTarget(pd, 's', 'zdiff', 100);
  expect(rd.ok).toBe(true);
  expect(Math.abs(compute({ ...pd, s: rd.value }, [3, 4]).best.zdiff! - 100)).toBeLessThan(0.02);
}, 60000);

test('sensitivity has the expected sign', () => {
  const p: Params = { ...DEFAULT_PARAMS, topology: 'microstrip' };
  expect(sensitivity(p, 'w', 'z0', [2, 3]).dzdx).toBeLessThan(0);
  expect(sensitivity(p, 'h1', 'z0', [2, 3]).dzdx).toBeGreaterThan(0);
  expect(sensitivity(p, 'er1', 'z0', [2, 3]).dzdx).toBeLessThan(0);
}, 60000);

test('every topology/variant builds, solves and has a formula estimate', () => {
  const topos: Topology[] = ['microstrip', 'embedded', 'stripline', 'broadside'];
  for (const topology of topos)
    for (const diff of [false, true]) {
      if (topology === 'broadside' && !diff) continue;
      for (const etchMode of ['none', 'delta', 'angle', 'factor'] as const)
        for (const widthRef of ['base', 'mid', 'narrow'] as const) {
          const p: Params = { ...DEFAULT_PARAMS, topology, diff, ...topologyDefaults(topology, diff), etchMode, widthRef };
          const r = compute(p, [1]);
          const z = r.best.nCond === 2 ? r.best.zdiff! : r.best.z0;
          expect(Number.isFinite(z)).toBe(true);
          expect(estimate(p).length).toBeGreaterThan(0);
        }
    }
}, 120000);

test('trapezoid width conventions', () => {
  const p: Params = { ...DEFAULT_PARAMS, t: 0.035, etchMode: 'angle', etchAngle: 45, w: 0.3 };
  expect(trapWidths({ ...p, widthRef: 'base' }, 0.3)).toEqual({ base: 0.3, narrow: expect.closeTo(0.23, 9) });
  expect(trapWidths({ ...p, widthRef: 'narrow' }, 0.3).base).toBeCloseTo(0.37, 9);
  const m = trapWidths({ ...p, widthRef: 'mid' }, 0.3);
  expect((m.base + m.narrow) / 2).toBeCloseTo(0.3, 9);
  // spacing is measured at the reference side
  const st = buildStructure({ ...p, diff: true, s: 0.2, widthRef: 'narrow', topology: 'stripline' });
  const [a, b] = st.traces;
  const gapNarrow = b.cx - b.wt / 2 - (a.cx + a.wt / 2);
  expect(gapNarrow).toBeCloseTo(0.2, 9);
});

test('broadside overlap does not break the mesh', () => {
  for (const offset of [0, 0.0001, 0.02, 0.15, 0.5]) {
    const p: Params = { ...DEFAULT_PARAMS, topology: 'broadside', diff: true, offset };
    const r = compute(p, [2]);
    expect(Number.isFinite(r.best.zdiff!)).toBe(true);
  }
});

test('units', () => {
  expect(toUnit(0.0254, 'mil')).toBeCloseTo(1, 12);
  expect(fromUnit(35, 'um')).toBeCloseTo(0.035, 12);
  expect(fmt(50.0049, 5, true)).toBe('50.005');
  expect(fmt(6.0001, 4, true)).toBe('6.000');
  expect(fmt(0.1200, 4)).toBe('0.12');
});
