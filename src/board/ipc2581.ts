// Reader for IPC-2581 (revisions A, B and C, as Allegro, PADS, Zuken and other
// tools write it). It walks the XML text once, without a DOM, so it runs in a
// worker and copes with files of tens of megabytes, and keeps only the copper:
// the layers and the stackup, traces (Line, Polyline, Arc), areas (Contour with
// Cutouts), pads (standard and user primitives), drill holes and the outline.

import { tl } from '../i18n';
import type { Board, CopperLayer, FileMask, FileSheet, FileStack, Hole, Paint, Pin, Shape } from './types';

// ------------------------------------------------------------------ XML scan
type Attrs = Record<string, string>;

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string): string =>
  s.indexOf('&') < 0
    ? s
    : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
        e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m,
      );

function parseAttrs(s: string): Attrs {
  const a: Attrs = {};
  const re = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const k = m[1];
    a[k.slice(k.indexOf(':') + 1)] = unescape(m[2] ?? m[3]);
  }
  return a;
}

/**
 * Calls open(name, attrs) and close(name) for every element, in document
 * order (self-closing elements get both). Names lose their namespace prefix;
 * attributes are parsed only when asked for (attrs() is lazy).
 */
function scan(text: string, open: (name: string, attrs: () => Attrs) => void, close: (name: string) => void, progress?: (f: number) => void): void {
  const n = text.length;
  let i = text.indexOf('<');
  let nextReport = 1 << 22;
  while (i >= 0 && i < n) {
    const c = text.charCodeAt(i + 1);
    if (c === 63 /* ? */) {
      const e = text.indexOf('?>', i + 2);
      i = e < 0 ? -1 : text.indexOf('<', e + 2);
      continue;
    }
    if (c === 33 /* ! */) {
      let e: number;
      if (text.startsWith('<!--', i)) e = text.indexOf('-->', i + 4) + 2;
      else if (text.startsWith('<![CDATA[', i)) e = text.indexOf(']]>', i + 9) + 2;
      else e = text.indexOf('>', i + 2);
      i = e < 2 ? -1 : text.indexOf('<', e + 1);
      continue;
    }
    if (c === 47 /* / */) {
      const e = text.indexOf('>', i + 2);
      if (e < 0) break;
      const name = text.slice(i + 2, e).trim();
      close(name.slice(name.indexOf(':') + 1));
      i = text.indexOf('<', e + 1);
      continue;
    }
    // start tag: its end is the first '>' outside quotes
    let j = i + 1;
    while (j < n) {
      const d = text.charCodeAt(j);
      if (d === 62 /* > */ || d === 32 || d === 9 || d === 10 || d === 13 || d === 47) break;
      j++;
    }
    const raw = text.slice(i + 1, j);
    const name = raw.slice(raw.indexOf(':') + 1);
    let k = j, q = 0;
    while (k < n) {
      const d = text.charCodeAt(k);
      if (q) {
        if (d === q) q = 0;
      } else if (d === 34 || d === 39) q = d;
      else if (d === 62) break;
      k++;
    }
    const selfClose = text.charCodeAt(k - 1) === 47;
    const attrText = text.slice(j, selfClose ? k - 1 : k);
    let cached: Attrs | null = null;
    open(name, () => (cached ??= parseAttrs(attrText)));
    if (selfClose) close(name);
    i = text.indexOf('<', k + 1);
    if (progress && i > nextReport) {
      progress(i / n);
      nextReport = i + (1 << 22);
    }
  }
}

// ------------------------------------------------------------------ geometry helpers
const UNIT_MM: Record<string, number> = { MILLIMETER: 1, MM: 1, INCH: 25.4, MICRON: 0.001, MIL: 0.0254, MILS: 0.0254, CENTIMETER: 10 };

/** copper layer functions; everything else (masks, legend, drill, documentation, dielectric) is not copper */
const COPPER_FN = new Set(['CONDUCTOR', 'SIGNAL', 'PLANE', 'MIXED', 'POWER_GROUND', 'CONDFILM', 'CONDFOIL']);

/** affine map: x' = a·x + c·y + e, y' = b·x + d·y + f */
interface Tf {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}
const ID: Tf = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
/** p ↦ outer(inner(p)) */
const compose = (o: Tf, i: Tf): Tf => ({
  a: o.a * i.a + o.c * i.b,
  b: o.b * i.a + o.d * i.b,
  c: o.a * i.c + o.c * i.d,
  d: o.b * i.c + o.d * i.d,
  e: o.a * i.e + o.c * i.f + o.e,
  f: o.b * i.e + o.d * i.f + o.f,
});
/** an Xform element: scale, mirror (x → −x), rotation counter-clockwise in degrees, then offset */
function xform(a: Attrs, scale: number): Tf {
  const s = num(a.scale, 1);
  const m = a.mirror === 'true' || a.mirror === '1';
  const r = (num(a.rotation, 0) * Math.PI) / 180;
  const cs = Math.cos(r) * s, sn = Math.sin(r) * s;
  const mx = m ? -1 : 1;
  return { a: cs * mx, b: sn * mx, c: -sn, d: cs, e: num(a.xOffset, 0) * scale, f: num(a.yOffset, 0) * scale };
}
const shift = (x: number, y: number): Tf => ({ ...ID, e: x, f: y });
const det = (t: Tf): number => Math.abs(t.a * t.d - t.b * t.c);

function num(s: string | undefined, dflt: number): number {
  if (s === undefined) return dflt;
  const v = parseFloat(s);
  return isFinite(v) ? v : dflt;
}

