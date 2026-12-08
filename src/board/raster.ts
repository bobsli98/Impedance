// The copper of each layer painted into a grid of cells, each holding the net
// of the copper there (net index + 1, 0 for no copper). Queries are then a
// look-up: is there copper at this point, of which net. The cell size follows
// the board size so that all layers together stay within a memory budget.

import type { Board, Shape } from './types';

export interface Grid {
  x0: number;
  y0: number;
  /** cell size (mm) */
  c: number;
  nx: number;
  ny: number;
}

/** cells for all layers together: 2 bytes each */
export const CELL_BUDGET = 24e6;
const MIN_CELL = 0.02;

export function makeGrid(bbox: [number, number, number, number], layers: number, budget = CELL_BUDGET): Grid {
  const m = 0.5;
  const x0 = bbox[0] - m, y0 = bbox[1] - m;
  const w = Math.max(bbox[2] - bbox[0] + 2 * m, 1), h = Math.max(bbox[3] - bbox[1] + 2 * m, 1);
  const per = budget / Math.max(1, layers);
  let c = Math.max(MIN_CELL, Math.sqrt((w * h) / per));
  // a round size: 0.02, 0.025, 0.03, 0.04, 0.05, 0.06, 0.08, 0.1, 0.125 …
  const steps = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const dec = Math.pow(10, Math.floor(Math.log10(c)));
  c = dec * (steps.find((s) => s * dec >= c - 1e-12) ?? 10);
  return { x0, y0, c, nx: Math.ceil(w / c), ny: Math.ceil(h / c) };
}

/** even-odd fill of polygon rings with value v (cell centres inside are set) */
export function fillRings(g: Grid, out: Uint16Array, rings: Float64Array[], v: number): void {
  // edges in cell coordinates: a cell (i, j) has its centre at (i, j)
  let ne = 0;
  for (const r of rings) ne += r.length / 2;
  const ey0 = new Float64Array(ne), ey1 = new Float64Array(ne), ex = new Float64Array(ne), es = new Float64Array(ne);
  let k = 0, ymin = Infinity, ymax = -Infinity;
  const ic = 1 / g.c;
  for (const r of rings) {
    const n = r.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      let xa = (r[2 * i] - g.x0) * ic - 0.5, ya = (r[2 * i + 1] - g.y0) * ic - 0.5;
      let xb = (r[2 * j] - g.x0) * ic - 0.5, yb = (r[2 * j + 1] - g.y0) * ic - 0.5;
      if (ya === yb) continue;
      if (ya > yb) [xa, ya, xb, yb] = [xb, yb, xa, ya];
      ey0[k] = ya;
      ey1[k] = yb;
      es[k] = (xb - xa) / (yb - ya);
      ex[k] = xa;
      k++;
      if (ya < ymin) ymin = ya;
      if (yb > ymax) ymax = yb;
    }
  }
  if (!k) return;
  const order = Array.from({ length: k }, (_, i) => i).sort((a, b) => ey0[a] - ey0[b]);
  const j0 = Math.max(0, Math.ceil(ymin)), j1 = Math.min(g.ny - 1, Math.floor(ymax));
  let next = 0;
  let active: number[] = [];
  const xs: number[] = [];
  for (let j = j0; j <= j1; j++) {
    while (next < k && ey0[order[next]] <= j) active.push(order[next++]);
    // half-open edges [y0, y1): a vertex on the row counts once
    active = active.filter((e) => ey1[e] > j);
    if (active.length < 2) continue;
    xs.length = 0;
    for (const e of active) if (ey0[e] <= j) xs.push(ex[e] + (j - ey0[e]) * es[e]);
    xs.sort((a, b) => a - b);
    const row = j * g.nx;
    for (let p = 0; p + 1 < xs.length; p += 2) {
      const i0 = Math.max(0, Math.ceil(xs[p])), i1 = Math.min(g.nx - 1, Math.floor(xs[p + 1]));
      if (i1 >= i0) out.fill(v, row + i0, row + i1 + 1);
    }
  }
}

export function fillCircle(g: Grid, out: Uint16Array, x: number, y: number, r: number, v: number): void {
  const ic = 1 / g.c;
  const cx = (x - g.x0) * ic - 0.5, cy = (y - g.y0) * ic - 0.5, rr = Math.max(r * ic, 0.5);
  const j0 = Math.max(0, Math.ceil(cy - rr)), j1 = Math.min(g.ny - 1, Math.floor(cy + rr));
  for (let j = j0; j <= j1; j++) {
    const h = Math.sqrt(Math.max(0, rr * rr - (j - cy) * (j - cy)));
    const i0 = Math.max(0, Math.ceil(cx - h)), i1 = Math.min(g.nx - 1, Math.floor(cx + h));
    if (i1 >= i0) out.fill(v, j * g.nx + i0, j * g.nx + i1 + 1);
  }
}

export function fillShape(g: Grid, out: Uint16Array, s: Shape, v: number): void {
  if (s.k === 'poly') fillRings(g, out, s.rings, v);
  else if (s.k === 'circle') fillCircle(g, out, s.x, s.y, s.r, v);
  else {
    fillCircle(g, out, s.x1, s.y1, s.r, v);
    fillCircle(g, out, s.x2, s.y2, s.r, v);
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1, L = Math.hypot(dx, dy);
    if (L > 0) {
      // at least one cell wide, so that a thin stroke is not lost between cell centres
      const r = Math.max(s.r, g.c * 0.5);
      const nx = (-dy / L) * r, ny = (dx / L) * r;
      fillRings(g, out, [new Float64Array([s.x1 + nx, s.y1 + ny, s.x2 + nx, s.y2 + ny, s.x2 - nx, s.y2 - ny, s.x1 - nx, s.y1 - ny])], v);
    }
  }
}

/**
 * Paint every copper layer. A negative layer starts as copper over the whole
 * outline (net `planeNet[i]`), and what is drawn on it clears.
 */
export function paintLayers(b: Board, g: Grid, planeNet: number[]): Uint16Array[] {
  const cells = g.nx * g.ny;
  const MAXV = 65535;
  const val = (net: number) => Math.min(net + 1, MAXV);
  return b.copper.map((l, i) => {
    const out = new Uint16Array(cells);
    if (l.negative) {
      if (b.outline.length) fillRings(g, out, b.outline, val(planeNet[i]));
      else out.fill(val(planeNet[i]));
    }
    for (const p of l.paint) fillShape(g, out, p.shape, p.pos ? val(p.net) : 0);
    return out;
  });
}

/** raster value at a point (net + 1, 0 = no copper or outside) */
export function at(g: Grid, r: Uint16Array, x: number, y: number): number {
  const i = Math.floor((x - g.x0) / g.c), j = Math.floor((y - g.y0) / g.c);
  if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) return 0;
  return r[j * g.nx + i];
}
