// Closed-form approximations, used for instant feedback and comparison.
// All lengths in consistent units (only ratios matter).

import type { Params } from './types';
import { trapWidths, effH2, isDiff, hasCpw } from './structure';
import { tl } from '../i18n';

const ETA0 = 376.730313668;

/** Complete elliptic integral of the first kind K(k) via the AGM. */
export function ellipK(k: number): number {
  let a = 1, b = Math.sqrt(1 - k * k);
  for (let i = 0; i < 40; i++) {
    const an = (a + b) / 2;
    b = Math.sqrt(a * b);
    a = an;
    if (Math.abs(a - b) < 1e-15 * a) break;
  }
  return Math.PI / (2 * a);
}

/** K(k)/K(k') computed robustly (k' = sqrt(1-k^2) passed explicitly). */
export function kRatio(k: number, kp: number): number {
  return ellipK(k) / ellipK(kp);
}

// ---------------------------------------------------------------- microstrip
/** Hammerstad & Jensen: air impedance for normalised width u = w/h. */
function hjZ01(u: number): number {
  const f = 6 + (2 * Math.PI - 6) * Math.exp(-Math.pow(30.666 / u, 0.7528));
  return (ETA0 / (2 * Math.PI)) * Math.log(f / u + Math.sqrt(1 + 4 / (u * u)));
}
function hjEe(u: number, er: number): number {
  const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7;
  const b = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053);
  return (er + 1) / 2 + ((er - 1) / 2) * Math.pow(1 + 10 / u, -a * b);
}

/** Hammerstad-Jensen microstrip incl. thickness correction. */
export function microstripHJ(w: number, h: number, t: number, er: number): { z0: number; eeff: number } {
  const u = w / h;
  let u1 = u, ur = u;
  if (t > 0) {
    const { du1, dur } = hjDeltaU(u, t / h, er);
    u1 = u + du1;
    ur = u + dur;
  }
  const eeR = hjEe(ur, er);
  const z0 = hjZ01(ur) / Math.sqrt(eeR);
  const eeff = eeR * (hjZ01(u1) / hjZ01(ur)) ** 2;
  return { z0, eeff };
}

/** Hammerstad-Jensen width correction for strip thickness (normalised to h). */
function hjDeltaU(u: number, tn: number, er: number): { du1: number; dur: number } {
  if (tn <= 0) return { du1: 0, dur: 0 };
  const coth = 1 / Math.tanh(Math.sqrt(6.517 * u));
  const du1 = (tn / Math.PI) * Math.log(1 + (4 * Math.E) / (tn * coth * coth));
  const dur = 0.5 * (1 + 1 / Math.cosh(Math.sqrt(Math.max(er - 1, 0)))) * du1;
  return { du1, dur };
}

export interface ModePair {
  zodd: number;
  zeven: number;
  eeffOdd: number;
  eeffEven: number;
}

/** Kirschning & Jansen (1984): coupled microstrip, zero thickness, static limit. */
export function coupledMicrostripKJ(w: number, s: number, h: number, er: number): ModePair {
  const u = w / h, g = s / h;
  const ee = hjEe(u, er);
  const z0 = hjZ01(u) / Math.sqrt(ee);
  // even-mode effective permittivity
  const v = (u * (20 + g * g)) / (10 + g * g) + g * Math.exp(-g);
  const ae = 1 + Math.log((v ** 4 + (v / 52) ** 2) / (v ** 4 + 0.432)) / 49 + Math.log(1 + (v / 18.1) ** 3) / 18.7;
  const be = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053);
  const eeE = (er + 1) / 2 + ((er - 1) / 2) * Math.pow(1 + 10 / v, -ae * be);
  // odd-mode effective permittivity
  const ao = 0.7287 * (ee - (er + 1) / 2) * (1 - Math.exp(-0.179 * u));
  const bo = (0.747 * er) / (0.15 + er);
  const co = bo - (bo - 0.207) * Math.exp(-0.414 * u);
  const dO = 0.593 + 0.694 * Math.exp(-0.562 * u);
  const eeO = ((er + 1) / 2 + ao - ee) * Math.exp(-co * Math.pow(g, dO)) + ee;
  // even/odd impedances
  const q1 = 0.8695 * Math.pow(u, 0.194);
  const q2 = 1 + 0.7519 * g + 0.189 * Math.pow(g, 2.31);
  const q3 = 0.1975 + Math.pow(16.6 + Math.pow(8.4 / g, 6), -0.387) + Math.log(Math.pow(g, 10) / (1 + Math.pow(g / 3.4, 10))) / 241;
  const q4 = (2 * q1) / q2 / (Math.exp(-g) * Math.pow(u, q3) + (2 - Math.exp(-g)) * Math.pow(u, -q3));
  const q5 = 1.794 + 1.14 * Math.log(1 + 0.638 / (g + 0.517 * Math.pow(g, 2.43)));
  const q6 = 0.2305 + Math.log(Math.pow(g, 10) / (1 + Math.pow(g / 5.8, 10))) / 281.3 + Math.log(1 + 0.598 * Math.pow(g, 1.154)) / 5.1;
  const q7 = (10 + 190 * g * g) / (1 + 82.3 * g * g * g);
  const q8 = Math.exp(-6.5 - 0.95 * Math.log(g) - Math.pow(g / 0.15, 5));
  const q9 = Math.log(q7) * (q8 + 1 / 16.5);
  const q10 = q4 - (q5 / q2) * Math.exp((q6 * Math.log(u)) / Math.pow(u, q9));
  const zeven = (z0 * Math.sqrt(ee / eeE)) / (1 - (z0 / ETA0) * Math.sqrt(ee) * q4);
  const zodd = (z0 * Math.sqrt(ee / eeO)) / (1 - (z0 / ETA0) * Math.sqrt(ee) * q10);
  return { zodd, zeven, eeffOdd: eeO, eeffEven: eeE };
}