function mapShape(s: Shape, t: Tf): Shape {
  if (t === ID) return s;
  const X = (x: number, y: number) => t.a * x + t.c * y + t.e;
  const Y = (x: number, y: number) => t.b * x + t.d * y + t.f;
  const k = Math.sqrt(det(t));
  if (s.k === 'circle') return { k: 'circle', x: X(s.x, s.y), y: Y(s.x, s.y), r: s.r * k };
  if (s.k === 'cap') return { k: 'cap', x1: X(s.x1, s.y1), y1: Y(s.x1, s.y1), x2: X(s.x2, s.y2), y2: Y(s.x2, s.y2), r: s.r * k };
  return {
    k: 'poly',
    rings: s.rings.map((r) => {
      const o = new Float64Array(r.length);
      for (let i = 0; i < r.length; i += 2) {
        o[i] = X(r[i], r[i + 1]);
        o[i + 1] = Y(r[i], r[i + 1]);
      }
      return o;
    }),
  };
}

/** points of an arc from (x1,y1) to (x2,y2) around (cx,cy), without the start point; a full circle when start = end */
function arcPoints(x1: number, y1: number, x2: number, y2: number, cx: number, cy: number, cw: boolean, out: number[]): void {
  const r = Math.hypot(x1 - cx, y1 - cy);
  const a0 = Math.atan2(y1 - cy, x1 - cx);
  let a1 = Math.atan2(y2 - cy, x2 - cx);
  const same = Math.hypot(x2 - x1, y2 - y1) < 1e-9 * Math.max(1, r);
  let sweep: number;
  if (cw) {
    sweep = a1 - a0;
    while (sweep >= 0) sweep -= 2 * Math.PI;
    if (same) sweep = -2 * Math.PI;
  } else {
    sweep = a1 - a0;
    while (sweep <= 0) sweep += 2 * Math.PI;
    if (same) sweep = 2 * Math.PI;
  }
  if (!(r > 0)) {
    out.push(x2, y2);
    return;
  }
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 16)));
  for (let i = 1; i < n; i++) {
    a1 = a0 + (sweep * i) / n;
    out.push(cx + r * Math.cos(a1), cy + r * Math.sin(a1));
  }
  out.push(x2, y2);
}

function ngon(nSides: number, rx: number, ry: number, rot = 0): Float64Array {
  const r = new Float64Array(nSides * 2);
  for (let i = 0; i < nSides; i++) {
    const a = rot + (2 * Math.PI * i) / nSides;
    r[2 * i] = rx * Math.cos(a);
    r[2 * i + 1] = ry * Math.sin(a);
  }
  return r;
}
const regular = (nSides: number, rx: number, ry: number, rot = 0): Shape => ({ k: 'poly', rings: [ngon(nSides, rx, ry, rot)] });
const rect = (w: number, h: number): Shape => ({ k: 'poly', rings: [new Float64Array([-w / 2, -h / 2, w / 2, -h / 2, w / 2, h / 2, -w / 2, h / 2])] });
const ring = (ro: number, ri: number): Shape => ({ k: 'poly', rings: [ngon(32, ro, ro), ngon(32, ri, ri)] });

/** a standard primitive (pad shape) centred on the origin, or null for one that has no copper */
function primitive(name: string, a: Attrs, s: number): Shape | null {
  const w = num(a.width, 0) * s, h = num(a.height, 0) * s;
  switch (name) {
    case 'Circle':
      return { k: 'circle', x: 0, y: 0, r: (num(a.diameter, 0) * s) / 2 };
    case 'RectCenter':
    case 'RectRound':
    case 'RectCham':
    case 'Diamond':
      return name === 'Diamond'
        ? { k: 'poly', rings: [new Float64Array([0, -h / 2, w / 2, 0, 0, h / 2, -w / 2, 0])] }
        : rect(w, h);
    case 'RectCorner': {
      const x0 = num(a.lowerLeftX, 0) * s, y0 = num(a.lowerLeftY, 0) * s, x1 = num(a.upperRightX, 0) * s, y1 = num(a.upperRightY, 0) * s;
      return { k: 'poly', rings: [new Float64Array([x0, y0, x1, y0, x1, y1, x0, y1])] };
    }
    case 'Oval':
      return w >= h ? { k: 'cap', x1: -(w - h) / 2, y1: 0, x2: (w - h) / 2, y2: 0, r: h / 2 } : { k: 'cap', x1: 0, y1: -(h - w) / 2, x2: 0, y2: (h - w) / 2, r: w / 2 };
    case 'Ellipse':
      return regular(32, w / 2, h / 2);
    case 'Triangle':
      return { k: 'poly', rings: [new Float64Array([-num(a.base, 0) * s / 2, -num(a.height, 0) * s / 2, num(a.base, 0) * s / 2, -num(a.height, 0) * s / 2, 0, num(a.height, 0) * s / 2])] };
    case 'Hexagon':
      return regular(6, (num(a.length, 0) * s) / 2, (num(a.length, 0) * s) / 2);
    case 'Octagon':
      return regular(8, (num(a.length, 0) * s) / 2, (num(a.length, 0) * s) / 2, Math.PI / 8);
    case 'Donut':
    case 'Thermal': {
      const ro = (num(a.outerDiameter, 0) * s) / 2, ri = (num(a.innerDiameter, 0) * s) / 2;
      return ro > ri && ri > 0 ? ring(ro, ri) : { k: 'circle', x: 0, y: 0, r: ro };
    }
    default:
      return null;
  }
}
const PRIMITIVES = new Set(['Circle', 'RectCenter', 'RectRound', 'RectCham', 'RectCorner', 'Diamond', 'Oval', 'Ellipse', 'Triangle', 'Hexagon', 'Octagon', 'Donut', 'Thermal']);

