import { describe, test, expect } from 'vitest';
import { solveRZ } from '../src/via/rz';
import { solveBem, type Body } from '../src/via/bem';
import { sParams, sweep, tdr, dB, abs } from '../src/via/line';
import { computeVia } from '../src/via/compute';
import { buildViaGeom, GeometryError, type ViaGeom } from '../src/via/geometry';
import { solveViaTarget } from '../src/via/batch';
import { sanitizeVia } from '../src/via/store';
import { DEFAULT_VIA } from '../src/via/defaults';
import type { ModeLine, ViaParams } from '../src/via/types';
import {
  presetStackup, layerZ, sanitizeStackup, insertLayerBelow, removeLayer, traceEnvironment, STACK_PRESETS, type Stackup,
  defaultRoles, sanitizeQuick, quickStackup, quickDielH, quickMinH, DEFAULT_QUICK,
} from '../src/suite/stackup';
import { traceFromLayer } from '../src/suite/traceLink';

const EPS0 = 8.8541878128e-12;
const C0 = 299792458;
const rel = (a: number, b: number) => Math.abs(a / b - 1);
const st8 = presetStackup('8l');
const via = (patch: Partial<ViaParams> = {}): ViaParams => sanitizeVia({ ...DEFAULT_VIA, ...patch }, st8);

describe('axisymmetric r–z field solver', () => {
  // a long barrel inside a coaxial shell in a homogeneous dielectric
  const H = 4, a = 0.15, R = 0.8, er = 4;
  const g: ViaGeom = {
    H, a, rPad: a,
    bands: [{ z0: 0, z1: H, er, tand: 0, kind: 'diel', idx: 0, plane: false, drilled: false }],
    z0: 0, z1: H, pads: [], holes: [], upper: { layer: 0, z: 0 }, lower: { layer: 1, z: H }, stubTop: 0, stubBot: 0, warnings: [],
  };
  const exact = (2 * Math.PI * EPS0 * er) / Math.log(R / a); // F/m
  const perLength = (level: number) => {
    const s = solveRZ(g, { R, rAp: 0.5 }, level);
    let q = 0, len = 0;
    for (let k = 1; k < s.zRows.length - 1; k++) {
      if (s.zRows[k] > 1 && s.zRows[k] < 3) {
        q += s.qRows[k];
        len += (s.zRows[k + 1] - s.zRows[k - 1]) / 2;
      }
    }
    return q / (len * 1e-3);
  };

  test('coax capacitance per length converges to 2πε/ln(R/a)', () => {
    const e2 = rel(perLength(2), exact), e3 = rel(perLength(3), exact);
    expect(e3).toBeLessThan(5e-3);
    expect(e3).toBeLessThan(e2);
  });
});

