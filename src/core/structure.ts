import type { Params, Structure, TraceShape, DielectricLayer } from './types';
import { tl } from '../i18n';

/** Per-side horizontal etch-back of a sidewall (base half-width minus narrow half-width). */
export function etchDelta(p: Params): number {
  if (p.t <= 0) return 0;
  switch (p.etchMode) {
    case 'delta':
      return Math.max(0, p.etchDelta);
    case 'angle': {
      const a = Math.min(90, Math.max(5, p.etchAngle));
      return a >= 90 ? 0 : p.t / Math.tan((a * Math.PI) / 180);
    }
    case 'factor':
      return p.etchFactor > 0 ? p.t / p.etchFactor : 0;
  }
}

/** Widths of the wide (base) and the narrow side of a trapezoidal trace of nominal width w. */
export function trapWidths(p: Params, w: number): { base: number; narrow: number } {
  const d = etchDelta(p);
  let base: number, narrow: number;
  switch (p.widthRef) {
    case 'base':
      base = w;
      narrow = w - 2 * d;
      break;
    case 'narrow':
      narrow = w;
      base = w + 2 * d;
      break;
    case 'mid':
    default:
      base = w + d;
      narrow = w - d;
      break;
  }
  narrow = Math.max(narrow, base * 0.02);
  return { base, narrow };
}

/** Can the topology carry a hatched upper plane? */
export const hasTopPlane = (p: Pick<Params, 'topology'>): boolean => p.topology === 'stripline' || p.topology === 'broadside';

/** Ground strips on the trace layer (coplanar ground)? Not with a broadside pair. */
export const hasCpw = (p: Pick<Params, 'topology'> & { cpw?: boolean }): boolean => !!p.cpw && p.topology !== 'broadside';

/** Which planes are hatched (the upper one only where there is one). With coplanar ground the planes are solid. */
export function hatchedPlanes(p: Pick<Params, 'topology' | 'hatch'> & { cpw?: boolean }): { bottom: boolean; top: boolean } {
  if (hasCpw(p)) return { bottom: false, top: false };
  const h = p.hatch ?? 'off';
  // with a single plane (microstrip, embedded) every hatch setting means that plane
  if (!hasTopPlane(p)) return { bottom: h !== 'off', top: false };
  return { bottom: h === 'bottom' || h === 'both', top: h === 'top' || h === 'both' };
}

/** "gehacht 45°", "oben gehacht 90°", … or null for solid planes */
export function hatchLabel(p: Pick<Params, 'topology' | 'hatch' | 'hatchAngle'> & { cpw?: boolean }): string | null {
  const h = hatchedPlanes(p);
  if (!h.bottom && !h.top) return null;
  const where = !hasTopPlane(p) ? '' : h.bottom && h.top ? tl('beide ') : h.top ? tl('oben ') : tl('unten ');
  return tl`${where}gehacht ${p.hatchAngle === 90 ? 90 : 45}°`;
}

/** Is a plane hatched (the hatch settings apply)? */
export const hatchOn = (p: Pick<Params, 'topology' | 'hatch'> & { cpw?: boolean }): boolean => {
  const h = hatchedPlanes(p);
  return h.bottom || h.top;
};

export function isDiff(p: Params): boolean {
  return p.topology === 'broadside' || p.diff;
}

/** Effective h2 honouring the "symmetric" lock of the stripline. */
export function effH2(p: Params): number {
  return p.topology === 'stripline' && p.symmetric ? p.h1 : p.h2;
}

function makeTrace(p: Params, w: number, cx: number, yb: number, baseDown: boolean, cond: number, ground = false): TraceShape {
  const { base, narrow } = trapWidths(p, w);
  return {
    cx,
    yb,
    t: p.t,
    wb: baseDown ? base : narrow,
    wt: baseDown ? narrow : base,
    cond,
    ...(ground ? { ground: true } : {}),
  };
}

