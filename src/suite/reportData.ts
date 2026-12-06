// Everything the report and the CSV show, resolved from the stored project:
// links applied with the current stackup, parameters repaired, results
// matched to their inputs.

import type { Params } from '../core/types';
import type { ViaParams } from '../via/types';
import { DEFAULT_PARAMS } from '../app/defaults';
import { sanitize } from '../app/paramDefs';
import { sanitizeVia } from '../via/store';
import { DEFAULT_VIA } from '../via/defaults';
import { quickStackup, sanitizeQuick, DEFAULT_QUICK, type Stackup } from './stackup';
import {
  applyLink, linkLabel, traceKey, viaKey, xtalkKey, viaStack, remapLayers, type Project, type TraceProfile, type TraceSummary, type ViaProfile, type ViaSummary,
  type XtalkProfile, type XtalkSummary,
} from './project';
import type { XParams } from '../xtalk/types';
import { DEFAULT_X, sanitizeX } from '../xtalk/geometry';

export interface TraceRow {
  profile: TraceProfile;
  params: Params;
  key: string;
  /** linked layer index in the shared stackup */
  layerIdx: number | null;
  /** the second layer of a broadside link */
  layerIdx2: number | null;
  layer: string;
  refs: string;
  linkError?: string;
  result?: TraceSummary;
  error?: string;
}

export interface ViaRow {
  profile: ViaProfile;
  params: ViaParams;
  stack: Stackup;
  key: string;
  result?: ViaSummary;
  error?: string;
}

export interface XtalkRow {
  profile: XtalkProfile;
  params: XParams;
  key: string;
  /** the aggressor's layer and (neighbouring layer) the victim's */
  layerIdx: number | null;
  layerIdx2: number | null;
  layer: string;
  linkError?: string;
  result?: XtalkSummary;
  error?: string;
}

export interface ReportModel {
  name: string;
  shared: Stackup;
  /** the profiles in the report (the selected ones) */
  traces: TraceRow[];
  vias: ViaRow[];
  xtalks: XtalkRow[];
  /** whether any of them uses the shared stackup */
  sharedUsed: boolean;
}

/** names of the nearest planes above and below copper layer i */
export function refPlanes(s: Stackup, i: number): string {
  let up = '', dn = '';
  for (let k = i - 1; k >= 0; k--) if (s.cu[k].role === 'plane') { up = s.cu[k].name; break; }
  for (let k = i + 1; k < s.cu.length; k++) if (s.cu[k].role === 'plane') { dn = s.cu[k].name; break; }
  return [up, dn].filter(Boolean).join(' / ') || '–';
}

/** "L3", "L3/L4", "L3?" when the link does not work, "–" without one */
function linkName(link: TraceProfile['link'], idx: number | null, shared: Stackup): string {
  if (!link) return '–';
  return idx !== null ? linkLabel(shared, link) : `${linkLabel(shared, link)}?`;
}

/** Parameters of a trace profile as computed: repaired, its link applied with the current stackup. */
export function traceEffective(t: TraceProfile, shared: Stackup): { params: Params; idx: number | null; idx2?: number; error?: string } {
  const p: Params = { ...DEFAULT_PARAMS, ...t.params };
  sanitize(p);
  if (!t.link) return { params: p, idx: null };
  const r = applyLink(p, t.link, t.overrides, shared);
  sanitize(r.params);
  return r;
}

export function traceRow(t: TraceProfile, shared: Stackup): TraceRow {
  const { params: p, idx: layerIdx, idx2, error: linkError } = traceEffective(t, shared);
  const key = traceKey(p);
  const result = t.result && t.result.key === key && t.result.precise ? t.result : undefined;
  return {
    profile: t,
    params: p,
    key,
    layerIdx,
    layerIdx2: idx2 ?? null,
    layer: linkName(t.link, layerIdx, shared),
    refs: layerIdx !== null ? refPlanes(shared, layerIdx) : '–',
    linkError,
    result,
  };
}

/** Board and parameters of a via profile as computed: its layers found again in a changed stackup. */
export function viaEffective(v: Pick<ViaProfile, 'params' | 'mode' | 'quick' | 'ids'>, shared: Stackup): { params: ViaParams; stack: Stackup } {
  const stack = viaStack(v as ViaProfile, shared, quickStackup);
  return { stack, params: sanitizeVia(remapLayers({ ...DEFAULT_VIA, ...v.params }, v.ids, stack), stack) };
}

export function viaRow(v: ViaProfile, shared: Stackup): ViaRow {
  const { stack, params } = viaEffective(v, shared);
  const key = viaKey(stack, params);
  const result = v.result && v.result.key === key && v.result.precise ? v.result : undefined;
  return { profile: v, params, stack, key, result };
}

