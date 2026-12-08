// Discontinuities that are not stretches of trace: the pads a trace runs into
// (a short, wide piece of line: the impedance drops there unless the plane
// below is cut out), the unused part of a via's barrel (a stub, resonant at a
// quarter wavelength) and branches of a trace (a tee or an open end: a stub
// on the line). Found here from the geometry; their impedance and lengths
// depend on the stackup and come in evaluate.ts.

import type { Board, Paint, Shape } from './types';
import { at, type Grid } from './raster';

export interface PadSite {
  layer: number;
  net: number;
  /** centre of the pad */
  x: number;
  y: number;
  /** the direction the trace runs into the pad (unit vector) */
  ux: number;
  uy: number;
  /** extent of the pad across that direction and along it */
  w: number;
  len: number;
  /** width of the trace that runs in */
  tw: number;
  refA: number;
  refB: number;
  netA: number;
  netB: number;
  /** pairs: edge-to-edge gap to the partner's pad alongside and its width, −1 / 0 when none */
  gap: number;
  pw: number;
  /** the pad of a via (a plated hole in it) rather than of a component pin */
  via: boolean;
  /** number of traces that run into it */
  traces: number;
  shape: Shape;
}

export interface ViaSite {
  /** index into the holes */
  hole: number;
  net: number;
  x: number;
  y: number;
  /** layers the barrel spans and the outermost layers traces connect to it */
  from: number;
  to: number;
  lo: number;
  hi: number;
}

export interface Branch {
  net: number;
  layer: number;
  x: number;
  y: number;
  /** 'tee': three or more traces meet (x, y: there); 'open': a trace ends on nothing (x, y: where it branches off, else its end) */
  kind: 'tee' | 'open';
  /** length of the stub: the shortest branch from the tee, or the open line back to where it branches off */
  stub: number;
  /** width of the trace of the stub */
  w: number;
  /** extent of the stub */
  box: [number, number, number, number];
}

export interface Discontinuities {
  pads: PadSite[];
  vias: ViaSite[];
  branches: Branch[];
}

// ------------------------------------------------------------------ geometry of a pad shape
export function bboxOf(s: Shape): [number, number, number, number] {
  if (s.k === 'circle') return [s.x - s.r, s.y - s.r, s.x + s.r, s.y + s.r];
  if (s.k === 'cap') return [Math.min(s.x1, s.x2) - s.r, Math.min(s.y1, s.y2) - s.r, Math.max(s.x1, s.x2) + s.r, Math.max(s.y1, s.y2) + s.r];
  const r = s.rings[0];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, r[i]), Math.min(y0, r[i + 1]), Math.max(x1, r[i]), Math.max(y1, r[i + 1])];
  return [x0, y0, x1, y1];
}

const segDist = (px: number, py: number, x1: number, y1: number, x2: number, y2: number) => {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0;
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
};

/** the point lies in the shape, or within tol of it */
export function inShape(s: Shape, x: number, y: number, tol = 0): boolean {
  if (s.k === 'circle') return Math.hypot(x - s.x, y - s.y) <= s.r + tol;
  if (s.k === 'cap') return segDist(x, y, s.x1, s.y1, s.x2, s.y2) <= s.r + tol;
  let inside = false;
  for (const r of s.rings) {
    const n = r.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = r[2 * i], yi = r[2 * i + 1], xj = r[2 * j], yj = r[2 * j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  if (inside || tol <= 0) return inside;
  const r = s.rings[0], n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) if (segDist(x, y, r[2 * j], r[2 * j + 1], r[2 * i], r[2 * i + 1]) <= tol) return true;
  return false;
}

/** length of the line through (x, y) in direction (dx, dy) that lies in the shape (the point inside) */
function chord(s: Shape, x: number, y: number, dx: number, dy: number, size: number): number {
  const out = (sign: number) => {
    let lo = 0, hi = size;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (inShape(s, x + sign * dx * m, y + sign * dy * m)) lo = m;
      else hi = m;
    }
    return lo;
  };
  return out(1) + out(-1);
}

// ------------------------------------------------------------------ finding them
export interface DiscontOptions {
  skip: Set<number>;
  partner: Int32Array;
  grid: Grid;
  rasters: Uint16Array[];
}