describe('2D boundary elements', () => {
  const n = 64, a = 0.125;
  test('coax', () => {
    const R = 0.45;
    const s = solveBem([{ curve: { kind: 'circle', cx: 0, cy: 0, r: a }, cond: 1, n }, { curve: { kind: 'circle', cx: 0, cy: 0, r: R }, cond: 0, n: 2 * n }], [[1]]);
    expect(rel(s.Q[0][0], (2 * Math.PI) / Math.log(R / a))).toBeLessThan(1e-3);
  });
  test('eccentric coax', () => {
    const R = 0.45, e = 0.15;
    const s = solveBem([{ curve: { kind: 'circle', cx: e, cy: 0, r: a }, cond: 1, n }, { curve: { kind: 'circle', cx: 0, cy: 0, r: R }, cond: 0, n: 2 * n }], [[1]]);
    expect(rel(s.Q[0][0], (2 * Math.PI) / Math.acosh((R * R + a * a - e * e) / (2 * R * a)))).toBeLessThan(1e-3);
  });
  test('two wires, odd mode', () => {
    const d = 0.4;
    const s = solveBem(
      [{ curve: { kind: 'circle', cx: -d / 2, cy: 0, r: a }, cond: 1, n }, { curve: { kind: 'circle', cx: d / 2, cy: 0, r: a }, cond: 2, n }],
      [[1, -1]],
    );
    expect(rel(s.Q[0][0], (2 * Math.PI) / Math.acosh(d / (2 * a)))).toBeLessThan(1e-3);
  });
  test('a stadium with zero straight length is a circle', () => {
    const s = solveBem([{ curve: { kind: 'circle', cx: 0, cy: 0, r: a }, cond: 1, n }, { curve: { kind: 'stadium', cx: 0, cy: 0, hl: 1e-6, r: 0.45 }, cond: 0, n: 128 }], [[1]]);
    expect(rel(s.Q[0][0], (2 * Math.PI) / Math.log(0.45 / a))).toBeLessThan(2e-3);
  });
  test('a ring of return vias is close to the cage formula', () => {
    const Rg = 1, ag = 0.15;
    const bodies: Body[] = [{ curve: { kind: 'circle', cx: 0, cy: 0, r: a }, cond: 1, n }];
    for (let k = 0; k < 4; k++) bodies.push({ curve: { kind: 'circle', cx: Rg * Math.cos((k * Math.PI) / 2), cy: Rg * Math.sin((k * Math.PI) / 2), r: ag }, cond: 0, n });
    const s = solveBem(bodies, [[1]]);
    expect(rel(s.Q[0][0], (2 * Math.PI) / (Math.log(Rg / a) + 0.25 * Math.log(Rg / (4 * ag))))).toBeLessThan(0.02);
  });
});

describe('line model', () => {
  // ten slices of a matched 50 Ω line with εr = 4, 1 mm long
  const L1 = ((50 * 2) / C0) * 1e-4, C1 = (2 / C0 / 50) * 1e-4;
  const uni: ModeLine = {
    slices: Array.from({ length: 10 }, (_, i) => ({ z0: i * 0.1, z1: (i + 1) * 0.1, L: L1, C: C1, tand: 0, part: 'path' as const })),
    Lpath: 0, Cpath: 0, Cstub: 0, Lstub: 0, tpath: 0, tstubTop: 0, tstubBot: 0, zpath: 50, Ctotal: 0, Rshell: 1, rAp: 1,
  };
  test('a matched line has no reflection and the right phase', () => {
    const s = sParams(uni, 20, 50);
    expect(dB(s.s11)).toBeLessThan(-80);
    const phase = Math.atan2(s.s21[1], s.s21[0]);
    const expected = -2 * Math.PI * 20e9 * (2e-3 / C0);
    const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
    expect(Math.abs(wrap(phase - expected))).toBeLessThan(1e-6);
    const t = tdr(uni, 50, 25, 40);
    for (const z of t.z) expect(Math.abs(z - 50)).toBeLessThan(0.05);
  });
  test('an open stub notches S21 at its quarter-wave frequency', () => {
    const stub: ModeLine = { ...uni, slices: uni.slices.map((s) => ({ ...s, part: 'bot' as const })) };
    let best = 0, fb = 0;
    for (let f = 30; f < 45; f += 0.02) {
      const v = dB(sParams(stub, f, 50).s21);
      if (v < best) [best, fb] = [v, f];
    }
    expect(Math.abs(fb - C0 / (4 * 2e-3) / 1e9)).toBeLessThan(0.05);
    expect(best).toBeLessThan(-40);
  });
});

