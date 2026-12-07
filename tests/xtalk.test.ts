import { describe, test, expect } from 'vitest';
import { solveX } from '../src/xtalk/solve';
import { DEFAULT_X, sanitizeX, buildXStructure, layoutOf, geomKey, victimOf } from '../src/xtalk/geometry';
import { modal, setupLines, simulate, spectrum, figures, coupling, analyse, EDGE_10_90 } from '../src/xtalk/mtl';
import { findSpacing, metricOf, spacingKey } from '../src/xtalk/search';
import { compute } from '../src/core/compute';
import type { XParams } from '../src/xtalk/types';
import { presetStackup } from '../src/suite/stackup';
import { sanitizeProject, profilesCSV, xtalkKey, xtalkAutoName, type XtalkProfile, type Project } from '../src/suite/project';
import { reportModel, xtalkEffective, xtalkRow, isUntouched, inReport } from '../src/suite/reportData';
import { reportHTML } from '../src/suite/report';
import { xtalkSummary } from '../src/suite/summaries';

const X = (patch: Partial<XParams>): XParams => sanitizeX({ ...DEFAULT_X, mask: false, etchDelta: 0, ...patch });
const strip = X({ topology: 'stripline', w: 0.2, gap: 0.2, h1: 0.2, h2: 0.2 });
const micro = X({ topology: 'microstrip', w: 0.3, gap: 0.3, h1: 0.18 });

describe('crosstalk cross-section', () => {
  test('conductors: aggressor, victim, second aggressor; guards are grounded', () => {
    const p = X({ diff: true, vicSame: true, both: true, guard: true, gap: 0.5, wg: 0.1 });
    const { st, layout, groups } = buildXStructure(p);
    expect(layout.conds.map((c) => c.role + c.sign)).toEqual(['a1', 'a-1', 'v1', 'v-1', 'a21', 'a2-1']);
    expect(st.nCond).toBe(6);
    expect(st.traces.filter((t) => t.ground)).toHaveLength(2);
    expect(st.traces.filter((t) => t.ground).every((t) => t.cond === 0)).toBe(true);
    // centred, the victim in the middle
    const v = groups.find((g) => g.role === 'v')!;
    expect((v.x0 + v.x1) / 2).toBeCloseTo(0, 9);
    // the spacing is measured between the nominal edges
    const a = groups.find((g) => g.role === 'a')!;
    expect(v.x0 - a.x1).toBeCloseTo(0.5, 9);
  });

  test('a guard that does not fit is refused', () => {
    expect(() => buildXStructure(X({ guard: true, gap: 0.1, wg: 0.15 }))).toThrow(/Guard/);
  });

  test('neighbouring layer: aggressor below, victim above, laterally offset', () => {
    const p = X({ topology: 'broadside', w: 0.15, h1: 0.2, hs: 0.2, h2: 0.2, offset: 0.3 });
    const { st, layout } = buildXStructure(p);
    expect(layout.stacked).toBe(true);
    const [a, v] = st.traces;
    expect(v.yb).toBeGreaterThan(a.yb + a.t);
    expect(v.cx - a.cx).toBeCloseTo(0.3, 9);
    // both and guard do not apply between layers
    expect(layoutOf({ ...p, both: true, guard: true }).conds).toHaveLength(2);
  });

  test('the field-solution key ignores signal settings and unused parts', () => {
    const k = geomKey(micro);
    expect(geomKey({ ...micro, len: 200, rise: 30, term: 'series' })).toBe(k);
    expect(geomKey({ ...micro, wg: 0.4 })).toBe(k); // no guard
    expect(geomKey({ ...micro, offset: 1 })).toBe(k); // same layer
    expect(geomKey({ ...micro, gap: 0.31 })).not.toBe(k);
    // a victim "like the aggressor" is the same cross-section as one entered explicitly
    expect(geomKey({ ...micro, vicSame: true, wv: 9 })).toBe(geomKey({ ...micro, vicSame: false, vicDiff: false, wv: micro.w }));
    expect(victimOf({ ...micro, diff: true, vicSame: true })).toEqual({ diff: true, w: micro.w, s: micro.s });
  });

  test('sanitizing: ranges, enums, the mask between the lines', () => {
    const p = sanitizeX({ gap: -1, len: 1e9, term: 'nonsense', topology: 'coax', c1: 0.03, c3: 0.5 });
    expect(p.gap).toBeGreaterThan(0);
    expect(p.len).toBe(5000);
    expect(p.term).toBe('matched');
    expect(p.topology).toBe(DEFAULT_X.topology);
    expect(p.c3).toBe(0.03);
  });

  test('two single lines give the same odd/even impedances as the trace tool’s pair', () => {
    for (const p of [strip, micro]) {
      const r = solveX(p, [3, 4]);
      const m = modal(r.C, r.Cv, 2);
      const zOdd = m.Zc[0] - m.Zc[1], zEven = m.Zc[0] + m.Zc[1];
      const t = compute({ ...p, diff: true, s: p.gap }, [3, 4]).best;
      expect(Math.abs(zOdd / t.zodd! - 1)).toBeLessThan(2e-3);
      expect(Math.abs(zEven / t.zeven! - 1)).toBeLessThan(2e-3);
      // Maxwell capacitance matrix: symmetric, negative coupling
      expect(r.C[1]).toBeCloseTo(r.C[2], 18);
      expect(r.C[1]).toBeLessThan(0);
    }
  }, 60000);
});

