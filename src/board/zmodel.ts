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
// 75 µm. Ground copper beside the trace on its own layer (found by analyze.ts,
// the gap measured on the drawn outlines) adds capacitance: each strip ΔC0 in
// vacuum and a·ΔC0 in the dielectric (cpwD0, cpwShare, cpwApply below; ΔC0
// from the slot capacitance K(k)/K(k′), k² = w/(w + g), damped with g/h). The
// constants are fitted to the field solver over 3336 values from 1668
// cross-sections (microstrip with and without mask, embedded, stripline,
// pairs; h 0.1–1.53 mm, g/h 0.05–3, w/h 0.08–3): Z within 0.35 % on average,
// 6.8 % at most (0.12 mm traces on 1.5 mm with gaps below 0.1·h). Plane edges
// are not in the number (they are reported as findings).
// Where the field solver has solved a cross-section (refine.ts), its value
// replaces the formula: Zdiff for a coupled pair, else Z0.

import { coupledMicrostrip, coupledStriplineOffset, ellipK, microstripHJ, striplineOffset } from '../core/analytic';
import { layerZ, spanDiel, type Stackup } from '../suite/stackup';
import { SIDE_WIDE } from './analyze';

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

/**
 * Coplanar ground beside a stretch (copper of a plane net on its own layer):
 * the nearer gap g, the other g2 (Infinity: on one side only), the narrower
 * strip's width wg (mm, SIDE_WIDE and more: wide). For a pair the gaps are
 * those of its two outer sides.
 */
export interface Cpw {
  g: number;
  g2: number;
  wg: number;
}

/** the key of a cross-section: layer, width, references, pair spacing, the partner's width, coplanar ground */
export const zKey = (L: number, w: number, refA: number, refB: number, gap: number, pw: number, cp: Cpw | null = null): string =>
  `${L}|${w}|${refA}|${refB}|${gap}|${pw}` + (cp ? `|${cp.g}|${cp.g2}|${cp.wg}` : '');

/** how near a solved cross-section must be to scale the formula of another: in u of the grid of ZModel.coplanar (12 of its steps), gaps and strip summed */
const RATIO_REACH = 0.5;

