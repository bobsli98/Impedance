import { describe, test, expect } from 'vitest';
import { presetStackup, quickStackup, sanitizeStackup, insertLayerBelow, removeLayer, DEFAULT_QUICK, type Stackup } from '../src/suite/stackup';
import {
  sanitizeProject, resolveLink, linkedValues, diffOverrides, applyLink, traceAutoName, viaAutoName, viaStack, fitLink, followLink, linkLabel, linkSource, relink,
  projectFile, parseProjectFile, profilesCSV, deviation, traceKey, type TraceProfile, type ViaProfile, type Project,
} from '../src/suite/project';
import { reportModel, refPlanes, traceRow, isUntouched, inReport } from '../src/suite/reportData';
import { reportHTML } from '../src/suite/report';
import { dualFromLayers, dualPairs } from '../src/suite/traceLink';
import { DEFAULT_PARAMS } from '../src/app/defaults';
import { DEFAULT_VIA } from '../src/via/defaults';
import type { Params } from '../src/core/types';

const st8 = presetStackup('8l'); // L1 S, L2 P, L3 S, L4 P, L5 P, L6 S, L7 P, L8 S

const trace = (patch: Partial<TraceProfile> = {}): TraceProfile => ({
  id: 't1',
  name: '',
  params: { ...DEFAULT_PARAMS },
  target: 50,
  targetDiff: 100,
  link: null,
  overrides: [],
  ...patch,
});
const via = (patch: Partial<ViaProfile> = {}): ViaProfile => ({
  id: 'v1',
  name: '',
  params: { ...DEFAULT_VIA, from: 0, to: 7, entry: 0, exit: 2 },
  mode: 'quick',
  quick: { ...DEFAULT_QUICK },
  target: 50,
  targetDiff: 100,
  ...patch,
});

