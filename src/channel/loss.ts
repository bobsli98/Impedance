// Conductor losses of a trace from the 2D field solver, with Wheeler's
// incremental inductance rule: the resistance per length is
//   R = Rs/μ0 · ∂L/∂n,
// where ∂L/∂n is the change of the (external) inductance when every
// conductor surface – trace and reference planes – recedes into the metal.
// The solver gives L from the vacuum capacitance; ∂L/∂n is a central
// difference of two receded structures. Skin depth, surface resistance and
// roughness are applied per frequency in the channel model.

import type { Params, Structure } from '../core/types';
import { buildStructure } from '../core/structure';
import { planTasks, runTask } from '../core/solve';
import { combineResults } from '../core/compute';
import type { HatchLoss } from '../core/hatch';
import { tl } from '../i18n';

export const MU0 = 4e-7 * Math.PI;
/** copper (S/m) */
export const SIGMA_CU = 5.8e7;
const C = 299792458;

/**
 * The structure in vacuum with every conductor surface moved by d (mm) into
 * the metal (d < 0: out of it). The lower plane recedes by shifting
 * everything above it up by d. With planesOnly the traces keep their size.
 */
export function recede(st: Structure, d: number, planesOnly = false): Structure {
  const traces = st.traces.map((tr) => {
    if (planesOnly) return { ...tr, yb: tr.yb + d };
    const t = Math.max(0, tr.t - 2 * d);
    return {
      ...tr,
      // plane shift, plus the bottom face moving up (a sheet without thickness only moves with the plane)
      yb: tr.yb + d + (tr.t > 0 ? d : 0),
      t,
      wb: Math.max(1e-6, tr.wb - 2 * d),
      wt: Math.max(1e-6, tr.wt - 2 * d),
    };
  });
  const lastY = st.layers.length ? st.layers[st.layers.length - 1].y1 : 0;
  const topGround = st.topGround !== null ? st.topGround + 2 * d : null;
  const top = topGround ?? lastY + d;
  return {
    ...st,
    layers: [{ y0: 0, y1: top, er: 1, name: tl('Vakuum') }],
    traces,
    mask: null,
    topGround,
  };
}

/** inductance per length (H/m): of the line, and per line in the odd mode of a pair */
function inductance(st: Structure, levels: number[]): { se: number; odd?: number } {
  const res = planTasks(st, levels, false).map((t) => runTask(st, t));
  const r = combineResults(st, levels, res, 0).best;
  return { se: (r.z0 * Math.sqrt(r.eeff)) / C, odd: r.zodd !== undefined ? (r.zodd * Math.sqrt(r.eeffOdd ?? 1)) / C : undefined };
}

export interface CondModel {
  /** ∂L/∂n (H/m per m) of the line, or per line in the odd mode of a pair */
  dLdn: number;
  dLdnOdd?: number;
  /** cross-section of one trace (mm²), for the DC resistance */
  area: number;
}

/** how far the surfaces are moved for the difference (mm) */
export function recedeStep(st: Structure): number {
  const dims = st.traces.flatMap((tr) => [tr.wb, tr.wt, ...(tr.t > 0 ? [tr.t] : [])]);
  return Math.min(0.002, Math.max(0.0002, 0.03 * Math.min(...dims, st.minDim)));
}

/**
 * With hatched planes (the loss ratios of the unit cell) the planes' share
 * of ∂L/∂n – from receding the planes alone – and the traces' share are
 * scaled apart: the return current crowds onto the bars.
 */
export function condModel(p: Params, levels: number[], hatch?: HatchLoss): CondModel {
  const st = buildStructure(p);
  const d = recedeStep(st);
  const a = inductance(recede(st, -d), levels);
  const b = inductance(recede(st, d), levels);
  const k = 1 / (2 * d * 1e-3);
  const tr = st.traces[0];
  let dLdn = (b.se - a.se) * k;
  let dLdnOdd = a.odd !== undefined && b.odd !== undefined ? (b.odd - a.odd) * k : undefined;
  if (hatch) {
    const ap = inductance(recede(st, -d, true), levels);
    const bp = inductance(recede(st, d, true), levels);
    const plane = (bp.se - ap.se) * k;
    dLdn = (dLdn - plane) * hatch.traceSe + plane * hatch.planeSe;
    if (dLdnOdd !== undefined && ap.odd !== undefined && bp.odd !== undefined) {
      const planeOdd = (bp.odd - ap.odd) * k;
      dLdnOdd = (dLdnOdd - planeOdd) * (hatch.traceOdd ?? hatch.traceSe) + planeOdd * (hatch.planeOdd ?? hatch.planeSe);
    }
  }
  return { dLdn, dLdnOdd, area: (tr.t * (tr.wb + tr.wt)) / 2 };
}

/** skin depth (m) */
export const skinDepth = (fHz: number, sigma: number): number => 1 / Math.sqrt(Math.PI * fHz * MU0 * sigma);

/** roughness factor of the surface resistance (Groiss): 1 for smooth copper, up to 2 */
export const roughness = (fHz: number, sigma: number, rqUm: number): number =>
  rqUm > 0 && fHz > 0 ? 1 + Math.exp(-Math.pow(skinDepth(fHz, sigma) / (2 * rqUm * 1e-6), 1.6)) : 1;

/**
 * Series impedance per length from the conductors (Ω/m) at f: the DC
 * resistance blended with the skin-effect resistance, whose internal
 * reactance is as large as it is.
 */
export function condZ(fHz: number, dLdn: number, areaMm2: number, sigma: number, rqUm: number): [number, number] {
  const rdc = areaMm2 > 0 ? 1 / (sigma * areaMm2 * 1e-6) : Infinity;
  if (!(fHz > 0)) return [isFinite(rdc) ? rdc : 0, 0];
  const rs = Math.sqrt((Math.PI * fHz * MU0) / sigma);
  const rac = (rs / MU0) * dLdn * roughness(fHz, sigma, rqUm);
  const r = isFinite(rdc) ? Math.sqrt(rdc * rdc + rac * rac) : rac;
  return [r, rac];
}
