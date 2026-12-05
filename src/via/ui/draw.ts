// Shared drawing helpers for the via views.

import { colormapRGB } from '../../ui/colormaps';
import type { Colormap } from '../../app/store';

export const COPPER = '#d4924f';
export const COPPER_DIM = 'rgba(212,146,79,0.55)';

/** 256-entry RGB lookup table of a colormap */
export function lut(name: Colormap | 'diverging'): Uint8ClampedArray {
  const out = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = colormapRGB(name, i / 255);
    out[3 * i] = r * 255;
    out[3 * i + 1] = g * 255;
    out[3 * i + 2] = b * 255;
  }
  return out;
}

/** Canvas that tracks the size of its host and the device pixel ratio. */
export class HiDPICanvas {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  dpr = 1;
  constructor(host: HTMLElement, private onResize: () => void) {
    this.canvas = document.createElement('canvas');
    host.append(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(host);
  }
  resize(): void {
    const r = this.canvas.parentElement!.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(50, r.width);
    this.h = Math.max(50, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = this.w + 'px';
    this.canvas.style.height = this.h + 'px';
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.onResize();
  }
}

/** Index i with a[i] <= v < a[i+1] (clamped) for an ascending array. */
export function findCell(a: ArrayLike<number>, v: number): number {
  let lo = 0, hi = a.length - 1;
  if (v <= a[0]) return 0;
  if (v >= a[hi]) return hi - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (a[m] <= v) lo = m;
    else hi = m;
  }
  return lo;
}

/** Area-weighted percentile of a set of values. */
export function weightedPercentile(vals: number[], w: number[], q: number): number {
  const idx = vals.map((_, i) => i).filter((i) => isFinite(vals[i]) && w[i] > 0).sort((a, b) => vals[a] - vals[b]);
  const tot = idx.reduce((s, i) => s + w[i], 0);
  let acc = 0;
  for (const i of idx) {
    acc += w[i];
    if (acc >= q * tot) return vals[i];
  }
  return vals[idx[idx.length - 1]] ?? 1;
}

export function niceStep(span: number, n: number): number {
  const s0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(s0)));
  const r = s0 / mag;
  return (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** small rounded label */
export function tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, opts: { color?: string; bg?: string; align?: 'left' | 'right' | 'center'; font?: string } = {}): void {
  ctx.font = opts.font ?? '11px var(--font-ui, system-ui)';
  const w = ctx.measureText(text).width + 10;
  const x0 = opts.align === 'right' ? x - w : opts.align === 'center' ? x - w / 2 : x;
  ctx.fillStyle = opts.bg ?? 'rgba(10,14,20,0.82)';
  roundRect(ctx, x0, y - 9, w, 17, 4);
  ctx.fill();
  ctx.fillStyle = opts.color ?? '#e6edf3';
  ctx.textAlign = 'left';
  ctx.fillText(text, x0 + 5, y + 3.5);
}