/**
 * Coupled microstrip with thickness: Kirschning-Jansen on strips widened by the
 * Hammerstad-Jensen thickness correction (the gap shrinks accordingly), plus a
 * small share of the parallel-plate capacitance between the facing sidewalls in
 * the odd mode. Checked against the field solver: rms 0.9 %, max. 3 % on
 * practical geometries (t <= w/2, s >= 1.5 t).
 */
export function coupledMicrostrip(w: number, s: number, h: number, t: number, er: number): ModePair {
  const dw = hjDeltaU(w / h, t / h, er).dur * h;
  const m = coupledMicrostripKJ(w + dw, Math.max(s - dw, s * 0.25), h, er);
  if (t <= 0) return m;
  const add = (0.15 * 2 * t) / s; // sidewall plates, normalised C/eps0 (gap is air)
  const Cn = (ETA0 * Math.sqrt(m.eeffOdd)) / m.zodd + add;
  const C0n = ETA0 / (m.zodd * Math.sqrt(m.eeffOdd)) + add;
  return { ...m, zodd: ETA0 / Math.sqrt(Cn * C0n), eeffOdd: Cn / C0n };
}

/** IPC-2141 microstrip. */
export function microstripIPC(w: number, h: number, t: number, er: number): number {
  return (87 / Math.sqrt(er + 1.41)) * Math.log((5.98 * h) / (0.8 * w + t));
}

// ---------------------------------------------------------------- stripline
/** Exact zero-thickness centred stripline (Cohn), plane spacing b. */
export function striplineCohn(w: number, b: number, er: number): number {
  const x = (Math.PI * w) / (2 * b);
  const k = 1 / Math.cosh(x);
  const kp = Math.tanh(x);
  return (ETA0 / 4 / Math.sqrt(er)) * kRatio(k, kp);
}

/** Wheeler (1978) thick centred stripline, plane spacing b. */
export function striplineWheeler(w: number, b: number, t: number, er: number): number {
  if (t <= 0) return striplineCohn(w, b, er);
  const x = t / b;
  const m = 2 / (1 + ((2 / 3) * x) / (1 - x));
  const dw =
    ((b - t) * x) / (Math.PI * (1 - x)) *
    (1 - 0.5 * Math.log((x / (2 - x)) ** 2 + Math.pow((0.0796 * x) / (w / b + 1.1 * x), m)));
  const wp = w + dw;
  const r = (4 * (b - t)) / (Math.PI * wp);
  const z = (ETA0 / (4 * Math.PI) / Math.sqrt(er)) * Math.log(1 + r * (2 * r + Math.sqrt(4 * r * r + 6.27)));
  return z;
}

/**
 * Offset stripline with possibly different dielectrics: each half is treated as
 * half of a centred stripline and the capacitances are added.
 */
export function striplineOffset(w: number, t: number, h1: number, er1: number, h2: number, er2: number): { z0: number; eeff: number } {
  const z1 = striplineWheeler(w, 2 * h1 + t, t, 1);
  const z2 = striplineWheeler(w, 2 * h2 + t, t, 1);
  // air capacitance per half (proportional to 1/Z)
  const c01 = 1 / z1 / 2, c02 = 1 / z2 / 2;
  const c0 = c01 + c02;
  const c = er1 * c01 + er2 * c02;
  return { z0: 1 / Math.sqrt(c * c0) / 1, eeff: c / c0 };
}

