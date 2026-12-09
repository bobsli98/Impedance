// Minimal, crisp canvas line chart with hover crosshair and click-to-pick.
import { tl } from '../i18n';
export interface Series {
  name: string;
  color: string;
  dashed?: boolean;
  points: { x: number; y: number }[];
  axis?: 'left' | 'right';
}

export interface ChartOptions {
  xLabel: string;
  yLabel: string;
  y2Label?: string;
  xFormat: (v: number) => string;
  yFormat: (v: number) => string;
  marker?: number;
  hline?: { y: number; label: string };
  /** short name of the x quantity, used to annotate target crossings */
  xName?: string;
  /** mark and label where the first series crosses hline (default on) */
  crossings?: boolean;
  /** text shown without data (two lines) */
  empty?: [string, string];
  /** shaded x ranges behind the curves, labelled at the top (e.g. the elements of a channel) */
  bands?: { x0: number; x1: number; label: string; hi?: boolean; bad?: boolean }[];
}

export function niceTicks(lo: number, hi: number, n = 6): number[] {
  if (!(hi > lo) || !isFinite(hi - lo)) return [lo];
  const span = hi - lo;
  const step0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const r = step0 / mag;
  const step = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
  const out: number[] = [];
  // at most a few dozen: a step lost in the rounding of huge values would never end
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6 && out.length < 60; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

export class LineChart {
  readonly root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private series: Series[] = [];
  private opts: ChartOptions = { xLabel: '', yLabel: '', xFormat: String, yFormat: String };
  private hoverX: number | null = null;
  private w = 600;
  private h = 260;
  private pad = { l: 58, r: 52, t: 26, b: 34 };
  onPick: (x: number) => void = () => {};
  /** the x value under the pointer, null when it leaves */
  onHover: (x: number | null) => void = () => {};

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'chart-canvas';
    this.root = document.createElement('div');
    this.root.className = 'chart';
    this.root.append(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(this.root);
    this.canvas.addEventListener('pointermove', (e) => {
      const r = this.canvas.getBoundingClientRect();
      this.hoverX = e.clientX - r.left;
      this.draw();
      this.onHover(this.invX(this.hoverX));
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.hoverX = null;
      this.draw();
      this.onHover(null);
    });
    this.canvas.addEventListener('click', (e) => {
      const r = this.canvas.getBoundingClientRect();
      const x = this.invX(e.clientX - r.left);
      if (x !== null) this.onPick(x);
    });
  }

  set(series: Series[], opts: ChartOptions): void {
    this.series = series;
    this.opts = opts;
    this.draw();
  }

  private resize(): void {
    const r = this.root.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(100, r.width);
    this.h = Math.max(80, r.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.canvas.style.width = this.w + 'px';
    this.canvas.style.height = this.h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  private bounds() {
    const left = this.series.filter((s) => s.axis !== 'right').flatMap((s) => s.points);
    const right = this.series.filter((s) => s.axis === 'right').flatMap((s) => s.points);
    const all = this.series.flatMap((s) => s.points);
    if (!all.length) return null;
    const xs = all.map((p) => p.x);
    const ext = (pts: { y: number }[]) => {
      const ys = pts.map((p) => p.y).filter(isFinite);
      let lo = Math.min(...ys), hi = Math.max(...ys);
      // the target line widens the range only if it is near the data
      const t = this.opts.hline?.y;
      if (t !== undefined && pts === left) {
        const r = Math.max(hi - lo, Math.abs(hi) * 0.02);
        if (t >= lo - 0.5 * r && t <= hi + 0.5 * r) (lo = Math.min(lo, t)), (hi = Math.max(hi, t));
      }
      if (!(hi > lo)) {
        lo -= Math.abs(lo) * 0.05 + 1e-6;
        hi += Math.abs(hi) * 0.05 + 1e-6;
      }
      const m = (hi - lo) * 0.08;
      return [lo - m, hi + m] as [number, number];
    };
    return {
      x: [Math.min(...xs), Math.max(...xs)] as [number, number],
      y: left.length ? ext(left) : ([0, 1] as [number, number]),
      y2: right.length ? ext(right) : null,
    };
  }

  private invX(px: number): number | null {
    const b = this.bounds();
    if (!b) return null;
    const { l, r } = this.pad;
    const f = (px - l) / (this.w - l - r);
    if (f < -0.02 || f > 1.02) return null;
    return b.x[0] + Math.min(1, Math.max(0, f)) * (b.x[1] - b.x[0]);
  }

  draw(): void {
    const ctx = this.ctx;
    const { w, h, pad } = this;
    ctx.clearRect(0, 0, w, h);
    const b = this.bounds();
    const css = getComputedStyle(this.root);
    const grid = css.getPropertyValue('--chart-grid') || 'rgba(255,255,255,0.07)';
    const text = css.getPropertyValue('--chart-text') || 'rgba(220,230,240,0.7)';
    ctx.font = '11px var(--font-ui, system-ui)';
    if (!b) {
      ctx.fillStyle = text;
      ctx.textAlign = 'center';
      ctx.font = '12px var(--font-ui, system-ui)';
      const [e1, e2] = this.opts.empty ?? [tl('Noch keine Daten – Sweep starten'), tl('Durchgezogen: Feldlöser · gestrichelt: Formel · Klick ins Diagramm übernimmt den Wert')];
      ctx.fillText(e1, w / 2, h / 2 - 8);
      ctx.font = '11px var(--font-ui, system-ui)';
      ctx.globalAlpha = 0.6;
      ctx.fillText(e2, w / 2, h / 2 + 12);
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';
      return;
    }
    const X = (x: number) => pad.l + ((x - b.x[0]) / (b.x[1] - b.x[0] || 1)) * (w - pad.l - pad.r);
    const Y = (y: number, r = b.y) => h - pad.b - ((y - r[0]) / (r[1] - r[0])) * (h - pad.t - pad.b);
    // bands
    const bands = this.opts.bands ?? [];
    bands.forEach((bd, i) => {
      const x0 = Math.max(pad.l, X(bd.x0)), x1 = Math.min(w - pad.r, X(bd.x1));
      if (x1 <= x0) return;
      ctx.fillStyle = bd.hi ? 'rgba(95,212,255,0.13)' : bd.bad ? 'rgba(248,113,113,0.08)' : i % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.012)';
      ctx.fillRect(x0, pad.t, x1 - x0, h - pad.t - pad.b);
      ctx.font = (bd.hi ? '600 ' : '') + '10px var(--font-ui, system-ui)';
      // the whole label, else its first word
      const lbl = [bd.label, bd.label.split(' ')[0]].find((t) => ctx.measureText(t).width + 6 <= x1 - x0);
      if (lbl) {
        ctx.fillStyle = bd.hi ? 'rgba(160,230,255,0.95)' : 'rgba(210,222,235,0.45)';
        ctx.textAlign = 'center';
        ctx.fillText(lbl, (x0 + x1) / 2, pad.t + 11);
      }
    });
    ctx.font = '11px var(--font-ui, system-ui)';
    ctx.textAlign = 'left';
    // grid
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = text;
    for (const t of niceTicks(b.y[0], b.y[1], 5)) {
      const y = Math.round(Y(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(w - pad.r, y);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText(this.opts.yFormat(t), pad.l - 8, y + 4);
    }
    if (b.y2) {
      for (const t of niceTicks(b.y2[0], b.y2[1], 5)) {
        ctx.textAlign = 'left';
        ctx.fillText(this.opts.yFormat(t), w - pad.r + 8, Y(t, b.y2) + 4);
      }
    }
    for (const t of niceTicks(b.x[0], b.x[1], Math.max(3, Math.floor((w - pad.l - pad.r) / 80)))) {
      const x = Math.round(X(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, h - pad.b);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText(this.opts.xFormat(t), x, h - pad.b + 16);
    }
    ctx.textAlign = 'center';
    ctx.fillText(this.opts.xLabel, pad.l + (w - pad.l - pad.r) / 2, h - 6);
    ctx.save();
    ctx.translate(14, pad.t + (h - pad.t - pad.b) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(this.opts.yLabel, 0, 0);
    ctx.restore();
    if (b.y2 && this.opts.y2Label) {
      ctx.save();
      ctx.translate(w - 10, pad.t + (h - pad.t - pad.b) / 2);
      ctx.rotate(Math.PI / 2);
      ctx.fillText(this.opts.y2Label, 0, 0);
      ctx.restore();
    }
    ctx.textAlign = 'left';
    // target line
    if (this.opts.hline && this.opts.hline.y >= b.y[0] && this.opts.hline.y <= b.y[1]) {
      const y = Y(this.opts.hline.y);
      ctx.strokeStyle = 'rgba(120,220,140,0.75)';
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(w - pad.r, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(120,220,140,0.9)';
      ctx.fillText(this.opts.hline.label, pad.l + 6, y - 5);
      // where the (solver) curve crosses the target
      const pts = this.opts.crossings === false ? [] : (this.series[0]?.points ?? []);
      const ty = this.opts.hline.y;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], c = pts[i];
        if ((a.y - ty) * (c.y - ty) > 0 || a.y === c.y) continue;
        const xc = a.x + ((ty - a.y) / (c.y - a.y)) * (c.x - a.x);
        const px = X(xc);
        ctx.fillStyle = 'rgba(120,220,140,1)';
        ctx.beginPath();
        ctx.arc(px, y, 4, 0, Math.PI * 2);
        ctx.fill();
        const lbl = `${this.opts.xName ? this.opts.xName + ' = ' : ''}${this.opts.xFormat(xc)}`;
        const tw = ctx.measureText(lbl).width;
        const lx = Math.min(Math.max(px - tw / 2, pad.l + 2), w - pad.r - tw - 2);
        const ly = y + 16;
        ctx.fillStyle = 'rgba(10,14,20,0.85)';
        ctx.fillRect(lx - 4, ly - 11, tw + 8, 15);
        ctx.fillStyle = 'rgba(140,235,160,1)';
        ctx.fillText(lbl, lx, ly);
      }
    } else if (this.opts.hline) {
      // off-scale target: small hint at the edge it lies beyond
      const above = this.opts.hline.y > b.y[1];
      ctx.fillStyle = 'rgba(120,220,140,0.9)';
      ctx.fillText(`${this.opts.hline.label} ${above ? '↑' : '↓'}`, pad.l + 6, above ? pad.t + 12 : h - pad.b - 6);
    }
    // current value marker
    if (this.opts.marker !== undefined && this.opts.marker >= b.x[0] && this.opts.marker <= b.x[1]) {
      const x = X(this.opts.marker);
      ctx.strokeStyle = 'rgba(255,190,90,0.8)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, h - pad.b);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // series
    for (const s of this.series) {
      const r = s.axis === 'right' && b.y2 ? b.y2 : b.y;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.dashed ? 1.5 : 2.2;
      ctx.setLineDash(s.dashed ? [6, 4] : []);
      ctx.beginPath();
      s.points.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y, r)) : ctx.moveTo(X(p.x), Y(p.y, r))));
      ctx.stroke();
      ctx.setLineDash([]);
      if (!s.dashed && s.points.length < 60) {
        ctx.fillStyle = s.color;
        for (const p of s.points) {
          ctx.beginPath();
          ctx.arc(X(p.x), Y(p.y, r), 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // legend
    let lx = pad.l + 8;
    for (const s of this.series) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2;
      ctx.setLineDash(s.dashed ? [5, 3] : []);
      ctx.beginPath();
      ctx.moveTo(lx, 12);
      ctx.lineTo(lx + 18, 12);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = text;
      ctx.fillText(s.name, lx + 24, 16);
      lx += 34 + ctx.measureText(s.name).width;
    }
    // hover
    if (this.hoverX !== null && this.hoverX >= pad.l && this.hoverX <= w - pad.r) {
      const xv = b.x[0] + ((this.hoverX - pad.l) / (w - pad.l - pad.r)) * (b.x[1] - b.x[0]);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.moveTo(this.hoverX, pad.t);
      ctx.lineTo(this.hoverX, h - pad.b);
      ctx.stroke();
      const lines: [string, string][] = [];
      for (const s of this.series) {
        const pts = s.points;
        if (pts.length < 2) continue;
        let i = pts.findIndex((p) => p.x >= xv);
        if (i <= 0) i = 1;
        const a = pts[i - 1], c = pts[i];
        const f = (xv - a.x) / (c.x - a.x || 1);
        const yv = a.y + f * (c.y - a.y);
        const r = s.axis === 'right' && b.y2 ? b.y2 : b.y;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(this.hoverX, Y(yv, r), 3.5, 0, Math.PI * 2);
        ctx.fill();
        lines.push([s.color, `${s.name}: ${this.opts.yFormat(yv)}`]);
      }
      const head = `${this.opts.xLabel.split(' ')[0]} = ${this.opts.xFormat(xv)}`;
      ctx.font = '600 11px var(--font-ui, system-ui)';
      const tw = Math.max(ctx.measureText(head).width, ...lines.map((l) => ctx.measureText(l[1]).width)) + 20;
      const th = 20 + lines.length * 16;
      let bx = this.hoverX + 12;
      if (bx + tw > w - 4) bx = this.hoverX - tw - 12;
      const by = pad.t + 24;
      ctx.fillStyle = 'rgba(10,14,20,0.92)';
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillText(head, bx + 10, by + 15);
      ctx.font = '11px var(--font-ui, system-ui)';
      lines.forEach(([c, t], i) => {
        ctx.fillStyle = c;
        ctx.fillText(t, bx + 10, by + 31 + i * 16);
      });
    }
  }
}
