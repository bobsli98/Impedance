import { describe, test, expect } from 'vitest';
import { readIpc2581, fileText } from '../src/board/ipc2581';
import { loadBoard } from '../src/board/load';
import { findPairs } from '../src/board/analyze';
import { at } from '../src/board/raster';
import { evaluate, DEFAULT_TARGETS, type Issue } from '../src/board/evaluate';
import { stackFromFile } from '../src/board/stack';
import { ZModel } from '../src/board/zmodel';
import { demoBoard } from '../src/board/demo';
import { microstripHJ, striplineOffset } from '../src/core/analytic';

// ------------------------------------------------------------------ small files
const head = (units = 'MILLIMETER', layers = '', stack = '') => `<?xml version="1.0" encoding="UTF-8"?>
<IPC-2581 revision="C" xmlns="http://webstds.ipc.org/2581">
<Content roleRef="Owner"><DictionaryLineDesc units="${units}"><EntryLineDesc id="W"><LineDesc lineEnd="ROUND" lineWidth="${units === 'INCH' ? 0.01 : 0.25}"/></EntryLineDesc></DictionaryLineDesc></Content>
<Ecad name="t"><CadHeader units="${units}"/><CadData>${layers}${stack}`;
const tail = `</CadData></Ecad></IPC-2581>`;
const lay = (name: string, fn: string, pol = 'POSITIVE') => `<Layer name="${name}" layerFunction="${fn}" side="INTERNAL" polarity="${pol}"/>`;
const rect = (x0: number, y0: number, x1: number, y1: number) =>
  `<Polygon><PolyBegin x="${x0}" y="${y0}"/><PolyStepSegment x="${x1}" y="${y0}"/><PolyStepSegment x="${x1}" y="${y1}"/><PolyStepSegment x="${x0}" y="${y1}"/><PolyStepSegment x="${x0}" y="${y0}"/></Polygon>`;
const line = (net: string, x0: number, y0: number, x1: number, y1: number) =>
  `<Set net="${net}"><Features><Location x="0" y="0"/><Polyline><PolyBegin x="${x0}" y="${y0}"/><PolyStepSegment x="${x1}" y="${y1}"/><LineDescRef id="W"/></Polyline></Features></Set>`;