describe('via results', () => {
  const r = computeVia(st8, via(), [2, 3]);

  test('default through via: plausible impedance, converged', () => {
    expect(r.zvia).toBeGreaterThan(30);
    expect(r.zvia).toBeLessThan(50);
    expect(r.relErr).toBeLessThan(0.01);
    // Z = √(L/C) of the signal path; the delay sums √(L·C) over the slices,
    // which is at most √(ΣL·ΣC) (Cauchy–Schwarz)
    expect(r.zvia).toBeCloseTo(Math.sqrt(r.L / r.C), 6);
    expect(r.delay).toBeLessThanOrEqual(Math.sqrt(r.L * r.C) * (1 + 1e-12));
    expect(r.delay).toBeGreaterThan(0.6 * Math.sqrt(r.L * r.C));
  });

  test('the stub resonance is the S21 notch, a bit below the quarter-wave estimate', () => {
    const sw = sweep(r.odd, 50, 50, 501);
    const i = sw.s21.indexOf(Math.min(...sw.s21));
    expect(sw.s21[i]).toBeLessThan(-15);
    expect(Math.abs(sw.f[i] - r.fStub)).toBeLessThan(0.1); // the grid step
    for (const df of [-0.02, 0.02]) expect(abs(sParams(r.odd, r.fStub + df, 50).s21)).toBeGreaterThan(abs(sParams(r.odd, r.fStub, 50).s21));
    expect(r.fStub).toBeLessThan(r.fStubQW);
    expect(r.fStub).toBeGreaterThan(0.6 * r.fStubQW);
  });

  test('back-drilling shortens the stub and raises its resonance', () => {
    const b = computeVia(st8, via({ bdBot: true, stubRest: 0.15 }), [1, 2]);
    expect(b.stubLen).toBeLessThan(r.stubLen / 3);
    expect(b.fStub).toBeGreaterThan(3 * r.fStub);
  });

  test('a larger antipad and farther return vias raise the impedance', () => {
    const big = computeVia(st8, via({ antipad: 1.0 }), [1, 2]);
    const far = computeVia(st8, via({ gndDist: 1.3 }), [1, 2]);
    const ref = computeVia(st8, via(), [1, 2]);
    expect(big.zvia).toBeGreaterThan(ref.zvia);
    expect(far.zvia).toBeGreaterThan(ref.zvia);
  });

  test('differential pair: Z_diff = 2·Z_odd, common mode from the even mode', () => {
    const d = computeVia(st8, via({ diff: true, gnd: 2, gndDist: 0.9, pitch: 1.0 }), [1, 2]);
    expect(d.even).toBeDefined();
    expect(d.zvia).toBeCloseTo(2 * d.odd.zpath, 9);
    expect(d.zcm!).toBeCloseTo(d.even!.zpath / 2, 9);
    expect(d.zvia).toBeGreaterThan(50);
    expect(d.zvia).toBeLessThan(130);
  });

  test('blind via and microvia in the HDI stackup', () => {
    const hdi = presetStackup('hdi');
    // L1 → L3 through the plane L2 (HDI 1+6+1: L2 is a plane)
    const m = sanitizeVia({ ...DEFAULT_VIA, kind: 'micro', from: 0, to: 2, entry: 0, exit: 2, drill: 0.1, pad: 0.25, antipad: 0.5, gndDrill: 0.1, gndDist: 0.6 }, hdi);
    expect([m.from, m.to, m.entry, m.exit]).toEqual([0, 2, 0, 2]);
    const res = computeVia(hdi, m, [1, 2]);
    expect(res.zvia).toBeGreaterThan(20);
    expect(res.zvia).toBeLessThan(90);
    expect(res.stubLen).toBeLessThan(0.05);
    expect(res.fStub).toBeGreaterThan(100);
    const b = computeVia(st8, via({ kind: 'blind', from: 0, to: 2, entry: 0, exit: 2 }), [1, 2]);
    expect(b.stubLen).toBeLessThan(0.05);
  });
});

