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

import { solveBem, evalField, type Body, type BemSolution } from './bem';
import type { ViaParams, SliceField } from './types';
import type { ViaGeom } from './geometry';
import type { ModeRadii } from './rz';

export class SliceError extends Error {}

/** Return-via centres. Single via: on a circle; pair: evenly along a stadium around both barrels, starting on the pair axis. */
export function gndPositions(p: ViaParams): [number, number][] {
  const n = Math.max(0, Math.round(p.gnd));
  const d = p.gndDist;
  const out: [number, number][] = [];
  if (!p.diff) {
    for (let k = 0; k < n; k++) out.push([d * Math.cos((2 * Math.PI * k) / n), d * Math.sin((2 * Math.PI * k) / n)]);
    return out;
  }
  const hl = p.pitch / 2;
  const arc = Math.PI * d, P = 4 * hl + 2 * arc;
  for (let k = 0; k < n; k++) {
    let s = (k * P) / n;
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

export function sigCentres(p: ViaParams): [number, number][] {
  return p.diff ? [[-p.pitch / 2, 0], [p.pitch / 2, 0]] : [[0, 0]];
}

/** Geometric checks of the horizontal layout. */
export function checkLayout(p: ViaParams, g: ViaGeom): string[] {
  const warn: string[] = [];
  const a = g.a, ag = p.gndDrill / 2, rAp = p.antipad / 2;
  const sig = sigCentres(p), gnd = gndPositions(p);
  if (p.diff) {
    if (!(p.pitch > p.pad)) throw new SliceError('Pitch muss größer als der Pad-Durchmesser sein');
    if (p.antipadShape === 'round' && !(p.pitch > p.antipad)) throw new SliceError('Runde Antipads überlappen – gemeinsames ovales Antipad wählen oder Pitch vergrößern');
  }
  if (gnd.length) {
    if (!(ag > 0)) throw new SliceError('Bohrdurchmesser der Masse-Vias muss positiv sein');
    const clear = Math.max(rAp, ...g.holes.map((h) => h.r));
    for (const [gx, gy] of gnd) {
      for (const [sx, sy] of sig) {
        const dd = Math.hypot(gx - sx, gy - sy);
        if (!(dd > Math.max(a, g.rPad) + ag)) throw new SliceError('Masse-Via berührt das Signal-Via');
        if (!(dd - ag > rAp)) throw new SliceError('Masse-Vias liegen im Antipad – Abstand vergrößern oder Antipad verkleinern');
        if (!(dd - ag > clear)) warn.push('Masse-Vias liegen in der Rückbohrung');
      }
    }
    for (let i = 0; i < gnd.length; i++)
      for (let j = i + 1; j < gnd.length; j++)
        if (!(Math.hypot(gnd[i][0] - gnd[j][0], gnd[i][1] - gnd[j][1]) > 2 * ag)) throw new SliceError('Masse-Vias überlappen sich');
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
  gapSol?: BemSolution;
  planeSol?: BemSolution;
}

const radiusFrom = (a: number, q: number) => (q > 1e-9 ? a * Math.exp((2 * Math.PI) / q) : Infinity);

/** Equivalent shell and antipad radii for the single via or the odd/even modes of a pair. */
export function equivalentRadii(p: ViaParams, g: ViaGeom, keep = false): Equivalent {
  const a = g.a;
  const rAp = p.antipad / 2;
  const nG = gndPositions(p).length;
  if (!p.diff) {
    if (nG === 0) throw new SliceError('Mindestens ein Masse-Via als Rückstrompfad nötig');
    const gs = solveBem(gapBodies(p, a), [[1]]);
    const q = gs.Q[0][0];
    const R = radiusFrom(a, q);
    return { odd: { R, rAp }, cGap: [q], cPlane: [(2 * Math.PI) / Math.log(rAp / a)], gapSol: keep ? gs : undefined };
  }
  // pair: odd (+1/−1) and even (+1/+1) excitation
  const gs = solveBem(gapBodies(p, a), [[1, -1], [1, 1]]);
  const ps = solveBem(planeBodies(p, a, rAp), [[1, -1], [1, 1]]);
  const qgo = gs.Q[0][0], qge = gs.Q[1][0];
  const qpo = ps.Q[0][0], qpe = ps.Q[1][0];
  const odd = { R: radiusFrom(a, qgo), rAp: Math.min(radiusFrom(a, qpo), radiusFrom(a, qgo)) };
  const even = nG > 0 ? { R: radiusFrom(a, qge), rAp: Math.min(radiusFrom(a, qpe), radiusFrom(a, qge)) } : undefined;
  return { odd, even, cGap: [qgo, qge], cPlane: [qpo, qpe], gapSol: keep ? gs : undefined, planeSol: keep ? ps : undefined };
}

/** Half-size of the region the top view shows (mm, around the pair centre). */
export function topExtent(p: ViaParams): number {
  let ext = Math.max(p.antipad / 2, p.pad / 2) + (p.diff ? p.pitch / 2 : 0);
  for (const [x, y] of gndPositions(p)) ext = Math.max(ext, Math.hypot(x, y) + p.gndDrill / 2);
  return ext * 1.18;
}

/** Sample |E| and φ on a grid of ±1.8·half × ±half, wide enough to fill the top view. */
export function sampleSlice(sol: BemSolution, exc: number, bodies: Body[], interior: boolean, label: string, half: number, maxN = 170): SliceField {
  const hx = 1.8 * half, hy = half;
  const dx = (2 * hx) / maxN;
  const nx = Math.ceil((2 * hx) / dx) + 1, ny = Math.ceil((2 * hy) / dx) + 1;
  const x0 = -((nx - 1) * dx) / 2, y0 = -((ny - 1) * dx) / 2;
  const e = new Float32Array(nx * ny), phi = new Float32Array(nx * ny);
  const inside = (b: Body, x: number, y: number) => {
    const c = b.curve;
    if (c.kind === 'circle') return Math.hypot(x - c.cx, y - c.cy) < c.r;
    const qx = Math.max(Math.abs(x - c.cx) - c.hl, 0);
    return Math.hypot(qx, y - c.cy) < c.r;
  };
  const holes = bodies.filter((b) => b.cond === 0 && interior);
  const solids = bodies.filter((b) => !(b.cond === 0 && interior));
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * dx, y = y0 + j * dx;
      const k = j * nx + i;
      const blocked = solids.some((b) => inside(b, x, y)) || (holes.length > 0 && !holes.some((b) => inside(b, x, y)));
      if (blocked) {
        e[k] = NaN;
        phi[k] = NaN;
        continue;
      }
      const f = evalField(sol, exc, x, y);
      e[k] = Math.hypot(f.ex, f.ey);
      phi[k] = f.phi;
    }
  }
  return { x0, y0, dx, nx, ny, e, phi, label };
}

export function sliceBodies(p: ViaParams, g: ViaGeom): { gap: Body[]; plane: Body[] } {
  return { gap: gapBodies(p, g.a), plane: planeBodies(p, g.a, p.antipad / 2) };
}
