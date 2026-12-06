import { describe, test, expect } from 'vitest';
import { solveGrid, computeField3D, CELL_DIEL, CELL_SIG, CELL_GND, type Field3D } from '../src/via/field3d';
import { gndPositions, connection, blockedGnd, checkLayout } from '../src/via/slices';
import { buildViaGeom } from '../src/via/geometry';
import { compute } from '../src/core/compute';
import { DEFAULT_PARAMS } from '../src/app/defaults';
import { quickStackup, DEFAULT_QUICK, layerZ } from '../src/suite/stackup';
import { DEFAULT_VIA } from '../src/via/defaults';
import { sanitizeVia } from '../src/via/store';
import type { ViaParams } from '../src/via/types';

const st = quickStackup(DEFAULT_QUICK);
const via = (x: Partial<ViaParams> = {}) => sanitizeVia({ ...DEFAULT_VIA, ...x }, st);

/** Potential at the node nearest to (x, y, z). */
function phiAt(f: Field3D, x: number, y: number, z: number): number {
  const near = (a: Float64Array, v: number) => a.reduce((b, c, i) => (Math.abs(c - v) < Math.abs(a[b] - v) ? i : b), 0);
  const i = near(f.x, x), j = near(f.y, y), k = near(f.z, z);
  return f.phi[(k * f.y.length + j) * f.x.length + i];
}

describe('3D field solver (finite integration)', () => {
  test('a parallel-plate capacitor comes out exactly', () => {
    const s = solveGrid([0, 0.5, 1], [0, 0.25, 0.5, 1], [-0.1, 0, 0.05, 0.1, 0.2, 0.3], (_x, _y, z) => (z < 0 ? [CELL_GND, 1] : z > 0.2 ? [CELL_SIG, 1] : [CELL_DIEL, 4]), { energy: true, tol: 1e-12 });
    const exact = (8.8541878128e-12 * 4 * 1e-6) / 0.2e-3;
    expect(Math.abs(s.C! / exact - 1)).toBeLessThan(1e-9);
  });

  test('a stripline through the box matches the 2D field solver, converging with the grid', () => {
    const w = 0.2, t = 0.035, h1 = 0.2, h2 = 0.25, er = 4;
    const r = compute({ ...DEFAULT_PARAMS, etchMode: 'delta', etchDelta: 0, mask: false, symmetric: false, topology: 'stripline', diff: false, w, t, h1, h2, er1: er, er2: er }, [3, 4]);
    const Cref = Math.sqrt(er) / (299792458 * r.best.z0);
    const H = h1 + t + h2;
    const errs: number[] = [];
    for (const hf of [0.02, 0.01]) {
      const ys = new Set<number>([-2.5, 2.5, -w / 2, w / 2, 0]);
      for (let v = -w / 2 - 6 * hf; v <= w / 2 + 6 * hf + 1e-9; v += hf) ys.add(+v.toFixed(6));
      let v = w / 2 + 6 * hf, step = hf;
      while (v < 2.5) {
        step *= 1.25;
        v += step;
        if (v < 2.5) ys.add(v).add(-v);
      }
      const z = new Set<number>([0, h1, h1 + t, H]);
      for (let q = -0.04; q <= H + 0.04 + 1e-9; q += hf) z.add(+q.toFixed(6));
      const sol = solveGrid([0, 0.1, 0.2, 0.3], [...ys].sort((a, b) => a - b), [...z].sort((a, b) => a - b), (_x, y, zc) => {
        if (zc < 0 || zc > H) return [CELL_GND, 1];
        if (zc > h1 && zc < h1 + t && Math.abs(y) < w / 2) return [CELL_SIG, 1];
        return [CELL_DIEL, er];
      }, { energy: true, tol: 1e-9 });
      errs.push(Math.abs(sol.C! / 0.3e-3 / Cref - 1));
    }
    expect(errs[1]).toBeLessThan(0.01);
    expect(errs[1]).toBeLessThan(errs[0]);
  });
});