describe('trace ↔ layer link', () => {
  test('a link finds its layer by index, or by name after the stackup changed', () => {
    expect(resolveLink(st8, { layer: 2, name: 'L3' })).toBe(2);
    // a layer was inserted above: the index moved, the name did not
    const s: Stackup = structuredClone(st8);
    s.cu[2].name = 'SIG_A';
    expect(resolveLink(s, { layer: 2, name: 'SIG_A' })).toBe(2);
    expect(resolveLink(s, { layer: 5, name: 'SIG_A' })).toBe(2);
    // gone, or now a plane
    expect(resolveLink(s, { layer: 2, name: 'L3' })).toBeNull();
    s.cu[2].role = 'plane';
    expect(resolveLink(s, { layer: 2, name: 'SIG_A' })).toBeNull();
  });

  test('a link follows its layer when layers are inserted, renamed or removed', () => {
    const s: Stackup = structuredClone(st8);
    const link = { id: s.cu[2].id, layer: 2, name: 'L3' };
    insertLayerBelow(s, 0); // a new layer below L1: the old L3 is now the fourth
    expect(s.cu[3].id).toBe(link.id);
    expect(s.cu[2].name).toBe('L3'); // the names were renumbered…
    expect(resolveLink(s, link)).toBe(3); // …the link stays with its layer
    s.cu[3].name = 'HS1';
    expect(resolveLink(s, link)).toBe(3);
    removeLayer(s, 3);
    expect(resolveLink(s, link)).toBeNull();
    // ids survive storage; old stackups get the same ids every time
    expect(sanitizeStackup(JSON.parse(JSON.stringify(st8))).cu.map((c) => c.id)).toEqual(st8.cu.map((c) => c.id));
    const old = { ...st8, cu: st8.cu.map(({ name, role, t }) => ({ name, role, t })) };
    expect(sanitizeStackup(old).cu.map((c) => c.id)).toEqual(sanitizeStackup(old).cu.map((c) => c.id));
  });

  test('linked values of an inner layer: stripline between its planes', () => {
    const lv = linkedValues(st8, { layer: 2, name: 'L3' }, { topology: 'microstrip', diff: false });
    if ('error' in lv) throw new Error(lv.error);
    expect(lv.idx).toBe(2);
    expect(lv.topology).toBe('stripline');
    expect(lv.values.h1! + lv.values.h2! + lv.values.t!).toBeGreaterThan(0.4);
    const bad = linkedValues(st8, { layer: 1, name: 'L2' }, { topology: 'microstrip', diff: false });
    expect('error' in bad).toBe(true);
  });

  test('overrides stay, everything else follows the stackup', () => {
    const link = { layer: 2, name: 'L3' };
    const lv = linkedValues(st8, link, DEFAULT_PARAMS);
    if ('error' in lv) throw new Error(lv.error);
    const p: Params = { ...DEFAULT_PARAMS, ...lv.values, h1: 0.3 };
    expect(diffOverrides(p, lv.values)).toEqual(['h1']);

    // the stackup changes: the prepreg below L3 gets thicker and another εr
    const s: Stackup = structuredClone(st8);
    s.diel[2].h += 0.05;
    s.diel[2].er = 3.6;
    const r = applyLink(p, link, ['h1'], s);
    expect(r.error).toBeUndefined();
    expect(r.params.h1).toBe(0.3); // overridden, kept
    expect(r.params.er1).toBeCloseTo(3.6, 9); // followed
    expect(r.params.w).toBe(p.w); // never linked

    // without the override h1 follows as well
    const r2 = applyLink(p, link, [], s);
    expect(r2.params.h1).not.toBe(0.3);
  });

  test('a broken link keeps the values and says why', () => {
    const p = { ...DEFAULT_PARAMS, h1: 0.123 };
    const r = applyLink(p, { layer: 30, name: 'X9' }, [], st8);
    expect(r.idx).toBeNull();
    expect(r.error).toMatch(/X9/);
    expect(r.params.h1).toBe(0.123);
  });

  test('reference planes of a layer', () => {
    expect(refPlanes(st8, 2)).toBe('L2 / L4');
    expect(refPlanes(st8, 0)).toBe('L2');
  });
});

