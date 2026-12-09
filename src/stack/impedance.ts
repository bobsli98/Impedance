// The controlled impedances of the build-up: the trace profiles of the
// project that are linked to its layers, with the result the trace tool
// stored for them. For the impedance tab of the layer stack page and the
// table of the fabrication sheet; nothing is computed here.

import type { Stackup } from '../suite/stackup';
import { traceName, traceIsDiff, deviation, type Project, type TraceProfile } from '../suite/project';
import { traceRow } from '../suite/reportData';
import { tl } from '../i18n';

export interface ImpRow {
  profile: TraceProfile;
  name: string;
  /** "L3" or "L3/L4" */
  layer: string;
  /** index of the (first) linked layer, for the order */
  idx: number;
  refs: string;
  kind: string;
  diff: boolean;
  /** width at its reference side, spacing of a pair (0: none), mm */
  w: number;
  s: number;
  /** which side of the trapezoid W is given at */
  wRef: 'base' | 'narrow' | 'mid';
  target: number;
  /** the impedance for the inputs as they are now, if the trace tool computed it */
  z?: number;
  /** ok: field solver; approx: only the quick estimate; stale: computed for other inputs; none: not computed */
  state: 'ok' | 'approx' | 'stale' | 'none';
  dev: number | null;
  /** the link does not work (layer gone or no signal layer) */
  error?: string;
}

const TOPO: Record<string, string> = { microstrip: 'Microstrip', embedded: 'Embedded MS', stripline: 'Stripline', broadside: 'Broadside' };

/** the linked trace profiles in layer order, and how many are not linked */
export function impedanceRows(shared: Stackup, project: Project): { rows: ImpRow[]; unlinked: number } {
  const rows: ImpRow[] = [];
  let unlinked = 0;
  for (const t of project.traces) {
    if (!t.link) {
      unlinked++;
      continue;
    }
    const r = traceRow(t, shared);
    const p = r.params;
    const diff = traceIsDiff(p);
    const pick = (res: NonNullable<TraceProfile['result']>) => (diff ? res.zdiff : res.z0);
    let z: number | undefined, state: ImpRow['state'];
    if (r.result) {
      z = pick(r.result);
      state = 'ok';
    } else if (t.result && t.result.key === r.key) {
      z = pick(t.result);
      state = 'approx';
    } else state = t.result ? 'stale' : 'none';
    const target = diff ? t.targetDiff : t.target;
    rows.push({
      profile: t,
      name: traceName(t, shared),
      layer: r.layer,
      idx: r.layerIdx ?? 1e9,
      refs: r.refs,
      kind: `${TOPO[p.topology] ?? p.topology} · ${diff ? tl('differenziell') : 'single-ended'}`,
      diff,
      w: p.w,
      s: diff && p.topology !== 'broadside' ? p.s : 0,
      wRef: p.widthRef,
      target,
      z,
      state,
      dev: deviation(z, target),
      error: r.linkError,
    });
  }
  rows.sort((a, b) => a.idx - b.idx);
  return { rows, unlinked };
}
