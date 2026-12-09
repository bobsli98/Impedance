import { describe, test, expect } from 'vitest';
import { chainS, chainSweep, chainTime, segDelay, segWindows, zOfRho, eyeOf, prbs7, dB, C0, lineLoss, withoutCond, dielFactor, type Seg } from '../src/channel/model';
import { condModel, condZ, roughness, skinDepth, MU0, SIGMA_CU } from '../src/channel/loss';
import { sParams } from '../src/via/line';
import { computeVia } from '../src/via/compute';
import { DEFAULT_VIA } from '../src/via/defaults';
import { presetStackup, DEFAULT_QUICK } from '../src/suite/stackup';
import { sanitizeChannel, resolveChannel, segOf, channelKey, channelAutoName, chainText, channelLength, layerTand, traceTands, uniformTands } from '../src/channel/resolve';
import { dielShares, effTand } from '../src/core/dielShare';
import { analyseChannel, traceSummary } from '../src/suite/summaries';
import { channelRow, reportModel } from '../src/suite/reportData';
import { reportHTML } from '../src/suite/report';
import { profilesCSV, sanitizeProject, traceKey, type TraceProfile, type ViaProfile, type ChannelProfile, type Project } from '../src/suite/project';
import { DEFAULT_PARAMS } from '../src/app/defaults';
import { DEFAULT_CHANNEL } from '../src/channel/types';
import { compute } from '../src/core/compute';
import { traceEffective } from '../src/suite/effective';
import { ChStore } from '../src/channel/store';
import { evaluate } from '../src/channel/evaluate';
import { fitRow } from '../src/channel/ui/view';
import { xtSpread } from '../src/channel/xt';
import { xtSol } from '../src/channel/xtsolve';
import { DEFAULT_X } from '../src/xtalk/geometry';
import { analyse } from '../src/xtalk/mtl';
import { xtalkEffective } from '../src/suite/effective';
import type { XtalkProfile } from '../src/suite/project';

const line = (z: number, len: number, eeff = 4, tand = 0): Seg => ({ kind: 'line', z, eeff, len, tand });
const mag = (c: [number, number]) => Math.hypot(c[0], c[1]);

