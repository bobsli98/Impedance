// Plane cuts through the 3D field for the side and the top view: potential
// and |E| on the nodes of the cut, and which cells of the cut are copper.

import { CELL_DIEL, type Field3D } from '../field3d';
import { findCell, weightedPercentile, lut } from './draw';
import type { Colormap } from '../../app/store';

export interface Slice2D {
  /** node coordinates: horizontal and vertical axis of the picture (mm) */
  h: Float64Array;
  v: Float64Array;
  /** per node, row-major by v */
  phi: Float32Array;
  e: Float32Array;
  /** per cell: 1 = copper */
  mask: Uint8Array;
  /** per node: touches the dielectric (has an |E| value) */
  valid: Uint8Array;
  /** 99th percentile of |E| (colour scale), potential range */
  eref: number;
  lo: number;
  hi: number;
}

/** |E| of every 3D cell from the average gradient over its edges (NaN in copper). */
function cellE(f: Field3D): Float32Array {
  const { x, y, z, phi, cell } = f;
  const nx = x.length, ny = y.length, nxy = nx * ny;
  const cx = nx - 1, cy = ny - 1, cz = z.length - 1;
  const out = new Float32Array(cx * cy * cz);
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        const q = (k * cy + j) * cx + i;
        if (cell[q] !== CELL_DIEL) {
          out[q] = NaN;
          continue;
        }
        const n = (k * ny + j) * nx + i;
        const a = phi[n], b = phi[n + 1], c = phi[n + nx], d = phi[n + nx + 1];
        const e = phi[n + nxy], f1 = phi[n + nxy + 1], g = phi[n + nxy + nx], h = phi[n + nxy + nx + 1];
        const ex = (b - a + d - c + f1 - e + h - g) / (4 * (x[i + 1] - x[i]));
        const ey = (c - a + d - b + g - e + h - f1) / (4 * (y[j + 1] - y[j]));
        const ez = (e - a + f1 - b + g - c + h - d) / (4 * (z[k + 1] - z[k]));
        out[q] = Math.hypot(ex, ey, ez);
      }
  return out;
}

const cache = new WeakMap<Field3D, Float32Array>();
function cellEOf(f: Field3D): Float32Array {
  let e = cache.get(f);
  if (!e) cache.set(f, (e = cellE(f)));
  return e;
}

/** From |E| per 2D cell (NaN = copper) to nodes, plus the colour reference. */
function finish(h: Float64Array, v: Float64Array, phi: Float32Array, ce: Float32Array): Slice2D {
  const nh = h.length, nv = v.length, ch = nh - 1;
  const e = new Float32Array(nh * nv), wsum = new Float32Array(nh * nv);
  const mask = new Uint8Array(ch * (nv - 1));
  const vals: number[] = [], ws: number[] = [];
  for (let k = 0; k < nv - 1; k++)
    for (let i = 0; i < ch; i++) {
      const q = k * ch + i;
      const m = ce[q];
      if (!isFinite(m)) {
        mask[q] = 1;
        continue;
      }
      vals.push(m);
      ws.push((h[i + 1] - h[i]) * (v[k + 1] - v[k]));
      const n = k * nh + i;
      for (const nn of [n, n + 1, n + nh, n + nh + 1]) {
        e[nn] += m;
        wsum[nn] += 1;
      }
    }
  const valid = new Uint8Array(nh * nv);
  for (let n = 0; n < e.length; n++) {
    valid[n] = wsum[n] > 0 ? 1 : 0;
    e[n] = wsum[n] > 0 ? e[n] / wsum[n] : 0;
  }
  let lo = Infinity, hi = -Infinity;
  for (const p of phi) {
    if (p < lo) lo = p;
    if (p > hi) hi = p;
  }
  return { h, v, phi, e, mask, valid, eref: weightedPercentile(vals, ws, 0.99) || 1, lo, hi };
}

/** Vertical cut along the traces through the (+) via. */
export function sideSlice(f: Field3D): Slice2D {
  const { x, y, z, phi } = f;
  const nx = x.length, ny = y.length, nz = z.length;
  const cx = nx - 1, cy = ny - 1;
  const ce3 = cellEOf(f);
  const alongX = f.axis === 'x';
  const at = alongX ? findCell(y, f.cut + 1e-12) : findCell(x, f.cut + 1e-12);
  // the cut sits on a grid line: cells on both sides
  const line = alongX ? (Math.abs(y[at] - f.cut) < Math.abs(y[at + 1] - f.cut) ? at : at + 1) : Math.abs(x[at] - f.cut) < Math.abs(x[at + 1] - f.cut) ? at : at + 1;
  const h = alongX ? x : y;
  const nh = h.length;
  const p2 = new Float32Array(nh * nz);
  for (let k = 0; k < nz; k++) for (let a = 0; a < nh; a++) p2[k * nh + a] = alongX ? phi[(k * ny + line) * nx + a] : phi[(k * ny + a) * nx + line];
  const ce = new Float32Array((nh - 1) * (nz - 1));
  for (let k = 0; k < nz - 1; k++)
    for (let a = 0; a < nh - 1; a++) {
      let s = 0, c = 0, metal = false;
      for (const side of [line - 1, line]) {
        if (side < 0 || side >= (alongX ? cy : cx)) continue;
        const q = alongX ? (k * cy + side) * cx + a : (k * cy + a) * cx + side;
        const m = ce3[q];
        if (isFinite(m)) {
          s += m;
          c++;
        } else metal = true;
      }
      ce[k * (nh - 1) + a] = metal || !c ? NaN : s / c;
    }
  return finish(Float64Array.from(h), Float64Array.from(z), p2, ce);
}

