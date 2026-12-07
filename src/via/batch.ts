// Target search: adjust one geometry value until the via impedance matches.

import type { Stackup } from '../suite/stackup';
import { computeVia } from './compute';
import type { ViaParams } from './types';
import { tl } from '../i18n';

export type ViaTargetKey = 'antipad' | 'pad' | 'gndDist' | 'drill' | 'pitch';

export const TARGET_KEYS: { key: ViaTargetKey; label: string; diffOnly?: boolean }[] = [
  { key: 'antipad', label: 'Antipad' },
  { key: 'pad', label: 'Pad' },
  { key: 'gndDist', label: tl('Abstand Masse-Vias') },
  { key: 'drill', label: tl('Bohrung') },
  { key: 'pitch', label: 'Pitch', diffOnly: true },
];

/** Admissible range of a target variable (diameters / distances in mm). */
export function targetBounds(p: ViaParams, key: ViaTargetKey): [number, number] {
  const gndClear = p.gnd > 0 ? 2 * (p.gndDist - p.gndDrill / 2) : Infinity;
  switch (key) {
    case 'antipad': {
      let hi = gndClear * 0.99;
      if (p.diff && p.antipadShape === 'round') hi = Math.min(hi, p.pitch * 0.99);
      if (!isFinite(hi)) hi = Math.max(p.antipad * 4, 4);
      return [Math.max(p.drill, p.nfp || p.kind === 'micro' ? p.pad : 0) * 1.04, hi];
    }
    case 'pad': {
      let hi = Math.min(p.antipad * 0.97, gndClear * 0.97);
      if (p.diff) hi = Math.min(hi, p.pitch * 0.97);
      return [p.drill * 1.05, hi];
    }
    case 'gndDist':
      return [Math.max(p.antipad, p.pad) / 2 + p.gndDrill / 2 + 0.005, Math.max(4, p.gndDist * 3)];
    case 'drill':
      return [0.05, Math.min(p.pad, p.antipad) * 0.95];
    case 'pitch':
      return [Math.max(p.pad, p.antipadShape === 'round' ? p.antipad : 0) * 1.02, Math.max(4, p.pitch * 3)];
  }
}

export interface ViaTargetResult {
  ok: boolean;
  value: number;
  z: number;
  message?: string;
}

/**
 * Bracketing search on a log scale (Illinois variant of regula falsi): first
 * on the coarse live mesh, then refined on the given levels.
 */
export function solveViaTarget(
  stack: Stackup,
  p: ViaParams,
  key: ViaTargetKey,
  target: number,
  levels: number[],
  onStep: (x: number, z: number) => void = () => {},
): ViaTargetResult {
  let [lo, hi] = targetBounds(p, key);
  if (!(hi > lo)) return { ok: false, value: p[key], z: NaN, message: tl('Kein zulässiger Bereich für diesen Parameter') };
  const evalZ = (x: number, lv: number[]): number => {
    try {
      return computeVia(stack, { ...p, [key]: x }, lv).zvia;
    } catch {
      return NaN;
    }
  };
  const coarse = [1, 2];
  // shrink the ends until the geometry is valid
  let zlo = evalZ(lo, coarse), zhi = evalZ(hi, coarse);
  for (let i = 0; i < 8 && !isFinite(zlo); i++) (lo *= 1.08), (zlo = evalZ(lo, coarse));
  for (let i = 0; i < 8 && !isFinite(zhi); i++) (hi /= 1.08), (zhi = evalZ(hi, coarse));
  if (!isFinite(zlo) || !isFinite(zhi)) return { ok: false, value: p[key], z: NaN, message: tl('Geometrie im Suchbereich ungültig') };
  onStep(lo, zlo);
  onStep(hi, zhi);
  const fl = zlo - target, fh = zhi - target;
  if (fl * fh > 0) {
    const closer = Math.abs(fl) < Math.abs(fh) ? lo : hi;
    const zc = Math.abs(fl) < Math.abs(fh) ? zlo : zhi;
    return {
      ok: false,
      value: closer,
      z: zc,
      message: tl`Ziel nicht erreichbar: Bereich ${zlo.toFixed(1)}–${zhi.toFixed(1)} Ω`,
    };
  }
  const solve = (a: number, b: number, fa: number, fb: number, lv: number[], tol: number) => {
    let la = Math.log(a), lb = Math.log(b);
    let side = 0;
    let x = a, z = fa + target;
    for (let it = 0; it < 30; it++) {
      const lx = (la * fb - lb * fa) / (fb - fa);
      x = Math.exp(lx);
      z = evalZ(x, lv);
      if (!isFinite(z)) {
        x = Math.exp((la + lb) / 2);
        z = evalZ(x, lv);
        if (!isFinite(z)) break;
      }
      onStep(x, z);
      const fx = z - target;
      if (Math.abs(fx) < tol * target || Math.abs(lb - la) < 1e-6) break;
      if (fx * fb < 0) {
        la = lb;
        fa = fb;
        lb = lx;
        fb = fx;
        side = 0;
      } else {
        lb = lx;
        fb = fx;
        if (side === 1) fa /= 2;
        side = 1;
      }
    }
    return { x, z };
  };
  const c = solve(lo, hi, fl, fh, coarse, 1e-3);
  // refine on the requested mesh with a narrow bracket around the coarse answer
  let a = c.x * 0.97, b = c.x * 1.03;
  a = Math.max(a, lo);
  b = Math.min(b, hi);
  const za = evalZ(a, levels), zb = evalZ(b, levels);
  if (isFinite(za) && isFinite(zb) && (za - target) * (zb - target) <= 0) {
    const f = solve(a, b, za - target, zb - target, levels, 2e-4);
    return { ok: true, value: f.x, z: f.z };
  }
  const z = evalZ(c.x, levels);
  return { ok: isFinite(z), value: c.x, z };
}