describe('channel model', () => {
  test('a matched lossless line passes everything, with its delay', () => {
    const segs = [line(50, 100)];
    for (const f of [0.1, 3, 17]) {
      const s = chainS(segs, f, 50);
      expect(mag(s.s11)).toBeLessThan(1e-9);
      expect(mag(s.s21)).toBeCloseTo(1, 9);
    }
    expect(segDelay(segs[0])).toBeCloseTo((100 * 2) / C0, 6);
    const t = chainTime(segs, 50, 30);
    // the output step crosses 50 % after the delay
    const i = t.v2.findIndex((v) => v >= 0.5);
    expect(t.t[i]).toBeGreaterThan(segDelay(segs[0]) - 2);
    expect(t.t[i]).toBeLessThan(segDelay(segs[0]) + 2);
    expect(Math.max(...t.rho.map(Math.abs))).toBeLessThan(1e-3);
  });

  test('an open stub off the path: a notch at its quarter wave, nothing at DC, no delay along the path', () => {
    const stub: Seg = { kind: 'line', z: 50, eeff: 4, len: 10, tand: 0, shunt: true };
    const segs = [line(50, 20), stub, line(50, 20)];
    const fq = C0 / (4 * 10 * 2) * 1e3; // GHz: c/(4·ℓ·√εeff), C0 in mm/ps
    expect(mag(chainS(segs, fq, 50).s21)).toBeLessThan(1e-6);
    expect(mag(chainS(segs, 0.001, 50).s21)).toBeCloseTo(1, 3);
    // at half that frequency the stub is a shunt admittance j·tan(π/4)/Z = j/50: |S21| = 1/|1 + 1/2·j|
    expect(mag(chainS(segs, fq / 2, 50).s21)).toBeCloseTo(1 / Math.hypot(1, 0.5), 6);
    expect(segDelay(stub)).toBe(0);
    expect(segWindows(segs)[2].t0).toBeCloseTo(segDelay(segs[0]), 9);
    // the TDR: a dip where it hangs (its capacitance), its open end comes back after its round trip
    const t = chainTime(segs, 50, 20);
    const at = (ps: number) => zOfRho(t.rho[t.t.findIndex((x) => x >= ps)], 50);
    const t0 = 2 * segDelay(segs[0]), ts = 2 * (10 * 2) / C0;
    expect(at(t0 + 5)).toBeLessThan(40);
    expect(at(t0 + ts + 15)).toBeGreaterThan(at(t0 + 5));
    // a channel's line marked as a stub keeps it, becomes a shunt segment and is no length of the path
    const p = sanitizeChannel({ ...DEFAULT_CHANNEL, elements: [{ kind: 'line', name: 'A', z: 50, eeff: 4, len: 20, tand: 0, ac: 0 }, { kind: 'line', name: 'S', z: 50, eeff: 4, len: 10, tand: 0, ac: 0, stub: true }] });
    expect(p.elements[1]).toMatchObject({ kind: 'line', stub: true });
    expect(p.elements[0]).not.toHaveProperty('stub');
    expect(channelLength(p)).toBe(20);
    const inp = resolveChannel(p, sanitizeProject({}), presetStackup('8l')).items[1].input!;
    expect(segOf(inp, { trace: () => undefined, via: () => undefined }, p)).toMatchObject({ kind: 'line', shunt: true });
  });

  test('TDR of a 60 Ω section between 50 Ω shows 60 Ω for its round trip', () => {
    const segs = [line(50, 30), line(60, 60), line(50, 30)];
    const w = segWindows(segs);
    expect(w[1].t0).toBeCloseTo(segDelay(segs[0]), 9);
    const t = chainTime(segs, 50, 20);
    const zAt = (ps: number) => zOfRho(t.rho[t.t.findIndex((x) => x >= ps)], 50);
    expect(zAt(w[0].t1)).toBeCloseTo(50, 0); // still on the first section (round trip to its middle)
    expect(zAt(w[1].t0 + w[1].t1)).toBeCloseTo(60, 0); // round trip to the middle of the 60 Ω section
    expect(zAt(2 * w[2].t1 + 200)).toBeCloseTo(50, 0); // after everything: matched at DC
    // the frequency response ripples with the section length
    const sw = chainSweep(segs, 10, 50, 401);
    expect(Math.max(...sw.s11)).toBeCloseTo(dB([2 * ((60 - 50) / 110) / (1 + ((60 - 50) / 110) ** 2), 0]), 1);
  });

  test('dielectric loss: α = π f √εeff tanδ / c', () => {
    const f = 10, len = 100, eeff = 3.8, tand = 0.02;
    const s = chainS([line(50, len, eeff, tand)], f, 50);
    const alpha = (Math.PI * f * 1e9 * Math.sqrt(eeff) * tand) / 299792458; // Np/m
    const expected = -8.686 * alpha * len * 1e-3;
    expect(dB(s.s21)).toBeCloseTo(expected, 1);
  });

  test('causal dielectric (Djordjevic-Sarkar): data-sheet values at f_ref, εr falling with frequency', () => {
    const tand = 0.02, w = (f: number) => 2 * Math.PI * f * 1e9;
    for (const fRef of [1, 10]) {
      const k = dielFactor(tand, w(fRef), fRef);
      expect(k[0]).toBeCloseTo(1, 12);
      expect(k[1]).toBeCloseTo(-tand, 12);
    }
    // within the band: tan δ nearly flat, ε′ down by ln10/(π/2)·tan δ ≈ 1.47·tan δ per decade
    for (const f of [0.1, 1, 10, 50]) {
      const a = dielFactor(tand, w(f), 1), b = dielFactor(tand, w(10 * f), 1);
      expect(Math.abs(-a[1] / a[0] / tand - 1)).toBeLessThan(0.06);
      expect(Math.abs((1 - b[0] / a[0]) / ((Math.LN10 / (Math.PI / 2)) * tand) - 1)).toBeLessThan(0.08);
    }
    // the same loss at f_ref as with a constant tan δ
    const c = line(50, 100, 3.8, tand), d: Seg = { ...c, fRef: 5 } as Seg;
    expect(lineLoss(d as Extract<Seg, { kind: 'line' }>, 5).total).toBeCloseTo(lineLoss(c as Extract<Seg, { kind: 'line' }>, 5).total, 6);
  });

  test('causal: nothing arrives before the fastest wave, a constant tan δ is not', () => {
    // 500 mm of FR-4: the output must stay at zero until the front at the high-frequency limit of εr
    const seg = (fRef?: number): Seg => ({ kind: 'line', z: 50, eeff: 4, len: 500, tand: 0.02, fRef });
    const tauInf = segDelay(seg()) * Math.sqrt(dielFactor(0.02, 1e17, 1)[0]);
    const early = (s: Seg) => {
      const t = chainTime([s], 50, 20);
      return Math.max(...t.v2.filter((_, i) => t.t[i] < tauInf - 60).map(Math.abs));
    };
    expect(early(seg(1))).toBeLessThan(2e-3);
    expect(early(seg())).toBeGreaterThan(0.03);
  });

  test('a via in the chain is the via tool’s two-port', () => {
    const st = presetStackup('8l');
    const r = computeVia(st, { ...DEFAULT_VIA, from: 0, to: 7, entry: 0, exit: 5 }, [2, 3]);
    for (const f of [1, 8, 20]) {
      const a = chainS([{ kind: 'via', line: r.odd }], f, 50);
      const b = sParams(r.odd, f, 50);
      expect(a.s11[0]).toBeCloseTo(b.s11[0], 9);
      expect(a.s21[1]).toBeCloseTo(b.s21[1], 9);
    }
    expect(segDelay({ kind: 'via', line: r.odd })).toBeCloseTo(r.delay * 1e12, 6);
  }, 30000);

  test('a shunt capacitance reflects −jωCZ₀/(2 + jωCZ₀)', () => {
    const c = 1e-12, f = 5, z0 = 50;
    const s = chainS([{ kind: 'part', c, l: 0, r: 0 }], f, z0);
    const x = 2 * Math.PI * f * 1e9 * c * z0;
    expect(mag(s.s11)).toBeCloseTo(x / Math.hypot(2, x), 9);
    // a series resistor loses level at DC
    const t = chainTime([line(50, 20), { kind: 'part', c: 0, l: 0, r: 10 }, line(50, 20)], 50, 30);
    expect(t.v2[t.v2.length - 1]).toBeCloseTo(100 / 110, 3);
  });

  test('eye: open for a matched channel, closing with reflections', () => {
    expect(prbs7()).toHaveLength(127);
    expect(prbs7().reduce((a, b) => a + b, 0)).toBe(64);
    const good = eyeOf(chainTime([line(50, 100)], 50, 30), 100);
    expect(good.height).toBeGreaterThan(0.97);
    expect(good.width).toBeGreaterThan(70);
    expect(good.level).toBeCloseTo(1, 3);
    const bad = eyeOf(chainTime([line(50, 20), line(80, 40), line(30, 30), line(50, 20)], 50, 30), 100);
    expect(bad.height).toBeLessThan(good.height - 0.1);
  });
});