export function buildStructure(p: Params): Structure {
  const diff = isDiff(p);
  const t = Math.max(0, p.t);
  const h1 = p.h1;
  const h2 = effH2(p);
  const layers: DielectricLayer[] = [];
  const traces: TraceShape[] = [];
  let topGround: number | null = null;
  let mask: Structure['mask'] = null;
  const dims: number[] = [p.w, h1];
  if (t > 0) dims.push(t);

  const w = p.w;
  if (diff && p.topology !== 'broadside') dims.push(p.s);

  // centre positions for edge-coupled pairs: spacing is measured at the reference side
  const pitch = w + p.s;
  const cxs = diff && p.topology !== 'broadside' ? [-pitch / 2, pitch / 2] : [0];

  switch (p.topology) {
    case 'microstrip': {
      layers.push({ y0: 0, y1: h1, er: p.er1, name: tl('Substrat'), role: 'lower' });
      // outer layers are etched from above: the wide base always sits on the substrate
      cxs.forEach((cx, i) => traces.push(makeTrace(p, w, cx, h1, true, i + 1)));
      if (p.mask) {
        mask = { er: p.maskEr, y0: h1, c1: Math.max(0, p.c1), c2: Math.max(0, p.c2), c3: Math.max(0, p.c3) };
        if (mask.c1 > 0) dims.push(mask.c1);
        if (mask.c2 > 0) dims.push(mask.c2);
      }
      break;
    }
    case 'embedded': {
      // etched on the lower dielectric: the cover fills around the trace;
      // etched on the cover's underside: the lower dielectric fills around it
      const onLower = p.traceOn === 'lower';
      const yi = onLower ? h1 : h1 + t;
      layers.push({ y0: 0, y1: yi, er: p.er1, name: tl('Substrat'), role: 'lower' });
      layers.push({ y0: yi, y1: h1 + t + h2, er: p.er2, name: tl('Deckschicht'), role: 'upper' });
      cxs.forEach((cx, i) => traces.push(makeTrace(p, w, cx, h1, onLower, i + 1)));
      dims.push(h2);
      break;
    }
    case 'stripline': {
      const onLower = p.traceOn === 'lower';
      if (onLower) {
        layers.push({ y0: 0, y1: h1, er: p.er1, name: tl('Dielektrikum unten'), role: 'lower' });
        layers.push({ y0: h1, y1: h1 + t + h2, er: p.er2, name: tl('Dielektrikum oben'), role: 'upper' });
      } else {
        layers.push({ y0: 0, y1: h1 + t, er: p.er1, name: tl('Dielektrikum unten'), role: 'lower' });
        layers.push({ y0: h1 + t, y1: h1 + t + h2, er: p.er2, name: tl('Dielektrikum oben'), role: 'upper' });
      }
      cxs.forEach((cx, i) => traces.push(makeTrace(p, w, cx, h1, onLower, i + 1)));
      topGround = h1 + t + h2;
      dims.push(h2);
      break;
    }
    case 'broadside': {
      const hs = p.hs;
      const y1b = h1;
      const y2b = h1 + t + hs;
      const top = y2b + t + h2;
      if (p.coreBetween) {
        layers.push({ y0: 0, y1: h1 + t, er: p.er1, name: tl('Dielektrikum unten'), role: 'lower' });
        layers.push({ y0: h1 + t, y1: y2b, er: p.ers, name: tl('Kern (zwischen)'), role: 'between' });
        layers.push({ y0: y2b, y1: top, er: p.er2, name: tl('Dielektrikum oben'), role: 'upper' });
      } else {
        layers.push({ y0: 0, y1: h1, er: p.er1, name: tl('Dielektrikum unten'), role: 'lower' });
        layers.push({ y0: h1, y1: y2b + t, er: p.ers, name: tl('Prepreg (zwischen)'), role: 'between' });
        layers.push({ y0: y2b + t, y1: top, er: p.er2, name: tl('Dielektrikum oben'), role: 'upper' });
      }
      // with the core between, trace 1 sits on the core's underside (base up)
      traces.push(makeTrace(p, w, -p.offset / 2, y1b, !p.coreBetween, 1));
      traces.push(makeTrace(p, w, p.offset / 2, y2b, p.coreBetween, 2));
      topGround = top;
      dims.push(h2, hs);
      break;
    }
  }

  // coplanar ground: a grounded strip on each side, on the level and with the
  // etch of the signal traces; the gap G is measured at the reference side like S
  if (hasCpw(p)) {
    const g = Math.max(0, p.cpwG), wg = Math.max(0, p.cpwW);
    const gl = p.cpwLeft === 'other' ? Math.max(0, p.cpwGL) : g;
    const edge = Math.max(...cxs) + w / 2;
    const t0 = traces[0];
    const down = t0.wb >= t0.wt;
    traces.push(makeTrace(p, wg, edge + g + wg / 2, t0.yb, down, 0, true));
    if (p.cpwLeft !== 'none') traces.push(makeTrace(p, wg, -(edge + gl + wg / 2), t0.yb, down, 0, true));
    dims.push(g, wg);
    if (p.cpwLeft === 'other') dims.push(gl);
  }

  // centre the signal traces horizontally (only matters for asymmetric widths)
  const sig = traces.filter((tr) => !tr.ground);
  const shift = -(Math.min(...sig.map((tr) => tr.cx - Math.max(tr.wb, tr.wt) / 2)) + Math.max(...sig.map((tr) => tr.cx + Math.max(tr.wb, tr.wt) / 2))) / 2;
  for (const tr of traces) tr.cx += shift;
  const minX = Math.min(...traces.map((tr) => tr.cx - Math.max(tr.wb, tr.wt) / 2));
  const maxX = Math.max(...traces.map((tr) => tr.cx + Math.max(tr.wb, tr.wt) / 2));

  const positive = dims.filter((d) => d > 0 && isFinite(d));
  const minDim = Math.min(...positive);
  const heightTop = topGround ?? (layers[layers.length - 1]?.y1 ?? h1) + t;
  const extent = Math.max(maxX - minX, heightTop);

  return { layers, traces, mask, topGround, nCond: traces.filter((tr) => !tr.ground).length, minDim, extent };
}