/** Parameters of a crosstalk profile as computed: repaired, its link applied with the current stackup. */
export function xtalkEffective(x: Pick<XtalkProfile, 'params' | 'link' | 'overrides'>, shared: Stackup): { params: XParams; idx: number | null; idx2?: number; error?: string } {
  const p = sanitizeX({ ...DEFAULT_X, ...x.params });
  // the neighbouring layer takes two layers (an older profile may link one)
  if (!x.link || (p.topology === 'broadside' && !x.link.pair)) return { params: p, idx: null };
  const r = applyLink(p as Params, x.link, x.overrides, shared);
  return { ...r, params: sanitizeX(r.params) };
}

export function xtalkRow(x: XtalkProfile, shared: Stackup): XtalkRow {
  const { params, idx: layerIdx, idx2, error: linkError } = xtalkEffective(x, shared);
  const key = xtalkKey(params);
  const result = x.result && x.result.key === key && x.result.precise ? x.result : undefined;
  return {
    profile: x,
    params,
    key,
    layerIdx,
    layerIdx2: idx2 ?? null,
    // two layers: which one carries the aggressor and which the victim
    layer:
      layerIdx !== null && idx2 !== undefined
        ? `${shared.cu[layerIdx].name} → ${shared.cu[idx2].name}`
        : linkName(params.topology === 'broadside' && !x.link?.pair ? null : x.link, layerIdx, shared),
    linkError,
    result,
  };
}

// ------------------------------------------------------------ selection
const sameJSON = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const DEFAULT_TRACE_KEY = (() => {
  const p = { ...DEFAULT_PARAMS };
  sanitize(p);
  return traceKey(p);
})();

const DEFAULT_XTALK_KEY = xtalkKey(sanitizeX(DEFAULT_X));

/** still what a tool starts with: opened, but nothing entered */
export function isUntouched(kind: 'traces', t: TraceProfile): boolean;
export function isUntouched(kind: 'vias', v: ViaProfile): boolean;
export function isUntouched(kind: 'xtalks', x: XtalkProfile): boolean;
export function isUntouched(kind: 'traces' | 'vias' | 'xtalks', x: TraceProfile | ViaProfile | XtalkProfile): boolean {
  if (x.name) return false;
  if (kind === 'xtalks') {
    const t = x as XtalkProfile;
    return !t.link && xtalkKey(sanitizeX({ ...DEFAULT_X, ...t.params })) === DEFAULT_XTALK_KEY;
  }
  if (kind === 'traces') {
    const t = x as TraceProfile;
    if (t.link) return false;
    const p = { ...DEFAULT_PARAMS, ...t.params };
    sanitize(p);
    return traceKey(p) === DEFAULT_TRACE_KEY;
  }
  const v = x as ViaProfile;
  const q = sanitizeQuick(DEFAULT_QUICK);
  if (v.mode !== 'quick' || !sameJSON(sanitizeQuick(v.quick), q)) return false;
  const st = quickStackup(q);
  return sameJSON(sanitizeVia({ ...DEFAULT_VIA, ...v.params }, st), sanitizeVia(DEFAULT_VIA, st));
}

/** whether a profile goes into the report: as chosen, else unless untouched */
export function inReport(kind: 'traces', t: TraceProfile): boolean;
export function inReport(kind: 'vias', v: ViaProfile): boolean;
export function inReport(kind: 'xtalks', x: XtalkProfile): boolean;
export function inReport(kind: 'traces' | 'vias' | 'xtalks', x: TraceProfile | ViaProfile | XtalkProfile): boolean {
  if (typeof x.report === 'boolean') return x.report;
  if (kind === 'xtalks') return !isUntouched('xtalks', x as XtalkProfile);
  return kind === 'traces' ? !isUntouched('traces', x as TraceProfile) : !isUntouched('vias', x as ViaProfile);
}

export function reportModel(p: Project, shared: Stackup): ReportModel {
  const traces = p.traces.filter((t) => inReport('traces', t)).map((t) => traceRow(t, shared));
  const vias = p.vias.filter((v) => inReport('vias', v)).map((v) => viaRow(v, shared));
  const xtalks = p.xtalks.filter((x) => inReport('xtalks', x)).map((x) => xtalkRow(x, shared));
  return {
    name: p.name,
    shared,
    traces,
    vias,
    xtalks,
    sharedUsed: traces.some((t) => t.profile.link) || vias.some((v) => v.profile.mode === 'shared') || xtalks.some((x) => x.profile.link),
  };
}
