// The layer stack tab: its list model, the shared stackup it writes, and its exchange formats.
import { describe, test, expect } from 'vitest';
import { partsEquivalent, sanitizeStackup, touching, electricalStack, gapDiel, type StackPart, type Stackup } from '../src/suite/stackup';
import { traceFromLayer } from '../src/suite/traceLink';
import { viaKey } from '../src/suite/project';
import {
  flatten, unflatten, checkRows, insertAt, removeAt, moveRow, renumberRows, isSymmetric, isCopper, defaultsOf, freshId, metrics, advice, TAB_PRESETS,
  type Row, type TabState,
} from '../src/stack/model';
import { fromLegacy, toLegacy, ipc2581 } from '../src/stack/exchange';
import { remarksHTML, sheetHTML } from '../src/stack/sheet';
import { DEFAULT_LIBRARY, dkDfAt, parseLibrary } from '../src/stack/materials';
import { DEFAULT_VIEW } from '../src/stack/draw';

const part = (id: string, type: StackPart['type'], um: number, er: number, tand: number): StackPart => ({ id, type, h: um / 1000, er, tand });
const flexGap = (): StackPart[] => [part('a1', 'adhesive', 25, 3.2, 0.015), part('p1', 'polyimide', 25, 3.5, 0.002), part('a2', 'adhesive', 25, 3.2, 0.015)];
const preset = (id: string): TabState => TAB_PRESETS.find((p) => p.id === id)!.make();
const types = (rows: Row[]) => rows.map((r) => r.type).join(',');
const copperIds = (rows: Row[]) => rows.filter((r) => isCopper(r.type)).map((r) => r.id);

