// Trace profiles from the traces the original tool kept per signal layer
// (layerConfigs of its suite JSON): linked to the layer, so the trace tool
// takes H, εr and T from this build-up and computes them with its own solver.

import { DEFAULT_PARAMS } from '../app/defaults';
import { applyLink, makeLink, newId, type TraceProfile } from '../suite/project';
import type { Stackup } from '../suite/stackup';
import type { Params } from '../core/types';
import type { LegacyTrace } from './exchange';

/**
 * Profiles for `traces` on the copper layers of `shared` (`layerOf` gives a
 * trace's copper layer index, null: none). Traces on plane layers and those
 * a profile already describes (same layer, kind, W and S) are left out.
 */
export function profilesFromLegacy(
  traces: LegacyTrace[],
  shared: Stackup,
  layerOf: (t: LegacyTrace) => number | null,
  existing: TraceProfile[],
): { profiles: TraceProfile[]; skipped: number } {
  const profiles: TraceProfile[] = [];
  let skipped = 0;
  for (const t of traces) {
    const idx = layerOf(t);
    if (idx === null || shared.cu[idx]?.role !== 'signal') {
      skipped++;
      continue;
    }
    const link = makeLink(shared, idx);
    const same = (p: TraceProfile) =>
      p.link?.id === link.id && p.params.diff === t.diff && Math.abs(p.params.w - t.w) < 1e-6 && (!t.diff || Math.abs(p.params.s - t.s) < 1e-6);
    if ([...existing, ...profiles].some(same)) {
      skipped++;
      continue;
    }
    // W at the base; the undercut per side T·EF as an etch factor T/Δ = 1/EF
    const base: Params = {
      ...DEFAULT_PARAMS,
      diff: t.diff,
      w: t.w,
      s: t.s,
      widthRef: 'base',
      ...(t.ef > 0.01 ? { etchMode: 'factor' as const, etchFactor: Math.min(100, 1 / t.ef) } : { etchMode: 'delta' as const, etchDelta: 0 }),
    };
    const { params } = applyLink(base, link, [], shared);
    profiles.push({
      id: newId(),
      name: '',
      params,
      target: t.diff ? 50 : t.target,
      targetDiff: t.diff ? t.target : 100,
      link,
      overrides: [],
      report: true,
    });
  }
  return { profiles, skipped };
}
