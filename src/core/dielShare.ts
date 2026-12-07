// Where the electric energy of a line lies: the share in each dielectric of
// the cross-section and in the air. The dielectric loss of a line is the
// energy-weighted mean of the loss tangents, G/(ωC) = Σ tanδᵢ·Wᵢ/W, and air
// is lossless: a microstrip with part of its field in the air has less
// dielectric loss than the tanδ of its substrate.

import { buildStructure, inMask } from './structure';
import { runTask, type FieldPart } from './solve';
import type { DielRole, Params, Structure } from './types';
import { tl } from '../i18n';

/** shares (sum 1) of the electric energy of the line's mode: single-ended, or odd (differential) for a pair */
export interface DielShares {
  lower: number;
  upper: number;
  between: number;
  mask: number;
  air: number;
}

const EMPTY: DielShares = { lower: 0, upper: 0, between: 0, mask: 0, air: 0 };

/** energy shares of the mode Σ wᶜ·uᶜ of per-conductor solutions on one mesh */
export function energyShares(st: Structure, parts: FieldPart[], w: number[]): DielShares {
  const { xy, tri, erTri, inside } = parts[0];
  const n = xy.length / 2;
  const u = new Float64Array(n);
  parts.forEach((p, c) => {
    if (w[c]) for (let i = 0; i < n; i++) u[i] += w[c] * p.u[i];
  });
  const role = (y: number): DielRole | null => {
    for (const l of st.layers) if (y >= l.y0 && y <= l.y1) return l.role ?? 'lower';
    return null;
  };
  const sum = { ...EMPTY };
  for (let t = 0; t < erTri.length; t++) {
    if (inside[t]) continue;
    const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
    const x1 = xy[2 * a], y1 = xy[2 * a + 1];
    const dx2 = xy[2 * b] - x1, dy2 = xy[2 * b + 1] - y1;
    const dx3 = xy[2 * c] - x1, dy3 = xy[2 * c + 1] - y1;
    const A2 = dx2 * dy3 - dx3 * dy2;
    if (!A2) continue;
    const du2 = u[b] - u[a], du3 = u[c] - u[a];
    const gx = (du2 * dy3 - du3 * dy2) / A2, gy = (du3 * dx2 - du2 * dx3) / A2;
    const e = erTri[t] * (gx * gx + gy * gy) * Math.abs(A2);
    if (!(e > 0)) continue;
    const cx = (x1 + xy[2 * b] + xy[2 * c]) / 3, cy = (y1 + xy[2 * b + 1] + xy[2 * c + 1]) / 3;
    if (st.mask && inMask(st, cx, cy)) sum.mask += e;
    else sum[role(cy) ?? 'air'] += e;
  }
  const W = sum.lower + sum.upper + sum.between + sum.mask + sum.air;
  if (!(W > 0)) return { ...EMPTY, lower: 1 };
  return { lower: sum.lower / W, upper: sum.upper / W, between: sum.between / W, mask: sum.mask / W, air: sum.air / W };
}

/** the energy shares of a trace's mode (odd for a pair), solved on mesh `level` */
export function dielShares(p: Params, level: number): DielShares {
  const st = buildStructure(p);
  const parts: FieldPart[] = [];
  for (let c = 1; c <= st.nCond; c++) {
    const r = runTask(st, { level, vacuum: false, cond: c, field: true });
    if (!r.field) throw new Error(tl('kein Feld'));
    parts.push(r.field);
  }
  return energyShares(st, parts, st.nCond === 2 ? [1, -1] : [1]);
}

/** the effective loss tangent: the dielectrics' tanδ weighted with their energy shares (air: none) */
export function effTand(s: DielShares, t: { lower: number; upper: number; between: number; mask: number }): number {
  return s.lower * t.lower + s.upper * t.upper + s.between * t.between + s.mask * t.mask;
}