describe('coupled lines (MTL)', () => {
  const rs = solveX(strip, [3, 4]);
  const rm = solveX(micro, [3, 4]);

  test('homogeneous stripline: NEXT saturates at Kb, practically no FEXT', () => {
    const m = modal(rs.C, rs.Cv, 2);
    const s = setupLines(m, rs.layout, strip);
    const c = coupling(m, s);
    const w = simulate(m, s, 50, 100);
    const f = figures(m, s, w, 50, 100);
    expect(f.lsat).toBeLessThan(50);
    expect(Math.abs(f.next / c.kb - 1)).toBeLessThan(0.02);
    expect(f.fext).toBeLessThan(0.02 * f.next);
    // the aggressor arrives undistorted and matched at the far end
    expect(w.aFar[w.count - 1]).toBeCloseTo(1, 2);
    expect(w.aNear[w.count - 1]).toBeCloseTo(1, 2);
    // the NEXT plateau lasts twice the delay
    const half = f.next / 2;
    let t0 = -1, t1 = -1;
    w.vNear.forEach((v, i) => {
      if (Math.abs(v) >= half) {
        if (t0 < 0) t0 = i;
        t1 = i;
      }
    });
    expect(((t1 - t0) * w.dt) / (2 * f.td)).toBeGreaterThan(0.95);
    expect(((t1 - t0) * w.dt) / (2 * f.td)).toBeLessThan(1.05);
  });

  test('short lines do not reach Kb: NEXT grows with the length', () => {
    const a = analyse(rs.C, rs.Cv, rs.layout, { ...strip, len: 2 }).fig;
    const b = analyse(rs.C, rs.Cv, rs.layout, { ...strip, len: 5 }).fig;
    expect(a.next).toBeLessThan(b.next);
    expect(b.next).toBeLessThan(b.coupling.kb);
  });

  test('microstrip: negative FEXT proportional to Kf·ℓ/t_r', () => {
    for (const len of [20, 50, 100]) {
      const f = analyse(rm.C, rm.Cv, rm.layout, { ...micro, len }).fig;
      expect(f.fextSigned).toBeLessThan(0);
      // steepest slope of the cosine edge: π/2 per edge duration
      const est = (Math.abs(f.coupling.kf) * len * (Math.PI / 2)) / (micro.rise / EDGE_10_90);
      expect(Math.abs(f.fext / est - 1)).toBeLessThan(0.08);
    }
  });

  test('frequency domain: NEXT peaks at 2·Kb, low-frequency FEXT ≈ Kf·ℓ·ω', () => {
    const m = modal(rs.C, rs.Cv, 2);
    const s = setupLines(m, rs.layout, strip);
    const sp = spectrum(m, s, 50, 20);
    expect(Math.abs(Math.max(...sp.next) / (2 * coupling(m, s).kb) - 1)).toBeLessThan(0.02);
    const mm = modal(rm.C, rm.Cv, 2);
    const sm = setupLines(mm, rm.layout, micro);
    const spm = spectrum(mm, sm, 50, 20);
    const i = 10;
    const est = Math.abs(coupling(mm, sm).kf) * 50 * 2 * Math.PI * spm.f[i] * 1e-3;
    expect(Math.abs(spm.fext[i] / est - 1)).toBeLessThan(0.05);
    expect(spm.thru[i]).toBeGreaterThan(0.99);
  });

  test('an open victim end doubles FEXT', () => {
    const a = analyse(rm.C, rm.Cv, rm.layout, micro).fig;
    const z = a.zA;
    const open = analyse(rm.C, rm.Cv, rm.layout, { ...micro, term: 'custom', rSrc: z, rLoad: z, rNear: z, rFar: 1e6 }).fig;
    expect(open.fext / a.fext).toBeGreaterThan(1.9);
    expect(open.fext / a.fext).toBeLessThan(2.1);
    // series termination: the aggressor is open as well; its reflection couples
    // backwards onto the victim's far end and takes back part of the doubling
    const ser = analyse(rm.C, rm.Cv, rm.layout, { ...micro, term: 'series' }).fig;
    expect(ser.fext).toBeGreaterThan(a.fext);
    expect(ser.fext).toBeLessThan(open.fext);
  });

  test('more spacing, a guard or a second aggressor change crosstalk as expected', () => {
    const at = (p: XParams) => {
      const r = solveX(p, [2, 3]);
      return analyse(r.C, r.Cv, r.layout, p).fig;
    };
    const d1 = at({ ...strip, gap: 0.2 }), d2 = at({ ...strip, gap: 0.4 }), d3 = at({ ...strip, gap: 0.8 });
    expect(d2.next).toBeLessThan(d1.next);
    expect(d3.next).toBeLessThan(d2.next);
    const g = at({ ...strip, gap: 0.4, guard: true, wg: 0.1 });
    expect(g.next).toBeLessThan(0.5 * d2.next);
    const both = at({ ...strip, gap: 0.4, both: true });
    expect(both.next / d2.next).toBeGreaterThan(1.8);
    expect(both.next / d2.next).toBeLessThan(2.1);
  }, 60000);

  test('a second aggressor adds up for every combination of single lines and pairs', () => {
    const at = (p: XParams) => {
      const r = solveX(p, [2, 3]);
      return analyse(r.C, r.Cv, r.layout, p).fig.next;
    };
    const base = { ...strip, w: 0.12, s: 0.15, gap: 0.3, len: 100 };
    for (const [diff, vicDiff] of [[false, false], [true, true], [true, false], [false, true]]) {
      const p = { ...base, diff, vicSame: false, vicDiff, wv: 0.12, sv: 0.15 };
      const one = at(p), two = at({ ...p, both: true });
      // a shifted copy of a pair next to a single line would cancel: its polarity is inverted
      expect(two / one, `${diff ? 'Diff' : 'SE'}→${vicDiff ? 'Diff' : 'SE'}`).toBeGreaterThan(1.8);
      expect(two / one).toBeLessThan(2.15);
    }
    const lay = layoutOf({ ...base, diff: false, vicSame: false, vicDiff: true, both: true });
    expect(lay.conds.filter((c) => c.role === 'a2').map((c) => c.sign)).toEqual([-1]);
  }, 120000);

  test('mismatched custom ends: the simulation runs until the ringing has died down', () => {
    const r = solveX(strip, [2, 3]);
    const md = modal(r.C, r.Cv, r.n);
    expect(setupLines(md, r.layout, strip).roundTrips).toBe(2);
    const ring = { ...strip, term: 'custom' as const, rSrc: 10, rLoad: 1e6, rNear: 1e6, rFar: 1e6 };
    const s = setupLines(md, r.layout, ring);
    expect(s.roundTrips).toBeGreaterThan(5);
    const w = simulate(md, s, ring.len, ring.rise);
    const tau = (ring.len * 1e-3 / Math.min(...md.v)) * 1e12;
    expect(w.count * w.dt).toBeGreaterThan(2 * s.roundTrips * tau);
    // at the end the aggressor has settled at the open-circuit voltage of its source
    expect(Math.abs(w.aFar[w.count - 1] - w.aNear[w.count - 1])).toBeLessThan(0.03);
  }, 30000);

  test('pairs: victim read differentially, common mode reported', () => {
    const p = X({ topology: 'microstrip', diff: true, vicSame: true, w: 0.15, s: 0.15, gap: 0.3 });
    const r = solveX(p, [2, 3]);
    const an = analyse(r.C, r.Cv, r.layout, p);
    expect(an.fig.cmNext).toBeDefined();
    expect(an.fig.zA).toBeGreaterThan(70);
    expect(Math.abs(an.fig.zA / an.fig.zV - 1)).toBeLessThan(1e-3);
    expect(an.fig.next).toBeGreaterThan(0);
  }, 30000);
});