describe('link to two neighbouring layers (broadside / neighbouring layer)', () => {
  // 6 layers: L1 S, L2 P, L3 S, L4 S, L5 P, L6 S – L3/L4 between L2 and L5
  const st6 = presetStackup('6l');
  const TOPO = { microstrip: 'Microstrip', embedded: 'Embedded', stripline: 'Stripline', broadside: 'Broadside' } as const;

  test('neighbouring signal layers between the same planes make a pair', () => {
    expect(dualPairs(st6)).toEqual([[2, 3]]);
    expect(dualPairs(st8)).toEqual([]);
    expect(dualPairs(presetStackup('10l'))).toEqual([[4, 5]]);
    expect(dualPairs(presetStackup('4l'))).toEqual([]);
  });

  test('cross-section of the pair, mirrored when trace 1 lies on the upper layer', () => {
    const s: Stackup = structuredClone(st6);
    s.diel[1].h = 0.25; // core L2–L3 thinner than core L4–L5: not symmetric any more
    s.diel[1].er = 3.9;
    const low = dualFromLayers(s, 3, 2); // trace 1 on L4 (drawn below, as in the stackup)
    if ('error' in low) throw new Error(low.error);
    expect(low.topology).toBe('broadside');
    expect(low.patch.h1).toBeCloseTo(0.3, 9); // L4 → L5
    expect(low.patch.h2).toBeCloseTo(0.25, 9); // L3 → L2
    expect(low.patch.er2).toBeCloseTo(3.9, 9);
    expect(low.patch.hs).toBeCloseTo(0.55, 9);
    expect(low.patch.ers).toBeCloseTo(s.diel[2].er, 9);
    expect(low.patch.coreBetween).toBe(false); // prepreg between L3 and L4
    expect(low.patch.t).toBeCloseTo(0.018, 9);
    const up = dualFromLayers(s, 2, 3); // trace 1 on L3: mirrored
    if ('error' in up) throw new Error(up.error);
    expect(up.patch.h1).toBeCloseTo(0.25, 9);
    expect(up.patch.er1).toBeCloseTo(3.9, 9);
    expect(up.patch.h2).toBeCloseTo(0.3, 9);
    // what is not a pair
    expect(dualFromLayers(st6, 0, 1)).toHaveProperty('error');
    expect(dualFromLayers(st6, 2, 5)).toHaveProperty('error');
    expect(dualFromLayers(st8, 2, 3)).toHaveProperty('error');
    // a core between them
    const c: Stackup = structuredClone(st6);
    c.diel[2].type = 'core';
    expect((dualFromLayers(c, 3, 2) as { patch: Params }).patch.coreBetween).toBe(true);
  });

  test('linked values: two layers for the broadside line type, the first one otherwise', () => {
    const link = { layer: 3, name: 'L4', pair: { layer: 2, name: 'L3' } };
    const bs = linkedValues(st6, link, { topology: 'broadside', diff: true });
    if ('error' in bs) throw new Error(bs.error);
    expect([bs.idx, bs.idx2]).toEqual([3, 2]);
    expect(bs.values.hs).toBeCloseTo(0.55, 9);
    expect(linkSource(st6, bs, 'h1')).toBe('L4');
    expect(linkSource(st6, bs, 'h2')).toBe('L3');
    expect(linkSource(st6, bs, 'hs')).toBe('L3/L4');
    const one = linkedValues(st6, link, { topology: 'stripline', diff: false });
    if ('error' in one) throw new Error(one.error);
    expect(one.idx2).toBeUndefined();
    expect(one.topology).toBe('stripline');
    // the second layer is gone
    const s: Stackup = structuredClone(st6);
    s.cu[2].role = 'plane';
    const gone = linkedValues(s, link, { topology: 'broadside', diff: true });
    expect('error' in gone && gone.error).toMatch(/L3/);
    expect(linkLabel(st6, link)).toBe('L3/L4'); // in stackup order
    expect(linkLabel(null, link)).toBe('L3/L4');
  });

  test('another line type takes the layers it needs', () => {
    const l3 = { id: st6.cu[2].id, layer: 2, name: 'L3' };
    const paired = fitLink(st6, l3, 'broadside');
    expect(paired).toMatchObject({ layer: 2, pair: { layer: 3, name: 'L4' } });
    expect(fitLink(st6, paired as typeof l3, 'stripline')).toEqual(l3);
    expect(fitLink(st6, l3, 'stripline')).toBe(l3);
    expect(fitLink(st8, { layer: 2, name: 'L3' }, 'broadside')).toHaveProperty('error');
  });

  test('switching the line type re-links, overrides follow, a misfit releases the link', () => {
    const l3 = { id: st6.cu[2].id, layer: 2, name: 'L3' };
    const strip = applyLink({ ...DEFAULT_PARAMS }, l3, [], st6).params;
    expect(strip.topology).toBe('stripline');
    const f = followLink(st6, l3, ['h1'], 'stripline', { ...strip, topology: 'broadside', diff: true }, TOPO);
    expect(f.link?.pair?.name).toBe('L4');
    expect(f.overrides).toEqual([]);
    expect(f.params.hs).toBeCloseTo(0.55, 9);
    expect(f.notice).toMatch(/L3\/L4/);
    // an edit on the pair becomes an override
    const g = followLink(st6, f.link, [], 'broadside', { ...f.params, hs: 0.5 }, TOPO);
    expect(g.link).toBe(f.link);
    expect(g.overrides).toEqual(['hs']);
    expect(g.notice).toBeUndefined();
    // back to stripline: one layer again
    const h = followLink(st6, f.link, [], 'broadside', { ...f.params, topology: 'stripline' }, TOPO);
    expect(h.link).toEqual(l3);
    expect(h.params.h1 + h.params.h2).toBeGreaterThan(0.8); // L3 between L2 and L5: across L4
    // microstrip does not fit L3: released
    const m = followLink(st6, f.link, [], 'broadside', { ...f.params, topology: 'microstrip' }, TOPO);
    expect(m.link).toBeNull();
    expect(m.notice).toBe('Verknüpfung mit L3/L4 gelöst: L3 ergibt eine Stripline');
    // no neighbouring layer: released with the reason
    const n = followLink(st8, { layer: 2, name: 'L3' }, [], 'stripline', { ...DEFAULT_PARAMS, topology: 'broadside' }, TOPO);
    expect(n.link).toBeNull();
    expect(n.notice).toMatch(/keine benachbarte Signallage/);
  });

  test('both layers are found again after the stackup changed', () => {
    const s: Stackup = structuredClone(st6);
    const link = { id: s.cu[3].id, layer: 3, name: 'L4', pair: { id: s.cu[2].id, layer: 2, name: 'L3' } };
    insertLayerBelow(s, 0); // everything below L1 moves down by one
    const r = applyLink({ ...DEFAULT_PARAMS, topology: 'broadside', diff: true }, link, [], s);
    // L1 and the new layer are not planes: L3/L4 (now 4th/5th) still sit between L2 (now 3rd) and L5
    expect([r.idx, r.idx2]).toEqual([4, 3]);
    const moved = relink(s, link, r);
    expect(moved).toMatchObject({ layer: 4, pair: { layer: 3 } });
    expect(moved.name).toBe(s.cu[4].name);
  });

  test('stored with both layers; report and stackup mark both', () => {
    const t = trace({ link: { layer: 3, name: 'L4', pair: { layer: 2, name: 'L3' } }, params: { ...DEFAULT_PARAMS, topology: 'broadside', diff: true } });
    const proj = sanitizeProject({ traces: [t, { ...t, id: 't2', link: { layer: 1, name: 'L2', pair: { layer: 'x' } } }] });
    expect(proj.traces[0].link?.pair).toEqual({ layer: 2, name: 'L3' });
    expect(proj.traces[1].link?.pair).toBeUndefined();
    const row = traceRow(proj.traces[0], st6);
    expect(row.layer).toBe('L3/L4');
    expect([row.layerIdx, row.layerIdx2]).toEqual([3, 2]);
    expect(row.refs).toBe('L2 / L5');
    expect(row.params.topology).toBe('broadside');
    expect(traceAutoName(proj.traces[0], st6)).toMatch(/^L3\/L4/);
    const m = reportModel({ name: '', traces: [{ ...proj.traces[0], name: 'DDR', report: true }], vias: [], xtalks: [], activeTrace: '', activeVia: '', activeXtalk: '', channels: [], activeChannel: '' }, st6);
    const html = reportHTML(m, { unit: 'mm', date: new Date(2026, 0, 1), pending: false });
    const marks = html.match(/<td><b>L[34]<\/b><\/td>.*?<\/tr>/g) ?? [];
    expect(marks).toHaveLength(2);
    for (const r of marks) expect(r).toContain('T1');
  });
});

