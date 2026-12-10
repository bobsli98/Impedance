import { describe, test, expect } from 'vitest';
import { readIpc2581, fileText } from '../src/board/ipc2581';
import { loadBoard } from '../src/board/load';
import { findPairs, makeSide, planeNets, FAR, SIDE_WIDE } from '../src/board/analyze';
import { makeEdges } from '../src/board/edges';
import { at, makeGrid, paintLayers } from '../src/board/raster';
import { evaluate, coplanarOf, procOf, reflection, stubReflection, reflLimit, stitchReach, CAP_REACH, DEFAULT_TARGETS, type Issue } from '../src/board/evaluate';
import { issueText } from '../src/board/texts';
import { boardCSV, boardReportHTML, sortedNets } from '../src/board/export';
import { spanDiel, layerZ } from '../src/suite/stackup';
import { stackFromFile } from '../src/board/stack';
import { ZModel, trapK, zKey, maskEeff } from '../src/board/zmodel';
import { cutsOf } from '../src/board/refine';
import { demoBoard } from '../src/board/demo';
import { microstripHJ, striplineOffset } from '../src/core/analytic';
import { traceParams, traceHref, type Stretch } from '../src/board/handoff';
import { netPath, pathChain, linkPorts, type NetPath, type PathPiece } from '../src/board/netpath';
import { channelHref, readNetLink } from '../src/suite/netLink';
import { sanitizeChannel, channelLength } from '../src/channel/resolve';
import { DEFAULT_CHANNEL } from '../src/channel/types';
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
    // the solder mask of both sides, with its εr from the spec
    expect(b.stack.mask).toEqual({ top: { t: 0.02, er: 3.5 }, bottom: { t: 0.02, er: 3.5 } });
    expect(b.holes).toHaveLength(9);
    for (const h of b.holes) expect([h.from, h.to, h.d]).toEqual([0, 3, 0.3]);
    // RST: three pieces, the middle one narrower, and the branch to its test point
    const rst = b.nets.indexOf('RST');
    const w = [...b.traces.w].filter((_, s) => b.traces.net[s] === rst);
    expect(w).toEqual([0.36, 0.15, 0.36, 0.36]);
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

  test('KiCad: its specs named <layer>_1 and referred to as SPEC_<layer>', () => {
    const t = fourLayer(line('SIG', 2, 5, 18, 5), plane('GND'), '', plane('GND'))
      .replace('<Spec name="PP">', '<Spec name="PP_1">')
      .replace('<Spec name="CO">', '<Spec name="CO_1">')
      .replace(/<SpecRef id="(PP|CO)"\/>/g, '<SpecRef id="SPEC_$1"/>');
    const b = readIpc2581(t);
    expect(b.stack.diel.map((x) => x.er)).toEqual([4, 4, 4]);
  });

  test('a large pad (a plug contact, an edge finger) does not make its net a plane', () => {
    const b = readIpc2581(fourLayer(line('USB_D+', 2, 5, 12, 5) + smdPad('USB_D+', 12, 5, 1.1, 7.75), plane('GND'), '', plane('GND')));
    const planes = planeNets(b);
    expect(planes.has(b.nets.indexOf('GND'))).toBe(true);
    expect(planes.has(b.nets.indexOf('USB_D+'))).toBe(false);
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

describe('reference layers', () => {
  // a trace on top over a ground strip poured on a signal layer, with a gap in it, and a ground plane below that
  const pour = (net: string, x0: number, x1: number) => `<Set net="${net}"><Features><Location x="0" y="0"/><Contour>${rect(x0, 7, x1, 13)}</Contour></Features></Set>`;
  const t =
    head('MILLIMETER', lay('TOP', 'SIGNAL') + lay('IN1', 'SIGNAL') + lay('GND', 'PLANE') + lay('BOT', 'SIGNAL')) +
    `<Step name="s"><Profile>${rect(0, 0, 40, 20)}</Profile>` +
    `<LayerFeature layerRef="TOP">${line('SIG', 2, 10, 38, 10)}</LayerFeature>` +
    `<LayerFeature layerRef="IN1">${pour('GND', 0, 19.5)}${pour('GND', 20.5, 40)}</LayerFeature>` +
    `<LayerFeature layerRef="GND"><Set net="GND"><Features><Location x="0" y="0"/><Contour>${rect(0, 0, 40, 20)}</Contour></Features></Set></LayerFeature></Step>` +
    tail;
  const d = loadBoard(t, 't');
  const sig = d.nets.indexOf('SIG');
  const { stack } = stackFromFile(d.layers, d.stack);
  const kinds = (s: typeof stack) => evaluate(d, s, DEFAULT_TARGETS).issues.filter((i) => i.net === sig);

  test('a gap in copper poured on a signal layer is no reference crossed while a plane lies behind it', () => {
    expect(stack.cu.map((c) => c.role)).toEqual(['signal', 'signal', 'plane', 'signal']);
    const is = kinds(stack);
    expect(is.filter((i) => ['slot', 'split', 'void', 'netchg', 'edge'].includes(i.kind))).toEqual([]);
  });

  test('marked as a reference layer, the same gap is a slot crossed', () => {
    const s2 = { ...stack, cu: stack.cu.map((c, i) => (i === 1 ? { ...c, role: 'plane' as const } : c)) };
    const slot = kinds(s2).filter((i) => i.kind === 'slot');
    expect(slot).toHaveLength(1);
    expect(slot[0].refLayer).toBe(1);
    expect(slot[0].x).toBeGreaterThan(19);
    expect(slot[0].x).toBeLessThan(21);
  });

  test('a stackup without planes takes every layer as a reference', () => {
    const s3 = { ...stack, cu: stack.cu.map((c) => ({ ...c, role: 'signal' as const })) };
    expect(kinds(s3).some((i) => i.kind === 'slot' && i.refLayer === 1)).toBe(true);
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

describe('solder mask', () => {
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
  const mask = { c1: 0.02, c2: 0.015, er: 3.5 };

  test('the change the mask makes is that of the field solver', () => {
    const cases: Stretch[] = [
      { layer: 0, w: 0.36, refA: -1, refB: 1, gap: -1, pw: 0 },
      { layer: 0, w: 0.15, refA: -1, refB: 1, gap: -1, pw: 0 },
      { layer: 0, w: 0.2, refA: -1, refB: 1, gap: 0.15, pw: 0.2 },
      { layer: 3, w: 0.25, refA: 2, refB: -1, gap: 0.25, pw: 0.25 },
    ];
    for (const c of cases) {
      const on = { etch: 0.0125, mask }, off = { etch: 0.0125, mask: null };
      const layout = z(new ZModel(stack, on), c) / z(new ZModel(stack, off), c);
      const solver = fem(traceParams(stack, c, on)!) / fem(traceParams(stack, c, off)!);
      // the mask lowers the impedance by a few per cent, the formula follows the solver
      expect(solver).toBeLessThan(0.98);
      expect(Math.abs(layout - solver)).toBeLessThan(0.005);
    }
  });

  test('only on the outer layers, and the hand-over carries it', () => {
    const on = new ZModel(stack, { etch: 0, mask }), off = new ZModel(stack, 0);
    // inner layers are pressed in prepreg: no mask
    expect(on.get(1, 0.15, 0, 2, -1, 0)).toEqual(off.get(1, 0.15, 0, 2, -1, 0));
    expect(on.get(0, 0.36, -1, 1, -1, 0).z).toBeLessThan(off.get(0, 0.36, -1, 1, -1, 0).z);
    expect(traceParams(stack, { layer: 0, w: 0.36, refA: -1, refB: 1, gap: -1, pw: 0 }, { etch: 0, mask })).toMatchObject({ mask: true, c1: 0.02, c2: 0.015, c3: 0.02, maskEr: 3.5 });
    expect(traceParams(stack, { layer: 1, w: 0.15, refA: 0, refB: 2, gap: -1, pw: 0 }, { etch: 0, mask })).toMatchObject({ mask: false });
    // no mask where it has no thickness; εeff unchanged without air above
    expect(new ZModel(stack, { etch: 0, mask: { c1: 0, c2: 0, er: 3.5 } }).mask).toBeNull();
    expect(maskEeff(4.2, 4.2, mask, 0.3, 0.2)).toBe(4.2);
  });
});

describe('coplanar ground', () => {
  // SIG (0.25 mm) on TOP between two GND areas of the same layer, 0.147 mm from its edges, over the GND plane
  const board = (g: number | null) =>
    head('MILLIMETER', lay('TOP', 'SIGNAL') + lay('GND', 'PLANE')) +
    `<Step name="s"><Profile>${rect(0, 0, 30, 20)}</Profile>` +
    `<LayerFeature layerRef="TOP">${line('SIG', 2, 10, 28, 10)}` +
    (g === null
      ? ''
      : `<Set net="GND"><Features><Location x="0" y="0"/><Contour>${rect(1, 10.125 + g, 29, 13)}</Contour></Features></Set>` +
        `<Set net="GND"><Features><Location x="0" y="0"/><Contour>${rect(1, 7, 29, 9.875 - g)}</Contour></Features></Set>`) +
    `</LayerFeature><LayerFeature layerRef="GND"><Set net="GND"><Features><Location x="0" y="0"/><Contour>${rect(0, 0, 30, 20)}</Contour></Features></Set></LayerFeature></Step>` +
    tail;
  const fem = (p: Partial<Params>) => {
    const q = { ...DEFAULT_PARAMS, ...p } as Params;
    sanitize(q);
    return headline(compute(q, [2, 3]).best);
  };

  test('the gap is measured on the drawn outline, not to the raster cell', () => {
    const b = readIpc2581(board(0.147));
    // a coarse raster, as a large board gets it
    const g = makeGrid(b.bbox, b.copper.length, 2e4);
    expect(g.c).toBeGreaterThanOrEqual(0.15);
    const r = paintLayers(b, g, b.copper.map(() => -1));
    const sig = b.nets.indexOf('SIG'), gnd = b.nets.indexOf('GND');
    const raster = makeSide(g, r), exact = makeSide(g, r, makeEdges(b));
    for (const x of [5.03, 11.4, 20.77]) {
      for (const [ny, side] of [[1, raster], [-1, raster], [1, exact], [-1, exact]] as const) {
        const [gap, net, wd] = side(0, x, 10, 0, ny, 1, 0, 0.25, sig, -1, 0.125);
        if (side === exact) {
          expect(gap).toBeCloseTo(0.145, 9);
          expect(net).toBe(gnd);
          expect(wd).toBe(SIDE_WIDE);
        } else expect(gap >= FAR || Math.abs(gap / g.c - Math.round(gap / g.c)) < 1e-6).toBe(true);
      }
    }
  });

  test('a trace between ground areas is found coplanar, and the model follows the solver', () => {
    const d = loadBoard(board(0.147), 't');
    const { stack } = stackFromFile(d.layers, d.stack);
    const sig = d.nets.indexOf('SIG');
    const model = new ZModel(stack);
    const cpw = coplanarOf(d, model);
    let n = 0;
    for (let i = 0; i < d.runs.n; i++) {
      const s = d.runs.seg[i];
      if (d.traces.net[s] !== sig || d.runs.t1[i] - d.runs.t0[i] < 0.5) continue;
      n++;
      // the gap on the model's grid (a few per cent), both sides, the areas wide
      const c = cpw[i]!;
      expect(c.g).toBeCloseTo(0.145, 2);
      expect(c.g2).toBe(c.g);
      expect(c.wg).toBe(SIDE_WIDE);
      const st: Stretch = { layer: 0, w: d.traces.w[s], refA: d.runs.refA[i], refB: d.runs.refB[i], gap: -1, pw: 0, cpw: c };
      const p = traceParams(stack, st)!;
      expect(p).toMatchObject({ cpw: true, cpwLeft: 'same', cpwG: c.g });
      const on = model.get(0, st.w, st.refA, st.refB, -1, 0, cpw[i]).z, off = model.get(0, st.w, st.refA, st.refB, -1, 0).z;
      // the ground beside lowers Z clearly; the layout's formula is within a few per cent of the solver
      expect(on / off).toBeLessThan(0.9);
      const solver = fem(p) / fem({ ...p, cpw: false });
      expect(Math.abs(on / off - solver)).toBeLessThan(0.025);
    }
    expect(n).toBeGreaterThan(0);
    // the solver takes the longest of the trace's cross-sections with ground; a short one next to it is scaled to it
    const i0 = cpw.findIndex((c) => c);
    const s0 = d.runs.seg[i0], w = d.traces.w[s0], rA = d.runs.refA[i0], rB = d.runs.refB[i0];
    const c0 = cpw[i0]!, c1 = { ...c0, g: c0.g * 1.1 }, c2 = { ...c0, g: c0.g * 2 };
    const f0 = model.get(0, w, rA, rB, -1, 0, c0).z, f1 = model.get(0, w, rA, rB, -1, 0, c1).z;
    const solved = new ZModel(stack, 0, new Map([[zKey(0, w, rA, rB, -1, 0, c0), f0 * 1.02]]));
    expect(solved.get(0, w, rA, rB, -1, 0, c0).z).toBeCloseTo(f0 * 1.02, 9);
    expect(solved.source(0, w, rA, rB, -1, 0, c0)).toBe('solver');
    expect(solved.get(0, w, rA, rB, -1, 0, c1).z).toBeCloseTo(f1 * 1.02, 9);
    expect(solved.source(0, w, rA, rB, -1, 0, c1)).toBe('scaled');
    // not across geometries: ground much farther, or another width, keeps the formula
    expect(solved.get(0, w, rA, rB, -1, 0, c2).z).toBeCloseTo(model.get(0, w, rA, rB, -1, 0, c2).z, 9);
    expect(solved.source(0, w, rA, rB, -1, 0, c2)).toBe('formula');
    expect(solved.get(0, w * 1.5, rA, rB, -1, 0, c1).z).toBeCloseTo(model.get(0, w * 1.5, rA, rB, -1, 0, c1).z, 9);
    expect(solved.source(0, w * 1.5, rA, rB, -1, 0, c1)).toBe('formula');
    // the cuts: of the short ones with ground only the longest of their trace
    const cuts = cutsOf(d, cpw.map((c, i) => (c && i === i0 ? c1 : c)), 1e9);
    const withGnd = cuts.filter((c) => c.s.cpw);
    expect(new Set(withGnd.map((c) => c.key.split('|').slice(0, 6).join('|'))).size).toBe(withGnd.length);
    expect(cutsOf(d, cpw, 0).filter((c) => c.s.cpw).length).toBeGreaterThanOrEqual(withGnd.length);
    // without the areas: nothing coplanar
    const d0 = loadBoard(board(null), 't');
    expect(coplanarOf(d0, new ZModel(stackFromFile(d0.layers, d0.stack).stack)).every((c) => c === null)).toBe(true);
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

  test('the detour of USB_N is a skew of the pair; the TX pair is matched', () => {
    const sum = (n: string) => ev.nets.find((s) => s.net === net(n))!;
    // the way of its own: 2 × hypot(2.5, 2.95) + 9.5 against 14.5 straight
    const extra = 2 * Math.hypot(2.5, 2.95) + 9.5 - 14.5;
    expect(sum('USB_N').path - sum('USB_P').path).toBeCloseTo(extra, 3);
    expect(sum('USB_N').skew).toBeCloseTo(-sum('USB_P').skew, 9);
    const sk = find('skew', 'USB_N');
    expect(sk).toHaveLength(1);
    expect(find('skew', 'USB_P')).toHaveLength(0);
    expect(sk[0].refNet).toBe(net('USB_P'));
    expect(sk[0].len).toBeCloseTo(extra, 3);
    // both lines on the top layer over the same plane: the extra length at the speed of the microstrip there
    const v = ev.model.get(layer('TOP'), 0.25, -1, layer('GND'), -1, 0);
    expect(sk[0].dt).toBeCloseTo((extra * Math.sqrt(v.eeff)) / 0.299792458, 1);
    expect(sk[0].dt!).toBeGreaterThan(14);
    // the delay of the straight line: its length at that speed
    expect(sum('USB_P').delay).toBeCloseTo((50 * Math.sqrt(v.eeff)) / 0.299792458, 0);
    // the TX lines mirror each other
    expect(Math.abs(sum('TX_P').skew)).toBeLessThan(0.01);
    expect(find('skew', 'TX_P').length + find('skew', 'TX_N').length).toBe(0);
    // a looser limit, or none: no finding
    for (const skew of [0, 30]) expect(evaluate(d, stack, { ...DEFAULT_TARGETS, skew }).issues.some((i) => i.kind === 'skew')).toBe(false);
    // single-ended nets have no skew
    expect(sum('CLK').skew).toBeNaN();
  });

  test('a via adds its barrel between the layers used to the delay', () => {
    const sda = ev.nets.find((s) => s.net === net('SDA'))!;
    const T = d.traces;
    let traces = 0;
    for (let s = 0; s < T.n; s++) if (T.net[s] === net('SDA')) traces += Math.hypot(T.xy[4 * s + 2] - T.xy[4 * s], T.xy[4 * s + 3] - T.xy[4 * s + 1]);
    const via = d.disc.vias.filter((v) => v.net === net('SDA'));
    expect(via).toHaveLength(1);
    const lz = layerZ(stack);
    const mid = (l: number) => (lz.cuTop[l] + lz.cuBot[l]) / 2;
    expect(sda.path).toBeCloseTo(traces + Math.abs(mid(via[0].hi) - mid(via[0].lo)), 3);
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
    // (pads, stubs and branches are places, not stretches, and a skew is the pair's: the minimum length is not theirs)
    const places = ['pad', 'stub', 'branch', 'skew'];
    expect(long.issues.every((i) => i.kind === 'slot' || i.kind === 'split' || places.includes(i.kind) || i.len >= 20)).toBe(true);
    expect(long.issues.filter((i) => places.includes(i.kind)).length).toBe(ev.issues.filter((i) => places.includes(i.kind)).length);
  });

  test('the pads of the coupling capacitors: the pair drops in impedance there', () => {
    const pads = ['TX_P', 'TX_N', 'TXC_P', 'TXC_N'].flatMap((n) => find('pad', n));
    expect(pads).toHaveLength(4);
    for (const p of pads) {
      expect(p.minor).toBeFalsy();
      expect(p.z).toBeLessThan(0.8 * p.zNet);
      expect(p.z).toBeGreaterThan(0.5 * p.zNet);
      expect(p.w).toBeCloseTo(0.8, 2);
      expect(p.len).toBeCloseTo(0.9, 2);
      // the pads of P and N side by side, coupled: 1.25 mm apart, 0.8 mm wide
      const site = d.disc.pads[p.site!];
      expect(site.gap).toBeCloseTo(0.45, 2);
      // 0.9 mm long: about 6 % at 50 ps, more than a line at the edge of ±10 % (4.8 %)
      expect(p.refl).toBeLessThan(-0.05);
      expect(p.refl).toBeGreaterThan(-0.08);
      expect(ev.padIssue[p.site!]).toBe(ev.issues.indexOf(p));
    }
    // the narrow pins at the ends of the lines are none
    for (const n of ['CLK', 'DATA0', 'EN', 'USB_P', 'USB_N']) expect(find('pad', n)).toEqual([]);
  });

  test('the rise time decides which short discontinuities count', () => {
    const at = (tr: number) => evaluate(d, stack, { ...DEFAULT_TARGETS, tr }).issues;
    const kinds = (is: Issue[], k: Issue['kind']) => is.filter((i) => i.kind === k).length;
    // slower edges: the pads of the capacitors drop out, the long branches stay
    expect(kinds(at(100), 'pad')).toBe(0);
    expect(kinds(at(100), 'branch')).toBe(2);
    // without a rise time: by the impedance alone, as before
    const all = at(0);
    expect(kinds(all, 'pad')).toBe(5);
    expect(all.every((i) => i.refl === undefined || Number.isNaN(i.refl))).toBe(true);
    // faster edges reflect more
    const p30 = at(30).find((i) => i.kind === 'pad')!, p50 = at(50).find((i) => i.kind === 'pad')!;
    expect(Math.abs(p30.refl!)).toBeGreaterThan(Math.abs(p50.refl!));
  });

  test('the reflection of a short stretch: Γ when long against the edge, its excess L and C when short', () => {
    // as long as the edge or longer: Γ
    expect(reflection(25, 50, 1000, 50)).toBeCloseTo(-1 / 3, 9);
    expect(reflection(75, 50, 0, 0)).toBeCloseTo(0.2, 9);
    // short and a small step: 2τ/tr of Γ
    const g = (52 - 50) / 102;
    expect(reflection(52, 50, 2, 100) / ((2 * 2 * g) / 100)).toBeCloseTo(1, 1);
    // a stub: τ/(2·tr), at most a third
    expect(stubReflection(5, 50)).toBeCloseTo(-0.05, 9);
    expect(stubReflection(500, 50)).toBeCloseTo(-1 / 3, 9);
    expect(reflLimit(0.1)).toBeCloseTo(0.1 / 2.1, 9);
  });

  test('the test point of RST hangs on a branch; a piece of SDA is left over and ends open', () => {
    const [b] = find('branch', 'RST');
    expect(b).toBeDefined();
    expect(b.open).toBeFalsy();
    expect([b.x, b.y]).toEqual([30, 14]);
    expect(b.len).toBeCloseTo(2.6, 6);
    // a quarter wave on 2.6 mm of microstrip: some 16 GHz
    expect(b.f!).toBeGreaterThan(14);
    expect(b.f!).toBeLessThan(19);
    // single-ended: listed when the net is asked for
    expect(b.minor).toBe(true);
    const [tp] = find('pad', 'RST');
    expect(tp.minor).toBe(true);
    expect(tp.z).toBeLessThan(0.6 * tp.zNet);
    const [o] = find('branch', 'SDA');
    expect(o).toBeDefined();
    expect(o.open).toBe(true);
    expect(o.minor).toBeFalsy();
    expect(o.layer).toBe(layer('BOTTOM'));
    expect([o.x, o.y]).toEqual([40, 10]);
    expect(o.len).toBeCloseTo(2.5, 6);
    // nothing else branches or ends open
    expect(ev.issues.filter((i) => i.kind === 'branch')).toHaveLength(2);
  });

  test('the SDA via goes through from top to bottom: no stub', () => {
    expect(d.disc.vias).toHaveLength(1);
    const v = d.disc.vias[0];
    expect([v.lo, v.hi]).toEqual([0, 3]);
    expect(ev.stub[0]).toBe(0);
    expect(ev.stubEnd[0]).toBe(-1);
    expect(ev.issues.some((i) => i.kind === 'stub')).toBe(false);
  });
});

// ------------------------------------------------------------------ pads and vias on a small four-layer board
/** TOP signal, GND, IN (signal or plane), BOT; 0.1 mm prepreg, 0.3 mm core, 1.0 mm prepreg */
function fourLayer(top: string, gnd: string, inner: string, bot: string, holes = '', innerFn = 'SIGNAL'): string {
  const spec = (name: string, er: number) => `<Spec name="${name}"><Dielectric type="DIELECTRIC_CONSTANT"><Property value="${er}"/></Dielectric></Spec>`;
  const sl = (name: string, t: number, seq: number, sp?: string) => `<StackupLayer layerOrGroupRef="${name}" thickness="${t}" sequence="${seq}">${sp ? `<SpecRef id="${sp}"/>` : ''}</StackupLayer>`;
  return (
    head(
      'MILLIMETER',
      lay('TOP', 'SIGNAL') + lay('P1', 'DIELPREG') + lay('GND', 'PLANE') + lay('C1', 'DIELCORE') + lay('IN', innerFn) + lay('P2', 'DIELPREG') + lay('BOT', 'PLANE') +
        `<Layer name="D" layerFunction="DRILL" side="ALL" polarity="POSITIVE"><Span fromLayer="TOP" toLayer="BOT"/></Layer>`,
      `<Stackup name="S" overallThickness="1.54" whereMeasured="METAL"><StackupGroup name="G" thickness="1.54">${sl('TOP', 0.035, 1)}${sl('P1', 0.1, 2, 'PP')}${sl('GND', 0.035, 3)}${sl('C1', 0.3, 4, 'CO')}${sl('IN', 0.035, 5)}${sl('P2', 1.0, 6, 'PP')}${sl('BOT', 0.035, 7)}</StackupGroup></Stackup>`,
    ).replace('<CadHeader units="MILLIMETER"/>', `<CadHeader units="MILLIMETER">${spec('PP', 4.0)}${spec('CO', 4.0)}</CadHeader>`) +
    `<Step name="s"><Profile>${rect(0, 0, 20, 10)}</Profile>` +
    `<LayerFeature layerRef="TOP">${top}</LayerFeature><LayerFeature layerRef="GND">${gnd}</LayerFeature>` +
    `<LayerFeature layerRef="IN">${inner}</LayerFeature><LayerFeature layerRef="BOT">${bot}</LayerFeature>` +
    `<LayerFeature layerRef="D">${holes}</LayerFeature></Step>` +
    tail
  );
}
const plane = (net: string, cut = '') => `<Set net="${net}"><Features><Location x="0" y="0"/><Contour>${rect(0, 0, 20, 10)}${cut}</Contour></Features></Set>`;
const cutout = (x0: number, y0: number, x1: number, y1: number) => rect(x0, y0, x1, y1).replace(/Polygon>/g, 'Cutout>');
const smdPad = (net: string, x: number, y: number, w: number, h: number) => `<Set net="${net}"><Pad><Location x="${x}" y="${y}"/><RectCenter width="${w}" height="${h}"/></Pad></Set>`;

describe('pads and vias', () => {
  // without solder mask: the numbers below compare with the bare microstrip formula
  const evalOf = (t: string) => {
    const d = loadBoard(t, 't');
    const { stack } = stackFromFile(d.layers, d.stack);
    return { d, stack, ev: evaluate(d, stack, { ...DEFAULT_TARGETS, mask: 0 }) };
  };

  test('a pad drops the impedance; cut out below, it sees the plane further down', () => {
    const top = line('SIG', 2, 5, 12, 5) + smdPad('SIG', 12, 5, 1.0, 1.0) + smdPad('SIG', 2, 5, 0.6, 0.27);
    const solid = evalOf(fourLayer(top, plane('GND'), plane('PWR'), plane('GND'), '', 'PLANE'));
    const cut = evalOf(fourLayer(top, plane('GND', cutout(11.4, 4.4, 12.6, 5.6)), plane('PWR'), plane('GND'), '', 'PLANE'));
    for (const { d } of [solid, cut]) expect(d.disc.pads.filter((p) => !p.via)).toHaveLength(1);
    const zLine = solid.ev.nets.find((s) => s.net === solid.d.nets.indexOf('SIG'))!.zMed;
    // over the ground plane 0.1 mm below: a wide, low pad
    const p = solid.d.disc.pads[0];
    expect([p.refA, p.refB]).toEqual([-1, 1]);
    expect(solid.ev.padZ[0]).toBeLessThan(0.6 * zLine);
    const [is] = solid.ev.issues.filter((i) => i.kind === 'pad');
    expect(is.cause).toBe('');
    expect(is.minor).toBe(true);
    // the plane cut out below it: the pad refers to PWR, 0.435 mm down, and is as high as the line again
    const q = cut.d.disc.pads[0];
    expect(q.refB).toBe(2);
    expect(Math.abs(cut.ev.padZ[0] / zLine - 1)).toBeLessThan(DEFAULT_TARGETS.tol);
    expect(cut.ev.issues.filter((i) => i.kind === 'pad')).toEqual([]);
    // and the model says the same as the microstrip formula over 0.435 mm
    const t = 0.035, w = 1.0 - trapK(0, DEFAULT_TARGETS.etch / t) * DEFAULT_TARGETS.etch;
    expect(cut.ev.model.get(0, 1.0, -1, 2, -1, 0).z).toBeLessThan(microstripHJ(w, 0.435, t, 4.0).z0 * 1.02);
  });

  test('a via used from the top to an inner layer: the rest of the barrel is a stub', () => {
    const via = `<Set net="SIG"><Hole name="v" diameter="0.3" platingStatus="VIA" plusTol="0" minusTol="0" x="10" y="5"/></Set>`;
    const vpad = (net: string) => `<Set net="${net}" padUsage="VIA"><Pad><Location x="10" y="5"/><Circle diameter="0.6"/></Pad></Set>`;
    const anti = cutout(9.5, 4.5, 10.5, 5.5);
    const t = fourLayer(line('SIG', 2, 5, 10, 5) + vpad('SIG'), plane('GND', anti), line('SIG', 10, 5, 18, 5) + vpad('SIG'), plane('GND', anti) + vpad('SIG'), via);
    const { d, stack, ev } = evalOf(t);
    expect(d.disc.vias).toHaveLength(1);
    const v = d.disc.vias[0];
    expect([v.from, v.to, v.lo, v.hi]).toEqual([0, 3, 0, 2]);
    // from below the inner copper down to the bottom: 1.0 mm prepreg and the bottom copper
    expect(ev.stub[0]).toBeCloseTo(1.035, 6);
    expect(ev.stubEnd[0]).toBe(3);
    expect(ev.stubF[0]).toBeCloseTo(299.792458 / (4 * 1.035 * Math.sqrt(spanDiel(stack, 2, 3).er)), 6);
    const [s] = ev.issues.filter((i) => i.kind === 'stub');
    expect(s).toBeDefined();
    expect(s.len).toBeCloseTo(1.035, 6);
    expect(s.layer).toBe(2);
    expect(s.end).toBe(3);
    expect(s.minor).toBe(true);
    // the via pads belong to the via: no pad findings
    expect(ev.issues.filter((i) => i.kind === 'pad')).toEqual([]);
  });

  test('the pads of a pair: the partner measured across this pad, whichever side its trace comes in', () => {
    // two header pads 2.54 × 0.64 mm, 2.04 mm apart (1.4 mm edge to edge); P comes in from the side, N from below
    const top = line('D_P', 2, 4, 9, 4) + smdPad('D_P', 10, 4, 2.54, 0.64) + line('D_N', 10, 9, 10, 6.04) + smdPad('D_N', 10, 6.04, 2.54, 0.64);
    const { d } = evalOf(fourLayer(top, plane('GND'), plane('PWR'), plane('GND'), '', 'PLANE'));
    const pp = d.disc.pads.find((p) => d.nets[p.net] === 'D_P')!, pn = d.disc.pads.find((p) => d.nets[p.net] === 'D_N')!;
    expect(pp.w).toBeCloseTo(0.64, 2);
    expect(pn.w).toBeCloseTo(2.54, 2);
    // too far apart to couple (more than twice the pad width)
    expect(pp.gap).toBe(-1);
    // closer: coupled, with the partner's extent in the same direction
    const near = line('D_P', 2, 4, 9, 4) + smdPad('D_P', 10, 4, 2.54, 0.64) + line('D_N', 10, 9, 10, 4.9) + smdPad('D_N', 10, 4.9, 2.54, 0.64);
    const n2 = evalOf(fourLayer(near, plane('GND'), plane('PWR'), plane('GND'), '', 'PLANE')).d;
    const q = n2.disc.pads.find((p) => n2.nets[p.net] === 'D_P')!;
    expect(q.gap).toBeCloseTo(0.26, 2);
    expect(q.pw).toBeCloseTo(0.64, 2);
  });

  test('ends on a pad, a via or an area are no open ends; a piece open at both ends is one', () => {
    const top = line('SIG', 2, 5, 8, 5) + smdPad('SIG', 8, 5, 0.6, 0.27) + smdPad('SIG', 2, 5, 0.6, 0.27) + line('LOOSE', 3, 8, 7, 8);
    const { ev, d } = evalOf(fourLayer(top, plane('GND'), plane('PWR'), plane('GND'), '', 'PLANE'));
    const br = ev.issues.filter((i) => i.kind === 'branch');
    expect(br.map((i) => d.nets[i.net])).toEqual(['LOOSE']);
    expect(br[0].open).toBe(true);
    expect(br[0].len).toBeCloseTo(4, 6);
  });
});

describe('the return current where a signal changes layers', () => {
  const run = (xml: string, tg = DEFAULT_TARGETS) => {
    const d = loadBoard(xml, 'demo');
    const { stack } = stackFromFile(d.layers, d.stack);
    return { d, stack, ev: evaluate(d, stack, tg) };
  };
  /** a capacitor on the bottom between two nets, its pins 1 mm apart around (x, y) */
  const cap = (xml: string, a: string, b: string, x: number, y: number) =>
    xml.replace(
      '<LayerFeature layerRef="BOTTOM">',
      `<LayerFeature layerRef="BOTTOM"><Set net="${a}"><Pad><Location x="${x - 0.5}" y="${y}"/><RectCenter width="0.5" height="0.5"/><PinRef pin="1" componentRef="C1"/></Pad></Set>` +
        `<Set net="${b}"><Pad><Location x="${x + 0.5}" y="${y}"/><RectCenter width="0.5" height="0.5"/><PinRef pin="2" componentRef="C1"/></Pad></Set>`,
    );
  const net = (d: ReturnType<typeof run>['d'], n: string) => d.nets.indexOf(n);
  const layer = (d: ReturnType<typeof run>['d'], n: string) => d.layers.findIndex((l) => l.name === n);

  test('SDA leaves GND for +3V3 at its via, with no capacitor between them', () => {
    const { d, ev } = run(demoBoard());
    expect(d.caps).toHaveLength(0);
    const r = ev.issues.filter((i) => i.kind === 'retpath');
    expect(r).toHaveLength(1);
    expect(r[0].net).toBe(net(d, 'SDA'));
    expect([r[0].fromLayer, r[0].fromNet]).toEqual([layer(d, 'GND'), net(d, 'GND')]);
    expect([r[0].refLayer, r[0].refNet]).toEqual([layer(d, 'PWR'), net(d, '+3V3')]);
    expect(r[0].len).toBe(Infinity);
    // a single-ended line: listed when its net is asked for
    expect(r[0].minor).toBe(true);
    const nm = { net: (n: number) => d.nets[n], layer: (l: number) => d.layers[l].name, unit: 'mm' as const };
    expect(issueText(r[0], nm)).toContain('+3V3');
  });

  test('a capacitor between the two planes near the via is the way across; far away it is not', () => {
    const near = run(cap(demoBoard(), 'GND', '+3V3', 11.5, 11));
    expect(near.d.caps).toHaveLength(1);
    expect(near.d.caps[0].name).toBe('C1');
    expect(near.d.caps[0].x).toBeCloseTo(11.5, 6);
    expect(near.ev.issues.some((i) => i.kind === 'retpath')).toBe(false);
    // 3·(t_r·v/6) at 50 ps in εr ≈ 4.4: about 3.6 mm
    const reach = CAP_REACH * stitchReach(near.stack, 50);
    expect(reach).toBeGreaterThan(3.3);
    expect(reach).toBeLessThan(3.9);
    const far = run(cap(demoBoard(), 'GND', '+3V3', 16, 10));
    const r = far.ev.issues.filter((i) => i.kind === 'retpath');
    expect(r).toHaveLength(1);
    expect(r[0].len).toBeCloseTo(6, 6);
    expect(r[0].reach).toBeCloseTo(reach, 9);
    // a capacitor to another net does not help
    expect(run(cap(demoBoard(), 'GND', '+1V8', 11.5, 11)).ev.issues.some((i) => i.kind === 'retpath')).toBe(true);
  });

  test('between two planes of the same net: the nearest via of that net through both', () => {
    // the supply planes become ground: SDA goes from GND to GND on another layer
    const gndOnly = demoBoard().replace(/\+3V3|\+1V8/g, 'GND');
    const hole = (x: number, y: number) => `<Set net="GND"><Hole name="HX" diameter="0.3" platingStatus="VIA" plusTol="0" minusTol="0" x="${x}" y="${y}"/></Set>`;
    const withVia = (x: number, y: number) => gndOnly.replace('<LayerFeature layerRef="DRILL_1-4">', '<LayerFeature layerRef="DRILL_1-4">' + hole(x, y));
    const none = run(gndOnly).ev.issues.filter((i) => i.kind === 'retpath');
    expect(none).toHaveLength(1);
    // the nearest ground via is 8.5 mm away, beyond four times the reach
    expect(none[0].len).toBe(Infinity);
    expect(none[0].fromNet).toBe(none[0].refNet);
    expect(run(withVia(11, 10)).ev.issues.some((i) => i.kind === 'retpath')).toBe(false);
    const two = run(withVia(12, 10)).ev.issues.filter((i) => i.kind === 'retpath');
    expect(two).toHaveLength(1);
    expect(two[0].len).toBeCloseTo(2, 6);
    // a slower edge allows a farther via: 1.22 mm at 50 ps, 2.4 mm at 100 ps
    expect(run(withVia(12, 10), { ...DEFAULT_TARGETS, tr: 100 }).ev.issues.some((i) => i.kind === 'retpath')).toBe(false);
  });
});

describe('export of the findings', () => {
  const d = loadBoard(demoBoard(), 'demo.xml');
  const { stack } = stackFromFile(d.layers, d.stack);
  const ev = evaluate(d, stack, DEFAULT_TARGETS);
  const nm = { net: (n: number) => d.nets[n] ?? '–', layer: (l: number) => d.layers[l]?.name ?? '–', unit: 'mm' as const };
  const x = { data: d, ev, stack, targets: DEFAULT_TARGETS, nm, source: 'Formeln', date: new Date('2026-12-09T10:00:00Z') };

  test('CSV: every finding and every net, one row each', () => {
    const csv = boardCSV(x);
    expect(csv.startsWith('\ufeff')).toBe(true);
    const lines = csv.slice(1).trim().split('\r\n');
    const at = (head: string) => lines.findIndex((l) => l.startsWith(head));
    const fi = at('Befunde'), ni = at('Netze');
    expect(fi).toBeGreaterThan(0);
    expect(ni).toBeGreaterThan(fi);
    // header line, then the findings up to the empty line
    const issueLines = lines.slice(fi + 2, ni - 1);
    expect(issueLines).toHaveLength(ev.issues.length);
    expect(issueLines.every((l) => l.split(';').length >= 16)).toBe(true);
    // the skew of the USB pair, with its value in ps (decimal comma)
    const sk = issueLines.find((l) => l.includes(';Skew;'))!;
    expect(sk).toContain('USB_N');
    expect(sk.split(';')[12]).toMatch(/^1\d,\d+$/);
    const netLines = lines.slice(ni + 2, lines.length - 2);
    expect(netLines).toHaveLength(ev.nets.length);
    // the settings at the top, the disclaimer at the end
    expect(lines.some((l) => l.startsWith('Anstiegszeit;50 ps'))).toBe(true);
    expect(lines[lines.length - 1].length).toBeGreaterThan(20);
  });

  test('report: the findings of the pairs and the nets, escaped', () => {
    const html = boardReportHTML(x);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Layout-Check: demo.xml');
    const listed = ev.issues.filter((i) => !i.minor);
    // one row per listed finding: each has its description
    for (const is of listed) expect(html).toContain(issueText(is, nm).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
    // the single-ended return path at the SDA via is only counted
    expect(html).not.toContain('kein Kondensator zwischen GND');
    for (const s of ev.nets) expect(html).toContain(`<b>${d.nets[s.net]}</b>`);
    expect(sortedNets(ev, DEFAULT_TARGETS)[0].issues).toBe(Math.max(...ev.nets.map((s) => s.issues)));
  });
});

describe('the field solver behind the formulas', () => {
  const d = loadBoard(demoBoard(), 'demo');
  const { stack } = stackFromFile(d.layers, d.stack);
  const cuts = cutsOf(d);
  const proc = procOf(DEFAULT_TARGETS);
  // what the workers of refine.ts do with each
  const solve = (s: Stretch) => {
    const q = { ...DEFAULT_PARAMS, ...traceParams(stack, s, proc)! } as Params;
    sanitize(q);
    return headline(compute(q, [2, 3]).best);
  };
  const exact = new Map(cuts.map((c) => [c.key, solve(c.s)]));

  test('every cross-section of the board once, the longest first', () => {
    const keys = cuts.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (let i = 1; i < cuts.length; i++) expect(cuts[i].len).toBeLessThanOrEqual(cuts[i - 1].len);
    // each rated stretch of trace has its cut
    const R = d.runs, T = d.traces;
    for (let i = 0; i < R.n; i++) {
      if (R.refA[i] < 0 && R.refB[i] < 0) continue;
      const s = R.seg[i];
      expect(keys).toContain(zKey(T.layer[s], T.w[s], R.refA[i], R.refB[i], R.gap[i], R.pw[i]));
    }
    // and each pad not on a via
    for (const p of d.disc.pads) if (!p.via && (p.refA >= 0 || p.refB >= 0)) expect(keys).toContain(zKey(p.layer, p.w, p.refA, p.refB, p.gap, p.pw));
    // pairs are solved as pairs, single traces alone
    for (const c of cuts) expect(c.s.gap >= 0 ? c.s.pw > 0 : c.s.pw === 0).toBe(true);
    expect(cuts.some((c) => c.s.gap >= 0)).toBe(true);
  });

  test('the formulas and the field solver agree on the example board', () => {
    const m = new ZModel(stack, proc);
    for (const c of cuts) {
      const v = m.get(c.s.layer, c.s.w, c.s.refA, c.s.refB, c.s.gap, c.s.pw);
      const zf = c.s.gap >= 0 ? v.zd : v.z;
      expect(Math.abs(zf / exact.get(c.key)! - 1)).toBeLessThan(0.05);
    }
  });

  test("the solver's value replaces the formula: Zdiff for a pair, Z0 alone", () => {
    const ex = new Map([
      [zKey(0, 0.36, -1, 1, -1, 0), 57],
      [zKey(0, 0.2, -1, 1, 0.15, 0.2), 93],
      [zKey(0, 0.2, -1, -1, -1, 0), 60],
      [zKey(0, 0.3, -1, 1, -1, 0), NaN],
    ]);
    const f = new ZModel(stack, proc), m = new ZModel(stack, proc, ex);
    expect(m.get(0, 0.36, -1, 1, -1, 0).z).toBe(57);
    expect(m.solved(0, 0.36, -1, 1, -1, 0)).toBe(true);
    const pair = m.get(0, 0.2, -1, 1, 0.15, 0.2);
    expect(pair.zd).toBe(93);
    // the single-ended value of a pair stays the formula's
    expect(pair.z).toBe(f.get(0, 0.2, -1, 1, 0.15, 0.2).z);
    // no reference: no impedance, whatever the map says
    expect(m.get(0, 0.2, -1, -1, -1, 0).z).toBeNaN();
    // a failed solve (NaN) or none at all: the formula
    expect(m.get(0, 0.3, -1, 1, -1, 0)).toEqual(f.get(0, 0.3, -1, 1, -1, 0));
    expect(m.solved(0, 0.3, -1, 1, -1, 0)).toBe(false);
    expect(m.get(0, 0.25, -1, 1, -1, 0)).toEqual(f.get(0, 0.25, -1, 1, -1, 0));
  });

  test('the check with the field solver: the same findings, the numbers of the solver', () => {
    const tg = { ...DEFAULT_TARGETS };
    const a = evaluate(d, stack, tg), b = evaluate(d, stack, tg, exact);
    const kinds = (e: typeof a) => e.issues.map((i) => `${i.kind}:${d.nets[i.net]}`).sort();
    expect(kinds(b)).toEqual(kinds(a));
    // the pads of the coupling capacitors: Zdiff from the solver
    const i = d.disc.pads.findIndex((p) => d.nets[p.net] === 'TX_P' && p.gap >= 0);
    const p = d.disc.pads[i];
    expect(b.padZ[i]).toBe(exact.get(zKey(p.layer, p.w, p.refA, p.refB, p.gap, p.pw)));
    expect(Math.abs(b.padZ[i] / a.padZ[i] - 1)).toBeLessThan(0.05);
    // a net's impedance follows
    const clk = d.nets.indexOf('CLK');
    const za = a.nets.find((s) => s.net === clk)!.zMed, zb = b.nets.find((s) => s.net === clk)!.zMed;
    expect(zb).not.toBe(za);
    expect(Math.abs(zb / za - 1)).toBeLessThan(0.05);
  });
});

describe('the TDR of a net in the channel tool', () => {
  const d = loadBoard(demoBoard(), 'demo');
  const { stack } = stackFromFile(d.layers, d.stack);
  const ev = evaluate(d, stack, DEFAULT_TARGETS);
  const net = (n: string) => d.nets.indexOf(n);
  const sum = (n: string) => ev.nets.find((s) => s.net === net(n))!;
  const names = { layer: (L: number) => d.layers[L].name, pad: 'Pad', branch: 'Abzweig', viastub: 'Via-Stub' };
  /** delay of a piece or a line (ps) */
  const tau = (x: { len: number; eeff: number }) => (x.len * Math.sqrt(x.eeff)) / 0.299792458;
  const along = (ch: { stub: boolean; len: number; eeff: number }[]) => ch.filter((q) => !q.stub).reduce((a, q) => a + tau(q), 0);

  test('a straight net: all its trace on the path, its delay, the narrow neck a step of its own', () => {
    const p = netPath(d, ev, stack, net('CLK'))!;
    expect(p.diff).toBe(false);
    expect(p.len).toBeCloseTo(sum('CLK').len, 6);
    expect([p.off, p.noref, p.vias]).toEqual([0, 0, 0]);
    const ch = pathChain(p, names, 35);
    expect(ch).toHaveLength(3);
    expect(along(ch)).toBeCloseTo(sum('CLK').delay, 0);
    expect(ch[0].z).toBeCloseTo(sum('CLK').zMed, 0);
    expect(ch[1].z).toBeGreaterThan(1.5 * ch[0].z);
    expect(ch.every((c) => c.name === 'TOP' && !c.stub && c.tand > 0 && c.ac > 0)).toBe(true);
    // from the other end: the same chain the other way round
    const back: NetPath = { ...p, pieces: [...p.pieces].reverse(), ends: [p.ends[1], p.ends[0]] };
    expect(pathChain(back, names, 35)).toEqual([...ch].reverse());
  });

  test('a branch hangs off the path as an open stub; a via lies in it', () => {
    const r = netPath(d, ev, stack, net('RST'))!;
    expect(r.off).toBeGreaterThan(2);
    expect(r.len + r.off).toBeCloseTo(sum('RST').len, 6);
    const rc = pathChain(r, names, 35);
    const st = rc.filter((c) => c.stub);
    expect(st).toHaveLength(1);
    expect(st[0].name).toBe('Abzweig TOP');
    expect(st[0].len).toBeCloseTo(r.off, 2);
    // the branch is not at either end
    expect(rc.indexOf(st[0])).toBeGreaterThan(0);
    expect(rc.indexOf(st[0])).toBeLessThan(rc.length - 1);
    expect(along(rc) + tau(st[0])).toBeCloseTo(sum('RST').delay, 0);

    const s = netPath(d, ev, stack, net('SDA'))!;
    expect(s.vias).toBe(1);
    expect(s.noref).toBeGreaterThan(0);
    const via = s.pieces.find((q) => q.what === 'via')!;
    expect(Number.isFinite(via.z) && via.z > 0).toBe(true);
    expect(via.from).not.toBe(via.layer);
    // no impedance left undefined: where the trace has no reference, the neighbours' one
    const sc = pathChain(s, names, 35);
    expect(sc.every((c) => Number.isFinite(c.z) && c.z > 0 && c.eeff >= 1 && Number.isFinite(c.tand))).toBe(true);
  });

  test('a pair: differential impedance, the pads of its coupling capacitors on the path', () => {
    const p = netPath(d, ev, stack, net('TX_P'))!;
    expect(p.diff).toBe(true);
    expect(p.pieces.some((q) => q.what === 'pad')).toBe(true);
    const ch = pathChain(p, names, 35);
    expect(ch[0].z).toBeCloseTo(sum('TX_P').zMed, 0);
    expect(ch[0].z).toBeGreaterThan(80);
  });

  test('a long path: at most 36 lines, its inductance and capacitance kept', () => {
    const piece = (z: number, len: number, what: PathPiece['what'] = 'trace'): PathPiece => ({ what, layer: 0, z, eeff: 3, len, tand: 0.02, ac: 2 });
    const lc = (xs: { z: number; len: number; eeff: number; stub?: boolean }[]) => [xs.filter((x) => !x.stub).reduce((a, x) => a + x.z * tau(x), 0), xs.reduce((a, x) => a + tau(x) / x.z, 0)];
    const mk = (pieces: PathPiece[]): NetPath => ({ net: 0, diff: false, ends: ['U1', 'J1'], pieces, len: 0, off: 0, noref: 0, vias: 0 });
    // 100 stretches of 45 and 55 Ω
    const a = Array.from({ length: 100 }, (_, i) => piece(i % 2 ? 55 : 45, 1 + (i % 7) / 10));
    const ca = pathChain(mk(a), names);
    expect(ca.length).toBeLessThanOrEqual(36);
    const [l0, c0] = lc(a), [l1, c1] = lc(ca);
    expect(l1 / l0).toBeCloseTo(1, 3);
    expect(c1 / c0).toBeCloseTo(1, 3);
    // a stub after every stretch: the shortest stubs become capacitance of their line, none is lost
    const b = a.slice(0, 30).flatMap((x, i) => [x, piece(50, 0.5 + i / 20, 'branch')]);
    const cb = pathChain(mk(b), names);
    expect(cb.length).toBeLessThanOrEqual(36);
    expect(cb.filter((x) => x.stub).length).toBeLessThanOrEqual(12);
    expect(lc(cb)[1] / lc(b.map((x) => ({ ...x, stub: x.what === 'branch' })))[1]).toBeCloseTo(1, 3);
    // stretches far shorter than the edge: into their neighbour
    const c = [piece(50, 10), piece(80, 0.05), piece(60, 10)];
    expect(pathChain(mk(c), names, 0)).toHaveLength(3);
    const cc = pathChain(mk(c), names, 35);
    // the one nearer in impedance takes it
    expect(cc.map((x) => x.z)).toEqual([50, expect.closeTo(60.1, 1)]);
  });

  test('the address carries the chain to the channel tool, which keeps it', () => {
    const p = netPath(d, ev, stack, net('RST'))!;
    const lines = pathChain(p, names, 35);
    const link = { name: 'TDR RST (U1 → J1)', diff: false, ...linkPorts(DEFAULT_TARGETS), lines };
    const href = channelHref(link);
    expect(href.startsWith('./channel.html#net=')).toBe(true);
    expect(readNetLink(href.slice(href.indexOf('#')))).toEqual(link);
    expect(readNetLink('#net=@@')).toBeNull();
    expect(readNetLink('#from=trace')).toBeNull();
    expect(linkPorts({ ...DEFAULT_TARGETS, tr: 0 }).rise).toBe(35);
    const ch = sanitizeChannel({ ...DEFAULT_CHANNEL, elements: lines.map((x) => ({ kind: 'line', ...x, stub: x.stub || undefined })) });
    expect(ch.elements).toHaveLength(lines.length);
    expect(ch.elements.filter((e) => e.kind === 'line' && e.stub)).toHaveLength(1);
    expect(channelLength(ch)).toBeCloseTo(p.len, 1);
  });
});
