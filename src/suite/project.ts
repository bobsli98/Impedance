// The suite's project: impedance profiles of traces and vias, kept in the
// browser next to the shared stackup and exported together as a report, a CSV
// table or a project file.
//
// A trace profile may be linked to a signal layer of the shared stackup. The
// linked values (line type, T, H, εr, etched side) then come from the stackup;
// changing one of them in the profile overrides it locally, it is never
// written back into the stackup.

import type { Params, Topology } from '../core/types';
import type { ViaParams } from '../via/types';
import type { XParams } from '../xtalk/types';
import type { ChannelParams } from '../channel/types';
import type { StackMode } from '../via/store';
import { sanitizeQuick, sanitizeStackup, electricalStack, layerZ, zoneStack, zonesOf, type QuickStack, type Stackup } from './stackup';
import { traceFromLayer, dualFromLayers, dualPairs } from './traceLink';
import { etchDelta, effH2, hatchLabel, hasCpw } from '../core/structure';
import { tl, dec, csvSep } from '../i18n';
import { DISCLAIMER_SHORT } from './disclaimer';

// ---------------------------------------------------------------- types
export const LINK_KEYS = ['topology', 't', 'h1', 'er1', 'h2', 'er2', 'symmetric', 'traceOn', 'hs', 'ers', 'coreBetween'] as const;
export type LinkKey = (typeof LINK_KEYS)[number];
export const LINK_LABEL: Record<LinkKey, string> = {
  topology: 'Leitungsart',
  t: 'T',
  h1: 'H₁',
  er1: 'εr₁',
  h2: 'H₂',
  er2: 'εr₂',
  symmetric: tl('Symmetrie'),
  traceOn: tl('Ätzseite'),
  hs: 'Hₛ',
  ers: 'εrₛ',
  coreBetween: tl('Kern/Prepreg'),
};

/** a copper layer of the shared stackup */
export interface LayerRef {
  /** id of the copper layer (older links: none) */
  id?: string;
  /** index and name when linked or last resolved (shown; used by links without id) */
  layer: number;
  name: string;
}

export interface TraceLink extends LayerRef {
  /**
   * The second layer of a cross-section that spans two neighbouring layers
   * (broadside pair, crosstalk to the neighbouring layer): the second trace
   * or the victim lies there.
   */
  pair?: LayerRef;
  /** rigid-flex: the zone whose build-up counts (none: the first zone, the board the tools compute with) */
  zone?: string;
  /** the zone's name when linked (shown when the zone is gone) */
  zoneName?: string;
}

export interface TraceSummary {
  /** the inputs the result belongs to */
  key: string;
  precise: boolean;
  diff: boolean;
  z0: number;
  eeff: number;
  zdiff?: number;
  zcomm?: number;
  zodd?: number;
  zeven?: number;
  eeffOdd?: number;
  eeffEven?: number;
  relErr: number;
  /** hatched planes: the headline impedance over solid planes */
  zSolid?: number;
}

export interface TraceProfile {
  id: string;
  /** empty: named automatically */
  name: string;
  params: Params;
  target: number;
  targetDiff: number;
  link: TraceLink | null;
  overrides: LinkKey[];
  /** in the report and the CSV; not set: yes, unless still the untouched default */
  report?: boolean;
  result?: TraceSummary;
}

export interface ViaSummary {
  key: string;
  precise: boolean;
  diff: boolean;
  zvia: number;
  zcm?: number;
  /** H, F, s of the signal path */
  L: number;
  C: number;
  delay: number;
  fStub: number;
  stubLen: number;
  /** |S21| and |S11| in dB at fEval (GHz) */
  s21: number;
  s11: number;
  fEval: number;
  relErr: number;
}

export interface ViaProfile {
  id: string;
  name: string;
  params: ViaParams;
  mode: StackMode;
  quick: QuickStack;
  /** ids of the copper layers the layer indices of `params` refer to */
  ids?: string[];
  target: number;
  targetDiff: number;
  /** the trace profile it was opened from (the trace tool's "next questions") */
  from?: string;
  /** in the report and the CSV; not set: yes, unless still the untouched default */
  report?: boolean;
  result?: ViaSummary;
}

export interface XtalkSummary {
  key: string;
  precise: boolean;
  diff: boolean;
  vicDiff: boolean;
  /** peak crosstalk at the victim's near and far end, relative to the aggressor step */
  next: number;
  fext: number;
  /** the aggressor's and the victim's impedance (pairs: differential) */
  zA: number;
  zV: number;
  /** backward coupling coefficient and the aggressor's delay over the coupled length (ps) */
  kb: number;
  td: number;
  relErr: number;
}

export type XMetricKey = 'next' | 'fext' | 'max';

export interface XtalkProfile {
  id: string;
  name: string;
  params: XParams;
  /** the signal layer the cross-section follows, as a trace profile does */
  link: TraceLink | null;
  overrides: LinkKey[];
  /** crosstalk limit in percent and the figure it applies to */
  limit: number;
  metric: XMetricKey;
  /** the trace profile it was opened from */
  from?: string;
  report?: boolean;
  result?: XtalkSummary;
}

