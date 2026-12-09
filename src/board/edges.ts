// The outlines of the copper drawn on each layer, bucketed, so that a gap
// beside a trace can be measured on the drawn geometry and not only to the
// raster cell: where a ray from the trace's edge crosses an outline.

import type { Board } from './types';

/** bucket size (mm) */
const EB = 0.5;

interface LayerIx {
  /** first item of each bucket (CSR), one more entry than buckets */
  start: Int32Array;
  items: Int32Array;
  /** per item: 0 polygon edge (x1 y1 x2 y2), 1 circle (x y r), 2 stroke with round ends (x1 y1 x2 y2 r) */
  kind: Uint8Array;
  paint: Int32Array;
  geo: Float64Array;
  stamp: Int32Array;
  mark: number;
}

export type CrossingsFn = (L: number, x: number, y: number, nx: number, ny: number, s0: number, s1: number, net: number) => number[];

export function makeEdges(b: Board): CrossingsFn {
  const [bx0, by0, bx1, by1] = b.bbox;
  const nxB = Math.max(1, Math.ceil((bx1 - bx0) / EB) + 1);
  const nyB = Math.max(1, Math.ceil((by1 - by0) / EB) + 1);
  const bi = (x: number) => Math.min(nxB - 1, Math.max(0, Math.floor((x - bx0) / EB)));
  const bj = (y: number) => Math.min(nyB - 1, Math.max(0, Math.floor((y - by0) / EB)));
  const built: (LayerIx | null)[] = b.copper.map(() => null);

  const build = (L: number): LayerIx => {
    const kind: number[] = [], paint: number[] = [], geo: number[] = [];
    b.copper[L].paint.forEach((p, pi) => {
      const s = p.shape;
      if (s.k === 'poly') {
        for (const r of s.rings) {
          const n = r.length / 2;
          for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            kind.push(0);
            paint.push(pi);
            geo.push(r[2 * i], r[2 * i + 1], r[2 * j], r[2 * j + 1], 0);
          }
        }
      } else if (s.k === 'circle') {
        kind.push(1);
        paint.push(pi);
        geo.push(s.x, s.y, s.r, 0, 0);
      } else {
        kind.push(2);
        paint.push(pi);
        geo.push(s.x1, s.y1, s.x2, s.y2, s.r);
      }
    });
    const n = kind.length;
    const g = Float64Array.from(geo);
    const box = (k: number): [number, number, number, number] => {
      const o = 5 * k;
      if (kind[k] === 1) return [bi(g[o] - g[o + 2]), bj(g[o + 1] - g[o + 2]), bi(g[o] + g[o + 2]), bj(g[o + 1] + g[o + 2])];
      const r = g[o + 4];
      return [bi(Math.min(g[o], g[o + 2]) - r), bj(Math.min(g[o + 1], g[o + 3]) - r), bi(Math.max(g[o], g[o + 2]) + r), bj(Math.max(g[o + 1], g[o + 3]) + r)];
    };
    const start = new Int32Array(nxB * nyB + 1);
    for (let k = 0; k < n; k++) {
      const [i0, j0, i1, j1] = box(k);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) start[j * nxB + i + 1]++;
    }
    for (let q = 0; q < nxB * nyB; q++) start[q + 1] += start[q];
    const fill = start.slice(0, nxB * nyB);
    const items = new Int32Array(start[nxB * nyB]);
    for (let k = 0; k < n; k++) {
      const [i0, j0, i1, j1] = box(k);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) items[fill[j * nxB + i]++] = k;
    }
    return { start, items, kind: Uint8Array.from(kind), paint: Int32Array.from(paint), geo: g, stamp: new Int32Array(n), mark: 0 };
  };

  /**
   * Distances s along the ray (x, y) + s·(nx, ny), s0 ≤ s ≤ s1, at which it
   * crosses the outline of copper of `net` drawn on layer L, or of anything
   * cleared there, sorted.
   */
  return (L, x, y, nx, ny, s0, s1, net) => {
    const ix = (built[L] ??= build(L));
    const paints = b.copper[L].paint;
    const out: number[] = [];
    const xa = x + nx * s0, ya = y + ny * s0, xb = x + nx * s1, yb = y + ny * s1;
    const i0 = bi(Math.min(xa, xb)), i1 = bi(Math.max(xa, xb)), j0 = bj(Math.min(ya, yb)), j1 = bj(Math.max(ya, yb));
    const mark = ++ix.mark;
    const g = ix.geo;
    const take = (s: number) => {
      if (s >= s0 && s <= s1) out.push(s);
    };
    // the ray against a line segment
    const seg = (ax: number, ay: number, bx: number, by: number) => {
      const ex = bx - ax, ey = by - ay;
      const den = nx * ey - ny * ex;
      if (Math.abs(den) < 1e-12) return;
      const dx = ax - x, dy = ay - y;
      const s = (dx * ey - dy * ex) / den;
      const t = (dx * ny - dy * nx) / den;
      if (t >= 0 && t <= 1) take(s);
    };
    // the ray against a circle: both crossings, or only those where the point lies on the outline of a stroke
    const circ = (cx: number, cy: number, r: number, keep?: (s: number) => boolean) => {
      const dx = x - cx, dy = y - cy;
      const bb = dx * nx + dy * ny, cc = dx * dx + dy * dy - r * r;
      const disc = bb * bb - cc;
      if (disc < 0) return;
      const sq = Math.sqrt(disc);
      for (const s of [-bb - sq, -bb + sq]) if (!keep || keep(s)) take(s);
    };
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const q = j * nxB + i;
        for (let a = ix.start[q]; a < ix.start[q + 1]; a++) {
          const k = ix.items[a];
          if (ix.stamp[k] === mark) continue;
          ix.stamp[k] = mark;
          const p = paints[ix.paint[k]];
          if (p.pos && p.net !== net) continue;
          const o = 5 * k;
          if (ix.kind[k] === 0) seg(g[o], g[o + 1], g[o + 2], g[o + 3]);
          else if (ix.kind[k] === 1) circ(g[o], g[o + 1], g[o + 2]);
          else {
            const x1 = g[o], y1 = g[o + 1], x2 = g[o + 2], y2 = g[o + 3], r = g[o + 4];
            const L2 = Math.hypot(x2 - x1, y2 - y1);
            // the end circles count where they are outside the straight part
            const beyond = (cx: number, cy: number, ox: number, oy: number) => (s: number) => (x + nx * s - cx) * (cx - ox) + (y + ny * s - cy) * (cy - oy) >= 0;
            circ(x1, y1, r, L2 > 0 ? beyond(x1, y1, x2, y2) : undefined);
            if (L2 > 0) {
              circ(x2, y2, r, beyond(x2, y2, x1, y1));
              const px = (-(y2 - y1) / L2) * r, py = ((x2 - x1) / L2) * r;
              seg(x1 + px, y1 + py, x2 + px, y2 + py);
              seg(x1 - px, y1 - py, x2 - px, y2 - py);
            }
          }
        }
      }
    return out.sort((p, q) => p - q);
  };
}
