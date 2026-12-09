// Cross-section of the crosstalk tool: aggressor, victim, guard traces and the
// field of the chosen excitation. Field lines that end on a passive line (the
// coupling capacitance) are coloured; lines and widths can be dragged.

import type { FieldData, Structure, TraceShape } from '../../core/types';
import { traceCorners, maskPolygon, trapWidths, effH2, etchDelta } from '../../core/structure';
import { fmtLen, UNIT_LABEL, fmt } from '../../app/units';
import { FieldGL, PAN_SLOP } from '../../ui/fieldGL';
import { scalarField, contourSegments, SampleGrid, potentialRange, type ScalarField } from '../../ui/fieldTools';
import { cssGradient } from '../../ui/colormaps';
import { el } from '../../ui/dom';
import type { XStore } from '../store';
import type { XParams, Role } from '../types';
import { buildXStructure, victimOf, geomKey, type XStructure } from '../geometry';
import { fieldModes, condName } from '../solve';
import { tl } from '../../i18n';

interface Cam {
  cx: number;
  cy: number;
  scale: number;
  w: number;
  h: number;
}

interface Handle {
  id: string;
  hit: (x: number, y: number) => boolean;
  cursor: string;
  title: string;
}

interface XLine {
  pts: Float32Array;
  sign: number;
  /** what the line ends on: conductor number, 255 ground, 0 open */
  end: number;
}

const COPPER = '#d4924f';
const COPPER_DARK = '#8a5527';
const COPPER_LIGHT = '#f3c08a';
export const ROLE_COLOR: Record<Role | 'g', string> = { a: '#ff8a5c', a2: '#ff8a5c', v: '#5fd4ff', g: '#a9b4c0' };
const ROLE_NAME: Record<Role | 'g', string> = { a: 'Aggressor', a2: 'Aggressor 2', v: 'Victim', g: 'Guard (GND)' };

function dielectricColor(er: number): string {
  const t = Math.min(1, Math.max(0, (er - 1) / 9));
  return `hsla(${200 - t * 150}, ${18 + t * 30}%, ${20 + t * 6}%, 1)`;
}

export class XCrossView {
  readonly root: HTMLElement;
  private gl: FieldGL;
  private overlay: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cam: Cam = { cx: 0, cy: 0, scale: 100, w: 800, h: 500 };
  private autoFit = true;
  private camAnim: { from: Cam; to: { cx: number; cy: number; scale: number }; t0: number; dur: number } | null = null;
  private tickRaf = 0;
  private xs: XStructure;
  private st: Structure;
  private field: FieldData | null = null;
  private fieldKey = '';
  private stale = false;
  private scalar: ScalarField | null = null;
  private contours: Float32Array[] = [];
  private lines: XLine[] = [];
  private grid: SampleGrid | null = null;
  private gridDirty = true;
  private handles: Handle[] = [];
  private highlight: string | null = null;
  private hover: { x: number; y: number } | null = null;
  private legend: HTMLElement;
  private lineKey: HTMLElement;
  private tooltip: HTMLElement;
  private status: HTMLElement;
  private dpr = 1;
  private first = true;
  /** label boxes drawn in this frame (dimensions move up instead of overlapping) */
  private placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  private drag: null | { kind: 'pan' | 'handle'; id?: string; sx: number; sy: number; cam: Cam; p0: XParams; xs0?: XStructure; moved?: boolean } = null;
  onDragEnd: () => void = () => {};
  onAutoFitChange: (on: boolean) => void = () => {};

  constructor(private store: XStore) {
    this.xs = this.build(store.params) ?? buildXStructure({ ...store.params, guard: false });
    this.st = this.xs.st;
    const glCanvas = el('canvas', { class: 'view-gl' }) as HTMLCanvasElement;
    this.overlay = el('canvas', { class: 'view-overlay' }) as HTMLCanvasElement;
    this.legend = el('div', { class: 'legend' });
    this.lineKey = el('div', { class: 'xt-linekey hidden' });
    this.tooltip = el('div', { class: 'tooltip hidden' });
    this.status = el('div', { class: 'view-status' });
    this.root = el('div', { class: 'view' }, [glCanvas, this.overlay, this.legend, this.lineKey, this.tooltip, this.status]);
    this.gl = new FieldGL(glCanvas);
    this.gl.onRestored = () => this.render();
    this.ctx = this.overlay.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(this.root);
    this.bindEvents();
  }