describe('field of the via with its connection', () => {
  test('the traces make the field one-sided: strong under the entry trace, none at the same place on the other side', () => {
    const p = via();
    const f = computeField3D(st, p);
    expect(f.axis).toBe('x');
    expect(f.omitted).toBe(0);
    for (const v of f.phi) expect(v).toBeGreaterThanOrEqual(-1e-6), expect(v).toBeLessThanOrEqual(1 + 1e-6);
    const z = layerZ(st);
    // halfway between L1 (entry trace, to −x) and the plane L2, far from the via
    const zMid = (z.cuBot[0] + z.cuTop[1]) / 2;
    const xFar = f.half * 0.8;
    const left = phiAt(f, -xFar, 0, zMid), right = phiAt(f, xFar, 0, zMid);
    expect(left).toBeGreaterThan(0.35);
    expect(left).toBeLessThan(0.65);
    expect(right).toBeLessThan(0.05);
    // on the exit layer L3 it is the other way round
    const g = buildViaGeom(st, p);
    expect(g.upper.layer).toBe(0);
    const zL3 = (z.cuTop[2] + z.cuBot[2]) / 2;
    expect(phiAt(f, xFar, 0, zL3)).toBeCloseTo(1, 6);
    expect(phiAt(f, -xFar, 0, zL3)).toBeLessThan(0.05);
  });

  test('a pair in odd mode is antisymmetric', () => {
    const p = via({ diff: true, gnd: 2, gndDist: 0.8 });
    const f = computeField3D(st, p);
    expect(f.axis).toBe('y');
    expect(f.cut).toBeCloseTo(-p.pitch / 2, 9);
    const z = layerZ(st);
    const zs = [(z.cuBot[0] + z.cuTop[1]) / 2, (z.cuTop[2] + z.cuBot[2]) / 2, z.H / 2];
    let worst = 0;
    for (const zz of zs)
      for (const xx of [0.1, 0.3, 0.7, 1.1])
        for (const yy of [-0.8, -0.2, 0, 0.4, 0.9]) {
          const a = phiAt(f, xx, yy, zz), b = phiAt(f, -xx, yy, zz);
          worst = Math.max(worst, Math.abs(a + b));
        }
    expect(worst).toBeLessThan(2e-3);
    expect(phiAt(f, 0, 0.5, zs[0])).toBeCloseTo(0, 3);
  });

  test('back-drilling takes the barrel out below the exit layer', () => {
    const f = computeField3D(st, via({ bdBot: true }));
    const g = buildViaGeom(st, via({ bdBot: true }));
    expect(g.z1).toBeLessThan(g.H);
    const below = (g.z1 + g.H) / 2;
    expect(Math.abs(phiAt(f, 0, 0, below))).toBeLessThan(0.9);
  });
});

describe('return vias leave room for the traces', () => {
  test.each([1, 2, 3, 4, 6, 8])('single via with %i return vias', (n) => {
    const p = via({ gnd: n });
    expect(blockedGnd(p, connection(p).lanes).some(Boolean)).toBe(false);
  });

  test.each([1, 2, 3, 4, 6, 8])('pair with %i return vias', (n) => {
    const p = via({ diff: true, gnd: n, gndDist: 0.8 });
    expect(blockedGnd(p, connection(p).lanes).some(Boolean)).toBe(false);
  });

  test('patterns that leave room stay where they were (pair: starting on the axis)', () => {
    const p2 = gndPositions(via({ diff: true, gnd: 2, gndDist: 0.8 }));
    expect(p2[0][0]).toBeCloseTo(0.5 + 0.8, 9);
    expect(p2[0][1]).toBeCloseTo(0, 9);
  });

  test('a trace through a return via is reported', () => {
    const p = via({ gnd: 8, gndDist: 0.6, traceW: 0.4 });
    expect(checkLayout(p, buildViaGeom(st, p)).some((w) => w.includes('Leiterbahn der Anbindung'))).toBe(true);
    expect(computeField3D(st, p).omitted).toBeGreaterThan(0);
  });
});