/** Horizontal cut at height zc. */
export function topSlice(f: Field3D, zc: number): Slice2D {
  const { x, y, z, phi } = f;
  const nx = x.length, ny = y.length, nxy = nx * ny;
  const cx = nx - 1, cy = ny - 1;
  const k = findCell(z, zc);
  const t = Math.min(1, Math.max(0, (zc - z[k]) / (z[k + 1] - z[k])));
  const p2 = new Float32Array(nxy);
  for (let n = 0; n < nxy; n++) p2[n] = (1 - t) * phi[k * nxy + n] + t * phi[(k + 1) * nxy + n];
  const ce3 = cellEOf(f);
  const ce = ce3.slice(k * cx * cy, (k + 1) * cx * cy);
  return finish(Float64Array.from(x), Float64Array.from(y), p2, ce);
}

/**
 * Paint a cut into a canvas of w × h pixels; world(px, py) gives the cut
 * coordinates of a pixel centre. Copper and points outside stay transparent.
 */
export function paintSlice(
  s: Slice2D,
  mode: 'emag' | 'potential',
  colormap: Colormap,
  log: boolean,
  w: number,
  h: number,
  world: (px: number, py: number) => [number, number],
): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w));
  cv.height = Math.max(1, Math.round(h));
  const ctx = cv.getContext('2d')!;
  const im = ctx.createImageData(cv.width, cv.height);
  const L = lut(colormap);
  const nh = s.h.length, ch = nh - 1;
  const h0 = s.h[0], h1 = s.h[nh - 1], v0 = s.v[0], v1 = s.v[s.v.length - 1];
  const vals = mode === 'potential' ? s.phi : s.e;
  const span = s.hi - s.lo || 1;
  for (let py = 0; py < cv.height; py++)
    for (let px = 0; px < cv.width; px++) {
      const [a, b] = world(px + 0.5, py + 0.5);
      if (a < h0 || a > h1 || b < v0 || b > v1) continue;
      const i = findCell(s.h, a), k = findCell(s.v, b);
      const ta = (a - s.h[i]) / (s.h[i + 1] - s.h[i]), tb = (b - s.v[k]) / (s.v[k + 1] - s.v[k]);
      const n = k * nh + i;
      let val: number;
      if (!s.mask[k * ch + i] || mode === 'potential') val = (1 - tb) * ((1 - ta) * vals[n] + ta * vals[n + 1]) + tb * ((1 - ta) * vals[n + nh] + ta * vals[n + nh + 1]);
      else {
        // a copper cell of the staircase: carry the field of its surface nodes in, the drawn copper covers the rest
        const w0 = (1 - tb) * (1 - ta) * s.valid[n], w1 = (1 - tb) * ta * s.valid[n + 1], w2 = tb * (1 - ta) * s.valid[n + nh], w3 = tb * ta * s.valid[n + nh + 1];
        const ws = w0 + w1 + w2 + w3;
        if (ws < 1e-6) continue;
        val = (w0 * vals[n] + w1 * vals[n + 1] + w2 * vals[n + nh] + w3 * vals[n + nh + 1]) / ws;
      }
      let t: number;
      if (mode === 'potential') t = (val - s.lo) / span;
      else {
        const r = val / s.eref;
        t = log ? 1 + Math.log10(Math.max(r, 1e-6)) / 2.5 : r;
      }
      const c = Math.round(Math.min(1, Math.max(0, t)) * 255) * 3;
      const o = (py * cv.width + px) * 4;
      im.data[o] = L[c];
      im.data[o + 1] = L[c + 1];
      im.data[o + 2] = L[c + 2];
      im.data[o + 3] = 255;
    }
  ctx.putImageData(im, 0, 0);
  return cv;
}

/** Potential and |E| at a point of a cut (for the tooltip). */
export function probe(s: Slice2D, a: number, b: number): { phi: number; e: number } | null {
  const nh = s.h.length;
  if (a < s.h[0] || a > s.h[nh - 1] || b < s.v[0] || b > s.v[s.v.length - 1]) return null;
  const i = findCell(s.h, a), k = findCell(s.v, b);
  if (s.mask[k * (nh - 1) + i]) return null;
  const ta = (a - s.h[i]) / (s.h[i + 1] - s.h[i]), tb = (b - s.v[k]) / (s.v[k + 1] - s.v[k]);
  const n = k * nh + i;
  const at = (arr: Float32Array) => (1 - tb) * ((1 - ta) * arr[n] + ta * arr[n + 1]) + tb * ((1 - ta) * arr[n + nh] + ta * arr[n + nh + 1]);
  return { phi: at(s.phi), e: at(s.e) };
}
