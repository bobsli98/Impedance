// Impedance of a stretch of trace from what it sees (analyze.ts) and the
// stackup: closed-form formulas, chosen by the references found.
//   above and below  → offset stripline (two dielectrics)
//   one side only    → microstrip on an outer layer; on an inner layer an
//                      embedded microstrip: the dielectric above raises εeff
//                      towards εr (1 − e^(−2·d/h) of the way, d = cover)
//   none             → no impedance (the trace has no return path nearby)
// Pairs: edge-coupled formulas with the gap found, Zdiff = 2·Zodd.
// Etched traces are trapezoids: as wide as drawn at their base (the side they
// were etched on), 2·Δ narrower on the other side. The formulas take an
// equivalent rectangle w − k·Δ (gap + k·Δ, the pitch stays), with k fitted to
// the field solver of the trace tool: k = (0.65 + 0.6·s)·(1 − 0.35·Δ/T), s the
// share of the field on the narrow side (0: the narrow side faces no plane, as
// on a microstrip; ½: a centred stripline; 1: only the narrow side faces a
// plane), T the copper thickness. Over 234 cross-sections (microstrip,
// embedded, stripline, pairs; T 18–70 µm, Δ 12.5 and 25 µm) the change the
// trapezoid makes is met within 0.3 % of Z on average, 1.7 % at most; the
// plain mean width (k = 1) is off by up to 9 %, a rectangle by up to 13 %.
// Solder mask on the outer layers raises εeff (odd-mode εeff for pairs): it
// takes a share g of the field in the air (the air holds (εr − εeff)/(εr − 1)
// of it) and fills it with εr,mask. g = 1 − e^(−x) is fitted to the field
// solver of the trace tool, x = 3.42·(c/(w + 2.16·h))^0.743 with c the mean of
// the coats on substrate and trace; a pair adds 13.9·(c1/(s + 0.18·w))^2.37 for
// the mask in its gap. Over 1152 cross-sections (εr 3.5/4.3, h 75–300 µm, w/h
// 0.5–3, T 18–50 µm, coats 10–35 µm, εr,mask 3.3/4) that meets the change the
// mask makes (up to 11 % of Z alone, 19 % of Zdiff for a pair) within 0.24 %
// and 0.39 % on average, 1.6 % and 2 % at most, for widths and gaps from
// 75 µm. Coplanar copper on the trace's own layer and plane edges are not in
// the number (edges are reported as findings).
// Where the field solver has solved a cross-section (refine.ts), its value
// replaces the formula: Zdiff for a coupled pair, else Z0.

import { coupledMicrostrip, coupledStriplineOffset, microstripHJ, striplineOffset } from '../core/analytic';
import { layerZ, spanDiel, type Stackup } from '../suite/stackup';

export type ZKind = 'ms' | 'ems' | 'sl' | 'none';

/** solder mask on the outer layers (mm): c1 on the substrate (and between the traces of a pair), c2 on the trace; its εr */
export interface Mask {
  c1: number;
  c2: number;
  er: number;
}

/** what fabrication does to the cross-section: the sidewall etch per side (mm), the solder mask on the outer layers */
export interface Process {
  etch: number;
  mask: Mask | null;
}

/** εeff under solder mask (see the header): w the trace width, h the substrate, gap ≥ 0 for the odd mode of a pair */
export function maskEeff(eeff: number, er: number, m: Mask, w: number, h: number, gap = -1): number {
  if (!(er > 1) || !(w > 0) || !(h > 0)) return eeff;
  const air = Math.min(1, Math.max(0, (er - eeff) / (er - 1)));
  const c = (m.c1 + m.c2) / 2;
  let x = 3.421 * Math.pow(c / (w + 2.163 * h), 0.743);
  if (gap >= 0) x = 13.877 * Math.pow(m.c1 / (gap + 0.177 * w), 2.372) + 3.991 * Math.pow(c / (w + 2.163 * h), 0.743);
  return eeff + air * (m.er - 1) * (1 - Math.exp(-x));
}

