import { describe, test, expect } from 'vitest';
import { presetStackup, quickStackup, signalLayers } from '../src/suite/stackup';
import { sanitizeProject, makeLink, traceKey, type TraceProfile, type Project } from '../src/suite/project';
import { traceEffective, xtalkEffective, viaEffective } from '../src/suite/effective';
import { xtalkFromTrace, viaFromTrace, xtalkHandoff, viaHandoff } from '../src/suite/handoff';
import { DEFAULT_PARAMS } from '../src/app/defaults';
import { DEFAULT_X } from '../src/xtalk/geometry';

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
const project = (p: Partial<Project>): Project => sanitizeProject({ traces: [trace()], ...p });

describe('handoff: crosstalk from a trace', () => {
  test('the aggressor is the trace, the victim built like it, spacing two widths', () => {
    const t = trace({ params: { ...DEFAULT_PARAMS, topology: 'stripline', w: 0.13, h1: 0.15, er1: 3.9 } });
    const x = xtalkFromTrace(t, st8);
    const p = traceEffective(t, st8).params;
    for (const k of Object.keys(DEFAULT_PARAMS) as (keyof typeof p)[]) expect(x.params[k]).toEqual(p[k]);
    expect(x.params.vicSame).toBe(true);
    expect(x.params.gap).toBeCloseTo(0.26, 9);
    expect(x.params.len).toBe(DEFAULT_X.len);
    expect(x.link).toBeNull();
  });

  test('a linked trace keeps its link and overrides', () => {
    const t = trace({ link: makeLink(st8, 2), overrides: ['er1'], params: { ...DEFAULT_PARAMS, topology: 'stripline', er1: 3.1 } });
    const x = xtalkFromTrace(t, st8);
    expect(x.link).toEqual(t.link);
    expect(x.overrides).toEqual(['er1']);
    // what the crosstalk tool computes is the trace's cross-section on that layer
    const e = xtalkEffective(x, st8).params;
    const p = traceEffective(t, st8).params;
    expect([e.h1, e.h2, e.er1, e.t]).toEqual([p.h1, p.h2, p.er1, p.t]);
  });

  test('new, then the same, then updated: one profile per trace', () => {
    const prj = project({});
    const a = xtalkHandoff('t1', prj, st8)!;
    expect(a.how).toBe('new');
    expect(a.profile.from).toBe('t1');
    prj.xtalks.push(a.profile);
    expect(xtalkHandoff('t1', prj, st8)!.how).toBe('same');
    // the crosstalk settings were changed there, the trace here
    prj.xtalks[0] = { ...a.profile, params: { ...a.profile.params, gap: 1.1, len: 80 } };
    prj.traces[0] = trace({ params: { ...DEFAULT_PARAMS, w: 0.22 } });
    const c = xtalkHandoff('t1', prj, st8)!;
    expect(c.how).toBe('update');
    expect(c.profile.id).toBe(a.profile.id);
    expect([c.profile.params.w, c.profile.params.gap, c.profile.params.len]).toEqual([0.22, 1.1, 80]);
    expect(xtalkHandoff('nope', prj, st8)).toBeNull();
  });

  test('a broadside pair is not handed over (there its own halves would be aggressor and victim)', () => {
    const prj = project({ traces: [trace({ params: { ...DEFAULT_PARAMS, topology: 'broadside' } })] });
    expect(xtalkHandoff('t1', prj, st8)).toBeNull();
  });

  test('an untouched default profile is replaced, a used one kept', () => {
    const fresh = sanitizeProject({ traces: [trace()], xtalks: [{ id: 'x0', name: '', params: DEFAULT_X, link: null, overrides: [], limit: 3, metric: 'max' }] });
    const r = xtalkHandoff('t1', fresh, st8)!;
    expect(r.how).toBe('replace');
    expect(r.profile.id).toBe('x0');
    const used = sanitizeProject({ traces: [trace()], xtalks: [{ id: 'x0', name: 'mine', params: DEFAULT_X, link: null, overrides: [], limit: 3, metric: 'max' }] });
    const n = xtalkHandoff('t1', used, st8)!;
    expect(n.how).toBe('new');
    expect(n.profile.id).not.toBe('x0');
  });
});

describe('handoff: via from a trace', () => {
  test('a linked trace: the via starts on its layer of the shared stackup', () => {
    const t = trace({ link: makeLink(st8, 5), params: { ...DEFAULT_PARAMS, topology: 'stripline', w: 0.12 } });
    const v = viaFromTrace(t, st8);
    expect(v.mode).toBe('shared');
    expect(v.params.entry).toBe(5);
    expect(v.params.exit).not.toBe(5);
    expect(signalLayers(st8)).toContain(v.params.exit);
    expect(v.params.traceW).toBe(0.12);
    expect(v.ids).toEqual(st8.cu.map((c) => c.id));
  });

  test('an unlinked trace: a quick board with its εr and copper, microstrip on top, stripline inside', () => {
    const ms = viaFromTrace(trace({ params: { ...DEFAULT_PARAMS, er1: 3.6, t: 0.018 } }), st8);
    expect(ms.mode).toBe('quick');
    expect([ms.quick.er, ms.quick.t]).toEqual([3.6, 0.018]);
    expect(ms.params.entry).toBe(0);
    const sl = viaFromTrace(trace({ params: { ...DEFAULT_PARAMS, topology: 'stripline' } }), st8);
    const q = quickStackup(sl.quick);
    expect(sl.params.entry).toBeGreaterThan(0);
    expect(sl.params.entry).toBeLessThan(q.cu.length - 1);
    expect(q.cu[sl.params.entry].role).toBe('signal');
  });

  test('ports at the trace impedance: the result when it fits, else the target; pairs differential', () => {
    const p = { ...DEFAULT_PARAMS };
    const withResult = trace({ params: p, result: { key: traceKey(traceEffective(trace({ params: p }), st8).params), precise: true, diff: false, z0: 47.26, eeff: 3, relErr: 0 } });
    // exactly the rounded value: it goes into exports such as the Touchstone header
    expect(viaFromTrace(withResult, st8).params.zRef).toBe(47.3);
    const odd = { ...withResult, result: { ...withResult.result!, z0: 50.27 } };
    expect(String(viaFromTrace(odd, st8).params.zRef)).toBe('50.3');
    const stale = { ...withResult, result: { ...withResult.result!, key: 'other' } };
    expect(viaFromTrace(stale, st8).params.zRef).toBe(50);
    const pair = viaFromTrace(trace({ params: { ...DEFAULT_PARAMS, diff: true }, targetDiff: 90 }), st8);
    expect(pair.params.diff).toBe(true);
    expect(pair.params.zRefDiff).toBe(90);
    expect(pair.targetDiff).toBe(90);
  });

  test('taken again: drill and pads stay, the trace side follows', () => {
    const prj = project({ traces: [trace({ link: makeLink(st8, 0) })] });
    const a = viaHandoff('t1', prj, st8)!;
    expect(a.how).toBe('new');
    prj.vias.push({ ...a.profile, params: { ...a.profile.params, drill: 0.3, antipad: 1.1 } });
    expect(viaHandoff('t1', prj, st8)!.how).toBe('same');
    prj.traces[0] = trace({ link: makeLink(st8, 2), params: { ...DEFAULT_PARAMS, topology: 'stripline', w: 0.1 } });
    const c = viaHandoff('t1', prj, st8)!;
    expect(c.how).toBe('update');
    const e = viaEffective(c.profile, st8).params;
    expect([e.entry, e.traceW, e.drill, e.antipad]).toEqual([2, 0.1, 0.3, 1.1]);
  });
});