describe('several sheets between two copper layers', () => {
  test('one equivalent dielectric: thicknesses add, εr in series, tan δ by field energy', () => {
    const e = partsEquivalent(flexGap());
    expect(e.h).toBeCloseTo(0.075, 12);
    expect(e.er).toBeCloseTo(0.075 / (0.05 / 3.2 + 0.025 / 3.5), 5);
    expect(e.er).toBeCloseTo(3.294118, 5);
    const w = 0.05 / 3.2 + 0.025 / 3.5;
    expect(e.tand).toBeCloseTo((0.05 * 0.015 / 3.2 + 0.025 * 0.002 / 3.5) / w, 5);
    // polyimide carries copper: the gap counts as a core
    expect(e.type).toBe('core');
    expect(partsEquivalent([part('x', 'prepreg', 100, 4, 0.02)]).type).toBe('prepreg');
  });

  test('sanitize: the sheets set the values; one sheet follows the dielectric', () => {
    const s = sanitizeStackup({
      preset: 'custom',
      cu: [{ id: 'a', name: 'L1', role: 'signal', t: 0.035 }, { id: 'b', name: 'L2', role: 'plane', t: 0.035 }, { id: 'c', name: 'L3', role: 'signal', t: 0.035 }],
      diel: [
        { type: 'prepreg', h: 9, er: 9, tand: 0.1, parts: flexGap() },
        { type: 'core', h: 0.2, er: 4.5, tand: 0.02, parts: [{ ...part('q', 'prepreg', 100, 3, 0.01), material: 'X' }] },
      ],
    });
    expect(s.diel[0].h).toBeCloseTo(0.075, 9);
    expect(s.diel[0].er).toBeCloseTo(3.294118, 5);
    expect(s.diel[0].type).toBe('core');
    // one sheet: the dielectric's own fields win (other tools edit only those)
    expect(s.diel[1].parts).toHaveLength(1);
    expect(s.diel[1].parts![0]).toMatchObject({ type: 'core', h: 0.2, er: 4.5, tand: 0.02, material: 'X' });
  });

  test('the tools see the equivalent layer and the sheet the copper touches', () => {
    const s = sanitizeStackup({
      preset: 'custom',
      cu: [{ id: 'a', name: 'L1', role: 'signal', t: 0.018 }, { id: 'b', name: 'L2', role: 'plane', t: 0.018 }],
      diel: [{ type: 'core', h: 1, er: 1, tand: 0, parts: flexGap() }],
    });
    const m = traceFromLayer(s, 0, { topology: 'microstrip', diff: false });
    expect('patch' in m).toBe(true);
    if ('patch' in m) {
      expect(m.patch.h1).toBeCloseTo(0.075, 9);
      expect(m.patch.er1).toBeCloseTo(3.294118, 5);
    }
    expect(touching(s.diel[0], 'top')).toMatchObject({ type: 'prepreg', er: 3.2 });
    expect(touching(s.diel[0], 'bottom')).toMatchObject({ type: 'prepreg', er: 3.2 });
  });

  test('etched side of a stripline: the sheet next to the copper, not the whole gap', () => {
    const cu = [
      { id: 'a', name: 'L1', role: 'plane' as const, t: 0.018 },
      { id: 'b', name: 'L2', role: 'signal' as const, t: 0.018 },
      { id: 'c', name: 'L3', role: 'plane' as const, t: 0.018 },
    ];
    // a core above L2, but the sheet touching it is prepreg: no core next to L2, so 'lower'
    const s = sanitizeStackup({
      preset: 'custom',
      cu,
      diel: [
        { type: 'core', h: 0.2, er: 4, tand: 0.02, parts: [part('k', 'core', 100, 4.4, 0.02), part('p', 'prepreg', 100, 4, 0.02)] },
        { type: 'prepreg', h: 0.2, er: 4, tand: 0.02, parts: [part('q', 'prepreg', 200, 4, 0.02)] },
      ],
    });
    expect(s.diel[0].type).toBe('core');
    const m = traceFromLayer(s, 1, { topology: 'stripline', diff: false });
    expect('patch' in m && m.patch.traceOn).toBe('lower');
    // the core turned round: it touches L2 from above, the trace was etched on it
    const s2 = sanitizeStackup({ ...s, diel: [{ ...s.diel[0], parts: [...s.diel[0].parts!].reverse() }, s.diel[1]] });
    const m2 = traceFromLayer(s2, 1, { topology: 'stripline', diff: false });
    expect('patch' in m2 && m2.patch.traceOn).toBe('upper');
    // εr right at the layer (resin flows round the trace): the prepreg sheet it touches,
    // even when the gap as a whole counts as a core
    const s3 = sanitizeStackup({ ...s, diel: [s.diel[0], { type: 'core', h: 0.2, er: 4.6, tand: 0.02, parts: [part('r', 'core', 200, 4.6, 0.02)] }] });
    expect(s3.diel[0].type).toBe('core');
    expect(gapDiel(s3, 1).er).toBeCloseTo(4, 9);
  });

  test('documentation does not make results stale', () => {
    const s = unflatten(preset('4l-std'));
    const p = { entry: 0 } as never;
    const edited: Stackup = { ...s, doc: { ...s.doc!, name: 'Other', remarks: '# x' }, diel: s.diel.map((d) => ({ ...d, parts: d.parts?.map((q) => ({ ...q, material: 'Y' })) })) };
    expect(viaKey(edited, p)).toBe(viaKey(s, p));
    expect(electricalStack(s).diel[0]).toEqual({ type: s.diel[0].type, h: s.diel[0].h, er: s.diel[0].er, tand: s.diel[0].tand });
  });
});

