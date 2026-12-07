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
}

export interface DielLayer {
  type: DielType;
  h: number;
  er: number;
  /** loss tangent */
  tand: number;
}

export interface Stackup {
  /** preset id the stackup was derived from (informational) */
  preset: string;
  cu: CopperLayer[];
  /** dielectric i lies between copper i and i+1 */
  diel: DielLayer[];
}

const cu = (id: string, name: string, role: CopperRole, t: number): CopperLayer => ({ id, name, role, t });

/** an id not used in `s` yet */
function newLayerId(s: Stackup): string {
  const used = new Set(s.cu.map((c) => c.id));
  let id: string;
  do id = 'k' + Math.random().toString(36).slice(2, 8);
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
  const up = s.diel[i - 1], dn = s.diel[i];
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

/** Repair a stackup from storage or a link: well-typed values, at least two copper layers. */
export function sanitizeStackup(raw: unknown): Stackup {
  const def = presetStackup(DEFAULT_STACK_ID);
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Partial<Stackup>;
  if (!Array.isArray(r.cu) || !Array.isArray(r.diel) || r.cu.length < 2 || r.cu.length > 40) return def;
  const ids = new Set<string>();
  const cuL: CopperLayer[] = r.cu.map((c, i) => {
    const o = (c ?? {}) as Partial<CopperLayer>;
    // names reach markup (tooltips, report): no tags
    const name = typeof o.name === 'string' && o.name.length <= 24 ? o.name.replace(/[<>&"]/g, '').trim() : '';
    // older stackups have no ids: the same ones every time they are read
    let id = typeof o.id === 'string' && /^[\w-]{1,24}$/.test(o.id) ? o.id : 'c' + (i + 1);
    while (ids.has(id)) id += 'x';
    ids.add(id);
    return {
      id,
      name: name || 'L' + (i + 1),
      role: o.role === 'plane' ? 'plane' : 'signal',
      t: num(o.t, 0.001, 0.5, 0.035),
    };
  });
  const dielL: DielLayer[] = [];
  for (let i = 0; i < cuL.length - 1; i++) {
    const o = (r.diel[i] ?? {}) as Partial<DielLayer>;
    dielL.push({
      type: o.type === 'core' ? 'core' : 'prepreg',
      h: num(o.h, 0.01, 10, 0.1),
      er: num(o.er, 1, 20, 4),
      tand: num(o.tand, 0, 0.2, 0.02),
    });
  }
  return { preset: typeof r.preset === 'string' ? r.preset.slice(0, 24) : 'custom', cu: cuL, diel: dielL };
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
  s.diel.splice(i + 1 > s.diel.length ? s.diel.length : i, 0, { ...ref });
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
