// Shared layer stackup of the suite. One stackup is edited and stored for all
// tools: the via tool uses the whole build-up, the trace tool can take the
// heights and permittivities around one signal layer from it.
// All lengths in millimetres; z is measured downwards from the top surface.
import { tl } from '../i18n';

export type CopperRole = 'signal' | 'plane';
export type DielType = 'core' | 'prepreg';

export interface CopperLayer {
  /** stays with the layer when layers are inserted, removed or renamed (links of the trace tool) */
  id: string;
  name: string;
  role: CopperRole;
  /** copper thickness */
  t: number;
  /** documentation only (layer stack tab) */
  material?: string;
  /** share of the layer that is copper after etching (0…1), for the pressed prepreg thickness */
  fill?: number;
  /** plated copper on the foil (part of t), e.g. outer layers of a plated-through board */
  plating?: number;
}

/**
 * One sheet of the build-up as the layer stack tab documents it: a prepreg,
 * core, polyimide film, adhesive, solder mask or surface finish.
 */
export type PartType = 'prepreg' | 'core' | 'polyimide' | 'adhesive' | 'mask' | 'finish';
export const PART_TYPES: PartType[] = ['prepreg', 'core', 'polyimide', 'adhesive', 'mask', 'finish'];

export interface StackPart {
  /** unique in the stackup (press cycles refer to it) */
  id: string;
  type: PartType;
  h: number;
  er: number;
  tand: number;
  material?: string;
  /** glass style of a prepreg or core, e.g. 1080 */
  cloth?: string;
  /** resin content, e.g. 65% */
  resin?: string;
  /** thickness before pressing (prepreg, adhesive; h is the pressed one) */
  hNom?: number;
  /** id of the material in the library it came from */
  matId?: string;
}

export interface DielLayer {
  type: DielType;
  h: number;
  er: number;
  /** loss tangent */
  tand: number;
  /**
   * The sheets this dielectric is made of, top first (layer stack tab). With
   * more than one, type, h, er and tand above are their equivalent
   * (partsEquivalent) and are what the tools compute with.
   */
  parts?: StackPart[];
}

export type ViaKind = 'auto' | 'drilled' | 'microvia';
export type ViaFill = 'none' | 'epoxy' | 'copper';

/** a via type of the build-up, for the drawing and the manufacturer (layer stack tab) */
export interface StackVia {
  id: string;
  name: string;
  /** copper layer ids */
  from: string;
  to: string;
  /** drill diameter */
  drill: number;
  kind: ViaKind;
  fill: ViaFill;
  /** stacked on the vias it touches */
  stacked: boolean;
  /** plated over (cap) */
  capped: boolean;
  /** via protection after IPC-4761 ('' not given) */
  protect?: string;
}

/** via protection types after IPC-4761 */
export const IPC4761 = ['I-a', 'I-b', 'II-a', 'II-b', 'III-a', 'III-b', 'IV-a', 'IV-b', 'V', 'VI-a', 'VI-b', 'VII'] as const;

/** a lamination cycle from one layer to another (copper or sheet ids) */
export interface PressCycle {
  id: string;
  name: string;
  from: string;
  to: string;
}

export const MASK_COLORS = ['#065f46', '#1e293b', '#1e40af', '#991b1b', '#ca8a04'] as const;

/**
 * A region of a rigid-flex board with a build-up of its own (layer stack
 * tab). The first zone is the board the tools compute with (cu, diel, top,
 * bot); it has every copper layer. The others leave layers out and may have
 * sheets of their own (StackDoc.extra), e.g. the coverlay of a flex region.
 */
export interface StackZone {
  id: string;
  name: string;
  /** bendable */
  flex: boolean;
  /** ids of the layers (copper and sheets) this zone does not have; empty for the first zone */
  out: string[];
}
/** a sheet only zones after the first have, below the layer `after` of the list of all layers ('' at the top) */
export type ExtraPart = StackPart & { after: string };
export const MAX_ZONES = 6;

