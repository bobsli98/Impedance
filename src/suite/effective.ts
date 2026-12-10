// The parameters a profile is computed with: repaired, its link applied with
// the current stackup, its layers found again in a changed stackup.

import type { Params } from '../core/types';
import type { ViaParams } from '../via/types';
import { DEFAULT_PARAMS } from '../app/defaults';
import { sanitize } from '../app/paramDefs';
import { sanitizeVia } from '../via/store';
import { DEFAULT_VIA } from '../via/defaults';
import { quickStackup, type Stackup } from './stackup';
import { applyLink, viaStack, remapLayers, type LinkedValues, type TraceProfile, type ViaProfile, type XtalkProfile } from './project';
import type { XParams } from '../xtalk/types';
import { DEFAULT_X, sanitizeX } from '../xtalk/geometry';

/** Parameters of a trace profile as computed: repaired, its link applied with the current stackup. */
export function traceEffective(t: TraceProfile, shared: Stackup): { params: Params; idx: number | null; idx2?: number; src?: LinkedValues['src']; error?: string } {
  const p: Params = { ...DEFAULT_PARAMS, ...t.params };
  sanitize(p);
  if (!t.link) return { params: p, idx: null };
  const r = applyLink(p, t.link, t.overrides, shared);
  sanitize(r.params);
  return r;
}

/** Board and parameters of a via profile as computed: its layers found again in a changed stackup. */
export function viaEffective(v: Pick<ViaProfile, 'params' | 'mode' | 'quick' | 'ids'>, shared: Stackup): { params: ViaParams; stack: Stackup } {
  const stack = viaStack(v as ViaProfile, shared, quickStackup);
  return { stack, params: sanitizeVia(remapLayers({ ...DEFAULT_VIA, ...v.params }, v.ids, stack), stack) };
}

/** Parameters of a crosstalk profile as computed: repaired, its link applied with the current stackup. */
export function xtalkEffective(x: Pick<XtalkProfile, 'params' | 'link' | 'overrides'>, shared: Stackup): { params: XParams; idx: number | null; idx2?: number; src?: LinkedValues['src']; error?: string } {
  const p = sanitizeX({ ...DEFAULT_X, ...x.params });
  // the neighbouring layer takes two layers (an older profile may link one)
  if (!x.link || (p.topology === 'broadside' && !x.link.pair)) return { params: p, idx: null };
  const r = applyLink(p as Params, x.link, x.overrides, shared);
  return { ...r, params: sanitizeX(r.params) };
}
