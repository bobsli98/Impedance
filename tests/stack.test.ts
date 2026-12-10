// The layer stack tab: its list model, the shared stackup it writes, and its exchange formats.
import { describe, test, expect } from 'vitest';
import { partsEquivalent, sanitizeStackup, touching, electricalStack, gapDiel, spanTol, zoneStack, stackLayers, type StackPart, type Stackup } from '../src/suite/stackup';
import { traceFromLayer, linkedTolerances } from '../src/suite/traceLink';
import { viaKey, makeLink, linkedValues, linkLabel, relink } from '../src/suite/project';
import { DEFAULT_PARAMS } from '../src/app/defaults';
import {
  flatten, unflatten, checkRows, insertAt, removeAt, moveRow, renumberRows, isSymmetric, isCopper, defaultsOf, freshId, metrics, advice, TAB_PRESETS,
  embedInto, pressLoss, effectiveRows, removeRows, duplicateRows, protectEffect, protectLabel, compareStates,
  checkState, zoneState, mainState, inheritZones, setInZone, zoneSummaries, bendFactor,
  type Row, type TabState,
} from '../src/stack/model';
import { fromLegacy, toLegacy, ipc2581, fromFileSheets } from '../src/stack/exchange';
import { remarksHTML, sheetHTML, layersCSV } from '../src/stack/sheet';
import { profilesFromLegacy } from '../src/stack/traces';
import { readIpc2581 } from '../src/board/ipc2581';
import type { FileSheet } from '../src/board/types';
// written by the original stackup tool (exportIPC2581, made for Cadence Allegro) for the same build-ups
import allegro4l from './fixtures/allegro-4l-std.xml?raw';
import allegroFlex from './fixtures/allegro-flex4.xml?raw';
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
    expect(advice(st).filter((a) => a.level === 'warn')).toEqual([]);
    const bare = { ...st, rows: st.rows.slice(1) };
    expect(advice(bare).map((a) => a.text).join(' ')).toMatch(/keinen Lötstopplack darüber/);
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

describe('pressing, copper as built', () => {
  const idx = (st: TabState, name: string) => st.rows.findIndex((r) => r.name === name);

  test('inner copper sinks into the prepreg next to it; outer copper is etched after pressing', () => {
    const st = preset('4l-std');
    const r = st.rows;
    expect(embedInto(r, idx(st, 'L1_TOP'))).toBeNull();
    expect(embedInto(r, idx(st, 'L4_BOT'))).toBeNull();
    // L2 lies between prepreg (above) and core (below): it was etched on the core
    expect(embedInto(r, idx(st, 'L2_GND'))).toBe(idx(st, 'L2_GND') - 1);
    expect(embedInto(r, idx(st, 'L3_PWR'))).toBe(idx(st, 'L3_PWR') + 1);
    // a plane keeps 90 % of its copper: the prepreg fills 10 % of 18 µm
    const loss = pressLoss(r);
    expect(loss.get(idx(st, 'L2_GND') - 1)).toBeCloseTo(0.1 * 0.018, 12);
    // a signal layer with 30 % copper next to it takes more resin
    r[idx(st, 'L2_GND')] = { ...r[idx(st, 'L2_GND')], fill: 0.3 };
    expect(pressLoss(r).get(idx(st, 'L2_GND') - 1)).toBeCloseTo(0.7 * 0.018, 12);
  });

  test('pressed thicknesses go into the total and the shared stackup; the tab keeps the nominal ones', () => {
    const st = preset('4l-std');
    expect(metrics(st).total).toBeCloseTo(1.546, 9);
    st.doc.pressed = true;
    expect(metrics(st).total).toBeCloseTo(1.546 - 2 * 0.0018, 9);
    const eff = effectiveRows(st);
    const pp = eff.find((r) => r.type === 'prepreg')!;
    expect(pp.h).toBeCloseTo(0.1982, 9);
    expect(pp.hNom).toBeCloseTo(0.2, 9);
    const shared = unflatten(st);
    expect(shared.diel[0].h).toBeCloseTo(0.1982, 9);
    // back in the tab: nominal again, pressing still on
    const back = flatten(sanitizeStackup(JSON.parse(JSON.stringify(shared))));
    expect(back.doc.pressed).toBe(true);
    expect(back.rows.filter((r) => r.type === 'prepreg').map((r) => r.h)).toEqual([0.2, 0.2]);
  });

  test('a prepreg never gets thinner than a fifth of its nominal thickness', () => {
    const st = preset('4l-std');
    st.doc.pressed = true;
    const i = st.rows.findIndex((r) => r.name === 'L2_GND');
    st.rows[i] = { ...st.rows[i], h: 0.105, fill: 0 };
    st.rows[i - 1] = { ...st.rows[i - 1], h: 0.05 };
    expect(effectiveRows(st)[i - 1].h).toBeCloseTo(0.01, 9);
  });

  test('outer copper: foil plus plating', () => {
    const st = preset('4l-std');
    const i = st.rows.findIndex((r) => r.name === 'L1_TOP');
    st.rows[i] = { ...st.rows[i], h: 0.018, plating: 0.025 };
    expect(effectiveRows(st)[i].h).toBeCloseTo(0.043, 9);
    const shared = unflatten(st);
    expect(shared.cu[0].t).toBeCloseTo(0.043, 9);
    expect(shared.cu[0].plating).toBeCloseTo(0.025, 9);
    expect(flatten(shared).rows[i]).toMatchObject({ h: 0.018, plating: 0.025 });
    // plating can't be thicker than the copper as built
    const bad = sanitizeStackup({ ...shared, cu: shared.cu.map((c, k) => (k === 0 ? { ...c, plating: 5 } : c)) });
    expect(bad.cu[0].plating!).toBeLessThan(bad.cu[0].t);
  });
});