/** What the layer stack tab documents beyond the copper and dielectrics. */
export interface StackDoc {
  name: string;
  /** sheets above the first copper layer, top first (solder mask, finish, coverlay) */
  top: StackPart[];
  /** sheets below the last copper layer, top first */
  bot: StackPart[];
  vias: StackVia[];
  press: PressCycle[];
  /** notes for the drawing (simple markdown) */
  remarks: string;
  /** edits are mirrored about the middle */
  symmetric: boolean;
  maskColor: string;
  /** prepreg and adhesive thinner by the copper gaps they fill (hNom → h) */
  pressed: boolean;
  /** frequency (GHz) the Dk/Df of the materials hold at */
  freq: number;
  /** title block of the fabrication sheet */
  rev: string;
  author: string;
  /** '' | '2' | '3' | '3A' */
  ipcClass: string;
  /** finished board thickness asked for (mm, 0: none) and its tolerance (±%) */
  targetH: number;
  targetTol: number;
  /** thickness tolerance (±%) of cores and of prepregs, for the tolerance analysis */
  tolCore: number;
  tolPrepreg: number;
  /** impedance tolerance (±%) on the fabrication sheet */
  zTol: number;
  /** rigid-flex: two or more zones, else none */
  zones?: StackZone[];
  /** sheets only zones after the first have, in the order of the list of all layers */
  extra?: ExtraPart[];
}

export const DOC_DEFAULTS = {
  pressed: false, freq: 1, rev: '', author: '', ipcClass: '', targetH: 0, targetTol: 10, tolCore: 10, tolPrepreg: 10, zTol: 10,
} as const satisfies Partial<StackDoc>;
export const DOC_FREQS = [1, 2.5, 5, 10, 20];
export const IPC_CLASSES = ['', '2', '3', '3A'];

/** prepreg and adhesive flow into the gaps of the copper next to them */
export const isPressable = (t: PartType): boolean => t === 'prepreg' || t === 'adhesive';
/** copper share of a layer: as given, else a usual value (planes mostly copper, signal layers half) */
export const fillOf = (c: { fill?: number; role?: CopperRole; type?: string }): number =>
  c.fill !== undefined ? c.fill : (c.role ?? c.type) === 'plane' ? 0.9 : 0.5;

export interface Stackup {
  /** preset id the stackup was derived from (informational) */
  preset: string;
  cu: CopperLayer[];
  /** dielectric i lies between copper i and i+1 */
  diel: DielLayer[];
  /** documentation of the layer stack tab; the tools compute without it */
  doc?: StackDoc;
}

/** Sheets that carry the copper etched on them (the rest is pressed on). */
export const carriesCopper = (t: PartType): boolean => t === 'core' || t === 'polyimide';

/**
 * One dielectric for several sheets between two copper layers: the total
 * thickness, the series permittivity H/Σ(h/εr) (the field crosses the sheets
 * one after the other) and the loss tangent weighted with the field energy
 * Σ(h·tanδ/εr)/Σ(h/εr). Core when one of them carries copper.
 */
export function partsEquivalent(parts: StackPart[]): { type: DielType; h: number; er: number; tand: number } {
  let h = 0, inv = 0, loss = 0;
  for (const p of parts) {
    h += p.h;
    inv += p.h / p.er;
    loss += (p.h * p.tand) / p.er;
  }
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  return {
    type: parts.some((p) => carriesCopper(p.type)) ? 'core' : 'prepreg',
    h: r(h),
    er: inv > 0 ? r(h / inv) : 1,
    tand: inv > 0 ? r(loss / inv) : 0,
  };
}

/** what a part type counts as for the tools */
export const dielTypeOf = (t: PartType): DielType => (carriesCopper(t) ? 'core' : 'prepreg');

/**
 * The material a copper layer touches on one side of dielectric d: the
 * sheet next to it when the dielectric is made of several, else d itself.
 */
export function touching(d: DielLayer, side: 'top' | 'bottom'): { type: DielType; er: number; tand: number } {
  const p = d.parts && d.parts.length > 1 ? d.parts[side === 'top' ? 0 : d.parts.length - 1] : null;
  return p ? { type: dielTypeOf(p.type), er: p.er, tand: p.tand } : { type: d.type, er: d.er, tand: d.tand };
}

/** The stackup as the tools compute with it (without the documentation), for result keys. */
export function electricalStack(s: Stackup): Stackup {
  return {
    preset: s.preset,
    cu: s.cu.map(({ id, name, role, t }) => ({ id, name, role, t })),
    diel: s.diel.map(({ type, h, er, tand }) => ({ type, h, er, tand })),
  };
}

const cu = (id: string, name: string, role: CopperRole, t: number): CopperLayer => ({ id, name, role, t });

/** ids of all copper layers and sheets */
export function stackIds(s: Stackup): Set<string> {
  const ids = new Set(s.cu.map((c) => c.id));
  for (const d of s.diel) for (const p of d.parts ?? []) ids.add(p.id);
  for (const p of [...(s.doc?.top ?? []), ...(s.doc?.bot ?? []), ...(s.doc?.extra ?? [])]) ids.add(p.id);
  return ids;
}

