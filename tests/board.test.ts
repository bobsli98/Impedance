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
import { traceParams, traceHref, type Stretch } from '../src/board/handoff';
import { compute, headline } from '../src/core/compute';
import { DEFAULT_PARAMS } from '../src/app/defaults';
import { sanitize } from '../src/app/paramDefs';
import type { Params } from '../src/core/types';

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

  test('a ZIP archive: the IPC-2581 file in it, stored or deflated', async () => {
    const text = `<?xml version="1.0" encoding="UTF-8"?><IPC-2581 revision="C"><x a="Ü"/></IPC-2581>`;
    const enc = new TextEncoder();
    // a minimal archive: local headers, central directory, end record (CRCs are not checked)
    const zip = async (files: [string, string][], method: 0 | 8) => {
      const parts: Uint8Array[] = [], central: Uint8Array[] = [];
      let off = 0;
      for (const [name, body] of files) {
        const raw = enc.encode(body), nm = enc.encode(name);
        const data = method ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw' as CompressionFormat))).arrayBuffer()) : raw;
        const lh = new DataView(new ArrayBuffer(30));
        lh.setUint32(0, 0x04034b50, true);
        lh.setUint16(8, method, true);
        lh.setUint32(18, data.length, true);
        lh.setUint32(22, raw.length, true);
        lh.setUint16(26, nm.length, true);
        const ch = new DataView(new ArrayBuffer(46));
        ch.setUint32(0, 0x02014b50, true);
        ch.setUint16(10, method, true);
        ch.setUint32(20, data.length, true);
        ch.setUint32(24, raw.length, true);
        ch.setUint16(28, nm.length, true);
        ch.setUint32(42, off, true);
        parts.push(new Uint8Array(lh.buffer), nm, data);
        central.push(new Uint8Array(ch.buffer), nm);
        off += 30 + nm.length + data.length;
      }
      const cdSize = central.reduce((a, b) => a + b.length, 0);
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true);
      end.setUint16(8, files.length, true);
      end.setUint16(10, files.length, true);
      end.setUint32(12, cdSize, true);
      end.setUint32(16, off, true);
      return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[]).arrayBuffer();
    };
    // a readme next to it, longer than the board file: the .xml is taken
    const files: [string, string][] = [['readme.txt', 'x'.repeat(500)], ['board/t.xml', text]];
    expect(await fileText(await zip(files, 0))).toBe(text);
    expect(await fileText(await zip(files, 8))).toBe(text);
    await expect(fileText(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0]).buffer)).rejects.toThrow(/ZIP/);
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

describe('pairs on the board', () => {
  test('a loosely coupled pair is found as a pair', () => {
    // 0.25 mm wide, 0.7 mm apart (edge to edge): the partner lies two search buckets away
    const t =
      head('MILLIMETER', lay('TOP', 'SIGNAL') + lay('GND', 'PLANE')) +
      `<Step name="s"><Profile>${rect(0, 0, 30, 20)}</Profile>` +
      `<LayerFeature layerRef="TOP">${line('D_P', 2, 10.49, 28, 10.49)}${line('D_N', 2, 11.44, 28, 11.44)}</LayerFeature>` +
      `<LayerFeature layerRef="GND"><Set net="GND"><Features><Location x="0" y="0"/><Contour>${rect(0, 0, 30, 20)}</Contour></Features></Set></LayerFeature></Step>` +
      tail;
    const d = loadBoard(t, 't');
    const p = d.nets.indexOf('D_P');
    expect(d.partner[p]).toBe(d.nets.indexOf('D_N'));
    let coupled = 0, all = 0;
    for (let i = 0; i < d.runs.n; i++) {
      if (d.traces.net[d.runs.seg[i]] !== p) continue;
      const l = d.runs.t1[i] - d.runs.t0[i];
      all += l;
      if (d.runs.gap[i] >= 0) {
        coupled += l;
        expect(d.runs.gap[i]).toBeCloseTo(0.7, 2);
      }
    }
    expect(coupled / all).toBeGreaterThan(0.95);
  });
});