/**
 * The reference of a pad: the nearest layer in direction dir whose copper (of
 * another net than the pad's and its partner's) covers at least half of the
 * pad. A plane cut out below the pad is no reference; the pad sees the next.
 */
function padReference(o: DiscontOptions, L: number, dir: -1 | 1, s: Shape, own: number, pnet: number): [number, number] {
  const g = o.grid;
  const bb = bboxOf(s);
  const n = Math.max(3, Math.min(9, Math.ceil(Math.max(bb[2] - bb[0], bb[3] - bb[1]) / g.c)));
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const x = bb[0] + ((i + 0.5) / n) * (bb[2] - bb[0]), y = bb[1] + ((j + 0.5) / n) * (bb[3] - bb[1]);
      if (inShape(s, x, y)) pts.push([x, y]);
    }
  if (!pts.length) return [-1, -1];
  for (let k = L + dir; k >= 0 && k < o.rasters.length; k += dir) {
    const votes = new Map<number, number>();
    let hit = 0;
    for (const [x, y] of pts) {
      const v = at(g, o.rasters[k], x, y);
      if (!v || v - 1 === own || v - 1 === pnet) continue;
      hit++;
      votes.set(v - 1, (votes.get(v - 1) ?? 0) + 1);
    }
    if (hit >= pts.length / 2) return [k, [...votes].reduce((a, b) => (b[1] > a[1] ? b : a))[0]];
  }
  return [-1, -1];
}

