import type { FieldData, Structure } from '../core/types';
import { traceCorners } from '../core/structure';

export type ScalarKind = 'emag' | 'potential' | 'energy';

/**
 * Voltage of a conductor (1, 2, …) in a field mode. The modes are told apart
 * by their voltages, never by their names: those are translated.
 */
export function modeVoltage(field: FieldData, mode: number, cond: number): number {
  const w = field.modeW?.[mode];
  return w ? (w[cond - 1] ?? 0) : cond === 1 ? 1 : 0;
}

/** Potential range of a field mode. */
export function potentialRange(field: FieldData, mode: number): [number, number] {
  if (field.ranges?.[mode]) return field.ranges[mode];
  const w = field.modeW?.[mode] ?? [1];
  return [Math.min(0, ...w), Math.max(0, ...w)];
}

function percentile(vals: Float32Array | number[], q: number): number {
  const a = Array.from(vals).filter((v) => isFinite(v) && v > 0).sort((x, y) => x - y);
  if (!a.length) return 1;
  return a[Math.min(a.length - 1, Math.floor(q * (a.length - 1)))];
}

export interface ScalarField {
  values: Float32Array;
  range: [number, number];
  /** physical (non-log) range for the legend */
  legend: [number, number];
  log: boolean;
  unit: string;
}

/**
 * Nodal scalar for display. `roi` restricts the statistics for the colour range
 * to the interesting region around the conductors.
 */
export function scalarField(
  field: FieldData,
  mode: number,
  kind: ScalarKind,
  log: boolean,
  roi: { x0: number; x1: number; y0: number; y1: number },
): ScalarField {
  const N = field.xy.length / 2;
  if (kind === 'potential') {
    const r = potentialRange(field, mode);
    return { values: field.phi[mode], range: r, legend: r, log: false, unit: 'V' };
  }
  let v: Float32Array;
  if (kind === 'emag') v = field.emag[mode];
  else {
    // energy density er*|E|^2 averaged to the nodes
    const et = field.eTri[mode];
    const ez = field.ezTri?.[mode];
    const tri = field.tri;
    const acc = new Float64Array(N), w = new Float64Array(N);
    const nt = tri.length / 3;
    for (let t = 0; t < nt; t++) {
      const ex = et[2 * t], ey = et[2 * t + 1], ezt = ez ? ez[t] : 0;
      const e2 = (ex * ex + ey * ey + ezt * ezt) * field.erTri[t];
      if (e2 === 0) continue;
      const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
      const xa = field.xy[2 * a], ya = field.xy[2 * a + 1];
      const ar = Math.abs((field.xy[2 * b] - xa) * (field.xy[2 * c + 1] - ya) - (field.xy[2 * c] - xa) * (field.xy[2 * b + 1] - ya));
      acc[a] += e2 * ar; w[a] += ar;
      acc[b] += e2 * ar; w[b] += ar;
      acc[c] += e2 * ar; w[c] += ar;
    }
    v = new Float32Array(N);
    for (let n = 0; n < N; n++) v[n] = w[n] > 0 ? acc[n] / w[n] : 0;
  }
  const inRoi: number[] = [];
  for (let n = 0; n < N; n++) {
    const x = field.xy[2 * n], y = field.xy[2 * n + 1];
    if (x >= roi.x0 && x <= roi.x1 && y >= roi.y0 && y <= roi.y1) inRoi.push(v[n]);
  }
  const vmax = percentile(inRoi, kind === 'energy' ? 0.985 : 0.992);
  const decades = kind === 'energy' ? 4 : 2.5;
  if (log) {
    const lo = Math.log10(vmax) - decades;
    const out = new Float32Array(N);
    for (let n = 0; n < N; n++) out[n] = v[n] > 0 ? Math.log10(v[n]) : lo - 1;
    return { values: out, range: [lo, Math.log10(vmax)], legend: [Math.pow(10, lo), vmax], log: true, unit: kind === 'emag' ? 'V/mm' : 'rel.' };
  }
  return { values: v, range: [0, vmax], legend: [0, vmax], log: false, unit: kind === 'emag' ? 'V/mm' : 'rel.' };
}