// ------------------------------------------------------------------ the reader
interface StackRow {
  name: string;
  t: number;
  seq: number;
  order: number;
  material: string;
  type: string;
  spec: string;
  er: number | null;
  tand: number | null;
}

interface Group {
  rows: StackRow[];
}

/** a local shape of a dictionary entry or feature, before it is placed */
interface Local {
  shape: Shape;
  /** a stroke of a Line/Polyline/Arc (kept as a trace when it is drawn in a layer feature) */
  stroke: boolean;
  path: number;
}

export interface ReadOptions {
  progress?: (f: number) => void;
}

export function readIpc2581(text: string, opts: ReadOptions = {}): Board {
  const notes: string[] = [];
  let software = '', revision = '';
  let cadScale = 1, cadUnits = '';
  let ctxScale = 1;

  // nets
  const nets: string[] = [''];
  const netIx = new Map<string, number>([['', 0]]);
  const netOf = (name: string | undefined): number => {
    const k = (name ?? '').trim();
    let i = netIx.get(k);
    if (i === undefined) {
      i = nets.length;
      nets.push(k);
      netIx.set(k, i);
    }
    return i;
  };

  // layers
  const layerInfo = new Map<string, { fn: string; side: string; negative: boolean; span?: [string, string] }>();
  const layerOrder: string[] = [];

  // stackup
  const specs = new Map<string, { er: number | null; tand: number | null; material: string; type: string }>();
  let spec: { name: string; er: number | null; tand: number | null; material: string; type: string } | null = null;
  let specKind = '';
  const groups: Group[] = [];
  let group: Group | null = null;
  let row: StackRow | null = null;
  let stackupSeen = 0;

  // dictionaries
  const lineDesc = new Map<string, number>(); // id → width (mm)
  const fillHollow = new Set<string>();
  let fillId = '';
  const stdDict = new Map<string, Local[]>();
  const userDict = new Map<string, Local[]>();
  let entry: { dict: Map<string, Local[]>; id: string; items: Local[] } | null = null;
  let lineDescId = '';

  // the step and its features
  let stepCount = 0;
  let inStep = false, skipStep = false;
  let feature: { layer: string; copper: boolean; drill: boolean } | null = null;
  let set: { net: number; pos: boolean } | null = null;
  const paints = new Map<string, Paint[]>();
  const holesRaw: { x: number; y: number; d: number; net: number; layer: string; span?: [string, string]; plated: boolean }[] = [];
  // older files (revision A, Zuken): pads and holes of a via or pin as a PadStack with its net
  let padstackNet: number | null = null;
  let layerHole: (typeof holesRaw)[number] | null = null;
  const outline: Float64Array[] = [];
  let inProfile = false;
  // component pins: the pads that name their component (PinRef), on the copper layers
  const pinsRaw: { comp: string; net: number; x: number; y: number; layer: string }[] = [];

  // traces (growable)
  let tn = 0, cap = 1024;
  let tLayer = new Int16Array(cap), tNet = new Int32Array(cap), tXY = new Float64Array(cap * 4), tW = new Float64Array(cap), tPath = new Int32Array(cap);
  let pathSeq = 0;
  const traceLayerIx = new Map<string, number>();
  const traceLayers: string[] = [];
  const pushTrace = (layer: string, net: number, x1: number, y1: number, x2: number, y2: number, w: number, path: number) => {
    if (tn === cap) {
      cap *= 2;
      const g = <T extends Int16Array | Int32Array | Float64Array>(a: T, n: number): T => {
        const b = new (a.constructor as new (n: number) => T)(n);
        b.set(a);
        return b;
      };
      tLayer = g(tLayer, cap);
      tNet = g(tNet, cap);
      tXY = g(tXY, cap * 4);
      tW = g(tW, cap);
      tPath = g(tPath, cap);
    }
    let li = traceLayerIx.get(layer);
    if (li === undefined) {
      li = traceLayers.length;
      traceLayers.push(layer);
      traceLayerIx.set(layer, li);
    }
    tLayer[tn] = li;
    tNet[tn] = net;
    tXY.set([x1, y1, x2, y2], tn * 4);
    tW[tn] = w;
    tPath[tn] = path;
    tn++;
  };

  // placement of the geometry being read (Features, Pad): Location and Xform
  let place: { loc: Tf; xf: Tf } | null = null;
  // geometry under construction
  let poly: { rings: Float64Array[]; pts: number[] | null } | null = null;
  let pline: { pts: number[]; w: number; stroke: 'line' | 'pline' | 'arc'; arc?: Attrs } | null = null;
  let localXf: Tf | null = null; // Xform inside a primitive
  let primName = '';
  let primAttrs: Attrs | null = null;
  let primFill = true;

  const tags: string[] = [];
  const parent = (k = 1) => tags[tags.length - 1 - k] ?? '';

  /** receives a finished local shape in the current context */
  const emit = (shape: Shape, stroke: boolean, path: number): void => {
    if (entry) {
      entry.items.push({ shape: localXf ? mapShape(shape, localXf) : shape, stroke, path });
      return;
    }
    if (inProfile) {
      if (shape.k === 'poly') outline.push(...shape.rings);
      return;
    }
    if (!feature?.copper || !set || !place) return;
    let t = compose(place.loc, place.xf);
    if (localXf) t = compose(t, localXf);
    const s = mapShape(shape, t);
    const pad = !stroke && (tags.includes('Pad') || tags.includes('LayerPad'));
    paints.get(feature.layer)!.push(pad ? { shape: s, net: set.net, pos: set.pos, pad } : { shape: s, net: set.net, pos: set.pos });
    if (stroke && s.k === 'cap' && s.r > 0) pushTrace(feature.layer, set.net, s.x1, s.y1, s.x2, s.y2, 2 * s.r, path);
  };

  const strokeOut = (pts: number[], w: number, path: number): void => {
    if (!(w > 0)) return; // an outline drawn with no width: no copper
    for (let i = 0; i + 3 < pts.length; i += 2) {
      if (pts[i] === pts[i + 2] && pts[i + 1] === pts[i + 3] && pts.length > 4) continue;
      emit({ k: 'cap', x1: pts[i], y1: pts[i + 1], x2: pts[i + 2], y2: pts[i + 3], r: w / 2 }, true, path);
    }
  };

  /** a referenced dictionary entry, placed at the current location */
  const emitRef = (items: Local[] | undefined): void => {
    if (!items) return;
    const saved = localXf;
    localXf = null;
    for (const it of items) emit(it.shape, false, 0);
    localXf = saved;
  };

  const open = (name: string, attrs: () => Attrs): void => {
    tags.push(name);
    if (skipStep && name !== 'Step') return;
    switch (name) {
      case 'IPC-2581':
        revision = attrs().revision ?? '';
        return;
      case 'SoftwarePackage': {
        const a = attrs();
        software = [a.vendor, a.name, a.revision].filter(Boolean).join(' ');
        return;
      }
      case 'CadHeader': {
        cadUnits = (attrs().units ?? 'MILLIMETER').toUpperCase();
        cadScale = UNIT_MM[cadUnits] ?? 1;
        if (!(cadUnits in UNIT_MM)) notes.push(tl`Unbekannte Einheit „${cadUnits}“, als Millimeter gelesen.`);
        ctxScale = cadScale;
        return;
      }
      case 'DictionaryStandard':
      case 'DictionaryUser':
      case 'DictionaryLineDesc':
      case 'DictionaryFillDesc':
      case 'DictionaryFont':
      case 'DictionaryColor': {
        const u = attrs().units;
        ctxScale = u ? UNIT_MM[u.toUpperCase()] ?? 1 : cadScale;
        return;
      }
      case 'EntryStandard':
        entry = { dict: stdDict, id: attrs().id ?? '', items: [] };
        return;
      case 'EntryUser':
        entry = { dict: userDict, id: attrs().id ?? '', items: [] };
        return;
      case 'EntryLineDesc':
        lineDescId = attrs().id ?? '';
        return;
      case 'EntryFillDesc':
        fillId = attrs().id ?? '';
        return;
      case 'FillDesc':
        if (fillId && (attrs().fillProperty ?? '').toUpperCase() === 'HOLLOW') fillHollow.add(fillId);
        return;
      case 'FillDescRef':
        if (fillHollow.has(attrs().id ?? '')) primFill = false;
        return;
      case 'LineDesc': {
        const w = num(attrs().lineWidth, 0) * ctxScale;
        if (pline) pline.w = w;
        else if (lineDescId) lineDesc.set(lineDescId, w);
        return;
      }
      case 'LineDescRef':
        if (pline) pline.w = lineDesc.get(attrs().id ?? '') ?? 0;
        return;
      case 'Spec':
        spec = { name: attrs().name ?? '', er: null, tand: null, material: '', type: '' };
        return;
      case 'General':
      case 'Dielectric':
      case 'Conductor':
        if (spec) specKind = (attrs().type ?? '').toUpperCase() + '|' + (attrs().comment ?? '').toUpperCase();
        return;
      case 'Property':
        if (spec) {
          const a = attrs();
          if (specKind.startsWith('DIELECTRIC_CONSTANT')) spec.er = num(a.value, NaN);
          else if (specKind.startsWith('LOSS_TANGENT')) spec.tand = num(a.value, NaN);
          else if (specKind.startsWith('MATERIAL')) spec.material = a.text ?? '';
          else if (specKind.includes('LAYER_TYPE')) spec.type = (a.text ?? '').toUpperCase();
        }
        return;
      case 'Layer':
        if (parent() === 'CadData' || parent() === 'LayerDesc') {
          const a = attrs();
          const nm = a.name ?? '';
          layerInfo.set(nm, { fn: (a.layerFunction ?? '').toUpperCase(), side: (a.side ?? '').toUpperCase(), negative: (a.polarity ?? '').toUpperCase() === 'NEGATIVE' });
          layerOrder.push(nm);
        }
        return;
      case 'Span': {
        const a = attrs();
        if (!a.fromLayer || !a.toLayer) return;
        if (parent() === 'LayerHole' && layerHole) layerHole.span = [a.fromLayer, a.toLayer];
        const l = layerInfo.get(layerOrder[layerOrder.length - 1] ?? '');
        if (l && parent() === 'Layer') l.span = [a.fromLayer, a.toLayer];
        return;
      }
      case 'PadStack':
        if (inStep) padstackNet = netOf(attrs().net);
        return;
      case 'LayerHole':
        if (padstackNet !== null) {
          const a = attrs();
          layerHole = {
            x: num(a.x, 0) * cadScale,
            y: num(a.y, 0) * cadScale,
            d: num(a.diameter, 0) * cadScale,
            net: padstackNet,
            layer: '',
            plated: !/^NONPLATED|^NON_PLATED/i.test(a.platingStatus ?? ''),
          };
          holesRaw.push(layerHole);
        }
        return;
      case 'LayerPad':
        if (padstackNet !== null) {
          const nm = attrs().layerRef ?? '';
          const info = layerInfo.get(nm);
          const copper = !!info && COPPER_FN.has(info.fn);
          if (copper && !paints.has(nm)) paints.set(nm, []);
          feature = { layer: nm, copper, drill: false };
          set = { net: padstackNet, pos: !info?.negative };
          place = { loc: ID, xf: ID };
        }
        return;
      case 'Stackup':
        stackupSeen++;
        return;
      case 'StackupGroup':
        if (stackupSeen <= 1) {
          group = { rows: [] };
          groups.push(group);
        }
        return;
      case 'StackupLayer': {
        if (!group) return;
        const a = attrs();
        row = {
          name: a.layerOrGroupRef ?? '',
          t: num(a.thickness, 0) * cadScale,
          seq: num(a.sequence, NaN),
          order: group.rows.length,
          material: (a.materialType ?? '').toUpperCase(),
          type: '',
          spec: '',
          er: null,
          tand: null,
        };
        group.rows.push(row);
        return;
      }
      case 'SpecRef':
        if (row) row.spec = attrs().id ?? '';
        return;
      case 'NonstandardAttribute':
        if (row) {
          const a = attrs();
          const v = num(a.value, NaN);
          if (a.name === 'LAYER_DIELECTRIC_CONSTANT' && isFinite(v)) row.er = v;
          else if (a.name === 'LAYER_LOSS_TANGENT' && isFinite(v)) row.tand = v;
          else if (a.name === 'LAYER_TYPE') row.type = (a.value ?? '').toUpperCase();
        }
        return;
      case 'Step':
        stepCount++;
        // panels repeat the board as a further step: the first one is read
        if (stepCount > 1 && paints.size) skipStep = true;
        inStep = !skipStep;
        return;
      case 'Profile':
        if (inStep) inProfile = true;
        return;
      case 'LayerFeature': {
        if (!inStep) return;
        const nm = attrs().layerRef ?? '';
        const info = layerInfo.get(nm);
        const copper = !!info && COPPER_FN.has(info.fn);
        feature = { layer: nm, copper, drill: info?.fn === 'DRILL' || (!info && /drill/i.test(nm)) };
        if (copper && !paints.has(nm)) paints.set(nm, []);
        return;
      }
      case 'Set': {
        if (!feature) return;
        const a = attrs();
        const neg = (a.polarity ?? '').toUpperCase() === 'NEGATIVE';
        const layerNeg = layerInfo.get(feature.layer)?.negative ?? false;
        set = { net: netOf(a.net), pos: neg === layerNeg };
        return;
      }
      case 'Hole':
        if (feature && set && inStep) {
          const a = attrs();
          holesRaw.push({
            x: num(a.x, 0) * cadScale,
            y: num(a.y, 0) * cadScale,
            d: num(a.diameter, 0) * cadScale,
            net: set.net,
            layer: feature.layer,
            plated: !/^NONPLATED|^NON_PLATED/i.test(a.platingStatus ?? ''),
          });
        }
        return;
      case 'Features':
      case 'Pad':
        if (feature || entry) place = { loc: ID, xf: ID };
        return;
      case 'PinRef':
        if (feature?.copper && set && place && parent() === 'Pad' && inStep) {
          const comp = attrs().componentRef;
          if (comp) pinsRaw.push({ comp, net: set.net, x: place.loc.e, y: place.loc.f, layer: feature.layer });
        }
        return;
      case 'Location':
        if (place && (parent() === 'Features' || parent() === 'Pad' || parent() === 'LayerPad')) {
          const a = attrs();
          place.loc = shift(num(a.x, 0) * ctxScale, num(a.y, 0) * ctxScale);
        }
        return;
      case 'Xform': {
        const p = parent();
        if (place && (p === 'Features' || p === 'Pad' || p === 'LayerPad')) place.xf = xform(attrs(), ctxScale);
        else if (PRIMITIVES.has(p) || p === 'Contour' || p === 'UserSpecial') localXf = xform(attrs(), ctxScale);
        return;
      }
      case 'StandardPrimitiveRef':
        if (!entry || entry.dict !== stdDict) emitRef(stdDict.get(attrs().id ?? ''));
        return;
      case 'UserPrimitiveRef':
        emitRef(userDict.get(attrs().id ?? ''));
        return;
      case 'Contour':
        poly = { rings: [], pts: null };
        return;
      case 'Polygon':
      case 'Cutout':
        if (poly) poly.pts = [];
        else if (inProfile) poly = { rings: [], pts: [] };
        return;
      case 'Polyline':
        pline = { pts: [], w: 0, stroke: 'pline' };
        return;
      case 'Line': {
        const a = attrs();
        const s = ctxScale;
        pline = { pts: [num(a.startX, 0) * s, num(a.startY, 0) * s, num(a.endX, 0) * s, num(a.endY, 0) * s], w: 0, stroke: 'line' };
        return;
      }
      case 'Arc':
        pline = { pts: [], w: 0, stroke: 'arc', arc: attrs() };
        return;
      case 'PolyBegin': {
        const a = attrs();
        const pts = pline?.pts ?? poly?.pts;
        if (pts) pts.push(num(a.x, 0) * ctxScale, num(a.y, 0) * ctxScale);
        return;
      }
      case 'PolyStepSegment':
      case 'PolyStepCurve': {
        const pts = pline?.pts ?? poly?.pts;
        if (!pts || pts.length < 2) return;
        const a = attrs();
        const s = ctxScale;
        const x = num(a.x, 0) * s, y = num(a.y, 0) * s;
        if (name === 'PolyStepSegment') pts.push(x, y);
        else arcPoints(pts[pts.length - 2], pts[pts.length - 1], x, y, num(a.centerX, 0) * s, num(a.centerY, 0) * s, a.clockwise === 'true', pts);
        return;
      }
      default:
        if (PRIMITIVES.has(name)) {
          primName = name;
          primAttrs = attrs();
          primFill = true;
          localXf = null;
        }
    }
  };

  const close = (name: string): void => {
    tags.pop();
    if (skipStep) {
      if (name === 'Step') skipStep = false;
      return;
    }
    switch (name) {
      case 'CadHeader':
        return;
      case 'DictionaryStandard':
      case 'DictionaryUser':
      case 'DictionaryLineDesc':
      case 'DictionaryFillDesc':
      case 'DictionaryFont':
      case 'DictionaryColor':
        ctxScale = cadScale;
        return;
      case 'EntryStandard':
      case 'EntryUser':
        if (entry) entry.dict.set(entry.id, entry.items);
        entry = null;
        localXf = null;
        return;
      case 'EntryLineDesc':
        lineDescId = '';
        return;
      case 'EntryFillDesc':
        fillId = '';
        return;
      case 'Spec':
        if (spec) specs.set(spec.name, spec);
        spec = null;
        return;
      case 'StackupLayer':
        row = null;
        return;
      case 'StackupGroup':
        group = null;
        return;
      case 'Step':
        inStep = false;
        return;
      case 'Profile':
        inProfile = false;
        return;
      case 'LayerFeature':
        feature = null;
        return;
      case 'Set':
        set = null;
        return;
      case 'PadStack':
        padstackNet = null;
        return;
      case 'LayerHole':
        layerHole = null;
        return;
      case 'LayerPad':
        if (padstackNet !== null) {
          feature = null;
          set = null;
          place = null;
        }
        return;
      case 'Features':
      case 'Pad':
        place = null;
        localXf = null;
        return;
      case 'UserSpecial':
        localXf = null;
        return;
      case 'Polygon':
      case 'Cutout':
        if (poly?.pts) {
          if (poly.pts.length >= 6) poly.rings.push(Float64Array.from(poly.pts));
          poly.pts = null;
          if (inProfile && !tags.includes('Contour')) {
            outline.push(...poly.rings);
            poly = null;
          }
        }
        return;
      case 'Contour':
        if (poly && poly.rings.length) emit({ k: 'poly', rings: poly.rings }, false, 0);
        poly = null;
        localXf = null;
        return;
      case 'Polyline':
      case 'Line':
      case 'Arc': {
        if (!pline) return;
        const p = pline;
        pline = null;
        if (p.stroke === 'arc' && p.arc) {
          const a = p.arc, s = ctxScale;
          const pts = [num(a.startX, 0) * s, num(a.startY, 0) * s];
          arcPoints(pts[0], pts[1], num(a.endX, 0) * s, num(a.endY, 0) * s, num(a.centerX, 0) * s, num(a.centerY, 0) * s, a.clockwise === 'true', pts);
          p.pts = pts;
        }
        strokeOut(p.pts, p.w, ++pathSeq);
        return;
      }
      default:
        if (name === primName && primAttrs) {
          const s = primitive(name, primAttrs, ctxScale);
          if (s && primFill) emit(s, false, 0);
          primName = '';
          primAttrs = null;
          localXf = null;
        }
    }
  };

  scan(text, open, close, opts.progress);

  // ---------------------------------------------------------------- copper layers, top to bottom
  const isCopperRow = (r: StackRow) => {
    const info = layerInfo.get(r.name);
    if (info) return COPPER_FN.has(info.fn);
    return r.material === 'COPPER' || r.type === 'CONDUCTOR' || r.type === 'PLANE' || r.type === 'SIGNAL';
  };
  // the stackup group with the most copper layers (rigid-flex files list the flex parts as further groups)
  let best: StackRow[] = [];
  for (const g of groups) {
    const rows = [...g.rows].sort((a, b) => (isFinite(a.seq) && isFinite(b.seq) ? a.seq - b.seq : a.order - b.order));
    const seen = new Set<string>();
    const uniq = rows.filter((r) => (seen.has(r.name) ? false : (seen.add(r.name), true)));
    if (uniq.filter(isCopperRow).length > best.filter(isCopperRow).length) best = uniq;
  }
  let order = best.filter(isCopperRow).map((r) => r.name);
  const withCopper = layerOrder.filter((n) => COPPER_FN.has(layerInfo.get(n)!.fn));
  if (order.length < 2 || withCopper.some((n) => paints.has(n) && !order.includes(n))) {
    // no usable stackup: the order of the layer list, with the top side first and the bottom side last
    const rank = (n: string) => {
      const s = layerInfo.get(n)!.side;
      return s === 'TOP' ? 0 : s === 'BOTTOM' ? 2 : 1;
    };
    order = [...withCopper].sort((a, b) => rank(a) - rank(b) || withCopper.indexOf(a) - withCopper.indexOf(b));
    if (best.length) notes.push(tl('Die Reihenfolge der Kupferlagen stammt aus der Lagenliste, nicht aus dem Lagenaufbau der Datei: bitte prüfen.'));
  }
  // pseudo layers of zero thickness that only carry pads (PADS: DRILLPADS) are no copper plane of the board
  const rowT = new Map(best.map((r) => [r.name, r.t]));
  const traced = new Set<string>();
  for (let i = 0; i < tn; i++) traced.add(traceLayers[tLayer[i]]);
  const anyT = order.some((n) => (rowT.get(n) ?? 0) > 0.002);
  const dropped = order.filter((n) => anyT && (rowT.get(n) ?? 0) < 0.002 && !traced.has(n));
  if (dropped.length) {
    order = order.filter((n) => !dropped.includes(n));
    notes.push(tl`Kupferlage ohne Dicke und ohne Leiterbahnen übergangen: ${dropped.join(', ')}.`);
  }
  const copper: CopperLayer[] = order.map((n) => {
    const info = layerInfo.get(n);
    return { name: n, fn: info?.fn ?? 'CONDUCTOR', negative: info?.negative ?? false, paint: paints.get(n) ?? [] };
  });
  const cuIx = new Map(order.map((n, i) => [n, i]));
  const pins: Pin[] = [];
  for (const p of pinsRaw) {
    const layer = cuIx.get(p.layer);
    if (layer !== undefined) pins.push({ comp: p.comp, net: p.net, x: p.x, y: p.y, layer });
  }

  // ---------------------------------------------------------------- stackup between the copper layers
  const rowsByName = new Map(best.map((r) => [r.name, r]));
  const t = order.map((n) => rowsByName.get(n)?.t ?? 0);
  // KiCad refers to its specs as SPEC_<layer> and names them <layer>_<n>: where the name is not found, that
  const specOf = (id: string) => {
    const sp = specs.get(id);
    if (sp || !/^SPEC_/i.test(id)) return sp;
    const want = id.replace(/^SPEC_/i, '');
    const hits = [...specs.keys()].filter((k) => k === want || k.replace(/_\d+$/, '') === want);
    return hits.length === 1 ? specs.get(hits[0]) : undefined;
  };
  const diel: FileStack['diel'] = [];
  for (let i = 0; i + 1 < order.length; i++) {
    const a = best.findIndex((r) => r.name === order[i]);
    const b = best.findIndex((r) => r.name === order[i + 1]);
    let h = 0, he = 0, ht = 0, known = 0;
    let tand: number | null = null;
    const names: string[] = [];
    let core = 0;
    if (a >= 0 && b > a) {
      for (const r of best.slice(a + 1, b)) {
        if (isCopperRow(r) || !(r.t > 0)) continue;
        const sp = specOf(r.spec);
        // a core by its layer function, material or name
        if (layerInfo.get(r.name)?.fn === 'DIELCORE' || /core/i.test(`${r.material} ${r.type} ${r.name} ${sp?.type ?? ''} ${sp?.material ?? ''}`)) core += r.t;
        const er = r.er ?? (sp?.er != null && isFinite(sp.er) ? sp.er : null);
        const td = r.tand ?? (sp?.tand != null && isFinite(sp.tand) ? sp.tand : null);
        h += r.t;
        if (er !== null && er >= 1) {
          he += er * r.t;
          known += r.t;
        }
        if (td !== null) {
          ht += td * r.t;
          tand = 0;
        }
        names.push(r.name);
      }
    }
    if (tand !== null && h > 0) tand = ht / h;
    diel.push({ h, er: known > 0 ? Math.round((he / known) * 1e6) / 1e6 : null, tand, name: names.join(' + '), core: h > 0 && core > h / 2 });
  }
  // solder mask: the rows of a SOLDERMASK layer above the first and below the last copper layer
  const maskRow = (rows: StackRow[]): FileMask | null => {
    const r = rows.find((x) => layerInfo.get(x.name)?.fn === 'SOLDERMASK' && x.t > 0);
    if (!r) return null;
    const sp = specOf(r.spec);
    const er = r.er ?? (sp?.er != null && isFinite(sp.er) ? sp.er : null);
    return { t: r.t, er: er !== null && er >= 1 ? er : null };
  };
  const iTop = best.findIndex((r) => r.name === order[0]), iBot = best.findIndex((r) => r.name === order[order.length - 1]);
  const mask = { top: iTop > 0 ? maskRow(best.slice(0, iTop)) : null, bottom: iBot >= 0 ? maskRow(best.slice(iBot + 1)) : null };
  // every sheet, for the layer stack tab: the copper layers kept above, the rest with a thickness
  const kept = new Set(order);
  const sheets: FileSheet[] = [];
  for (const r of best) {
    const cu = isCopperRow(r);
    if (cu ? !kept.has(r.name) : !(r.t > 0)) continue;
    const fn = layerInfo.get(r.name)?.fn ?? '';
    const sp = specOf(r.spec);
    const txt = `${r.material} ${r.type} ${r.name} ${sp?.type ?? ''} ${sp?.material ?? ''}`;
    // silkscreen, paste and documentation layers some tools list with a thickness are no sheet of the board
    if (!cu && (/^(LEGEND|SILKSCREEN|SOLDERPASTE|PASTEMASK|DOCUMENT|ASSEMBLY|DRILL)/.test(fn) || /silk|paste|legend/i.test(r.name))) continue;
    const kind: FileSheet['kind'] = cu
      ? fn === 'PLANE' || fn === 'POWER_GROUND' || /^(gnd|pwr|vcc|vdd|vss|plane)|_(gnd|pwr|plane)$/i.test(r.name) ? 'plane' : 'copper'
      : fn === 'SOLDERMASK' || /solder_?mask|^mask/i.test(`${sp?.type ?? ''} ${r.type} ${r.name}`) ? 'mask'
      : fn === 'COATINGCOND' || fn === 'COATINGNONCOND' || /finish|enig|hasl|osp/i.test(txt) ? 'finish'
      : fn === 'DIELADHV' || /adhes/i.test(txt) ? 'adhesive'
      : fn === 'DIELBASE' || /polyimid|kapton|coverlay/i.test(txt) ? 'polyimide'
      : fn === 'DIELCORE' || /core/i.test(txt) ? 'core'
      : 'prepreg';
    const er = r.er ?? (sp?.er != null && isFinite(sp.er) ? sp.er : null);
    const td = r.tand ?? (sp?.tand != null && isFinite(sp.tand) ? sp.tand : null);
    const material = (sp?.material || r.material || '').replace(/_/g, ' ').trim();
    sheets.push({ name: r.name, t: r.t, er: er !== null && er >= 1 ? er : null, tand: td !== null && td >= 0 ? td : null, kind, material });
  }
  const stack: FileStack = { t, diel, complete: t.every((x) => x > 0) && diel.every((d) => d.h > 0), mask, sheets };

  // ---------------------------------------------------------------- holes
  const holes: Hole[] = [];
  for (const h of holesRaw) {
    const span = h.span ?? layerInfo.get(h.layer)?.span;
    let from = 0, to = order.length - 1;
    if (span) {
      const f = cuIx.get(span[0]), g = cuIx.get(span[1]);
      if (f !== undefined && g !== undefined) [from, to] = f <= g ? [f, g] : [g, f];
    }
    holes.push({ x: h.x, y: h.y, d: h.d, net: h.net, from, to, plated: h.plated });
  }

  // ---------------------------------------------------------------- traces, renumbered to copper indices
  const keep: number[] = [];
  for (let i = 0; i < tn; i++) if (cuIx.has(traceLayers[tLayer[i]])) keep.push(i);
  const traces = {
    n: keep.length,
    layer: new Int16Array(keep.length),
    net: new Int32Array(keep.length),
    xy: new Float64Array(keep.length * 4),
    w: new Float64Array(keep.length),
    path: new Int32Array(keep.length),
  };
  keep.forEach((i, j) => {
    traces.layer[j] = cuIx.get(traceLayers[tLayer[i]])!;
    traces.net[j] = tNet[i];
    traces.xy.set(tXY.subarray(i * 4, i * 4 + 4), j * 4);
    traces.w[j] = tW[i];
    traces.path[j] = tPath[i];
  });

  // ---------------------------------------------------------------- extent
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x: number, y: number, r = 0) => {
    if (x - r < x0) x0 = x - r;
    if (y - r < y0) y0 = y - r;
    if (x + r > x1) x1 = x + r;
    if (y + r > y1) y1 = y + r;
  };
  for (const r of outline) for (let i = 0; i < r.length; i += 2) grow(r[i], r[i + 1]);
  if (!outline.length)
    for (const l of copper)
      for (const p of l.paint) {
        const s = p.shape;
        if (s.k === 'circle') grow(s.x, s.y, s.r);
        else if (s.k === 'cap') {
          grow(s.x1, s.y1, s.r);
          grow(s.x2, s.y2, s.r);
        } else for (const r of s.rings) for (let i = 0; i < r.length; i += 2) grow(r[i], r[i + 1]);
      }
  if (!isFinite(x0)) [x0, y0, x1, y1] = [0, 0, 1, 1];

  if (!copper.length) notes.push(tl('Die Datei enthält keine Kupferlagen.'));
  if (!traces.n) notes.push(tl('Die Datei enthält keine Leiterbahnen.'));

  return {
    software,
    revision,
    units: cadUnits || 'MILLIMETER',
    copper,
    nets,
    traces,
    holes,
    outline,
    pins,
    bbox: [x0, y0, x1, y1],
    stack,
    notes,
  };
}

