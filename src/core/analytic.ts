// Closed-form approximations, used for instant feedback and comparison.
// All lengths in consistent units (only ratios matter).

import type { Params } from './types';
import { trapWidths, width2, effH2, isDiff } from './structure';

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
    const tn = t / h;
    const coth = 1 / Math.tanh(Math.sqrt(6.517 * u));
    const du1 = (tn / Math.PI) * Math.log(1 + (4 * Math.E) / (tn * coth * coth));
    const dur = 0.5 * (1 + 1 / Math.cosh(Math.sqrt(Math.max(er - 1, 0)))) * du1;
    u1 = u + du1;
    ur = u + dur;
  }
  const eeR = hjEe(ur, er);
  const z0 = hjZ01(ur) / Math.sqrt(eeR);
  const eeff = eeR * (hjZ01(u1) / hjZ01(ur)) ** 2;
  return { z0, eeff };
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

// ---------------------------------------------------------------- dispatcher
export interface Estimate {
  method: string;
  z0?: number;
  eeff?: number;
  zdiff?: number;
  zcomm?: number;
  zodd?: number;
  zeven?: number;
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

  switch (p.topology) {
    case 'microstrip':
    case 'embedded': {
      const hj = microstripHJ(wEff, p.h1, t, p.er1);
      let z0 = hj.z0, eeff = hj.eeff;
      let note: string | undefined;
      if (p.topology === 'embedded') {
        // Wadell-style cover correction
        const e = Math.exp((-2 * (h2 + t)) / p.h1);
        const eNew = eeff * e + p.er2 * (1 - e);
        z0 = (z0 * Math.sqrt(eeff)) / Math.sqrt(eNew);
        eeff = eNew;
        note = 'H&J + Abdeckungskorrektur';
      } else if (p.mask) {
        // coating model fitted to this solver (1.2 % max. error in eeff):
        // the coat replaces part of the air-side field, weighted by the air filling factor
        const q = (eeff - 1) / (p.er1 - 1 || 1);
        const c = (p.c1 + p.c2) / 1.7;
        const x = 0.385 * wEff + 0.784 * p.h1 + t;
        const F = 1 - Math.exp(-1.866 * Math.pow(c / x, 0.767));
        const eNew = eeff + (p.maskEr - 1) * (1 - q) * F;
        z0 = (z0 * Math.sqrt(eeff)) / Math.sqrt(eNew);
        eeff = eNew;
        note = 'Lötstopplack: angepasstes Füllfaktor-Modell';
      }
      if (!diff) {
        out.push({ method: 'Hammerstad-Jensen', z0, eeff, note });
        if (p.topology === 'microstrip' && !p.mask) out.push({ method: 'IPC-2141', z0: microstripIPC(wEff, p.h1, t, p.er1) });
      } else {
        const zd = 2 * z0 * (1 - 0.48 * Math.exp((-0.96 * p.s) / p.h1));
        out.push({ method: 'H&J + IPC-2141 Kopplung', z0, eeff, zdiff: zd, zodd: zd / 2, note });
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
        out.push({ method: sym ? 'Wheeler (symmetrisch)' : 'Wheeler (versetzt, Kapazitätssumme)', z0, eeff });
        const hNear = Math.min(p.h1, h2), hFar = Math.max(p.h1, h2);
        const ipc = sym
          ? (60 / Math.sqrt(p.er1)) * Math.log((1.9 * b) / (0.8 * wEff + t))
          : ((80 / Math.sqrt(eeff)) * Math.log((1.9 * (2 * hNear + t)) / (0.8 * wEff + t)) * (1 - hNear / (4 * (hFar + t))));
        out.push({ method: 'IPC-2141', z0: ipc });
      } else {
        const er = eeff;
        const hNear = Math.min(p.h1, h2);
        const bEq = sym ? b : 2 * hNear + t + (Math.abs(p.h1 - h2) > 0 ? Math.abs(p.h1 - h2) * 0.5 : 0);
        const c = coupledStripline(wEff, p.s, sym ? b : bEq, t, er);
        out.push({
          method: sym ? 'Cohn (gekoppelt, dick)' : 'Cohn (gekoppelt, genähert)',
          z0,
          eeff,
          zdiff: 2 * c.zodd,
          zcomm: c.zeven / 2,
          zodd: c.zodd,
          zeven: c.zeven,
        });
        const zd = 2 * z0 * (1 - 0.347 * Math.exp((-2.9 * p.s) / b));
        out.push({ method: 'IPC-2141', zdiff: zd });
      }
      break;
    }
    case 'broadside': {
      // Odd mode: the mid-plane between the traces is an electric wall, so each
      // trace is an offset stripline between its outer plane and a virtual
      // plane at half the separation. Valid for X = 0.
      const hHalf = p.hs / 2;
      const odd = striplineOffset(wEff, t, p.h1, p.er1, hHalf, p.ers);
      out.push({
        method: 'Odd-Mode-Wandmodell',
        zdiff: 2 * odd.z0,
        zodd: odd.z0,
        note: Math.abs(p.offset) > 1e-9 ? 'Formel gilt nur ohne Versatz' : 'Näherung über Ersatz-Stripline',
      });
      break;
    }
  }
  void width2;
  return out;
}