/** Marching-triangles contour segments [x0,y0,x1,y1,...] for each level. */
export function contourSegments(field: FieldData, values: Float32Array, levels: number[]): Float32Array[] {
  const out: number[][] = levels.map(() => []);
  const { tri, xy } = field;
  const nt = tri.length / 3;
  for (let t = 0; t < nt; t++) {
    const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
    const va = values[a], vb = values[b], vc = values[c];
    const lo = Math.min(va, vb, vc), hi = Math.max(va, vb, vc);
    if (hi - lo < 1e-12) continue;
    for (let li = 0; li < levels.length; li++) {
      const L = levels[li];
      if (L <= lo || L > hi) continue;
      const pts: number[] = [];
      const edge = (i: number, j: number, vi: number, vj: number) => {
        if ((vi < L) !== (vj < L)) {
          const f = (L - vi) / (vj - vi);
          pts.push(xy[2 * i] + f * (xy[2 * j] - xy[2 * i]), xy[2 * i + 1] + f * (xy[2 * j + 1] - xy[2 * i + 1]));
        }
      };
      edge(a, b, va, vb);
      edge(b, c, vb, vc);
      edge(c, a, vc, va);
      if (pts.length >= 4) out[li].push(pts[0], pts[1], pts[2], pts[3]);
    }
  }
  return out.map((o) => Float32Array.from(o));
}

/** Regular sampling grid of the field over a rectangular region (for field lines and hover). */
export class SampleGrid {
  nx: number;
  ny: number;
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  ex: Float32Array;
  ey: Float32Array;
  /** the field across the picture (a cut through a 3D solution), else 0 */
  ez: Float32Array;
  phi: Float32Array;
  er: Float32Array;
  set: Uint8Array;
  /** 0 = free, >0 conductor id, 255 = ground/outside */
  solid: Uint8Array;

  constructor(field: FieldData, st: Structure, mode: number, region: { x0: number; x1: number; y0: number; y1: number }, cell: number) {
    const b = field.bounds;
    const x0 = Math.max(region.x0, b.x0), x1 = Math.min(region.x1, b.x1);
    const y0 = Math.max(region.y0, b.y0), y1 = Math.min(region.y1, b.y1);
    this.nx = Math.max(2, Math.min(1400, Math.ceil((x1 - x0) / cell)));
    this.ny = Math.max(2, Math.min(1000, Math.ceil((y1 - y0) / cell)));
    this.x0 = x0;
    this.y0 = y0;
    this.dx = (x1 - x0) / this.nx;
    this.dy = (y1 - y0) / this.ny;
    const n = this.nx * this.ny;
    this.ex = new Float32Array(n);
    this.ey = new Float32Array(n);
    this.ez = new Float32Array(n);
    this.phi = new Float32Array(n);
    this.er = new Float32Array(n);
    this.set = new Uint8Array(n);
    this.solid = new Uint8Array(n);
    this.rasterize(field, mode);
    this.markSolids(st, !!field.solidTri);
  }

  private rasterize(field: FieldData, mode: number): void {
    const { tri, xy } = field;
    const et = field.eTri[mode];
    const ezt = field.ezTri?.[mode];
    const sol = field.solidTri;
    const ph = field.phi[mode];
    const { nx, ny, x0, y0, dx, dy } = this;
    const nt = tri.length / 3;
    for (let t = 0; t < nt; t++) {
      const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
      const ax = xy[2 * a], ay = xy[2 * a + 1], bx = xy[2 * b], by = xy[2 * b + 1], cx = xy[2 * c], cy = xy[2 * c + 1];
      const minx = Math.min(ax, bx, cx), maxx = Math.max(ax, bx, cx);
      const miny = Math.min(ay, by, cy), maxy = Math.max(ay, by, cy);
      let i0 = Math.ceil((minx - x0) / dx - 0.5), i1 = Math.floor((maxx - x0) / dx - 0.5);
      let k0 = Math.ceil((miny - y0) / dy - 0.5), k1 = Math.floor((maxy - y0) / dy - 0.5);
      if (i1 < 0 || k1 < 0 || i0 >= nx || k0 >= ny) {
        // tiny triangle may still lie in the grid without covering a cell centre
        if (maxx < x0 || maxy < y0 || minx > x0 + nx * dx || miny > y0 + ny * dy) continue;
      }
      const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (det === 0) continue;
      const exv = et[2 * t], eyv = et[2 * t + 1], ezv = ezt ? ezt[t] : 0;
      // a cut through a 3D solution: the grounded parts of the planes come from its cells
      const gnd = sol && sol[t] === 255 ? 255 : 0;
      const er = field.erTri[t];
      let hit = false;
      i0 = Math.max(0, i0); k0 = Math.max(0, k0);
      i1 = Math.min(nx - 1, i1); k1 = Math.min(ny - 1, k1);
      for (let k = k0; k <= k1; k++) {
        const py = y0 + (k + 0.5) * dy;
        for (let i = i0; i <= i1; i++) {
          const px = x0 + (i + 0.5) * dx;
          const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det;
          const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det;
          const l3 = 1 - l1 - l2;
          if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
          const n = k * nx + i;
          this.ex[n] = exv;
          this.ey[n] = eyv;
          this.ez[n] = ezv;
          this.er[n] = er;
          this.phi[n] = l1 * ph[a] + l2 * ph[b] + l3 * ph[c];
          this.set[n] = 1;
          this.solid[n] = gnd;
          hit = true;
        }
      }
      if (!hit) {
        const gx = Math.floor(((ax + bx + cx) / 3 - x0) / dx), gy = Math.floor(((ay + by + cy) / 3 - y0) / dy);
        if (gx >= 0 && gy >= 0 && gx < nx && gy < ny) {
          const n = gy * nx + gx;
          if (!this.set[n]) {
            this.ex[n] = exv;
            this.ey[n] = eyv;
            this.ez[n] = ezv;
            this.solid[n] = gnd;
            this.er[n] = er;
            this.phi[n] = (ph[a] + ph[b] + ph[c]) / 3;
            this.set[n] = 2;
          }
        }
      }
    }
  }

