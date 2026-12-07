// Horizontal 2D slices through the via field and their mapping onto the
// axisymmetric model.
//
// Between two planes the slice shows the signal barrel(s) and the return vias;
// at a plane it shows the barrel(s) inside the antipad hole(s). Each slice gives
// the per-unit-length capacitance of one barrel (per mode for pairs). The
// axisymmetric model reproduces exactly that capacitance with a coaxial
// return shell of radius R = a·exp(2πε0/C′) between the planes and a round
// antipad of radius r = a·exp(2πε0/C′) at the planes. For one via with a round
// antipad the plane slice is a coax already and the mapping is the identity.

import { solveBem, type Body } from './bem';
import type { ViaParams } from './types';
import type { ViaGeom } from './geometry';
import type { ModeRadii } from './rz';
import { tl } from '../i18n';

export class SliceError extends Error {}

/** Points evenly along a stadium (half length hl, radius d) around a pair, from arc length s0 on the right end. */
function stadium(n: number, hl: number, d: number, s0: number): [number, number][] {
  const arc = Math.PI * d, P = 4 * hl + 2 * arc;
  const out: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    let s = (s0 + (k * P) / n) % P;
    // right semicircle (from the axis point, counter-clockwise), top line, left semicircle, bottom line
    if (s < arc / 2) out.push([hl + d * Math.cos(s / d), d * Math.sin(s / d)]);
    else if ((s -= arc / 2) < 2 * hl) out.push([hl - s, d]);
    else if ((s -= 2 * hl) < arc) out.push([-hl + d * Math.cos(Math.PI / 2 + s / d), d * Math.sin(Math.PI / 2 + s / d)]);
    else if ((s -= arc) < 2 * hl) out.push([-hl + s, -d]);
    else {
      s -= 2 * hl;
      out.push([hl + d * Math.cos(-Math.PI / 2 + s / d), d * Math.sin(-Math.PI / 2 + s / d)]);
    }
  }
  return out;
}

/** Smallest clearance between return vias and the traces of a pair (which leave along ±y). */
function pairClearance(pts: [number, number][], hl: number, w: number, rg: number): number {
  let c = Infinity;
  // the traces run from each barrel to both sides, so only the distance across them counts
  for (const [x] of pts) for (const cx of [-hl, hl]) c = Math.min(c, Math.max(0, Math.abs(x - cx) - w / 2) - rg);
  return c;
}

/**
 * Return-via centres. Single via: on a circle, turned so that the traces
 * (along ±x) pass between them. Pair: evenly along a stadium around both
 * barrels, starting on the pair axis, or shifted along the stadium when a
 * return via would sit on one of the traces (along ±y).
 */
export function gndPositions(p: ViaParams): [number, number][] {
  const n = Math.max(0, Math.round(p.gnd));
  const d = p.gndDist;
  const out: [number, number][] = [];
  if (!p.diff) {
    // ±x lie halfway between two return vias (odd counts: as far as the pattern allows)
    const off = n % 2 ? Math.PI / (2 * n) : Math.PI / n;
    for (let k = 0; k < n; k++) out.push([d * Math.cos(off + (2 * Math.PI * k) / n), d * Math.sin(off + (2 * Math.PI * k) / n)]);
    return out;
  }
  const hl = p.pitch / 2, rg = p.gndDrill / 2, w = p.traceW ?? 0;
  const P = 4 * hl + 2 * Math.PI * d;
  let best = stadium(n, hl, d, 0);
  let bestC = pairClearance(best, hl, w, rg);
  if (n > 0 && bestC < 0.25 * rg) {
    for (let k = 1; k < 48; k++) {
      const pts = stadium(n, hl, d, (k * P) / (48 * n));
      const c = pairClearance(pts, hl, w, rg);
      if (c > bestC + 1e-9) (best = pts), (bestC = c);
    }
  }
  return best;
}