/** ground beside the trace farther than this many heights over its nearest plane changes Z by less than about 1 %: not counted */
export const CPW_REACH = 3;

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
  solved(L: number, w: number, refA: number, refB: number, gap: number, pw: number, cp: Cpw | null = null): boolean {
    return isFinite(this.exact.get(zKey(L, w, refA, refB, gap, pw, cp)) ?? NaN);
  }

  /** where the value comes from: the field solver, the formula scaled to a solved neighbour (coplanar ground), the formula */
  source(L: number, w: number, refA: number, refB: number, gap: number, pw: number, cp: Cpw | null = null): 'solver' | 'scaled' | 'formula' {
    if (this.solved(L, w, refA, refB, gap, pw, cp)) return 'solver';
    return cp && this.ratioOf(zKey(L, w, refA, refB, gap, pw), cp) !== 1 ? 'scaled' : 'formula';
  }

  /** distance to the nearest reference plane (mm), NaN without one */
  hNear(L: number, refA: number, refB: number): number {
    const s = this.stack, n = s.cu.length;
    if (L < 0 || L >= n) return NaN;
    const a = refA >= 0 && refA < L ? spanDiel(s, refA, L).h : Infinity;
    const b = refB > L && refB < n ? spanDiel(s, L, refB).h : Infinity;
    const h = Math.min(a, b);
    return isFinite(h) ? h : NaN;
  }

  /**
   * The coplanar ground that counts, from the ground copper found beside the
   * stretch (gaps and widths of the sides that have some): the sides within
   * CPW_REACH heights of the nearest plane; null for none.
   */
  coplanar(L: number, refA: number, refB: number, sides: { g: number; wg: number }[]): Cpw | null {
    const h = this.hNear(L, refA, refB);
    if (!(h > 0)) return null;
    const near = sides.filter((x) => x.g > 0 && x.g <= CPW_REACH * h).sort((a, b) => a.g - b.g);
    if (!near.length) return null;
    // beyond about 1.5 heights a strip is as good as an endless pour: one key for all of them
    const wg = Math.min(...near.map((x) => x.wg));
    // in steps that move Z by well under 1 % (4 % of the gap close by, wider where the strip matters less), so that
    // a trace along a wandering edge is not a new cross-section for the field solver at every bend
    const q = (x: number) => Math.round(gridH(x / h) * h * 1e4) / 1e4;
    return { g: q(near[0].g), g2: near[1] ? q(near[1].g) : Infinity, wg: wg >= Math.min(1.5 * h, SIDE_WIDE) ? SIDE_WIDE : q(wg) };
  }

  /** the side the trace was etched on (its wide side) faces the layers below (higher index) */
  private baseBelow(L: number): boolean {
    const s = this.stack, n = s.cu.length;
    if (L === 0) return true;
    if (L === n - 1) return false;
    // inner layers: the copper of a core (as the stackup link of the trace tool decides it)
    return s.diel[L].type === 'core' || s.diel[L - 1].type !== 'core';
  }

  get(L: number, w: number, refA: number, refB: number, gap: number, pw: number, cp: Cpw | null = null): ZVal {
    const key = zKey(L, w, refA, refB, gap, pw, cp);
    let v = this.cache.get(key);
    if (!v) {
      v = this.formula(L, w, refA, refB, gap, pw, cp);
      const e = this.exact.get(key);
      const pair = gap >= 0 && pw > 0;
      if (v.kind === 'none') {
        // no reference: nothing to replace
      } else if (e !== undefined && isFinite(e)) v = pair ? { ...v, zd: e } : { ...v, z: e };
      else if (cp) {
        const r = this.ratioOf(zKey(L, w, refA, refB, gap, pw), cp);
        if (r !== 1) v = pair ? { ...v, zd: v.zd * r } : { ...v, z: v.z * r };
      }
      this.cache.set(key, v);
    }
    return v;
  }

  private formula(L: number, w: number, refA: number, refB: number, gap: number, pw: number, cp: Cpw | null): ZVal {
    const v = this.calc(L, w, refA, refB, gap, pw);
    return cp && v.kind !== 'none' ? this.coplanarZ(v, L, w, refA, refB, gap, pw, cp) : v;
  }

  private ratios: Map<string, { u: [number, number, number]; r: number }[]> | null = null;

  /**
   * Solver ÷ formula of a solved cross-section with nearly the same coplanar
   * ground (gaps and strip within a few steps of the grid of `coplanar`) and
   * the same trace, references and pair (the key without the ground); 1 for
   * none. The field solver takes only the stretches along ground of some
   * length (see cutsOf): a short one between them keeps the formula, scaled
   * with this so that it does not step against its solved neighbour. Farther
   * off the formula's error is another one: the formula stays.
   */
  private ratioOf(base: string, cp: Cpw): number {
    // in u = ln(x/(1 + x)) of the heights over the plane, the grid's measure: 0 for no ground (or a wide strip)
    const uOf = (L: number, refA: number, refB: number, c: Cpw): [number, number, number] => {
      const h = this.hNear(L, refA, refB);
      const u = (x: number) => (isFinite(x) ? Math.log(x / h / (1 + x / h)) : 0);
      return [u(c.g), u(c.g2), c.wg >= SIDE_WIDE ? 0 : u(c.wg)];
    };
    if (!this.ratios) {
      this.ratios = new Map();
      for (const [k, e] of this.exact) {
        const n = k.split('|').map(Number);
        if (n.length !== 9 || !(e > 0)) continue;
        const c = { g: n[6], g2: n[7], wg: n[8] };
        const v = this.formula(n[0], n[1], n[2], n[3], n[4], n[5], c);
        const r = e / (n[4] >= 0 && n[5] > 0 ? v.zd : v.z);
        // a solver value far off the formula is not one to spread
        if (v.kind === 'none' || !(r > 0.8 && r < 1.25)) continue;
        const b = k.split('|').slice(0, 6).join('|');
        const xs = this.ratios.get(b) ?? [];
        xs.push({ u: uOf(n[0], n[2], n[3], c), r });
        this.ratios.set(b, xs);
      }
    }
    const xs = this.ratios.get(base);
    if (!xs) return 1;
    const n = base.split('|').map(Number);
    const u = uOf(n[0], n[2], n[3], cp);
    let best = 1, d = RATIO_REACH;
    for (const x of xs) {
      const dd = Math.abs(x.u[0] - u[0]) + Math.abs(x.u[1] - u[1]) + Math.abs(x.u[2] - u[2]);
      if (dd <= d) (d = dd), (best = x.r);
    }
    return best;
  }

  /** the formula's value with coplanar ground beside the trace (fitted to the field solver, see the header) */
  private coplanarZ(v: ZVal, L: number, w: number, refA: number, refB: number, gap: number, pw: number, cp: Cpw): ZVal {
    const s = this.stack, n = s.cu.length;
    const above = refA >= 0 && refA < L ? spanDiel(s, refA, L) : null;
    const below = refB > L && refB < n ? spanDiel(s, L, refB) : null;
    const near = above && below ? (above.h <= below.h ? above : below) : (above ?? below);
    if (!near) return v;
    const h = Math.max(near.h, 0.001);
    const far = above && below ? Math.max(above.h, below.h) : Infinity;
    // the cover over a single plane: the dielectric up to the surface; on an outer layer the solder mask
    const cover = !(above && below) && v.kind === 'ems' ? (above ? this.z.H - this.z.cuBot[L] : this.z.cuTop[L]) : 0;
    const m = v.kind === 'ms' ? this.mask : null;
    const geo: CpwGeo = {
      rho: far / h,
      tau: s.cu[L].t / h,
      u: (gap >= 0 && pw > 0 ? (w + pw) / 2 : w) / h,
      er: near.er,
      cover: cover / h,
      mask: m ? { er: m.er, c1: m.c1 / h, c2: m.c2 / h } : null,
      s: gap >= 0 ? gap / h : Infinity,
    };
    const g1 = cp.g / h, g2 = cp.g2 / h;
    const se = cpwApply(v.z, v.eeff, g1, g2, geo, false);
    const zd = isFinite(v.zd) ? cpwApply(v.zd / 2, v.eeff, g1, g2, geo, true).z : NaN;
    return { ...v, z: se.z, eeff: se.eeff, zd };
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

// ---------------------------------------------------------------- coplanar ground
/** ε0·c: per-length capacitance (÷ ε0) of a line from Z and εeff and back */
const EPS0_C = 8.8541878128e-12 * 299792458;
const capsOf = (z: number, e: number): [number, number] => [Math.sqrt(e) / (EPS0_C * z), 1 / (EPS0_C * z * Math.sqrt(e))];
const zOfCaps = (c: number, c0: number) => 1 / (EPS0_C * Math.sqrt(c * c0));

/** a cross-section in heights over its nearest plane: far plane / near plane (Infinity: one plane), T/h, W/h, εr, cover over a single plane / h */
/** x (in heights) on a grid of steps 4 %·(1 + x) of x: u = ln(x/(1 + x)) in steps of 0.04 */
const gridH = (x: number) => {
  if (!(x > 0)) return x;
  const u = Math.round(Math.log(x / (1 + x)) / 0.04) * 0.04;
  return Math.exp(u) / (1 - Math.exp(u));
};

export interface CpwGeo {
  /** the far plane's height over the near one's (Infinity: one plane) */
  rho: number;
  /** copper thickness, trace width (for a pair: the mean), in heights to the near plane */
  tau: number;
  u: number;
  er: number;
  /** dielectric over the trace up to the surface (embedded microstrip), in heights; 0: none */
  cover: number;
  /** solder mask over an outer layer: its εr, the coats on the substrate and on the trace in heights */
  mask?: { er: number; c1: number; c2: number } | null;
  /** edge-to-edge gap of a pair in heights (Infinity: no pair) */
  s?: number;
}

/** K(m)/K(1 − m), m = w/(w + g): the capacitance of a slot between the trace and a ground beside it, without the plane */
const slot = (x: number) => {
  const k = Math.sqrt(1 / (1 + x));
  return ellipK(k) / ellipK(Math.sqrt(1 - k * k));
};

/** the vacuum capacitance (÷ ε0) a ground strip at the gap g (in heights) adds to a trace, fitted to the field solver */
export function cpwD0(g: number, geo: CpwGeo): number {
  const inv = isFinite(geo.rho) ? 1 / Math.max(geo.rho, 1) : 0;
  const b = 0.70744 + 1.02626 * Math.pow(inv, 1.03193);
  const amp = 0.2905 - 0.02757 * inv;
  return (((amp + (1.33329 * geo.tau) / (g + 0.43224)) * Math.exp(-b * g) * Math.pow(slot(g / Math.max(geo.u, 1e-3)), 0.44278)) / Math.pow(g, 0.5196)) * (1 - 0.38358 * Math.exp(-5.56525 * geo.u));
}

/**
 * How much of that capacitance is in the dielectric (ΔC/ΔC0): εeff between
 * two planes; over one plane it falls with the gap (the strip takes field
 * that went through the substrate) and with the copper's flanks in air, and a
 * cover (embedded) or solder mask fills the gap.
 */
export function cpwShare(g: number, geo: CpwGeo, eeff: number): number {
  if (isFinite(geo.rho)) return eeff;
  const er = geo.er, x = geo.tau / g;
  const a = 0.4454 * Math.exp(-1.81742 * g);
  const open = Math.max(0.15, 1 + ((er - 1) * a) / (1 + 0.42716 * x) - 0.95 * (1 - Math.exp(-0.27136 * g)) - (0.29263 * x) / (1 + 0.42716 * x));
  const m = geo.mask;
  if (m) {
    const f = 0.53681 * Math.pow(m.c2 / g, 0.80729) * Math.pow(g, -0.11529) * (1 + 20.3837 * m.c1);
    return open + (m.er - 1) * 0.92885 * (1 - Math.exp(-f));
  }
  return geo.cover > 0 ? er - (er - open) * Math.exp((-5.2153 * geo.cover) / Math.pow(g, 1.81022)) : open;
}

/**
 * Z and εeff with ground strips beside the trace at the gaps g1, g2 (in
 * heights, Infinity: none): each strip adds capacitance in vacuum and in the
 * dielectric. For the odd mode of a pair (z per line) each line has the strip
 * on its own outer side, and Zdiff is the sum of the two lines.
 */
export function cpwApply(z: number, eeff: number, g1: number, g2: number, geo: CpwGeo, pair: boolean): { z: number; eeff: number } {
  const [c, c0] = capsOf(z, eeff);
  const add = (g: number): [number, number] => {
    if (!(g > 0) || !isFinite(g)) return [0, 0];
    let d0 = cpwD0(g, geo);
    // in the odd mode of a pair over a single plane the field keeps closer to the pair, the more so the tighter it is
    if (pair && !isFinite(geo.rho)) d0 *= Math.exp(-0.30597 * g) * (1 - 0.6301 * Math.exp(-4.69406 * (geo.s ?? Infinity)));
    return [cpwShare(g, geo, eeff) * d0, d0];
  };
  const [a1, a10] = add(g1), [a2, a20] = add(g2);
  if (pair) {
    const z1 = zOfCaps(c + a1, c0 + a10), z2 = zOfCaps(c + a2, c0 + a20);
    return { z: z1 + z2, eeff: ((c + a1) / (c0 + a10) + (c + a2) / (c0 + a20)) / 2 };
  }
  // the second strip sees the trace partly shielded by the first
  const cc = c + a1 + 0.9216 * a2, cc0 = c0 + a10 + 0.9216 * a20;
  return { z: zOfCaps(cc, cc0), eeff: cc / cc0 };
}

/** εeff of a microstrip covered by dielectric of thickness d: from the open value towards εr */
const blend = (eeff: number, er: number, d: number, h: number) => eeff + (er - eeff) * (1 - Math.exp((-2 * d) / h));