describe('thickness tolerances', () => {
  const st = preset('4l-std');
  st.doc.tolCore = 8;
  st.doc.tolPrepreg = 12;
  const s = unflatten(st);

  test('over the sheets between two copper layers, copper ± 10 %', () => {
    expect(spanTol(s, 0, 1)).toBe(12);
    expect(spanTol(s, 1, 2)).toBe(8);
    const h = 0.2 + 0.018 + 1.0;
    expect(spanTol(s, 0, 2)).toBeCloseTo(Math.round((1000 * (0.2 * 12 + 0.018 * 10 + 1.0 * 8)) / 100 / h) / 10, 9);
    expect(spanTol({ ...s, doc: undefined }, 0, 1)).toBeNull();
  });

  test('a linked trace gets the tolerance of each height it takes from the stackup', () => {
    // L1: microstrip over L2
    expect(linkedTolerances(s, 0)).toEqual({ h1: 12 });
    // L4 references L3 above: mirrored, H1 is the span L3–L4
    expect(linkedTolerances(s, 3)).toEqual({ h1: 12 });
    expect(linkedTolerances({ ...s, doc: undefined }, 0)).toEqual({});
  });
});

describe('editing several layers', () => {
  test('duplicate a copper layer: it comes with a dielectric, the list stays a build-up', () => {
    const st = preset('4l-std');
    const used = new Set(st.rows.map((r) => r.id));
    const l2 = st.rows.find((r) => r.name === 'L2_GND')!;
    const r = duplicateRows(st.rows, new Set([l2.id]), false, used);
    expect(r.copies).toHaveLength(2);
    expect(r.rows).toHaveLength(st.rows.length + 2);
    expect(checkRows(r.rows)).toBeNull();
    expect(r.rows.filter((x) => isCopper(x.type))).toHaveLength(5);
  });

  test('remove several at once; symmetric: the twins go too', () => {
    const st = preset('4l-std');
    const masks = st.rows.filter((r) => r.type === 'mask');
    expect(removeRows(st.rows, new Set([masks[0].id]), true)).toHaveLength(st.rows.length - 2);
    expect(removeRows(st.rows, new Set(masks.map((m) => m.id)), false)).toHaveLength(st.rows.length - 2);
  });
});

describe('IPC-4761 via protection', () => {
  test('what the types mean for the drawing', () => {
    expect(protectEffect('I-a', 'epoxy')).toEqual({ fill: 'none', capped: false });
    expect(protectEffect('III-b', 'none')).toEqual({ fill: 'epoxy', capped: false });
    expect(protectEffect('VI-a', 'copper')).toEqual({ fill: 'copper', capped: false });
    expect(protectEffect('VII', 'none')).toEqual({ fill: 'epoxy', capped: true });
    expect(protectEffect('', 'none')).toBeNull();
    expect(protectLabel('VII-b')).toBe('gefüllt und überplattiert, beidseitig');
  });
});