export interface ChannelSummary {
  key: string;
  precise: boolean;
  diff: boolean;
  /** |S21| and |S11| in dB at the Nyquist frequency fN (GHz) */
  il: number;
  rl: number;
  fN: number;
  /** TDR impedance range along the channel (differential for pairs) */
  zmin: number;
  zmax: number;
  /** one-way delay (ps) */
  delay: number;
  /** eye opening (fraction of the incident step), its width and the unit interval (ps) */
  eyeH: number;
  eyeW: number;
  ui: number;
  /** aggressors: how far their noise closes the eye in the worst case, and the height left (fractions of the step) */
  xt?: number;
  eyeHX?: number;
}

/** a signal path from the trace and via profiles of the project */
export interface ChannelProfile {
  id: string;
  name: string;
  params: ChannelParams;
  report?: boolean;
  result?: ChannelSummary;
}

export interface Project {
  name: string;
  traces: TraceProfile[];
  vias: ViaProfile[];
  xtalks: XtalkProfile[];
  channels: ChannelProfile[];
  activeTrace: string;
  activeVia: string;
  activeXtalk: string;
  activeChannel: string;
}

export type ProfileKind = 'traces' | 'vias' | 'xtalks' | 'channels';
export type ProfileOf<K extends ProfileKind> = K extends 'traces' ? TraceProfile : K extends 'vias' ? ViaProfile : K extends 'xtalks' ? XtalkProfile : ChannelProfile;
/** where the project keeps the active profile of each tool */
export const ACTIVE_KEY = { traces: 'activeTrace', vias: 'activeVia', xtalks: 'activeXtalk', channels: 'activeChannel' } as const;

// ---------------------------------------------------------------- storage
export const PROJECT_KEY = 'suite-project';

export const newId = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** a target impedance: positive and finite */
const target = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) && v > 0 && v < 1e4 ? v : d);

/** a stored result: numbers only, plus its key and flags (files may be edited by hand) */
function cleanSummary<T>(v: unknown): T | undefined {
  if (!isObj(v) || typeof v.key !== 'string') return undefined;
  const out: Record<string, unknown> = { key: v.key, precise: v.precise === true, diff: v.diff === true };
  if (typeof v.vicDiff === 'boolean') out.vicDiff = v.vicDiff;
  for (const [k, x] of Object.entries(v)) if (typeof x === 'number' && isFinite(x)) out[k] = x;
  return out as T;
}

/**
 * Shape check of stored or imported data. Parameter values are repaired by
 * the tools themselves (they know the limits); here only the structure.
 */