export function traceCorners(tr: TraceShape): [number, number][] {
  const yt = tr.yb + tr.t;
  return [
    [tr.cx - tr.wb / 2, tr.yb],
    [tr.cx + tr.wb / 2, tr.yb],
    [tr.cx + tr.wt / 2, yt],
    [tr.cx - tr.wt / 2, yt],
  ];
}

/** Polygon outline of the conformal solder mask (top boundary), used for drawing. */
export function maskPolygon(st: Structure, xL: number, xR: number): [number, number][] | null {
  const m = st.mask;
  if (!m) return null;
  // sample the top boundary function at its breakpoints
  const xs = new Set<number>([xL, xR]);
  for (const tr of st.traces) {
    const xlb = tr.cx - tr.wb / 2 - m.c2;
    const xrb = tr.cx + tr.wb / 2 + m.c2;
    const xlt = tr.cx - tr.wt / 2 - m.c2;
    const xrt = tr.cx + tr.wt / 2 + m.c2;
    [xlb, xrb, xlt, xrt].forEach((x) => xs.add(x));
    // foot points (where the side meets the base coat)
    for (const c of [m.c1, m.c3]) {
      const h = tr.t + m.c2;
      if (c < h && h > 0) {
        xs.add(xlb + ((xlt - xlb) * c) / h);
        xs.add(xrb + ((xrt - xrb) * c) / h);
      }
    }
  }
  const sorted = [...xs].filter((x) => x >= xL && x <= xR).sort((a, b) => a - b);
  // densify a bit so the max() of bumps is captured faithfully
  const pts: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    pts.push(sorted[i]);
    if (i + 1 < sorted.length) {
      const a = sorted[i], b = sorted[i + 1];
      const n = 6;
      for (let k = 1; k < n; k++) pts.push(a + ((b - a) * k) / n);
    }
  }
  const poly: [number, number][] = pts.map((x) => [x, maskTop(st, x)]);
  poly.push([xR, m.y0], [xL, m.y0]);
  return poly;
}

/** The two signal traces of an edge-coupled pair, left first (ground strips do not count). */
export function pairOf(st: Structure): [TraceShape, TraceShape] | null {
  const sig = st.traces.filter((tr) => !tr.ground);
  if (sig.length !== 2) return null;
  return sig[0].cx < sig[1].cx ? [sig[0], sig[1]] : [sig[1], sig[0]];
}

/** Inner region between the two traces of a pair (where coat c3 applies). */
export function maskBaseAt(st: Structure, x: number): number {
  const m = st.mask!;
  const pr = pairOf(st);
  if (pr) {
    const [a, b] = pr;
    const xin0 = a.cx + Math.max(a.wb, a.wt) / 2;
    const xin1 = b.cx - Math.max(b.wb, b.wt) / 2;
    if (x > xin0 && x < xin1) return m.c3;
  }
  return m.c1;
}

/** y of the top surface of the solder mask at position x. */
export function maskTop(st: Structure, x: number): number {
  const m = st.mask!;
  let y = m.y0 + maskBaseAt(st, x);
  for (const tr of st.traces) {
    const h = tr.t + m.c2;
    if (h <= 0) continue;
    const xlb = tr.cx - tr.wb / 2 - m.c2;
    const xrb = tr.cx + tr.wb / 2 + m.c2;
    const xlt = tr.cx - tr.wt / 2 - m.c2;
    const xrt = tr.cx + tr.wt / 2 + m.c2;
    if (x < Math.min(xlb, xlt) || x > Math.max(xrb, xrt)) continue;
    const hl = xlt >= xlb ? (x >= xlt ? h : (h * (x - xlb)) / (xlt - xlb)) : h;
    const hr = xrt <= xrb ? (x <= xrt ? h : (h * (xrb - x)) / (xrb - xrt)) : h;
    const hb = Math.max(0, Math.min(hl, hr));
    y = Math.max(y, m.y0 + hb);
  }
  return y;
}

/** Point-in-mask test (used for element material assignment). */
export function inMask(st: Structure, x: number, y: number): boolean {
  const m = st.mask;
  if (!m || y <= m.y0) return false;
  if (y < m.y0 + maskBaseAt(st, x)) return true;
  for (const tr of st.traces) {
    const h = tr.t + m.c2;
    if (y > m.y0 + h) continue;
    const s = (y - m.y0) / h;
    const xl = tr.cx - tr.wb / 2 - m.c2 + (tr.wb - tr.wt) / 2 * s;
    const xr = tr.cx + tr.wb / 2 + m.c2 - (tr.wb - tr.wt) / 2 * s;
    if (x >= xl && x <= xr) return true;
  }
  return false;
}