  private build(p: XParams): XStructure | null {
    try {
      return buildXStructure(p);
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------ public API
  setParams(p: XParams): void {
    const xs = this.build(p);
    if (xs) {
      this.xs = xs;
      this.st = xs.st;
    }
    this.stale = this.field !== null && geomKey(p) !== this.fieldKey;
    if (this.autoFit) {
      if (this.first) Object.assign(this.cam, this.fitTarget());
      else if (!this.store.interacting) this.animateTo(this.fitTarget());
      else if (this.drag?.kind !== 'handle') {
        const t = this.fitTarget();
        if (t.scale < this.cam.scale * 0.92) this.animateTo({ ...t, scale: t.scale * 0.85 });
      }
    } else if (!this.first && !this.store.interacting && this.lostFromView()) {
      // framed by hand, and the change took the conductors out of sight: frame them again
      this.setAutoFit(true);
      this.animateTo(this.fitTarget());
    }
    this.first = false;
    this.gridDirty = true;
    this.render();
  }

  settle(): void {
    if (this.autoFit) this.animateTo(this.fitTarget());
  }

  setField(field: FieldData, key: string): void {
    this.field = field;
    this.fieldKey = key;
    this.stale = geomKey(this.store.params) !== key;
    this.gl.setMesh(field.xy, field.tri, [0, 0]);
    if (this.store.ui.mode >= field.modeNames.length) this.store.ui.mode = 0;
    this.updateScalar();
    this.render();
  }

  setHighlight(dim: string | null): void {
    if (dim === this.highlight) return;
    this.highlight = dim;
    this.drawOverlay();
  }

  setStatus(html: string): void {
    this.status.innerHTML = html;
  }

  uiChanged(): void {
    this.updateScalar();
    this.render();
  }

  fit(render = true): void {
    this.setAutoFit(true);
    if (render) this.animateTo(this.fitTarget());
    else {
      this.camAnim = null;
      Object.assign(this.cam, this.fitTarget());
      this.gridDirty = true;
    }
  }

  private setAutoFit(on: boolean): void {
    if (!on) this.camAnim = null;
    if (on === this.autoFit) return;
    this.autoFit = on;
    this.onAutoFitChange(on);
  }

  private animateTo(t: { cx: number; cy: number; scale: number }): void {
    const c = this.cam;
    const d = Math.abs(Math.log(t.scale / c.scale)) + (Math.hypot(t.cx - c.cx, t.cy - c.cy) * t.scale) / 400;
    if (d < 2e-3) return;
    this.camAnim = { from: { ...c }, to: t, t0: performance.now(), dur: 420 };
    if (this.tickRaf) return;
    const tick = (now: number) => {
      const a = this.camAnim;
      if (!a) {
        this.tickRaf = 0;
        return;
      }
      const k = Math.min(1, (now - a.t0) / a.dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.cam.scale = Math.exp(Math.log(a.from.scale) + (Math.log(a.to.scale) - Math.log(a.from.scale)) * e);
      this.cam.cx = a.from.cx + (a.to.cx - a.from.cx) * e;
      this.cam.cy = a.from.cy + (a.to.cy - a.from.cy) * e;
      if (k >= 1) {
        this.camAnim = null;
        this.gridDirty = true;
      }
      this.render();
      this.tickRaf = this.camAnim ? requestAnimationFrame(tick) : 0;
    };
    this.tickRaf = requestAnimationFrame(tick);
  }

  private fitTarget(): { cx: number; cy: number; scale: number } {
    const b = this.focusBox();
    const pad = { l: 70, r: 110, t: 64, b: 40 };
    const w = Math.max(50, this.cam.w - pad.l - pad.r), h = Math.max(50, this.cam.h - pad.t - pad.b);
    const full = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0));
    const scale = Math.max(full, Math.min(w / b.minW, h / (b.y1 - b.y0)));
    const cx = (b.x0 + b.x1) / 2 + (pad.r - pad.l) / 2 / scale;
    const cy =
      this.st.topGround === null
        ? Math.min(b.y0 + (this.cam.h / 2 - pad.b) / scale, (b.y0 + b.y1) / 2 + (pad.t - pad.b) / 2 / scale + (b.y1 - b.y0) * 0.6)
        : (b.y0 + b.y1) / 2 + (pad.t - pad.b) / 2 / scale;
    return { cx, cy, scale };
  }

  exportPNG(): string {
    const c = document.createElement('canvas');
    c.width = this.overlay.width;
    c.height = this.overlay.height;
    const x = c.getContext('2d')!;
    x.fillStyle = getComputedStyle(this.root).getPropertyValue('--view-bg') || '#0b0f15';
    x.fillRect(0, 0, c.width, c.height);
    if (this.showField()) x.drawImage(this.gl.canvas, 0, 0);
    x.drawImage(this.overlay, 0, 0);
    return c.toDataURL('image/png');
  }

  // ------------------------------------------------------------ geometry helpers
  /**
   * The conductors are out of the picture, or only a speck in it (after the
   * user zoomed or panned and a value then moved or shrank them a lot).
   */
  private lostFromView(): boolean {
    const c = this.cam;
    const px = (x: number) => (x - c.cx) * c.scale + c.w / 2;
    const py = (y: number) => c.h / 2 - (y - c.cy) * c.scale;
    let seen = 0, wMax = 0, hMax = 0;
    for (const tr of this.st.traces) {
      const hw = Math.max(tr.wb, tr.wt) / 2;
      const x0 = px(tr.cx - hw), x1 = px(tr.cx + hw), y0 = py(tr.yb + tr.t), y1 = py(tr.yb);
      if (x1 >= 0 && x0 <= c.w && y1 >= 0 && y0 <= c.h) seen++;
      wMax = Math.max(wMax, x1 - x0);
      hMax = Math.max(hMax, y1 - y0);
    }
    if (!this.st.traces.length) return false;
    // none in the picture, or each smaller than a few pixels
    return seen === 0 || (wMax < 4 && hMax < 4);
  }

  private focusBox(): { x0: number; x1: number; y0: number; y1: number; minW: number } {
    const st = this.st;
    let x0 = Infinity, x1 = -Infinity, yTop = 0;
    for (const tr of st.traces) {
      x0 = Math.min(x0, tr.cx - Math.max(tr.wb, tr.wt) / 2);
      x1 = Math.max(x1, tr.cx + Math.max(tr.wb, tr.wt) / 2);
      yTop = Math.max(yTop, tr.yb + tr.t);
    }
    for (const l of st.layers) yTop = Math.max(yTop, l.y1);
    if (st.mask) yTop = Math.max(yTop, st.mask.y0 + st.mask.c1, ...st.traces.map((t) => t.yb + t.t + st.mask!.c2));
    const H = st.topGround ?? yTop;
    const span = x1 - x0;
    const mx = st.topGround !== null ? Math.max(H * 0.8, span * 0.12, 0.05) : Math.max(H * 1.3, span * 0.15, 0.05);
    const plane = this.planeThickness();
    const top = st.topGround !== null ? st.topGround + plane : yTop + Math.max(H * 0.9, span * 0.12);
    const mxMin = st.topGround !== null ? Math.max(H * 0.45, 0.03) : Math.max(H * 0.9, 0.05);
    return { x0: x0 - mx, x1: x1 + mx, y0: -plane, y1: top, minW: span + 2 * Math.min(mx, mxMin) };
  }

  private planeThickness(): number {
    const st = this.st;
    const H = st.topGround ?? Math.max(...st.layers.map((l) => l.y1), 0.1);
    return Math.max(st.traces[0]?.t ?? 0, H * 0.06);
  }

  private wx(x: number): number {
    return (x - this.cam.cx) * this.cam.scale + this.cam.w / 2;
  }
  private wy(y: number): number {
    return this.cam.h / 2 - (y - this.cam.cy) * this.cam.scale;
  }
  private sx(px: number): number {
    return (px - this.cam.w / 2) / this.cam.scale + this.cam.cx;
  }
  private sy(py: number): number {
    return (this.cam.h / 2 - py) / this.cam.scale + this.cam.cy;
  }

  private showField(): boolean {
    return this.store.ui.view !== 'geometry' && this.field !== null;
  }

  private roleOf(tr: TraceShape): Role | 'g' {
    if (tr.ground) return 'g';
    return this.xs.layout.conds[tr.cond - 1]?.role ?? 'a';
  }

  /** conductor weights of the shown excitation */
  private weights(): number[] {
    const modes = fieldModes(this.xs.layout);
    return modes[Math.min(this.store.ui.mode, modes.length - 1)]?.w ?? [];
  }

  // ------------------------------------------------------------ field preparation
  private updateScalar(): void {
    const f = this.field;
    if (!f) return;
    const ui = this.store.ui;
    const mode = Math.min(ui.mode, f.modeNames.length - 1);
    const kind = ui.view === 'potential' ? 'potential' : 'emag';
    this.scalar = scalarField(f, mode, kind, ui.logScale, this.focusBox());
    this.gl.setValues(this.scalar.values);
    const pr = potentialRange(f, mode);
    const levels: number[] = [];
    for (let i = 1; i < 20; i++) levels.push(pr[0] + ((pr[1] - pr[0]) * i) / 20);
    this.contours = ui.view === 'potential' ? contourSegments(f, f.phi[mode], levels) : [];
    this.gridDirty = true;
    this.gl.setColormap(kind === 'potential' && pr[0] < 0 ? 'diverging' : ui.colormap);
    this.updateLegend();
  }

  private ensureGrid(): void {
    if (!this.field || !this.gridDirty || this.stale) return;
    const r = { x0: this.sx(0), x1: this.sx(this.cam.w), y0: this.sy(this.cam.h), y1: this.sy(0) };
    const mode = Math.min(this.store.ui.mode, this.field.modeNames.length - 1);
    this.grid = new SampleGrid(this.field, this.st, mode, r, 1.5 / this.cam.scale);
    this.lines = this.store.ui.showLines ? xFieldLines(this.grid, this.st, this.weights(), 44) : [];
    this.gridDirty = false;
    this.updateLineKey();
  }

  private updateLegend(): void {
    const s = this.scalar;
    const ui = this.store.ui;
    if (!s || !this.showField()) {
      this.legend.classList.add('hidden');
      return;
    }
    this.legend.classList.remove('hidden');
    const pr = this.field ? potentialRange(this.field, Math.min(ui.mode, this.field.modeNames.length - 1)) : [0, 1];
    const cmap = ui.view === 'potential' && pr[0] < 0 ? 'diverging' : ui.colormap;
    const pot = ui.view === 'potential';
    this.legend.replaceChildren(
      el('div', { class: 'legend-title' }, [pot ? 'Potential φ' : tl('Feldstärke |E|'), el('span', { class: 'muted' }, [` · ${pot ? 'V' : 'V/mm'}${s.log ? ' · log' : ''}`])]),
      el('div', { class: 'legend-bar', style: `background:${cssGradient(cmap)}` }),
      el('div', { class: 'legend-ticks' }, [el('span', {}, [fmt(s.legend[0], 3)]), el('span', {}, [fmt(s.legend[1], 3)])]),
      el('div', { class: 'legend-note muted' }, [tl('aktive Leitungen auf 1 V')]),
    );
  }

  /** what the coloured field lines mean, and their share */
  private updateLineKey(): void {
    const k = this.lineKey;
    if (!this.showField() || !this.store.ui.showLines || this.stale || !this.lines.length) {
      k.classList.add('hidden');
      return;
    }
    const w = this.weights();
    const passive = (end: number) => end > 0 && end < 255 && (w[end - 1] ?? 0) === 0;
    // every line once: lines between two driven conductors are traced from the positive one only
    const byRole = new Map<Role, number>();
    for (const l of this.lines) {
      if (!passive(l.end)) continue;
      const r = this.xs.layout.conds[l.end - 1].role;
      byRole.set(r, (byRole.get(r) ?? 0) + 1);
    }
    const items: HTMLElement[] = [];
    for (const [r, n] of byRole) {
      const name = r === 'v' ? 'Victim' : 'Aggressor';
      items.push(el('div', { class: 'lk-row' }, [el('i', { style: `background:${ROLE_COLOR[r]}` }), tl`endet auf ${name}`, el('b', {}, [`${Math.round((100 * n) / Math.max(1, this.lines.length))} %`])]));
    }
    items.push(el('div', { class: 'lk-row' }, [el('i', { style: 'background:rgba(235,245,255,0.8)' }), tl('endet auf Masse')]));
    k.replaceChildren(el('div', { class: 'lk-title' }, [tl('Feldlinien')]), ...items);
    k.title = tl('Jede Linie trägt denselben elektrischen Fluss. Der Anteil, der auf einer passiven Leitung endet, ist ihre Koppelkapazität relativ zur Gesamtladung (gezählt auf dem Bildausschnitt).');
    k.classList.remove('hidden');
  }

  // ------------------------------------------------------------ rendering
  private resize(): void {
    const r = this.root.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cam.w = Math.max(10, r.width);
    this.cam.h = Math.max(10, r.height);
    this.gl.resize(this.cam.w, this.cam.h, this.dpr);
    this.overlay.width = Math.round(this.cam.w * this.dpr);
    this.overlay.height = Math.round(this.cam.h * this.dpr);
    this.overlay.style.width = this.gl.canvas.style.width = this.cam.w + 'px';
    this.overlay.style.height = this.gl.canvas.style.height = this.cam.h + 'px';
    if (this.autoFit) {
      this.camAnim = null;
      Object.assign(this.cam, this.fitTarget());
    }
    this.gridDirty = true;
    this.render();
  }

  render(): void {
    const sf = this.showField();
    this.root.classList.toggle('stale', this.stale && sf);
    if (sf && this.scalar) {
      this.gl.draw(this.cam, this.scalar.range, 0);
      this.gl.canvas.style.visibility = 'visible';
    } else this.gl.canvas.style.visibility = 'hidden';
    this.updateLegend();
    this.drawOverlay();
    if (!sf || this.stale) this.lineKey.classList.add('hidden');
  }

  private drawOverlay(): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cam.w, this.cam.h);
    const sf = this.showField();
    if (sf && !this.stale && !this.camAnim) this.ensureGrid();
    this.handles = [];
    this.placed = [];
    this.drawLayers(sf);
    if (sf && !this.stale) {
      this.drawContours();
      if (this.store.ui.showLines) this.drawFieldLines();
    }
    this.drawPlanes();
    this.drawMask(sf);
    this.drawTraces(sf);
    this.drawDimensions();
    this.drawHover();
  }

  private drawLayers(sf: boolean): void {
    const ctx = this.ctx;
    const st = this.st;
    const W = this.cam.w;
    if (!sf) {
      ctx.fillStyle = '#0d131b';
      ctx.fillRect(0, 0, W, this.cam.h);
      for (const l of st.layers) {
        const y0 = this.wy(l.y0), y1 = this.wy(l.y1);
        ctx.fillStyle = dielectricColor(l.er);
        ctx.fillRect(0, y1, W, y0 - y1);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, y1, W, y0 - y1);
        ctx.clip();
        ctx.strokeStyle = 'rgba(255,255,255,0.025)';
        for (let x = -this.cam.h; x < W; x += 7) {
          ctx.beginPath();
          ctx.moveTo(x, y0);
          ctx.lineTo(x + (y0 - y1), y1);
          ctx.stroke();
        }
        ctx.restore();
        if (this.layerHighlighted(st.layers.indexOf(l))) {
          ctx.fillStyle = 'rgba(80,200,255,0.12)';
          ctx.fillRect(0, y1, W, y0 - y1);
        }
      }
    }
    ctx.font = '600 11px var(--font-ui, system-ui)';
    st.layers.forEach((l, i) => {
      const y0 = this.wy(l.y0), y1 = this.wy(l.y1);
      if (sf) {
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1;
        for (const y of [l.y0, l.y1]) {
          if (y <= 0 || (st.topGround !== null && y >= st.topGround)) continue;
          ctx.beginPath();
          ctx.moveTo(0, this.wy(y));
          ctx.lineTo(W, this.wy(y));
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      const midY = (y0 + y1) / 2;
      if (y0 - y1 > 16) {
        const txt = `εr ${fmt(l.er, 3)}`;
        const hl = this.layerHighlighted(i);
        const tw = ctx.measureText(txt).width;
        const x = W - tw - 18;
        ctx.fillStyle = hl ? 'rgba(20,120,170,0.85)' : 'rgba(8,12,18,0.6)';
        roundRect(ctx, x - 7, midY - 10, tw + 14, 20, 6);
        ctx.fill();
        ctx.fillStyle = hl ? '#fff' : 'rgba(230,237,243,0.9)';
        ctx.fillText(txt, x, midY + 4);
      }
    });
    if (st.topGround === null) {
      const y = this.wy(Math.max(...st.layers.map((l) => l.y1)));
      const txt = tl('Luft  εr 1');
      ctx.fillStyle = 'rgba(200,210,220,0.5)';
      ctx.font = '500 11px var(--font-ui, system-ui)';
      ctx.fillText(txt, W - ctx.measureText(txt).width - 18, Math.max(16, y - 40));
    }
  }

  private layerHighlighted(i: number): boolean {
    const h = this.highlight, n = this.st.layers.length;
    if (!h) return false;
    if (h === 'er1') return i === 0;
    if (h === 'er2') return i === n - 1 && this.store.params.topology !== 'microstrip';
    if (h === 'ers') return i === 1 && this.store.params.topology === 'broadside';
    return false;
  }

  private drawPlanes(): void {
    const ctx = this.ctx;
    const st = this.st;
    const pt = this.planeThickness();
    const draw = (y0: number, y1: number) => {
      const a = this.wy(y1), b = this.wy(y0);
      const g = ctx.createLinearGradient(0, a, 0, b);
      g.addColorStop(0, COPPER_LIGHT);
      g.addColorStop(0.25, COPPER);
      g.addColorStop(1, COPPER_DARK);
      ctx.fillStyle = g;
      ctx.fillRect(0, a, this.cam.w, b - a);
    };
    const beyond = (yFrom: number, up: boolean) => {
      const y = this.wy(yFrom);
      const a = up ? 0 : y, h = up ? y : this.cam.h - y;
      if (h <= 0) return;
      ctx.fillStyle = '#0c1117';
      ctx.fillRect(0, a, this.cam.w, h);
    };
    beyond(-pt, false);
    if (st.topGround !== null) beyond(st.topGround + pt, true);
    draw(-pt, 0);
    if (st.topGround !== null) draw(st.topGround, st.topGround + pt);
    ctx.font = '600 10px var(--font-ui, system-ui)';
    ctx.fillStyle = 'rgba(40,20,5,0.75)';
    if (this.wy(-pt) - this.wy(0) > 11) ctx.fillText('GND', 10, (this.wy(0) + this.wy(-pt)) / 2 + 4);
    if (st.topGround !== null && this.wy(st.topGround) - this.wy(st.topGround + pt) > 11) ctx.fillText('GND', 10, (this.wy(st.topGround) + this.wy(st.topGround + pt)) / 2 + 4);
  }

  private drawMask(sf: boolean): void {
    const st = this.st;
    if (!st.mask) return;
    const ctx = this.ctx;
    const poly = maskPolygon(st, this.sx(-20), this.sx(this.cam.w + 20));
    if (!poly) return;
    ctx.beginPath();
    poly.forEach(([x, y], i) => (i ? ctx.lineTo(this.wx(x), this.wy(y)) : ctx.moveTo(this.wx(x), this.wy(y))));
    ctx.closePath();
    const hl = this.highlight === 'mask' || this.highlight === 'c1' || this.highlight === 'c2';
    if (!sf) {
      ctx.fillStyle = hl ? 'rgba(60,200,120,0.75)' : 'rgba(34,150,80,0.62)';
      ctx.fill();
    }
    ctx.strokeStyle = sf ? 'rgba(120,255,170,0.75)' : 'rgba(150,255,190,0.85)';
    ctx.lineWidth = hl ? 2 : 1.2;
    ctx.stroke();
  }

  private drawTraces(sf: boolean): void {
    const ctx = this.ctx;
    const w = sf && this.field ? this.weights() : [];
    const tags = new Map<string, { x0: number; x1: number; ybot: number; role: Role | 'g' }>();
    this.st.traces.forEach((tr, ti) => {
      const role = this.roleOf(tr);
      const c = traceCorners(tr);
      const pts = c.map(([x, y]) => [this.wx(x), this.wy(y)] as [number, number]);
      ctx.beginPath();
      if (tr.t > 0) {
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
      } else {
        ctx.rect(pts[0][0], pts[0][1] - 1.5, pts[1][0] - pts[0][0], 3);
      }
      const top = Math.min(pts[2][1], pts[3][1]), bot = pts[0][1];
      const g = ctx.createLinearGradient(0, top, 0, bot);
      g.addColorStop(0, COPPER_LIGHT);
      g.addColorStop(0.35, COPPER);
      g.addColorStop(1, COPPER_DARK);
      ctx.fillStyle = g;
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = sf ? 6 : 10;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = ROLE_COLOR[role];
      ctx.lineWidth = role === 'g' ? 1.2 : 2;
      ctx.stroke();
      if (role === 'g') {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = 'rgba(60,30,5,0.45)';
        ctx.lineWidth = 1;
        for (let x = pts[0][0] - 30; x < pts[1][0] + 30; x += 5) {
          ctx.beginPath();
          ctx.moveTo(x, bot);
          ctx.lineTo(x + (bot - top), top);
          ctx.stroke();
        }
        ctx.restore();
      }
      // conductor name (or voltage in the field view)
      if (bot - top > 9 && pts[1][0] - pts[0][0] > 16) {
        const name = role === 'g' ? '⏚' : condName(this.xs.layout, tr.cond - 1);
        const v = w[tr.cond - 1];
        const txt = role !== 'g' && sf && v !== undefined ? (v === 0 ? '0' : `${v > 0 ? '+' : '−'}${fmt(Math.abs(v), 2)}`) : name;
        ctx.font = '700 11px var(--font-ui, system-ui)';
        ctx.fillStyle = 'rgba(60,25,0,0.88)';
        ctx.textAlign = 'center';
        ctx.fillText(txt, (pts[0][0] + pts[1][0]) / 2, (top + bot) / 2 + 4);
        ctx.textAlign = 'left';
      }
      // tag position of the line group
      const gk = role === 'g' ? `g${ti}` : role;
      const t0 = tags.get(gk);
      const x0 = Math.min(pts[0][0], pts[3][0]), x1 = Math.max(pts[1][0], pts[2][0]);
      tags.set(gk, t0 ? { ...t0, x0: Math.min(t0.x0, x0), x1: Math.max(t0.x1, x1) } : { x0, x1, ybot: bot, role });
      // handles: edges change the width, the body moves the line
      const tol = 6;
      const L = (y: number) => {
        const s = (this.sy(y) - tr.yb) / (tr.t || 1);
        return this.wx(c[0][0] + (c[3][0] - c[0][0]) * Math.min(1, Math.max(0, s)));
      };
      const R = (y: number) => {
        const s = (this.sy(y) - tr.yb) / (tr.t || 1);
        return this.wx(c[1][0] + (c[2][0] - c[1][0]) * Math.min(1, Math.max(0, s)));
      };
      const inY = (y: number) => y >= top - 6 && y <= bot + 6;
      const widthTitle = role === 'g' ? tl('Breite der Guard-Leiterbahn ziehen') : tl('Leiterbreite ziehen');
      this.handles.push({ id: `edge-${ti}-L`, hit: (x, y) => inY(y) && Math.abs(x - L(y)) < tol, cursor: 'ew-resize', title: widthTitle });
      this.handles.push({ id: `edge-${ti}-R`, hit: (x, y) => inY(y) && Math.abs(x - R(y)) < tol, cursor: 'ew-resize', title: widthTitle });
      // the body moves the line (with aggressors on both sides the victim stays in the middle)
      const fixed = role === 'v' && this.xs.layout.conds.some((cc) => cc.role === 'a2');
      if (role !== 'g' && !fixed) {
        const stacked = this.xs.layout.stacked;
        this.handles.push({
          id: `body-${ti}`,
          hit: (x, y) => inY(y) && x > L(y) + tol && x < R(y) - tol,
          cursor: 'ew-resize',
          title: stacked ? tl('Ziehen: seitlicher Versatz X') : tl('Ziehen: Abstand D zwischen Aggressor und Victim'),
        });
      }
    });
    // role tags under the line groups
    ctx.font = '600 10.5px var(--font-ui, system-ui)';
    for (const t of tags.values()) {
      if (t.role === 'g' && tags.size > 4) continue;
      const txt = ROLE_NAME[t.role];
      const tw = ctx.measureText(txt).width;
      const cx = (t.x0 + t.x1) / 2;
      const y = t.ybot + 8;
      ctx.fillStyle = 'rgba(8,12,18,0.72)';
      roundRect(ctx, cx - tw / 2 - 7, y, tw + 14, 17, 8.5);
      ctx.fill();
      ctx.fillStyle = ROLE_COLOR[t.role];
      ctx.fillText(txt, cx - tw / 2, y + 12.5);
    }
  }

  private drawContours(): void {
    const ctx = this.ctx;
    ctx.lineWidth = 1;
    this.contours.forEach((seg, li) => {
      ctx.strokeStyle = (li + 1) % 5 === 0 ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      for (let i = 0; i < seg.length; i += 4) {
        ctx.moveTo(this.wx(seg[i]), this.wy(seg[i + 1]));
        ctx.lineTo(this.wx(seg[i + 2]), this.wy(seg[i + 3]));
      }
      ctx.stroke();
    });
  }

  private drawFieldLines(): void {
    const ctx = this.ctx;
    const w = this.weights();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // plain lines first, the coupling lines on top
    const coupling = (l: XLine) => l.end > 0 && l.end < 255 && (w[l.end - 1] ?? 0) === 0;
    const sorted = [...this.lines].sort((a, b) => Number(coupling(a)) - Number(coupling(b)));
    for (const ln of sorted) {
      const p = ln.pts;
      const cpl = coupling(ln);
      const col = cpl ? ROLE_COLOR[this.xs.layout.conds[ln.end - 1].role] : 'rgba(235,245,255,0.72)';
      ctx.strokeStyle = col;
      ctx.lineWidth = cpl ? 1.8 : 1.05;
      ctx.beginPath();
      ctx.moveTo(this.wx(p[0]), this.wy(p[1]));
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(this.wx(p[i]), this.wy(p[i + 1]));
      ctx.stroke();
      if (p.length > 12) {
        let len = 0;
        for (let i = 2; i < p.length; i += 2) len += Math.hypot(this.wx(p[i]) - this.wx(p[i - 2]), this.wy(p[i + 1]) - this.wy(p[i - 1]));
        if (len < 50) continue;
        let acc = 0;
        for (let i = 2; i < p.length; i += 2) {
          const x0 = this.wx(p[i - 2]), y0 = this.wy(p[i - 1]), x1 = this.wx(p[i]), y1 = this.wy(p[i + 1]);
          const d = Math.hypot(x1 - x0, y1 - y0);
          acc += d;
          if (acc >= len * 0.4 && d > 0) {
            let ux = (x1 - x0) / d, uy = (y1 - y0) / d;
            if (ln.sign < 0) (ux = -ux), (uy = -uy);
            const s = 4.5;
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.moveTo(x1 + ux * s, y1 + uy * s);
            ctx.lineTo(x1 - ux * s - uy * s * 0.75, y1 - uy * s + ux * s * 0.75);
            ctx.lineTo(x1 - ux * s + uy * s * 0.75, y1 - uy * s - ux * s * 0.75);
            ctx.closePath();
            ctx.fill();
            break;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------ dimensions
  private drawDimensions(): void {
    const p = this.store.params;
    const st = this.st;
    const u = this.store.ui.unit;
    const L = (v: number) => `${fmtLen(v, u, 4)} ${UNIT_LABEL[u]}`;
    const v = victimOf(p);
    const layout = this.xs.layout;
    const byRole = (r: Role) => st.traces.filter((t) => !t.ground && layout.conds[t.cond - 1]?.role === r).sort((a, b) => a.cx - b.cx);
    const guards = st.traces.filter((t) => t.ground).sort((a, b) => a.cx - b.cx);
    const top = (trs: TraceShape[]) => Math.max(...trs.map((t) => t.yb + t.t + (st.mask ? st.mask.c2 : 0)));
    const gapPx = 26;
    // reference edges of a trace with nominal width w
    const ref = (tr: TraceShape, w: number): [number, number, number] => {
      const down = tr.wb >= tr.wt;
      const tw = trapWidths(p, w);
      let wr: number, y: number;
      if (p.widthRef === 'base') (wr = tw.base), (y = down ? tr.yb : tr.yb + tr.t);
      else if (p.widthRef === 'narrow') (wr = tw.narrow), (y = down ? tr.yb + tr.t : tr.yb);
      else (wr = (tw.base + tw.narrow) / 2), (y = tr.yb + tr.t / 2);
      return [tr.cx - wr / 2, tr.cx + wr / 2, y];
    };
    const A = byRole('a'), V = byRole('v'), A2 = byRole('a2');
    if (!A.length || !V.length) return;
    if (!layout.stacked) {
      const row = this.wy(Math.max(top(A), top(V), A2.length ? top(A2) : 0)) - gapPx;
      // W, S of the aggressor
      const [a0, a1, ya] = ref(A[0], p.w);
      this.dimH(a0, a1, row, `W ${L(p.w)}`, 'w', ya);
      if (A.length > 1) {
        const [, b1] = ref(A[0], p.w), [c0, , yc] = ref(A[1], p.w);
        this.dimH(b1, c0, row, `S ${L(p.s)}`, 's', yc);
      }
      // D between the groups (one level higher, so it never collides with W/S)
      const row2 = row - 28;
      const aR = ref(A[A.length - 1], p.w), vL = ref(V[0], v.w), vR = ref(V[V.length - 1], v.w);
      this.dimH(aR[1], vL[0], row2, `D ${L(p.gap)}`, 'gap', aR[2]);
      if (A2.length) {
        const a2L = ref(A2[0], p.w);
        this.dimH(vR[1], a2L[0], row2, `D ${L(p.gap)}`, 'gap', a2L[2]);
      }
      // victim width when it differs
      if (!p.vicSame) {
        this.dimH(vL[0], vL[1], row, `W ${L(v.w)}`, 'wv', vL[2]);
        if (V.length > 1) {
          const [, b1] = ref(V[0], v.w), [c0, , yc] = ref(V[1], v.w);
          this.dimH(b1, c0, row, `S ${L(v.s)}`, 'sv', yc);
        }
      }
      if (guards.length && (this.highlight === 'wg' || guards[0].wb * this.cam.scale > 36)) {
        const [g0, g1, yg] = ref(guards[0], p.wg);
        this.dimH(g0, g1, this.wy(top(guards)) - 8, `W_G ${L(p.wg)}`, 'wg', yg, true);
      }
    } else {
      const [a0, a1, ya] = ref(A[0], p.w);
      const [v0, v1, yv] = ref(V[0], v.w);
      const rowV = this.wy(top(V)) - gapPx;
      this.dimH(v0, v1, rowV, `W ${L(v.w)}`, p.vicSame ? 'w' : 'wv', yv);
      // aggressor width below its trace (the victim is above)
      const rowA = this.wy(A[0].yb) + 34;
      this.dimH(a0, a1, rowA + 19 + 5, `W ${L(p.w)}`, 'w', ya);
      if (Math.abs(p.offset) > 1e-9) {
        const ac = (A[0].cx + A[A.length - 1].cx) / 2, vc = (V[0].cx + V[V.length - 1].cx) / 2;
        this.dimH(ac, vc, rowV - 28, `X ${L(p.offset)}`, 'offset', V[0].yb + V[0].t);
      }
    }
    // T at the right of the rightmost trace
    const right = [...st.traces].sort((a, b) => b.cx - a.cx)[0];
    if (right.t > 0) this.dimV(this.wx(right.cx + Math.max(right.wb, right.wt) / 2) + 16, right.yb, right.yb + right.t, `T ${L(p.t)}`, 't', 'right');
    // etch (only when it is visible)
    const d = etchDelta(p);
    if (d > 0 && right.t > 0 && (this.highlight === 'etch' || d * this.cam.scale > 6)) {
      const down = right.wb >= right.wt;
      const yN = down ? right.yb + right.t : right.yb;
      const lbl = p.etchMode === 'angle' ? `θ ${fmt(p.etchAngle, 3)}°` : p.etchMode === 'factor' ? `EF ${fmt(p.etchFactor, 3)}` : `Δ ${L(d)}`;
      this.dimH(right.cx + Math.min(right.wb, right.wt) / 2, right.cx + Math.max(right.wb, right.wt) / 2, this.wy(yN) + (down ? -12 : 12), lbl, 'etch', yN, true, true);
    }
    // heights at the left
    const left = [...st.traces].sort((a, b) => a.cx - b.cx)[0];
    const lx = this.wx(left.cx - Math.max(left.wb, left.wt) / 2) - 22;
    const h2 = effH2(p);
    switch (p.topology) {
      case 'microstrip':
        this.dimV(lx, 0, p.h1, `H ${L(p.h1)}`, 'h1', 'left');
        break;
      case 'embedded':
        this.dimV(lx, 0, p.h1, `H₁ ${L(p.h1)}`, 'h1', 'left');
        this.dimV(lx, p.h1 + p.t, p.h1 + p.t + h2, `H₂ ${L(h2)}`, 'h2', 'left');
        break;
      case 'stripline':
        this.dimV(lx, 0, p.h1, `H₁ ${L(p.h1)}`, 'h1', 'left');
        this.dimV(lx, p.h1 + p.t, p.h1 + p.t + h2, `${p.symmetric ? 'H₁' : 'H₂'} ${L(h2)}`, p.symmetric ? 'h1' : 'h2', 'left');
        break;
      case 'broadside': {
        const a = A[0], b = V[0];
        this.dimV(lx, 0, a.yb, `H₁ ${L(p.h1)}`, 'h1', 'left');
        this.dimV(lx, a.yb + a.t, b.yb, `Hₛ ${L(p.hs)}`, 'hs', 'left');
        this.dimV(lx, b.yb + b.t, st.topGround!, `H₂ ${L(h2)}`, 'h2', 'left');
        break;
      }
    }
  }

  private dimStyle(id: string): { color: string; width: number; bg: string } {
    return this.highlight === id
      ? { color: '#5fd4ff', width: 1.6, bg: 'rgba(10,70,100,0.92)' }
      : { color: 'rgba(225,235,245,0.82)', width: 1, bg: 'rgba(8,12,18,0.72)' };
  }

  private dimH(x0: number, x1: number, py: number, label: string, id: string, yRef: number, inner = false, small = false): void {
    const ctx = this.ctx;
    const s = this.dimStyle(id);
    const a = this.wx(Math.min(x0, x1)), b = this.wx(Math.max(x0, x1));
    // move up while the label would cover one drawn before
    ctx.font = `600 ${small ? 10.5 : 11.5}px var(--font-ui, system-ui)`;
    const tw = ctx.measureText(label).width + 14, h = small ? 16 : 19;
    for (let k = 0; k < 4; k++) {
      const bx = (a + b) / 2 - tw / 2, by = py - h - 5;
      if (!this.placed.some((r) => bx < r.x1 + 3 && bx + tw > r.x0 - 3 && by < r.y1 + 2 && by + h > r.y0 - 2)) break;
      py -= h + 4;
    }
    const yr = this.wy(yRef);
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.width;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(a, yr);
    ctx.lineTo(a, py);
    ctx.moveTo(b, yr);
    ctx.lineTo(b, py);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    if (b - a > 22) {
      ctx.moveTo(a, py);
      ctx.lineTo(b, py);
      ctx.stroke();
      arrow(ctx, a, py, -1, 0);
      arrow(ctx, b, py, 1, 0);
    } else {
      ctx.moveTo(a - 16, py);
      ctx.lineTo(b + 16, py);
      ctx.stroke();
      arrow(ctx, a, py, 1, 0);
      arrow(ctx, b, py, -1, 0);
    }
    void inner;
    this.label((a + b) / 2, py, label, s, 'above', small);
  }

  private dimV(px: number, y0: number, y1: number, label: string, id: string, side: 'left' | 'right'): void {
    const ctx = this.ctx;
    const s = this.dimStyle(id);
    const a = this.wy(y1), b = this.wy(y0);
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.width;
    ctx.beginPath();
    if (b - a > 22) {
      ctx.moveTo(px, a);
      ctx.lineTo(px, b);
      ctx.stroke();
      arrow(ctx, px, a, 0, -1);
      arrow(ctx, px, b, 0, 1);
    } else {
      ctx.moveTo(px, a - 14);
      ctx.lineTo(px, b + 14);
      ctx.stroke();
      arrow(ctx, px, a, 0, 1);
      arrow(ctx, px, b, 0, -1);
    }
    this.label(px, (a + b) / 2, label, s, side, false);
  }

  private label(x: number, y: number, text: string, s: { color: string; bg: string }, pos: 'above' | 'left' | 'right', small: boolean): void {
    const ctx = this.ctx;
    ctx.font = `600 ${small ? 10.5 : 11.5}px var(--font-ui, system-ui)`;
    const tw = ctx.measureText(text).width;
    const h = small ? 16 : 19;
    let bx = pos === 'above' ? x - tw / 2 - 7 : pos === 'left' ? x - tw - 22 : x + 8;
    const by = pos === 'above' ? y - h - 5 : y - h / 2;
    bx = Math.max(4, Math.min(this.cam.w - tw - 18, bx));
    this.placed.push({ x0: bx, x1: bx + tw + 14, y0: by, y1: by + h });
    ctx.fillStyle = s.bg;
    roundRect(ctx, bx, by, tw + 14, h, 5);
    ctx.fill();
    ctx.fillStyle = s.color === 'rgba(225,235,245,0.82)' ? '#e8eef5' : '#fff';
    ctx.fillText(text, bx + 7, by + h / 2 + 4);
  }

  // ------------------------------------------------------------ hover readout
  private drawHover(): void {
    const tip = this.tooltip;
    if (!this.hover || !this.showField() || !this.grid || this.stale || this.drag) {
      tip.classList.add('hidden');
      return;
    }
    const { x, y } = this.hover;
    const wx = this.sx(x), wy = this.sy(y);
    const g = this.grid;
    const idx = g.index(wx, wy);
    if (idx < 0 || !g.set[idx]) {
      tip.classList.add('hidden');
      return;
    }
    const u = this.store.ui.unit;
    const solid = g.solid[idx];
    const rows: [string, string][] = [['x, y', `${fmtLen(wx, u, 4)}, ${fmtLen(wy, u, 4)} ${UNIT_LABEL[u]}`]];
    if (solid > 0 && solid < 255) rows.push([tl('Leiter'), `${condName(this.xs.layout, solid - 1)} · ${fmt(this.weights()[solid - 1] ?? 0, 3)} V`]);
    else if (solid === 255) rows.push([tl('Bereich'), tl('Masse')]);
    else {
      rows.push(['φ', `${fmt(g.phi[idx], 4)} V`]);
      rows.push(['|E|', `${fmt(Math.hypot(g.ex[idx], g.ey[idx]), 4)} V/mm`]);
      rows.push(['εr', fmt(g.er[idx], 3)]);
    }
    tip.innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    tip.classList.remove('hidden');
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let tx = x + 16, ty = y + 16;
    if (tx + tw > this.cam.w - 6) tx = x - tw - 16;
    if (ty + th > this.cam.h - 6) ty = y - th - 16;
    tip.style.transform = `translate(${tx}px, ${ty}px)`;
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.stroke();
  }

  // ------------------------------------------------------------ interaction
  private bindEvents(): void {
    const c = this.overlay;
    /** the world point (wx, wy) at the screen point (mx, my), at this scale */
    const zoomTo = (mx: number, my: number, scale: number, wx: number, wy: number) => {
      this.cam.scale = Math.min(1e6, Math.max(2, scale));
      this.cam.cx = wx - (mx - this.cam.w / 2) / this.cam.scale;
      this.cam.cy = wy + (my - this.cam.h / 2) / this.cam.scale;
      this.setAutoFit(false);
      this.gridDirty = true;
      this.render();
    };
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = c.getBoundingClientRect();
        const mx = e.clientX - r.left, my = e.clientY - r.top;
        zoomTo(mx, my, this.cam.scale * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), this.sx(mx), this.sy(my));
      },
      { passive: false },
    );

    // two fingers: pinch to zoom about the point between them, which follows the fingers
    const touch = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; scale: number; wx: number; wy: number } | null = null;
    const twoFingers = () => {
      const [a, b] = [...touch.values()];
      return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    };

    c.addEventListener('pointerdown', (e) => {
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      try {
        c.setPointerCapture(e.pointerId);
      } catch {
        /* a pointer that is already gone */
      }
      if (e.pointerType === 'touch') touch.set(e.pointerId, { x, y });
      if (touch.size === 2) {
        // the second finger: a drag the first one started is over, the pinch begins
        if (this.drag?.kind === 'handle') {
          this.store.interacting = false;
          this.settle();
          this.onDragEnd();
        }
        this.drag = null;
        const f = twoFingers();
        pinch = { d: f.d, scale: this.cam.scale, wx: this.sx(f.mx), wy: this.sy(f.my) };
        return;
      }
      if (pinch) return;
      const h = this.handles.find((hh) => hh.hit(x, y));
      if (h && e.button === 0) {
        this.drag = { kind: 'handle', id: h.id, sx: x, sy: y, cam: { ...this.cam }, p0: { ...this.store.params }, xs0: this.xs };
        this.store.interacting = true;
      } else {
        this.drag = { kind: 'pan', sx: x, sy: y, cam: { ...this.cam }, p0: this.store.params };
        c.style.cursor = 'grabbing';
      }
    });
    c.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (touch.has(e.pointerId)) touch.set(e.pointerId, { x, y });
      if (pinch) {
        if (touch.size >= 2) {
          const f = twoFingers();
          zoomTo(f.mx, f.my, (pinch.scale * f.d) / pinch.d, pinch.wx, pinch.wy);
        }
        return;
      }
      if (this.drag) {
        const d = this.drag;
        if (d.kind === 'pan') {
          // a tap or a jitter of a few pixels is no pan: it would end the automatic framing
          if (!d.moved && Math.hypot(x - d.sx, y - d.sy) < PAN_SLOP) return;
          d.moved = true;
          this.cam.cx = d.cam.cx - (x - d.sx) / this.cam.scale;
          this.cam.cy = d.cam.cy + (y - d.sy) / this.cam.scale;
          this.setAutoFit(false);
          this.gridDirty = true;
          this.render();
        } else this.dragHandle(x);
        return;
      }
      this.hover = { x, y };
      const h = this.handles.find((hh) => hh.hit(x, y));
      c.style.cursor = h ? h.cursor : 'crosshair';
      c.title = h ? h.title : '';
      this.drawOverlay();
    });
    const end = (e: PointerEvent) => {
      touch.delete(e.pointerId);
      if (pinch) {
        // the pinch ends with the last finger (one lifted first does not start a pan)
        if (touch.size === 0) pinch = null;
        return;
      }
      if (!this.drag) return;
      const wasHandle = this.drag.kind === 'handle';
      this.drag = null;
      c.style.cursor = 'crosshair';
      if (wasHandle) {
        this.store.interacting = false;
        this.settle();
        this.onDragEnd();
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('pointerleave', () => {
      this.hover = null;
      this.drawOverlay();
    });
    c.addEventListener('dblclick', () => this.fit());
  }

  /**
   * Edges change the width of their line group, the body the spacing D (or
   * the offset X between layers). The arrangement stays centred, so a moved
   * line follows the pointer by changing the spacing twice as much.
   */
  private dragHandle(x: number): void {
    const d = this.drag!;
    const p0 = d.p0;
    const xs0 = d.xs0!;
    const dx = (x - d.sx) / d.cam.scale;
    const [kind, tiS, side] = d.id!.split('-');
    const tr = xs0.st.traces[Number(tiS)];
    if (!tr) return;
    const role: Role | 'g' = tr.ground ? 'g' : xs0.layout.conds[tr.cond - 1].role;
    const min = 0.005;
    const v0 = victimOf(p0);
    const patch: Partial<XParams> = {};
    const both = xs0.layout.conds.some((c) => c.role === 'a2');
    if (kind === 'edge') {
      const sgn = side === 'R' ? 1 : -1;
      if (role === 'g') patch.wg = Math.max(min, p0.wg + 2 * sgn * dx);
      else {
        // inner edge of a pair: the spacing within the pair
        const group = xs0.st.traces.filter((t) => !t.ground && xs0.layout.conds[t.cond - 1].role === role).sort((a, b) => a.cx - b.cx);
        const pair = group.length === 2;
        const inner = pair && ((side === 'R' && tr === group[0]) || (side === 'L' && tr === group[1]));
        const vic = role === 'v' && !p0.vicSame;
        if (inner) {
          const s = Math.max(min, (vic ? v0.s : p0.s) - 2 * sgn * dx);
          Object.assign(patch, vic ? { sv: s } : { s });
        } else {
          const w = Math.max(min, (vic ? v0.w : p0.w) + sgn * dx * (pair ? 1 : 2));
          Object.assign(patch, vic ? { wv: w } : { w });
        }
      }
    } else if (xs0.layout.stacked) {
      patch.offset = p0.offset + (role === 'v' ? 2 : -2) * dx;
    } else {
      if (role === 'v' && both) return;
      const dir = role === 'v' || role === 'a2' ? 1 : -1;
      patch.gap = Math.max(min, p0.gap + dir * dx * (both ? 1 : 2));
    }
    // a micrometre is fine enough for a drag
    for (const k of Object.keys(patch) as (keyof XParams)[]) (patch as Record<string, number>)[k] = Math.round((patch[k] as number) * 1000) / 1000;
    this.store.setParams(patch);
  }
}

/**
 * Flux lines from the driven conductors (each carries the same flux). Lines
 * from a negative conductor that end on a positive one are already drawn
 * from the positive side.
 */
export function xFieldLines(grid: SampleGrid, st: Structure, weights: number[], count: number): XLine[] {
  const lines: XLine[] = [];
  const cell = Math.min(grid.dx, grid.dy);
  const off = cell * 1.6;
  const tmp = { ex: 0, ey: 0 };
  const wOf = (cond: number) => weights[cond - 1] ?? 0;
  interface Seed { x: number; y: number; w: number }
  const per: { sign: number; seeds: Seed[]; total: number }[] = [];
  for (const tr of st.traces) {
    if (tr.ground || wOf(tr.cond) === 0) continue;
    const sign = Math.sign(wOf(tr.cond));
    const c = traceCorners(tr);
    const seeds: Seed[] = [];
    let total = 0, perim = 0;
    for (let e = 0; e < 4; e++) perim += Math.hypot(c[(e + 1) % 4][0] - c[e][0], c[(e + 1) % 4][1] - c[e][1]);
    for (let e = 0; e < 4; e++) {
      const a = c[e], b = c[(e + 1) % 4];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len === 0) continue;
      let nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len;
      if (tr.t === 0) (nx = 0), (ny = e === 0 ? -1 : 1);
      const n = Math.max(2, Math.round((600 * len) / perim));
      for (let s = 0; s < n; s++) {
        const f = (s + 0.5) / n;
        const px = a[0] + (b[0] - a[0]) * f + nx * off, py = a[1] + (b[1] - a[1]) * f + ny * off;
        let w = 0;
        const idx = grid.index(px, py);
        if (idx >= 0 && grid.sampleE(px, py, tmp)) w = Math.hypot(tmp.ex, tmp.ey) * (grid.er[idx] || 1) * (len / n);
        seeds.push({ x: px, y: py, w });
        total += w;
      }
    }
    per.push({ sign, seeds, total });
  }
  const all = per.reduce((s, c) => s + c.total, 0);
  if (!(all > 0) || !isFinite(all)) return lines;
  for (const pc of per) {
    // a conductor out of view sends no flux into it: no lines (a step of 0 would never use up the flux)
    if (!(pc.total > 0)) continue;
    const nLines = Math.max(2, Math.round((count * pc.total) / all));
    const step = pc.total / nLines;
    let acc = -step / 2;
    for (const sd of pc.seeds) {
      acc += sd.w;
      while (acc >= 0) {
        acc -= step;
        const pts: number[] = [sd.x, sd.y];
        let x = sd.x, y = sd.y, end = 0;
        for (let it = 0; it < 6000; it++) {
          if (!grid.sampleE(x, y, tmp)) break;
          let m = Math.hypot(tmp.ex, tmp.ey);
          if (m < 1e-12) break;
          const h = cell * 0.7;
          const kx = (pc.sign * tmp.ex) / m, ky = (pc.sign * tmp.ey) / m;
          if (!grid.sampleE(x + kx * h * 0.5, y + ky * h * 0.5, tmp)) break;
          m = Math.hypot(tmp.ex, tmp.ey);
          if (m < 1e-12) break;
          x += ((pc.sign * tmp.ex) / m) * h;
          y += ((pc.sign * tmp.ey) / m) * h;
          const idx = grid.index(x, y);
          if (idx < 0) break;
          if (it % 2 === 0) pts.push(x, y);
          if (grid.solid[idx]) {
            end = grid.solid[idx];
            pts.push(x, y);
            break;
          }
        }
        if (pc.sign < 0 && end > 0 && end < 255 && wOf(end) > 0) continue;
        if (pts.length >= 6) lines.push({ pts: Float32Array.from(pts), sign: pc.sign, end });
      }
    }
  }
  return lines;
}

function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number): void {
  const s = 6, w = 3;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - dx * s - dy * w, y - dy * s + dx * w);
  ctx.lineTo(x - dx * s + dy * w, y - dy * s - dx * w);
  ctx.closePath();
  ctx.fill();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