describe('the list of the tab', () => {
  test('every template is a valid build-up and survives the round trip', () => {
    for (const p of TAB_PRESETS) {
      const st = p.make();
      expect(checkRows(st.rows), p.id).toBeNull();
      const s = unflatten(st);
      const back = flatten(s);
      expect(types(back.rows), p.id).toBe(types(st.rows));
      expect(back.rows.map((r) => r.h), p.id).toEqual(st.rows.map((r) => r.h));
      expect(unflatten(back), p.id).toEqual(s);
    }
  });

  test('outer layers (mask, coverlay) are documentation, not part of the electrical stack', () => {
    const s = unflatten(preset('flex4'));
    expect(s.doc!.top!.map((p) => p.type)).toEqual(['polyimide', 'adhesive']);
    expect(s.doc!.bot!.map((p) => p.type)).toEqual(['adhesive', 'polyimide']);
    expect(s.cu).toHaveLength(4);
    expect(s.diel[1].parts).toHaveLength(3);
    expect(s.diel[1].h).toBeCloseTo(0.075, 9);
  });

  test('checks: two copper layers, a dielectric in each gap, finish only outside', () => {
    const st = preset('4l-std');
    expect(checkRows(st.rows.filter((r) => !isCopper(r.type)).concat(st.rows.filter((r) => isCopper(r.type)).slice(0, 1)))).toMatch(/zwei Kupferlagen/);
    const noDiel = st.rows.filter((_, i) => i !== 2);
    expect(checkRows(noDiel)).toMatch(/fehlt eine Isolationsschicht/);
    const fin: Row = { id: 'f', name: '', ...defaultsOf('finish') };
    const inner = [...st.rows.slice(0, 3), fin, ...st.rows.slice(3)];
    expect(checkRows(inner)).toMatch(/Oberfläche/);
  });

  test('copper names follow the order, suffixes stay', () => {
    const rows = preset('4l-std').rows;
    const used = new Set(rows.map((r) => r.id));
    const block: Row[] = [
      { id: freshId(used, 'd'), name: '', ...defaultsOf('core') },
      { id: freshId(used, 'c'), name: '', ...defaultsOf('signal') },
    ];
    const out = insertAt(rows, 4, block, true, used);
    expect(out.filter((r) => isCopper(r.type)).map((r) => r.name)).toEqual(['L1_TOP', 'L2_GND', 'L3', 'L4', 'L5_PWR', 'L6_BOT']);
    expect(isSymmetric(out)).toBe(true);
    const r2 = out.map((r) => ({ ...r, name: r.name === 'L3' ? 'TOP2' : r.name }));
    renumberRows(r2);
    expect(r2.filter((r) => isCopper(r.type)).map((r) => r.name)).toContain('TOP2');
  });

  test('symmetric remove takes the twin along', () => {
    const rows = preset('4l-std').rows;
    const out = removeAt(rows, 0, true);
    expect(types(out)).toBe('signal,prepreg,plane,core,plane,prepreg,signal');
  });

  test('symmetric move: the twin moves to the mirrored place, no layer changes its kind', () => {
    const st = preset('flex4');
    const rows = st.rows;
    expect(isSymmetric(rows)).toBe(true);
    // coverlay adhesive (row 1) above the coverlay polyimide (row 0)
    const out = moveRow(rows, 1, 0, true);
    expect(isSymmetric(out)).toBe(true);
    expect(copperIds(out)).toEqual(copperIds(rows));
    expect(out[0].type).toBe('adhesive');
    expect(out[out.length - 1].type).toBe('adhesive');
    expect(out.map((r) => r.id).sort()).toEqual(rows.map((r) => r.id).sort());
    // a sheet of the middle gap within it
    // a sheet of the middle gap past its twin: the two change places
    const mid = moveRow(rows, 5, 8, true);
    expect(isSymmetric(mid)).toBe(true);
    expect(types(mid)).toBe(types(rows));
    expect([mid[5].id, mid[7].id]).toEqual([rows[7].id, rows[5].id]);
    // the middle sheet has no twin: it moves alone, the build-up is no longer symmetric
    const alone = moveRow(rows, 6, 5, true);
    expect(types(alone.slice(4, 9))).toBe('plane,polyimide,adhesive,adhesive,plane');
    expect(moveRow(rows, 6, 6, true)).toBe(rows);
    // without symmetry: one row only
    const one = moveRow(rows, 1, 0, false);
    expect(one[0].type).toBe('adhesive');
    expect(one[one.length - 2].type).toBe('adhesive');
  });

  test('metrics and notes', () => {
    const st = preset('4l-std');
    const m = metrics(st);
    expect(m.total).toBeCloseTo(1.546, 9);
    expect(m.signals).toBe(2);
    expect(m.planes).toBe(2);
    expect(m.balanced).toBe(true);
    expect(advice(st)).toEqual([]);
    const bare = { ...st, rows: st.rows.slice(1) };
    expect(advice(bare).join(' ')).toMatch(/keinen Lötstopplack darüber/);
  });
});