describe('the cross-section for the trace tool', () => {
  const b = readIpc2581(demoBoard());
  const { stack } = stackFromFile(b.copper, b.stack);

  test('the line type and its heights from the references found', () => {
    // TOP over GND: a microstrip, 0.2 mm, rectangular, without mask
    expect(traceParams(stack, { layer: 0, w: 0.36, refA: -1, refB: 1, gap: -1, pw: 0 })).toMatchObject({ topology: 'microstrip', diff: false, w: 0.36, h1: 0.2, er1: 4.2, t: 0.035, etchDelta: 0, mask: false });
    // BOTTOM under PWR: mirrored, the reference below
    expect(traceParams(stack, { layer: 3, w: 0.2, refA: 2, refB: -1, gap: -1, pw: 0 })).toMatchObject({ topology: 'microstrip', h1: 0.2, er1: 4.2 });
    // GND layer between TOP and PWR (as if it carried a trace): a stripline over the core
    const sl = traceParams(stack, { layer: 1, w: 0.2, refA: 0, refB: 2, gap: -1, pw: 0 })!;
    expect(sl).toMatchObject({ topology: 'stripline', h1: 1.0, er1: 4.5, h2: 0.2, er2: 4.2, symmetric: false, traceOn: 'lower' });
    // one plane on an inner layer: an embedded microstrip covered up to the surface
    expect(traceParams(stack, { layer: 1, w: 0.2, refA: -1, refB: 2, gap: -1, pw: 0 })).toMatchObject({ topology: 'embedded', h1: 1.0, h2: 0.2, er2: 4.2 });
    // a pair with the gap found; no reference: nothing to compute
    expect(traceParams(stack, { layer: 0, w: 0.2, refA: -1, refB: 1, gap: 0.15, pw: 0.2 })).toMatchObject({ diff: true, w: 0.2, s: 0.15 });
    expect(traceParams(stack, { layer: 0, w: 0.2, refA: -1, refB: -1, gap: -1, pw: 0 })).toBeNull();
  });

  test('the etch goes with it, the width from the file at the base', () => {
    expect(traceParams(stack, { layer: 0, w: 0.36, refA: -1, refB: 1, gap: -1, pw: 0 }, 0.0125)).toMatchObject({ widthRef: 'base', etchMode: 'delta', etchDelta: 0.0125 });
  });

  test('the link is the shared-link format of the trace tool', () => {
    const p = traceParams(stack, { layer: 0, w: 0.36, refA: -1, refB: 1, gap: -1, pw: 0 })!;
    const href = traceHref(p, 'mil');
    expect(href.startsWith('./index.html#p=')).toBe(true);
    const b64 = href.split('#p=')[1].replace(/-/g, '+').replace(/_/g, '/');
    const o = JSON.parse(decodeURIComponent(escape(atob(b64))));
    expect(o).toEqual({ v: 1, u: 'mil', p });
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

describe('trapezoidal traces', () => {
  const b = readIpc2581(demoBoard());
  const { stack } = stackFromFile(b.copper, b.stack);
  const fem = (p: Partial<Params>) => {
    const q = { ...DEFAULT_PARAMS, ...p } as Params;
    sanitize(q);
    return headline(compute(q, [2, 3]).best);
  };
  const z = (m: ZModel, c: Stretch) => {
    const v = m.get(c.layer, c.w, c.refA, c.refB, c.gap, c.pw);
    return c.gap >= 0 ? v.zd : v.z;
  };

  test('no etch: the rectangle as before', () => {
    const a = new ZModel(stack), r = new ZModel(stack, 0);
    expect(r.get(0, 0.15, -1, 1, -1, 0)).toEqual(a.get(0, 0.15, -1, 1, -1, 0));
    expect(r.get(1, 0.12, 0, 2, 0.15, 0.12)).toEqual(a.get(1, 0.12, 0, 2, 0.15, 0.12));
  });

  test('the change a trapezoid makes is that of the field solver', () => {
    // the trace tool's field solver on the cross-section the layout check hands over
    const cases: Stretch[] = [
      { layer: 0, w: 0.15, refA: -1, refB: 1, gap: -1, pw: 0 }, // microstrip
      { layer: 0, w: 0.2, refA: -1, refB: 1, gap: 0.18, pw: 0.2 }, // microstrip pair
      { layer: 1, w: 0.15, refA: 0, refB: 2, gap: -1, pw: 0 }, // stripline, wide side on the far plane
      { layer: 2, w: 0.12, refA: 1, refB: 3, gap: -1, pw: 0 }, // stripline, wide side on the near plane
      { layer: 2, w: 0.2, refA: 1, refB: -1, gap: -1, pw: 0 }, // only the narrow side faces a plane
    ];
    for (const c of cases) {
      const layout = z(new ZModel(stack, 0.0125), c) / z(new ZModel(stack, 0), c);
      const solver = fem(traceParams(stack, c, 0.0125)!) / fem(traceParams(stack, c, 0)!);
      expect(layout).toBeGreaterThan(1);
      expect(Math.abs(layout - solver)).toBeLessThan(0.004);
    }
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