/** a bare etch is a process without mask */
export const toProcess = (p: Process | number | undefined): Process => (typeof p === 'number' ? { etch: p, mask: null } : (p ?? { etch: 0, mask: null }));

export interface ZVal {
  /** single-ended impedance (Ω), NaN without a reference */
  z: number;
  /** differential impedance when coupled to the partner, else NaN */
  zd: number;
  kind: ZKind;
  /** distance from the trace to the reference above / below (mm), NaN if none */
  hA: number;
  hB: number;
  /** effective permittivity of the single trace (from the formulas): its delay is √εeff / c per mm */
  eeff: number;
}

/** equivalent width of a trapezoid: w − k·Δ; s share of the field on its narrow side, q = Δ/T */
export const trapK = (s: number, q: number): number => (0.65 + 0.6 * s) * (1 - 0.35 * Math.min(q, 1.5));

/** the key of a cross-section: layer, width, references, pair spacing and the partner's width */
export const zKey = (L: number, w: number, refA: number, refB: number, gap: number, pw: number): string => `${L}|${w}|${refA}|${refB}|${gap}|${pw}`;

export class ZModel {
  private cache = new Map<string, ZVal>();
  private z;
  /** the sidewall etch Δ per side (mm), 0 for rectangular traces */
  readonly etch: number;
  readonly mask: Mask | null;
  /**
   * @param proc the sidewall etch Δ per side (mm, 0 for rectangular traces) and the solder mask, or the etch alone
   * @param exact field-solver values by cross-section (zKey): Zdiff for a pair (gap ≥ 0, partner width > 0), else Z0
   */
  constructor(
    readonly stack: Stackup,
    proc: Process | number = 0,
    readonly exact: ReadonlyMap<string, number> = new Map(),
  ) {
    this.z = layerZ(stack);
    const p = toProcess(proc);
    this.etch = p.etch;
    this.mask = p.mask && p.mask.c1 + p.mask.c2 > 0 && p.mask.er >= 1 ? p.mask : null;
  }

  /** the value of this cross-section comes from the field solver */
  solved(L: number, w: number, refA: number, refB: number, gap: number, pw: number): boolean {
    return isFinite(this.exact.get(zKey(L, w, refA, refB, gap, pw)) ?? NaN);
  }

  /** the side the trace was etched on (its wide side) faces the layers below (higher index) */
  private baseBelow(L: number): boolean {
    const s = this.stack, n = s.cu.length;
    if (L === 0) return true;
    if (L === n - 1) return false;
    // inner layers: the copper of a core (as the stackup link of the trace tool decides it)
    return s.diel[L].type === 'core' || s.diel[L - 1].type !== 'core';
  }

  get(L: number, w: number, refA: number, refB: number, gap: number, pw: number): ZVal {
    const key = zKey(L, w, refA, refB, gap, pw);
    let v = this.cache.get(key);
    if (!v) {
      v = this.calc(L, w, refA, refB, gap, pw);
      const e = this.exact.get(key);
      if (e !== undefined && isFinite(e) && v.kind !== 'none') v = gap >= 0 && pw > 0 ? { ...v, zd: e } : { ...v, z: e };
      this.cache.set(key, v);
    }
    return v;
  }

