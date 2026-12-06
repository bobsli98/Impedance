import { describe, test, expect } from 'vitest';
import { presetStackup, quickStackup, sanitizeStackup, insertLayerBelow, removeLayer, DEFAULT_QUICK, type Stackup } from '../src/suite/stackup';
import {
  sanitizeProject, resolveLink, linkedValues, diffOverrides, applyLink, traceAutoName, viaAutoName, viaStack,
  projectFile, parseProjectFile, profilesCSV, deviation, traceKey, type TraceProfile, type ViaProfile, type Project,
} from '../src/suite/project';
import { reportModel, refPlanes, traceRow, isUntouched, inReport } from '../src/suite/reportData';
import { reportHTML } from '../src/suite/report';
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
    expect(sanitizeProject(null)).toEqual({ name: '', traces: [], vias: [], xtalks: [], activeTrace: '', activeVia: '', activeXtalk: '' });
  });

  test('project file round trip; other files are refused', () => {
    const proj: Project = { name: 'Board A', traces: [trace({ link: { layer: 2, name: 'L3' }, overrides: ['h1'] })], vias: [via()], xtalks: [], activeTrace: 't1', activeVia: 'v1', activeXtalk: '' };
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
  const proj: Project = { name: 'Board <A>', traces: [linked, trace({ id: 'tB', params: { ...DEFAULT_PARAMS, diff: true } })], vias: [via({ report: true }), via({ id: 'v2', mode: 'shared' })], xtalks: [], activeTrace: '', activeVia: '', activeXtalk: '' };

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