describe('spacing search', () => {
  test('finds the smallest spacing within the limit, rounded up to a micrometre', async () => {
    const solve = async (q: XParams, levels: number[]) => {
      const r = solveX(q, levels);
      return { id: 0, ok: true as const, C: r.C, Cv: r.Cv, relErr: r.relErr, layout: r.layout };
    };
    const limit = 0.02;
    const res = await findSpacing(strip, 'next', limit, solve, { coarse: [2, 3], fine: [3, 4] }, () => {});
    expect(res.ok).toBe(true);
    expect(Math.round(res.value * 1000)).toBeCloseTo(res.value * 1000, 9);
    const r = solveX({ ...strip, gap: res.value }, [3, 4]);
    const v = metricOf(analyse(r.C, r.Cv, r.layout, strip).fig, 'next');
    expect(v).toBeLessThanOrEqual(limit * 1.003);
    expect(v).toBeGreaterThan(limit * 0.95);
  }, 120000);
});

describe('spacing search between layers', () => {
  test('the layer distance Hₛ: the planes keep their distance to the traces', async () => {
    const bs = X({ topology: 'broadside', w: 0.15, h1: 0.15, hs: 0.15, h2: 0.15, offset: 0 });
    expect(spacingKey(bs)).toBe('offset');
    expect(spacingKey(bs, 'hs')).toBe('hs');
    expect(spacingKey(strip, 'hs')).toBe('gap');
    const solve = async (q: XParams, levels: number[]) => {
      expect(q.h1).toBe(bs.h1);
      expect(q.h2).toBe(bs.h2);
      const r = solveX(q, levels);
      return { id: 0, ok: true as const, C: r.C, Cv: r.Cv, relErr: r.relErr, layout: r.layout };
    };
    const limit = 0.05;
    const steps: number[] = [];
    const res = await findSpacing(bs, 'next', limit, solve, { coarse: [2, 3], fine: [3, 4] }, (x) => steps.push(x), 'hs');
    expect(res.ok).toBe(true);
    expect(res.value).toBeGreaterThan(bs.hs);
    // searched on a log scale around the present distance
    expect(steps.slice(0, 6)).toEqual([0.25, 0.5, 1, 2, 4, 8].map((k) => k * bs.hs));
    const r = solveX({ ...bs, hs: res.value }, [3, 4]);
    const v = metricOf(analyse(r.C, r.Cv, r.layout, bs).fig, 'next');
    expect(v).toBeLessThanOrEqual(limit * 1.003);
    expect(v).toBeGreaterThan(limit * 0.95);
  }, 120000);
});

