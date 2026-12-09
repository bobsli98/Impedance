// The path of a net from one end to the other, for the TDR of the channel
// tool: the stretches of trace in order with the impedance and εeff the check
// found for them, the pads the path passes, the via barrels between its
// layers; the branches off it and the unused ends of via barrels hang off it
// as open stubs. Then the chain is made short enough for the channel tool
// (at most 36 elements): neighbouring pieces whose impedances differ least are
// joined, keeping their inductance and capacitance (so their delay and their
// mean impedance), and the shortest stubs become capacitance of the line they
// hang on. That is what a TDR with a finite rise time sees of them anyway.

import type { BoardData } from './load';
import type { Evaluation } from './evaluate';
import { inShape } from './discont';
import { layerZ, spanDiel, type Stackup } from '../suite/stackup';
import type { Targets } from './evaluate';
import type { ChainLine } from '../suite/netLink';

export { channelHref } from '../suite/netLink';

/** speed of light (mm/ps) */
const C0 = 0.299792458;

export interface PathPiece {
  /** a stretch of trace, a pad on the path, a via barrel between two layers; a branch and a via's unused barrel hang off it */
  what: 'trace' | 'pad' | 'via' | 'branch' | 'viastub';
  /** the layer (a via: the one it leads to, `from` the one it comes from) */
  layer: number;
  from?: number;
  /** impedance (pairs: differential), NaN where not known (no reference; via barrels: taken from the neighbours) */
  z: number;
  eeff: number;
  len: number;
  tand: number;
  /** conductor attenuation at 1 GHz (dB/m), a rough estimate of the skin effect */
  ac: number;
}

export interface NetPath {
  net: number;
  diff: boolean;
  /** the components at the two ends ('' where the file names none) */
  ends: [string, string];
  pieces: PathPiece[];
  /** trace along the path, in branches and stubs off it (mm) */
  len: number;
  off: number;
  /** trace on the path without a reference (its impedance taken from the neighbours, mm) */
  noref: number;
  /** via barrels on the path (their impedance taken from the neighbours) */
  vias: number;
}

interface Node {
  x: number;
  y: number;
  layer: number;
  pad: number;
  hole: number;
  comp: string;
}

interface Edge {
  s: number;
  ta: number;
  tb: number;
  a: number;
  b: number;
  len: number;
}

/** surface resistance of smooth copper at 1 GHz (Ω) */
const RS_1G = Math.sqrt((Math.PI * 1e9 * 4e-7 * Math.PI) / 5.8e7);

/**
 * The longest path through the net between two of its ends (component pins
 * where the file names them, else pads and open ends), first end first; null
 * when the net has no trace.
 */
