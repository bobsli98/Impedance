import { test, expect, beforeAll } from 'vitest';
import { sanitize, isShown, NUM_DEFS } from '../src/app/paramDefs';
import { DEFAULT_PARAMS } from '../src/app/defaults';
import type { Params } from '../src/core/types';

// The store touches browser globals; give it a minimal stand-in.
let mod: typeof import('../src/app/store');
beforeAll(async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = globalThis;
  const state = { v: 1, u: 'furlong', p: { topology: 'coax', w: '0.25', evil: '<script>', diff: 'yes' } };
  const hash = btoa(JSON.stringify(state)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  g.location = { hash: '#p=' + hash, href: 'http://localhost/#p=' + hash };
  mod = await import('../src/app/store');
});

test('sanitize repairs untrusted parameters', () => {
  const p = { ...DEFAULT_PARAMS, topology: 'banana', etchMode: 7, w: 'abc', h1: -5, diff: 1, foo: 'bar' } as unknown as Params;
  sanitize(p);
  expect(p.topology).toBe('microstrip');
  expect(p.etchMode).toBe('delta');
  expect(isFinite(p.w) && p.w > 0).toBe(true);
  expect(p.h1).toBeGreaterThan(0);
  expect(p.diff).toBe(true);
  expect('foo' in p).toBe(false);
  const b = { ...DEFAULT_PARAMS, topology: 'broadside', diff: false } as Params;
  sanitize(b);
  expect(b.diff).toBe(true);
});

test('a shared link with invalid content falls back to safe values', () => {
  const s = new mod.Store();
  expect(s.ui.unit).toBe('mm');
  expect(s.params.topology).toBe('microstrip');
  expect(s.params.w).toBe(0.25);
  expect(s.params.diff).toBe(true);
  expect('evil' in s.params).toBe(false);
});

test('sanitizeUI keeps valid values and drops the rest', () => {
  const ui = mod.sanitizeUI({ unit: 'mil', precision: 'ultra' as never, target: NaN, lens: 'off', colormap: 'turbo', showMesh: 'yes' as never });
  expect(ui.unit).toBe('mil');
  expect(ui.precision).toBe(mod.DEFAULT_UI.precision);
  expect(ui.target).toBe(mod.DEFAULT_UI.target);
  expect(ui.lens).toBe('off');
  expect(ui.colormap).toBe('turbo');
  expect(ui.showMesh).toBe(mod.DEFAULT_UI.showMesh);
});

test('a whole drag is one undo step', () => {
  const s = new mod.Store();
  const w0 = s.params.w;
  expect(s.canUndo).toBe(false);
  s.interacting = true;
  for (let i = 1; i <= 5; i++) s.setParams({ w: w0 + i * 0.01 });
  s.interacting = false;
  expect(s.canUndo).toBe(true);
  s.undo();
  expect(s.params.w).toBe(w0);
  expect(s.canUndo).toBe(false);
  expect(s.canRedo).toBe(true);
  s.redo();
  expect(s.params.w).toBeCloseTo(w0 + 0.05, 12);
});

test('simple mode is the default level and hides only expert parameters', () => {
  expect(mod.sanitizeUI({}).level).toBe('simple');
  expect(mod.sanitizeUI({ level: 'expert' }).level).toBe('expert');
  expect(mod.sanitizeUI({ level: 'guru' as never }).level).toBe('simple');
  const p: Params = { ...DEFAULT_PARAMS, topology: 'microstrip', diff: true, mask: true };
  const simple = NUM_DEFS.filter((d) => isShown(d, p, false)).map((d) => d.key);
  const expert = NUM_DEFS.filter((d) => isShown(d, p, true)).map((d) => d.key);
  expect(simple).toEqual(['w', 's', 't', 'h1', 'er1']);
  expect(expert).toEqual(expect.arrayContaining(['etchDelta', 'maskEr', 'c1', 'c2', 'c3']));
});

test('links from older versions: unequal widths and the flipped microstrip are dropped', () => {
  const p = { ...DEFAULT_PARAMS, topology: 'microstrip', diff: true, equalWidths: false, w2: 0.5, invert: true } as unknown as Params;
  sanitize(p);
  for (const k of ['w2', 'equalWidths', 'invert']) expect(k in p).toBe(false);
});

test('links from older versions: the rectangle mode becomes Δ = 0', () => {
  const p = { ...DEFAULT_PARAMS, etchMode: 'none', etchDelta: 0.02 } as unknown as Params;
  sanitize(p);
  expect(p.etchMode).toBe('delta');
  expect(p.etchDelta).toBe(0);
});

// ---------------------------------------------------------------- link to the shared stackup
test('a linked trace: overrides stay local, undo keeps the current stackup', async () => {
  const { presetStackup } = await import('../src/suite/stackup');
  // every edit its own undo step (edits within 600 ms are merged)
  let t = 0;
  const now = performance.now;
  performance.now = () => (t += 1000);
  const s = new mod.Store();
  s.setParams({ ...DEFAULT_PARAMS });
  const st = presetStackup('8l');
  s.stack = st;
  s.linkTo(2); // L3: stripline between L2 and L4
  expect(s.params.topology).toBe('stripline');
  const h1 = s.params.h1, er1 = s.params.er1;
  expect(s.overrides).toEqual([]);

  // a local change is an override, the stackup is not touched
  s.setParams({ h1: 0.3 });
  expect(s.overrides).toEqual(['h1']);
  expect(st.diel[2].h).toBeCloseTo(h1, 12);
  // typing the stackup's value again ends the override
  s.setParams({ h1 });
  expect(s.overrides).toEqual([]);
  s.setParams({ w: 0.11 });

  // the stackup changes; undo takes back the width, not the stackup
  const st2 = structuredClone(st);
  st2.diel[2].er = 3.5;
  s.refreshStack(st2);
  expect(s.params.er1).toBeCloseTo(3.5, 12);
  s.undo();
  expect(s.params.w).not.toBe(0.11);
  expect(s.params.er1).toBeCloseTo(3.5, 12);
  expect(s.params.er1).not.toBeCloseTo(er1, 6);
  expect(s.link?.name).toBe('L3');
  performance.now = now;
});

test('another line type releases the link', async () => {
  const { presetStackup } = await import('../src/suite/stackup');
  const s = new mod.Store();
  s.stack = presetStackup('8l');
  const notes: string[] = [];
  s.onNotice = (m) => notes.push(m);
  s.linkTo(2);
  expect(s.link?.name).toBe('L3');
  s.setParams({ topology: 'microstrip' });
  expect(s.link).toBeNull();
  expect(notes[0]).toMatch(/gelöst/);
  s.undo();
  expect(s.link?.name).toBe('L3');
});