export function sigCentres(p: ViaParams): [number, number][] {
  return p.diff ? [[-p.pitch / 2, 0], [p.pitch / 2, 0]] : [[0, 0]];
}

/** A straight trace from a via to the box edge (axis-aligned rectangle on a copper layer). */
export interface Lane {
  via: number;
  layer: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** which end: entry or exit */
  port: 'entry' | 'exit';
}

/** The traces of the connection and the half size of the box. */
export function connection(p: ViaParams): { axis: 'x' | 'y'; half: number; lanes: Lane[] } {
  const half = topExtent(p) * 1.3;
  const w = p.traceW / 2;
  const lanes: Lane[] = [];
  if (!p.diff) {
    lanes.push({ via: 0, layer: p.entry, x0: -half, x1: 0, y0: -w, y1: w, port: 'entry' });
    lanes.push({ via: 0, layer: p.exit, x0: 0, x1: half, y0: -w, y1: w, port: 'exit' });
    return { axis: 'x', half, lanes };
  }
  sigCentres(p).forEach(([cx], via) => {
    lanes.push({ via, layer: p.entry, x0: cx - w, x1: cx + w, y0: -half, y1: 0, port: 'entry' });
    lanes.push({ via, layer: p.exit, x0: cx - w, x1: cx + w, y0: 0, y1: half, port: 'exit' });
  });
  return { axis: 'y', half, lanes };
}

/** Distance from a point to an axis-aligned rectangle (0 inside). */
function rectDist(l: Lane, x: number, y: number): number {
  const dx = x < l.x0 ? l.x0 - x : x > l.x1 ? x - l.x1 : 0;
  const dy = y < l.y0 ? l.y0 - y : y > l.y1 ? y - l.y1 : 0;
  return Math.hypot(dx, dy);
}

/** Return vias a trace runs through (or nearly touches). */
export function blockedGnd(p: ViaParams, lanes: Lane[], margin = 0): boolean[] {
  const rg = p.gndDrill / 2;
  return gndPositions(p).map(([gx, gy]) => lanes.some((l) => rectDist(l, gx, gy) < rg + margin));
}

/** Geometric checks of the horizontal layout. */
export function checkLayout(p: ViaParams, g: ViaGeom): string[] {
  const warn: string[] = [];
  const a = g.a, ag = p.gndDrill / 2, rAp = p.antipad / 2;
  const sig = sigCentres(p), gnd = gndPositions(p);
  if (p.diff) {
    if (!(p.pitch > p.pad)) throw new SliceError(tl('Pitch muss größer als der Pad-Durchmesser sein'));
    if (p.antipadShape === 'round' && !(p.pitch > p.antipad)) throw new SliceError(tl('Runde Antipads überlappen – gemeinsames ovales Antipad wählen oder Pitch vergrößern'));
  }
  if (gnd.length) {
    if (!(ag > 0)) throw new SliceError(tl('Bohrdurchmesser der Masse-Vias muss positiv sein'));
    const clear = Math.max(rAp, ...g.holes.map((h) => h.r));
    for (const [gx, gy] of gnd) {
      for (const [sx, sy] of sig) {
        const dd = Math.hypot(gx - sx, gy - sy);
        if (!(dd > Math.max(a, g.rPad) + ag)) throw new SliceError(tl('Masse-Via berührt das Signal-Via'));
        if (!(dd - ag > rAp)) throw new SliceError(tl('Masse-Vias liegen im Antipad – Abstand vergrößern oder Antipad verkleinern'));
        if (!(dd - ag > clear)) warn.push(tl('Masse-Vias liegen in der Rückbohrung'));
      }
    }
    for (let i = 0; i < gnd.length; i++)
      for (let j = i + 1; j < gnd.length; j++)
        if (!(Math.hypot(gnd[i][0] - gnd[j][0], gnd[i][1] - gnd[j][1]) > 2 * ag)) throw new SliceError(tl('Masse-Vias überlappen sich'));
    const n = blockedGnd(p, connection(p).lanes).filter(Boolean).length;
    if (n) warn.push(tl`${n === 1 ? tl('Ein Masse-Via liegt') : tl`${n} Masse-Vias liegen`} auf der Leiterbahn der Anbindung – Abstand vergrößern oder Anzahl ändern`);
  }
  return [...new Set(warn)];
}