describe('profiles', () => {
  test('automatic names', () => {
    expect(traceAutoName(trace({ link: { layer: 2, name: 'L3' } }), st8)).toBe('L3 · 50 Ω SE');
    expect(traceAutoName(trace({ params: { ...DEFAULT_PARAMS, diff: true }, targetDiff: 90 }), null)).toBe('Microstrip · 90 Ω Diff');
    expect(traceAutoName(trace({ target: 42.5 }), null)).toBe('Microstrip · 42,5 Ω SE');
    expect(viaAutoName(via(), st8)).toBe('Via L1→L3 · SE');
  });

  test('a via profile is computed in its own board', () => {
    expect(viaStack(via(), st8, quickStackup).preset).toBe('quick');
    expect(viaStack(via({ mode: 'shared' }), st8, quickStackup)).toBe(st8);
  });

  test('stored data is repaired: duplicate ids, bad entries, unknown overrides, results', () => {
    const p = sanitizeProject({
      name: 'x'.repeat(200),
      traces: [
        { id: 'a', params: DEFAULT_PARAMS, link: { layer: 2.2, name: 'L3' }, overrides: ['h1', 'w', 'foo'], result: { key: 'k', precise: true, z0: 50, eeff: '<b>' } },
        { id: 'a', params: DEFAULT_PARAMS, overrides: ['h1'] },
        { id: 'b' },
        'junk',
      ],
      vias: [{ id: 'v', params: DEFAULT_VIA, mode: 'weird', quick: { n: 99 } }],
      activeTrace: 'zzz',
    });
    expect(p.name.length).toBe(80);
    expect(p.traces.length).toBe(2);
    expect(p.traces[0].id).not.toBe(p.traces[1].id);
    expect(p.traces[0].link).toEqual({ layer: 2, name: 'L3' });
    expect(p.traces[0].overrides).toEqual(['h1']);
    expect(p.traces[0].result).toEqual({ key: 'k', precise: true, diff: false, z0: 50 });
    expect(p.traces[1].overrides).toEqual([]); // no link, nothing overridden
    expect(p.vias[0].mode).toBe('quick');
    expect(p.vias[0].quick.n).toBe(24);
    expect(p.activeTrace).toBe(p.traces[0].id);
    expect(sanitizeProject(null)).toEqual({ name: '', traces: [], vias: [], xtalks: [], activeTrace: '', activeVia: '', activeXtalk: '', channels: [], activeChannel: '' });
  });

  test('project file round trip; other files are refused', () => {
    const proj: Project = { name: 'Board A', traces: [trace({ link: { layer: 2, name: 'L3' }, overrides: ['h1'] })], vias: [via()], xtalks: [], activeTrace: 't1', activeVia: 'v1', activeXtalk: '', channels: [], activeChannel: '' };
    const text = JSON.stringify(projectFile(proj, st8));
    const back = parseProjectFile(text);
    expect(back.project.name).toBe('Board A');
    expect(back.project.traces[0].overrides).toEqual(['h1']);
    expect(back.project.vias[0].params.exit).toBe(2);
    expect(back.stackup).toEqual(st8);
    expect(() => parseProjectFile(JSON.stringify({ app: 'Impedance Studio', params: {} }))).toThrow(/Projektdatei/);
    expect(() => parseProjectFile('not json')).toThrow();
  });

  test('layer names cannot carry markup', () => {
    const s = sanitizeStackup({ ...st8, cu: st8.cu.map((c, i) => (i === 2 ? { ...c, name: '<svg onload=x>' } : c)) });
    expect(s.cu[2].name).not.toMatch(/[<>]/);
  });

  test('deviation from the target', () => {
    expect(deviation(55, 50)).toBeCloseTo(10, 9);
    expect(deviation(undefined, 50)).toBeNull();
    expect(deviation(50, 0)).toBeNull();
  });
});