/**
 * Edge-coupled stripline (Cohn 1955 as given by Wadell): exact zero-thickness
 * even/odd impedances combined with the thick-strip fringing correction.
 */
export function coupledStripline(w: number, s: number, b: number, t: number, er: number): { zeven: number; zodd: number } {
  const eta = ETA0 / Math.sqrt(er);
  const ke = Math.tanh((Math.PI * w) / (2 * b)) * Math.tanh((Math.PI * (w + s)) / (2 * b));
  const ko = Math.tanh((Math.PI * w) / (2 * b)) / Math.tanh((Math.PI * (w + s)) / (2 * b));
  const ze0 = (eta / 4) * kRatio(Math.sqrt(1 - ke * ke), ke);
  const zo0 = (eta / 4) * kRatio(Math.sqrt(1 - ko * ko), ko);
  if (t <= 0) return { zeven: ze0, zodd: zo0 };
  // normalised fringing capacitance (C/eps) of a thick semi-infinite plate between planes
  const cf = (tt: number) =>
    tt <= 0
      ? (2 * Math.log(2)) / Math.PI
      : (2 * Math.log((2 * b - tt) / (b - tt)) - (tt / b) * Math.log((tt * (2 * b - tt)) / ((b - tt) * (b - tt)))) / Math.PI;
  const z0t = striplineWheeler(w, b, t, er);
  const z00 = striplineCohn(w, b, er);
  const r = cf(t) / cf(0);
  const zeven = 1 / (1 / z0t - r * (1 / z00 - 1 / ze0));
  let zodd: number;
  if (s / t >= 5) zodd = 1 / (1 / z0t + r * (1 / zo0 - 1 / z00));
  else zodd = 1 / (1 / zo0 + (1 / z0t - 1 / z00) - (2 / eta) * (cf(t) - cf(0)) + (2 * t) / (eta * s));
  return { zeven, zodd };
}

/**
 * Broadside-coupled stripline (Cohn 1960): two zero-thickness strips of width
 * w, centred between planes b apart, s apart from each other, one dielectric.
 * The mapping gives w(k) in closed form; k is found from it, then
 * Z₀e = η/2·K(k')/K(k) and Z₀o = η·π·s/(4·b·artanh k). Cohn states it for
 * w/b ≥ 0.35 (below that the fringing fields of the two edges interact).
 */
export function broadsideCohn(w: number, s: number, b: number, er: number): { zeven: number; zodd: number } {
  const wn = w / b, sn = s / b;
  const wOf = (k: number) => {
    const R = Math.sqrt((k * (k - sn)) / (1 - k * sn));
    return (2 / Math.PI) * (Math.atanh(R) - sn * Math.atanh(R / k));
  };
  let lo = sn, hi = 1;
  for (let i = 0; i < 200 && hi - lo > 1e-16; i++) {
    const m = (lo + hi) / 2;
    if (wOf(m) < wn) lo = m;
    else hi = m;
  }
  const k = (lo + hi) / 2;
  const eta = ETA0 / Math.sqrt(er);
  return { zeven: (eta / 2) * kRatio(Math.sqrt(1 - k * k), k), zodd: (eta * Math.PI * sn) / (4 * Math.atanh(k)) };
}

/**
 * Offset coupled stripline, possibly with different dielectrics: like
 * striplineOffset, each half is half of a centred coupled stripline and the
 * per-mode capacitances are added. Exact in the symmetric limit of the
 * underlying formula.
 */
export function coupledStriplineOffset(w: number, s: number, t: number, h1: number, er1: number, h2: number, er2: number): ModePair {
  const a = coupledStripline(w, s, 2 * h1 + t, t, 1);
  const b = coupledStripline(w, s, 2 * h2 + t, t, 1);
  const mode = (z1: number, z2: number) => {
    const c1 = 1 / z1 / 2, c2 = 1 / z2 / 2;
    const ca = c1 + c2, cd = er1 * c1 + er2 * c2;
    return { z: 1 / Math.sqrt(ca * cd), e: cd / ca };
  };
  const o = mode(a.zodd, b.zodd), e = mode(a.zeven, b.zeven);
  return { zodd: o.z, zeven: e.z, eeffOdd: o.e, eeffEven: e.e };
}