describe('loading another build-up', () => {
  test('comparison: per copper layer and per gap when the counts match', () => {
    const a = preset('4l-std');
    const b = preset('4l-std');
    const i = b.rows.findIndex((r) => r.type === 'prepreg');
    b.rows[i] = { ...b.rows[i], h: 0.15, er: 3.6 };
    const c = compareStates(a, b);
    expect(c.copper).toHaveLength(4);
    expect(c.gaps).toHaveLength(3);
    expect(c.gaps[0]).toMatchObject({ ha: 0.2, hb: 0.15 });
    expect(c.gaps[0].erb).toBeCloseTo(3.6, 9);
    expect(c.totalA - c.totalB).toBeCloseTo(0.05, 9);
    const other = compareStates(a, preset('8l'));
    expect([other.cuA, other.cuB, other.copper.length]).toEqual([4, 8, 0]);
  });

  test('IPC-2581: what we write comes back as the same build-up', () => {
    const st = preset('4l-std');
    const b = readIpc2581(ipc2581(st));
    const r = fromFileSheets(b.stack.sheets ?? [], 'x');
    expect('rows' in r).toBe(true);
    if (!('rows' in r)) return;
    expect(r.rows.map((x) => (isCopper(x.type) ? 'cu' : x.type))).toEqual(st.rows.map((x) => (isCopper(x.type) ? 'cu' : x.type)));
    expect(r.rows.map((x) => x.h)).toEqual(st.rows.map((x) => x.h));
    expect(metrics(r).total).toBeCloseTo(metrics(st).total, 9);
  });

  test('sheets without thickness get defaults and a remark; fewer than two copper layers are refused', () => {
    const sh = (kind: FileSheet['kind'], t: number, name = ''): FileSheet => ({ name, t, er: kind === 'copper' || kind === 'plane' ? null : 4, tand: null, kind, material: '' });
    const r = fromFileSheets([sh('copper', 0.035, 'TOP'), sh('core', 0), sh('plane', 0.035, 'GND')], 'b');
    expect('rows' in r && r.rows.map((x) => x.type)).toEqual(['signal', 'core', 'plane']);
    expect('rows' in r && r.doc.remarks).toMatch(/1 Schichten ohne Dicke/);
    expect(fromFileSheets([sh('copper', 0.035), sh('core', 0.2)], 'b')).toHaveProperty('error');
  });

  test('suite JSON: pressing and plating survive, layerConfigs become linked trace profiles', () => {
    const st = preset('4l-std');
    st.doc.pressed = true;
    const i = st.rows.findIndex((r) => r.name === 'L1_TOP');
    st.rows[i] = { ...st.rows[i], h: 0.018, plating: 0.025 };
    const json = JSON.parse(JSON.stringify(toLegacy(st, DEFAULT_VIEW, DEFAULT_LIBRARY))) as { stackup: { id: number; name: string; thickness: number }[]; layerConfigs: Record<string, unknown> };
    // the original tool sees the thicknesses as built
    expect(json.stackup[1].thickness).toBeCloseTo(43, 9);
    expect(json.stackup[2].thickness).toBeCloseTo(198.2, 9);
    const top = json.stackup[1].id, bot = json.stackup[7].id;
    json.layerConfigs = {
      [top]: { activeMode: 'single', single: { w: 300, s: 200, ef: 0.25, targetZ: 50 } },
      [bot]: { activeMode: 'diff', diff: { w: 120, s: 150, ef: 0, targetZ: 90 } },
    };
    const r = fromLegacy(json);
    expect('state' in r).toBe(true);
    if (!('state' in r)) return;
    expect(r.state.doc.pressed).toBe(true);
    expect(r.state.rows[i]).toMatchObject({ h: 0.018, plating: 0.025 });
    expect(r.state.rows.filter((x) => x.type === 'prepreg').map((x) => x.h)).toEqual([0.2, 0.2]);
    expect(r.traces).toHaveLength(2);
    expect(r.traces[0]).toMatchObject({ layer: r.state.rows[i].id, diff: false, w: 0.3, ef: 0.25, target: 50 });
    const shared = unflatten(r.state);
    const at = (t: { layer: string }) => {
      const k = shared.cu.findIndex((c) => c.id === t.layer);
      return k >= 0 ? k : null;
    };
    const p = profilesFromLegacy(r.traces, shared, at, []);
    expect(p.skipped).toBe(0);
    expect(p.profiles).toHaveLength(2);
    expect(p.profiles[0].params).toMatchObject({ topology: 'microstrip', w: 0.3, widthRef: 'base', etchMode: 'factor', etchFactor: 4 });
    expect(p.profiles[0].params.t).toBeCloseTo(0.043, 9);
    expect(p.profiles[1].params).toMatchObject({ diff: true, w: 0.12, s: 0.15, etchMode: 'delta', etchDelta: 0 });
    expect(p.profiles[1].targetDiff).toBe(90);
    // a second import adds nothing
    expect(profilesFromLegacy(r.traces, shared, at, p.profiles).profiles).toHaveLength(0);
  });
});

