// A stretch of trace on the board as a cross-section for the trace tool: the
// references found become the planes, the dielectrics between them H₁/H₂
// (thickness-weighted εr, as the stackup link of the trace tool does it). The
// link opens the trace tool with '#p=…', the format of its shared links.
//
// The cross-section gets the same sidewall etch (the width from the file at
// the base) and, on an outer layer, the same solder mask as the layout check
// counts them, so that both numbers belong to the same geometry.

import type { Params } from '../core/types';
import type { LengthUnit } from '../app/units';
import { spanDiel, touching, type Stackup } from '../suite/stackup';
import { toProcess, type Cpw, type Process } from './zmodel';
import { SIDE_WIDE } from './analyze';

export interface Stretch {
  layer: number;
  /** trace width; for a pair the partner's width too (pw > 0 with gap ≥ 0) */
  w: number;
  refA: number;
  refB: number;
  gap: number;
  pw: number;
  /** coplanar ground beside it */
  cpw?: Cpw | null;
}

/** trace-tool parameters for the stretch (the etch and mask of the process, or the etch per side alone, mm), or null without a reference */
export function traceParams(s: Stackup, r: Stretch, process: Process | number = 0): Partial<Params> | null {
  const { etch, mask } = toProcess(process);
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
    ...coplanarParams(r.cpw, Math.min(above?.h ?? Infinity, below?.h ?? Infinity)),
  };
  // the side the trace was etched on: a core next to it (cores carry the copper)
  const coreBelow = L < n - 1 && touching(s.diel[L], 'top').type === 'core';
  const coreAbove = L > 0 && touching(s.diel[L - 1], 'bottom').type === 'core';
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
  if (surface) {
    const m = mask && mask.c1 + mask.c2 > 0 ? { mask: true, maskEr: mask.er, c1: mask.c1, c2: mask.c2, c3: mask.c1 } : {};
    return { ...base, topology: 'microstrip', h1: one.h, er1: one.er, ...m };
  }
  const cover = below ? spanDiel(s, 0, L) : spanDiel(s, L, n - 1);
  const onRef = below ? coreBelow : coreAbove;
  const onCover = below ? coreAbove : coreBelow;
  return { ...base, topology: 'embedded', h1: one.h, er1: one.er, h2: cover.h, er2: cover.er, traceOn: onRef || !onCover ? 'lower' : 'upper' };
}

/** the coplanar ground of a stretch in the trace tool: the nearer side on the right, the other on the left (or none) */
function coplanarParams(cp: Cpw | null | undefined, h: number): Partial<Params> {
  if (!cp) return { cpw: false };
  const left: Params['cpwLeft'] = !isFinite(cp.g2) ? 'none' : Math.abs(cp.g2 - cp.g) < 1e-6 ? 'same' : 'other';
  // a wide pour: three heights wide, enough not to matter (the solver's domain grows with it)
  const wg = cp.wg >= SIDE_WIDE ? Math.max(SIDE_WIDE, 3 * h) : cp.wg;
  return { cpw: true, cpwG: cp.g, cpwLeft: left, ...(left === 'other' ? { cpwGL: cp.g2 } : {}), cpwW: Math.round(wg * 1000) / 1000 };
}

/** the trace tool opened with these parameters (its shared-link format) */
export function traceHref(p: Partial<Params>, unit: LengthUnit): string {
  const json = JSON.stringify({ v: 1, u: unit, p });
  const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `./index.html#p=${b64}`;
}
