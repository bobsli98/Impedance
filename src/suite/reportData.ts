// Everything the report and the CSV show, resolved from the stored project:
// links applied with the current stackup, parameters repaired, results
// matched to their inputs.

import type { Params } from '../core/types';
import type { ViaParams } from '../via/types';
import { DEFAULT_PARAMS } from '../app/defaults';
import { sanitize } from '../app/paramDefs';
import { sanitizeVia } from '../via/store';
import { DEFAULT_VIA } from '../via/defaults';
import { quickStackup, type Stackup } from './stackup';
import {
  applyLink, traceKey, viaKey, viaStack, type Project, type TraceProfile, type TraceSummary, type ViaProfile, type ViaSummary,
} from './project';

export interface TraceRow {
  profile: TraceProfile;
  params: Params;
  key: string;
  /** linked layer index in the shared stackup */
  layerIdx: number | null;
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

export interface ReportModel {
  name: string;
  shared: Stackup;
  traces: TraceRow[];
  vias: ViaRow[];
  /** whether any profile uses the shared stackup */
  sharedUsed: boolean;
}

/** names of the nearest planes above and below copper layer i */
export function refPlanes(s: Stackup, i: number): string {
  let up = '', dn = '';
  for (let k = i - 1; k >= 0; k--) if (s.cu[k].role === 'plane') { up = s.cu[k].name; break; }
  for (let k = i + 1; k < s.cu.length; k++) if (s.cu[k].role === 'plane') { dn = s.cu[k].name; break; }
  return [up, dn].filter(Boolean).join(' / ') || '–';
}

export function traceRow(t: TraceProfile, shared: Stackup): TraceRow {
  let p: Params = { ...DEFAULT_PARAMS, ...t.params };
  sanitize(p);
  let layerIdx: number | null = null, linkError: string | undefined;
  if (t.link) {
    const r = applyLink(p, t.link, t.overrides, shared);
    p = r.params;
    sanitize(p);
    layerIdx = r.idx;
    linkError = r.error;
  }
  const key = traceKey(p);
  const result = t.result && t.result.key === key && t.result.precise ? t.result : undefined;
  return {
    profile: t,
    params: p,
    key,
    layerIdx,
    layer: layerIdx !== null ? shared.cu[layerIdx].name : t.link ? `${t.link.name}?` : '–',
    refs: layerIdx !== null ? refPlanes(shared, layerIdx) : '–',
    linkError,
    result,
  };
}

export function viaRow(v: ViaProfile, shared: Stackup): ViaRow {
  const stack = viaStack(v, shared, quickStackup);
  const params = sanitizeVia({ ...DEFAULT_VIA, ...v.params }, stack);
  const key = viaKey(stack, params);
  const result = v.result && v.result.key === key && v.result.precise ? v.result : undefined;
  return { profile: v, params, stack, key, result };
}

export function reportModel(p: Project, shared: Stackup): ReportModel {
  const traces = p.traces.map((t) => traceRow(t, shared));
  const vias = p.vias.map((v) => viaRow(v, shared));
  return {
    name: p.name,
    shared,
    traces,
    vias,
    sharedUsed: traces.some((t) => t.profile.link) || vias.some((v) => v.profile.mode === 'shared'),
  };
}
