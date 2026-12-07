import { describe, test, expect } from 'vitest';
import { DEFAULT_PARAMS } from '../src/app/defaults';
import { sanitize } from '../src/app/paramDefs';
import { compute, computeHatched } from '../src/core/compute';
import { hatchSpec, hatchFill, hatchCopper, hatchCorrection, hatchGrid, hatchParts, solveHatchPart, combineHatch, cellLength } from '../src/core/hatch';
import { hatchedPlanes, hatchLabel, buildStructure } from '../src/core/structure';
import { solveTarget } from '../src/core/batch';
import { condModel } from '../src/channel/loss';
import { traceSummary } from '../src/suite/summaries';
import { hatchCut, cellSpan } from '../src/core/hatchField';
import type { Params } from '../src/core/types';

const P = (o: Partial<Params> = {}): Params => ({ ...DEFAULT_PARAMS, mask: false, hatch: 'bottom', ...o });

describe('hatch: geometry and parameters', () => {
  test('which planes are hatched', () => {
    expect(hatchSpec({ ...DEFAULT_PARAMS })).toBeNull();
    expect(hatchSpec(P({ hatchBar: 0.6, hatchPitch: 0.6 }))).toBeNull(); // no openings: solid
    // a single plane: every setting means that plane
    expect(hatchedPlanes(P({ hatch: 'both' }))).toEqual({ bottom: true, top: false });
    expect(hatchedPlanes(P({ topology: 'stripline', hatch: 'top' }))).toEqual({ bottom: false, top: true });
    expect(hatchedPlanes(P({ topology: 'broadside', hatch: 'both' }))).toEqual({ bottom: true, top: true });
    expect(hatchLabel(P({ hatchAngle: 90 }))).toBe('gehacht 90°');
    expect(hatchLabel(P({ topology: 'stripline', hatch: 'both' }))).toBe('beide gehacht 45°');
    expect(hatchLabel({ ...DEFAULT_PARAMS })).toBeNull();
  });

  test('pattern and copper share', () => {
    const h = { angle: 90, pitch: 1, bar: 0.2, offset: 0 } as const;
    expect(hatchCopper(h, 0, 0.5)).toBe(true); // on a bar along the line
    expect(hatchCopper(h, 0.5, 0)).toBe(true); // on a bar across
    expect(hatchCopper(h, 0.5, 0.5)).toBe(false); // in an opening
    const d = { ...h, angle: 45 } as const;
    expect(hatchCopper(d, 0, 0)).toBe(true); // a crossing
    expect(hatchCopper(d, Math.SQRT1_2, 0)).toBe(false); // between two crossings
    expect(hatchFill(1, 0.2)).toBeCloseTo(1 - 0.64, 12);
    expect(cellLength(h)).toBe(0.5);
    expect(cellLength(d)).toBeCloseTo(Math.SQRT1_2, 12);
  });

  test('old parameter sets get solid planes', () => {
    const p = { ...DEFAULT_PARAMS } as Partial<Params>;
    for (const k of ['hatch', 'hatchAngle', 'hatchPitch', 'hatchBar', 'hatchOffset', 'hatchBackH', 'hatchBackEr', 'hatchBackGnd'] as const) delete p[k];
    sanitize(p as Params);
    expect(p.hatch).toBe('off');
    expect(p.hatchAngle).toBe(45);
    expect(p.hatchPitch).toBe(DEFAULT_PARAMS.hatchPitch);
    expect(p.hatchBackGnd).toBe(false);
    const q = { ...DEFAULT_PARAMS, hatch: 'diagonal', hatchAngle: 30 } as unknown as Params;
    sanitize(q);
    expect(q.hatch).toBe('off');
    expect(q.hatchAngle).toBe(45);
  });

  test('no slivers: trace edges near a line of the pattern move onto it', () => {
    for (const w of [0.41, 0.4116, 0.4123]) {
      const g = hatchGrid(P({ w }), 'fine', 'M');
      const dx = g.x.slice(1).map((v, i) => v - g.x[i]);
      expect(Math.min(...dx)).toBeGreaterThan(0.2 * g.snap!);
    }
  });
});