describe('exchange', () => {
  test('suite JSON of the original tool: save and load again', () => {
    const st = preset('4l-std');
    st.doc.remarks = '# Notes\n- **ENIG**';
    const json = JSON.parse(JSON.stringify(toLegacy(st, DEFAULT_VIEW, DEFAULT_LIBRARY)));
    expect(json.stackup[1]).toMatchObject({ name: 'L1_TOP', type: 'Signal', thickness: 35 });
    const r = fromLegacy(json);
    expect('state' in r).toBe(true);
    if (!('state' in r)) return;
    const a = st.rows, b = r.state.rows;
    expect(types(b)).toBe(types(a));
    expect(b.map((x) => [x.name, x.h, x.er, x.tand, x.material, x.cloth, x.resin])).toEqual(a.map((x) => [x.name, x.h, x.er, x.tand, x.material, x.cloth, x.resin]));
    expect(r.state.doc).toMatchObject({ name: st.doc.name, remarks: st.doc.remarks });
    expect(r.state.doc.vias).toHaveLength(1);
    expect(r.state.doc.vias[0]).toMatchObject({ name: 'TH Via', drill: 0.3, fill: 'epoxy' });
    // the via spans the same copper layers
    const at = (id: string) => b.findIndex((x) => x.id === id);
    expect([at(r.state.doc.vias[0].from), at(r.state.doc.vias[0].to)]).toEqual([1, 7]);
    expect(r.state.doc.press).toHaveLength(1);
    expect(r.library?.length).toBe(DEFAULT_LIBRARY.lib.length);
  });

  test('files that are no build-up are refused', () => {
    expect(fromLegacy({})).toHaveProperty('error');
    expect(fromLegacy({ stackup: [{ type: 'Signal', thickness: 35 }] })).toHaveProperty('error');
    // markup in names is dropped
    const r = fromLegacy({ stackup: [{ id: 1, type: 'Signal', name: '<b>L1', thickness: 35 }, { id: 2, type: 'Core', thickness: 200, dk: 4.5, df: 0.02 }, { id: 3, type: 'Plane', thickness: 35 }] });
    expect('state' in r && r.state.rows[0].name).toBe('bL1');
  });

  test('IPC-2581: one stackup layer per sheet, thicknesses in mm', () => {
    const st = preset('4l-std');
    const x = ipc2581(st, new Date('2026-01-02T03:04:05Z'));
    expect(x.startsWith('<?xml')).toBe(true);
    expect(x.match(/<StackupLayer /g)?.length).toBe(st.rows.length);
    expect(x).toContain('<IPC-2581 revision="C"');
    // balanced tags
    for (const tag of ['IPC-2581', 'Content', 'Ecad', 'CadData', 'Stackup']) {
      const open = x.match(new RegExp(`<${tag}[ >]`, 'g'))?.length ?? 0;
      expect(open, tag).toBe(x.match(new RegExp(`</${tag}>`, 'g'))?.length ?? 0);
    }
  });

  test('remarks and the sheet: markdown, no markup from the text', () => {
    const h = remarksHTML('# Head\n**bold** <img src=x onerror=alert(1)>');
    expect(h).toContain('<b>bold</b>');
    expect(h).not.toContain('<img');
    const st = preset('flex4');
    st.doc.name = '<script>x</script>';
    const sheet = sheetHTML(st, 'data:image/png;base64,AA', 'um', new Date('2026-01-02'));
    expect(sheet).not.toContain('<script>x');
    expect(sheet).toContain('Ersatz');
  });

  test('material library: Dk and Df between the given frequencies', () => {
    const lib = parseLibrary([{ id: 'm', material: 'M', type: 'Prepreg', thickness: 75, freqSpecs: [{ freqGHz: 1, dk: 4, df: 0.01 }, { freqGHz: 10, dk: 3.8, df: 0.012 }] }]);
    expect(lib).toHaveLength(1);
    const v = dkDfAt(lib![0], 5.5);
    expect(v.dk).toBeCloseTo(3.9, 9);
    expect(v.df).toBeCloseTo(0.011, 9);
    expect(parseLibrary({ nope: 1 })).toBeNull();
  });
});