export function findDiscontinuities(b: Board, o: DiscontOptions): Discontinuities {
  const T = b.traces;
  const BK = 1;
  // numeric keys of the buckets: layer, net and cell (cells of 1 mm, ±4 m around the origin)
  const key = (l: number, net: number, i: number, j: number) => ((l * 70000 + net) * 8192 + i + 4096) * 8192 + j + 4096;
  // trace ends of the analysed nets, bucketed per layer and net
  const ends = new Map<number, number[]>(); // 2·segment + end
  const endXY = (e: number): [number, number] => {
    const s = e >> 1, k = e & 1;
    return [T.xy[4 * s + 2 * k], T.xy[4 * s + 2 * k + 1]];
  };
  for (let s = 0; s < T.n; s++) {
    if (o.skip.has(T.net[s])) continue;
    for (const k of [0, 1]) {
      const [x, y] = endXY(2 * s + k);
      const kk = key(T.layer[s], T.net[s], Math.floor(x / BK), Math.floor(y / BK));
      let a = ends.get(kk);
      if (!a) ends.set(kk, (a = []));
      a.push(2 * s + k);
    }
  }
  const endsNear = (l: number, net: number, bb: [number, number, number, number]) => {
    const out: number[] = [];
    for (let i = Math.floor(bb[0] / BK); i <= Math.floor(bb[2] / BK); i++)
      for (let j = Math.floor(bb[1] / BK); j <= Math.floor(bb[3] / BK); j++) for (const e of ends.get(key(l, net, i, j)) ?? []) out.push(e);
    return out;
  };

  // holes, bucketed
  const holeAt = new Map<number, number[]>();
  b.holes.forEach((h, i) => {
    const k = key(0, 0, Math.floor(h.x / BK), Math.floor(h.y / BK));
    let a = holeAt.get(k);
    if (!a) holeAt.set(k, (a = []));
    a.push(i);
  });
  const holesNear = (x: number, y: number, r: number) => {
    const out: number[] = [];
    for (let i = Math.floor((x - r) / BK); i <= Math.floor((x + r) / BK); i++)
      for (let j = Math.floor((y - r) / BK); j <= Math.floor((y + r) / BK); j++) for (const h of holeAt.get(key(0, 0, i, j)) ?? []) out.push(h);
    return out;
  };

  // ---------------------------------------------------------------- pads with traces running in
  const pads: PadSite[] = [];
  /** per trace end: the pad it runs into (index into pads), −1 none */
  const endPad = new Int32Array(2 * T.n).fill(-1);
  const seen = new Set<string>();
  b.copper.forEach((layer, L) => {
    for (const p of layer.paint) {
      if (!p.pad || !p.pos || p.net <= 0 || o.skip.has(p.net)) continue;
      const bb = bboxOf(p.shape);
      const size = Math.hypot(bb[2] - bb[0], bb[3] - bb[1]);
      if (!(size > 0)) continue;
      const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
      const dup = `${L}:${p.net}:${Math.round(cx * 1000)}:${Math.round(cy * 1000)}`;
      if (seen.has(dup)) continue;
      // the traces that end in it
      const inPad = endsNear(L, p.net, bb).filter((e) => endPad[e] < 0 && inShape(p.shape, ...endXY(e), 0.25 * T.w[e >> 1] + 0.005));
      if (!inPad.length) continue;
      seen.add(dup);
      // the widest trace sets the direction
      const e = inPad.reduce((a, c) => (T.w[c >> 1] > T.w[a >> 1] ? c : a));
      const s = e >> 1;
      const [ex, ey] = endXY(e), [ox, oy] = endXY(e ^ 1);
      const l = Math.hypot(ex - ox, ey - oy);
      const ux = l > 0 ? (ex - ox) / l : 1, uy = l > 0 ? (ey - oy) / l : 0;
      const w = chord(p.shape, cx, cy, -uy, ux, size), len = chord(p.shape, cx, cy, ux, uy, size);
      // a pad no wider than the trace changes nothing
      if (w < 1.15 * T.w[s]) continue;
      const idx = pads.length;
      for (const q of inPad) endPad[q] = idx;
      const pnet = o.partner[p.net];
      const [refA, netA] = padReference(o, L, -1, p.shape, p.net, pnet);
      const [refB, netB] = padReference(o, L, 1, p.shape, p.net, pnet);
      const via = holesNear(cx, cy, size).some((h) => {
        const H = b.holes[h];
        return H.plated && H.from <= L && H.to >= L && H.d < w && inShape(p.shape, H.x, H.y);
      });
      pads.push({ layer: L, net: p.net, x: cx, y: cy, ux, uy, w, len, tw: T.w[s], refA, refB, netA, netB, gap: -1, pw: 0, via, traces: inPad.length, shape: p.shape });
    }
  });
  // pairs: the partner's pad alongside
  const byLayerNet = new Map<string, number[]>();
  pads.forEach((p, i) => {
    const k = `${p.layer}:${p.net}`;
    let a = byLayerNet.get(k);
    if (!a) byLayerNet.set(k, (a = []));
    a.push(i);
  });
  for (const p of pads) {
    const pnet = o.partner[p.net];
    if (pnet < 0) continue;
    const nx = -p.uy, ny = p.ux;
    let best = Infinity, pw = 0;
    for (const qi of byLayerNet.get(`${p.layer}:${pnet}`) ?? []) {
      const q = pads[qi];
      const dx = q.x - p.x, dy = q.y - p.y;
      if (Math.abs(dx * p.ux + dy * p.uy) > p.len / 2) continue;
      // the partner's pad measured across this pad's direction (its own trace may come in from another side)
      const bb = bboxOf(q.shape);
      const qw = chord(q.shape, q.x, q.y, nx, ny, Math.hypot(bb[2] - bb[0], bb[3] - bb[1]));
      const gap = Math.abs(dx * nx + dy * ny) - (p.w + qw) / 2;
      if (gap > 0 && gap < best) [best, pw] = [gap, qw];
    }
    if (best <= Math.max(2 * p.w, 0.3)) [p.gap, p.pw] = [best, pw];
  }

  // ---------------------------------------------------------------- the graph of each net: pads, vias, trace ends
  // a node per pad, per via and per point where trace ends meet
  const node = new Int32Array(2 * T.n).fill(-1);
  const nodeKind: ('pad' | 'via' | 'pt')[] = [];
  const nodeXY: [number, number, number][] = []; // x, y, layer
  const ptNode = new Map<string, number>();
  const viaNode = new Map<number, number>();
  const padNode = new Map<number, number>();
  for (let s = 0; s < T.n; s++) {
    if (o.skip.has(T.net[s])) continue;
    for (const k of [0, 1]) {
      const e = 2 * s + k;
      const [x, y] = endXY(e);
      let id: number | undefined;
      // a via: its drill near the end, or its pad around it
      const pi = endPad[e];
      const h =
        pi >= 0
          ? pads[pi].via
            ? holesNear(x, y, 1).find((i) => {
                const H = b.holes[i];
                return H.plated && H.from <= T.layer[s] && H.to >= T.layer[s] && inShape(pads[pi].shape, H.x, H.y);
              })
            : undefined
          : holesNear(x, y, 1).find((i) => {
              const H = b.holes[i];
              return H.net === T.net[s] && H.from <= T.layer[s] && H.to >= T.layer[s] && Math.hypot(H.x - x, H.y - y) <= H.d / 2 + 0.35;
            });
      if (h !== undefined) {
        id = viaNode.get(h);
        if (id === undefined) {
          viaNode.set(h, (id = nodeKind.length));
          nodeKind.push('via');
          nodeXY.push([b.holes[h].x, b.holes[h].y, T.layer[s]]);
        }
      } else if (pi >= 0) {
        id = padNode.get(pi);
        if (id === undefined) {
          padNode.set(pi, (id = nodeKind.length));
          nodeKind.push('pad');
          nodeXY.push([pads[pi].x, pads[pi].y, T.layer[s]]);
        }
      } else {
        const pk = `${T.layer[s]}:${T.net[s]}:${Math.round(x * 200)}:${Math.round(y * 200)}`;
        id = ptNode.get(pk);
        if (id === undefined) {
          ptNode.set(pk, (id = nodeKind.length));
          nodeKind.push('pt');
          nodeXY.push([x, y, T.layer[s]]);
        }
      }
      node[e] = id;
    }
  }
  const adj: number[][] = nodeKind.map(() => []);
  for (let s = 0; s < T.n; s++) if (node[2 * s] >= 0 && node[2 * s] !== node[2 * s + 1]) for (const k of [0, 1]) adj[node[2 * s + k]].push(2 * s + k);

  // a trace end on the side of another trace of its net (no common point): a tee there
  const teeOn = new Map<number, number>(); // node → the segment it lands on
  const SB = 1;
  const segBucket = new Map<number, number[]>();
  for (let s = 0; s < T.n; s++) {
    if (o.skip.has(T.net[s])) continue;
    const r = T.w[s] / 2;
    const [x1, y1, x2, y2] = [T.xy[4 * s], T.xy[4 * s + 1], T.xy[4 * s + 2], T.xy[4 * s + 3]];
    for (let i = Math.floor((Math.min(x1, x2) - r) / SB); i <= Math.floor((Math.max(x1, x2) + r) / SB); i++)
      for (let j = Math.floor((Math.min(y1, y2) - r) / SB); j <= Math.floor((Math.max(y1, y2) + r) / SB); j++) {
        const k = key(T.layer[s], T.net[s], i, j);
        let a = segBucket.get(k);
        if (!a) segBucket.set(k, (a = []));
        a.push(s);
      }
  }
  nodeKind.forEach((kind, id) => {
    if (kind !== 'pt' || adj[id].length !== 1) return;
    const e = adj[id][0], s = e >> 1;
    const [x, y, L] = nodeXY[id];
    for (const s2 of segBucket.get(key(L, T.net[s], Math.floor(x / SB), Math.floor(y / SB))) ?? []) {
      if (s2 === s) continue;
      const [x1, y1, x2, y2] = [T.xy[4 * s2], T.xy[4 * s2 + 1], T.xy[4 * s2 + 2], T.xy[4 * s2 + 3]];
      const tol = (T.w[s2] + T.w[s]) / 4;
      if (segDist(x, y, x1, y1, x2, y2) > tol || Math.hypot(x - x1, y - y1) <= tol || Math.hypot(x - x2, y - y2) <= tol) continue;
      teeOn.set(id, s2);
      return;
    }
  });

  /** from node `from` along the trace end e: follow plain points until a pad, a via, a branch or an end */
  const walk = (e: number): { e: number; len: number; end: number; box: [number, number, number, number] } => {
    let len = 0, cur = e;
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (x: number, y: number) => {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    };
    for (let i = 0; i < 500; i++) {
      const s = cur >> 1;
      len += Math.hypot(T.xy[4 * s + 2] - T.xy[4 * s], T.xy[4 * s + 3] - T.xy[4 * s + 1]);
      grow(T.xy[4 * s], T.xy[4 * s + 1]);
      grow(T.xy[4 * s + 2], T.xy[4 * s + 3]);
      const far = node[cur ^ 1];
      if (nodeKind[far] !== 'pt' || adj[far].length !== 2 || teeOn.has(far)) return { e, len, end: far, box };
      cur = adj[far][0] === (cur ^ 1) ? adj[far][1] : adj[far][0];
    }
    return { e, len, end: -1, box };
  };

  // pads and areas of the analysed nets, for the open ends: a trace ending on copper of its net is no open end
  const areas = new Map<number, Paint[]>();
  const bigAreas = new Map<number, Paint[]>();
  const addArea = (k: number, p: Paint, m: Map<number, Paint[]>) => {
    let a = m.get(k);
    if (!a) m.set(k, (a = []));
    a.push(p);
  };
  b.copper.forEach((layer, L) => {
    for (const p of layer.paint) {
      if (!p.pos || o.skip.has(p.net) || !(p.pad || p.shape.k === 'poly')) continue;
      const bb = bboxOf(p.shape);
      const i0 = Math.floor(bb[0] / BK), i1 = Math.floor(bb[2] / BK), j0 = Math.floor(bb[1] / BK), j1 = Math.floor(bb[3] / BK);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) addArea(L * 70000 + p.net, p, bigAreas);
      else for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) addArea(key(L, p.net, i, j), p, areas);
    }
  });
  const onCopper = (L: number, net: number, x: number, y: number, tol: number) =>
    [...(areas.get(key(L, net, Math.floor(x / BK), Math.floor(y / BK))) ?? []), ...(bigAreas.get(L * 70000 + net) ?? [])].some((p) => inShape(p.shape, x, y, tol));

  const branches: Branch[] = [];
  /** an open end: a plain point with one trace and nothing of its net there (no pad, via or area of the net) */
  const open = (id: number) => {
    if (nodeKind[id] !== 'pt' || adj[id].length !== 1 || teeOn.has(id)) return false;
    const [x, y, L] = nodeXY[id];
    const s = adj[id][0] >> 1;
    return !onCopper(L, T.net[s], x, y, T.w[s] / 2 + 0.05);
  };
  // tees: the side branch onto a trace is the one that ends there; at a point where three or more ends meet, the shortest
  const teeEnd = new Map<number, number>(); // far end of a tee's stub → the branch
  nodeKind.forEach((_, id) => {
    const deg = adj[id].length + (teeOn.has(id) ? 2 : 0);
    if (deg < 3) return;
    const [x, y, L] = nodeXY[id];
    const ws = teeOn.has(id) ? [walk(adj[id][0])] : adj[id].map(walk);
    const w = ws.reduce((a, c) => (c.len < a.len ? c : a));
    if (w.end >= 0) teeEnd.set(w.end, branches.length);
    branches.push({ net: T.net[adj[id][0] >> 1], layer: L, x, y, kind: 'tee', stub: w.len, w: T.w[w.e >> 1], box: w.box });
  });
  // open ends: the line back to where it branches off (a tee whose stub ends open is one), or to its other end
  nodeKind.forEach((_, id) => {
    if (!open(id)) return;
    const t = teeEnd.get(id);
    if (t !== undefined) {
      branches[t].kind = 'open';
      return;
    }
    const w = walk(adj[id][0]);
    // a piece open at both ends: once
    if (w.end >= 0 && w.end < id && open(w.end)) return;
    const [x, y, L] = nodeXY[id];
    const s = adj[id][0] >> 1;
    branches.push({ net: T.net[s], layer: L, x, y, kind: 'open', stub: w.len, w: T.w[s], box: w.box });
  });

  // ---------------------------------------------------------------- vias with traces on two or more layers
  const vias: ViaSite[] = [];
  for (const [h, id] of viaNode) {
    const H = b.holes[h];
    if (!H.plated || H.to <= H.from) continue;
    // (the traces into a pad with this via in it end on the via too)
    const layers = new Set(adj[id].map((e) => T.layer[e >> 1]));
    if (layers.size < 2) continue;
    vias.push({ hole: h, net: H.net, x: H.x, y: H.y, from: H.from, to: H.to, lo: Math.min(...layers), hi: Math.max(...layers) });
  }
  return { pads, vias, branches };
}