/** text of a file: UTF-8 unless the XML declaration names another encoding; gzip is unpacked */
export async function fileText(buf: ArrayBuffer): Promise<string> {
  let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(buf);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) bytes = await unzip(bytes);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
    const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(s).arrayBuffer());
  }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const enc = /encoding\s*=\s*["']([\w.-]+)["']/i.exec(head)?.[1];
  let dec: TextDecoder;
  try {
    dec = new TextDecoder(enc ?? 'utf-8');
  } catch {
    dec = new TextDecoder('utf-8');
  }
  return dec.decode(bytes);
}

/**
 * The IPC-2581 file inside a ZIP archive (as boards are often sent): the
 * largest entry named .xml, .cvg, .ipc or .2581, else the largest entry.
 * Stored and deflated entries; no ZIP64, no encryption.
 */
async function unzip(b: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  const bad = () => new Error(tl('Das ZIP-Archiv lässt sich nicht lesen. Bitte die IPC-2581-Datei daraus entpacken und diese öffnen.'));
  if (eocd < 0) throw bad();
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  let best: { name: string; method: number; size: number; usize: number; local: number; score: number } | null = null;
  for (let k = 0; k < count; k++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) throw bad();
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (name.endsWith('/') || flags & 1 || size === 0xffffffff) continue;
    const score = (/\.(xml|cvg|ipc|2581)$/i.test(name) ? 2 ** 40 : 0) + usize;
    if (!best || score > best.score) best = { name, method, size, usize, local, score };
  }
  if (!best) throw bad();
  if (v.getUint32(best.local, true) !== 0x04034b50) throw bad();
  const start = best.local + 30 + v.getUint16(best.local + 26, true) + v.getUint16(best.local + 28, true);
  const raw = b.subarray(start, start + best.size);
  if (best.method === 0) return raw;
  if (best.method !== 8 || typeof DecompressionStream === 'undefined') throw bad();
  const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
