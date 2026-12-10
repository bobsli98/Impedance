// The board seen from above: the copper of the reference layers as a
// picture (coloured by net, so that splits show), the traces of the chosen
// layer and the pads they run into coloured by how far their impedance is
// from the target, vias, and markers at the findings. Wheel zooms, dragging pans; hovering names what
// is under the pointer, a click selects its net.

import type { BoardData } from './load';
import type { Evaluation } from './evaluate';
import { SEVERITY } from './evaluate';
import { bboxOf, inShape } from './discont';
import type { Shape } from './types';
import { el } from '../ui/dom';

/** what is under the pointer: a trace segment (and its run), a pad or a via (indices into the discontinuities), −1 where not */
export interface Hit {
  net: number;
  seg: number;
  run: number;
  pad: number;
  via: number;
  x: number;
  y: number;
}

/** a pad's outline as a path */
function shapePath(p: Path2D, s: Shape): void {
  if (s.k === 'circle') {
    p.moveTo(s.x + s.r, s.y);
    p.arc(s.x, s.y, s.r, 0, 2 * Math.PI);
  } else if (s.k === 'cap') {
    const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
    p.moveTo(s.x1 + s.r * Math.cos(a + Math.PI / 2), s.y1 + s.r * Math.sin(a + Math.PI / 2));
    p.arc(s.x1, s.y1, s.r, a + Math.PI / 2, a + (3 * Math.PI) / 2);
    p.arc(s.x2, s.y2, s.r, a - Math.PI / 2, a + Math.PI / 2);
    p.closePath();
  } else
    for (const r of s.rings) {
      p.moveTo(r[0], r[1]);
      for (let i = 2; i < r.length; i += 2) p.lineTo(r[i], r[i + 1]);
      p.closePath();
    }
}

export interface ViewState {
  /** layer shown (−1: all layers) */
  layer: number;
  showRefs: boolean;
  showVias: boolean;
  /** nets that are highlighted */
  selNet: number;
  selIssue: number;
  /** issue kinds with markers */
  kinds: Set<string>;
  /** only these nets (null: all) */
  netFilter: Set<number> | null;
  /** layers whose traces, pads and findings are not drawn when all layers are shown */
  hidden: Set<number>;
  /** layers whose copper is drawn behind the traces, coloured by net */
  copper: Set<number>;
}

/** colour classes of the deviation from the target */
export const BINS = [
  { lo: -Infinity, color: '#a78bfa' },
  { lo: -3, color: '#60a5fa' },
  { lo: -2, color: '#7dd3fc' },
  { lo: -1, color: '#4ade80' },
  { lo: 1, color: '#fde047' },
  { lo: 2, color: '#fb923c' },
  { lo: 3, color: '#f43f5e' },
];
export const NOREF_COLOR = '#ff4fd8';
export const PLANE_TRACE_COLOR = '#55606e';
const VIA_PAD_COLOR = '#8793a3';
const SEV_COLOR = ['#f43f5e', '#fbbf24', '#7dd3fc'];

/** colour class of an impedance: steps of the tolerance below and above the target */
export function binOf(z: number, target: number, tol: number): number {
  if (!isFinite(z)) return -1;
  const d = (z - target) / target / tol;
  if (d < -3) return 0;
  if (d < -2) return 1;
  if (d < -1) return 2;
  if (d <= 1) return 3;
  if (d <= 2) return 4;
  if (d <= 3) return 5;
  return 6;
}

