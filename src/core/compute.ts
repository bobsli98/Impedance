import type { Params, SolveResult, FieldData, Structure } from './types';
import { buildStructure, isDiff } from './structure';
import { lineParams, planTasks, runTask, levelMatrices, buildFieldData, type TaskResult } from './solve';
import { hatchSpec, hatchCorrection, applyHatch, type HatchCorrection, type HatchLevel, type HatchCellField } from './hatch';

/** a hatched plane: the correction from the unit cell and the solid-plane result it was applied to */
export interface HatchInfo {
  solid: SolveResult;
  corr: HatchCorrection;
  level: HatchLevel;
  /** the correction of other parameters (while dragging) */
  approx?: boolean;
}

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
  hatch?: HatchInfo;
  /** a plane is hatched, its correction is still being computed */
  hatchPending?: boolean;
  /** the unit cell of the hatched plane failed: the result is for solid planes */
  hatchError?: string;
  /** the electric solution of the hatched cell (field picture, cut across the line) */
  hatchField?: HatchCellField;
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

/**
 * Apply a hatch correction. The unit cell is coarser than the 2D solution;
 * its share of the uncertainty is put at a few percent of the change it makes.
 */
export function withHatch(r: ComputeResult, corr: HatchCorrection, level: HatchLevel, approx = false): ComputeResult {
  const best = applyHatch(r.best, corr);
  const zs = headline(r.best), zh = headline(best);
  const rel = (Math.abs(zh - zs) / zh) * (level === 'fine' ? 0.04 : 0.08) * (approx ? 3 : 1);
  return {
    ...r,
    best,
    fine: applyHatch(r.fine, corr),
    coarse: r.coarse ? applyHatch(r.coarse, corr) : undefined,
    relErr: isFinite(r.relErr) ? Math.hypot(r.relErr, rel) : rel,
    hatch: { solid: r.best, corr, level, approx },
  };
}

/** compute() with the hatched planes of the parameter set (sequential). */
export function computeHatched(p: Params, levels: [number, number] | [number], level: HatchLevel = 'live', wantField = false): ComputeResult {
  const r = compute(p, levels, wantField);
  return hatchSpec(p) ? withHatch(r, hatchCorrection(p, level), level) : r;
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