export function sanitizeProject(raw: unknown): Project {
  const r = isObj(raw) ? raw : {};
  const traces: TraceProfile[] = [];
  const vias: ViaProfile[] = [];
  const xtalks: XtalkProfile[] = [];
  const channels: ChannelProfile[] = [];
  const ids = new Set<string>();
  const id = (v: unknown) => {
    let s = typeof v === 'string' && v.length > 0 && v.length <= 40 ? v : newId();
    while (ids.has(s)) s = newId();
    ids.add(s);
    return s;
  };
  const refOf = (l: unknown): LayerRef | null =>
    isObj(l) && typeof l.layer === 'number' && isFinite(l.layer)
      ? {
          ...(typeof l.id === 'string' && l.id.length <= 24 ? { id: l.id } : {}),
          layer: Math.round(l.layer),
          name: String(l.name ?? '').slice(0, 24),
        }
      : null;
  const linkOf = (l: unknown): TraceLink | null => {
    const r = refOf(l);
    if (!r) return null;
    const pair = isObj(l) ? refOf(l.pair) : null;
    const out: TraceLink = pair ? { ...r, pair } : r;
    // rigid-flex: the zone (ids as the stackup makes them), its name for display
    if (isObj(l) && typeof l.zone === 'string' && /^[\w-]{1,24}$/.test(l.zone)) {
      out.zone = l.zone;
      if (typeof l.zoneName === 'string') out.zoneName = l.zoneName.replace(/[<>&"]/g, '').slice(0, 24);
    }
    return out;
  };
  const fromOf = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 40 ? { from: v } : {});
  const overridesOf = (link: TraceLink | null, o: unknown): LinkKey[] =>
    link && Array.isArray(o) ? (o.filter((k) => (LINK_KEYS as readonly unknown[]).includes(k)) as LinkKey[]) : [];
  for (const t of Array.isArray(r.traces) ? r.traces : []) {
    if (!isObj(t) || !isObj(t.params)) continue;
    const link = linkOf(t.link);
    traces.push({
      id: id(t.id),
      name: typeof t.name === 'string' ? t.name.slice(0, 60) : '',
      params: t.params as unknown as Params,
      target: target(t.target, 50),
      targetDiff: target(t.targetDiff, 100),
      link,
      overrides: overridesOf(link, t.overrides),
      report: typeof t.report === 'boolean' ? t.report : undefined,
      result: cleanSummary<TraceSummary>(t.result),
    });
  }
  for (const v of Array.isArray(r.vias) ? r.vias : []) {
    if (!isObj(v) || !isObj(v.params)) continue;
    vias.push({
      id: id(v.id),
      name: typeof v.name === 'string' ? v.name.slice(0, 60) : '',
      params: v.params as unknown as ViaParams,
      mode: v.mode === 'shared' ? 'shared' : 'quick',
      quick: sanitizeQuick(v.quick),
      ids: Array.isArray(v.ids) && v.ids.length <= 40 && v.ids.every((x) => typeof x === 'string') ? (v.ids as string[]) : undefined,
      target: target(v.target, 50),
      targetDiff: target(v.targetDiff, 100),
      ...fromOf(v.from),
      report: typeof v.report === 'boolean' ? v.report : undefined,
      result: cleanSummary<ViaSummary>(v.result),
    });
  }
  for (const x of Array.isArray(r.xtalks) ? r.xtalks : []) {
    if (!isObj(x) || !isObj(x.params)) continue;
    const link = linkOf(x.link);
    xtalks.push({
      id: id(x.id),
      name: typeof x.name === 'string' ? x.name.slice(0, 60) : '',
      params: x.params as unknown as XParams,
      link,
      overrides: overridesOf(link, x.overrides),
      limit: typeof x.limit === 'number' && isFinite(x.limit) && x.limit > 0 && x.limit <= 100 ? x.limit : 3,
      metric: x.metric === 'next' || x.metric === 'fext' ? x.metric : 'max',
      ...fromOf(x.from),
      report: typeof x.report === 'boolean' ? x.report : undefined,
      result: cleanSummary<XtalkSummary>(x.result),
    });
  }
  for (const c of Array.isArray(r.channels) ? r.channels : []) {
    if (!isObj(c) || !isObj(c.params)) continue;
    channels.push({
      id: id(c.id),
      name: typeof c.name === 'string' ? c.name.slice(0, 60) : '',
      // the elements are repaired by the channel tool (it knows the limits)
      params: c.params as unknown as ChannelParams,
      report: typeof c.report === 'boolean' ? c.report : undefined,
      result: cleanSummary<ChannelSummary>(c.result),
    });
  }
  const pick = (list: { id: string }[], a: unknown) => (list.some((p) => p.id === a) ? (a as string) : list[0]?.id ?? '');
  return {
    name: typeof r.name === 'string' ? r.name.slice(0, 80) : '',
    traces,
    vias,
    xtalks,
    channels,
    activeTrace: pick(traces, r.activeTrace),
    activeVia: pick(vias, r.activeVia),
    activeXtalk: pick(xtalks, r.activeXtalk),
    activeChannel: pick(channels, r.activeChannel),
  };
}

export function loadProject(): Project {
  try {
    return sanitizeProject(JSON.parse(localStorage.getItem(PROJECT_KEY) ?? 'null'));
  } catch {
    return sanitizeProject(null);
  }
}

export function saveProject(p: Project): void {
  try {
    localStorage.setItem(PROJECT_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

/** Read–modify–write, so that two pages each keep the other's profiles. */
export function updateProject(fn: (p: Project) => void): Project {
  const p = loadProject();
  fn(p);
  saveProject(p);
  return p;
}

// ---------------------------------------------------------------- trace ↔ layer link
/**
 * Index of the linked signal layer in `s`, or null when it is gone or no
 * signal layer any more. Found by its id; links without one by index and name.
 */
export function resolveLink(s: Stackup, link: LayerRef): number | null {
  const ok = (i: number) => i >= 0 && i < s.cu.length && s.cu[i].role === 'signal';
  if (link.id) {
    const i = s.cu.findIndex((c) => c.id === link.id);
    return ok(i) ? i : null;
  }
  if (ok(link.layer) && (s.cu[link.layer].name === link.name || !link.name)) return link.layer;
  const byName = s.cu.findIndex((c, i) => c.name === link.name && ok(i));
  if (byName >= 0) return byName;
  return null;
}

export interface LinkedValues {
  /** the linked layer's place in the stackup (its name, the order of the layers) */
  idx: number;
  /** the second layer of a two-layer link */
  idx2?: number;
  topology: Topology;
  values: Partial<Pick<Params, LinkKey>>;
  /**
   * Where the values come from: the build-up of the link's zone (rigid-flex;
   * else the stackup itself) and the layers' places in it. For what depends
   * on the build-up around the layer: tolerances, losses, reference planes.
   */
  src: { stack: Stackup; idx: number; idx2?: number };
}

/** the build-up of a link's zone (rigid-flex), or why it has none */
export function linkStack(s: Stackup, link: Pick<TraceLink, 'zone' | 'zoneName'>): Stackup | { error: string } {
  const zs = zoneStack(s, link.zone);
  if (zs) return zs;
  const z = zonesOf(s).find((x) => x.id === link.zone);
  return { error: z ? tl`Zone „${z.name}“ hat keine zwei Kupferlagen` : tl`Zone „${link.zoneName || link.zone || ''}“ gibt es im Lagenaufbau nicht mehr` };
}

/** the place in `s` of copper layer i of a zone's build-up `zs` */
const toMain = (s: Stackup, zs: Stackup, i: number): number => (zs === s ? i : s.cu.findIndex((c) => c.id === zs.cu[i].id));

const missing = (l: LayerRef) => tl`Lage ${l.name || 'L' + (l.layer + 1)} gibt es im Lagenaufbau nicht mehr als Signallage`;

/**
 * The values a linked trace takes from the stackup, or why it cannot. A link
 * with a second layer describes the broadside (neighbouring-layer)
 * arrangement of the two layers; for any other line type only its first layer
 * counts.
 */
export function linkedValues(s: Stackup, link: TraceLink, cur: Pick<Params, 'topology' | 'diff'>): LinkedValues | { error: string } {
  // rigid-flex: the build-up of the link's zone
  const zs = linkStack(s, link);
  if ('error' in zs) return zs;
  const idx = resolveLink(zs, link);
  if (idx === null) return { error: missing(link) };
  if (cur.topology === 'broadside' && link.pair) {
    const idx2 = resolveLink(zs, link.pair);
    if (idx2 === null) return { error: missing(link.pair) };
    const m = dualFromLayers(zs, idx, idx2);
    if ('error' in m) return { error: `${zs.cu[idx].name}/${zs.cu[idx2].name}: ${m.error}` };
    const values: Partial<Pick<Params, LinkKey>> = {};
    for (const k of LINK_KEYS) if (m.patch[k] !== undefined) (values as Record<string, unknown>)[k] = m.patch[k];
    return { idx: toMain(s, zs, idx), idx2: toMain(s, zs, idx2), topology: m.topology, values, src: { stack: zs, idx, idx2 } };
  }
  const m = traceFromLayer(zs, idx, cur);
  if ('error' in m) return { error: `${zs.cu[idx].name}: ${m.error}` };
  const values: Partial<Pick<Params, LinkKey>> = {};
  for (const k of LINK_KEYS) if (m.patch[k] !== undefined) (values as Record<string, unknown>)[k] = m.patch[k];
  return { idx: toMain(s, zs, idx), topology: m.topology, values, src: { stack: zs, idx } };
}

const same = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) : a === b;

/** Linked keys whose value in `p` differs from the stackup. */
export function diffOverrides(p: Params, values: Partial<Pick<Params, LinkKey>>): LinkKey[] {
  return LINK_KEYS.filter((k) => values[k] !== undefined && !same(p[k], values[k]));
}

/** Parameters of a linked trace: the stackup's values except the overridden ones. */
export function applyLink(p: Params, link: TraceLink, overrides: LinkKey[], s: Stackup): { params: Params; idx: number | null; idx2?: number; src?: LinkedValues['src']; error?: string } {
  const lv = linkedValues(s, link, p);
  if ('error' in lv) return { params: p, idx: null, error: lv.error };
  const out = { ...p };
  for (const k of LINK_KEYS) if (lv.values[k] !== undefined && !overrides.includes(k)) (out as Record<string, unknown>)[k] = lv.values[k];
  return { params: out, idx: lv.idx, idx2: lv.idx2, src: lv.src };
}

const layerRef = (s: Stackup, i: number): LayerRef => ({ id: s.cu[i].id, layer: i, name: s.cu[i].name });

/** a link to layer `idx` (and `idx2` as its second layer) of `s`; rigid-flex: computed in zone `zone` (none or the first: the board itself) */
export function makeLink(s: Stackup, idx: number, idx2?: number | null, zone?: string): TraceLink {
  const zones = zonesOf(s);
  const z = zone && zones[0]?.id !== zone ? zones.find((x) => x.id === zone) : undefined;
  return { ...layerRef(s, idx), ...(idx2 !== undefined && idx2 !== null ? { pair: layerRef(s, idx2) } : {}), ...(z ? { zone: z.id, zoneName: z.name } : {}) };
}

/** the link with its layers where and as they are now (after the stackup changed) */
export function relink(s: Stackup, link: TraceLink, r: { idx: number | null; idx2?: number }): TraceLink {
  if (r.idx === null) return link;
  const out = makeLink(s, r.idx, r.idx2, link.zone);
  if (link.pair && !out.pair) out.pair = link.pair;
  return out;
}

/** the layer a linked value comes from, as marked next to it ("L3", or "L3/L4" for what lies between) */
export function linkSource(s: Stackup, lv: LinkedValues, key: LinkKey): string {
  if (lv.idx2 === undefined) return s.cu[lv.idx].name;
  if (key === 'h2' || key === 'er2') return s.cu[lv.idx2].name;
  if (key === 'hs' || key === 'ers' || key === 'coreBetween') return `${s.cu[Math.min(lv.idx, lv.idx2)].name}/${s.cu[Math.max(lv.idx, lv.idx2)].name}`;
  return s.cu[lv.idx].name;
}

/** "L3" or, for two layers, "L3/L4" in stackup order (as linked when a layer is gone); rigid-flex: the zone after it, "L3 (Flex)" */
export function linkLabel(s: Stackup | null, link: TraceLink): string {
  const zones = s ? zonesOf(s) : [];
  const zone = !s ? link.zoneName : !zones.length ? '' : link.zone ? (zones.find((z) => z.id === link.zone)?.name ?? link.zoneName ?? '?') : zones[0].name;
  const at = (l: LayerRef) => {
    const i = s ? resolveLink(s, l) : null;
    return i !== null && s ? { i, name: s.cu[i].name } : { i: l.layer, name: l.name || `L${l.layer + 1}` };
  };
  const [a, b] = [at(link), link.pair ? at(link.pair) : null];
  const layers = !b ? a.name : a.i <= b.i ? `${a.name}/${b.name}` : `${b.name}/${a.name}`;
  return zone ? `${layers} (${zone})` : layers;
}

/**
 * The link for a new line type: the broadside arrangement needs two
 * neighbouring layers (a one-layer link takes the neighbour when there is just
 * one), any other line type one layer (the first one).
 */
export function fitLink(s: Stackup, link: TraceLink, topology: Topology): TraceLink | { error: string } {
  if (topology === 'broadside') {
    if (link.pair) return link;
    // the neighbours in the build-up of the link's zone (rigid-flex)
    const zs = linkStack(s, link);
    if ('error' in zs) return link;
    const idx = resolveLink(zs, link);
    if (idx === null) return link;
    const pairs = dualPairs(zs).filter((pr) => pr.includes(idx));
    if (pairs.length > 1) return { error: tl`${zs.cu[idx].name} hat zwei Nachbarlagen – das Lagenpaar im Lagenaufbau wählen` };
    if (!pairs.length) return { error: tl`${zs.cu[idx].name} hat keine benachbarte Signallage zwischen denselben Ebenen` };
    const other = pairs[0][0] === idx ? pairs[0][1] : pairs[0][0];
    return makeLink(s, toMain(s, zs, idx), toMain(s, zs, other), link.zone);
  }
  if (!link.pair) return link;
  const { pair: _pair, ...one } = link;
  return one;
}

export interface LinkFollow<P> {
  params: P;
  link: TraceLink | null;
  overrides: LinkKey[];
  /** what happened to the link, for the user */
  notice?: string;
}

/**
 * How a link follows an edit of the parameters: a linked value changed here
 * becomes an override; another line type takes the layers it needs (all
 * linked values apply anew) or releases the link.
 */
export function followLink<P extends Params>(
  s: Stackup,
  link: TraceLink | null,
  overrides: LinkKey[],
  prevTopology: Topology,
  next: P,
  topoName: Record<Topology, string>,
): LinkFollow<P> {
  if (!link) return { params: next, link, overrides };
  let l = link;
  if (next.topology !== prevTopology) {
    const f = fitLink(s, link, next.topology);
    if ('error' in f) return { params: next, link: null, overrides: [], notice: tl`Verknüpfung mit ${linkLabel(s, link)} gelöst: ${f.error}` };
    l = f;
  }
  const lv = linkedValues(s, l, next);
  // a layer that is gone keeps the link (it shows the problem)
  if ('error' in lv) return { params: next, link: l, overrides };
  if (next.topology !== lv.topology) {
    return { params: next, link: null, overrides: [], notice: tl`Verknüpfung mit ${linkLabel(s, link)} gelöst: ${s.cu[lv.idx].name} ergibt eine ${topoName[lv.topology]}` };
  }
  if (l === link) return { params: next, link: l, overrides: diffOverrides(next, lv.values) };
  const params = { ...next };
  for (const k of LINK_KEYS) if (lv.values[k] !== undefined) (params as Record<string, unknown>)[k] = lv.values[k];
  return {
    params,
    link: l,
    overrides: [],
    notice: l.pair ? tl`Verknüpft mit ${linkLabel(s, l)}: beide Lagen aus dem Lagenaufbau` : tl`Verknüpft nur noch mit ${linkLabel(s, l)}`,
  };
}

// ---------------------------------------------------------------- names
const TOPO_LABEL: Record<Topology, string> = {
  microstrip: 'Microstrip',
  embedded: 'Embedded MS',
  stripline: 'Stripline',
  broadside: 'Broadside',
};

export const traceIsDiff = (p: Pick<Params, 'topology' | 'diff'>): boolean => p.topology === 'broadside' || p.diff;

const ohm = (v: number) => `${dec(String(Math.round(v * 10) / 10))} Ω`;

export function traceAutoName(t: TraceProfile, s: Stackup | null): string {
  const diff = traceIsDiff(t.params);
  const where = t.link ? linkLabel(s, t.link) : TOPO_LABEL[t.params.topology];
  return `${where} · ${ohm(diff ? t.targetDiff : t.target)} ${diff ? 'Diff' : 'SE'}`;
}

export function traceName(t: TraceProfile, s: Stackup | null): string {
  return t.name || traceAutoName(t, s);
}

/** automatic name of a crosstalk profile: where, what couples, at which spacing */
export function xtalkAutoName(x: Pick<XtalkProfile, 'params' | 'link'>, s: Stackup | null): string {
  const p = x.params;
  const stacked = p.topology === 'broadside';
  const where = x.link ? linkLabel(s, x.link) : stacked ? tl('Nachbarlagen') : TOPO_LABEL[p.topology];
  const vd = p.vicSame ? p.diff : p.vicDiff;
  const kind = `${p.diff ? 'Diff' : 'SE'}→${vd ? 'Diff' : 'SE'}`;
  const mm = (v: number) => dec(String(Math.round(v * 1000) / 1000));
  return `${where} · ${kind} · ${stacked ? `X ${mm(p.offset)}` : `D ${mm(p.gap)}`} mm`;
}

export function xtalkName(x: Pick<XtalkProfile, 'params' | 'link' | 'name'>, s: Stackup | null): string {
  return x.name || xtalkAutoName(x, s);
}

/** automatic name from the (effective) signal path */
export function viaAutoName(v: Pick<ViaProfile, 'params'>, s: Stackup): string {
  const n = (i: number) => s.cu[i]?.name ?? `L${i + 1}`;
  return `Via ${n(v.params.entry)}→${n(v.params.exit)} · ${v.params.diff ? 'Diff' : 'SE'}`;
}

/**
 * The layer indices of a via (span, entry, exit) in a changed stackup: the
 * same layers, found by their ids. A removed layer is replaced by the nearest
 * one that is still there.
 */
export function remapLayers<T extends Pick<ViaParams, 'from' | 'to' | 'entry' | 'exit'>>(p: T, ids: string[] | undefined, s: Stackup): T {
  if (!ids || !ids.length) return p;
  const where = new Map(s.cu.map((c, i) => [c.id, i]));
  const map = (i: number) => {
    if (!Number.isInteger(i) || i < 0 || i >= ids.length) return i;
    for (let d = 0; d < ids.length; d++) {
      for (const k of d ? [i - d, i + d] : [i]) {
        const j = k >= 0 && k < ids.length ? where.get(ids[k]) : undefined;
        if (j !== undefined) return j;
      }
    }
    return i;
  };
  return { ...p, from: map(p.from), to: map(p.to), entry: map(p.entry), exit: map(p.exit) };
}

/** the stackup a via profile is computed in */
export function viaStack(v: ViaProfile, shared: Stackup, quickStackup: (q: QuickStack) => Stackup): Stackup {
  return v.mode === 'shared' ? shared : quickStackup(v.quick);
}

// ---------------------------------------------------------------- result keys
export const traceKey = (p: Params): string => JSON.stringify(p);
export const xtalkKey = (p: XParams): string => JSON.stringify(p);
// the documentation of the layer stack tab (names of materials, remarks …) changes no result
export const viaKey = (s: Stackup, p: ViaParams): string => JSON.stringify([electricalStack(s), p]);

/** deviation from the target in percent, or null without a result */
export function deviation(z: number | undefined, target: number): number | null {
  return z !== undefined && isFinite(z) && target > 0 ? ((z - target) / target) * 100 : null;
}

// ---------------------------------------------------------------- project file
export interface ProjectFile {
  app: string;
  kind: 'project';
  version: 1;
  units: string;
  name: string;
  stackup: Stackup;
  traces: TraceProfile[];
  vias: ViaProfile[];
  xtalks: XtalkProfile[];
  channels: ChannelProfile[];
}

export function projectFile(p: Project, stack: Stackup): ProjectFile {
  return {
    app: 'Impedance Studio',
    kind: 'project',
    version: 1,
    units: 'mm, Ω, H, F, s, GHz, ps, Gbit/s',
    name: p.name,
    stackup: stack,
    traces: p.traces,
    vias: p.vias,
    xtalks: p.xtalks,
    channels: p.channels,
  };
}

/** Parse a project file; throws with a message for anything else. */
export function parseProjectFile(text: string): { project: Project; stackup: Stackup } {
  const o = JSON.parse(text);
  if (!isObj(o) || o.kind !== 'project') throw new Error(tl('Keine Projektdatei von Impedance Studio'));
  const project = sanitizeProject({ ...o, activeTrace: undefined, activeVia: undefined, activeXtalk: undefined, activeChannel: undefined });
  return { project, stackup: sanitizeStackup(o.stackup) };
}

// ---------------------------------------------------------------- CSV
const n = (v: number | undefined, digits = 4) => (v === undefined || !isFinite(v) ? '' : dec(String(Number(v.toPrecision(digits)))));
const q = (raw: string, sep: string) => {
  // text that a spreadsheet would run as a formula stays text
  const s = /^[=+@\t\r]/.test(raw) || (raw.startsWith('-') && !/^-[\d.,]+$/.test(raw)) ? "'" + raw : raw;
  return s.includes(sep) || /["\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export interface CsvRowsInput {
  stack: Stackup;
  /** effective parameters (links applied) and results of each trace profile */
  traces: { profile: TraceProfile; params: Params; layer: string; refs: string; result?: TraceSummary }[];
  vias: { profile: ViaProfile; params: ViaParams; stack: Stackup; result?: ViaSummary }[];
  xtalks?: { profile: XtalkProfile; params: XParams; layer: string; result?: XtalkSummary }[];
  /** channels with their chain as text (lengths in the table's unit) and name */
  channels?: { name: string; params: ChannelParams; chain: string; len: number; result?: ChannelSummary; error?: string }[];
  /** length unit factor and label for the table */
  unit: { label: string; toUnit: (mm: number) => number };
}

/** The impedance table as CSV for spreadsheets (German: semicolons and decimal commas, English: commas and points; UTF-8 with BOM). */
export function profilesCSV(inp: CsvRowsInput): string {
  const u = inp.unit;
  const L = (mm: number | undefined) => (mm === undefined ? '' : n(u.toUnit(mm), 5));
  const rows: string[][] = [];
  rows.push([tl('Leiterbahnen')]);
  rows.push([
    tl('Nr'), tl('Profil'), tl('Lage'), tl('Bezugsebenen'), tl('Leitungsart'), tl('Modus'), `W [${u.label}]`, tl('W gemessen an'), tl`Ätzrückgang Δ [${u.label}]`, `S [${u.label}]`, `T [${u.label}]`,
    `H1 [${u.label}]`, 'εr1', `H2 [${u.label}]`, 'εr2', `Hs [${u.label}]`, 'εrs', tl('Lötstopplack εr'), tl`Lack auf Leiter [${u.label}]`,
    tl('Bezugsfläche'), tl`Raster P [${u.label}]`, tl`Steg B [${u.label}]`, tl`Masse-Abstand G [${u.label}]`, tl('Masse links'), tl`Massestreifen W_G [${u.label}]`,
    tl('Ziel [Ω]'), 'Z [Ω]', tl('Abweichung [%]'), 'Z_odd [Ω]', 'Z_even [Ω]', 'Z_cm [Ω]', 'εeff', tl('Z massiv [Ω]'), tl('Lokal überschrieben'),
  ]);
  const REF: Record<string, string> = { base: tl('breite Seite'), mid: tl('Mitte'), narrow: tl('schmale Seite') };
  inp.traces.forEach((t, i) => {
    const p = t.params;
    const diff = traceIsDiff(p);
    const r = t.result;
    const z = r ? (diff ? r.zdiff : r.z0) : undefined;
    const target = diff ? t.profile.targetDiff : t.profile.target;
    const twoSided = p.topology === 'stripline' || p.topology === 'broadside' || p.topology === 'embedded';
    const bs = p.topology === 'broadside';
    const mask = p.topology === 'microstrip' && p.mask;
    const d = p.t > 0 ? etchDelta(p) : 0;
    const hl = hatchLabel(p);
    rows.push([
      String(i + 1), traceName(t.profile, inp.stack), t.profile.link ? t.layer : tl('eigene Werte'), t.refs, TOPO_LABEL[p.topology], diff ? tl('differenziell') : 'single-ended',
      L(p.w), d > 0 ? REF[p.widthRef] : '', L(d), diff && !bs ? L(p.s) : '', L(p.t), L(p.h1), n(p.er1), twoSided ? L(effH2(p)) : '', twoSided ? n(p.er2) : '',
      bs ? L(p.hs) : '', bs ? n(p.ers) : '', mask ? n(p.maskEr) : '', mask ? L(p.c2) : '',
      hl ?? tl('massiv'), hl ? L(p.hatchPitch) : '', hl ? L(p.hatchBar) : '', hasCpw(p) ? L(p.cpwG) : '',
      hasCpw(p) ? (p.cpwLeft === 'other' ? L(p.cpwGL) : p.cpwLeft === 'none' ? tl('keine') : tl('wie rechts')) : '', hasCpw(p) ? L(p.cpwW) : '',
      n(target), n(z, 5), n(deviation(z, target) ?? undefined, 3), r?.zodd !== undefined ? n(r.zodd, 5) : '', r?.zeven !== undefined ? n(r.zeven, 5) : '',
      r?.zcomm !== undefined ? n(r.zcomm, 5) : '', n(diff ? r?.eeffOdd : r?.eeff, 4), hl && r?.zSolid !== undefined ? n(r.zSolid, 5) : '',
      t.profile.overrides.map((k) => LINK_LABEL[k]).join(', '),
    ]);
  });
  rows.push([]);
  rows.push(['Vias']);
  rows.push([
    tl('Nr'), tl('Profil'), tl('Signalpfad'), tl('Bohrung'), tl('Modus'), tl`Bohrung Ø [${u.label}]`, `Pad Ø [${u.label}]`, `Antipad Ø [${u.label}]`, tl('Masse-Vias'), tl`Abstand [${u.label}]`,
    `Stub [${u.label}]`, tl('Rückgebohrt'), tl('Ziel [Ω]'), 'Z [Ω]', tl('Abweichung [%]'), 'L [pH]', 'C [fF]', tl('Laufzeit [ps]'), tl('Stub-Resonanz [GHz]'), 'f [GHz]', '|S21| [dB]', '|S11| [dB]', tl('Leiterplatte'),
  ]);
  inp.vias.forEach((v, i) => {
    const p = v.params, s = v.stack, r = v.result;
    const name = (k: number) => s.cu[k]?.name ?? `L${k + 1}`;
    const target = p.diff ? v.profile.targetDiff : v.profile.target;
    const span = p.kind === 'through' ? tl('durchgehend') : `${p.kind === 'micro' ? 'Microvia' : 'Blind/Buried'} ${name(p.from)}–${name(p.to)}`;
    rows.push([
      String(i + 1), v.profile.name || viaAutoName(v, s), `${name(p.entry)} → ${name(p.exit)}`, span, p.diff ? tl`differenziell, Pitch ${L(p.pitch)}` : 'single-ended',
      L(p.drill), L(p.pad), L(p.antipad), String(p.gnd), p.gnd ? L(p.gndDist) : '', L(r?.stubLen), [p.bdTop ? tl('oben') : '', p.bdBot ? tl('unten') : ''].filter(Boolean).join(', '),
      n(target), n(r?.zvia, 5), n(deviation(r?.zvia, target) ?? undefined, 3), n(r ? r.L * 1e12 : undefined), n(r ? r.C * 1e15 : undefined),
      n(r ? r.delay * 1e12 : undefined), r && r.stubLen > 0.02 ? n(r.fStub, 3) : '', n(r?.fEval), n(r?.s21, 3), n(r?.s11, 3),
      v.profile.mode === 'quick'
        ? tl`${v.profile.quick.n} Lagen (${v.profile.quick.roles.filter((r) => r === 'plane').length} Ebenen), ${n(u.toUnit(layerZ(s).H), 4)} ${u.label}, εr ${n(v.profile.quick.er, 3)}`
        : tl('gemeinsamer Lagenaufbau'),
    ]);
  });
  const xt = inp.xtalks ?? [];
  if (xt.length) {
    rows.push([]);
    rows.push(['Crosstalk']);
    rows.push([
      tl('Nr'), tl('Profil'), tl('Lage'), tl('Leitungsart'), 'Aggressor', 'Victim', `W [${u.label}]`, `S [${u.label}]`, `W Victim [${u.label}]`, `S Victim [${u.label}]`, `D [${u.label}]`, `X [${u.label}]`,
      `Hs [${u.label}]`, 'εrs', tl('Beidseitig'), `Guard W [${u.label}]`, `T [${u.label}]`, `H1 [${u.label}]`, 'εr1', `H2 [${u.label}]`, 'εr2', tl`Länge [${u.label}]`, tl('Anstiegszeit [ps]'), tl('Abschluss'),
      tl('Grenzwert [%]'), tl('Bezug'), 'NEXT [%]', 'FEXT [%]', 'NEXT [mV]', 'FEXT [mV]', 'Z Aggressor [Ω]', 'Z Victim [Ω]', 'Kb [%]', tl('Laufzeit [ps]'), tl('Bewertung'), tl('Lokal überschrieben'),
    ]);
    const TERM: Record<string, string> = { matched: tl('angepasst'), series: tl('Serie'), custom: tl('eigene') };
    const METRIC: Record<string, string> = { next: 'NEXT', fext: 'FEXT', max: tl('NEXT und FEXT') };
    xt.forEach((x, i) => {
      const p = x.params, r = x.result;
      const bs = p.topology === 'broadside';
      const twoSided = p.topology !== 'microstrip';
      const vd = p.vicSame ? p.diff : p.vicDiff;
      const wv = p.vicSame ? p.w : p.wv, sv = p.vicSame ? p.s : p.sv;
      const m = r ? (x.profile.metric === 'next' ? r.next : x.profile.metric === 'fext' ? r.fext : Math.max(r.next, r.fext)) : undefined;
      rows.push([
        String(i + 1), xtalkName(x.profile, inp.stack), x.layer !== '–' ? x.layer : tl('eigene Werte'), bs ? tl('Nachbarlage') : TOPO_LABEL[p.topology], p.diff ? tl('Paar') : 'Single', vd ? tl('Paar') : 'Single',
        L(p.w), p.diff ? L(p.s) : '', L(wv), vd ? L(sv) : '', bs ? '' : L(p.gap), bs ? L(p.offset) : '', bs ? L(p.hs) : '', bs ? n(p.ers) : '', !bs && p.both ? tl('ja') : tl('nein'), !bs && p.guard ? L(p.wg) : '',
        L(p.t), L(p.h1), n(p.er1), twoSided ? L(effH2(p)) : '', twoSided ? n(p.er2) : '', L(p.len), n(p.rise), TERM[p.term],
        n(x.profile.limit), METRIC[x.profile.metric], n(r ? r.next * 100 : undefined), n(r ? r.fext * 100 : undefined), n(r ? r.next * p.swing : undefined), n(r ? r.fext * p.swing : undefined),
        n(r?.zA, 5), n(r?.zV, 5), n(r ? Math.abs(r.kb) * 100 : undefined), n(r?.td), m === undefined ? '' : m <= x.profile.limit / 100 ? tl('eingehalten') : tl('überschritten'),
        x.profile.overrides.map((k) => LINK_LABEL[k]).join(', '),
      ]);
    });
  }
  const ch = inp.channels ?? [];
  if (ch.length) {
    rows.push([]);
    rows.push([tl('Kanäle')]);
    rows.push([
      tl('Nr'), tl('Profil'), tl('Kette'), tl('Modus'), tl('Port-Impedanz [Ω]'), tl`Länge [${u.label}]`, tl('Datenrate [Gbit/s]'), tl('Anstiegszeit [ps]'), tl('Laufzeit [ps]'), 'Z min (TDR) [Ω]', 'Z max (TDR) [Ω]',
      'Nyquist [GHz]', '|S21| [dB]', '|S11| [dB]', tl('Augenhöhe [%]'), tl('Augenbreite [ps]'), tl('Augenbreite [% UI]'), tl('Übersprechen [%]'), tl('Augenhöhe mit Übersprechen [%]'), tl('Hinweis'),
    ]);
    ch.forEach((c, i) => {
      const p = c.params, r = c.result;
      rows.push([
        String(i + 1), c.name, c.chain, p.diff ? tl('differenziell') : 'single-ended', n(p.diff ? p.zRefDiff : p.zRef), L(c.len), n(p.rate), n(p.rise),
        n(r?.delay), n(r?.zmin, 4), n(r?.zmax, 4), n(r?.fN), n(r?.il, 3), n(r?.rl, 3), n(r ? r.eyeH * 100 : undefined, 3), n(r?.eyeW, 3),
        n(r && r.ui ? (r.eyeW / r.ui) * 100 : undefined, 3), n(r?.xt !== undefined ? r.xt * 100 : undefined, 3), n(r?.eyeHX !== undefined ? r.eyeHX * 100 : undefined, 3), c.error ?? '',
      ]);
    });
  }
  // the results are model values: say so in the file itself
  rows.push([], [DISCLAIMER_SHORT()]);
  const sep = csvSep();
  return '﻿' + rows.map((r) => r.map((c) => q(c, sep)).join(sep)).join('\r\n') + '\r\n';
}