describe('crosstalk profiles in the project', () => {
  const st8 = presetStackup('8l');
  const xp = (patch: Partial<XtalkProfile> = {}): XtalkProfile => ({
    id: 'x1',
    name: '',
    params: { ...DEFAULT_X },
    link: null,
    overrides: [],
    limit: 3,
    metric: 'max',
    ...patch,
  });

  test('stored, repaired and linked like trace profiles', () => {
    const p = sanitizeProject({ xtalks: [{ ...xp(), limit: 900, metric: 'x' }, { nonsense: 1 }], activeXtalk: 'x1' });
    expect(p.xtalks).toHaveLength(1);
    expect(p.xtalks[0].limit).toBe(3);
    expect(p.xtalks[0].metric).toBe('max');
    expect(p.activeXtalk).toBe('x1');
    const linked = xtalkEffective(xp({ link: { layer: 2, name: 'L3' }, overrides: [] }), st8);
    expect(linked.idx).toBe(2);
    expect(linked.params.topology).toBe('stripline');
    expect(xtalkAutoName(xp({ link: { layer: 2, name: 'L3' } }), st8)).toMatch(/^L3 · SE→SE · D/);
    // a neighbouring-layer arrangement does not follow one layer: the link is ignored
    const bs = xtalkEffective(xp({ params: { ...DEFAULT_X, topology: 'broadside' }, link: { layer: 2, name: 'L3' } }), st8);
    expect(bs.idx).toBeNull();
    expect(bs.params.topology).toBe('broadside');
    expect(bs.params.diff).toBe(false);
    expect(isUntouched('xtalks', xp())).toBe(true);
    expect(inReport('xtalks', xp())).toBe(false);
    expect(inReport('xtalks', xp({ name: 'Bus' }))).toBe(true);
  });

  test('the neighbouring layer links two layers: aggressor on one, victim on the other', () => {
    const st6 = presetStackup('6l'); // L3/L4 between the planes L2 and L5
    st6.diel[1].h = 0.25; // L2–L3 thinner than L4–L5
    const link = { layer: 2, name: 'L3', pair: { layer: 3, name: 'L4' } };
    const x = xp({ params: { ...DEFAULT_X, topology: 'broadside', diff: true }, link, overrides: ['hs'] });
    const eff = xtalkEffective({ ...x, params: { ...x.params, hs: 0.4 } }, st6);
    expect([eff.idx, eff.idx2]).toEqual([2, 3]);
    expect(eff.params.topology).toBe('broadside');
    expect(eff.params.diff).toBe(true); // the line groups stay as they were
    expect(eff.params.h1).toBeCloseTo(0.25, 9); // aggressor on L3: its plane is L2 (drawn mirrored)
    expect(eff.params.h2).toBeCloseTo(0.3, 9);
    expect(eff.params.hs).toBe(0.4); // overridden
    expect(eff.params.coreBetween).toBe(false);
    const row = xtalkRow(x, st6);
    expect(row.layer).toBe('L3 → L4'); // aggressor → victim
    expect(row.layerIdx2).toBe(3);
    expect(xtalkAutoName(x, st6)).toMatch(/^L3\/L4 · /);
    // the other way round only swaps the sides
    const back = xtalkEffective({ ...x, link: { layer: 3, name: 'L4', pair: { layer: 2, name: 'L3' } }, overrides: [] }, st6);
    expect(back.params.h1).toBeCloseTo(0.3, 9);
    expect(back.params.h2).toBeCloseTo(0.25, 9);
    // and the cross-section is solvable
    const r = solveX(eff.params, [1, 2]);
    expect(r.layout.stacked).toBe(true);
    expect(r.n).toBe(4);
  }, 30000);

  test('report and CSV show crosstalk with its limit check', () => {
    const p = sanitizeX(DEFAULT_X);
    const r = solveX({ ...p, gap: 0.5 }, [2, 3]);
    const params = { ...p, gap: 0.5 };
    const sum = xtalkSummary(r, analyse(r.C, r.Cv, r.layout, params).fig, xtalkKey(params), true);
    const proj: Project = {
      name: 'Bus',
      traces: [],
      vias: [],
      xtalks: [xp({ name: 'DQ <0>', params, result: sum })],
      activeTrace: '',
      activeVia: '',
      activeXtalk: 'x1',
      channels: [],
      activeChannel: '',
    };
    const m = reportModel(proj, st8);
    expect(m.xtalks).toHaveLength(1);
    expect(m.xtalks[0].result).toBeDefined();
    const html = reportHTML(m, { unit: 'mm', date: new Date(2026, 0, 1), pending: false });
    expect(html).toContain('Übersprechen (Crosstalk)');
    expect(html).toContain('DQ &lt;0&gt;');
    expect(html).toMatch(/eingehalten|überschritten/);
    const csv = profilesCSV({ stack: st8, traces: [], vias: [], xtalks: m.xtalks, unit: { label: 'mm', toUnit: (v) => v } });
    const lines = csv.split('\r\n');
    const head = lines.findIndex((l) => l.startsWith('Nr;Profil;Lage;Leitungsart;Aggressor'));
    expect(head).toBeGreaterThan(0);
    const row = lines[head + 1].split(';');
    expect(row).toHaveLength(lines[head].split(';').length);
    const col = (name: string) => row[lines[head].split(';').indexOf(name)];
    expect(col('Profil')).toBe('DQ <0>');
    expect(Number(col('NEXT [%]').replace(',', '.'))).toBeCloseTo(sum.next * 100, 2);
    expect(col('D [mm]')).toBe('0,5');
  }, 30000);
});
