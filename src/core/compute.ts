import type { Params, SolveResult, FieldData, Structure } from './types';
import { buildStructure, isDiff } from './structure';
import { lineParams, planTasks, runTask, levelMatrices, buildFieldData, type TaskResult } from './solve';

export interface ComputeResult {
  /** Richardson-extrapolated result */
  best: SolveResult;
  /** result of the finest mesh */
  fine: SolveResult;
  coarse?: SolveResult;
  /** estimated relative uncertainty of the headline impedance */
  relErr: number;
  levels: number[];
  field?: FieldData;
  ms: number;
}

/** Headline impedance of a result (Zdiff for pairs). */
export function headline(r: SolveResult): number {
  return r.nCond === 2 ? r.zdiff! : r.z0;
}

/** Combine task results of two levels into an extrapolated result. */
export function combineResults(st: Structure, levels: number[], results: TaskResult[], t0: number): ComputeResult {
  const parts = results.filter((r) => r.field).sort((a, b) => a.spec.cond - b.spec.cond).map((r) => r.field!);
  const field = parts.length ? buildFieldData(parts, st.nCond) : undefined;
  const mk = (m: ReturnType<typeof levelMatrices>): SolveResult => ({ ...lineParams(st.nCond, m.C, m.Cv), nodes: m.nodes, iterations: m.iterations, ms: 0 });
  if (levels.length === 1) {
    const r = mk(levelMatrices(st, levels[0], results));
    return { best: r, fine: r, relErr: NaN, levels, field, ms: performance.now() - t0 };
  }
  const [lc, lf] = levels;
  const mc = levelMatrices(st, lc, results), mf = levelMatrices(st, lf, results);
  const ratio = Math.pow(2, lf - lc); // (s_f/s_c)^2
  const ext = (f: number[], c: number[]) => f.map((v, i) => v + (v - c[i]) / (ratio - 1));
  const lp = lineParams(st.nCond, ext(mf.C, mc.C), ext(mf.Cv, mc.Cv));
  const fine = mk(mf);
  const best: SolveResult = { ...lp, nodes: mf.nodes, iterations: mc.iterations + mf.iterations, ms: performance.now() - t0 };
  const zf = headline(fine), zb = headline(best);
  const relErr = (Math.abs(zb - zf) / zb) * 0.1 + 2e-6;
  return { best, fine, coarse: mk(mc), relErr, levels, field, ms: performance.now() - t0 };
}

/**
 * Solve on two successive mesh levels and extrapolate the capacitance
 * matrices (error ~ h^2, levels differ by a factor of 2 in h^2).
 */
export function compute(p: Params, levels: [number, number] | [number], wantField = false): ComputeResult {
  const t0 = performance.now();
  const st = buildStructure(p);
  const tasks = planTasks(st, levels, wantField);
  const results = tasks.map((t) => runTask(st, t));
  return combineResults(st, levels, results, t0);
}

export type Quantity = 'z0' | 'zdiff' | 'zcomm' | 'zodd' | 'zeven' | 'eeff' | 'eeffOdd' | 'eeffEven';
export const QUANTITIES: Quantity[] = ['z0', 'zdiff', 'zcomm', 'zodd', 'zeven', 'eeff', 'eeffOdd', 'eeffEven'];

export function quantity(r: SolveResult, q: Quantity): number {
  const v = r[q];
  return typeof v === 'number' ? v : NaN;
}

export function defaultQuantity(p: Params): Quantity {
  return isDiff(p) ? 'zdiff' : 'z0';
}
