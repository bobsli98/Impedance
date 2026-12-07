// Batch computations: sweeps, target search, sensitivities.
import type { Params } from './types';
import type { NumKey } from '../app/paramDefs';
import { DEF_BY_KEY } from '../app/paramDefs';
import { compute, computeHatched, withHatch, quantity, QUANTITIES, type Quantity, type ComputeResult } from './compute';
import { estimate } from './analytic';
import { hatchSpec, hatchCorrection, type HatchCorrection } from './hatch';
import { tl } from '../i18n';

/** parameters of the hatch itself: the unit cell has to be solved again for each value */
const HATCH_KEYS = new Set<NumKey>(['hatchPitch', 'hatchBar', 'hatchOffset', 'hatchBackH', 'hatchBackEr']);

/** the hatch correction of the nominal parameters, kept for the steps of one analysis */
let corrMemo: { key: string; corr: HatchCorrection } | null = null;
function nominalCorr(p: Params): HatchCorrection {
  const key = JSON.stringify(p);
  if (corrMemo?.key !== key) corrMemo = { key, corr: hatchCorrection(p, 'live') };
  return corrMemo.corr;
}

export interface SweepPoint {
  x: number;
  y: Partial<Record<Quantity, number>>;
  formula?: number;
  error?: string;
}

export function sweepPoint(p: Params, key: NumKey, x: number, levels: [number, number], q: Quantity): SweepPoint {
  const pp = { ...p, [key]: x } as Params;
  try {
    const r = computeHatched(pp, levels, 'live');
    const y: SweepPoint['y'] = {};
    for (const k of QUANTITIES) {
      const v = quantity(r.best, k);
      if (isFinite(v)) y[k] = v;
    }
    const est = estimate(pp)[0];
    const fv = est ? (est as unknown as Record<string, number | undefined>)[q] : undefined;
    return { x, y, formula: typeof fv === 'number' ? fv : undefined };
  } catch (e) {
    return { x, y: {}, error: String((e as Error).message ?? e) };
  }
}

export interface TargetResult {
  value: number;
  achieved: number;
  iterations: number;
  ok: boolean;
  message?: string;
}

/**
 * Find the value of `key` for which quantity q equals the target: secant
 * iteration in log space on a fast mesh pair, polished on the final levels.
 * Geometries that become invalid on the way (e.g. touching conductors) are
 * handled by shortening the step.
 */
function searchTarget(
  p: Params,
  key: NumKey,
  target: number,
  qAt: (pp: Params, levels: [number, number], final: boolean) => number,
  onStep?: (x: number, z: number) => void,
  finalLevels: [number, number] = [3, 4],
  tol = 2e-5,
): TargetResult {
  const def = DEF_BY_KEY[key];
  const lo = def.kind === 'len' ? Math.max(def.hardMin, 1e-4) : def.hardMin;
  const hi = def.hardMax;
  const useLog = def.kind === 'len' || def.kind === 'factor' || def.kind === 'er';
  const fwd = (x: number) => (useLog ? Math.log(x) : x);
  const inv = (u: number) => (useLog ? Math.exp(u) : u);
  const evalAt = (x: number, levels: [number, number]): number => {
    let z: number;
    try {
      z = qAt({ ...p, [key]: x } as Params, levels, levels === finalLevels);
    } catch {
      return NaN; // invalid geometry
    }
    onStep?.(x, z);
    return z;
  };
  const coarse: [number, number] = [2, 3];
  let x0 = Math.min(hi, Math.max(lo, p[key] || (lo + hi) / 2));
  let levels = coarse;
  let f0 = evalAt(x0, levels) - target;
  if (!isFinite(f0)) return { value: x0, achieved: NaN, iterations: 0, ok: false, message: tl('Ausgangsgeometrie ungültig') };
  let x1 = Math.min(hi, Math.max(lo, inv(fwd(x0) + (useLog ? 0.1 : (hi - lo) * 0.02))));
  if (x1 === x0) x1 = inv(fwd(x0) - 0.1);
  let f1 = evalAt(x1, levels) - target;
  for (let k = 0; !isFinite(f1) && k < 6; k++) {
    x1 = inv((fwd(x0) + fwd(x1)) / 2);
    f1 = evalAt(x1, levels) - target;
  }
  if (!isFinite(f1)) return { value: x0, achieved: f0 + target, iterations: 0, ok: false, message: tl('Geometrie wird ungültig') };
  const fine = finalLevels[0] > coarse[0];
  let it = 0;
  for (; it < 40; it++) {
    if (Math.abs(f1) < target * tol) {
      if (fine && levels === coarse) {
        levels = finalLevels;
        f1 = evalAt(x1, levels) - target;
        f0 = evalAt(x0, levels) - target;
        if (Math.abs(f1) < target * tol) break;
        continue;
      }
      break;
    }
    const u0 = fwd(x0), u1 = fwd(x1);
    if (f1 === f0) break;
    let u2 = u1 - (f1 * (u1 - u0)) / (f1 - f0);
    // limit step
    const maxStep = useLog ? 1.0 : (hi - lo) * 0.25;
    u2 = Math.max(u1 - maxStep, Math.min(u1 + maxStep, u2));
    let x2 = Math.min(hi, Math.max(lo, inv(u2)));
    if (x2 === x1) {
      return { value: x1, achieved: f1 + target, iterations: it, ok: false, message: tl('Grenze des Parameterbereichs erreicht') };
    }
    let f2 = evalAt(x2, levels) - target;
    // invalid geometry (e.g. conductors touch): back off towards x1
    for (let k = 0; !isFinite(f2) && k < 8; k++) {
      x2 = inv((fwd(x1) + fwd(x2)) / 2);
      f2 = evalAt(x2, levels) - target;
    }
    if (!isFinite(f2)) return { value: x1, achieved: f1 + target, iterations: it, ok: false, message: tl('Ziel liegt außerhalb gültiger Geometrien') };
    x0 = x1; f0 = f1;
    x1 = x2; f1 = f2;
  }
  const ok = Math.abs(f1) < target * 1e-3;
  return { value: x1, achieved: f1 + target, iterations: it, ok, message: ok ? undefined : tl('Ziel nicht exakt erreichbar') };
}