// ---------------------------------------------------------------- coplanar
/**
 * Conductor-backed coplanar waveguide (Ghione & Naldi, in Wadell 3.4.3):
 * strip w, gaps g to grounds of unlimited width, plane at h below, T = 0.
 */
export function cpwg(w: number, g: number, h: number, er: number): { z0: number; eeff: number } {
  const k = w / (w + 2 * g);
  const k3 = Math.tanh((Math.PI * w) / (4 * h)) / Math.tanh((Math.PI * (w + 2 * g)) / (4 * h));
  const r = kRatio(k, Math.sqrt(1 - k * k)); // K(k)/K(k')
  const r3 = kRatio(k3, Math.sqrt(1 - k3 * k3));
  const q = r3 / r;
  const eeff = (1 + er * q) / (1 + q);
  return { z0: (60 * Math.PI) / Math.sqrt(eeff) / (r + r3), eeff };
}

// ---------------------------------------------------------------- dispatcher
export interface Estimate {
  method: string;
  z0?: number;
  eeff?: number;
  zdiff?: number;
  zcomm?: number;
  zodd?: number;
  zeven?: number;
  eeffOdd?: number;
  eeffEven?: number;
  note?: string;
}

/** Best available closed-form estimates for the current parameters. */
export function estimate(p: Params): Estimate[] {
  const out: Estimate[] = [];
  const { base, narrow } = trapWidths(p, p.w);
  const wEff = (base + narrow) / 2; // equivalent rectangular width
  const t = p.t;
  const diff = isDiff(p);
  const h2 = effH2(p);

  // coplanar ground: one closed form for the plain single-ended case only
  if (hasCpw(p)) {
    if (p.topology === 'microstrip' && !diff && p.cpwLeft === 'same') {
      const c = cpwg(wEff, p.cpwG + (p.w - wEff) / 2, p.h1, p.er1);
      // the mapping does not turn into a microstrip for wide gaps: beyond G ≈ H it runs high
      const notes = [p.mask ? tl('ohne Lack, T = 0, Masse unbegrenzt breit') : tl('T = 0, Masse unbegrenzt breit')];
      if (p.cpwG > p.h1) notes.push(tl('außerhalb G ≤ H'));
      out.push({ method: 'CPWG (Ghione/Wadell)', z0: c.z0, eeff: c.eeff, note: notes.join(', ') });
    }
    return out;
  }

  switch (p.topology) {
    case 'microstrip':
    case 'embedded': {
      // dielectric above the substrate: cover layer (embedded) or solder mask.
      // Both corrections act on the effective permittivity of a mode.
      const cover = (eeff: number): number => {
        if (p.topology === 'embedded') {
          const e = Math.exp((-2 * (h2 + t)) / p.h1);
          return eeff * e + p.er2 * (1 - e);
        }
        if (p.mask) {
          // coating model fitted to this solver (1.2 % max. error in eeff):
          // the coat replaces part of the air-side field, weighted by the air filling factor
          const q = (eeff - 1) / (p.er1 - 1 || 1);
          const c = (p.c1 + p.c2) / 1.7;
          const x = 0.385 * wEff + 0.784 * p.h1 + t;
          const F = 1 - Math.exp(-1.866 * Math.pow(c / x, 0.767));
          return eeff + (p.maskEr - 1) * (1 - Math.min(1, Math.max(0, q))) * F;
        }
        return eeff;
      };
      const rescale = (z: number, e0: number, e1: number) => (z * Math.sqrt(e0)) / Math.sqrt(e1);
      const note =
        p.topology === 'embedded' ? tl('mit Abdeckungskorrektur') : p.mask ? tl('Lötstopplack: angepasstes Füllfaktor-Modell') : undefined;
      if (!diff) {
        const hj = microstripHJ(wEff, p.h1, t, p.er1);
        const eeff = cover(hj.eeff);
        out.push({ method: 'Hammerstad-Jensen', z0: rescale(hj.z0, hj.eeff, eeff), eeff, note });
        if (p.topology === 'microstrip' && !p.mask) out.push({ method: 'IPC-2141', z0: microstripIPC(wEff, p.h1, t, p.er1) });
      } else {
        const m = coupledMicrostrip(wEff, p.s, p.h1, t, p.er1);
        const eo = cover(m.eeffOdd), ee = cover(m.eeffEven);
        const zodd = rescale(m.zodd, m.eeffOdd, eo), zeven = rescale(m.zeven, m.eeffEven, ee);
        out.push({ method: 'Kirschning-Jansen', zdiff: 2 * zodd, zcomm: zeven / 2, zodd, zeven, eeffOdd: eo, eeffEven: ee, note });
        if (p.topology === 'microstrip' && !p.mask) {
          const z0 = microstripIPC(wEff, p.h1, t, p.er1);
          out.push({ method: 'IPC-2141', zdiff: 2 * z0 * (1 - 0.48 * Math.exp((-0.96 * p.s) / p.h1)) });
        }
      }
      break;
    }
    case 'stripline': {
      const sym = Math.abs(p.h1 - h2) < 1e-12 && p.er1 === p.er2;
      const b = p.h1 + h2 + t;
      let z0: number, eeff: number;
      if (sym) {
        z0 = striplineWheeler(wEff, b, t, p.er1);
        eeff = p.er1;
      } else {
        const r = striplineOffset(wEff, t, p.h1, p.er1, h2, p.er2);
        z0 = r.z0;
        eeff = r.eeff;
      }
      if (!diff) {
        out.push({ method: sym ? tl('Wheeler (symmetrisch)') : tl('Wheeler (versetzt, Kapazitätssumme)'), z0, eeff });
        const hNear = Math.min(p.h1, h2), hFar = Math.max(p.h1, h2);
        const ipc = sym
          ? (60 / Math.sqrt(p.er1)) * Math.log((1.9 * b) / (0.8 * wEff + t))
          : ((80 / Math.sqrt(eeff)) * Math.log((1.9 * (2 * hNear + t)) / (0.8 * wEff + t)) * (1 - hNear / (4 * (hFar + t))));
        out.push({ method: 'IPC-2141', z0: ipc });
      } else {
        const c = sym
          ? { ...coupledStripline(wEff, p.s, b, t, p.er1), eeffOdd: p.er1, eeffEven: p.er1 }
          : coupledStriplineOffset(wEff, p.s, t, p.h1, p.er1, h2, p.er2);
        out.push({
          method: sym ? tl('Cohn (gekoppelt, dick)') : tl('Cohn, versetzt (Kapazitätssumme)'),
          zdiff: 2 * c.zodd,
          zcomm: c.zeven / 2,
          zodd: c.zodd,
          zeven: c.zeven,
          eeffOdd: c.eeffOdd,
          eeffEven: c.eeffEven,
        });
        const zs = sym ? striplineWheeler(wEff, b, t, p.er1) : striplineOffset(wEff, t, p.h1, p.er1, h2, p.er2).z0;
        out.push({ method: 'IPC-2141', zdiff: 2 * zs * (1 - 0.347 * Math.exp((-2.9 * p.s) / b)) });
      }
      break;
    }
    case 'broadside': {
      // Odd mode: the mid-plane between the traces is (nearly) an electric wall,
      // so each trace is an offset stripline between its outer plane and a
      // virtual plane at half the separation. Exact wall only for X = 0 and a
      // mirror-symmetric stack; otherwise both halves are summed.
      const hHalf = p.hs / 2;
      const odd1 = striplineOffset(wEff, t, p.h1, p.er1, hHalf, p.ers).z0;
      const odd2 = striplineOffset(wEff, t, h2, p.er2, hHalf, p.ers).z0;
      const asym = Math.abs(p.h1 - h2) > 1e-9 || p.er1 !== p.er2;
      // Cohn's exact mapping: zero thickness, no offset, one dielectric. Only
      // then: already 5 µm of copper change Zdiff by a few percent, 35 µm by 10–25 %
      if (t === 0 && Math.abs(p.offset) < 1e-9 && !asym && p.ers === p.er1) {
        const b = p.h1 + h2 + p.hs;
        const c = broadsideCohn(wEff, p.hs, b, p.er1);
        out.push({ method: 'Cohn 1960 (Broadside)', zdiff: 2 * c.zodd, zcomm: c.zeven / 2, zodd: c.zodd, zeven: c.zeven, eeffOdd: p.er1, eeffEven: p.er1, note: wEff / b < 0.35 ? tl('außerhalb w/b ≥ 0,35') : undefined });
      }
      out.push({
        method: 'Odd-Mode-Wandmodell',
        zdiff: odd1 + odd2,
        zodd: (odd1 + odd2) / 2,
        note: Math.abs(p.offset) > 1e-9
          ? tl('Formel gilt nur ohne Versatz')
          : asym
            ? tl('Asymmetrischer Aufbau: Mittelebene nur näherungsweise eine Wand')
            : tl('Näherung über Ersatz-Stripline'),
      });
      break;
    }
  }
  return out;
}