describe('via geometry checks', () => {
  test.each([
    [{ pad: 0.2 }, /Pad/],
    [{ antipad: 0.25 }, /Antipad/],
    [{ entry: 0, exit: 0 }, /verschieden/],
  ] as [Partial<ViaParams>, RegExp][])('%o is rejected', (patch, msg) => {
    const p = { ...via(), ...patch };
    expect(() => buildViaGeom(st8, p)).toThrow(GeometryError);
    expect(() => buildViaGeom(st8, p)).toThrow(msg);
  });

  test('entry and exit are snapped to signal layers inside the drill span', () => {
    const p = sanitizeVia({ ...DEFAULT_VIA, entry: 1, exit: 3 }, st8);
    expect(st8.cu[p.entry].role).toBe('signal');
    expect(st8.cu[p.exit].role).toBe('signal');
    expect(p.entry).not.toBe(p.exit);
    const t = sanitizeVia({ ...DEFAULT_VIA, kind: 'through', from: 2, to: 3 }, st8);
    expect([t.from, t.to]).toEqual([0, 7]);
    const junk = sanitizeVia({ drill: Number.NaN, pad: -5, kind: 'nonsense' } as unknown as Partial<ViaParams>, st8);
    expect(junk.kind).toBe('through');
    expect(junk.drill).toBe(DEFAULT_VIA.drill);
    expect(junk.pad).toBeGreaterThan(0);
  });
});

describe('target search', () => {
  test('finds the antipad for a target impedance', () => {
    const p = via();
    const res = solveViaTarget(st8, p, 'antipad', 45, [1, 2]);
    expect(res.ok).toBe(true);
    expect(Math.abs(res.z - 45)).toBeLessThan(0.3);
    expect(res.value).toBeGreaterThan(p.antipad);
  }, 30000);
});

describe('shared stackup', () => {
  test('presets are consistent', () => {
    for (const pr of STACK_PRESETS) {
      const s = pr.make();
      expect(s.diel.length).toBe(s.cu.length - 1);
      expect(sanitizeStackup(JSON.parse(JSON.stringify(s)))).toEqual(s);
    }
    expect(layerZ(st8).H).toBeCloseTo(8 * 0.035 + 0.09 + 0.2 + 0.21 + 0.3 + 0.21 + 0.2 + 0.09, 9);
  });

  test('garbage becomes a valid stackup', () => {
    const s = sanitizeStackup({ cu: [{ name: 3, role: 'x', t: -1 }], diel: 'no' });
    expect(s.cu.length).toBeGreaterThanOrEqual(2);
    expect(s.diel.length).toBe(s.cu.length - 1);
    for (const c of s.cu) expect(c.t).toBeGreaterThan(0);
  });

  test('inserting and removing layers keeps copper and dielectrics paired', () => {
    const s: Stackup = structuredClone(st8);
    insertLayerBelow(s, 2);
    expect(s.cu.length).toBe(9);
    expect(s.diel.length).toBe(8);
    removeLayer(s, 5);
    expect(s.cu.length).toBe(8);
    expect(s.diel.length).toBe(7);
  });

  test('trace environment of an inner layer', () => {
    // 8 layers: L3 sits between the plane L2 (core 0.2 above) and L4 (prepreg 0.21 below)
    const e = traceEnvironment(st8, 2);
    expect(e.hAbove).toBeCloseTo(0.2, 9);
    expect(e.hBelow).toBeCloseTo(0.21, 9);
    expect(e.erAbove).toBeCloseTo(4.3, 9);
    expect(e.erBelow).toBeCloseTo(3.9, 9);
  });

  test('layers map onto trace-tool cross-sections', () => {
    const cur = { topology: 'microstrip' as const, diff: false };
    const top = traceFromLayer(st8, 0, cur);
    expect('error' in top).toBe(false);
    if (!('error' in top)) {
      expect(top.topology).toBe('microstrip');
      expect(top.patch.h1).toBeCloseTo(0.09, 9);
    }
    const l3 = traceFromLayer(st8, 2, cur);
    if ('error' in l3) throw new Error(l3.error);
    expect(l3.topology).toBe('stripline');
    expect(l3.patch.h1).toBeCloseTo(0.21, 9);
    expect(l3.patch.h2).toBeCloseTo(0.2, 9);
    // the trace was etched on the core above it
    expect(l3.patch.traceOn).toBe('upper');
    expect(l3.patch.symmetric).toBe(false);
    // the bottom layer is mirrored onto a microstrip
    const bot = traceFromLayer(st8, 7, cur);
    if ('error' in bot) throw new Error(bot.error);
    expect(bot.topology).toBe('microstrip');
    expect(bot.patch.h1).toBeCloseTo(0.09, 9);
    // an inner layer with a plane on one side only is an embedded microstrip
    const s: Stackup = {
      preset: 'custom',
      cu: [
        { id: 'a', name: 'L1', role: 'signal', t: 0.035 },
        { id: 'b', name: 'L2', role: 'signal', t: 0.035 },
        { id: 'c', name: 'L3', role: 'plane', t: 0.035 },
        { id: 'd', name: 'L4', role: 'signal', t: 0.035 },
      ],
      diel: [
        { type: 'prepreg', h: 0.1, er: 3.8, tand: 0.02 },
        { type: 'core', h: 0.2, er: 4.4, tand: 0.02 },
        { type: 'prepreg', h: 1.0, er: 4, tand: 0.02 },
      ],
    };
    const emb = traceFromLayer(s, 1, { topology: 'broadside', diff: false });
    if ('error' in emb) throw new Error(emb.error);
    expect(emb.topology).toBe('embedded');
    expect(emb.patch.h1).toBeCloseTo(0.2, 9);
    expect(emb.patch.h2).toBeCloseTo(0.1, 9);
    expect(emb.patch.er2).toBeCloseTo(3.8, 9);
    expect(emb.patch.traceOn).toBe('lower');
    // broadside needs two layers: the pair stays a pair, edge-coupled
    expect(emb.patch.diff).toBe(true);
    // no plane at all
    const none: Stackup = { ...s, cu: s.cu.map((c) => ({ ...c, role: 'signal' as const })) };
    expect('error' in traceFromLayer(none, 1, cur)).toBe(true);
  });
});

