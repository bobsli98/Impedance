// The smallest spacing at which the crosstalk stays within a limit. Each
// round solves several spacings at once (worker pool); the crossing is
// interpolated in log(crosstalk), which is nearly linear in the spacing.

import { analyse, type XFigures } from './mtl';
import type { XParams } from './types';
import type { XPoint } from './client';
import { tl } from '../i18n';

export type XMetric = 'next' | 'fext' | 'max';

export function metricOf(f: Pick<XFigures, 'next' | 'fext'>, m: XMetric): number {
  return m === 'next' ? f.next : m === 'fext' ? f.fext : Math.max(f.next, f.fext);
}

export type SpacingKey = 'gap' | 'offset' | 'hs';
/** what is searched between layers: the lateral offset X or the dielectric Hₛ between them */
export type StackedSpacing = 'offset' | 'hs';

/** the spacing that is searched: D on one layer; between layers the lateral offset X or the layer distance Hₛ */
export const spacingKey = (p: Pick<XParams, 'topology'>, stacked: StackedSpacing = 'offset'): SpacingKey => (p.topology === 'broadside' ? stacked : 'gap');

export interface SpacingResult {
  value: number;
  /** crosstalk at that spacing (fraction) */
  achieved: number;
  ok: boolean;
  message?: string;
}

type Solve = (p: XParams, levels: number[]) => Promise<XPoint>;

export async function findSpacing(
  p: XParams,
  metric: XMetric,
  limit: number,
  solve: Solve,
  levels: { coarse: number[]; fine: number[] },
  onStep: (x: number, v: number) => void,
  key: SpacingKey = spacingKey(p),
): Promise<SpacingResult> {
  // the offset from zero on a linear scale, the distances D and Hₛ on a log scale
  const lin = key === 'offset';
  const known: { x: number; v: number; fine: boolean }[] = [];
  const at = async (x: number, fine: boolean): Promise<number> => {
    const q = { ...p, [key]: x };
    const r = await solve(q, fine ? levels.fine : levels.coarse);
    if (!r.ok) {
      if (r.error === 'abgebrochen') throw new Error('');
      return NaN;
    }
    const v = metricOf(analyse(r.C, r.Cv, r.layout, q).fig, metric);
    known.push({ x, v, fine });
    onStep(x, v);
    return v;
  };
  const round = (xs: number[], fine = false) => Promise.all(xs.map((x) => at(x, fine)));
  const u = (x: number) => (lin ? x : Math.log(x));
  const ux = (v: number) => (lin ? v : Math.exp(v));
  /**
   * The last point above the limit and the next one: beyond it the crosstalk
   * stays within the limit (it need not fall monotonically, e.g. with a guard).
   */
  const bracket = (fine: boolean) => {
    const pts = known.filter((k) => k.fine === fine && isFinite(k.v)).sort((a, b) => a.x - b.x);
    let last = -1;
    pts.forEach((k, i) => k.v > limit && (last = i));
    return last >= 0 && last < pts.length - 1 ? { a: pts[last], b: pts[last + 1] } : null;
  };
  const cross = (a: { x: number; v: number }, b: { x: number; v: number }) => {
    const la = Math.log(a.v), lb = Math.log(Math.max(b.v, 1e-12));
    const t = lb === la ? 0.5 : (Math.log(limit) - la) / (lb - la);
    return ux(u(a.x) + Math.min(1, Math.max(0, t)) * (u(b.x) - u(a.x)));
  };

  // round 1: a coarse grid around the present spacing
  const x0 = lin ? Math.abs(p.offset) : key === 'hs' ? p.hs : p.gap;
  const step = lin ? Math.max(p.w, p.hs, 0.05) : 0;
  let grid = lin ? [0, 0.5, 1, 2, 4, 8].map((k) => x0 + k * step) : [0.25, 0.5, 1, 2, 4, 8].map((k) => k * x0);
  await round(grid);
  let br = bracket(false);
  if (!br) {
    const ok = known.filter((k) => isFinite(k.v));
    if (ok.length && ok.every((k) => k.v <= limit)) {
      // within the limit everywhere: look closer
      grid = lin ? [] : [x0 / 16, x0 / 8];
      if (grid.length) await round(grid);
      br = bracket(false);
      if (!br) {
        const best = known.filter((k) => isFinite(k.v) && k.v <= limit).sort((a, b) => a.x - b.x)[0];
        return { value: best.x, achieved: best.v, ok: true, message: tl('Der Grenzwert ist schon beim kleinsten geprüften Abstand eingehalten') };
      }
    } else {
      grid = lin ? [16, 32, 64].map((k) => x0 + k * step) : [16, 32, 64].map((k) => k * x0);
      await round(grid);
      br = bracket(false);
      if (!br) {
        const last = known.filter((k) => isFinite(k.v)).sort((a, b) => b.x - a.x)[0];
        return {
          value: last?.x ?? x0,
          achieved: last?.v ?? NaN,
          ok: false,
          message: tl`Grenzwert mit ${key === 'hs' ? tl('dem Lagenabstand') : key === 'offset' ? tl('dem Versatz') : tl('dem Abstand')} allein nicht erreichbar – Länge, Anstiegszeit oder Lagenaufbau ändern`,
        };
      }
    }
  }
  // round 2: three spacings around the interpolated crossing
  {
    const xc = cross(br.a, br.b);
    const d = (u(br.b.x) - u(br.a.x)) / 5;
    await round([ux(u(xc) - d), xc, ux(u(xc) + d)].filter((x) => x > br!.a.x && x < br!.b.x));
    br = bracket(false) ?? br;
  }
  // round 3: on the final mesh, close around the crossing
  const xc = cross(br.a, br.b);
  const h = lin ? Math.max(0.003, xc * 0.03) : xc * 0.03;
  const xs = [Math.max(lin ? 0 : 1e-4, xc - h), xc + h];
  const [va, vb] = await round(xs, true);
  let x = xc, v = NaN;
  if (isFinite(va) && isFinite(vb) && va > 0 && vb > 0) {
    x = cross({ x: xs[0], v: va }, { x: xs[1], v: vb });
    // extrapolate when the crossing lies outside the small window
    const la = Math.log(va), lb = Math.log(vb);
    const t = (Math.log(limit) - la) / (lb - la);
    if (t < 0 || t > 1) x = ux(u(xs[0]) + t * (u(xs[1]) - u(xs[0])));
    v = Math.exp(la + ((u(x) - u(xs[0])) / (u(xs[1]) - u(xs[0]))) * (lb - la));
  }
  // round up to a micrometre, on the safe side
  x = Math.ceil(x * 1000 - 1e-9) / 1000;
  return { value: x, achieved: v, ok: isFinite(v) && Math.abs(v - limit) / limit < 0.05 };
}