describe('CSV of the layers', () => {
  test('German: semicolons, decimal commas unquoted, only text with a separator in quotes', () => {
    const st = preset('4l-std');
    st.rows[0] = { ...st.rows[0], material: 'Lack; grün' };
    const csv = layersCSV(st, 'um', ';');
    const lines = csv.replace(/^﻿/, '').split('\r\n');
    expect(lines[1].split(';')[0]).toBe('#');
    expect(lines[2]).toContain('"Lack; grün"');
    expect(csv).toContain(';3,8;');
    expect(csv).not.toContain('"3,8"');
    expect(lines.some((l) => l.startsWith('Gesamt;') && l.includes('1546'))).toBe(true);
  });
});

describe('IPC-2581 for Cadence Allegro', () => {
  // nominal thicknesses, no plating: what the original tool knows
  const nominal = (id: string): TabState => {
    const st = preset(id);
    st.doc.pressed = false;
    st.rows = st.rows.map((r) => ({ ...r, plating: undefined }));
    return st;
  };
  const at = new Date('2026-01-01T00:00:00Z');

  test('the same file as the original tool, byte for byte', () => {
    expect(ipc2581(nominal('4l-std'), at)).toBe(allegro4l);
    expect(ipc2581(nominal('flex4'), at)).toBe(allegroFlex);
  });

  test('pressed prepreg and plated copper go in as built', () => {
    const st = nominal('4l-std');
    st.doc.pressed = true;
    const i = st.rows.findIndex((r) => r.name === 'L1_TOP');
    st.rows[i] = { ...st.rows[i], h: 0.018, plating: 0.025 };
    const x = ipc2581(st, at);
    expect(x).toContain('<StackupLayer layerOrGroupRef="TOP" thickness="0.0430"');
    expect(x).toContain('<StackupLayer layerOrGroupRef="DIELECTRIC_INDEX_2" thickness="0.1982"');
  });
});

