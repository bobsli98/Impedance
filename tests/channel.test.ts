import { describe, test, expect } from 'vitest';
import { chainS, chainSweep, chainTime, segDelay, segWindows, zOfRho, eyeOf, prbs7, dB, C0, type Seg } from '../src/channel/model';
import { sParams } from '../src/via/line';
import { computeVia } from '../src/via/compute';
import { DEFAULT_VIA } from '../src/via/defaults';
import { presetStackup, DEFAULT_QUICK } from '../src/suite/stackup';
import { sanitizeChannel, resolveChannel, segOf, channelKey, channelAutoName, chainText, layerTand } from '../src/channel/resolve';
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
    expect(r.items[0].tandFrom).toBe('Lagenaufbau');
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
    const segs = r.items.map((i) => segOf(i.input!, { trace: (k) => traces.get(k), via: () => v.odd }, false)!);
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