/** an id not used in `s` yet (`prefix`: first letter) */
export function newLayerId(s: Stackup, prefix = 'k'): string {
  const used = stackIds(s);
  let id: string;
  do id = prefix.slice(0, 1) + Math.random().toString(36).slice(2, 8);
  while (used.has(id));
  return id;
}
const pp = (h: number, er = 3.9, tand = 0.02): DielLayer => ({ type: 'prepreg', h, er, tand });
const core = (h: number, er = 4.3, tand = 0.02): DielLayer => ({ type: 'core', h, er, tand });

export interface StackPreset {
  id: string;
  label: string;
  make: () => Stackup;
}

function named(id: string, roles: CopperRole[], t: number[], diel: DielLayer[]): Stackup {
  return { preset: id, cu: roles.map((r, i) => cu('c' + (i + 1), 'L' + (i + 1), r, t[i])), diel };
}

export const STACK_PRESETS: StackPreset[] = [
  {
    id: '4l',
    label: tl('4 Lagen · 1,6 mm'),
    make: () => named('4l', ['signal', 'plane', 'plane', 'signal'], [0.035, 0.035, 0.035, 0.035], [pp(0.2), core(1.1), pp(0.2)]),
  },
  {
    id: '6l',
    label: tl('6 Lagen · 1,6 mm'),
    make: () =>
      named('6l', ['signal', 'plane', 'signal', 'signal', 'plane', 'signal'], [0.035, 0.035, 0.018, 0.018, 0.035, 0.035], [
        pp(0.1), core(0.3), pp(0.55), core(0.3), pp(0.1),
      ]),
  },
  {
    id: '8l',
    label: tl('8 Lagen · 1,6 mm'),
    make: () =>
      named('8l', ['signal', 'plane', 'signal', 'plane', 'plane', 'signal', 'plane', 'signal'], new Array(8).fill(0.035), [
        pp(0.09), core(0.2), pp(0.21), core(0.3), pp(0.21), core(0.2), pp(0.09),
      ]),
  },
  {
    id: '10l',
    label: tl('10 Lagen · 2,0 mm'),
    make: () =>
      named(
        '10l',
        ['signal', 'plane', 'signal', 'plane', 'signal', 'signal', 'plane', 'signal', 'plane', 'signal'],
        [0.035, 0.035, 0.018, 0.035, 0.018, 0.018, 0.035, 0.018, 0.035, 0.035],
        [pp(0.1), core(0.15), pp(0.2), core(0.15), pp(0.6), core(0.15), pp(0.2), core(0.15), pp(0.1)],
      ),
  },
  {
    id: 'hdi',
    label: tl('HDI 1+6+1 · 1,0 mm'),
    make: () =>
      named(
        'hdi',
        ['signal', 'plane', 'signal', 'plane', 'plane', 'signal', 'plane', 'signal'],
        [0.025, 0.018, 0.018, 0.018, 0.018, 0.018, 0.018, 0.025],
        [pp(0.065, 3.6), core(0.1, 4.0), pp(0.15), core(0.2, 4.0), pp(0.15), core(0.1, 4.0), pp(0.065, 3.6)],
      ),
  },
];

export const DEFAULT_STACK_ID = '8l';

export function presetStackup(id: string): Stackup {
  return (STACK_PRESETS.find((p) => p.id === id) ?? STACK_PRESETS.find((p) => p.id === DEFAULT_STACK_ID)!).make();
}

export interface LayerZ {
  /** top and bottom of each copper layer */
  cuTop: number[];
  cuBot: number[];
  /** board thickness */
  H: number;
}

export function layerZ(s: Stackup): LayerZ {
  const cuTop: number[] = [], cuBot: number[] = [];
  let z = 0;
  s.cu.forEach((c, i) => {
    cuTop.push(z);
    z += c.t;
    cuBot.push(z);
    if (i < s.diel.length) z += s.diel[i].h;
  });
  return { cuTop, cuBot, H: z };
}

export function boardThickness(s: Stackup): number {
  return layerZ(s).H;
}

/**
 * Material between the copper features of layer i: resin from the adjacent
 * prepreg fills the gaps (core neighbours if there is no prepreg). Outer
 * layers face air.
 */