describe('channels in the project', () => {
  const st8 = presetStackup('8l'); // L1 S, L2 P, L3 S, L4 P, L5 P, L6 S, L7 P, L8 S
  const tr = (id: string, layer: number): TraceProfile => ({
    id, name: '', params: { ...DEFAULT_PARAMS }, target: 50, targetDiff: 100, link: { id: st8.cu[layer].id, layer, name: st8.cu[layer].name }, overrides: [],
  });
  const via: ViaProfile = {
    id: 'v1', name: '', params: { ...DEFAULT_VIA, from: 0, to: 7, entry: 0, exit: 5 }, mode: 'shared', quick: { ...DEFAULT_QUICK }, target: 50, targetDiff: 100,
  };
  const prj = { traces: [tr('t1', 0), tr('t6', 5), tr('t3', 2)], vias: [via] };
  const ch = (els: unknown[], extra = {}) => sanitizeChannel({ ...DEFAULT_CHANNEL, elements: els, ...extra });

  test('repaired from storage', () => {
    const p = sanitizeChannel({ rise: -3, rate: 1e9, elements: [{ kind: 'trace', ref: 't1', len: -5 }, { kind: 'bogus' }, { kind: 'part', c: 'x' }, { id: 'a', kind: 'via', ref: 'v1' }, { id: 'a', kind: 'line' }] });
    expect(p.rise).toBe(5);
    expect(p.rate).toBe(224);
    expect(p.elements.map((e) => e.kind)).toEqual(['trace', 'part', 'via', 'line']);
    expect(p.elements[0]).toMatchObject({ len: 0 });
    expect(new Set(p.elements.map((e) => e.id)).size).toBe(4);
  });

  test('resolved against the profiles: layers, losses, what does not fit', () => {
    const p = ch([{ kind: 'trace', ref: 't1', len: 30 }, { kind: 'via', ref: 'v1' }, { kind: 'trace', ref: 't6', len: 20 }]);
    const r = resolveChannel(p, prj, st8);
    expect(r.ok).toBe(true);
    expect(r.items.map((i) => i.layerText)).toEqual(['L1', 'L1 → L6', 'L6']);
    expect(r.items.every((i) => !i.warn)).toBe(true);
    expect(r.items[0].tand).toBeCloseTo(0.02, 9);
    expect(r.items[0].tandFrom).toBe('stack');
    expect(channelAutoName(p, r.items)).toBe('L1 → Via → L6 · SE');
    expect(chainText(r.items, false, (mm) => `${mm} mm`)).toBe('L1 30 mm → Via L1 → L6 → L6 20 mm');
    // continuing on another layer than the via ends on
    const off = resolveChannel(ch([{ kind: 'trace', ref: 't1', len: 30 }, { kind: 'via', ref: 'v1' }, { kind: 'trace', ref: 't3', len: 20 }]), prj, st8);
    expect(off.ok).toBe(true);
    expect(off.items[2].warn).toMatch(/L3.*L6/);
    // a pair in a single-ended channel, a deleted profile
    const bad = resolveChannel(ch([{ kind: 'trace', ref: 't1', len: 30 }, { kind: 'via', ref: 'gone' }], { diff: true }), prj, st8);
    expect(bad.ok).toBe(false);
    expect(bad.items[0].error).toMatch(/single-ended/);
    expect(bad.items[1].error).toMatch(/gibt es nicht mehr/);
    // loss tangent between the reference planes, weighted by thickness
    const s = structuredClone(st8);
    s.diel[1].tand = 0.01; // L2–L3
    expect(layerTand(s, 2)).toBeCloseTo((0.2 * 0.01 + 0.21 * 0.02) / 0.41, 9);
  });

  test('computed: trace models from the solver, the via from its slices', () => {
    const p = ch([{ kind: 'trace', ref: 't1', len: 30 }, { kind: 'via', ref: 'v1' }, { kind: 'trace', ref: 't6', len: 20 }, { kind: 'part', name: 'ESD', c: 0.3 }]);
    const r = resolveChannel(p, prj, st8);
    const traces = new Map<string, ReturnType<typeof traceSummary>>();
    for (const t of prj.traces) {
      const eff = traceEffective(t, st8);
      traces.set(traceKey(eff.params), traceSummary(compute(eff.params, [2, 3]), traceKey(eff.params), true));
    }
    const v = computeVia(st8, via.params, [2, 3]);
    const segs = r.items.map((i) => segOf(i.input!, { trace: (k) => traces.get(k), via: () => v.odd }, p)!);
    expect(segs.every(Boolean)).toBe(true);
    const key = channelKey(p, r.items.map((i) => i.input!));
    expect(key).toMatch(/^ch:/);
    expect(channelKey({ ...p, rise: 20 }, r.items.map((i) => i.input!))).not.toBe(key);
    const a = analyseChannel(segs, p, key, true);
    const s = a.summary;
    expect(s.delay).toBeGreaterThan(250); // 50 mm of trace, εeff ≈ 3…4
    expect(s.delay).toBeLessThan(400);
    expect(s.zmin).toBeLessThan(50);
    expect(s.zmax).toBeGreaterThan(40);
    expect(s.il).toBeLessThan(0);
    expect(s.il).toBeGreaterThan(-6);
    expect(s.eyeH).toBeGreaterThan(0.5);
    expect(s.eyeH).toBeLessThanOrEqual(1);
  }, 60000);

  test('stored, reported and exported', () => {
    const c: ChannelProfile = { id: 'c1', name: '', params: ch([{ kind: 'trace', ref: 't1', len: 30 }, { kind: 'via', ref: 'v1' }, { kind: 'trace', ref: 't6', len: 20 }]) };
    const stored = sanitizeProject({ channels: [c, { params: 3 }], activeChannel: 'c1' });
    expect(stored.channels).toHaveLength(1);
    expect(stored.activeChannel).toBe('c1');
    const proj: Project = { ...sanitizeProject(null), ...prj, channels: [c, { id: 'c2', name: '', params: ch([]) }] };
    const m = reportModel(proj, st8);
    expect(m.channels).toHaveLength(1); // the empty one stays out
    const row = channelRow(c, prj, st8);
    expect(row.error).toBeUndefined();
    expect(row.inputs).toHaveLength(3);
    m.channels[0].result = { key: row.key, precise: true, diff: false, il: -1.25, rl: -18.5, fN: 5, zmin: 43, zmax: 52, delay: 312, eyeH: 0.84, eyeW: 88, ui: 100 };
    const html = reportHTML(m, { unit: 'mm', date: new Date(2026, 0, 1), pending: false });
    expect(html).toContain('<h2>Kanäle</h2>');
    expect(html).toContain('L1 → Via → L6 · SE');
    expect(html).toContain('84 %');
    expect(html).toContain('Leiterverluste: σ 58 MS/m, R<sub>q</sub> 1 µm');
    const csv = profilesCSV({
      stack: st8, traces: [], vias: [],
      channels: [{ name: 'K', params: row.params, chain: 'L1 30 mm → Via', len: 50, result: m.channels[0].result }],
      unit: { label: 'mm', toUnit: (v) => v },
    });
    const lines = csv.split('\r\n');
    const head = lines.findIndex((l) => l.startsWith('Nr;Profil;Kette'));
    const cells = lines[head + 1].split(';');
    expect(cells[lines[head].split(';').indexOf('|S21| [dB]')]).toBe('-1,25');
    expect(cells[lines[head].split(';').indexOf('Augenbreite [% UI]')]).toBe('88');
    // a channel with an error reports it
    const broken = channelRow({ ...c, params: ch([{ kind: 'via', ref: 'nope' }]) }, prj, st8);
    expect(broken.error).toMatch(/^Via 1:/);
    expect(broken.key).toBe('');
  });
});