function gapBodies(p: ViaParams, a: number): Body[] {
  const bodies: Body[] = sigCentres(p).map(([x, y], i) => ({ curve: { kind: 'circle', cx: x, cy: y, r: a }, cond: i + 1, n: 40 }));
  for (const [x, y] of gndPositions(p)) bodies.push({ curve: { kind: 'circle', cx: x, cy: y, r: p.gndDrill / 2 }, cond: 0, n: 24 });
  return bodies;
}

function planeBodies(p: ViaParams, a: number, rAp: number): Body[] {
  const bodies: Body[] = sigCentres(p).map(([x, y], i) => ({ curve: { kind: 'circle', cx: x, cy: y, r: a }, cond: i + 1, n: 40 }));
  if (p.diff && p.antipadShape === 'oval') bodies.push({ curve: { kind: 'stadium', cx: 0, cy: 0, hl: p.pitch / 2, r: rAp }, cond: 0, n: 128 });
  else for (const [x, y] of sigCentres(p)) bodies.push({ curve: { kind: 'circle', cx: x, cy: y, r: rAp }, cond: 0, n: 64 });
  return bodies;
}

export interface Equivalent {
  odd: ModeRadii;
  /** pairs only, and only with return vias */
  even?: ModeRadii;
  /** per-unit-length capacitances of the slices (/ε0): [gap, plane] per mode */
  cGap: number[];
  cPlane: number[];
}

const radiusFrom = (a: number, q: number) => (q > 1e-9 ? a * Math.exp((2 * Math.PI) / q) : Infinity);

/** Equivalent shell and antipad radii for the single via or the odd/even modes of a pair. */
export function equivalentRadii(p: ViaParams, g: ViaGeom): Equivalent {
  const a = g.a;
  const rAp = p.antipad / 2;
  const nG = gndPositions(p).length;
  if (!p.diff) {
    if (nG === 0) throw new SliceError(tl('Mindestens ein Masse-Via als Rückstrompfad nötig'));
    const gs = solveBem(gapBodies(p, a), [[1]]);
    const q = gs.Q[0][0];
    const R = radiusFrom(a, q);
    return { odd: { R, rAp }, cGap: [q], cPlane: [(2 * Math.PI) / Math.log(rAp / a)] };
  }
  // pair: odd (+1/−1) and even (+1/+1) excitation
  const gs = solveBem(gapBodies(p, a), [[1, -1], [1, 1]]);
  const ps = solveBem(planeBodies(p, a, rAp), [[1, -1], [1, 1]]);
  const qgo = gs.Q[0][0], qge = gs.Q[1][0];
  const qpo = ps.Q[0][0], qpe = ps.Q[1][0];
  const odd = { R: radiusFrom(a, qgo), rAp: Math.min(radiusFrom(a, qpo), radiusFrom(a, qgo)) };
  const even = nG > 0 ? { R: radiusFrom(a, qge), rAp: Math.min(radiusFrom(a, qpe), radiusFrom(a, qge)) } : undefined;
  return { odd, even, cGap: [qgo, qge], cPlane: [qpo, qpe] };
}

/** Half-size of the region the top view shows (mm, around the pair centre). */
export function topExtent(p: ViaParams): number {
  let ext = Math.max(p.antipad / 2, p.pad / 2) + (p.diff ? p.pitch / 2 : 0);
  for (const [x, y] of gndPositions(p)) ext = Math.max(ext, Math.hypot(x, y) + p.gndDrill / 2);
  return ext * 1.18;
}
