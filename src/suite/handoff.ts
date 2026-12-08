// One tool opened from another with what is already there: the trace page
// links to the crosstalk, via and channel tools with '#from=trace:<id>' (the
// via and crosstalk tools to the channel with '#from=via:<id>' and
// '#from=xtalk:<id>'), and the tool opened shows a profile built from it. A
// profile made from the same trace before is taken again (its cross-section
// brought up to date, its own settings kept); a tool whose only profile is
// still the untouched default gets it replaced.

import { DEFAULT_PARAMS } from '../app/defaults';
import type { Params } from '../core/types';
import { DEFAULT_X, sanitizeX } from '../xtalk/geometry';
import type { XParams } from '../xtalk/types';
import { DEFAULT_VIA } from '../via/defaults';
import { sanitizeVia } from '../via/store';
import type { ViaParams } from '../via/types';
import { DEFAULT_QUICK, quickStackup, sanitizeQuick, signalLayers, type Stackup } from './stackup';
import { newId, traceIsDiff, traceKey, xtalkKey, type Project, type TraceProfile, type ViaProfile, type XtalkProfile } from './project';
import { traceEffective, viaEffective, xtalkEffective } from './effective';
import { isUntouched } from './reportData';

export type HandoffTool = 'xtalk' | 'via' | 'channel';
/** what a tool is opened with: a trace, via or crosstalk profile */
export type HandoffSource = 'trace' | 'via' | 'xtalk';

const FILE: Record<HandoffTool, string> = { xtalk: 'xtalk.html', via: 'via.html', channel: 'channel.html' };

/** address of a tool opened with a profile (the pages are siblings, in every language folder) */
export function handoffHref(to: HandoffTool, from: HandoffSource, id: string): string {
  return `./${FILE[to]}#from=${from}:${encodeURIComponent(id)}`;
}

