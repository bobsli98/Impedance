// Parameters and cross-section of the crosstalk tool: the dielectric stack of
// the trace tool with aggressor, victim, an optional second aggressor and
// grounded guard traces.

import type { Structure, TraceShape } from '../core/types';
import { buildStructure, trapWidths } from '../core/structure';
import { NUM_DEFS } from '../app/paramDefs';
import { DEFAULT_PARAMS } from '../app/defaults';
import type { XParams, XLayout, CondInfo, Role } from './types';
import { SIGNAL_KEYS } from './types';

export const DEFAULT_X: XParams = {
  ...DEFAULT_PARAMS,
  w: 0.3,
  s: 0.2,
  vicSame: true,
  vicDiff: false,
  wv: 0.3,
  sv: 0.2,
  gap: 0.3,
  both: false,
  guard: false,
  wg: 0.15,
  len: 50,
  rise: 100,
  swing: 1000,
  term: 'matched',
  rSrc: 50,
  rLoad: 50,
  rNear: 50,
  rFar: 50,
  fMax: 20,
};

/** ranges of the crosstalk tool's own numbers (the cross-section uses the trace tool's) */
export const X_LIMITS: Record<string, [number, number]> = {
  wv: [0.001, 50],
  sv: [0.001, 50],
  gap: [0.001, 50],
  wg: [0.001, 50],
  len: [0.1, 5000],
  rise: [1, 10000],
  swing: [1, 100000],
  rSrc: [0.1, 1e6],
  rLoad: [0.1, 1e6],
  rNear: [0.1, 1e6],
  rFar: [0.1, 1e6],
  fMax: [0.1, 200],
};

const ENUMS: Partial<Record<keyof XParams, readonly string[]>> = {
  topology: ['microstrip', 'embedded', 'stripline', 'broadside'],
  etchMode: ['delta', 'angle', 'factor'],
  widthRef: ['base', 'mid', 'narrow'],
  traceOn: ['lower', 'upper'],
  term: ['matched', 'series', 'custom'],
};

/** Repair parameters from storage, links and files (types and ranges; unknown keys dropped). */
export function sanitizeX(raw: unknown): XParams {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const p = { ...DEFAULT_X } as unknown as Record<string, unknown>;
  const lim: Record<string, [number, number]> = { ...X_LIMITS };
  for (const d of NUM_DEFS) lim[d.key] = [d.hardMin, d.hardMax];
  for (const k of Object.keys(DEFAULT_X) as (keyof XParams)[]) {
    const v = r[k];
    const d = DEFAULT_X[k];
    if (v === undefined) continue;
    if (typeof d === 'number') {
      const x = typeof v === 'number' ? v : Number(v);
      if (isFinite(x)) {
        const l = lim[k];
        p[k] = l ? Math.min(l[1], Math.max(l[0], x)) : x;
      }
    } else if (typeof d === 'boolean') p[k] = !!v;
    else if (typeof v === 'string' && (!ENUMS[k] || ENUMS[k]!.includes(v))) p[k] = v;
  }
  // the solder mask between the traces is the coat over the substrate here
  p.c3 = p.c1;
  return p as unknown as XParams;
}

/**
 * Whether the cross-section can follow one signal layer of the stackup: not
 * with the victim on the neighbouring layer, whose values span two layers.
 */
export const xtalkLinkable = (p: Pick<XParams, 'topology'>): boolean => p.topology !== 'broadside';

/** the victim's own values (it may be built like the aggressor) */
export function victimOf(p: XParams): { diff: boolean; w: number; s: number } {
  return p.vicSame ? { diff: p.diff, w: p.w, s: p.s } : { diff: p.vicDiff, w: p.wv, s: p.sv };
}

/** The values that shape the cross-section (the key of a field solution). */
export function geomOf(p: XParams): Omit<XParams, (typeof SIGNAL_KEYS)[number]> {
  const g = { ...p } as Record<string, unknown>;
  for (const k of SIGNAL_KEYS) delete g[k];
  // an unused part of the arrangement does not change the solution
  const stacked = p.topology === 'broadside';
  if (stacked) {
    g.both = false;
    g.guard = false;
  }
  if (!g.guard) g.wg = 0;
  if (stacked) g.gap = 0;
  else g.offset = 0;
  const v = victimOf(p);
  g.vicSame = false;
  g.vicDiff = v.diff;
  g.wv = v.w;
  g.sv = v.diff ? v.s : 0;
  if (!p.diff) g.s = 0;
  return g as Omit<XParams, (typeof SIGNAL_KEYS)[number]>;
}

export const geomKey = (p: XParams): string => JSON.stringify(geomOf(p));

/**
 * Which conductor is what: aggressor first, then the victim, then the second
 * aggressor. Pairs are laid out + then − from left to right.
 *
 * The second aggressor is a copy of the first, shifted to the other side of
 * the victim. Its polarity is chosen so that both aggressors couple onto the
 * victim with the same sign (the worst case): with a pair on one side and a
 * single line on the other, the shifted copy would cancel, so it is inverted.
 */