  private calc(L: number, w: number, refA: number, refB: number, gap: number, pw: number): ZVal {
    const s = this.stack;
    const n = s.cu.length;
    if (L < 0 || L >= n) return { z: NaN, zd: NaN, kind: 'none', hA: NaN, hB: NaN, eeff: NaN };
    const t = s.cu[L].t;
    const above = refA >= 0 && refA < L ? spanDiel(s, refA, L) : null;
    const below = refB > L && refB < n ? spanDiel(s, L, refB) : null;
    if (!above && !below) return { z: NaN, zd: NaN, kind: 'none', hA: NaN, hB: NaN, eeff: NaN };
    // the trapezoid as its equivalent rectangle
    let ww = gap >= 0 && pw > 0 ? (w + pw) / 2 : w;
    if (this.etch > 0 && t > 0) {
      const d = Math.min(this.etch, 0.49 * w);
      const bb = this.baseBelow(L);
      const hBase = (bb ? below : above)?.h ?? Infinity, hNarrow = (bb ? above : below)?.h ?? Infinity;
      const share = hNarrow === Infinity ? 0 : hBase === Infinity ? 1 : hBase / (hBase + hNarrow);
      const k = trapK(share, d / t) * d;
      w -= k;
      ww -= k;
      if (gap >= 0) gap += k;
    }
    const pos = (h: number) => Math.max(h, 0.001);
    if (above && below) {
      let z = striplineOffset(w, t, pos(above.h), above.er, pos(below.h), below.er).z0;
      let zd = gap >= 0 ? 2 * coupledStriplineOffset(ww, gap, t, pos(above.h), above.er, pos(below.h), below.er).zodd : NaN;
      // a second plane can only lower the impedance: where the stripline formula, far off
      // centre, gives more than the embedded microstrip over the nearer plane, that one holds
      const near = above.h <= below.h ? above : below;
      const e = this.single(w, t, pos(near.h), near.er, near === above ? below.h : above.h, gap, ww);
      // the field lies mostly towards the nearer plane
      let eeff = (above.er * below.h + below.er * above.h) / Math.max(above.h + below.h, 1e-9);
      if (e.z < z) eeff = e.eeff;
      z = Math.min(z, e.z);
      if (gap >= 0) zd = Math.min(zd, e.zd);
      return { z, zd, kind: 'sl', hA: above.h, hB: below.h, eeff };
    }
    const one = above ?? below;
    if (!one) return { z: NaN, zd: NaN, kind: 'none', hA: NaN, hB: NaN, eeff: NaN };
    // dielectric on the far side of the trace, up to the board surface
    const cover = above ? this.z.H - this.z.cuBot[L] : this.z.cuTop[L];
    const { z, zd, eeff } = this.single(w, t, pos(one.h), one.er, cover, gap, ww);
    return { z, zd, kind: cover < 1e-6 ? 'ms' : 'ems', hA: above ? above.h : NaN, hB: below ? below.h : NaN, eeff };
  }

  /** a microstrip at height h over its plane, under a dielectric cover of thickness `cover` (0: open) */
  private single(w: number, t: number, h: number, er: number, cover: number, gap: number, ww: number): { z: number; zd: number; eeff: number } {
    const outer = cover < 1e-6;
    const ms = microstripHJ(w, h, t, er);
    let z = ms.z0, zd = NaN, eeff = ms.eeff;
    if (outer && this.mask) {
      eeff = maskEeff(ms.eeff, er, this.mask, w, h);
      z *= Math.sqrt(ms.eeff / eeff);
    }
    if (!outer) {
      const air = microstripHJ(w, h, t, 1).z0;
      eeff = blend(ms.eeff, er, cover, h);
      z = air / Math.sqrt(eeff);
    }
    if (gap >= 0) {
      const m = coupledMicrostrip(ww, gap, h, t, er);
      if (outer) zd = 2 * m.zodd * (this.mask ? Math.sqrt(m.eeffOdd / maskEeff(m.eeffOdd, er, this.mask, ww, h, gap)) : 1);
      else zd = (2 * coupledMicrostrip(ww, gap, h, t, 1).zodd) / Math.sqrt(blend(m.eeffOdd, er, cover, h));
    }
    return { z, zd, eeff };
  }
}

/** εeff of a microstrip covered by dielectric of thickness d: from the open value towards εr */
const blend = (eeff: number, er: number, d: number, h: number) => eeff + (er - eeff) * (1 - Math.exp((-2 * d) / h));