export function gapDiel(s: Stackup, i: number): { er: number; tand: number } {
  const n = s.cu.length;
  if (i === 0 || i === n - 1) return { er: 1, tand: 0 };
  // the sheets right above and below the layer (the whole dielectric when it is one)
  const up = touching(s.diel[i - 1], 'bottom'), dn = touching(s.diel[i], 'top');
  const pick = up.type === 'prepreg' ? up : dn.type === 'prepreg' ? dn : up;
  return { er: pick.er, tand: pick.tand };
}

export function signalLayers(s: Stackup): number[] {
  return s.cu.map((c, i) => (c.role === 'signal' ? i : -1)).filter((i) => i >= 0);
}

const num = (v: unknown, lo: number, hi: number, def: number) => {
  const x = typeof v === 'number' ? v : Number(v);
  return isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def;
};

/** text for markup and files: no tags, limited length */
const cleanText = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[<>&"]/g, '').trim().slice(0, max) : '');
const ID_RE = /^[\w-]{1,24}$/;

/** Repair a stackup from storage or a link: well-typed values, at least two copper layers. */
export function sanitizeStackup(raw: unknown): Stackup {
  const def = presetStackup(DEFAULT_STACK_ID);
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Partial<Stackup>;
  if (!Array.isArray(r.cu) || !Array.isArray(r.diel) || r.cu.length < 2 || r.cu.length > 40) return def;
  const ids = new Set<string>();
  const uniqueId = (v: unknown, fallback: string): string => {
    let id = typeof v === 'string' && ID_RE.test(v) ? v : fallback;
    while (ids.has(id)) id += 'x';
    ids.add(id);
    return id;
  };
  const cuL: CopperLayer[] = r.cu.map((c, i) => {
    const o = (c ?? {}) as Partial<CopperLayer>;
    // names reach markup (tooltips, report): no tags
    const name = typeof o.name === 'string' && o.name.length <= 24 ? o.name.replace(/[<>&"]/g, '').trim() : '';
    // older stackups have no ids: the same ones every time they are read
    const out: CopperLayer = {
      id: uniqueId(o.id, 'c' + (i + 1)),
      name: name || 'L' + (i + 1),
      role: o.role === 'plane' ? 'plane' : 'signal',
      t: num(o.t, 0.001, 0.5, 0.035),
    };
    const m = cleanText(o.material, 40);
    if (m) out.material = m;
    if (typeof o.fill === 'number' && isFinite(o.fill)) out.fill = Math.round(num(o.fill, 0, 1, 0.5) * 1000) / 1000;
    if (typeof o.plating === 'number' && o.plating > 0) out.plating = Math.min(num(o.plating, 0, 0.2, 0), out.t - 0.001);
    if (!(out.plating! > 0)) delete out.plating;
    return out;
  });
  let nPart = 0;
  const part = (raw: unknown, finishOk: boolean): StackPart | null => {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Partial<StackPart>;
    const type = PART_TYPES.includes(o.type as PartType) ? (o.type as PartType) : 'prepreg';
    if (type === 'finish' && !finishOk) return null;
    const p: StackPart = {
      id: uniqueId(o.id, 'p' + ++nPart),
      type,
      h: num(o.h, 0.0001, 10, 0.1),
      er: num(o.er, 1, 20, 4),
      tand: num(o.tand, 0, 0.2, 0.02),
    };
    for (const k of ['material', 'cloth', 'resin'] as const) {
      const v = cleanText(o[k], 40);
      if (v) p[k] = v;
    }
    const mid = cleanText(o.matId, 80);
    if (mid) p.matId = mid;
    if (isPressable(type) && typeof o.hNom === 'number' && isFinite(o.hNom) && o.hNom > p.h) p.hNom = num(o.hNom, p.h, 10, p.h);
    return p;
  };
  const parts = (raw: unknown, finishOk: boolean, max: number): StackPart[] =>
    Array.isArray(raw) ? (raw.slice(0, max).map((x) => part(x, finishOk)).filter(Boolean) as StackPart[]) : [];
  const dielL: DielLayer[] = [];
  for (let i = 0; i < cuL.length - 1; i++) {
    const o = (r.diel[i] ?? {}) as Partial<DielLayer>;
    const d: DielLayer = {
      type: o.type === 'core' ? 'core' : 'prepreg',
      h: num(o.h, 0.01, 10, 0.1),
      er: num(o.er, 1, 20, 4),
      tand: num(o.tand, 0, 0.2, 0.02),
    };
    const ps = parts(o.parts, false, 20);
    if (ps.length > 1) {
      // the sheets are the source: the dielectric is their equivalent
      Object.assign(d, partsEquivalent(ps));
      d.h = Math.max(0.01, d.h);
      d.parts = ps;
    } else if (ps.length === 1) {
      // one sheet: the dielectric is the source (editors that know no sheets change it);
      // a pressed sheet keeps what pressing takes off
      const p = ps[0];
      if (p.hNom !== undefined) p.hNom = d.h + (p.hNom - p.h);
      p.h = d.h;
      p.er = d.er;
      p.tand = d.tand;
      if (dielTypeOf(p.type) !== d.type) p.type = d.type;
      d.parts = ps;
    }
    dielL.push(d);
  }
  const out: Stackup = { preset: typeof r.preset === 'string' ? r.preset.slice(0, 24) : 'custom', cu: cuL, diel: dielL };
  if (r.doc && typeof r.doc === 'object') out.doc = sanitizeDoc(r.doc, out, (x, max = 12) => parts(x, true, max), uniqueId);
  return out;
}

function sanitizeDoc(raw: object, s: Stackup, parts: (x: unknown, max?: number) => StackPart[], uniqueId: (v: unknown, fb: string) => string): StackDoc {
  const o = raw as Partial<StackDoc>;
  const top = parts(o.top);
  const bot = parts(o.bot);
  const cuIds = new Set(s.cu.map((c) => c.id));
  const allIds = new Set([...cuIds, ...top.map((p) => p.id), ...bot.map((p) => p.id), ...s.diel.flatMap((d) => (d.parts ?? []).map((p) => p.id))]);
  const vias: StackVia[] = [];
  if (Array.isArray(o.vias))
    for (const v of o.vias.slice(0, 50)) {
      if (!v || typeof v !== 'object' || !cuIds.has(v.from) || !cuIds.has(v.to)) continue;
      vias.push({
        id: uniqueId(v.id, 'v' + (vias.length + 1)),
        name: cleanText(v.name, 40) || 'Via ' + (vias.length + 1),
        from: v.from,
        to: v.to,
        drill: num(v.drill, 0.005, 10, 0.2),
        kind: v.kind === 'drilled' || v.kind === 'microvia' ? v.kind : 'auto',
        fill: v.fill === 'epoxy' || v.fill === 'copper' ? v.fill : 'none',
        stacked: v.stacked === true,
        capped: v.capped === true,
        ...((IPC4761 as readonly string[]).includes(v.protect as string) ? { protect: v.protect } : {}),
      });
    }
  const press: PressCycle[] = [];
  if (Array.isArray(o.press))
    for (const c of o.press.slice(0, 20)) {
      if (!c || typeof c !== 'object' || !allIds.has(c.from) || !allIds.has(c.to)) continue;
      press.push({ id: uniqueId(c.id, 'm' + (press.length + 1)), name: cleanText(c.name, 40) || 'Press ' + (press.length + 1), from: c.from, to: c.to });
    }
  const doc: StackDoc = {
    name: cleanText(o.name, 80),
    top,
    bot,
    vias,
    press,
    remarks: typeof o.remarks === 'string' ? o.remarks.slice(0, 8000) : '',
    symmetric: o.symmetric === true,
    maskColor: (MASK_COLORS as readonly string[]).includes(o.maskColor as string) ? (o.maskColor as string) : MASK_COLORS[0],
    pressed: o.pressed === true,
    freq: DOC_FREQS.includes(o.freq as number) ? (o.freq as number) : DOC_DEFAULTS.freq,
    rev: cleanText(o.rev, 20),
    author: cleanText(o.author, 60),
    ipcClass: IPC_CLASSES.includes(o.ipcClass as string) ? (o.ipcClass as string) : '',
    targetH: typeof o.targetH === 'number' && o.targetH > 0 ? num(o.targetH, 0.05, 20, 0) : 0,
    targetTol: num(o.targetTol, 0, 50, DOC_DEFAULTS.targetTol),
    tolCore: num(o.tolCore, 0, 50, DOC_DEFAULTS.tolCore),
    tolPrepreg: num(o.tolPrepreg, 0, 50, DOC_DEFAULTS.tolPrepreg),
    zTol: num(o.zTol, 0, 50, DOC_DEFAULTS.zTol),
  };
  sanitizeZones(o, doc, s, parts);
  return doc;
}

/**
 * Zones of a rigid-flex board: two to MAX_ZONES, each with at least one
 * copper layer and a dielectric between its copper layers; sheets of the
 * other zones only where the layer they follow still is. Anything else is
 * dropped (another tool may have removed layers), down to no zones at all.
 */
function sanitizeZones(o: Partial<StackDoc>, doc: StackDoc, s: Stackup, parts: (x: unknown, max?: number) => StackPart[]): void {
  if (!Array.isArray(o.zones) || o.zones.length < 2) return;
  const base = { ...s, doc };
  const known = new Set(stackLayers(base).map((x) => x.id));
  // sheets of the other zones: only below a layer that is there
  const extra: ExtraPart[] = [];
  if (Array.isArray(o.extra)) {
    const raw = o.extra.slice(0, 40).filter((x) => x && typeof x === 'object');
    const ps = parts(raw, 40);
    ps.forEach((p, k) => {
      const after = (raw[k] as Partial<ExtraPart>).after;
      if (after !== '' && !(typeof after === 'string' && known.has(after))) return;
      extra.push({ ...p, after });
      known.add(p.id);
    });
  }
  const zones: StackZone[] = [];
  const zids = new Set<string>();
  for (const z of o.zones.slice(0, MAX_ZONES)) {
    if (!z || typeof z !== 'object') continue;
    let id = typeof z.id === 'string' && ID_RE.test(z.id) ? z.id : 'z' + (zones.length + 1);
    while (zids.has(id)) id += 'x';
    zids.add(id);
    zones.push({
      id,
      name: cleanText(z.name, 24) || 'Zone ' + (zones.length + 1),
      flex: z.flex === true,
      out: zones.length && Array.isArray(z.out) ? [...new Set(z.out.filter((x): x is string => typeof x === 'string' && known.has(x)))] : [],
    });
  }
  // the first zone has none of the extra sheets
  let zs = zones, ex = extra;
  const extraIds = new Set(ex.map((e) => e.id));
  for (;;) {
    const list = stackLayers({ ...s, doc: { ...doc, zones: zs, extra: ex } });
    const ok = (z: StackZone, k: number) => {
      const out = new Set(k ? z.out : extraIds);
      return zoneValid(list.filter((x) => !out.has(x.id)));
    };
    const keep: StackZone[] = zs.filter((z, k) => k === 0 || ok(z, k));
    // sheets no zone has
    const lost: ExtraPart[] = ex.filter((e) => keep.slice(1).every((z) => z.out.includes(e.id)));
    if (keep.length === zs.length && !lost.length) break;
    zs = keep;
    if (lost.length) {
      const gone = new Set(lost.map((e) => e.id));
      // a sheet below a dropped one follows the layer above that
      const after = new Map(ex.map((e) => [e.id, e.after]));
      ex = ex.filter((e) => !gone.has(e.id)).map((e) => {
        let a = e.after;
        while (gone.has(a)) a = after.get(a) ?? '';
        return { ...e, after: a };
      });
      for (const id of gone) extraIds.delete(id);
      zs = zs.map((z) => ({ ...z, out: z.out.filter((x) => !gone.has(x)) }));
    }
  }
  if (zs.length >= 2) {
    doc.zones = zs;
    doc.extra = ex;
  }
}

/** one layer of the list of all layers: a copper layer or a sheet */
export interface StackItem {
  id: string;
  cu?: CopperLayer;
  part?: StackPart;
}

/**
 * All layers top first: the build-up of the first zone (sheets above, copper
 * and the sheets of each dielectric, sheets below) with the sheets only other
 * zones have put in below the layer they follow.
 */
export function stackLayers(s: Stackup): StackItem[] {
  const list: StackItem[] = [];
  for (const p of s.doc?.top ?? []) list.push({ id: p.id, part: p });
  s.cu.forEach((c, i) => {
    list.push({ id: c.id, cu: c });
    const d = s.diel[i];
    if (!d) return;
    const ps: StackPart[] = d.parts?.length ? d.parts : [{ id: c.id + '-d', type: d.type, h: d.h, er: d.er, tand: d.tand }];
    for (const p of ps) list.push({ id: p.id, part: p });
  });
  for (const p of s.doc?.bot ?? []) list.push({ id: p.id, part: p });
  if (s.doc?.zones && s.doc.zones.length >= 2)
    for (const e of s.doc.extra ?? []) {
      const k = e.after ? list.findIndex((x) => x.id === e.after) : -1;
      if (e.after && k < 0) continue;
      const { after: _after, ...p } = e;
      list.splice(k + 1, 0, { id: p.id, part: p });
    }
  return list;
}

/** at least one copper layer, an insulating sheet and no finish between two copper layers */
function zoneValid(list: StackItem[]): boolean {
  let cu = 0, insulated = true;
  for (const x of list) {
    if (x.cu) {
      if (cu && !insulated) return false;
      cu++;
      insulated = false;
    } else if (x.part!.type === 'finish') {
      if (cu && list.slice(list.indexOf(x) + 1).some((y) => y.cu)) return false;
    } else insulated = true;
  }
  return cu > 0;
}

/** the zones of a rigid-flex board (none for one build-up) */
export const zonesOf = (s: Stackup): StackZone[] => (s.doc?.zones && s.doc.zones.length >= 2 ? s.doc.zones : []);

/**
 * The build-up of one zone as a stackup the tools compute with: the first
 * zone (or no zone, or an unknown one) is `s` itself. Null when the zone has
 * fewer than two copper layers or is unknown.
 */
export function zoneStack(s: Stackup, zone?: string): Stackup | null {
  const zones = zonesOf(s);
  if (!zone || !zones.length || zones[0].id === zone) return s;
  const z = zones.find((x) => x.id === zone);
  if (!z) return null;
  const out = new Set(z.out);
  const cu: CopperLayer[] = [], diel: DielLayer[] = [], top: StackPart[] = [];
  let cur: StackPart[] | null = null;
  for (const x of stackLayers(s)) {
    if (out.has(x.id)) continue;
    if (x.cu) {
      if (cur) diel.push({ ...partsEquivalent(cur), parts: cur });
      cu.push(x.cu);
      cur = [];
    } else if (cur) cur.push(x.part!);
    else top.push(x.part!);
  }
  if (cu.length < 2) return null;
  const { zones: _z, extra: _e, ...doc } = s.doc!;
  return { preset: s.preset, cu, diel, doc: { ...doc, top, bot: cur ?? [] } };
}

export const STACK_STORAGE_KEY = 'suite-stackup';

export function loadStackup(): Stackup {
  try {
    const s = localStorage.getItem(STACK_STORAGE_KEY);
    if (s) return sanitizeStackup(JSON.parse(s));
  } catch {
    /* ignore */
  }
  return presetStackup(DEFAULT_STACK_ID);
}

export function saveStackup(s: Stackup): void {
  try {
    localStorage.setItem(STACK_STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

/** Renumber copper names that still follow the default "L<n>" pattern. */
export function renumber(s: Stackup): void {
  s.cu.forEach((c, i) => {
    if (/^L\d+$/.test(c.name)) c.name = 'L' + (i + 1);
  });
}

/** Insert a dielectric + copper layer pair below copper layer i. */
export function insertLayerBelow(s: Stackup, i: number): void {
  const iDiel = Math.min(i, s.diel.length - 1);
  const ref = s.diel[iDiel] ?? pp(0.1);
  s.cu.splice(i + 1, 0, cu(newLayerId(s), 'L' + (i + 2), 'signal', 0.035));
  const copy: DielLayer = structuredClone(ref);
  for (const p of copy.parts ?? []) p.id = newLayerId(s, p.id);
  s.diel.splice(i + 1 > s.diel.length ? s.diel.length : i, 0, copy);
  renumber(s);
  s.preset = 'custom';
}

/** Remove copper layer i together with the dielectric below it (above it for the last layer). */
export function removeLayer(s: Stackup, i: number): void {
  if (s.cu.length <= 2) return;
  s.cu.splice(i, 1);
  s.diel.splice(Math.min(i, s.diel.length - 1), 1);
  renumber(s);
  s.preset = 'custom';
}

/**
 * The trace tool's view of a signal layer: the nearest plane above and below
 * and the dielectric in between (thickness-weighted εr when several layers).
 */
export interface TraceEnvironment {
  layer: number;
  /** distance from the trace's base to the plane below / above (null: none, outer layer) */
  hBelow: number | null;
  erBelow: number;
  hAbove: number | null;
  erAbove: number;
  t: number;
  outer: boolean;
}

/**
 * Thickness and thickness-weighted εr of everything between copper layers
 * `from` and `to` (from < to): the dielectrics plus the copper layers strictly
 * between them, which count as the resin around their structures.
 */
export function spanDiel(s: Stackup, from: number, to: number): { h: number; er: number } {
  let h = 0, he = 0;
  for (let k = from; k < to; k++) {
    h += s.diel[k].h;
    he += s.diel[k].h * s.diel[k].er;
    if (k > from) {
      h += s.cu[k].t;
      he += s.cu[k].t * gapDiel(s, k).er;
    }
  }
  return { h, er: h > 0 ? he / h : 1 };
}

/**
 * Thickness tolerance (±%) of everything between copper layers `from` and
 * `to`: the worst case of the sheets (core and prepreg tolerance of the
 * layer stack tab, copper ±10 %) over the whole distance. Null without the
 * tab's documentation.
 */
export function spanTol(s: Stackup, from: number, to: number): number | null {
  const doc = s.doc;
  if (!doc) return null;
  let h = 0, dh = 0;
  for (let k = from; k < to; k++) {
    const d = s.diel[k];
    for (const p of d.parts?.length ? d.parts : [{ type: d.type as PartType, h: d.h }]) {
      h += p.h;
      dh += (p.h * (carriesCopper(p.type) ? doc.tolCore : doc.tolPrepreg)) / 100;
    }
    if (k > from) {
      h += s.cu[k].t;
      dh += s.cu[k].t * 0.1;
    }
  }
  return h > 0 ? Math.round((1000 * dh) / h) / 10 : null;
}

export function traceEnvironment(s: Stackup, layer: number): TraceEnvironment {
  const n = s.cu.length;
  let below: number | null = null, above: number | null = null;
  for (let k = layer + 1; k < n; k++) if (s.cu[k].role === 'plane') { below = k; break; }
  for (let k = layer - 1; k >= 0; k--) if (s.cu[k].role === 'plane') { above = k; break; }
  const b = below !== null ? spanDiel(s, layer, below) : null;
  const a = above !== null ? spanDiel(s, above, layer) : null;
  return {
    layer,
    hBelow: b ? b.h : null,
    erBelow: b ? b.er : 1,
    hAbove: a ? a.h : null,
    erAbove: a ? a.er : 1,
    t: s.cu[layer].t,
    outer: layer === 0 || layer === n - 1,
  };
}

// ---------------------------------------------------------------- quick board
/**
 * A board described by a handful of numbers, for a quick calculation without
 * the full stackup: n copper layers evenly spaced in one dielectric.
 */
export interface QuickStack {
  /** number of copper layers */
  n: number;
  /** board thickness */
  H: number;
  er: number;
  tand: number;
  /** copper thickness of every layer */
  t: number;
  /** role of each copper layer (length n) */
  roles: CopperRole[];
}

/** Outer layers carry signals; inside, planes and signals alternate, mirrored about the middle. */
export function defaultRoles(n: number): CopperRole[] {
  const r: CopperRole[] = [];
  for (let i = 0; i < n; i++) {
    const k = Math.min(i, n - 1 - i);
    r.push(k % 2 === 1 ? 'plane' : 'signal');
  }
  return r;
}

export const DEFAULT_QUICK: QuickStack = { n: 8, H: 1.6, er: 4.2, tand: 0.02, t: 0.035, roles: defaultRoles(8) };

export const QUICK_MIN_DIEL = 0.02;

/** Smallest board thickness that leaves every dielectric at least QUICK_MIN_DIEL thick. */
export function quickMinH(n: number, t: number): number {
  return n * t + (n - 1) * QUICK_MIN_DIEL;
}

export function sanitizeQuick(raw: unknown): QuickStack {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<QuickStack>;
  const n = Math.round(num(r.n, 2, 24, DEFAULT_QUICK.n));
  const t = num(r.t, 0.005, 0.2, DEFAULT_QUICK.t);
  const H = num(r.H, quickMinH(n, t), 10, Math.max(DEFAULT_QUICK.H, quickMinH(n, t)));
  const roles = Array.isArray(r.roles) && r.roles.length === n ? r.roles.map((x) => (x === 'plane' ? 'plane' : 'signal') as CopperRole) : defaultRoles(n);
  return { n, H, er: num(r.er, 1, 20, DEFAULT_QUICK.er), tand: num(r.tand, 0, 0.2, DEFAULT_QUICK.tand), t, roles };
}

/** Thickness of each dielectric of a quick board. */
export function quickDielH(q: QuickStack): number {
  return (q.H - q.n * q.t) / (q.n - 1);
}

export function quickStackup(q: QuickStack): Stackup {
  const h = quickDielH(q);
  return {
    preset: 'quick',
    cu: q.roles.map((role, i) => cu('q' + (i + 1), 'L' + (i + 1), role, q.t)),
    // alternate prepreg and core from the outside in (only names the layers;
    // all have the same material)
    diel: Array.from({ length: q.n - 1 }, (_, i) => ({ type: (Math.min(i, q.n - 2 - i) % 2 === 0 ? 'prepreg' : 'core') as DielType, h, er: q.er, tand: q.tand })),
  };
}