const GROUND = /(^|[^a-z])(gnd|vss|agnd|dgnd|pgnd|ground|masse|0v)([^a-z]|$)/i;
const PLANE_PALETTE = [
  [212, 146, 79],
  [94, 186, 160],
  [176, 128, 214],
  [214, 110, 130],
  [150, 170, 80],
  [90, 150, 214],
  [214, 190, 90],
  [120, 200, 220],
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** colour of a net's copper in the layer pictures */
export function netColor(name: string, plane: boolean): [number, number, number] {
  if (GROUND.test(name.replace(/^.*:/, ''))) return [120, 138, 160];
  if (!plane) return [150, 160, 172];
  return PLANE_PALETTE[hash(name) % PLANE_PALETTE.length] as [number, number, number];
}

export class BoardView {
  readonly root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private data: BoardData | null = null;
  private ev: Evaluation | null = null;
  private tg = { zse: 50, zdiff: 100, tol: 0.1 };
  st: ViewState = { layer: -1, showRefs: true, showVias: true, selNet: -1, selIssue: -1, kinds: new Set(), netFilter: null, hidden: new Set(), copper: new Set() };
  /** view: centre (world) and scale (px per mm) */
  private cx = 0;
  private cy = 0;
  private k = 10;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private pics = new Map<number, HTMLCanvasElement>();
  private groups: { layer: number; color: string; w: number; path: Path2D }[] = [];
  private padGroups: { layer: number; color: string; path: Path2D }[] = [];
  private viaPath: Path2D | null = null;
  private segIndex = new Map<string, number[]>();
  /** pads and vias with traces, bucketed like the segments */
  private padIndex = new Map<string, number[]>();
  private viaIndex = new Map<string, number[]>();
  private runStart = new Int32Array(0);
  /** per layer: the layers its traces mostly refer to above and below */
  private refLayers: [number, number][] = [];
  private raf = 0;
  onHover: (h: Hit | null) => void = () => {};
  onPick: (h: Hit | null) => void = () => {};

  constructor() {
    this.canvas = el('canvas', { class: 'bd-canvas' }) as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
    this.root = el('div', { class: 'bd-view' }, [this.canvas]);
    new ResizeObserver(() => this.resize()).observe(this.root);
    this.bind();
  }

  setData(d: BoardData | null): void {
    this.data = d;
    this.pics.clear();
    this.groups = [];
    this.padGroups = [];
    this.segIndex.clear();
    this.padIndex.clear();
    this.viaIndex.clear();
    this.viaPath = null;
    if (!d) return this.draw();
    // segments, pads and vias in buckets of 2 mm, for the pointer
    const T = d.traces;
    const B = 2;
    const put = (m: Map<string, number[]>, i: number, bb: [number, number, number, number]) => {
      for (let a = Math.floor(bb[0] / B); a <= Math.floor(bb[2] / B); a++)
        for (let b = Math.floor(bb[1] / B); b <= Math.floor(bb[3] / B); b++) {
          const k = `${a},${b}`;
          let l = m.get(k);
          if (!l) m.set(k, (l = []));
          l.push(i);
        }
    };
    d.disc.pads.forEach((p, i) => put(this.padIndex, i, bboxOf(p.shape)));
    d.disc.vias.forEach((v, i) => put(this.viaIndex, i, [v.x, v.y, v.x, v.y]));
    for (let s = 0; s < T.n; s++) {
      const r = T.w[s] / 2;
      const [x1, y1, x2, y2] = [T.xy[4 * s], T.xy[4 * s + 1], T.xy[4 * s + 2], T.xy[4 * s + 3]];
      for (let i = Math.floor((Math.min(x1, x2) - r) / B); i <= Math.floor((Math.max(x1, x2) + r) / B); i++)
        for (let j = Math.floor((Math.min(y1, y2) - r) / B); j <= Math.floor((Math.max(y1, y2) + r) / B); j++) {
          const k = `${i},${j}`;
          let a = this.segIndex.get(k);
          if (!a) this.segIndex.set(k, (a = []));
          a.push(s);
        }
    }
    // first run of each segment (runs are in segment order)
    this.runStart = new Int32Array(T.n + 1).fill(-1);
    const R = d.runs;
    for (let i = R.n - 1; i >= 0; i--) this.runStart[R.seg[i]] = i;
    // the references of each layer, weighted by length (not always the layers next to it)
    const nL = d.layers.length;
    const up = Array.from({ length: nL }, () => new Map<number, number>()), dn = Array.from({ length: nL }, () => new Map<number, number>());
    for (let i = 0; i < R.n; i++) {
      const s = R.seg[i], l = T.layer[s];
      const len = Math.hypot(T.xy[4 * s + 2] - T.xy[4 * s], T.xy[4 * s + 3] - T.xy[4 * s + 1]) * (R.t1[i] - R.t0[i]);
      if (R.refA[i] >= 0) up[l].set(R.refA[i], (up[l].get(R.refA[i]) ?? 0) + len);
      if (R.refB[i] >= 0) dn[l].set(R.refB[i], (dn[l].get(R.refB[i]) ?? 0) + len);
    }
    const mode = (m: Map<number, number>, dflt: number) => [...m].reduce((a, b) => (b[1] > a[1] ? b : a), [dflt, -1])[0];
    this.refLayers = up.map((m, l) => [mode(m, l - 1), mode(dn[l], l + 1)]);
    const vp = new Path2D();
    for (const h of d.holes) {
      vp.moveTo(h.x + h.d / 2, h.y);
      vp.arc(h.x, h.y, h.d / 2, 0, 2 * Math.PI);
    }
    this.viaPath = vp;
    this.fit();
  }

  setEvaluation(ev: Evaluation | null, tg: { zse: number; zdiff: number; tol: number }): void {
    this.ev = ev;
    this.tg = tg;
    this.buildGroups();
    this.draw();
  }

  /** traces grouped by layer, colour and width, as paths in board coordinates */
  private buildGroups(): void {
    this.groups = [];
    const d = this.data, ev = this.ev;
    if (!d) return;
    const T = d.traces, R = d.runs;
    const map = new Map<string, { layer: number; color: string; w: number; path: Path2D }>();
    const add = (layer: number, color: string, w: number, x1: number, y1: number, x2: number, y2: number) => {
      const key = `${layer}|${color}|${w}`;
      let g = map.get(key);
      if (!g) map.set(key, (g = { layer, color, w, path: new Path2D() }));
      g.path.moveTo(x1, y1);
      g.path.lineTo(x2, y2);
    };
    const filt = this.st.netFilter;
    for (let s = 0; s < T.n; s++) {
      if (filt && !filt.has(T.net[s])) continue;
      const [x1, y1, x2, y2] = [T.xy[4 * s], T.xy[4 * s + 1], T.xy[4 * s + 2], T.xy[4 * s + 3]];
      const r0 = this.runStart[s];
      if (r0 < 0 || !ev) {
        add(T.layer[s], PLANE_TRACE_COLOR, T.w[s], x1, y1, x2, y2);
        continue;
      }
      for (let i = r0; i < R.n && R.seg[i] === s; i++) {
        const b = binOf(ev.zEff[i], ev.target[i], this.tg.tol);
        const color = b < 0 ? NOREF_COLOR : BINS[b].color;
        add(T.layer[s], color, T.w[s], x1 + (x2 - x1) * R.t0[i], y1 + (y2 - y1) * R.t0[i], x1 + (x2 - x1) * R.t1[i], y1 + (y2 - y1) * R.t1[i]);
      }
    }
    this.groups = [...map.values()];
    // the pads, filled like the traces (the pads of vias in grey)
    const pads = new Map<string, { layer: number; color: string; path: Path2D }>();
    d.disc.pads.forEach((p, i) => {
      if (filt && !filt.has(p.net)) return;
      const b = ev ? binOf(ev.padZ[i], ev.padTarget[i], this.tg.tol) : -1;
      const color = p.via || !ev ? VIA_PAD_COLOR : b < 0 ? NOREF_COLOR : BINS[b].color;
      const key = `${p.layer}|${color}`;
      let g = pads.get(key);
      if (!g) pads.set(key, (g = { layer: p.layer, color, path: new Path2D() }));
      shapePath(g.path, p.shape);
    });
    this.padGroups = [...pads.values()];
  }

  refilter(): void {
    this.buildGroups();
    this.draw();
  }

  /** the copper of a layer as a picture, one pixel per cell */
  private picture(layer: number): HTMLCanvasElement | null {
    const d = this.data;
    if (!d) return null;
    let c = this.pics.get(layer);
    if (c) return c;
    const g = d.grid, r = d.rasters[layer];
    c = document.createElement('canvas');
    c.width = g.nx;
    c.height = g.ny;
    const cx = c.getContext('2d')!;
    const img = cx.createImageData(g.nx, g.ny);
    const lut = new Uint32Array(Math.min(d.nets.length, 65535) + 1);
    const le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
    for (let n = 0; n < lut.length - 1; n++) {
      const [R, G, B] = netColor(d.nets[n], !!d.plane[n]);
      lut[n + 1] = le ? (255 << 24) | (B << 16) | (G << 8) | R : (R << 24) | (G << 16) | (B << 8) | 255;
    }
    // canvas rows run downwards, the grid's upwards: row j of the grid is drawn at the bottom
    const px = new Uint32Array(img.data.buffer);
    for (let j = 0; j < g.ny; j++) {
      const src = j * g.nx, dst = (g.ny - 1 - j) * g.nx;
      for (let i = 0; i < g.nx; i++) {
        const v = r[src + i];
        if (v) px[dst + i] = lut[v];
      }
    }
    cx.putImageData(img, 0, 0);
    if (this.pics.size > Math.max(6, this.st.copper.size + 2)) this.pics.delete(this.pics.keys().next().value!);
    this.pics.set(layer, c);
    return c;
  }

  fit(box?: [number, number, number, number]): void {
    const d = this.data;
    if (!d || !this.W) return;
    const b = box ?? d.bbox;
    const w = Math.max(b[2] - b[0], 0.5), h = Math.max(b[3] - b[1], 0.5);
    this.cx = (b[0] + b[2]) / 2;
    this.cy = (b[1] + b[3]) / 2;
    this.k = Math.min(this.W / w, this.H / h) * (box ? 0.6 : 0.94);
    this.draw();
  }

  /** zoom to a stretch, keeping a fair amount around it */
  focus(box: [number, number, number, number]): void {
    const m = Math.max(5, 0.6 * Math.max(box[2] - box[0], box[3] - box[1]));
    this.fit([box[0] - m, box[1] - m, box[2] + m, box[3] + m]);
  }

  private resize(): void {
    const r = this.root.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    const first = !this.W;
    this.W = r.width;
    this.H = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    this.canvas.style.width = r.width + 'px';
    this.canvas.style.height = r.height + 'px';
    if (first && this.data) this.fit();
    else this.draw();
  }

  draw(): void {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.paint());
  }

  private toWorld(px: number, py: number): [number, number] {
    return [this.cx + (px - this.W / 2) / this.k, this.cy - (py - this.H / 2) / this.k];
  }

  private paint(): void {
    const c = this.ctx, d = this.data;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!d) return;
    const k = this.k * this.dpr;
    c.setTransform(k, 0, 0, -k, (this.W / 2 - this.cx * this.k) * this.dpr, (this.H / 2 + this.cy * this.k) * this.dpr);
    const px = 1 / this.k; // one CSS pixel in mm
    // outline
    if (d.outline.length) {
      const p = new Path2D();
      for (const r of d.outline) {
        p.moveTo(r[0], r[1]);
        for (let i = 2; i < r.length; i += 2) p.lineTo(r[i], r[i + 1]);
        p.closePath();
      }
      c.fillStyle = '#0f151d';
      c.fill(p, 'evenodd');
      c.strokeStyle = '#3a4a60';
      c.lineWidth = 1.2 * px;
      c.stroke(p);
    }
    const L = this.st.layer;
    const nL = d.layers.length;
    // the copper of the layers next to the one shown (its references), and of the layers chosen
    const near = this.st.showRefs && L >= 0 ? (this.refLayers[L] ?? [L - 1, L + 1]).filter((x) => x >= 0 && x < nL && x !== L) : [];
    const chosen = [...this.st.copper].filter((x) => x >= 0 && x < nL && !near.includes(x)).sort((a, b) => b - a);
    const back = [...chosen.map((n) => [n, chosen.length > 1 ? 0.3 : 0.42] as const), ...near.map((n, i) => [n, near.length > 1 ? (i ? 0.42 : 0.3) : 0.42] as const)];
    if (back.length) {
      c.imageSmoothingEnabled = false;
      const g = d.grid;
      back.forEach(([n, a]) => {
        const pic = this.picture(n);
        if (!pic) return;
        c.globalAlpha = a;
        // the picture is upright: flip it back for the y-up transform
        c.save();
        c.translate(g.x0, g.y0 + g.ny * g.c);
        c.scale(1, -1);
        c.drawImage(pic, 0, 0, g.nx * g.c, g.ny * g.c);
        c.restore();
      });
      c.globalAlpha = 1;
    }
    // traces
    c.lineCap = 'round';
    c.lineJoin = 'round';
    if (this.st.selNet >= 0) this.halo(this.st.selNet, px);
    const layers = Array.from({ length: nL }, (_, i) => nL - 1 - i).filter((ly) => this.shows(ly));
    for (const ly of layers) {
      for (const g of this.groups) {
        if (g.layer !== ly) continue;
        c.strokeStyle = g.color;
        c.globalAlpha = L < 0 && g.color === PLANE_TRACE_COLOR ? 0.5 : 1;
        c.lineWidth = Math.max(g.w, 1.1 * px);
        c.stroke(g.path);
      }
      for (const g of this.padGroups) {
        if (g.layer !== ly) continue;
        c.fillStyle = g.color;
        c.globalAlpha = L < 0 ? 0.75 : 0.92;
        c.fill(g.path, 'evenodd');
      }
    }
    c.globalAlpha = 1;
    // vias
    if (this.st.showVias && this.viaPath) {
      c.lineWidth = 1 * px;
      c.strokeStyle = 'rgba(200,210,225,0.55)';
      c.stroke(this.viaPath);
    }
    // findings
    const ev = this.ev;
    if (ev) {
      for (let i = ev.issues.length - 1; i >= 0; i--) {
        const is = ev.issues[i];
        if (!this.st.kinds.has(is.kind) || !this.shows(is.layer) || (this.st.netFilter ? !this.st.netFilter.has(is.net) : is.minor && i !== this.st.selIssue)) continue;
        const sel = i === this.st.selIssue;
        const r = (sel ? 11 : 7) * px;
        c.beginPath();
        c.arc(is.x, is.y, r, 0, 2 * Math.PI);
        c.lineWidth = (sel ? 2.6 : 1.8) * px;
        c.strokeStyle = SEV_COLOR[SEVERITY[is.kind]];
        c.stroke();
      }
    }
  }

  /** the traces of this layer are drawn: the layer chosen, or with all layers one not hidden */
  shows(ly: number): boolean {
    return this.st.layer >= 0 ? ly === this.st.layer : !this.st.hidden.has(ly);
  }

  private showsAny(from: number, to: number): boolean {
    for (let l = from; l <= to; l++) if (this.shows(l)) return true;
    return false;
  }

  /** a halo under the selected net (and its partner) on the layer shown, its route on other layers dashed */
  private halo(net: number, px: number): void {
    const d = this.data!, T = d.traces, c = this.ctx;
    const here = new Path2D(), other = new Path2D();
    let w = 0;
    for (let s = 0; s < T.n; s++) {
      if (T.net[s] !== net && d.partner[net] !== T.net[s]) continue;
      const p = this.shows(T.layer[s]) ? here : other;
      p.moveTo(T.xy[4 * s], T.xy[4 * s + 1]);
      p.lineTo(T.xy[4 * s + 2], T.xy[4 * s + 3]);
      if (p === here) w = Math.max(w, T.w[s]);
    }
    c.strokeStyle = '#ffffff';
    c.globalAlpha = 0.28;
    c.lineWidth = Math.max(w, px) + 7 * px;
    c.stroke(here);
    c.globalAlpha = 0.6;
    c.lineWidth = 1.2 * px;
    c.setLineDash([5 * px, 4 * px]);
    c.stroke(other);
    c.setLineDash([]);
    c.globalAlpha = 1;
  }

  /** the via, pad or trace under a point (CSS pixels), in that order */
  hit(px: number, py: number): Hit | null {
    const d = this.data;
    if (!d) return null;
    const [x, y] = this.toWorld(px, py);
    const T = d.traces;
    const B = 2;
    const tolPx = 5 / this.k;
    const L = this.st.layer, filt = this.st.netFilter;
    let best: Hit | null = null, bd = Infinity;
    // segments are bucketed with their width: look as far as the tolerance reaches
    const nb = Math.min(4, Math.ceil(tolPx / B)), bi = Math.floor(x / B), bj = Math.floor(y / B);
    const near = (m: Map<string, number[]>) => {
      const out = new Set<number>();
      for (let di = -nb; di <= nb; di++) for (let dj = -nb; dj <= nb; dj++) for (const s of m.get(`${bi + di},${bj + dj}`) ?? []) out.add(s);
      return out;
    };
    // a via with traces on several layers: on its drill
    for (const i of near(this.viaIndex)) {
      const v = d.disc.vias[i], h = d.holes[v.hole];
      if ((L >= 0 && (L < v.from || L > v.to)) || (L < 0 && !this.showsAny(v.from, v.to)) || (filt && !filt.has(v.net))) continue;
      if (Math.hypot(x - v.x, y - v.y) <= h.d / 2 + 2 / this.k) return { net: v.net, seg: -1, run: -1, pad: -1, via: i, x, y };
    }
    // a pad of the layer shown
    for (const i of near(this.padIndex)) {
      const p = d.disc.pads[i];
      if (!this.shows(p.layer) || (filt && !filt.has(p.net)) || p.via) continue;
      if (inShape(p.shape, x, y, 1 / this.k)) return { net: p.net, seg: -1, run: -1, pad: i, via: -1, x, y };
    }
    for (const s of near(this.segIndex)) {
      if (!this.shows(T.layer[s])) continue;
      if (this.st.netFilter && !this.st.netFilter.has(T.net[s])) continue;
      const [x1, y1, x2, y2] = [T.xy[4 * s], T.xy[4 * s + 1], T.xy[4 * s + 2], T.xy[4 * s + 3]];
      const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2)) : 0;
      const dist = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) - T.w[s] / 2;
      if (dist < tolPx && dist < bd) {
        bd = dist;
        let run = -1;
        const R = d.runs;
        for (let i = this.runStart[s]; i >= 0 && i < R.n && R.seg[i] === s; i++)
          if (t >= R.t0[i] - 1e-6 && t <= R.t1[i] + 1e-6) {
            run = i;
            break;
          }
        best = { net: T.net[s], seg: s, run, pad: -1, via: -1, x, y };
      }
    }
    return best;
  }

  /** zoom by f about a point (CSS pixels), keeping that point in place */
  private zoomAt(px: number, py: number, k: number, wx?: number, wy?: number): void {
    if (wx === undefined || wy === undefined) [wx, wy] = this.toWorld(px, py);
    this.k = Math.min(4000, Math.max(0.5, k));
    this.cx = wx - (px - this.W / 2) / this.k;
    this.cy = wy + (py - this.H / 2) / this.k;
    this.draw();
  }

  private bind(): void {
    const cv = this.canvas;
    let drag: { id: number; x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
    // two fingers: pinch to zoom about the point between them, which follows the fingers
    const touch = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; k: number; wx: number; wy: number } | null = null;
    const local = (e: MouseEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const twoFingers = () => {
      const [a, b] = [...touch.values()];
      return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    };
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = local(e);
      this.zoomAt(p.x, p.y, this.k * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)));
    }, { passive: false });
    cv.addEventListener('pointerdown', (e) => {
      try {
        cv.setPointerCapture(e.pointerId);
      } catch {
        /* a pointer that is already gone */
      }
      const p = local(e);
      if (e.pointerType === 'touch') touch.set(e.pointerId, p);
      if (touch.size === 2) {
        const f = twoFingers();
        const [wx, wy] = this.toWorld(f.mx, f.my);
        pinch = { d: f.d, k: this.k, wx, wy };
        drag = null;
        return;
      }
      if (!pinch) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, cx: this.cx, cy: this.cy, moved: false };
    });
    cv.addEventListener('pointermove', (e) => {
      const p = local(e);
      if (touch.has(e.pointerId)) touch.set(e.pointerId, p);
      if (pinch) {
        if (touch.size >= 2) {
          const f = twoFingers();
          this.zoomAt(f.mx, f.my, (pinch.k * f.d) / pinch.d, pinch.wx, pinch.wy);
        }
        return;
      }
      if (drag && drag.id === e.pointerId) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > (e.pointerType === 'touch' ? 8 : 3)) drag.moved = true;
        if (drag.moved) {
          this.cx = drag.cx - dx / this.k;
          this.cy = drag.cy + dy / this.k;
          this.draw();
          return;
        }
      }
      if (e.pointerType !== 'touch') this.onHover(this.hit(p.x, p.y));
    });
    const end = (e: PointerEvent, pick: boolean) => {
      touch.delete(e.pointerId);
      if (pinch) {
        // the pinch ends with the last finger; no tap from it
        if (touch.size === 0) pinch = null;
        drag = null;
        return;
      }
      if (pick && drag && drag.id === e.pointerId && !drag.moved) {
        const p = local(e);
        const h = this.hit(p.x, p.y);
        if (e.pointerType === 'touch') this.onHover(h);
        this.onPick(h);
      }
      drag = null;
    };
    cv.addEventListener('pointerup', (e) => end(e, true));
    cv.addEventListener('pointercancel', (e) => end(e, false));
    cv.addEventListener('pointerleave', (e) => e.pointerType !== 'touch' && this.onHover(null));
  }
}