describe('IPC-2581 reader', () => {
  test('the example board: layers, stackup, traces, holes', () => {
    const b = readIpc2581(demoBoard());
    expect(b.copper.map((l) => l.name)).toEqual(['TOP', 'GND', 'PWR', 'BOTTOM']);
    expect(b.copper.map((l) => l.fn)).toEqual(['CONDUCTOR', 'PLANE', 'PLANE', 'CONDUCTOR']);
    expect(b.stack.complete).toBe(true);
    b.stack.t.forEach((t) => expect(t).toBeCloseTo(0.035, 6));
    expect(b.stack.diel.map((d) => d.h)).toEqual([0.2, 1.0, 0.2]);
    expect(b.stack.diel.map((d) => d.er)).toEqual([4.2, 4.5, 4.2]);
    expect(b.stack.diel.map((d) => d.core)).toEqual([false, true, false]);
    expect(b.holes).toHaveLength(9);
    for (const h of b.holes) expect([h.from, h.to, h.d]).toEqual([0, 3, 0.3]);
    // RST: three pieces, the middle one narrower
    const rst = b.nets.indexOf('RST');
    const w = [...b.traces.w].filter((_, s) => b.traces.net[s] === rst);
    expect(w).toEqual([0.36, 0.15, 0.36]);
    expect(b.bbox).toEqual([0, 0, 60, 40]);
    expect(b.notes).toEqual([]);
  });

  test('inches are read as millimetres', () => {
    const t = head('INCH', lay('L1', 'SIGNAL') + lay('L2', 'PLANE')) + `<Step name="s"><LayerFeature layerRef="L1">${line('A', 0, 0, 1, 0)}</LayerFeature></Step>` + tail;
    const b = readIpc2581(t);
    expect(b.traces.n).toBe(1);
    expect(b.traces.w[0]).toBeCloseTo(0.254, 9);
    expect(b.traces.xy[2]).toBeCloseTo(25.4, 9);
    // no stackup in the file: the order of the layer list, thicknesses to be entered
    expect(b.copper.map((l) => l.name)).toEqual(['L1', 'L2']);
    expect(b.stack.complete).toBe(false);
    expect(stackFromFile(b.copper, b.stack).guessed).toBe(true);
  });

  test('a negative plane takes the net of the vias that connect to it', () => {
    const vias = [
      [2, 2],
      [18, 2],
      [2, 8],
      [18, 8],
    ];
    const via = (net: string, x: number, y: number) => `<Set net="${net}"><Hole name="h" diameter="0.3" platingStatus="VIA" plusTol="0" minusTol="0" x="${x}" y="${y}"/></Set>`;
    const t =
      head('MILLIMETER', lay('TOP', 'SIGNAL') + lay('GND', 'PLANE', 'NEGATIVE') + `<Layer name="D" layerFunction="DRILL" side="ALL" polarity="POSITIVE"><Span fromLayer="TOP" toLayer="GND"/></Layer>`) +
      `<Step name="s"><Profile>${rect(0, 0, 20, 10)}</Profile>` +
      `<LayerFeature layerRef="TOP">${line('SIG', 1, 5, 19, 5)}</LayerFeature>` +
      // a clearance around the signal via only: what is drawn on a negative layer is removed
      `<LayerFeature layerRef="GND"><Set net="SIG"><Pad><Location x="10" y="2"/><Circle diameter="0.9"/></Pad></Set></LayerFeature>` +
      `<LayerFeature layerRef="D">${vias.map(([x, y]) => via('GND', x, y)).join('')}${via('SIG', 10, 2)}</LayerFeature></Step>` +
      tail;
    const d = loadBoard(t, 't');
    expect(d.layers[1].negative).toBe(true);
    const gnd = d.nets.indexOf('GND');
    // the plane is copper of GND, but not in the clearance
    expect(at(d.grid, d.rasters[1], 5, 5)).toBe(gnd + 1);
    expect(at(d.grid, d.rasters[1], 10, 2)).toBe(0);
    expect(d.plane[gnd]).toBe(1);
    // the trace has the plane below it all along
    const sig = d.nets.indexOf('SIG');
    for (let i = 0; i < d.runs.n; i++) if (d.traces.net[d.runs.seg[i]] === sig) expect([d.runs.refA[i], d.runs.refB[i]]).toEqual([-1, 1]);
  });

  test('holes and pads from padstacks (as Zuken writes them)', () => {
    const t =
      head('MILLIMETER', `<LayerDesc>${lay('C1', 'CONDUCTOR')}</LayerDesc><LayerDesc>${lay('C2', 'CONDUCTOR')}</LayerDesc>`) +
      `<Step name="s"><PadStack net="N1"><LayerHole name="v" diameter="0.2" platingStatus="VIA" x="3" y="4"><Span fromLayer="C1" toLayer="C2"/></LayerHole>` +
      `<LayerPad layerRef="C1"><Location x="3" y="4"/><Circle diameter="0.5"/></LayerPad></PadStack>` +
      `<LayerFeature layerRef="C1">${line('N1', 0, 4, 3, 4)}</LayerFeature></Step>` +
      tail;
    const b = readIpc2581(t);
    expect(b.copper.map((l) => l.name)).toEqual(['C1', 'C2']);
    expect(b.holes).toEqual([{ x: 3, y: 4, d: 0.2, net: b.nets.indexOf('N1'), from: 0, to: 1, plated: true }]);
    const pad = b.copper[0].paint.find((p) => p.shape.k === 'circle');
    expect(pad?.shape).toEqual({ k: 'circle', x: 3, y: 4, r: 0.25 });
  });

  test('gzip and the encoding of the declaration', async () => {
    const text = `<?xml version="1.0" encoding="ISO-8859-1"?><IPC-2581 revision="C"><x a="Ü"/></IPC-2581>`;
    const latin1 = Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
    expect(await fileText(latin1.buffer)).toBe(text);
    const gz = await new Response(new Blob([latin1]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    expect(new Uint8Array(gz)[0]).toBe(0x1f);
    expect(await fileText(gz)).toBe(text);
  });

  test('other files are refused', () => {
    expect(() => loadBoard('<?xml version="1.0"?><svg/>', 'x.svg')).toThrow(/IPC-2581/);
  });
});

describe('pairs by name', () => {
  test('common spellings', () => {
    const nets = ['GND', 'USB_P', 'USB_N', 'CLK+', 'CLK-', 'PCIE_TX0_DP', 'PCIE_TX0_DN', 'USB2_DP', 'USB2_DM', 'CAN_H', 'CAN_L', 'LANE1_P0', 'LANE1_N0', 'RXP', 'RXN', 'VPP', 'SINGLE'];
    const p = findPairs(nets);
    const pairOf = (n: string) => (p[nets.indexOf(n)] >= 0 ? nets[p[nets.indexOf(n)]] : null);
    expect(pairOf('USB_P')).toBe('USB_N');
    expect(pairOf('CLK-')).toBe('CLK+');
    expect(pairOf('PCIE_TX0_DP')).toBe('PCIE_TX0_DN');
    expect(pairOf('USB2_DM')).toBe('USB2_DP');
    expect(pairOf('CAN_H')).toBe('CAN_L');
    expect(pairOf('LANE1_P0')).toBe('LANE1_N0');
    expect(pairOf('RXP')).toBe('RXN');
    expect(pairOf('VPP')).toBeNull();
    expect(pairOf('SINGLE')).toBeNull();
    expect(pairOf('GND')).toBeNull();
  });
});

describe('impedance model', () => {
  test('a top-layer trace over its plane is the microstrip of the trace tool', () => {
    const b = readIpc2581(demoBoard());
    const { stack } = stackFromFile(b.copper, b.stack);
    const m = new ZModel(stack);
    const v = m.get(0, 0.36, -1, 1, -1, 0);
    expect(v.kind).toBe('ms');
    expect(v.hB).toBeCloseTo(0.2, 9);
    expect(v.z).toBeCloseTo(microstripHJ(0.36, 0.2, 0.035, 4.2).z0, 6);
    // between two planes: a stripline, never above the embedded microstrip over either plane
    const s = m.get(1, 0.2, 0, 2, -1, 0);
    expect(s.kind).toBe('sl');
    expect(s.z).toBeLessThan(m.get(1, 0.2, 0, -1, -1, 0).z * 1.001);
    expect(s.z).toBeLessThan(m.get(1, 0.2, -1, 2, -1, 0).z);
    // symmetric: the formula of the trace tool's stripline
    const sym = new ZModel({ ...stack, diel: stack.diel.map((x) => ({ ...x, h: 0.2, er: 4.2 })) }).get(1, 0.15, 0, 2, -1, 0);
    expect(sym.z).toBeCloseTo(striplineOffset(0.15, 0.035, 0.2, 4.2, 0.2, 4.2).z0, 9);
    // no reference: no impedance
    expect(Number.isNaN(m.get(0, 0.36, -1, -1, -1, 0).z)).toBe(true);
  });
});

describe('the check on the example board', () => {
  const d = loadBoard(demoBoard(), 'demo');
  const { stack } = stackFromFile(d.layers, d.stack);
  const ev = evaluate(d, stack, DEFAULT_TARGETS);
  const net = (n: string) => d.nets.indexOf(n);
  const find = (kind: Issue['kind'], n: string) => ev.issues.filter((i) => i.kind === kind && i.net === net(n));
  const layer = (n: string) => d.layers.findIndex((l) => l.name === n);

  test('impedances of the nets', () => {
    const z = (n: string) => ev.nets.find((s) => s.net === net(n))!;
    expect(z('CLK').zMed).toBeGreaterThan(46);
    expect(z('CLK').zMed).toBeLessThan(55);
    expect(z('USB_P').diff).toBe(true);
    expect(z('USB_P').zMed).toBeGreaterThan(92);
    expect(z('USB_P').zMed).toBeLessThan(110);
    // the narrow EN line is well above 50 Ω
    expect(z('EN').zMed).toBeGreaterThan(60);
    // planes and supplies are not rated
    expect(ev.nets.some((s) => s.net === net('GND') || s.net === net('+3V3'))).toBe(false);
  });

  test('the clock crosses the slot in the ground plane', () => {
    const [s] = find('slot', 'CLK');
    expect(s).toBeDefined();
    expect(s.refLayer).toBe(layer('GND'));
    expect(s.x).toBeGreaterThan(27.5);
    expect(s.x).toBeLessThan(29.3);
  });

  test('DATA0 loses the ground plane in the cut-back corner', () => {
    const [v] = find('void', 'DATA0');
    expect(v).toBeDefined();
    expect(v.refLayer).toBe(layer('GND'));
    expect(v.len).toBeGreaterThan(9);
    expect(v.len).toBeLessThan(12);
    expect(v.z).toBeGreaterThan(v.zNet * 1.5);
  });

  test('the neck-down of RST is a step in impedance from the width', () => {
    const [z] = find('zstep', 'RST');
    expect(z).toBeDefined();
    expect(z.cause).toBe('width');
    expect(z.len).toBeCloseTo(6, 0);
    expect(z.z).toBeGreaterThan(70);
  });

  test('SDA on the bottom crosses the split between the supplies', () => {
    expect(find('split', 'SDA')[0]?.refLayer).toBe(layer('PWR'));
    const [c] = find('netchg', 'SDA');
    expect(c).toBeDefined();
    expect(c.layer).toBe(layer('BOTTOM'));
    expect(new Set([d.nets[c.fromNet], d.nets[c.refNet]])).toEqual(new Set(['+3V3', '+1V8']));
  });

  test('the pair parts where USB_N takes its own way', () => {
    const u = [...find('unpaired', 'USB_P'), ...find('unpaired', 'USB_N')];
    expect(u.length).toBeGreaterThan(0);
    for (const i of u) {
      expect(i.x).toBeGreaterThan(36);
      expect(i.x).toBeLessThan(56);
      expect(i.z).toBeGreaterThan(i.zNet);
    }
  });

  test('EN runs along the edge of the ground plane', () => {
    expect(find('edge', 'EN')[0]?.refLayer).toBe(layer('GND'));
  });

  test('nothing is found where nothing is wrong', () => {
    // CLK has its slot and nothing else; DATA0 only its void
    expect(ev.issues.filter((i) => i.net === net('CLK')).map((i) => i.kind)).toEqual(['slot']);
    expect(ev.issues.filter((i) => i.net === net('DATA0')).map((i) => i.kind)).toEqual(['void']);
    // no finding without a reference other than over the SDA via's antipad
    for (const i of ev.issues.filter((x) => x.kind === 'noref')) expect(Math.hypot(i.x - 10, i.y - 10)).toBeLessThan(1);
  });

  test('a tighter tolerance finds more, a minimum length hides the short ones', () => {
    const strict = evaluate(d, stack, { ...DEFAULT_TARGETS, tol: 0.02 });
    expect(strict.issues.length).toBeGreaterThanOrEqual(ev.issues.length);
    const long = evaluate(d, stack, { ...DEFAULT_TARGETS, minLen: 20 });
    expect(long.issues.every((i) => i.kind === 'slot' || i.kind === 'split' || i.len >= 20)).toBe(true);
  });
});