describe('rigid-flex zones', () => {
  // rows of the preset: 0 mask, 1 L1, 2 core, 3 prepreg, 4 PI, 5 adhesive (coverlay), 6 L2, 7 PI core, 8 L3,
  // 9 adhesive, 10 PI (coverlay), 11 prepreg, 12 core, 13 L4, 14 mask; z1 rigid (all copper), z2 flex
  const rf = () => preset('rigid-flex4');
  const outs = (rows: Row[]) => rows.map((r) => r.out ?? []);
  const at = new Date('2026-01-01T00:00:00Z');

  test('the shared stackup: copper and sheets of the first zone, the rest as extra sheets with their place', () => {
    const st = rf();
    const s = unflatten(st);
    expect(s.cu.map((c) => c.name)).toEqual(['L1_TOP', 'L2_GND', 'L3_FLEX', 'L4_BOT']);
    expect(s.doc!.zones!.map((z) => [z.id, z.flex])).toEqual([['z1', false], ['z2', true]]);
    expect(s.doc!.zones![0].out).toEqual([]);
    expect(s.doc!.zones![1].out).toEqual([0, 1, 2, 3, 11, 12, 13, 14].map((i) => st.rows[i].id));
    expect(s.doc!.extra!.map((e) => [e.id, e.after])).toEqual([[st.rows[4].id, st.rows[3].id], [st.rows[5].id, st.rows[4].id], [st.rows[9].id, st.rows[8].id], [st.rows[10].id, st.rows[9].id]]);
    expect(stackLayers(s).map((x) => x.id)).toEqual(st.rows.map((r) => r.id));
    const back = flatten(s);
    expect(back.rows.map((r) => r.id)).toEqual(st.rows.map((r) => r.id));
    expect(outs(back.rows)).toEqual(outs(st.rows));
    expect(back.doc.zones).toEqual([{ id: 'z1', name: 'Starr', flex: false }, { id: 'z2', name: 'Flex', flex: true }]);
    expect(sanitizeStackup(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  test('sanitizing repairs what does not fit', () => {
    const s = unflatten(rf());
    const raw = JSON.parse(JSON.stringify(s)) as Stackup;
    raw.doc!.extra!.push({ id: 'pzz', type: 'adhesive', h: 0.025, er: 3, tand: 0.01, after: 'nope' });
    raw.doc!.zones![0].out = [s.cu[0].id];
    raw.doc!.zones![1].out.push('nope');
    const a = sanitizeStackup(raw);
    expect(a.doc!.extra!.map((e) => e.id)).not.toContain('pzz');
    expect(a.doc!.zones![0].out).toEqual([]);
    expect(a.doc!.zones![1].out).not.toContain('nope');
    // a zone without copper goes, and with it the zones and the sheets only it had
    const bare = JSON.parse(JSON.stringify(s)) as Stackup;
    bare.doc!.zones![1].out.push(...s.cu.map((c) => c.id));
    const b = sanitizeStackup(bare);
    expect(b.doc!.zones).toBeUndefined();
    expect(b.doc!.extra).toBeUndefined();
    expect(stackLayers(b)).toHaveLength(11);
  });

  test('the stack of a zone: its own sheets between its own copper', () => {
    const s = unflatten(rf());
    expect(zoneStack(s, 'z1')).toBe(s);
    expect(zoneStack(s)).toBe(s);
    expect(zoneStack(s, 'z9')).toBeNull();
    const f = zoneStack(s, 'z2')!;
    expect(f.cu.map((c) => c.name)).toEqual(['L2_GND', 'L3_FLEX']);
    expect(f.diel).toHaveLength(1);
    expect(f.diel[0]).toMatchObject({ h: 0.05, er: 3.4, tand: 0.004 });
    expect(f.doc!.top!.map((p) => p.type)).toEqual(['polyimide', 'adhesive']);
    expect(f.doc!.bot!.map((p) => p.type)).toEqual(['adhesive', 'polyimide']);
    expect(f.doc!.zones).toBeUndefined();
  });

  test('checks: copper in the first zone, every layer in a zone, each zone buildable', () => {
    expect(checkState(rf())).toBeNull();
    const a = rf();
    a.rows[6] = { ...a.rows[6], out: ['z1'] };
    expect(checkState(a)).toMatch(/L2_GND: jede Kupferlage gehört zur ersten Zone „Starr“/);
    const b = rf();
    b.rows[4] = { ...b.rows[4], out: ['z1', 'z2'] };
    expect(checkState(b)).toMatch(/gehört zu keiner Zone/);
    const c = rf();
    for (const i of [6, 8]) c.rows[i] = { ...c.rows[i], out: ['z2'] };
    expect(checkState(c)).toBe('Flex: Die Zone braucht mindestens eine Kupferlage');
  });

  test('a new layer takes the zones both neighbours share; copper stays in the first zone', () => {
    const st = rf();
    const ins = (at: number, r: Row) => inheritZones([...st.rows.slice(0, at), r, ...st.rows.slice(at)], new Set([r.id]), st.doc.zones!)[at];
    const sheetRow: Row = { ...st.rows[4], id: 'pnew', out: undefined };
    expect(ins(5, sheetRow).out).toEqual(['z1']);
    expect(ins(4, sheetRow).out).toBeUndefined();
    expect(ins(1, sheetRow).out).toEqual(['z2']);
    expect(ins(5, { ...st.rows[6], id: 'cnew' }).out).toBeUndefined();
    const sym = setInZone(st.rows, 4, 'z1', true, true);
    expect([sym[4].out, sym[10].out]).toEqual([undefined, undefined]);
    expect(setInZone(st.rows, 7, 'z2', false, false)[7].out).toEqual(['z2']);
  });

  test('the state of a zone and of the first zone', () => {
    const st = rf();
    const f = zoneState(st, 'z2');
    expect(f.rows.map((r) => r.type).join(',')).toBe('polyimide,adhesive,plane,polyimide,signal,adhesive,polyimide');
    expect(f.rows.some((r) => r.out)).toBe(false);
    expect(f.doc.zones).toBeUndefined();
    expect(mainState(st).rows).toHaveLength(11);
  });

  test('thickness per zone and a bend radius for the flex zone', () => {
    expect([1, 2, 3, 8].map(bendFactor)).toEqual([6, 12, 24, 24]);
    const [r, f] = zoneSummaries(rf());
    expect(r).toMatchObject({ copper: 4, signals: 3, planes: 1, bend: null });
    expect(r.total).toBeCloseTo(1.402, 9);
    expect(f).toMatchObject({ copper: 2, signals: 1, planes: 1 });
    expect(f.total).toBeCloseTo(0.186, 9);
    expect(f.bend).toBeCloseTo(12 * 0.186, 9);
  });

  test('hints per zone: glass in the flex zone, exposed copper, the bend radius', () => {
    const texts = (st: TabState) => advice(st).map((a) => a.text);
    expect(texts(rf()).find((t) => t.startsWith('Flex: Biegeradius'))).toContain('12 × 0,186 mm = 2,23 mm');
    const glass = rf();
    glass.rows[3] = { ...glass.rows[3], out: undefined };
    expect(texts(glass).some((t) => t.startsWith('Flex: Flexibel, aber mit glasverstärkten Lagen'))).toBe(true);
    const bare = rf();
    bare.rows = bare.rows.filter((r) => !r.out?.includes('z1'));
    expect(texts(bare).filter((t) => t.includes('liegt offen'))).toEqual(['L2_GND [#5]', 'L3_FLEX [#7]'].map((n) => `Flex: ${n} liegt offen: Coverlay (Polyimid mit Kleber) oder flexiblen Lötstopplack vorsehen`));
  });

  test('IPC-2581 for Allegro: one file per zone', () => {
    const st = rf();
    const n = (x: string) => (x.match(/<StackupLayer /g) ?? []).length;
    expect(n(ipc2581(st, at))).toBe(11);
    expect(ipc2581(st, at, 'z1')).toBe(ipc2581(st, at));
    expect(n(ipc2581(st, at, 'z2'))).toBe(7);
  });

  test('sheet and CSV list the layers of each zone with its thickness', () => {
    const st = rf();
    const html = sheetHTML(st, 'data:image/png;base64,', 'um', at);
    expect(html).toContain('Enddicke Starr');
    expect(html).toContain('Dicke Flex');
    expect(html).toContain('flexibel');
    const lines = layersCSV(st, 'um', ';').replace(/^﻿/, '').split('\r\n');
    expect(lines[1].endsWith(';Zonen')).toBe(true);
    expect(lines.find((l) => l.startsWith('7;L2_GND'))!.endsWith(';Starr, Flex')).toBe(true);
    expect(lines).toContain('Gesamt Starr;;;;1402');
    expect(lines).toContain('Gesamt Flex;;flexibel;;186');
  });

  test('links: the zone stack for the physics, the indices of the first zone', () => {
    const s = unflatten(rf());
    const p = { ...DEFAULT_PARAMS };
    const rigid = makeLink(s, 2);
    const flex = makeLink(s, 2, undefined, 'z2');
    expect(makeLink(s, 2, undefined, 'z1')).toEqual(rigid);
    expect(flex).toMatchObject({ layer: 2, zone: 'z2', zoneName: 'Flex' });
    expect([linkLabel(s, rigid), linkLabel(s, flex)]).toEqual(['L3_FLEX (Starr)', 'L3_FLEX (Flex)']);
    const a = linkedValues(s, rigid, p), b = linkedValues(s, flex, p);
    if ('error' in a || 'error' in b) throw new Error('no link');
    expect(a.values).toMatchObject({ topology: 'embedded', h1: 0.05, er1: 3.4, h2: 0.6 });
    expect(a.src.stack).toBe(s);
    // in the flex zone the coverlay is the cover of an embedded microstrip
    expect(b.idx).toBe(2);
    expect([b.src.idx, b.src.stack.cu.length]).toEqual([1, 2]);
    expect(b.values).toMatchObject({ topology: 'embedded', h1: 0.05, er1: 3.4, traceOn: 'lower' });
    expect(b.values.h2).toBeCloseTo(0.05, 9);
    expect(b.values.er2).toBeCloseTo(3.35, 9);
    expect(relink(s, flex, { idx: 2 }).zone).toBe('z2');
    expect(linkedValues(s, { ...flex, zone: 'z9', zoneName: 'Alt' }, p)).toEqual({ error: 'Zone „Alt“ gibt es im Lagenaufbau nicht mehr' });
    const one = rf();
    one.rows[8] = { ...one.rows[8], out: ['z2'] };
    const s1 = unflatten(one);
    expect(linkedValues(s1, makeLink(s1, 1, undefined, 'z2'), p)).toMatchObject({ error: expect.stringMatching(/keine zwei Kupferlagen/) });
  });

  test('an outer layer under coverlay is an embedded microstrip, under solder mask a microstrip', () => {
    const f = zoneStack(unflatten(rf()), 'z2')!;
    const m = traceFromLayer(f, 1, { topology: 'microstrip', diff: false });
    if (!('patch' in m)) throw new Error(m.error);
    expect(m.patch).toMatchObject({ topology: 'embedded', traceOn: 'lower' });
    expect(m.patch.h2).toBeCloseTo(0.05, 9);
    const r = traceFromLayer(unflatten(rf()), 0, { topology: 'microstrip', diff: false });
    if (!('patch' in r)) throw new Error(r.error);
    expect(r.patch.topology).toBe('microstrip');
  });
});

describe('via types of the build-up in the via tool', () => {
  test('kind, span and drill; ring and clearance stay, or start fresh between drilled and laser', async () => {
    const { viaFromStack, stackVias } = await import('../src/via/fromStack');
    const { DEFAULT_VIA } = await import('../src/via/defaults');
    const st = preset('4l-std');
    const cu = st.rows.filter((r) => isCopper(r.type));
    st.doc.vias = [
      { id: 'th', name: 'TH', from: cu[0].id, to: cu[3].id, drill: 0.3, kind: 'auto', fill: 'none', stacked: false, capped: false },
      { id: 'mv', name: 'µV', from: cu[0].id, to: cu[1].id, drill: 0.1, kind: 'auto', fill: 'copper', stacked: false, capped: false },
      { id: 'bb', name: 'Buried', from: cu[2].id, to: cu[1].id, drill: 0.2, kind: 'drilled', fill: 'none', stacked: false, capped: false },
    ];
    const s = unflatten(st);
    expect(stackVias(s).map((x) => [x.v.id, x.a, x.b, x.micro])).toEqual([['th', 0, 3, false], ['mv', 0, 1, true], ['bb', 1, 2, false]]);
    const cur = { ...DEFAULT_VIA, kind: 'through' as const, drill: 0.25, pad: 0.5, antipad: 0.9 };
    expect(viaFromStack(s, 'th', cur)).toMatchObject({ kind: 'through', from: 0, to: 3, drill: 0.3 });
    expect(viaFromStack(s, 'th', cur)!.pad).toBeCloseTo(0.55, 9);
    expect(viaFromStack(s, 'th', cur)!.antipad).toBeCloseTo(0.95, 9);
    const mv = viaFromStack(s, 'mv', cur)!;
    expect(mv).toMatchObject({ kind: 'micro', from: 0, to: 1, drill: 0.1, gndDrill: 0.1 });
    expect(mv.pad).toBeCloseTo(0.25, 9);
    expect(viaFromStack(s, 'bb', cur)).toMatchObject({ kind: 'blind', from: 1, to: 2 });
    expect(viaFromStack(s, 'nope', cur)).toBeNull();
  });
});
