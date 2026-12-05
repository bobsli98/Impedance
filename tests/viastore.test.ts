import { test, expect, beforeAll } from 'vitest';
import { presetStackup, loadStackup, type Stackup } from '../src/suite/stackup';
import { DEFAULT_VIA } from '../src/via/defaults';
import { DEFAULT_QUICK } from '../src/suite/stackup';

// The store touches browser globals; give it minimal stand-ins.
let mod: typeof import('../src/via/store');
beforeAll(async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = globalThis;
  g.location = { hash: '', href: 'http://localhost/via.html' };
  g.history = { replaceState: () => {} };
  const mem = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
  };
  mod = await import('../src/via/store');
});

const thicker = (s: Stackup): Stackup => {
  const c = structuredClone(s);
  c.diel[1].h += 0.1;
  return c;
};

test('undo in one via profile does not turn back a stackup changed meanwhile', () => {
  let t = 0;
  const now = performance.now;
  performance.now = () => (t += 1000);
  const s = new mod.ViaStore();
  const st0 = presetStackup('8l');
  const state = { params: { ...DEFAULT_VIA }, mode: 'shared' as const, quick: { ...DEFAULT_QUICK } };

  // profile B: a change in the shared stackup
  s.setStack(st0);
  s.loadState(state, 'B');
  s.setParams({ antipad: 1.0 });

  // profile A edits the shared stackup (saved for the suite)
  s.loadState(state, 'A');
  const st1 = thicker(st0);
  s.setStack(st1);
  expect(loadStackup()).toEqual(st1);

  // back in B, undo takes back the antipad only
  s.loadState({ ...state, params: s.params }, 'B');
  s.undo();
  expect(s.params.antipad).toBe(DEFAULT_VIA.antipad);
  expect(loadStackup()).toEqual(st1);
  expect(s.stack).toEqual(st1);

  // in A, its own stackup edit can still be undone (it is A's step)
  s.loadState(state, 'A');
  expect(s.canUndo).toBe(true);

  // a change from another tab is not undone either
  s.setParams({ drill: 0.3 });
  const st2 = thicker(st1);
  localStorage.setItem('suite-stackup', JSON.stringify(st2));
  s.refreshShared(st2);
  s.undo();
  expect(s.params.drill).toBe(DEFAULT_VIA.drill);
  expect(loadStackup()).toEqual(st2);
  performance.now = now;
});

test('a via keeps its layers when layers are inserted into the shared stackup', async () => {
  const { insertLayerBelow } = await import('../src/suite/stackup');
  const { viaEffective } = await import('../src/suite/reportData');
  const s = new mod.ViaStore();
  const st0 = presetStackup('8l');
  s.loadState({ params: { ...DEFAULT_VIA, kind: 'blind', from: 0, to: 2, entry: 0, exit: 2 }, mode: 'shared', quick: { ...DEFAULT_QUICK } }, 'V');
  s.setStack(st0);
  expect([s.params.entry, s.params.exit]).toEqual([0, 2]);
  const saved = s.state; // what the profile stores

  // a layer below L1: the via now runs L1 → (old L3, now 4th layer)
  const st1 = structuredClone(st0);
  insertLayerBelow(st1, 0);
  s.setStack(st1);
  expect(s.params.exit).toBe(3);
  expect(s.stack.cu[s.params.exit].id).toBe(st0.cu[2].id);
  // undo puts the stackup back and the via with it
  s.undo();
  expect(s.stack.cu.length).toBe(8);
  expect(s.params.exit).toBe(2);
  s.redo();
  expect(s.params.exit).toBe(3);
  // a stored profile finds its layers too (report, tabs, loading it)
  expect(viaEffective(saved, st1).params.exit).toBe(3);
  s.loadState(saved, 'V');
  expect(s.params.exit).toBe(3);
});