/** the profile a link brought along, read once: the address loses it */
export function takeHandoff(): { from: HandoffSource; id: string } | null {
  const m = location.hash.match(/(?:#|&)from=(trace|via|xtalk):([^&]+)/);
  if (!m) return null;
  history.replaceState(history.state, '', location.pathname + location.search);
  try {
    return { from: m[1] as HandoffSource, id: decodeURIComponent(m[2]) };
  } catch {
    return null;
  }
}

/** what became of the tool's profiles */
export type HandoffHow = 'new' | 'replace' | 'update' | 'same';

export interface Handoff<P> {
  trace: TraceProfile;
  /** the profile to show: new, or the one with its id replaced */
  profile: P;
  how: HandoffHow;
}

/** the keys of the trace tool's cross-section */
const TRACE_KEYS = Object.keys(DEFAULT_PARAMS) as (keyof Params)[];
const pickTrace = (p: Params): Partial<Params> => Object.fromEntries(TRACE_KEYS.map((k) => [k, p[k]])) as Partial<Params>;
/** to a decimal step (0.1, 0.001), without binary leftovers such as 50.300000000000004 */
const round = (x: number, step: number) => {
  const n = Math.round(-Math.log10(step));
  return Number((Math.round(x / step) * step).toFixed(n));
};

/** the trace's result, if it belongs to the trace as it is now */
function traceResult(t: TraceProfile, p: Params) {
  return t.result && t.result.key === traceKey(p) ? t.result : undefined;
}

/**
 * Crosstalk with the trace as the aggressor: its cross-section and stackup
 * link, the victim built like it, edge spacing two widths (the 3W rule of
 * thumb: three widths centre to centre) as a start.
 */
export function xtalkFromTrace(t: TraceProfile, shared: Stackup): Pick<XtalkProfile, 'params' | 'link' | 'overrides'> {
  const p = traceEffective(t, shared).params;
  const params: XParams = sanitizeX({ ...DEFAULT_X, ...pickTrace(p), vicSame: true, vicDiff: p.diff, wv: p.w, sv: p.s, gap: round(2 * p.w, 0.001) });
  return { params, link: t.link ? structuredClone(t.link) : null, overrides: [...t.overrides] };
}

/**
 * A via for the trace: its width at the pads, the trace's impedance at the
 * ports (the via between two such lines) and as the target. A trace linked to
 * the shared stackup starts the via on its layer there; otherwise a quick
 * board with the trace's εr and copper, entered at the top (microstrip) or on
 * the first inner signal layer (stripline).
 */
export function viaFromTrace(t: TraceProfile, shared: Stackup): Pick<ViaProfile, 'params' | 'mode' | 'quick' | 'ids' | 'target' | 'targetDiff'> {
  const eff = traceEffective(t, shared);
  const p = eff.params;
  const diff = traceIsDiff(p);
  const r = traceResult(t, p);
  const zRef = round(r?.z0 ?? t.target, 0.1);
  const zRefDiff = round(r?.zdiff ?? t.targetDiff, 0.1);
  const linked = !!t.link && eff.idx !== null && !eff.error;
  const quick = sanitizeQuick({ ...DEFAULT_QUICK, er: p.er1, t: p.t });
  const stack = linked ? shared : quickStackup(quick);
  const outer = p.topology === 'microstrip' || p.topology === 'embedded';
  const sig = signalLayers(stack);
  const entry = linked ? eff.idx! : outer ? 0 : sig.find((i) => i > 0 && i < stack.cu.length - 1) ?? 0;
  // exit: the nearest other signal layer (the sanitizer moves it off the entry)
  const params: ViaParams = sanitizeVia({ ...DEFAULT_VIA, diff, traceW: p.w, entry, exit: entry, zRef, zRefDiff }, stack);
  return { params, mode: linked ? 'shared' : 'quick', quick, ids: stack.cu.map((c) => c.id), target: t.target, targetDiff: t.targetDiff };
}

/** the crosstalk profile for a trace: the one made from it before, the untouched default, or a new one (none for a broadside pair) */
export function xtalkHandoff(traceId: string, prj: Project, shared: Stackup): Handoff<XtalkProfile> | null {
  const trace = prj.traces.find((t) => t.id === traceId);
  // a broadside pair lies over two layers: in the crosstalk tool 'broadside'
  // means a victim on the neighbouring layer, so its own two halves would be taken
  // for aggressor and victim
  if (!trace || trace.params.topology === 'broadside') return null;
  const built = xtalkFromTrace(trace, shared);
  const prev = prj.xtalks.find((x) => x.from === traceId);
  if (prev) {
    const cur = xtalkEffective(prev, shared).params;
    // the cross-section follows the trace; spacing, victim, length and signal stay
    const params = sanitizeX({ ...cur, ...pickTrace(built.params) });
    const same = xtalkKey(params) === xtalkKey(cur) && JSON.stringify([built.link, built.overrides]) === JSON.stringify([prev.link, prev.overrides]);
    if (same) return { trace, profile: prev, how: 'same' };
    return { trace, profile: { ...prev, ...built, params, result: undefined }, how: 'update' };
  }
  const only = prj.xtalks.length === 1 && isUntouched('xtalks', prj.xtalks[0]) ? prj.xtalks[0] : null;
  const profile: XtalkProfile = { id: only?.id ?? newId(), name: '', ...built, limit: only?.limit ?? 3, metric: only?.metric ?? 'max', from: traceId };
  return { trace, profile, how: only ? 'replace' : 'new' };
}

/** the via profile for a trace: the one made from it before, the untouched default, or a new one */
export function viaHandoff(traceId: string, prj: Project, shared: Stackup): Handoff<ViaProfile> | null {
  const trace = prj.traces.find((t) => t.id === traceId);
  if (!trace) return null;
  const built = viaFromTrace(trace, shared);
  const prev = prj.vias.find((v) => v.from === traceId);
  if (prev) {
    const cur = viaEffective(prev, shared);
    const { diff, traceW, zRef, zRefDiff, entry } = built.params;
    // the trace's side of the via follows; drill, pads, antipad and return vias stay
    let next: Pick<ViaProfile, 'params' | 'mode' | 'quick' | 'ids'>;
    if (built.mode === 'shared') {
      next = { mode: 'shared', quick: prev.quick, ids: built.ids, params: sanitizeVia({ ...cur.params, diff, traceW, zRef, zRefDiff, entry }, shared) };
    } else {
      // a board of its own stays; only the trace's width and impedance follow
      next = { mode: prev.mode, quick: prev.quick, ids: cur.stack.cu.map((c) => c.id), params: sanitizeVia({ ...cur.params, diff, traceW, zRef, zRefDiff }, cur.stack) };
    }
    const same = JSON.stringify([next.mode, next.params]) === JSON.stringify([prev.mode, cur.params]) && prev.target === built.target && prev.targetDiff === built.targetDiff;
    if (same) return { trace, profile: prev, how: 'same' };
    return { trace, profile: { ...prev, ...next, target: built.target, targetDiff: built.targetDiff, result: undefined }, how: 'update' };
  }
  const only = prj.vias.length === 1 && isUntouched('vias', prj.vias[0]) ? prj.vias[0] : null;
  const profile: ViaProfile = { id: only?.id ?? newId(), name: '', ...built, from: traceId };
  return { trace, profile, how: only ? 'replace' : 'new' };
}