describe('report and CSV', () => {
  const linked = trace({ id: 'tA', name: '=HYPERLINK("x")', link: { layer: 2, name: 'L3' }, overrides: ['h1'], params: { ...DEFAULT_PARAMS, h1: 0.3 } });
  const proj: Project = { name: 'Board <A>', traces: [linked, trace({ id: 'tB', params: { ...DEFAULT_PARAMS, diff: true } })], vias: [via({ report: true }), via({ id: 'v2', mode: 'shared' })], xtalks: [], activeTrace: '', activeVia: '', activeXtalk: '', channels: [], activeChannel: '' };

  test('the model applies the links and keeps only matching results', () => {
    const m = reportModel(proj, st8);
    expect(m.sharedUsed).toBe(true);
    expect(m.traces[0].params.topology).toBe('stripline');
    expect(m.traces[0].params.h1).toBe(0.3);
    expect(m.traces[0].layer).toBe('L3');
    expect(m.traces[0].refs).toBe('L2 / L4');
    expect(m.traces[1].layer).toBe('–');
    expect(m.vias[0].stack.preset).toBe('quick');
    expect(m.vias[1].stack).toBe(st8);
    // a result is used only for the parameters it was computed for
    const key = m.traces[0].key;
    const withResult = { ...linked, result: { key, precise: true, diff: false, z0: 48, eeff: 4, relErr: 1e-4 } };
    expect(traceRow(withResult, st8).result?.z0).toBe(48);
    expect(traceRow({ ...withResult, result: { ...withResult.result, precise: false } }, st8).result).toBeUndefined();
    expect(traceRow({ ...withResult, result: { ...withResult.result, key: traceKey(DEFAULT_PARAMS) } }, st8).result).toBeUndefined();
  });

  test('untouched profiles stay out unless chosen; the choice wins', () => {
    const fresh = trace({ id: 'f' });
    expect(isUntouched('traces', fresh)).toBe(true);
    expect(inReport('traces', fresh)).toBe(false);
    expect(inReport('traces', { ...fresh, report: true })).toBe(true);
    expect(isUntouched('traces', { ...fresh, name: 'GND-Referenz' })).toBe(false);
    expect(isUntouched('traces', { ...fresh, params: { ...DEFAULT_PARAMS, w: 0.25 } })).toBe(false);
    expect(inReport('traces', { ...linked, report: false })).toBe(false);
    expect(isUntouched('vias', via())).toBe(true);
    expect(isUntouched('vias', via({ mode: 'shared' }))).toBe(false);
    expect(isUntouched('vias', via({ quick: { ...DEFAULT_QUICK, n: 6, roles: [] } }))).toBe(false);
    const m = reportModel({ ...proj, traces: [fresh, linked], vias: [via()] }, st8);
    expect(m.traces.map((r) => r.profile.id)).toEqual(['tA']);
    expect(m.vias).toEqual([]);
  });

  test('CSV: semicolons, decimal comma, labels, formulas defused', () => {
    const m = reportModel(proj, st8);
    m.traces[0].result = { key: m.traces[0].key, precise: true, diff: false, z0: 51.234, eeff: 3.9, relErr: 1e-4 };
    const csv = profilesCSV({ stack: st8, traces: m.traces, vias: m.vias, unit: { label: 'mm', toUnit: (v) => v } });
    expect(csv.startsWith('﻿Leiterbahnen\r\n')).toBe(true);
    const rows = csv.split('\r\n');
    const t1 = rows.find((r) => r.startsWith('1;'))!;
    expect(t1.startsWith(`1;"'=HYPERLINK(""x"")";L3;L2 / L4;Stripline;`)).toBe(true); // quoted, kept as text
    expect(t1).toContain(';51,234;');
    expect(t1).toContain(';2,47;'); // deviation in %
    expect(t1.endsWith(';H₁')).toBe(true);
    expect(rows.some((r) => r.startsWith('Vias'))).toBe(true);
    expect(csv).toContain('Lagenaufbau');
  });

  test('report HTML escapes names and marks overrides', () => {
    const m = reportModel(proj, st8);
    const html = reportHTML(m, { unit: 'mm', date: new Date(2026, 11, 5), pending: false });
    expect(html).toContain('Board &lt;A&gt;');
    expect(html).not.toContain('Board <A>');
    expect(html).toContain('<sup>*</sup>');
    expect(html).toContain('T1');
    expect(html).toContain('V2');
    expect(html).toMatch(/@page\s*\{\s*size: A4 landscape/);
  });
});