describe('quick board', () => {
  test('default roles: signals outside, planes and signals alternating, mirrored', () => {
    expect(defaultRoles(2).join()).toBe('signal,signal');
    expect(defaultRoles(4).join()).toBe('signal,plane,plane,signal');
    expect(defaultRoles(6).join()).toBe('signal,plane,signal,signal,plane,signal');
    expect(defaultRoles(8)).toEqual(presetStackup('8l').cu.map((c) => c.role));
  });

  test('builds an evenly spaced board of the given thickness', () => {
    const q = sanitizeQuick({ ...DEFAULT_QUICK, n: 6, H: 1.2, er: 3.7, roles: defaultRoles(6) });
    const s = quickStackup(q);
    expect(s.cu.length).toBe(6);
    expect(s.diel.length).toBe(5);
    expect(layerZ(s).H).toBeCloseTo(1.2, 12);
    for (const d of s.diel) {
      expect(d.h).toBeCloseTo(quickDielH(q), 12);
      expect(d.er).toBe(3.7);
    }
    expect(sanitizeStackup(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  test('sanitising keeps the dielectrics positive and the roles consistent', () => {
    const q = sanitizeQuick({ n: 30, H: 0.01, er: 'x', roles: ['plane'] });
    expect(q.n).toBe(24);
    expect(q.H).toBeCloseTo(quickMinH(24, q.t), 12);
    expect(quickDielH(q)).toBeGreaterThan(0);
    expect(q.roles).toEqual(defaultRoles(24));
    expect(q.er).toBe(DEFAULT_QUICK.er);
  });

  test('a via in a quick board solves and follows the board thickness', () => {
    const thin = quickStackup(sanitizeQuick({ ...DEFAULT_QUICK, n: 4, H: 0.8, roles: defaultRoles(4) }));
    const thick = quickStackup(sanitizeQuick({ ...DEFAULT_QUICK, n: 4, H: 2.4, roles: defaultRoles(4) }));
    const p = (s: Stackup) => sanitizeVia({ ...DEFAULT_VIA, entry: 0, exit: 3 }, s);
    const a = computeVia(thin, p(thin), [1, 2]);
    const b = computeVia(thick, p(thick), [1, 2]);
    expect(b.L).toBeGreaterThan(2 * a.L);
    expect(b.delay).toBeGreaterThan(2 * a.delay);
    expect(a.stubLen).toBeLessThan(0.05);
  });
});