describe('dielectric loss by field energy', () => {
  const ms = { ...DEFAULT_PARAMS, topology: 'microstrip' as const, diff: false, mask: false, er1: 4.3, w: 0.3, h1: 0.17, t: 0.035 };

  test('the energy shares are those of the solver: ∂ln εeff/∂ln εr', () => {
    // W_diel/W = εr·∂C/∂εr / C (the field is stationary in the energy)
    const sh = dielShares(ms, 3);
    const d = 1e-3;
    const e0 = compute(ms, [2, 3]).best.eeff, e1 = compute({ ...ms, er1: ms.er1 * (1 + d) }, [2, 3]).best.eeff;
    const ref = Math.log(e1 / e0) / Math.log(1 + d);
    expect(sh.lower).toBeCloseTo(ref, 3);
    expect(sh.air).toBeCloseTo(1 - sh.lower, 12);
    expect(sh.air).toBeGreaterThan(0.1); // a microstrip has a good part of its field in the air
    expect(sh.air).toBeLessThan(0.15);
    // with solder mask: part of it in the mask; a stripline has none in air
    const m = dielShares({ ...ms, mask: true }, 2);
    expect(m.mask).toBeGreaterThan(0.02);
    expect(m.lower + m.upper + m.between + m.mask + m.air).toBeCloseTo(1, 12);
    const sl = dielShares({ ...DEFAULT_PARAMS, topology: 'stripline', diff: true, h1: 0.2, h2: 0.2, symmetric: true }, 2);
    expect(sl.air).toBe(0);
    expect(sl.lower + sl.upper).toBeCloseTo(1, 12);
    expect(sl.lower).toBeGreaterThan(0.35);
    expect(sl.upper).toBeGreaterThan(0.35);
  }, 60000);

  test('each dielectric of a linked trace gets its loss tangent, the line their energy-weighted mean', () => {
    const s = structuredClone(presetStackup('8l')); // L1 S, L2 P, L3 S, L4 P, …, L7 P, L8 S
    s.diel.forEach((d, i) => (d.tand = 0.01 * (i + 1)));
    // L3: stripline, H₁ towards the plane below (L4), H₂ towards L2
    expect(traceTands(s, 'stripline', 2, undefined, 0)).toMatchObject({ lower: 0.03, upper: 0.02 });
    // L1: microstrip on the plane below; L8: on the plane above (mirrored)
    expect(traceTands(s, 'microstrip', 0, undefined, 0).lower).toBeCloseTo(0.01, 12);
    expect(traceTands(s, 'microstrip', 7, undefined, 0).lower).toBeCloseTo(0.07, 12);
    // the segment's tanδ: air takes none
    const sh = { lower: 0.6, upper: 0.2, between: 0, mask: 0, air: 0.2 };
    expect(effTand(sh, { lower: 0.02, upper: 0.01, between: 0.5, mask: 0.5 })).toBeCloseTo(0.014, 12);
    const model = { ...traceSummary(compute(ms, [1]), 'k', true), diel: sh };
    const seg = segOf({ kind: 'trace', key: 'k', params: ms, tand: 0.02, tands: uniformTands(0.02), len: 10 }, { trace: () => model, via: () => undefined }, { ...DEFAULT_CHANNEL, diff: false })!;
    expect(seg.kind === 'line' && seg.tand).toBeCloseTo(0.016, 12);
    // a model from before (without shares) keeps the material's
    const old = segOf({ kind: 'trace', key: 'k', params: ms, tand: 0.02, tands: uniformTands(0.02), len: 10 }, { trace: () => ({ ...model, diel: undefined }), via: () => undefined }, { ...DEFAULT_CHANNEL, diff: false })!;
    expect(old.kind === 'line' && old.tand).toBe(0.02);
  });
});