describe('hatch: unit cell', () => {
  const solid = compute(P(), [2, 3]);
  const h45 = hatchCorrection(P(), 'live');
  const r45 = computeHatched(P(), [2, 3], 'live');

  test('openings raise Z and L, lower C; the magnetic field leaks more (K < 1)', () => {
    const b = r45.best, s = solid.best;
    expect(b.z0 / s.z0).toBeGreaterThan(1.08);
    expect(b.z0 / s.z0).toBeLessThan(1.25);
    expect(b.L[0] / s.L[0]).toBeGreaterThan(1.05);
    expect(b.C[0] / s.C[0]).toBeLessThan(0.98);
    expect(b.eeff).toBeGreaterThan(s.eeff); // more of the electric field in the dielectric behind the plane
    expect(h45.K[0]).toBeGreaterThan(0.8);
    expect(h45.K[0]).toBeLessThan(0.97);
    expect(r45.hatch!.solid.z0).toBeCloseTo(s.z0, 10);
  });

  test('45° in parts: the two bar widths of the lattice blend to the bar asked for', () => {
    expect(hatchParts(P())).toEqual(['M', 'Mh', 'M9', 'E', 'E0']);
    expect(hatchParts(P({ hatchAngle: 90 }))).toEqual(['M', 'E', 'E0']);
    const m = solveHatchPart(P(), 'M'), mh = solveHatchPart(P(), 'Mh');
    expect(m.w! + mh.w!).toBeCloseTo(1, 12);
    expect(combineHatch(Object.values(h45.raw)).K[0]).toBeCloseTo(h45.K[0], 12);
  });

  test('loss: current crowds into the bars', () => {
    expect(h45.loss.planeSe).toBeGreaterThan(1.3);
    expect(h45.loss.planeSe).toBeLessThan(2.5);
    expect(Math.abs(h45.loss.traceSe - 1)).toBeLessThan(0.1);
    // the channel's conductor model: the plane share grows
    const a = condModel(P(), [2, 3]), c = condModel(P(), [2, 3], h45.loss);
    expect(c.dLdn / a.dLdn).toBeGreaterThan(1.05);
    expect(c.dLdn / a.dLdn).toBeLessThan(h45.loss.planeSe);
  });

  test('small openings: close to the solid plane', () => {
    const p = P({ hatchAngle: 90, hatchBar: 0.55 });
    const r = computeHatched(p, [2, 3], 'live');
    const dz = r.best.z0 / solid.best.z0 - 1;
    expect(dz).toBeGreaterThan(0);
    expect(dz).toBeLessThan(0.02);
  });

  test('smooth in the parameters (no steps from the grid)', () => {
    // the 45° bars are staircases on the grid: without the blend Z would stay put, then jump
    const z = [0.2, 0.21, 0.22, 0.23, 0.24].map((b) => computeHatched(P({ hatchBar: b }), [2, 3], 'live').best.z0);
    const d = z.slice(1).map((v, i) => v - z[i]);
    for (const x of d) {
      expect(x).toBeLessThan(-0.2);
      expect(x).toBeGreaterThan(-0.6);
    }
    for (let i = 1; i < d.length; i++) expect(d[i] / d[i - 1]).toBeGreaterThan(0.6);
  });

  test('a differential pair over a 90° hatch', () => {
    const p = P({ diff: true, hatchAngle: 90 });
    const r = computeHatched(p, [2, 3], 'live');
    const s = compute(p, [2, 3]).best;
    expect(r.best.zdiff! / s.zdiff!).toBeGreaterThan(1.02);
    expect(r.best.zdiff! / s.zdiff!).toBeLessThan(1.2);
    expect(r.best.eeffOdd).toBeGreaterThan(s.eeffOdd!);
    expect(traceSummary(r, 'k', true).zSolid).toBeCloseTo(s.zdiff!, 8);
  });
});

describe('hatch: target search', () => {
  test('width for 50 Ω over a 90° hatch, rechecked with the precise cell', () => {
    const p = P({ hatchAngle: 90 });
    const r = solveTarget(p, 'w', 'z0', 50, undefined, [2, 3]);
    expect(r.ok).toBe(true);
    const chk = computeHatched({ ...p, w: r.value }, [2, 3], 'fine').best.z0;
    expect(Math.abs(chk - 50)).toBeLessThan(0.05);
  }, 60_000);
});

describe('hatch: report and table', () => {
  test('CSV and report name the hatch and give Z over solid planes', async () => {
    const { profilesCSV } = await import('../src/suite/project');
    const { presetStackup } = await import('../src/suite/stackup');
    const { reportHTML } = await import('../src/suite/report');
    const stack = presetStackup('8l');
    const params = P({ hatchAngle: 90 });
    const profile = { id: 't1', name: 'Flex', params, target: 50, targetDiff: 100, link: null, overrides: [] };
    const result = { key: 'k', precise: true, diff: false, z0: 58.5, eeff: 3.2, relErr: 1e-3, zSolid: 53.02 };
    const csv = profilesCSV({ stack, traces: [{ profile, params, layer: '–', refs: 'L2', result }], vias: [], unit: { label: 'mm', toUnit: (v) => v } });
    const rows = csv.split('\r\n');
    const head = rows[1].split(';'), row = rows[2].split(';');
    expect(row[head.indexOf('Bezugsfläche')]).toBe('gehacht 90°');
    expect(row[head.indexOf('Raster P [mm]')]).toBe('0,6');
    expect(row[head.indexOf('Steg B [mm]')]).toBe('0,15');
    expect(row[head.indexOf('Z massiv [Ω]')]).toBe('53,02');
    const m = {
      name: 'x', shared: stack, vias: [], xtalks: [], channels: [],
      traces: [{ profile, params, layer: '–', refs: 'L2', result, key: 'k' }],
    } as unknown as Parameters<typeof reportHTML>[0];
    const html = reportHTML(m, { unit: 'mm', date: new Date(2026, 11, 7), pending: false });
    expect(html).toContain('gehacht 90°, P 0.6 / B 0.15');
    expect(html).toContain('massiv 53.02');
  });
});