export function netPath(d: BoardData, ev: Evaluation, stack: Stackup, net: number): NetPath | null {
  const T = d.traces, R = d.runs, D = d.disc;
  const diff = d.partner[net] >= 0;
  const segs: number[] = [];
  for (let s = 0; s < T.n; s++) if (T.net[s] === net) segs.push(s);
  if (!segs.length) return null;
  const runsOf = new Map<number, number[]>();
  for (let i = 0; i < R.n; i++) {
    const s = R.seg[i];
    if (T.net[s] !== net) continue;
    let a = runsOf.get(s);
    if (!a) runsOf.set(s, (a = []));
    a.push(i);
  }
  const pads = D.pads.map((_, i) => i).filter((i) => D.pads[i].net === net);
  const holes = d.holes.map((_, i) => i).filter((i) => d.holes[i].net === net && d.holes[i].plated);
  const pins = (d.pins ?? []).filter((p) => p.net === net);

  // ---------------------------------------------------------------- nodes: vias, pads, points where trace ends meet
  const nodes: Node[] = [];
  const keyed = new Map<string, number>();
  const node = (key: string, n: Omit<Node, 'comp'>) => {
    let id = keyed.get(key);
    if (id === undefined) {
      keyed.set(key, (id = nodes.length));
      nodes.push({ ...n, comp: '' });
    }
    return id;
  };
  const end = new Map<number, number>(); // 2·s + k → node
  for (const s of segs) {
    const L = T.layer[s], w = T.w[s];
    for (const k of [0, 1]) {
      const x = T.xy[4 * s + 2 * k], y = T.xy[4 * s + 2 * k + 1];
      const inPad = pads.find((i) => D.pads[i].layer === L && inShape(D.pads[i].shape, x, y, 0.25 * w + 0.005));
      const h = holes.find((i) => {
        const H = d.holes[i];
        if (H.from > L || H.to < L) return false;
        return Math.hypot(H.x - x, H.y - y) <= H.d / 2 + 0.35 || (inPad !== undefined && D.pads[inPad].via && inShape(D.pads[inPad].shape, H.x, H.y));
      });
      let id: number;
      if (h !== undefined) id = node('h' + h, { x: d.holes[h].x, y: d.holes[h].y, layer: L, pad: -1, hole: h });
      else if (inPad !== undefined) id = node('p' + inPad, { x: D.pads[inPad].x, y: D.pads[inPad].y, layer: L, pad: inPad, hole: -1 });
      else id = node(`${L}:${Math.round(x * 200)}:${Math.round(y * 200)}`, { x, y, layer: L, pad: -1, hole: -1 });
      end.set(2 * s + k, id);
    }
  }
  // the components: a pin at the node (in its pad, at its hole, or where the trace ends)
  for (const n of nodes) {
    const pin = pins.find((p) =>
      n.hole >= 0
        ? Math.hypot(p.x - n.x, p.y - n.y) <= d.holes[n.hole].d / 2 + 0.05
        : p.layer === n.layer && (n.pad >= 0 ? inShape(D.pads[n.pad].shape, p.x, p.y, 0.05) : Math.hypot(p.x - n.x, p.y - n.y) <= 0.1),
    );
    if (pin) n.comp = pin.comp;
  }

  // ---------------------------------------------------------------- edges: the segments, split where another trace ends on their side
  const deg = new Map<number, number>();
  for (const id of end.values()) deg.set(id, (deg.get(id) ?? 0) + 1);
  const splits = new Map<number, { t: number; n: number }[]>();
  if (segs.length <= 4000)
    for (const [e, id] of end) {
      if (deg.get(id) !== 1 || nodes[id].hole >= 0 || nodes[id].pad >= 0) continue;
      const s0 = e >> 1, n = nodes[id];
      for (const s of segs) {
        if (s === s0 || T.layer[s] !== n.layer) continue;
        const [x1, y1, x2, y2] = [T.xy[4 * s], T.xy[4 * s + 1], T.xy[4 * s + 2], T.xy[4 * s + 3]];
        const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
        if (!(l2 > 0)) continue;
        const t = Math.max(0, Math.min(1, ((n.x - x1) * dx + (n.y - y1) * dy) / l2));
        const tol = (T.w[s] + T.w[s0]) / 4, l = Math.sqrt(l2);
        if (Math.hypot(x1 + t * dx - n.x, y1 + t * dy - n.y) > tol || t * l <= tol || (1 - t) * l <= tol) continue;
        let a = splits.get(s);
        if (!a) splits.set(s, (a = []));
        a.push({ t, n: id });
        break;
      }
    }
  const edges: Edge[] = [];
  const adj: number[][] = nodes.map(() => []);
  for (const s of segs) {
    const l = Math.hypot(T.xy[4 * s + 2] - T.xy[4 * s], T.xy[4 * s + 3] - T.xy[4 * s + 1]);
    const pts = [{ t: 0, n: end.get(2 * s)! }, ...(splits.get(s) ?? []).sort((a, b) => a.t - b.t), { t: 1, n: end.get(2 * s + 1)! }];
    for (let k = 0; k + 1 < pts.length; k++) {
      const [p, q] = [pts[k], pts[k + 1]];
      // (a piece of trace within a pad or at a via: in the pad's piece)
      if (p.n === q.n) continue;
      adj[p.n].push(edges.length);
      adj[q.n].push(edges.length);
      edges.push({ s, ta: p.t, tb: q.t, a: p.n, b: q.n, len: l * (q.t - p.t) });
    }
  }

  // ---------------------------------------------------------------- the longest path between two ends
  const far = (src: number) => {
    const dist = new Float64Array(nodes.length).fill(Infinity), prev = new Int32Array(nodes.length).fill(-1);
    dist[src] = 0;
    // a binary heap of [distance, node]
    const heap: [number, number][] = [[0, src]];
    const push = (x: [number, number]) => {
      heap.push(x);
      for (let i = heap.length - 1; i > 0; ) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          const a = 2 * i + 1, b = a + 1;
          let m = i;
          if (a < heap.length && heap[a][0] < heap[m][0]) m = a;
          if (b < heap.length && heap[b][0] < heap[m][0]) m = b;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    while (heap.length) {
      const [du, u] = pop();
      if (du > dist[u]) continue;
      for (const ei of adj[u]) {
        const e = edges[ei], v = e.a === u ? e.b : e.a;
        if (du + e.len < dist[v]) {
          dist[v] = du + e.len;
          prev[v] = ei;
          push([dist[v], v]);
        }
      }
    }
    return { dist, prev };
  };
  const pinned = nodes.map((_, i) => i).filter((i) => nodes[i].comp && adj[i].length);
  const ends =
    pinned.length >= 2
      ? pinned
      : nodes.map((_, i) => i).filter((i) => adj[i].length && (nodes[i].comp || adj[i].length === 1 || (nodes[i].pad >= 0 && !D.pads[nodes[i].pad].via)));
  if (!ends.length) ends.push(0);
  let best = { a: ends[0], b: ends[0], len: -1, prev: new Int32Array(0) };
  const tryFrom = (a: number) => {
    const { dist, prev } = far(a);
    for (const b of ends) if (b !== a && isFinite(dist[b]) && dist[b] > best.len) best = { a, b, len: dist[b], prev };
  };
  if (ends.length <= 40) for (const a of ends) tryFrom(a);
  else {
    tryFrom(ends[0]);
    tryFrom(best.b);
  }
  if (best.len < 0) return null;
  // the end that drives first: an IC, then a connector, then the rest
  const rank = (c: string) => (/^U/i.test(c) ? 0 : /^(J|P|X|CN|CON)/i.test(c) ? 1 : c ? 2 : 3);
  let [na, nb] = [best.a, best.b];
  const pathEdges: number[] = [];
  for (let v = nb; v !== na; ) {
    const ei = best.prev[v];
    pathEdges.push(ei);
    v = edges[ei].a === v ? edges[ei].b : edges[ei].a;
  }
  pathEdges.reverse();
  if (rank(nodes[nb].comp) < rank(nodes[na].comp)) {
    [na, nb] = [nb, na];
    pathEdges.reverse();
  }
  const pathNodes = [na];
  for (const ei of pathEdges) {
    const e = edges[ei], u = pathNodes[pathNodes.length - 1];
    pathNodes.push(e.a === u ? e.b : e.a);
  }
  const onPath = new Set(pathNodes);
  const usedEdge = new Set(pathEdges);

  // ---------------------------------------------------------------- pieces along it
  const lz = layerZ(stack);
  const zc = (L: number) => (lz.cuTop[L] + lz.cuBot[L]) / 2;
  const nL = stack.cu.length;
  const tandOf = (L: number, refA: number, refB: number, eeff: number) => {
    const a = refA >= 0 ? refA : L, b = refB >= 0 ? refB : L;
    const lo = Math.max(0, Math.min(a, L)), hi = Math.min(nL - 1, Math.max(b, L));
    let h = 0, ht = 0, he = 0;
    for (let k = lo; k < hi; k++) {
      h += stack.diel[k].h;
      ht += stack.diel[k].h * stack.diel[k].tand;
      he += stack.diel[k].h * stack.diel[k].er;
    }
    if (!(h > 0)) return 0;
    const er = he / h, tand = ht / h;
    // part of the field in air carries no loss: the filling factor of the dielectric
    const q = er > 1 ? Math.min(1, Math.max(0, (eeff - 1) / (er - 1))) : 1;
    return eeff > 0 ? (tand * q * er) / eeff : tand;
  };
  /** the dielectrics between two layers (a via barrel): their mean tan δ */
  const tandSpan = (a: number, b: number) => {
    let h = 0, ht = 0;
    for (let k = Math.min(a, b); k < Math.max(a, b); k++) {
      h += stack.diel[k].h;
      ht += stack.diel[k].h * stack.diel[k].tand;
    }
    return h > 0 ? ht / h : 0;
  };
  // skin effect of the strip and its return in the plane, per line: α = R′/(2·Z)
  const acOf = (w: number, h: number, zLine: number) => {
    if (!(zLine > 0) || !(w > 0)) return 0;
    const hh = isFinite(h) && h > 0 ? h : w;
    const r = RS_1G * (1 / (w * 1e-3) + 1 / ((w + 4 * hh) * 1e-3));
    return Math.round(((20 / Math.LN10) * r) / (2 * zLine) * 1000) / 1000;
  };
  const pieces: PathPiece[] = [];
  let len = 0, noref = 0, vias = 0;
  /** the stretches of trace of an edge in the direction travelled; on the path they count into len and noref */
  const tracePieces = (e: Edge, forward: boolean, path = true): PathPiece[] => {
    const s = e.s, L = T.layer[s], w = T.w[s];
    const segL = Math.hypot(T.xy[4 * s + 2] - T.xy[4 * s], T.xy[4 * s + 3] - T.xy[4 * s + 1]);
    const lo = Math.min(e.ta, e.tb), hi = Math.max(e.ta, e.tb);
    const rs = (runsOf.get(s) ?? []).filter((i) => R.t1[i] > lo && R.t0[i] < hi).sort((a, b) => R.t0[a] - R.t0[b]);
    const out: PathPiece[] = [];
    const gap = (l: number) => l > 0 && out.push({ what: 'trace', layer: L, z: NaN, eeff: NaN, len: l, tand: NaN, ac: NaN });
    let c = lo;
    for (const i of rs) {
      const a = Math.max(c, R.t0[i]), b = Math.min(hi, R.t1[i]);
      gap((a - c) * segL);
      if (b > a) {
        const v = ev.model.get(L, w, R.refA[i], R.refB[i], R.gap[i], R.pw[i], ev.cpw[i]);
        const z = ev.zEff[i];
        const eeff = isFinite(v.eeff) ? v.eeff : NaN;
        const zLine = diff ? z / 2 : z;
        const known = isFinite(z);
        out.push({ what: 'trace', layer: L, z, eeff, len: (b - a) * segL, tand: known ? tandOf(L, R.refA[i], R.refB[i], eeff) : NaN, ac: known ? acOf(w, Math.min(v.hA, v.hB), zLine) : NaN });
        if (!isFinite(z) && path) noref += (b - a) * segL;
      }
      c = Math.max(c, b);
    }
    gap((hi - c) * segL);
    if (path) len += e.len;
    return forward ? out : out.reverse();
  };
  const padPiece = (i: number, frac: number): PathPiece | null => {
    const p = D.pads[i];
    if (p.via) return null;
    const v = ev.model.get(p.layer, p.w, p.refA, p.refB, p.gap, p.pw);
    return { what: 'pad', layer: p.layer, z: ev.padZ[i], eeff: isFinite(v.eeff) ? v.eeff : NaN, len: p.len * frac, tand: tandOf(p.layer, p.refA, p.refB, v.eeff), ac: 0 };
  };
  /** everything that hangs off the path from node u through edge ei: its length of trace */
  const subtree = (u: number, ei: number) => {
    let tot = 0;
    const seen = new Set<number>([ei]);
    const stack0: [number, number][] = [[u, ei]];
    while (stack0.length) {
      const [from, ej] = stack0.pop()!;
      const e = edges[ej];
      tot += e.len;
      usedEdge.add(ej);
      const v = e.a === from ? e.b : e.a;
      if (onPath.has(v)) continue;
      for (const ek of adj[v]) if (!seen.has(ek)) (seen.add(ek), stack0.push([v, ek]));
    }
    return tot;
  };
  let off = 0;
  const startPad = nodes[na].pad;
  if (startPad >= 0) {
    const pp = padPiece(startPad, 0.5);
    if (pp) pieces.push(pp);
  }
  for (let j = 0; j < pathEdges.length; j++) {
    const e = edges[pathEdges[j]], u = pathNodes[j], v = pathNodes[j + 1];
    pieces.push(...tracePieces(e, e.a === u));
    const n = nodes[v];
    const last = j === pathEdges.length - 1;
    if (last) {
      if (n.pad >= 0) {
        const pp = padPiece(n.pad, 0.5);
        if (pp) pieces.push(pp);
      }
      break;
    }
    const next = edges[pathEdges[j + 1]];
    const L1 = T.layer[e.s], L2 = T.layer[next.s];
    // branches off the path here (with all that hangs on them)
    for (const ek of adj[v]) {
      if (ek === pathEdges[j] || ek === pathEdges[j + 1] || usedEdge.has(ek)) continue;
      const l = subtree(v, ek);
      off += l;
      const first = tracePieces(edges[ek], edges[ek].a === v, false).find((p) => isFinite(p.z));
      pieces.push({ what: 'branch', layer: T.layer[edges[ek].s], z: first?.z ?? NaN, eeff: first?.eeff ?? NaN, len: l, tand: first?.tand ?? NaN, ac: first?.ac ?? 0 });
    }
    if (n.hole >= 0) {
      const H = d.holes[n.hole];
      if (L1 !== L2) {
        const h = Math.abs(zc(L2) - zc(L1));
        pieces.push({ what: 'via', layer: L2, from: L1, z: NaN, eeff: spanDiel(stack, Math.min(L1, L2), Math.max(L1, L2)).er, len: h, tand: tandSpan(L1, L2), ac: 0 });
        vias++;
      }
      // the barrel beyond the layers the net uses there
      const used = adj[v].map((ek) => T.layer[edges[ek].s]);
      const lo = Math.min(...used), hi = Math.max(...used);
      for (const [a, b] of [[H.from, lo], [hi, H.to]] as const) {
        const sl = b > a ? Math.abs(zc(b) - zc(a)) : 0;
        if (sl > 0.05) pieces.push({ what: 'viastub', layer: a === H.from ? a : b, from: a === H.from ? b : a, z: NaN, eeff: spanDiel(stack, a, b).er, len: sl, tand: tandSpan(a, b), ac: 0 });
      }
    } else if (n.pad >= 0) {
      const pp = padPiece(n.pad, 1);
      if (pp) pieces.push(pp);
    }
  }
  // what of the net is on neither: other pieces not reached (islands)
  for (let ei = 0; ei < edges.length; ei++) if (!usedEdge.has(ei) && !pathEdges.includes(ei)) off += edges[ei].len;

  // ---------------------------------------------------------------- what is not known: from the neighbours on the path
  const fill = (key: 'z' | 'eeff' | 'tand' | 'ac') => {
    const known = pieces.map((p, i) => (p.what === 'trace' || p.what === 'pad') && isFinite(p[key]) ? i : -1).filter((i) => i >= 0);
    if (!known.length) return;
    pieces.forEach((p, i) => {
      if (isFinite(p[key])) return;
      let a = -1, b = -1;
      for (const k of known) {
        if (k < i) a = k;
        else if (b < 0) b = k;
      }
      const za = a >= 0 ? pieces[a][key] : NaN, zb = b >= 0 ? pieces[b][key] : NaN;
      // a via barrel or a stub between two lines: their geometric mean
      p[key] = isFinite(za) && isFinite(zb) ? Math.sqrt(za * zb) : isFinite(za) ? za : zb;
    });
  };
  fill('z');
  fill('eeff');
  fill('tand');
  fill('ac');
  for (const p of pieces) if (!isFinite(p.ac)) p.ac = 0;
  for (const p of pieces) if (!isFinite(p.tand)) p.tand = 0;
  if (!pieces.length || pieces.some((p) => !isFinite(p.z) || !isFinite(p.eeff))) return null;
  return { net, diff, ends: [nodes[na].comp, nodes[nb].comp], pieces, len, off, noref, vias };
}

// ------------------------------------------------------------------ the chain for the channel tool

/** how the pieces are named in the chain (the page's language) */
export interface PathNames {
  layer: (L: number) => string;
  pad: string;
  branch: string;
  viastub: string;
}

interface Lc {
  name: string;
  what: PathPiece['what'];
  stub: boolean;
  /** z·τ and τ/z (ps·Ω, ps/Ω), length, τ-weighted tan δ and α */
  l: number;
  c: number;
  len: number;
  td: number;
  ac: number;
  /** τ of the biggest piece in it (names the joined piece) */
  big: number;
}

const lcOf = (p: PathPiece, name: string, stub: boolean): Lc => {
  const tau = (p.len * Math.sqrt(p.eeff)) / C0;
  return { name, what: p.what, stub, l: p.z * tau, c: tau / p.z, len: p.len, td: p.tand * tau, ac: p.ac * tau, big: tau };
};
const tauOf = (x: Lc) => Math.sqrt(x.l * x.c);
const zOf = (x: Lc) => Math.sqrt(x.l / x.c);

/** two pieces in series: their inductances and capacitances add; named after the longest piece in them */
function join(a: Lc, b: Lc): Lc {
  const first = a.big >= b.big;
  return { name: first ? a.name : b.name, what: first ? a.what : b.what, stub: false, l: a.l + b.l, c: a.c + b.c, len: a.len + b.len, td: a.td + b.td, ac: a.ac + b.ac, big: Math.max(a.big, b.big) };
}

/**
 * The path as at most `max` lines of the channel tool: joins neighbours with
 * the least difference first (weighted with their delay), turns the shortest
 * stubs into capacitance of the line before them. Pieces shorter than a
 * twentieth of the rise time (ps) go into a neighbour whatever their number:
 * an edge that slow sees only their inductance and capacitance, which stay.
 */
export function pathChain(p: NetPath, names: PathNames, rise = 0, max = 36): ChainLine[] {
  const nameOf = (q: PathPiece) =>
    q.what === 'trace' ? names.layer(q.layer) : q.what === 'pad' ? `${names.pad} ${names.layer(q.layer)}` : q.what === 'via' ? `Via ${names.layer(q.from!)} → ${names.layer(q.layer)}` : q.what === 'branch' ? `${names.branch} ${names.layer(q.layer)}` : `${names.viastub} ${names.layer(q.layer)}`;
  let xs: Lc[] = p.pieces.filter((q) => q.len > 0).map((q) => lcOf(q, nameOf(q), q.what === 'branch' || q.what === 'viastub'));
  // stubs off the same spot: one
  const merged: Lc[] = [];
  for (const x of xs) {
    const prev = merged[merged.length - 1];
    if (x.stub && prev?.stub) {
      // in parallel: their capacitances add, the longer one's delay
      const c = prev.c + x.c, tau = Math.max(tauOf(prev), tauOf(x));
      merged[merged.length - 1] = { ...prev, name: tauOf(prev) >= tauOf(x) ? prev.name : x.name, l: (tau * tau) / c, c, len: Math.max(prev.len, x.len), td: prev.td + x.td, ac: prev.ac + x.ac };
    }
    else merged.push(x);
  }
  xs = merged;
  const cost = (i: number) => {
    const a = xs[i], b = xs[i + 1];
    if (!a || !b || a.stub || b.stub) return Infinity;
    return Math.min(tauOf(a), tauOf(b)) * Math.abs(Math.log(zOf(a) / zOf(b)));
  };
  const lines = () => xs.filter((x) => !x.stub).length;
  // too short to be seen apart: into the neighbour nearer in impedance
  const minTau = rise > 0 ? rise / 20 : 0;
  for (;;) {
    let k = -1;
    xs.forEach((x, i) => !x.stub && tauOf(x) < minTau && (k < 0 || tauOf(x) < tauOf(xs[k])) && (k = i));
    if (k < 0) break;
    const a = k > 0 && !xs[k - 1].stub ? k - 1 : -1, b = k + 1 < xs.length && !xs[k + 1].stub ? k + 1 : -1;
    if (a < 0 && b < 0) break;
    const d = (j: number) => (j < 0 ? Infinity : Math.abs(Math.log(zOf(xs[j]) / zOf(xs[k]))));
    const j = d(a) <= d(b) ? a : b;
    const [lo, hi] = j < k ? [j, k] : [k, j];
    xs.splice(lo, 2, join(xs[lo], xs[hi]));
  }
  for (;;) {
    // pieces that differ by under 0.3 %: one, whatever the count
    let k = -1, kc = Infinity;
    for (let i = 0; i + 1 < xs.length; i++) {
      const c = cost(i);
      if (c < kc) [k, kc] = [i, c];
    }
    const tiny = k >= 0 && Math.abs(Math.log(zOf(xs[k]) / zOf(xs[k + 1]))) < 0.003;
    if (xs.length <= max && !tiny) break;
    const stubs = xs.filter((x) => x.stub).length;
    if (!tiny && (k < 0 || stubs > max / 3 || lines() < 2)) {
      // the shortest stub becomes capacitance of its line
      let si = -1;
      xs.forEach((x, i) => x.stub && (si < 0 || tauOf(x) < tauOf(xs[si])) && (si = i));
      if (si < 0) break;
      const s = xs[si], host = si > 0 && !xs[si - 1].stub ? si - 1 : si + 1 < xs.length && !xs[si + 1].stub ? si + 1 : -1;
      if (host >= 0) xs[host] = { ...xs[host], c: xs[host].c + tauOf(s) / zOf(s) };
      xs.splice(si, 1);
      continue;
    }
    if (k < 0) break;
    xs.splice(k, 2, join(xs[k], xs[k + 1]));
  }
  return xs.map((x) => {
    const tau = tauOf(x);
    // √εeff from the delay and the length
    const n = (tau * C0) / Math.max(x.len, 1e-9);
    return {
      name: x.name.slice(0, 40),
      z: Math.round(zOf(x) * 100) / 100,
      eeff: Math.round(Math.max(1, n * n) * 1000) / 1000,
      len: Math.round(x.len * 1000) / 1000,
      tand: Math.round((tau > 0 ? x.td / tau : 0) * 1e5) / 1e5,
      ac: Math.round((tau > 0 ? x.ac / tau : 0) * 1000) / 1000,
      stub: x.stub,
    };
  });
}

/** ports of the channel: the targets of the check */
export const linkPorts = (tg: Targets) => ({ zRef: tg.zse, zRefDiff: tg.zdiff, rise: tg.tr > 0 ? tg.tr : 35 });