describe('channel page', () => {
  const st8 = presetStackup('8l');
  const t1: TraceProfile = {
    id: 't1', name: '', params: { ...DEFAULT_PARAMS }, target: 50, targetDiff: 100, link: { id: st8.cu[0].id, layer: 0, name: 'L1' }, overrides: [],
  };
  const prj = { traces: [t1], vias: [] };
  const ch = (els: unknown[], extra = {}) => sanitizeChannel({ ...DEFAULT_CHANNEL, elements: els, ...extra });
  const summary = { key: '', precise: true, diff: false, z0: 50, eeff: 3.5, zodd: 50, eeffOdd: 3.5, relErr: 0 };

  test('store: adding, moving, removing elements, one undo step each', () => {
    const s = new ChStore();
    const a = s.addElement({ kind: 'trace', ref: 't1', len: 30 });
    const b = s.addElement({ kind: 'via', ref: 'v1' });
    const c = s.addElement({ kind: 'part', name: '', c: 0.2, l: 0, r: 0 }, 1);
    const ids = () => s.params.elements.map((e) => e.id);
    expect(ids()).toEqual([a, c, b]);
    s.moveElement(c, 1);
    expect(ids()).toEqual([a, b, c]);
    s.moveElement(a, -1); // already first
    expect(ids()).toEqual([a, b, c]);
    s.removeElement(b);
    expect(ids()).toEqual([a, c]);
    s.undo();
    expect(ids()).toEqual([a, b, c]);
    s.undo();
    expect(ids()).toEqual([a, c, b]);
    s.redo();
    expect(ids()).toEqual([a, b, c]);
    const d = s.duplicateElement(a)!;
    expect(ids()).toEqual([a, d, b, c]);
    expect(s.params.elements[1]).toMatchObject({ kind: 'trace', ref: 't1', len: 30 });
    s.updateElement(a, { len: 12 });
    expect(s.params.elements[0]).toMatchObject({ len: 12 });
    s.reset();
    expect(s.params.elements).toHaveLength(0);
    s.undo();
    expect(s.params.elements).toHaveLength(4);
  });

  test('evaluated: impedances, reflections, the same key as the report', () => {
    const models = { trace: () => summary, via: () => undefined, isPending: () => false, error: () => undefined };
    const p = ch([{ kind: 'trace', ref: 't1', len: 30 }, { kind: 'part', c: 0.3 }, { kind: 'line', z: 60, eeff: 3, len: 10, tand: 0 }]);
    const ev = evaluate(p, prj, st8, models);
    expect(ev.complete).toBe(true);
    expect(ev.error).toBeUndefined();
    expect(ev.key).toBe(channelRow({ id: 'c', name: '', params: p }, prj, st8).key);
    expect(ev.items[0].z).toBe(50);
    expect(ev.items[1].delay).toBeNull(); // a capacitance alone takes no time
    expect(ev.items[2].gamma).toBeCloseTo(10 / 110, 9);
    expect(ev.an!.summary.delay).toBeCloseTo((30 * Math.sqrt(3.5) + 10 * Math.sqrt(3)) / C0, 6);
    expect(ev.windows).toHaveLength(3);
    expect(ev.sweep!.f.length).toBeGreaterThan(100);
    // the eye's opening is what its levels say
    const e = ev.an!.eye;
    expect(e.top - e.bottom).toBeCloseTo(e.height, 9);
    expect(e.span[1] - e.span[0]).toBeCloseTo(e.width, 6);
    // differential: lines are entered with their differential impedance and shown so
    const d = evaluate(ch([{ kind: 'line', z: 100, eeff: 3, len: 10, tand: 0 }], { diff: true }), prj, st8, models);
    expect(d.zk).toBe(2);
    expect(d.items[0].z).toBe(100);
    expect(d.items[0].gamma).toBeCloseTo(0, 9);
  });

  test('evaluated while models are missing or failed', () => {
    const p = ch([{ kind: 'trace', ref: 't1', len: 30 }, { kind: 'line', z: 50, eeff: 3, len: 10, tand: 0 }]);
    const pending = evaluate(p, prj, st8, { trace: () => undefined, via: () => undefined, isPending: () => true, error: () => undefined });
    expect(pending.complete).toBe(false);
    expect(pending.error).toBeUndefined();
    expect(pending.items[0].pending).toBe(true);
    expect(pending.an).toBeUndefined();
    const failed = evaluate(p, prj, st8, { trace: () => undefined, via: () => undefined, isPending: () => false, error: () => 'kein Netz' });
    expect(failed.error).toBe('Leiterbahn 1: Konnte nicht berechnet werden: kein Netz');
    expect(evaluate(ch([]), prj, st8, { trace: () => undefined, via: () => undefined, isPending: () => false, error: () => undefined }).error).toBe('Der Kanal ist leer');
  });

  test('labels of neighbouring elements do not overlap', () => {
    const xs = [0, 30, 60, 200];
    const texts = ['1 Leiterbahn L1', '2 Via', '3 ESD-Schutz', '4 Leiterbahn L6'];
    const out = fitRow(xs, texts, 6, -100, 400);
    for (let i = 1; i < xs.length; i++) expect((out[i - 1].length * 6) / 2 + (out[i].length * 6) / 2).toBeLessThanOrEqual(xs[i] - xs[i - 1] + 1e-9);
    expect(out[3]).toBe(texts[3]); // room enough
    expect(out[1]).toMatch(/^2/); // the number stays
    expect(fitRow([50], ['kurz'], 6, 0, 100)).toEqual(['kurz']);
  });
});