  private markSolids(st: Structure, fromCells: boolean): void {
    const { nx, ny, x0, y0, dx, dy } = this;
    for (let k = 0; !fromCells && k < ny; k++) {
      const y = y0 + (k + 0.5) * dy;
      for (let i = 0; i < nx; i++) {
        const n = k * nx + i;
        if (y <= 0 || (st.topGround !== null && y >= st.topGround)) this.solid[n] = 255;
      }
    }
    for (const tr of st.traces) {
      const c = traceCorners(tr);
      const yb = tr.yb, yt = tr.yb + tr.t;
      const kb = Math.max(0, Math.floor((yb - y0) / dy)), kt = Math.min(ny - 1, Math.ceil((yt - y0) / dy));
      for (let k = kb; k <= kt; k++) {
        const y = y0 + (k + 0.5) * dy;
        let xl: number, xr: number;
        if (tr.t > 0) {
          if (y < yb - dy * 0.5 || y > yt + dy * 0.5) continue;
          const s = Math.min(1, Math.max(0, (y - yb) / tr.t));
          xl = c[0][0] + (c[3][0] - c[0][0]) * s;
          xr = c[1][0] + (c[2][0] - c[1][0]) * s;
        } else {
          if (Math.abs(y - yb) > dy) continue;
          xl = c[0][0];
          xr = c[1][0];
        }
        const i0 = Math.max(0, Math.floor((xl - x0) / dx)), i1 = Math.min(nx - 1, Math.floor((xr - x0) / dx));
        for (let i = i0; i <= i1; i++) this.solid[k * nx + i] = tr.ground ? 255 : tr.cond;
      }
    }
  }

  index(x: number, y: number): number {
    const i = Math.floor((x - this.x0) / this.dx), k = Math.floor((y - this.y0) / this.dy);
    if (i < 0 || k < 0 || i >= this.nx || k >= this.ny) return -1;
    return k * this.nx + i;
  }

  /** Bilinear E-field (ignoring solid cells). */
  sampleE(x: number, y: number, out: { ex: number; ey: number }): boolean {
    const fx = (x - this.x0) / this.dx - 0.5, fy = (y - this.y0) / this.dy - 0.5;
    const i = Math.floor(fx), k = Math.floor(fy);
    if (i < -1 || k < -1 || i >= this.nx || k >= this.ny) return false;
    const tx = fx - i, ty = fy - k;
    let ex = 0, ey = 0, w = 0;
    for (let dk = 0; dk <= 1; dk++) {
      for (let di = 0; di <= 1; di++) {
        const ii = i + di, kk = k + dk;
        if (ii < 0 || kk < 0 || ii >= this.nx || kk >= this.ny) continue;
        const n = kk * this.nx + ii;
        if (this.solid[n] || !this.set[n]) continue;
        const ww = (di ? tx : 1 - tx) * (dk ? ty : 1 - ty) + 1e-6;
        ex += this.ex[n] * ww;
        ey += this.ey[n] * ww;
        w += ww;
      }
    }
    if (w === 0) return false;
    out.ex = ex / w;
    out.ey = ey / w;
    return true;
  }
}

export interface FieldLine {
  pts: Float32Array;
  /** charge sign of the start conductor */
  sign: number;
}

