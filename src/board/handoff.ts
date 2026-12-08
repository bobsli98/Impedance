// A stretch of trace on the board as a cross-section for the trace tool: the
// references found become the planes, the dielectrics between them H₁/H₂
// (thickness-weighted εr, as the stackup link of the trace tool does it). The
// link opens the trace tool with '#p=…', the format of its shared links.
//
// The cross-section gets the same sidewall etch as the layout check (the width
// from the file at the base) and no solder mask, as the layout check counts
// it, so that both numbers belong to the same geometry. Mask and the rest can
// be added in the trace tool.

import type { Params } from '../core/types';
import type { LengthUnit } from '../app/units';
import { spanDiel, type Stackup } from '../suite/stackup';

export interface Stretch {
  layer: number;
  /** trace width; for a pair the partner's width too (pw > 0 with gap ≥ 0) */
  w: number;
  refA: number;
  refB: number;
  gap: number;
  pw: number;
}

/** trace-tool parameters for the stretch (etch: sidewall etch per side, mm), or null without a reference */
export function traceParams(s: Stackup, r: Stretch, etch = 0): Partial<Params> | null {
  const n = s.cu.length, L = r.layer;
  if (L < 0 || L >= n || n !== s.diel.length + 1) return null;
  const t = s.cu[L].t;
  const above = r.refA >= 0 && r.refA < L ? spanDiel(s, r.refA, L) : null;
  const below = r.refB > L && r.refB < n ? spanDiel(s, L, r.refB) : null;
  if (!above && !below) return null;
  const diff = r.gap >= 0 && r.pw > 0;
  const base: Partial<Params> = {
    diff,
    w: diff ? (r.w + r.pw) / 2 : r.w,
    ...(diff ? { s: Math.max(r.gap, 0.001) } : {}),
    t,
    widthRef: 'base',
    etchMode: 'delta',
    etchDelta: Math.max(0, etch),
    mask: false,
    hatch: 'off',
  };
  // the side the trace was etched on: a core next to it (cores carry the copper)
  const coreBelow = L < n - 1 && s.diel[L].type === 'core';
  const coreAbove = L > 0 && s.diel[L - 1].type === 'core';
  if (above && below)
    return {
      ...base,
      topology: 'stripline',
      h1: below.h,
      er1: below.er,
      h2: above.h,
      er2: above.er,
      symmetric: false,
      traceOn: coreBelow || !coreAbove ? 'lower' : 'upper',
    };
  // one reference: the trace tool draws it below (mirrored when it lies above)
  const one = (below ?? above)!;
  const surface = below ? L === 0 : L === n - 1;
  if (surface) return { ...base, topology: 'microstrip', h1: one.h, er1: one.er };
  const cover = below ? spanDiel(s, 0, L) : spanDiel(s, L, n - 1);
  const onRef = below ? coreBelow : coreAbove;
  const onCover = below ? coreAbove : coreBelow;
  return { ...base, topology: 'embedded', h1: one.h, er1: one.er, h2: cover.h, er2: cover.er, traceOn: onRef || !onCover ? 'lower' : 'upper' };
}

/** the trace tool opened with these parameters (its shared-link format) */
export function traceHref(p: Partial<Params>, unit: LengthUnit): string {
  const json = JSON.stringify({ v: 1, u: unit, p });
  const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `./index.html#p=${b64}`;
}