describe('hatch: channel model', () => {
  test('a hatched trace in a channel: line figures and losses from the cell', async () => {
    const { traceModelOf } = await import('../src/channel/traceModel');
    const p = P({ hatchAngle: 90 });
    const m = traceModelOf(p, [2, 3], 'k');
    const s = compute(p, [2, 3]).best;
    expect(m.z0 / s.z0).toBeGreaterThan(1.05);
    expect(m.zSolid).toBeCloseTo(s.z0, 8);
    expect(m.cond!.dLdn / condModel(p, [2, 3]).dLdn).toBeGreaterThan(1.05);
  });
});

describe('hatch: field picture (cut through the cell)', () => {
  const p = P({ hatchAngle: 90 });
  const hs = hatchSpec(p)!;
  const e = solveHatchPart(p, 'E', 'live', { field: true });
  const f = e.field!;
  const Lc = cellSpan(f);

  test('only on request, and the correction does not change', () => {
    expect(solveHatchPart(p, 'E', 'live').field).toBeUndefined();
    expect(Lc).toBeCloseTo(cellLength(hs), 12);
    expect(f.u[0].length).toBe(f.x.length * f.y.length * f.z.length);
    expect(f.kind.length).toBe((f.x.length - 1) * (f.y.length - 1) * (f.z.length - 1));
  });

  test('the cut shows the bars it passes through', () => {
    for (const zf of [0, 0.5, 1]) {
      const c = hatchCut(f, zf * Lc);
      expect(c.cutZ).toBeCloseTo(zf * Lc, 12);
      const nx = f.x.length;
      // the plane's layer of cells, half way between bottom and top of the copper
      const j = f.y.findIndex((y, i) => i + 1 < f.y.length && (y + f.y[i + 1]) / 2 > -hs.tp && (y + f.y[i + 1]) / 2 < 0);
      const k = Math.min(f.z.length - 2, f.z.findIndex((_, i) => i + 1 < f.z.length && f.z[i + 1] > zf * Lc - 1e-12));
      const zc = (f.z[k] + f.z[k + 1]) / 2;
      for (let i = 0; i < nx - 1; i++) {
        const xc = (f.x[i] + f.x[i + 1]) / 2;
        const t = 2 * (j * (nx - 1) + i);
        expect(c.solidTri![t] === 255).toBe(hatchCopper(hs, xc, zc));
      }
    }
  });

  test('potentials, the field along the line and the field behind the plane', () => {
    const at = (c: ReturnType<typeof hatchCut>, x: number, y: number) => {
      let best = 0, d = Infinity;
      for (let n = 0; n < c.xy.length / 2; n++) {
        const dd = Math.hypot(c.xy[2 * n] - x, c.xy[2 * n + 1] - y);
        if (dd < d) (d = dd), (best = n);
      }
      return c.phi[0][best];
    };
    const tr = buildStructure(p).traces[0];
    const z0 = hatchCut(f, 0), z1 = hatchCut(f, Lc), zm = hatchCut(f, Lc / 2);
    expect(at(zm, tr.cx, tr.yb + tr.t / 2)).toBeCloseTo(1, 6);
    // on the mirror planes there is no field along the line
    expect(Math.max(...z0.ezTri![0].map(Math.abs))).toBe(0);
    expect(Math.max(...z1.ezTri![0].map(Math.abs))).toBe(0);
    expect(Math.max(...zm.ezTri![0].map(Math.abs))).toBeGreaterThan(0.1);
    // the cut moves smoothly
    const a = hatchCut(f, 0.4 * Lc), b = hatchCut(f, 0.41 * Lc);
    let dmax = 0;
    for (let n = 0; n < a.phi[0].length; n++) dmax = Math.max(dmax, Math.abs(a.phi[0][n] - b.phi[0][n]));
    expect(dmax).toBeLessThan(0.02);
    // through the opening the field reaches behind the plane; z = 0 is a cross bar (90°), z = Lc an opening
    const behind = (c: ReturnType<typeof hatchCut>) => Math.max(...c.phi[0].filter((_, n) => c.xy[2 * n + 1] < -hs.tp - 0.02));
    expect(behind(z1)).toBeGreaterThan(2 * behind(z0));
    expect(behind(z1)).toBeGreaterThan(0.01);
  });

  test('a pair: the modes of the 2D picture', () => {
    const q = P({ diff: true, hatchAngle: 90 });
    const c = hatchCut(solveHatchPart(q, 'E', 'live', { field: true }).field!, 0.2);
    expect(c.modeNames).toEqual(['Differenziell (odd)', 'Gleichtakt (even)', 'Nur Leiter 1']);
    expect(Math.min(...c.phi[0])).toBeCloseTo(-0.5, 5);
    expect(Math.max(...c.phi[0])).toBeCloseTo(0.5, 5);
  });
});