/**
 * Flux lines: seeds are spaced so that each line carries the same amount of
 * electric flux (D = er E), so line density reflects charge density.
 */
export function fieldLines(grid: SampleGrid, st: Structure, field: FieldData, mode: number, count: number): FieldLine[] {
  // lines start on the conductors at a voltage, with its sign (differential: + and −)
  const volt = (cond: number) => (st.nCond === 1 ? 1 : modeVoltage(field, mode, cond));
  const lines: FieldLine[] = [];
  const cell = Math.min(grid.dx, grid.dy);
  const off = cell * 1.6;
  const tmp = { ex: 0, ey: 0 };

  interface Seed { x: number; y: number; w: number }
  const perCond: { cond: number; sign: number; seeds: Seed[]; total: number }[] = [];
  for (const tr of st.traces) {
    // a ground strip is part of the reference: the lines end there
    if (tr.ground) continue;
    const v = volt(tr.cond);
    if (v === 0) continue;
    const sign = Math.sign(v);
    const c = traceCorners(tr);
    const poly = tr.t > 0 ? c : [c[0], c[1], [c[1][0], c[1][1]] as [number, number], [c[0][0], c[0][1]] as [number, number]];
    const seeds: Seed[] = [];
    let total = 0;
    const M = 500;
    let perim = 0;
    for (let e = 0; e < 4; e++) {
      const a = poly[e], b = poly[(e + 1) % 4];
      perim += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    for (let e = 0; e < 4; e++) {
      const a = poly[e], b = poly[(e + 1) % 4];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len === 0) continue;
      // outward normal (polygon is counter-clockwise)
      let nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len;
      if (tr.t === 0) ny = e === 0 ? -1 : 1, nx = 0;
      const n = Math.max(2, Math.round((M * len) / perim));
      for (let s = 0; s < n; s++) {
        const f = (s + 0.5) / n;
        const px = a[0] + (b[0] - a[0]) * f + nx * off;
        const py = a[1] + (b[1] - a[1]) * f + ny * off;
        let w = 0;
        const idx = grid.index(px, py);
        if (idx >= 0 && grid.sampleE(px, py, tmp)) w = Math.hypot(tmp.ex, tmp.ey) * (grid.er[idx] || 1) * (len / n);
        seeds.push({ x: px, y: py, w });
        total += w;
      }
    }
    perCond.push({ cond: tr.cond, sign, seeds, total });
  }
  const totalAll = perCond.reduce((s, c) => s + c.total, 0);
  if (!(totalAll > 0) || !isFinite(totalAll)) return lines;
  const maxSteps = 6000;
  for (const pc of perCond) {
    // a conductor out of view sends no flux into it: no lines (a step of 0 would never use up the flux)
    if (!(pc.total > 0)) continue;
    const nLines = Math.max(2, Math.round((count * pc.total) / totalAll));
    const step = pc.total / nLines;
    let acc = -step / 2;
    for (const sd of pc.seeds) {
      acc += sd.w;
      while (acc >= 0) {
        acc -= step;
        const pts: number[] = [sd.x, sd.y];
        let x = sd.x, y = sd.y;
        const dir = pc.sign;
        let endSolid = 0;
        for (let it = 0; it < maxSteps; it++) {
          if (!grid.sampleE(x, y, tmp)) break;
          let m = Math.hypot(tmp.ex, tmp.ey);
          if (m < 1e-12) break;
          const h = cell * 0.7;
          const k1x = (dir * tmp.ex) / m, k1y = (dir * tmp.ey) / m;
          if (!grid.sampleE(x + k1x * h * 0.5, y + k1y * h * 0.5, tmp)) break;
          m = Math.hypot(tmp.ex, tmp.ey);
          if (m < 1e-12) break;
          x += ((dir * tmp.ex) / m) * h;
          y += ((dir * tmp.ey) / m) * h;
          const idx = grid.index(x, y);
          if (idx < 0) break;
          if (it % 2 === 0) pts.push(x, y);
          if (grid.solid[idx]) {
            endSolid = grid.solid[idx];
            pts.push(x, y);
            break;
          }
        }
        // in odd mode lines from the negative conductor that end on the positive one are duplicates
        if (pc.sign < 0 && endSolid > 0 && endSolid !== 255 && volt(endSolid) > 0) continue;
        if (pts.length >= 6) lines.push({ pts: Float32Array.from(pts), sign: pc.sign });
      }
    }
  }
  return lines;
}
