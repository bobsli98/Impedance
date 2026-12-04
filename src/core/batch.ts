// Batch computations: sweeps, target search, sensitivities.
import type { Params } from './types';
import type { NumKey } from '../app/paramDefs';
import { DEF_BY_KEY } from '../app/paramDefs';
import { compute, quantity, type Quantity } from './compute';
import { estimate } from './analytic';

export interface SweepPoint {
  x: number;
  y: Partial<Record<Quantity, number>>;
  formula?: number;
  error?: string;
}

export function sweepPoint(p: Params, key: NumKey, x: number, levels: [number, number], q: Quantity): SweepPoint {
  const pp = { ...p, [key]: x } as Params;
  try {
    const r = compute(pp, levels);
    const y: SweepPoint['y'] = {};
    for (const k of ['z0', 'zdiff', 'zcomm', 'zodd', 'zeven', 'eeff'] as Quantity[]) {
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

/** Find value of `key` such that quantity q equals target. */
export function solveTarget(
  p: Params,
  key: NumKey,
  q: Quantity,
  target: number,
  onStep?: (x: number, z: number) => void,
): TargetResult {
  const def = DEF_BY_KEY[key];
  const lo = def.kind === 'len' ? Math.max(def.hardMin, 1e-4) : def.hardMin;
  const hi = def.hardMax;
  const useLog = def.kind === 'len' || def.kind === 'factor' || def.kind === 'er';
  const fwd = (x: number) => (useLog ? Math.log(x) : x);
  const inv = (u: number) => (useLog ? Math.exp(u) : u);
  const evalAt = (x: number, levels: [number, number]) => {
    const z = quantity(compute({ ...p, [key]: x } as Params, levels).best, q);
    onStep?.(x, z);
    return z;
  };
  let x0 = Math.min(hi, Math.max(lo, p[key] || (lo + hi) / 2));
  let levels: [number, number] = [2, 3];
  let f0 = evalAt(x0, levels) - target;
  let x1 = Math.min(hi, Math.max(lo, inv(fwd(x0) + (useLog ? 0.1 : (hi - lo) * 0.02))));
  if (x1 === x0) x1 = inv(fwd(x0) - 0.1);
  let f1 = evalAt(x1, levels) - target;
  let it = 0;
  for (; it < 40; it++) {
    if (Math.abs(f1) < target * 2e-5) {
      if (levels[0] === 2) {
        levels = [3, 4];
        f1 = evalAt(x1, levels) - target;
        f0 = evalAt(x0, levels) - target;
        if (Math.abs(f1) < target * 2e-5) break;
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
      return { value: x1, achieved: f1 + target, iterations: it, ok: false, message: 'Grenze des Parameterbereichs erreicht' };
    }
    x0 = x1; f0 = f1;
    x1 = x2; f1 = evalAt(x1, levels) - target;
    void x2;
  }
  const ok = Math.abs(f1) < target * 1e-3;
  return { value: x1, achieved: f1 + target, iterations: it, ok, message: ok ? undefined : 'Ziel nicht exakt erreichbar' };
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
  const zp = quantity(compute({ ...p, [key]: xp } as Params, levels).best, q);
  const zm = quantity(compute({ ...p, [key]: xm } as Params, levels).best, q);
  return { key, base, dzdx: (zp - zm) / (xp - xm), zPlus: zp, zMinus: zm, step };
}