/**
 * Target search. With hatched planes the correction of the unit cell changes
 * slowly with the other parameters: the search runs with it held, then it
 * is renewed where the search ended, until the value stays (the last round
 * with the precise cell). A parameter of the hatch itself solves the cell
 * at every step.
 */
export function solveTarget(
  p: Params,
  key: NumKey,
  q: Quantity,
  target: number,
  onStep?: (x: number, z: number) => void,
  finalLevels: [number, number] = [3, 4],
): TargetResult {
  const qOf = (r: ComputeResult) => quantity(r.best, q);
  if (!hatchSpec(p)) return searchTarget(p, key, target, (pp, lv) => qOf(compute(pp, lv)), onStep, finalLevels);
  // the cell grid follows the hatch in steps: a looser tolerance
  if (HATCH_KEYS.has(key)) return searchTarget(p, key, target, (pp, lv, fin) => qOf(computeHatched(pp, lv, fin ? 'fine' : 'live')), onStep, finalLevels, 3e-4);
  let x = p[key];
  let fine = false;
  let res: TargetResult = { value: x, achieved: NaN, iterations: 0, ok: false };
  for (let round = 0; round < 6; round++) {
    let corr: HatchCorrection;
    try {
      corr = hatchCorrection({ ...p, [key]: x } as Params, fine ? 'fine' : 'live');
    } catch (e) {
      return { ...res, ok: false, message: String((e as Error).message ?? e) };
    }
    const r = searchTarget({ ...p, [key]: x } as Params, key, target, (pp, lv) => qOf(withHatch(compute(pp, lv), corr, 'live')), onStep, finalLevels);
    // the first round with the live cell, then the precise one; the
    // correction changes slowly (about 2 % of the hatch effect per 1 % of
    // the width): held over a step of 0.5 % it is off by about 0.01 %
    const moved = Math.abs(r.value - x) / Math.max(Math.abs(x), 1e-6);
    res = { ...r, iterations: res.iterations + r.iterations };
    x = r.value;
    if (!r.ok && r.message) return res;
    if (fine && moved < 5e-3) return res;
    fine = true;
  }
  return res;
}

export interface Sensitivity {
  key: NumKey;
  base: number;
  /** dZ/dx in quantity units per internal unit */
  dzdx: number;
  zPlus: number;
  zMinus: number;
  step: number;
}

export function sensitivity(p: Params, key: NumKey, q: Quantity, levels: [number, number]): Sensitivity {
  const def = DEF_BY_KEY[key];
  const base = p[key];
  let step: number;
  if (def.kind === 'len') step = Math.max(Math.abs(base) * 0.02, 0.0005);
  else if (def.kind === 'er') step = Math.max(base * 0.01, 0.01);
  else step = Math.max(Math.abs(base) * 0.02, 0.1);
  let xm = base - step, xp = base + step;
  if (xm < def.hardMin) xm = base;
  if (xp > def.hardMax) xp = base;
  // a step may produce an invalid geometry (touching conductors): fall back to
  // a one-sided difference
  // hatched planes: the nominal correction is held, unless the parameter belongs to the hatch
  const corr = hatchSpec(p) && !HATCH_KEYS.has(key) ? nominalCorr(p) : null;
  const at = (x: number): number => {
    try {
      const pp = { ...p, [key]: x } as Params;
      return quantity((corr ? withHatch(compute(pp, levels), corr, 'live') : computeHatched(pp, levels, 'live')).best, q);
    } catch {
      return NaN;
    }
  };
  let zp = at(xp), zm = at(xm);
  if (!isFinite(zp) || !isFinite(zm)) {
    const z0 = at(base);
    if (!isFinite(zp)) (xp = base), (zp = z0);
    if (!isFinite(zm)) (xm = base), (zm = z0);
  }
  const dzdx = xp !== xm && isFinite(zp) && isFinite(zm) ? (zp - zm) / (xp - xm) : 0;
  return { key, base, dzdx, zPlus: zp, zMinus: zm, step };
}