export function layoutOf(p: XParams): XLayout {
  const stacked = p.topology === 'broadside';
  const v = victimOf(p);
  const conds: CondInfo[] = [];
  const group = (role: Role, diff: boolean, sign: 1 | -1 = 1) => {
    conds.push({ role, sign });
    if (diff) conds.push({ role, sign: sign > 0 ? -1 : 1 });
  };
  group('a', p.diff);
  group('v', v.diff);
  const both = p.both && !stacked;
  if (both) group('a2', p.diff, p.diff === v.diff ? 1 : -1);
  const guards = p.guard && !stacked ? (both ? 2 : 1) : 0;
  return { conds, aggDiff: p.diff, vicDiff: v.diff, guards, stacked };
}

export interface XStructure {
  st: Structure;
  layout: XLayout;
  /** horizontal extent of each line group (nominal widths), for drawing and dragging */
  groups: { role: Role | 'g'; x0: number; x1: number; y: number }[];
}

/**
 * The cross-section with all conductors. Positions are measured between the
 * nominal widths (the reference side), as in the trace tool.
 */
export function buildXStructure(p: XParams): XStructure {
  const stacked = p.topology === 'broadside';
  // the trace tool's stack gives the layers, the planes, the mask and the trace levels
  const base = buildStructure({ ...p, diff: stacked, offset: 0 });
  const layout = layoutOf(p);
  const v = victimOf(p);
  const tA = base.traces[0];
  const tV = stacked ? base.traces[1] : base.traces[0];
  // which face is the wide (etched) base: the same as the trace tool's trace on that level
  const downA = tA.wb >= tA.wt, downV = tV.wb >= tV.wt;
  const shape = (w: number, cx: number, yb: number, down: boolean, cond: number, ground = false): TraceShape => {
    const { base: b, narrow: n } = trapWidths(p, w);
    return { cx, yb, t: p.t, wb: down ? b : n, wt: down ? n : b, cond, ...(ground ? { ground: true } : {}) };
  };
  const traces: TraceShape[] = [];
  const groups: XStructure['groups'] = [];
  let cond = 1;
  /** a group whose left nominal edge is at x0; returns its right edge */
  const put = (role: Role, diff: boolean, w: number, s: number, x0: number, yb: number, down: boolean): number => {
    traces.push(shape(w, x0 + w / 2, yb, down, cond++));
    let x1 = x0 + w;
    if (diff) {
      traces.push(shape(w, x1 + s + w / 2, yb, down, cond++));
      x1 += s + w;
    }
    groups.push({ role, x0, x1, y: yb });
    return x1;
  };
  const width = (diff: boolean, w: number, s: number) => (diff ? 2 * w + s : w);
  if (stacked) {
    const wa = width(p.diff, p.w, p.s), wv = width(v.diff, v.w, v.s);
    put('a', p.diff, p.w, p.s, -p.offset / 2 - wa / 2, tA.yb, downA);
    put('v', v.diff, v.w, v.s, p.offset / 2 - wv / 2, tV.yb, downV);
  } else {
    const guard = (xl: number) => {
      // centred in the spacing; it must leave room on both sides
      const wgMax = Math.max(...Object.values(trapWidths(p, p.wg)));
      const wvMax = Math.max(...Object.values(trapWidths(p, v.w))), waMax = Math.max(...Object.values(trapWidths(p, p.w)));
      const free = p.gap - wgMax - (wvMax - v.w) / 2 - (waMax - p.w) / 2;
      if (free <= Math.max(1e-4, p.gap * 0.02)) throw new Error('Die Guard-Leiterbahn passt nicht in den Abstand D – D vergrößern oder W_G verkleinern');
      const cx = xl + p.gap / 2;
      traces.push(shape(p.wg, cx, tA.yb, downA, 0, true));
      groups.push({ role: 'g', x0: cx - p.wg / 2, x1: cx + p.wg / 2, y: tA.yb });
    };
    let x = put('a', p.diff, p.w, p.s, 0, tA.yb, downA);
    if (layout.guards) guard(x);
    x = put('v', v.diff, v.w, v.s, x + p.gap, tV.yb, downV);
    if (layout.conds.some((c) => c.role === 'a2')) {
      if (layout.guards > 1) guard(x);
      put('a2', p.diff, p.w, p.s, x + p.gap, tA.yb, downA);
    }
  }
  // centre the arrangement
  const xl = Math.min(...groups.map((g) => g.x0)), xr = Math.max(...groups.map((g) => g.x1));
  const shift = -(xl + xr) / 2;
  for (const t of traces) t.cx += shift;
  for (const g of groups) {
    g.x0 += shift;
    g.x1 += shift;
  }
  const dims = [p.h1, p.w, v.w];
  if (p.t > 0) dims.push(p.t);
  if (p.diff) dims.push(p.s);
  if (v.diff) dims.push(v.s);
  if (stacked) dims.push(p.hs);
  else dims.push(p.gap);
  if (layout.guards) dims.push(p.wg, (p.gap - p.wg) / 2);
  const st: Structure = {
    ...base,
    mask: base.mask ? { ...base.mask, c3: base.mask.c1 } : null,
    traces,
    nCond: cond - 1,
    minDim: Math.min(...dims.filter((d) => d > 0 && isFinite(d))),
    extent: Math.max(xr - xl, base.topGround ?? base.extent),
  };
  return { st, layout, groups };
}
