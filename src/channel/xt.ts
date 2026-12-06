// Crosstalk of aggressors along the channel's traces. Each aggressor is the
// cross-section of a crosstalk profile (solved once, in the worker); its noise
// on the victim – the channel – follows from the coupled lines with matched
// ends for the channel's edge: the far-end noise for an aggressor running the
// same way as the channel, the near-end noise for one running against it.
//
// How far the noise closes the eye is the worst case over the aggressor's bit
// pattern and its phase (peak distortion): for its one-bit pulse
// p(t) = s(t) − s(t − UI) the noise at one instant lies between
// Σ min(0, p(φ + k·UI)) and Σ max(0, p(φ + k·UI)); the phase φ with the widest
// range counts. The noise reaches port 2 undamped (on the safe side).

import { analyse } from '../xtalk/mtl';
import type { XLayout } from '../xtalk/types';
import type { XtDir } from './types';

/** a solved cross-section of a crosstalk profile: per-unit-length matrices (F/m) */
export interface XtSol {
  C: number[];
  Cv: number[];
  layout: XLayout;
  relErr: number;
}

export interface XtWave {
  /** victim noise at the receiver for a 0 → 1 aggressor step (fraction of the step) */
  v: Float32Array;
  dt: number;
  /** its largest magnitude */
  peak: number;
}

const memo = new Map<string, XtWave>();

export function xtWave(sol: XtSol, lenMm: number, dir: XtDir, risePs: number, key = ''): XtWave {
  const k = key ? `${key}|${lenMm}|${dir}|${risePs}` : '';
  const hit = k ? memo.get(k) : undefined;
  if (hit) return hit;
  const a = analyse(sol.C, sol.Cv, sol.layout, { len: lenMm, rise: risePs, term: 'matched', rSrc: 50, rLoad: 50, rNear: 50, rFar: 50 });
  const v = dir === 'fext' ? a.waves.vFar : a.waves.vNear;
  const w = { v, dt: a.waves.dt, peak: dir === 'fext' ? a.fig.fext : a.fig.next };
  if (k) {
    if (memo.size > 40) memo.delete(memo.keys().next().value!);
    memo.set(k, w);
  }
  return w;
}

export interface XtSpread {
  /** the range of the noise at the worst phase (fraction of the step) */
  lo: number;
  hi: number;
  /** that phase (ps, within one UI) */
  phase: number;
}

/** worst case over the aggressor's bits and phase (peak distortion) */
export function xtSpread(v: ArrayLike<number>, dt: number, ui: number): XtSpread {
  const n = v.length;
  if (!n || !(ui > 0)) return { lo: 0, hi: 0, phase: 0 };
  const end = v[n - 1];
  const s = (t: number) => {
    const x = t / dt;
    if (x <= 0) return 0;
    if (x >= n - 1) return end;
    const i = Math.floor(x), f = x - i;
    return v[i] + f * (v[i + 1] - v[i]);
  };
  const steps = Math.max(16, Math.min(256, Math.ceil(ui / dt)));
  const bits = Math.ceil((n * dt) / ui) + 2;
  let best: XtSpread = { lo: 0, hi: 0, phase: 0 };
  for (let i = 0; i < steps; i++) {
    const ph = (i / steps) * ui;
    let lo = 0, hi = 0;
    for (let k = 0; k <= bits; k++) {
      const t = ph + k * ui;
      const p = s(t) - s(t - ui);
      if (p < 0) lo += p;
      else hi += p;
    }
    if (hi - lo > best.hi - best.lo) best = { lo, hi, phase: ph };
  }
  return best;
}

/** an aggressor as the analysis takes it */
export interface XtIn {
  /** the element it runs along */
  id: string;
  key: string;
  sol: XtSol;
  len: number;
  dir: XtDir;
}

export interface XtPart extends XtSpread {
  id: string;
  dir: XtDir;
  /** peak of the noise for a single edge (fraction of the step) */
  peak: number;
}

export interface XtResult {
  parts: XtPart[];
  /** all aggressors together, each at its worst (fraction of the step) */
  lo: number;
  hi: number;
  /** how far they close the eye: hi − lo */
  x: number;
}

export function crosstalk(xts: XtIn[], risePs: number, ui: number): XtResult {
  const parts = xts.map((a): XtPart => {
    const w = xtWave(a.sol, a.len, a.dir, risePs, a.key);
    return { id: a.id, dir: a.dir, peak: w.peak, ...xtSpread(w.v, w.dt, ui) };
  });
  const lo = parts.reduce((s, p) => s + p.lo, 0), hi = parts.reduce((s, p) => s + p.hi, 0);
  return { parts, lo, hi, x: hi - lo };
}
