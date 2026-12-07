// The cross-section's capacitance matrices from the trace tool's FEM: one
// excitation per conductor, with and without dielectrics, on two mesh levels
// (Richardson-extrapolated), plus the field pictures of the excitations.

import type { Structure } from '../core/types';
import { planTasks, runTask, levelMatrices, buildFieldModes, type TaskResult } from '../core/solve';
import { buildXStructure } from './geometry';
import type { XLayout, XParams, XSolve } from './types';
import { tl } from '../i18n';

const SUB: Record<string, string> = { a: 'A', v: 'V', a2: 'A₂' };

/** short name of conductor i (A, A+, V−, A₂ …) */
export function condName(layout: XLayout, i: number): string {
  const c = layout.conds[i];
  const pair = layout.conds.filter((x) => x.role === c.role).length === 2;
  return SUB[c.role] + (pair ? (c.sign > 0 ? '+' : '−') : '');
}

/** the excitations shown in the field view: conductor voltages */
export function fieldModes(layout: XLayout): { name: string; w: number[] }[] {
  const drive = (roles: string[]) => layout.conds.map((c) => (roles.includes(c.role) ? (layout.conds.filter((x) => x.role === c.role).length === 2 ? c.sign * 0.5 : c.sign) : 0));
  const both = layout.conds.some((c) => c.role === 'a2');
  const modes = [
    { name: both ? tl('Aggressoren aktiv') : tl('Aggressor aktiv'), w: drive(['a', 'a2']) },
    { name: tl('Victim aktiv'), w: drive(['v']) },
  ];
  layout.conds.forEach((_, i) => modes.push({ name: tl`Nur ${condName(layout, i)}`, w: layout.conds.map((__, j) => (i === j ? 1 : 0)) }));
  return modes;
}

/** relative coupling capacitance aggressor ↔ victim (the quantity crosstalk scales with) */
function couplingRatio(C: number[], layout: XLayout): number {
  const n = layout.conds.length;
  const u = (role: string) => layout.conds.map((c) => (c.role === role ? c.sign : 0));
  const ua = u('a'), uv = u('v');
  const q = (x: number[], y: number[]) => {
    let s = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) s += x[i] * C[i * n + j] * y[j];
    return s;
  };
  return -q(ua, uv) / Math.sqrt(q(ua, ua) * q(uv, uv));
}

export function combineX(st: Structure, layout: XLayout, levels: number[], results: TaskResult[], t0: number): XSolve {
  const n = st.nCond;
  const parts = results.filter((r) => r.field).sort((a, b) => a.spec.cond - b.spec.cond).map((r) => r.field!);
  const field = parts.length === n ? buildFieldModes(parts, fieldModes(layout)) : undefined;
  if (levels.length === 1) {
    const m = levelMatrices(st, levels[0], results);
    return { n, C: m.C, Cv: m.Cv, Cfine: m.C, relErr: NaN, levels, nodes: m.nodes, ms: performance.now() - t0, layout, field };
  }
  const [lc, lf] = levels;
  const mc = levelMatrices(st, lc, results), mf = levelMatrices(st, lf, results);
  const ratio = Math.pow(2, lf - lc);
  const ext = (f: number[], c: number[]) => f.map((v, i) => v + (v - c[i]) / (ratio - 1));
  const C = ext(mf.C, mc.C), Cv = ext(mf.Cv, mc.Cv);
  // uncertainty of the coupling: a tenth of the extrapolation step (Richardson is O(h⁴) here)
  const kExt = couplingRatio(C, layout), kFine = couplingRatio(mf.C, layout);
  const relErr = (Math.abs(kExt - kFine) / Math.abs(kExt || 1)) * 0.1 + 2e-5;
  return { n, C, Cv, Cfine: mf.C, relErr, levels, nodes: mf.nodes, ms: performance.now() - t0, layout, field };
}

/** Sequential solve (workers, tests). */
export function solveX(p: XParams, levels: number[], wantField = false): XSolve {
  const t0 = performance.now();
  const { st, layout } = buildXStructure(p);
  const results = planTasks(st, levels, wantField).map((t) => runTask(st, t));
  return combineX(st, layout, levels, results, t0);
}