describe('conductor losses', () => {
  const rs1 = Math.sqrt((Math.PI * 1e9 * MU0) / SIGMA_CU);

  test('skin depth and roughness', () => {
    expect(skinDepth(1e9, SIGMA_CU) * 1e6).toBeCloseTo(2.09, 2);
    expect(roughness(1e9, SIGMA_CU, 0)).toBe(1);
    // where the skin depth is twice the roughness: 1 + 1/e
    const f = 1 / (Math.PI * MU0 * SIGMA_CU * (2e-6) ** 2);
    expect(roughness(f, SIGMA_CU, 1)).toBeCloseTo(1 + Math.exp(-1), 9);
    let last = 1;
    for (const g of [0.1, 1, 5, 20, 100]) {
      const k = roughness(g * 1e9, SIGMA_CU, 1);
      expect(k).toBeGreaterThanOrEqual(last);
      expect(k).toBeLessThan(2);
      last = k;
    }
    expect(last).toBeGreaterThan(1.9);
  });

  test('resistance: √f when smooth, the DC value at low frequencies', () => {
    const [r1, x1] = condZ(1e9, 1e-3, 0, SIGMA_CU, 0);
    expect(r1).toBeCloseTo((rs1 / MU0) * 1e-3, 9);
    expect(x1).toBeCloseTo(r1, 9);
    expect(condZ(4e9, 1e-3, 0, SIGMA_CU, 0)[0] / r1).toBeCloseTo(2, 9);
    // 0.1 × 0.035 mm²
    const rdc = 1 / (SIGMA_CU * 0.0035e-6);
    expect(condZ(0, 1e-3, 0.0035, SIGMA_CU, 0)[0]).toBeCloseTo(rdc, 6);
    expect(condZ(1e3, 1e-3, 0.0035, SIGMA_CU, 0)[0] / rdc).toBeCloseTo(1, 3);
  });

  test('Wheeler from the field: a wide strip is a parallel-plate line', () => {
    // the plate width from the solver's own impedance in vacuum: Z = η0·h/w_eff, R = 2·Rs/w_eff
    const p = { ...DEFAULT_PARAMS, w: 4, h1: 0.1, t: 0.01, mask: false, etchDelta: 0, er1: 1 };
    const z = compute(p, [2, 3]).best.z0;
    const weff = (376.73 * 0.1) / z;
    const r = condZ(1e9, condModel(p, [2, 3]).dLdn, 0, SIGMA_CU, 0)[0];
    expect(r / ((2 * rs1) / (weff * 1e-3))).toBeGreaterThan(0.93);
    expect(r / ((2 * rs1) / (weff * 1e-3))).toBeLessThan(1.03);
    // a 50 Ω microstrip: near the rule of thumb R ≈ Rs/w (α ≈ 36/(w[mil]·Z0) dB/in at 1 GHz)
    const m = { ...DEFAULT_PARAMS, w: 0.33 };
    const cm = condModel(m, [2, 3]);
    const rm = condZ(1e9, cm.dLdn, 0, SIGMA_CU, 0)[0];
    expect(rm / (rs1 / 0.33e-3)).toBeGreaterThan(0.8);
    expect(rm / (rs1 / 0.33e-3)).toBeLessThan(1.25);
    expect(cm.area).toBeCloseTo((0.035 * (0.33 + 0.33 - 2 * 0.0125)) / 2, 6);
    // a pair has the odd mode, too
    expect(condModel({ ...DEFAULT_PARAMS, diff: true, w: 0.2, s: 0.18 }, [2, 3]).dLdnOdd).toBeGreaterThan(0);
  });

  test('in the chain: attenuation α = R/(2Z), the DC level, the line with its own α_c', () => {
    const cond = { dLdn: 4e-3, area: 0.0035, sigma: SIGMA_CU, rq: 0 };
    const seg: Seg = { kind: 'line', z: 50, eeff: 3.5, len: 500, tand: 0, cond };
    const r10 = condZ(10e9, cond.dLdn, cond.area, SIGMA_CU, 0)[0];
    const l = lineLoss(seg, 10);
    expect(l.total).toBeCloseTo(l.cond, 9);
    expect(l.cond).toBeCloseTo((20 / Math.LN10) * (r10 / 100) * 0.5, 1);
    expect(dB(chainS([seg], 10, 50).s21)).toBeCloseTo(-l.total, 1);
    expect(dB(chainS(withoutCond([seg]), 10, 50).s21)).toBeCloseTo(0, 6);
    // at the lowest frequencies the DC resistance in series (the step's skin-effect tail takes far longer than its window)
    const rdc = (1 / (SIGMA_CU * 0.0035e-6)) * 0.5;
    expect(mag(chainS([seg], 0, 50).s21)).toBeCloseTo(100 / (100 + rdc), 3);
    const t = chainTime([seg], 50, 30);
    expect(t.v2[t.v2.length - 1]).toBeLessThan(1);
    // a line with its attenuation given at 1 GHz grows with √f
    const st = presetStackup('8l');
    const seg2 = segOf({ kind: 'line', z: 50, eeff: 3, len: 500, tand: 0, ac: 2 }, { trace: () => undefined, via: () => undefined }, { ...DEFAULT_CHANNEL, diff: false })!;
    expect(seg2.kind === 'line' && seg2.cond).toBeTruthy();
    // (α = R/(2Z) to first order; the exact γ is a little lower)
    expect(lineLoss(seg2 as Extract<Seg, { kind: 'line' }>, 1).cond).toBeCloseTo(1, 1);
    expect(lineLoss(seg2 as Extract<Seg, { kind: 'line' }>, 4).cond).toBeCloseTo(2, 1);
    const off = segOf({ kind: 'line', z: 50, eeff: 3, len: 500, tand: 0, ac: 2 }, { trace: () => undefined, via: () => undefined }, { ...DEFAULT_CHANNEL, cond: false })!;
    expect(off.kind === 'line' && off.cond).toBeFalsy();
    expect(st.cu.length).toBe(8);
  });

  test('evaluated: the conductors lower |S21|, the curve without them stays', () => {
    const st8 = presetStackup('8l');
    const t1: TraceProfile = { id: 't1', name: '', params: { ...DEFAULT_PARAMS }, target: 50, targetDiff: 100, link: { id: st8.cu[0].id, layer: 0, name: 'L1' }, overrides: [] };
    const summary = { key: '', precise: true, diff: false, z0: 50, eeff: 3.5, zodd: 50, eeffOdd: 3.5, relErr: 0, cond: { dLdn: 4e-3, area: 0.01 } };
    const models = { trace: () => summary, via: () => undefined, isPending: () => false, error: () => undefined };
    const p = sanitizeChannel({ ...DEFAULT_CHANNEL, rate: 20, elements: [{ kind: 'trace', ref: 't1', len: 200 }] });
    const ev = evaluate(p, { traces: [t1], vias: [] }, st8, models);
    expect(ev.sweep0).toBeDefined();
    const n = ev.sweep!.f.length - 1;
    expect(ev.sweep!.s21[n]).toBeLessThan(ev.sweep0!.s21[n] - 1);
    expect(ev.items[0].loss!.cond).toBeGreaterThan(0.5);
    // rough copper (1 µm) loses more than smooth
    const smooth = evaluate({ ...p, rq: 0 }, { traces: [t1], vias: [] }, st8, models);
    expect(ev.items[0].loss!.cond).toBeGreaterThan(smooth.items[0].loss!.cond * 1.5);
    expect(smooth.key).not.toBe(ev.key);
    const off = evaluate({ ...p, cond: false }, { traces: [t1], vias: [] }, st8, models);
    expect(off.sweep0).toBeUndefined();
    expect(off.items[0].loss!.cond).toBe(0);
    expect(off.an!.summary.il).toBeGreaterThan(ev.an!.summary.il);
  });

  test('settings repaired', () => {
    const d = sanitizeChannel({});
    expect([d.cond, d.sigma, d.rq]).toEqual([true, 58, 1]);
    const r = sanitizeChannel({ cond: false, sigma: 1e6, rq: -1, elements: [{ kind: 'line', ac: 1e9 }] });
    expect([r.cond, r.sigma, r.rq]).toEqual([false, 100, 0]);
    expect(r.elements[0]).toMatchObject({ ac: 1000 });
  });
});

describe('aggressors', () => {
  test('peak distortion: the worst case over all bit patterns', () => {
    // noise of a 0 → 1 aggressor step: a negative lobe, then a small positive one
    const n = 400, dt = 1, ui = 50;
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = -0.1 * Math.exp(-(((i - 100) / 15) ** 2)) + 0.03 * Math.exp(-(((i - 160) / 30) ** 2));
    const sp = xtSpread(v, dt, ui);
    expect(sp.lo).toBeLessThan(0);
    expect(sp.hi).toBeGreaterThan(0);
    const s = (t: number) => (t <= 0 ? 0 : t >= n - 1 ? v[n - 1] : v[Math.floor(t)] + (t - Math.floor(t)) * (v[Math.floor(t) + 1] - v[Math.floor(t)]));
    const bits = Math.ceil((n * dt) / ui) + 2;
    // every pattern of the bits that reach the sampling instant, at every phase
    let wide = 0;
    for (let ph = 0; ph < ui; ph += 1) {
      let lo = Infinity, hi = -Infinity;
      for (let m = 0; m < 1 << bits; m++) {
        let x = 0;
        for (let k = 0; k < bits; k++) if ((m >> k) & 1) x += s(ph + k * ui) - s(ph + (k - 1) * ui);
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
      }
      if (Math.abs(ph - sp.phase) < 1e-9) {
        expect(sp.lo).toBeCloseTo(lo, 6);
        expect(sp.hi).toBeCloseTo(hi, 6);
      }
      wide = Math.max(wide, hi - lo);
    }
    expect(sp.hi - sp.lo).toBeCloseTo(wide, 6);
  });

  const st8 = presetStackup('8l');
  const link = (layer: number) => ({ id: st8.cu[layer].id, layer, name: st8.cu[layer].name });
  const t1: TraceProfile = { id: 't1', name: '', params: { ...DEFAULT_PARAMS }, target: 50, targetDiff: 100, link: link(0), overrides: [] };
  const xp = (id: string, patch: Partial<XtalkProfile> = {}): XtalkProfile => ({ id, name: '', params: { ...DEFAULT_X }, link: link(0), overrides: [], limit: 3, metric: 'max', ...patch });
  const prj = { traces: [t1], vias: [], xtalks: [xp('x1'), xp('xd', { params: { ...DEFAULT_X, diff: true, vicSame: true } }), xp('x3', { link: link(2) })] };
  const ch = (els: unknown[], extra = {}) => sanitizeChannel({ ...DEFAULT_CHANNEL, rate: 10, elements: els, ...extra });
  const summary = { key: '', precise: true, diff: false, z0: 50, eeff: 3.5, zodd: 50, eeffOdd: 3.5, relErr: 0 };
  const xe = xtalkEffective(prj.xtalks[0], st8).params;
  const sol = xtSol(xe, [2, 3]);
  const models = (xt = true) => ({ trace: () => summary, via: () => undefined, xtalk: () => (xt ? sol : undefined), isPending: () => !xt, error: () => undefined });

  test('a channel with an aggressor: its noise is the crosstalk tool’s, it closes the eye', () => {
    const p = ch([{ kind: 'trace', ref: 't1', len: 100, xt: { ref: 'x1', len: 100, dir: 'fext' } }]);
    const r = resolveChannel(p, prj, st8);
    const inp = r.items[0].input!;
    expect(inp.kind === 'trace' && inp.xt?.key).toMatch(/^xs:/);
    expect(r.items[0].xtWarn).toBeUndefined();
    const ev = evaluate(p, prj, st8, models());
    expect(ev.complete).toBe(true);
    expect(ev.items[0].xtUsed).toBe(true);
    const xt = ev.an!.xt!;
    expect(xt.parts).toHaveLength(1);
    expect(xt.parts[0].peak).toBeCloseTo(analyse(sol.C, sol.Cv, sol.layout, { ...xe, len: 100, rise: p.rise, term: 'matched' }).fig.fext, 6);
    const sm = ev.an!.summary;
    expect(sm.xt).toBeCloseTo(xt.x, 12);
    expect(sm.eyeHX).toBeCloseTo(Math.max(0, sm.eyeH - xt.x), 12);
    expect(sm.eyeHX!).toBeLessThan(sm.eyeH);
    // the report computes the same channel
    expect(channelRow({ id: 'c', name: '', params: p }, prj, st8).key).toBe(ev.key);
    expect(evaluate(ch([{ kind: 'trace', ref: 't1', len: 100 }]), prj, st8, models()).key).not.toBe(ev.key);
    // a shorter coupled length: less far-end crosstalk; against the channel: the near end
    const half = evaluate(ch([{ kind: 'trace', ref: 't1', len: 100, xt: { ref: 'x1', len: 30, dir: 'fext' } }]), prj, st8, models());
    expect(half.an!.xt!.parts[0].peak).toBeLessThan(xt.parts[0].peak * 0.6);
    const next = evaluate(ch([{ kind: 'trace', ref: 't1', len: 100, xt: { ref: 'x1', len: 100, dir: 'next' } }]), prj, st8, models());
    expect(next.an!.xt!.parts[0].peak).toBeCloseTo(analyse(sol.C, sol.Cv, sol.layout, { ...xe, len: 100, rise: p.rise, term: 'matched' }).fig.next, 6);
    // coupled no longer than the trace
    const long = resolveChannel(ch([{ kind: 'trace', ref: 't1', len: 40, xt: { ref: 'x1', len: 100, dir: 'fext' } }]), prj, st8);
    expect(long.items[0].input?.kind === 'trace' && long.items[0].input.xt?.len).toBe(40);
    // while the cross-section is solved nothing is shown yet
    const wait = evaluate(p, prj, st8, models(false));
    expect(wait.complete).toBe(false);
    expect(wait.items[0].pending).toBe(true);
    expect(wait.items[0].xtPending).toBe(true);
  });

  test('aggressors that do not fit are left out with a note', () => {
    const one = (xt: unknown) => resolveChannel(ch([{ kind: 'trace', ref: 't1', len: 50, xt }]), prj, st8).items[0];
    const gone = one({ ref: 'nope', len: 50 });
    expect(gone.xtWarn).toMatch(/gibt es nicht mehr/);
    expect(gone.input?.kind === 'trace' && gone.input.xt).toBeFalsy();
    const pair = one({ ref: 'xd', len: 50 });
    expect(pair.xtWarn).toMatch(/Opfer.*differenziell.*single-ended/);
    expect(pair.input?.kind === 'trace' && pair.input.xt).toBeFalsy();
    const other = one({ ref: 'x3', len: 50 });
    expect(other.xtWarn).toMatch(/L3.*L1/);
    expect(other.input?.kind === 'trace' && other.input.xt).toBeTruthy();
    expect(other.xt?.layerText).toBe('L3');
    // repaired from storage
    const p = sanitizeChannel({ elements: [{ kind: 'trace', ref: 't1', len: 10, xt: { ref: 'x1', len: -4, dir: 'x' } }, { kind: 'trace', ref: 't1', len: 10, xt: { len: 3 } }] });
    expect(p.elements[0]).toMatchObject({ xt: { ref: 'x1', len: 0, dir: 'fext' } });
    expect('xt' in p.elements[1]).toBe(false);
  });
});
