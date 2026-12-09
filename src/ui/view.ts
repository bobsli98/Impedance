import type { FieldData, Params, Structure, TraceShape } from '../core/types';
import { buildStructure, traceCorners, maskPolygon, trapWidths, isDiff, effH2, etchDelta } from '../core/structure';
import type { Store, ViewMode } from '../app/store';
import { fmtLen, UNIT_LABEL, fmt } from '../app/units';
import { FieldGL, PAN_SLOP } from './fieldGL';
import { scalarField, contourSegments, SampleGrid, fieldLines, potentialRange, modeVoltage, type FieldLine, type ScalarField } from './fieldTools';
import { cssGradient } from './colormaps';
import { el } from './dom';
import { hatchSpec, hatchCopper, hatchFill, cellLength, type HatchSpec, type HatchCellField } from '../core/hatch';
import { hatchCut, cellSpan } from '../core/hatchField';
import { tl } from '../i18n';

interface Cam {
  cx: number;
  cy: number;
  scale: number; // CSS px per mm
  w: number;
  h: number;
}

interface Handle {
  id: string;
  hit: (x: number, y: number) => boolean; // screen coords
  cursor: string;
  title: string;
}

const COPPER = '#d4924f';
/** parameters that change the trace shape: editing them shows the detail lens */
const SHAPE_KEYS: (keyof Params)[] = ['t', 'etchMode', 'etchDelta', 'etchAngle', 'etchFactor', 'widthRef', 'traceOn', 'coreBetween', 'c2'];
const LENS_DIMS = ['t', 'etch', 'c2'];
const COPPER_DARK = '#8a5527';
const COPPER_LIGHT = '#f3c08a';

/** Fill colour for a dielectric depending on its permittivity. */
function dielectricColor(er: number, alpha = 1): string {
  // low er: bluish-grey, FR-4 range: olive green, high er: amber
  const t = Math.min(1, Math.max(0, (er - 1) / 9));
  const h = 200 - t * 150;
  const s = 18 + t * 30;
  const l = 20 + t * 6;
  return `hsla(${h}, ${s}%, ${l}%, ${alpha})`;
}

export class CrossSectionView {
  readonly root: HTMLElement;
  private gl: FieldGL;
  private overlay: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cam: Cam = { cx: 0, cy: 0, scale: 100, w: 800, h: 500 };
  private autoFit = true;
  private camAnim: { from: Cam; to: { cx: number; cy: number; scale: number }; t0: number; dur: number } | null = null;
  private tickRaf = 0;
  private inLens = false;
  private lensAlpha = 0;
  private lensUntil = 0;
  private prevParams: Params | null = null;
  private st: Structure;
  private field: FieldData | null = null;
  private fieldKey = '';
  private stale = false;
  private scalar: ScalarField | null = null;
  private contours: Float32Array[] = [];
  private lines: FieldLine[] = [];
  private grid: SampleGrid | null = null;
  private gridDirty = true;
  private handles: Handle[] = [];
  private highlight: string | null = null;
  private hover: { x: number; y: number } | null = null;
  private legend: HTMLElement;
  private tooltip: HTMLElement;
  private status: HTMLElement;
  private animT = 0;
  private animRaf = 0;
  private dpr = 1;
  private drag: null | { kind: 'pan' | 'handle'; id?: string; sx: number; sy: number; cam: Cam; p0: Params; axis?: 'x' | 'y'; moved?: boolean } = null;
  onDragEnd: () => void = () => {};
  onAutoFitChange: (on: boolean) => void = () => {};

  /** hatched reference planes, if any */
  private hs: HatchSpec | null = null;
  /** the electric solution of the hatched cell: the field picture is a cut through it */
  private cell: HatchCellField | null = null;
  private cutBox: HTMLElement;
  private cutInput: HTMLInputElement;
  private cutText: HTMLElement;

  constructor(private store: Store) {
    this.st = buildStructure(store.params);
    this.hs = hatchSpec(store.params);
    const glCanvas = el('canvas', { class: 'view-gl' }) as HTMLCanvasElement;
    this.overlay = el('canvas', { class: 'view-overlay' }) as HTMLCanvasElement;
    this.legend = el('div', { class: 'legend' });
    this.tooltip = el('div', { class: 'tooltip hidden' });
    this.status = el('div', { class: 'view-status' });
    // the cut through a hatched plane (below its top view)
    this.cutInput = el('input', { type: 'range', class: 'slider', min: '0', max: '1', step: '0.01', 'aria-label': tl('Schnittposition entlang der Leitung') }) as HTMLInputElement;
    this.cutText = el('span', { class: 'hatch-cut-val' });
    this.cutBox = el('div', { class: 'hatch-cut hidden', title: tl('Position des Querschnitts in der Rasterzelle (entlang der Leitung). Das Feldbild ist ein Schnitt durch die 3D-Lösung.') }, [
      el('span', { class: 'hatch-cut-lbl' }, [tl('Schnitt')]),
      this.cutInput,
      this.cutText,
    ]);
    this.cutInput.addEventListener('input', () => {
      this.store.ui.hatchCut = Number(this.cutInput.value);
      this.applyCut();
    });
    for (const ev of ['pointerdown', 'wheel', 'dblclick'] as const) this.cutBox.addEventListener(ev, (e) => e.stopPropagation());
    this.root = el('div', { class: 'view' }, [glCanvas, this.overlay, this.legend, this.tooltip, this.status, this.cutBox]);
    this.gl = new FieldGL(glCanvas);
    this.gl.onRestored = () => this.render();
    this.ctx = this.overlay.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(this.root);
    this.bindEvents();
  }

  // ------------------------------------------------------------ public API
  setParams(p: Params): void {
    this.st = buildStructure(p);
    this.hs = hatchSpec(p);
    this.stale = this.field !== null && JSON.stringify(p) !== this.fieldKey;
    const first = this.prevParams === null;
    // the detail lens pops up while the trace shape is being changed
    if (!first && SHAPE_KEYS.some((k) => p[k] !== this.prevParams![k])) {
      this.lensUntil = performance.now() + 2600;
      this.kick();
    }
    this.prevParams = { ...p };
    if (this.autoFit) {
      if (first) Object.assign(this.cam, this.fitTarget());
      else if (!this.store.interacting) this.animateTo(this.fitTarget());
      else if (this.drag?.kind !== 'handle') {
        // while dragging a slider the frame holds still so changes are visible;
        // it only zooms out when the structure no longer fits
        const t = this.fitTarget();
        if (t.scale < this.cam.scale * 0.92) this.animateTo({ ...t, scale: t.scale * 0.85 });
      }
    } else if (!first && !this.store.interacting && this.lostFromView()) {
      // framed by hand, and the change took the conductors out of sight: frame them again
      this.fit();
    }
    this.render();
  }

  /** an interaction (slider or handle drag) has ended */
  settle(): void {
    if (this.autoFit) this.animateTo(this.fitTarget());
  }

  /**
   * A new field. With a hatched plane the picture is a cut through the
   * solution of its unit cell (`cell`); while that is still being computed
   * (`waiting`) the last cut stays (marked stale), otherwise the 2D field of
   * solid planes is shown.
   */
  setField(field: FieldData, params: Params, cell?: HatchCellField, waiting = false): void {
    if (cell) this.cell = cell;
    else if (waiting && this.cell && this.field?.cutZ !== undefined) {
      this.stale = JSON.stringify(this.store.params) !== this.fieldKey;
      this.render();
      return;
    } else this.cell = null;
    this.fieldKey = JSON.stringify(params);
    this.showFieldData(this.cell ? hatchCut(this.cell, this.cutZ()) : field);
  }

  /** position of the cut along the line (mm) */
  private cutZ(): number {
    const f = Math.min(1, Math.max(0, this.store.ui.hatchCut));
    return f * (this.cell ? cellSpan(this.cell) : this.hs ? cellLength(this.hs) : 0);
  }

  /** the cut was moved */
  private applyCut(): void {
    if (this.cell && this.field?.cutZ !== undefined) this.showFieldData(hatchCut(this.cell, this.cutZ()));
    else this.render();
  }

  private showFieldData(field: FieldData): void {
    this.field = field;
    this.stale = JSON.stringify(this.store.params) !== this.fieldKey;
    const origin: [number, number] = [0, 0];
    this.gl.setMesh(field.xy, field.tri, origin);
    if (this.store.ui.mode >= field.modeNames.length) this.store.ui.mode = 0;
    this.updateScalar();
    this.render();
  }

  setHighlight(dim: string | null): void {
    if (dim === this.highlight) return;
    this.highlight = dim;
    this.drawOverlay();
    this.kick();
  }

  setStatus(html: string): void {
    this.status.innerHTML = html;
  }

  uiChanged(): void {
    this.updateScalar();
    this.render();
    this.syncAnimation();
    this.kick();
  }

  /** fit to the structure (user action): re-enables auto zoom */
  fit(render = true): void {
    this.setAutoFit(true);
    if (render) this.animateTo(this.fitTarget());
    else {
      this.camAnim = null;
      Object.assign(this.cam, this.fitTarget());
      this.gridDirty = true;
    }
  }

  isAutoFit(): boolean {
    return this.autoFit;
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
    this.kick();
  }

  /** run the animation ticker (camera tween, lens fade) while needed */
  private kick(): void {
    if (this.tickRaf) return;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      let changed = false, more = false;
      const a = this.camAnim;
      if (a) {
        const k = Math.min(1, (now - a.t0) / a.dur);
        const e = 1 - Math.pow(1 - k, 3);
        this.cam.scale = Math.exp(Math.log(a.from.scale) + (Math.log(a.to.scale) - Math.log(a.from.scale)) * e);
        this.cam.cx = a.from.cx + (a.to.cx - a.from.cx) * e;
        this.cam.cy = a.from.cy + (a.to.cy - a.from.cy) * e;
        changed = true;
        if (k >= 1) {
          this.camAnim = null;
          this.gridDirty = true;
        } else more = true;
      }
      const want = this.lensWanted(now) ? 1 : 0;
      if (this.lensAlpha !== want) {
        const step = dt / 170;
        this.lensAlpha = want > this.lensAlpha ? Math.min(1, this.lensAlpha + step) : Math.max(0, this.lensAlpha - step);
        changed = true;
        more = true;
      }
      if (this.store.ui.lens === 'auto' && now < this.lensUntil) more = true;
      if (changed) {
        if (a) this.render();
        else this.drawOverlay();
      }
      this.tickRaf = more ? requestAnimationFrame(tick) : 0;
    };
    this.tickRaf = requestAnimationFrame(tick);
  }

  private lensWanted(now: number): boolean {
    const m = this.store.ui.lens;
    if (m === 'off' || !this.lensPossible()) return false;
    if (m === 'on') return true;
    if (this.lensZoom() < 1.8) return false;
    return (this.highlight !== null && LENS_DIMS.includes(this.highlight)) || now < this.lensUntil;
  }

  /** magnification the lens would have relative to the main view */
  private lensZoom(): number {
    const tr = this.st.traces.find((t) => t.t > 0 && !t.ground);
    if (!tr) return 1;
    const LW = Math.min(300, this.cam.w * 0.32), LH = LW * 0.66;
    const spanY = tr.t + (this.st.mask?.c2 ?? 0);
    return Math.min(LH / (spanY * 1.75), LW / (Math.abs(tr.wb - tr.wt) * 1.5 + 1e-12)) / this.cam.scale;
  }

  private lensPossible(): boolean {
    return this.cam.w >= 560 && this.cam.h >= 300 && this.st.traces.some((t) => t.t > 0);
  }

  private fitTarget(): { cx: number; cy: number; scale: number } {
    const b = this.focusBox();
    const pad = { l: 70, r: 110, t: 50, b: 40 };
    const w = Math.max(50, this.cam.w - pad.l - pad.r), h = Math.max(50, this.cam.h - pad.t - pad.b);
    // the side margins are flexible: a tall view trades them for a larger structure
    const full = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0));
    const scale = Math.max(full, Math.min(w / b.minW, h / (b.y1 - b.y0)));
    const cx = (b.x0 + b.x1) / 2 + (pad.r - pad.l) / 2 / scale;
    // open structure: put the ground plane near the bottom, extra room goes to the air above
    const cy =
      this.st.topGround === null
        ? Math.min(b.y0 + (this.cam.h / 2 - pad.b) / scale, (b.y0 + b.y1) / 2 + (pad.t - pad.b) / 2 / scale + (b.y1 - b.y0) * 0.6)
        : (b.y0 + b.y1) / 2 + (pad.t - pad.b) / 2 / scale;
    return { cx, cy, scale };
  }

  /** composite PNG of field + overlay */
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
      if (tr.ground) continue;
      x0 = Math.min(x0, tr.cx - Math.max(tr.wb, tr.wt) / 2);
      x1 = Math.max(x1, tr.cx + Math.max(tr.wb, tr.wt) / 2);
      yTop = Math.max(yTop, tr.yb + tr.t);
    }
    for (const l of st.layers) yTop = Math.max(yTop, l.y1);
    // coplanar ground: the gaps and the start of each strip, not all of a wide strip
    const sigSpan = x1 - x0;
    for (const tr of st.traces) {
      if (!tr.ground) continue;
      const a = tr.cx - Math.max(tr.wb, tr.wt) / 2, b = tr.cx + Math.max(tr.wb, tr.wt) / 2;
      const keep = Math.max(sigSpan * 0.5, (st.topGround ?? yTop) * 1.2);
      if (tr.cx < 0) x0 = Math.min(x0, Math.max(a, b - keep));
      else x1 = Math.max(x1, Math.min(b, a + keep));
    }
    if (st.mask) yTop = Math.max(yTop, st.mask.y0 + st.mask.c1, ...st.traces.map((t) => t.yb + t.t + st.mask!.c2));
    const H = st.topGround ?? yTop;
    const span = x1 - x0;
    const mx = st.topGround !== null ? Math.max(H * 0.8, span * 0.3, 0.05) : Math.max(H * 1.4, span * 0.35, 0.05);
    const plane = this.planeThickness();
    const top = st.topGround !== null ? st.topGround + plane : yTop + Math.max(H * 0.9, span * 0.25);
    // minimum side margin: open structures need room for the fringing field
    const mxMin = st.topGround !== null ? Math.max(H * 0.45, span * 0.15, 0.03) : Math.max(H * 1.0, span * 0.3, 0.05);
    const back = this.hatchBack();
    const hs = this.hs;
    return { x0: x0 - mx, x1: x1 + mx, y0: -plane - (hs?.bottom ? back : 0), y1: top + (hs?.top ? back : 0), minW: span + 2 * Math.min(mx, mxMin) };
  }

  /** what is drawn behind a hatched plane: its dielectric, then the ground (or a strip of air) */
  private hatchBack(): number {
    const hs = this.hs;
    if (!hs) return 0;
    const pt = this.planeThickness();
    return Math.max(hs.backH, pt * 0.5) + pt;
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

  private viewRegion() {
    return { x0: this.sx(0), x1: this.sx(this.cam.w), y0: this.sy(this.cam.h), y1: this.sy(0) };
  }

  // ------------------------------------------------------------ field preparation
  private updateScalar(): void {
    const f = this.field;
    if (!f) return;
    const ui = this.store.ui;
    const mode = Math.min(ui.mode, f.modeNames.length - 1);
    const fb = this.focusBox();
    const kind = ui.view === 'potential' ? 'potential' : ui.view === 'energy' ? 'energy' : 'emag';
    this.scalar = scalarField(f, mode, kind, ui.logScale, fb);
    this.gl.setValues(this.scalar.values);
    const pr = potentialRange(f, mode);
    const levels: number[] = [];
    const nL = 20;
    for (let i = 1; i < nL; i++) levels.push(pr[0] + ((pr[1] - pr[0]) * i) / nL);
    this.contours = ui.showContours || ui.view === 'potential' ? contourSegments(f, f.phi[mode], levels) : [];
    this.gridDirty = true;
    this.gl.setColormap(kind === 'potential' && pr[0] < 0 ? 'diverging' : ui.colormap);
    this.updateLegend();
  }

  private ensureGrid(): void {
    if (!this.field || !this.gridDirty) return;
    const r = this.viewRegion();
    const cell = 1.5 / this.cam.scale;
    const mode = Math.min(this.store.ui.mode, this.field.modeNames.length - 1);
    this.grid = new SampleGrid(this.field, this.st, mode, r, cell);
    this.lines = this.store.ui.showLines ? fieldLines(this.grid, this.st, this.field, mode, Math.round(36 * this.store.ui.lineDensity)) : [];
    this.gridDirty = false;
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
    const title = ui.view === 'potential' ? 'Potential φ' : ui.view === 'energy' ? tl('Energiedichte εr|E|²') : tl('Feldstärke |E|');
    const lo = s.legend[0], hi = s.legend[1];
    const unit = ui.view === 'potential' ? 'V' : ui.view === 'emag' ? 'V/mm' : 'rel.';
    const fmtv = (v: number) => (ui.view === 'energy' ? v.toExponential(1) : fmt(v, 3));
    this.legend.innerHTML = '';
    this.legend.append(
      el('div', { class: 'legend-title' }, [title, el('span', { class: 'muted' }, [` · ${unit}${s.log ? ' · log' : ''}`])]),
      el('div', { class: 'legend-bar', style: `background:${cssGradient(cmap)}` }),
      el('div', { class: 'legend-ticks' }, [el('span', {}, [fmtv(lo)]), el('span', {}, [fmtv(hi)])]),
      el('div', { class: 'legend-note muted' }, [ui.view === 'potential' ? tl('Anregung 1 V') : tl('bei 1 V Anregung')]),
    );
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
    this.overlay.style.width = this.cam.w + 'px';
    this.overlay.style.height = this.cam.h + 'px';
    this.gl.canvas.style.width = this.cam.w + 'px';
    this.gl.canvas.style.height = this.cam.h + 'px';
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
      this.gl.draw(this.cam, this.scalar.range, this.store.ui.view === 'potential' ? 0 : 0);
      this.gl.canvas.style.visibility = 'visible';
    } else {
      this.gl.canvas.style.visibility = 'hidden';
    }
    this.updateLegend();
    this.drawOverlay();
  }

  private drawOverlay(): void {
    const ctx = this.ctx;
    const ui = this.store.ui;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cam.w, this.cam.h);
    const sf = this.showField();
    if (sf && !this.stale && !this.camAnim) this.ensureGrid();
    this.handles = [];

    this.drawLayers(sf);
    if (sf && !this.stale) {
      if (ui.showMesh) this.drawMesh();
      this.drawContours();
      if (ui.showLines) this.drawFieldLines();
    }
    this.drawPlanes();
    this.drawMask(sf);
    this.drawTraces(sf);
    if (ui.showDims) this.drawDimensions();
    this.drawHatchInset();
    this.syncCutBox();
    this.drawLens();
    this.drawHover();
  }

  private drawLayers(sf: boolean): void {
    const ctx = this.ctx;
    const st = this.st;
    const W = this.cam.w;
    if (!sf) {
      // air
      ctx.fillStyle = '#0d131b';
      ctx.fillRect(0, 0, W, this.cam.h);
      for (const l of st.layers) {
        const y0 = this.wy(l.y0), y1 = this.wy(l.y1);
        const hl = this.highlight && this.isLayerHighlighted(l);
        ctx.fillStyle = dielectricColor(l.er, 1);
        ctx.fillRect(0, y1, W, y0 - y1);
        // subtle glass-fibre texture
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, y1, W, y0 - y1);
        ctx.clip();
        ctx.strokeStyle = 'rgba(255,255,255,0.025)';
        ctx.lineWidth = 1;
        const step = 7;
        for (let x = -this.cam.h; x < W; x += step) {
          ctx.beginPath();
          ctx.moveTo(x, y0);
          ctx.lineTo(x + (y0 - y1), y1);
          ctx.stroke();
        }
        ctx.restore();
        if (hl) {
          ctx.fillStyle = 'rgba(80,200,255,0.12)';
          ctx.fillRect(0, y1, W, y0 - y1);
        }
      }
    }
    // interfaces and labels
    ctx.font = '600 11px var(--font-ui, system-ui)';
    for (let i = 0; i < st.layers.length; i++) {
      const l = st.layers[i];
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
      // label at the right
      const midY = (y0 + y1) / 2;
      if (y0 - y1 > 16 && !this.inLens) {
        const txt = `εr ${fmt(l.er, 3)}`;
        const hl = this.highlight && this.isLayerHighlighted(l);
        const tw = ctx.measureText(txt).width;
        const x = W - tw - 18;
        ctx.fillStyle = hl ? 'rgba(20,120,170,0.85)' : 'rgba(8,12,18,0.6)';
        roundRect(ctx, x - 7, midY - 10, tw + 14, 20, 6);
        ctx.fill();
        ctx.fillStyle = hl ? '#fff' : 'rgba(230,237,243,0.9)';
        ctx.fillText(txt, x, midY + 4);
        if (y0 - y1 > 40) {
          ctx.font = '500 10px var(--font-ui, system-ui)';
          ctx.fillStyle = 'rgba(200,210,220,0.55)';
          const nm = l.name;
          ctx.fillText(nm, W - ctx.measureText(nm).width - 18, midY + 22);
          ctx.font = '600 11px var(--font-ui, system-ui)';
        }
      }
    }
    if (st.topGround === null && !this.inLens) {
      const yTop = Math.max(...st.layers.map((l) => l.y1));
      const y = this.wy(yTop);
      const txt = tl('Luft  εr 1');
      ctx.fillStyle = 'rgba(200,210,220,0.5)';
      ctx.font = '500 11px var(--font-ui, system-ui)';
      ctx.fillText(txt, W - ctx.measureText(txt).width - 18, Math.max(16, y - 40));
    }
  }

  private isLayerHighlighted(l: { y0: number; y1: number; er: number; name: string }): boolean {
    const h = this.highlight;
    const p = this.store.params;
    if (!h) return false;
    if (h === 'er1') return l.y0 === 0;
    if (h === 'er2') return this.st.layers.indexOf(l as never) === this.st.layers.length - 1 && p.topology !== 'microstrip';
    if (h === 'ers') return this.st.layers.indexOf(l as never) === 1;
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
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, a, this.cam.w, b - a);
      ctx.clip();
      ctx.strokeStyle = 'rgba(80,40,10,0.22)';
      for (let x = -40; x < this.cam.w + 40; x += 9) {
        ctx.beginPath();
        ctx.moveTo(x, b);
        ctx.lineTo(x + (b - a), a);
        ctx.stroke();
      }
      ctx.restore();
    };
    // board material beyond the reference planes
    const fillBeyond = (yFrom: number, up: boolean) => {
      const y = this.wy(yFrom);
      const a = up ? 0 : y, h = up ? y : this.cam.h - y;
      if (h <= 0) return;
      ctx.fillStyle = '#0c1117';
      ctx.fillRect(0, a, this.cam.w, h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, a, this.cam.w, h);
      ctx.clip();
      ctx.strokeStyle = 'rgba(255,255,255,0.035)';
      for (let x = -this.cam.h; x < this.cam.w + this.cam.h; x += 12) {
        ctx.beginPath();
        ctx.moveTo(x, a + h);
        ctx.lineTo(x + h, a);
        ctx.stroke();
      }
      ctx.restore();
    };
    const hs = this.hs;
    const back = this.hatchBack();
    // the field picture is a cut through the 3D cell: the field behind the plane and in its openings shows
    const cut3d = this.showField() && this.field?.cutZ !== undefined;
    /**
     * A hatched plane, cut across the line: copper only on the bars, the
     * dielectric behind it in the openings; behind that its layer and the
     * ground or air.
     */
    const hatched = (y0: number, y1: number, up: boolean) => {
      const h = hs!;
      const dir = up ? 1 : -1;
      const yPlane = up ? y1 : y0; // outer face of the plane
      const yBack = yPlane + dir * (back - pt);
      const a = this.wy(Math.max(yPlane, yBack)), b = this.wy(Math.min(yPlane, yBack));
      if (!cut3d) {
        ctx.fillStyle = h.backH > 0 ? dielectricColor(h.backEr, 1) : '#0d131b';
        ctx.fillRect(0, a, this.cam.w, b - a);
      } else if (h.backH > 0) {
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, this.wy(yBack));
        ctx.lineTo(this.cam.w, this.wy(yBack));
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (h.backGnd) draw(Math.min(yBack, yBack + dir * pt), Math.max(yBack, yBack + dir * pt));
      else if (!cut3d) {
        const ya = this.wy(up ? yBack + pt : yBack), yb = this.wy(up ? yBack : yBack - pt);
        ctx.fillStyle = '#0d131b';
        ctx.fillRect(0, Math.min(ya, yb), this.cam.w, Math.abs(yb - ya));
      }
      // the openings: the material behind shows through
      if (!cut3d) {
        ctx.fillStyle = h.backH > 0 ? dielectricColor(h.backEr, 1) : '#0d131b';
        ctx.fillRect(0, this.wy(y1), this.cam.w, this.wy(y0) - this.wy(y1));
      }
      // the bars in the cut
      const zc = this.cutZ();
      ctx.save();
      ctx.beginPath();
      let run = -1;
      for (let px = 0; px <= this.cam.w; px++) {
        const cu = px < this.cam.w && hatchCopper(h, this.sx(px + 0.5), zc);
        if (cu && run < 0) run = px;
        if (!cu && run >= 0) {
          ctx.rect(run, this.wy(y1), px - run, this.wy(y0) - this.wy(y1));
          run = -1;
        }
      }
      ctx.clip();
      draw(y0, y1);
      ctx.restore();
      ctx.strokeStyle = 'rgba(243,192,138,0.55)';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      ctx.strokeRect(-2, this.wy(y1) + 0.5, this.cam.w + 4, this.wy(y0) - this.wy(y1) - 1);
      ctx.setLineDash([]);
    };
    const bottomH = !!hs?.bottom, topH = !!hs?.top;
    fillBeyond(-pt - (bottomH ? back : 0), false);
    if (st.topGround !== null) fillBeyond(st.topGround + pt + (topH ? back : 0), true);
    if (bottomH) hatched(-pt, 0, false);
    else draw(-pt, 0);
    if (st.topGround !== null) {
      if (topH) hatched(st.topGround, st.topGround + pt, true);
      else draw(st.topGround, st.topGround + pt);
    }
    ctx.font = '600 10px var(--font-ui, system-ui)';
    const label = (txt: string, y0: number, y1: number, hatch: boolean) => {
      if (this.wy(y0) - this.wy(y1) <= 11) return;
      const y = (this.wy(y0) + this.wy(y1)) / 2 + 4;
      if (hatch) {
        const w = ctx.measureText(txt).width;
        ctx.fillStyle = 'rgba(8,12,18,0.7)';
        roundRect(ctx, 6, y - 11, w + 8, 14, 4);
        ctx.fill();
        ctx.fillStyle = 'rgba(243,192,138,0.95)';
      } else ctx.fillStyle = 'rgba(40,20,5,0.75)';
      ctx.fillText(txt, 10, y);
    };
    const hl = hs ? tl`GND gehacht ${hs.angle}°` : 'GND';
    label(bottomH ? hl : 'GND', -pt, 0, bottomH);
    if (st.topGround !== null) label(topH ? hl : 'GND', st.topGround, st.topGround + pt, topH);
    // the layer behind the hatch
    if (hs && hs.backH > 0 && this.highlight === 'hatchBack') {
      const u = this.store.ui.unit;
      const x = this.cam.w * 0.3;
      const txt = `Hₕ ${fmtLen(hs.backH, u, 4)} ${UNIT_LABEL[u]}`;
      if (bottomH) this.dimV(x, -pt - (back - pt), -pt, txt, 'hatchBack', 'right');
      if (topH && st.topGround !== null) this.dimV(x, st.topGround + pt, st.topGround + back, txt, 'hatchBack', 'right');
    }
  }

  /** top view of the hatch with the traces, in a corner */
  private drawHatchInset(): void {
    const hs = this.hs;
    if (!hs || this.inLens) return;
    const ctx = this.ctx;
    const S = 116, m = 12;
    const x0 = m, y0 = 48; // below the title of the view
    const st = this.st;
    // window: about two pitches or the traces, whichever is larger
    const span = Math.max(...st.traces.map((t) => Math.abs(t.cx) + Math.max(t.wb, t.wt) / 2)) * 2;
    const win = Math.max(2.2 * hs.pitch, span * 1.6);
    const sc = S / win;
    ctx.save();
    ctx.fillStyle = 'rgba(8,12,18,0.82)';
    const sf = this.showField();
    roundRect(ctx, x0 - 6, y0 - 6, S + 12, S + (sf ? 42 : 30) + 26, 8);
    ctx.fill();
    ctx.beginPath();
    ctx.rect(x0, y0, S, S);
    ctx.clip();
    ctx.fillStyle = hs.backH > 0 ? dielectricColor(hs.backEr, 1) : '#0d131b';
    ctx.fillRect(x0, y0, S, S);
    ctx.fillStyle = COPPER;
    const n = 2; // px per sample
    for (let j = 0; j < S; j += n)
      for (let i = 0; i < S; i += n) {
        const x = (i + n / 2 - S / 2) / sc, z = (S / 2 - j - n / 2) / sc;
        if (hatchCopper(hs, x, z)) ctx.fillRect(x0 + i, y0 + j, n, n);
      }
    // the traces run along z (up)
    ctx.fillStyle = 'rgba(95,212,255,0.42)';
    ctx.strokeStyle = 'rgba(95,212,255,0.9)';
    ctx.lineWidth = 1;
    for (const t of st.traces) {
      const w = ((t.wb + t.wt) / 2) * sc;
      const cx = x0 + S / 2 + t.cx * sc;
      ctx.fillRect(cx - w / 2, y0, w, S);
      ctx.strokeRect(cx - w / 2 + 0.5, y0 - 1, w - 1, S + 2);
    }
    // the unit cell (between two mirror planes) and the cut through it
    const Lc = cellLength(hs), zc = this.cutZ();
    const yc = y0 + S / 2 - zc * sc;
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(x0, y0 + S / 2 - Lc * sc, S, Lc * sc);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.setLineDash([2, 3]);
    for (const z of [0, Lc]) {
      ctx.beginPath();
      ctx.moveTo(x0, Math.round(y0 + S / 2 - z * sc) + 0.5);
      ctx.lineTo(x0 + S, Math.round(y0 + S / 2 - z * sc) + 0.5);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = '#ffe066';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x0, yc);
    ctx.lineTo(x0 + S, yc);
    ctx.stroke();
    ctx.restore();
    if (this.highlight === 'hatch') {
      ctx.strokeStyle = '#5fd4ff';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(x0 - 0.5, y0 - 0.5, S + 1, S + 1);
    }
    ctx.font = '500 10px var(--font-ui, system-ui)';
    ctx.fillStyle = 'rgba(200,210,220,0.75)';
    ctx.fillText(tl`Draufsicht · ${fmt(hatchFill(hs.pitch, hs.bar) * 100, 2)} % Cu`, x0, y0 + S + 16);
    if (sf) {
      ctx.fillStyle = 'rgba(200,210,220,0.5)';
      ctx.fillText(this.field?.cutZ !== undefined ? tl('Feldbild: 3D-Schnitt') : tl('Feldbild: massive Fläche'), x0, y0 + S + 29);
    }
  }

  /** the slider of the cut, below the top view of the hatch */
  private syncCutBox(): void {
    const hs = this.hs;
    const on = !!hs && !this.inLens;
    this.cutBox.classList.toggle('hidden', !on);
    if (!on) return;
    const S = 116, y0 = 48;
    this.cutBox.style.transform = `translate(12px, ${y0 + S + (this.showField() ? 36 : 23)}px)`;
    const f = Math.min(1, Math.max(0, this.store.ui.hatchCut));
    if (this.cutInput.value !== String(f)) this.cutInput.value = String(f);
    this.cutInput.style.setProperty('--pct', `${f * 100}%`);
    const u = this.store.ui.unit;
    this.cutText.textContent = `z ${fmtLen(this.cutZ(), u, 3)} ${UNIT_LABEL[u]}`;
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
    const hl = this.highlight && ['mask', 'c1', 'c2', 'c3'].includes(this.highlight);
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
    for (const tr of this.st.traces) {
      const c = traceCorners(tr);
      const pts = c.map(([x, y]) => [this.wx(x), this.wy(y)] as [number, number]);
      ctx.beginPath();
      if (tr.t > 0) {
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
      } else {
        ctx.moveTo(pts[0][0], pts[0][1] + 1.5);
        ctx.lineTo(pts[1][0], pts[1][1] + 1.5);
        ctx.lineTo(pts[1][0], pts[1][1] - 1.5);
        ctx.lineTo(pts[0][0], pts[0][1] - 1.5);
        ctx.closePath();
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
      ctx.strokeStyle = sf ? 'rgba(255,230,200,0.9)' : 'rgba(255,220,180,0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (tr.ground) {
        this.groundHandles(tr, pts, top, bot);
        continue;
      }
      // polarity marker in diff field view
      if (sf && this.field && this.st.nCond === 2) {
        const m = this.store.ui.mode;
        const v = modeVoltage(this.field, m, tr.cond), other = modeVoltage(this.field, m, 3 - tr.cond);
        // differential: + and −; common mode: + on both; one conductor driven: 1 V and 0
        const sign = v * other < 0 ? (v > 0 ? '+' : '−') : v === other ? '+' : v ? '1 V' : '0';
        const cx = (pts[0][0] + pts[1][0]) / 2, cy = (top + bot) / 2;
        if (bot - top > 9) {
          ctx.font = '700 11px var(--font-ui, system-ui)';
          ctx.fillStyle = 'rgba(60,25,0,0.85)';
          ctx.textAlign = 'center';
          ctx.fillText(sign, cx, cy + 4);
          ctx.textAlign = 'left';
        }
      }
      // handles (edges)
      const tolPx = 6;
      const L = (y: number) => {
        const s = (this.sy(y) - tr.yb) / (tr.t || 1);
        return this.wx(c[0][0] + (c[3][0] - c[0][0]) * Math.min(1, Math.max(0, s)));
      };
      const R = (y: number) => {
        const s = (this.sy(y) - tr.yb) / (tr.t || 1);
        return this.wx(c[1][0] + (c[2][0] - c[1][0]) * Math.min(1, Math.max(0, s)));
      };
      const yTopPx = top - 4, yBotPx = bot + 4;
      const inY = (y: number) => y >= yTopPx - 2 && y <= yBotPx + 2;
      this.handles.push({
        id: `edge-${tr.cond}-L`,
        hit: (x, y) => inY(y) && Math.abs(x - L(y)) < tolPx,
        cursor: 'ew-resize',
        title: tl('Breite ziehen'),
      });
      this.handles.push({
        id: `edge-${tr.cond}-R`,
        hit: (x, y) => inY(y) && Math.abs(x - R(y)) < tolPx,
        cursor: 'ew-resize',
        title: tl('Breite ziehen'),
      });
      this.handles.push({
        id: `body-${tr.cond}`,
        hit: (x, y) => inY(y) && x > L(y) + tolPx && x < R(y) - tolPx,
        cursor: 'move',
        title: tl('Leiter verschieben'),
      });
    }
  }

  /** label and drag handles of a coplanar ground strip: inner edge G, outer edge W_G, body G */
  private groundHandles(tr: TraceShape, pts: [number, number][], top: number, bot: number): void {
    const ctx = this.ctx;
    const side = tr.cx < 0 ? 'L' : 'R';
    // inner edge (towards the signal) and outer edge, at the bottom face
    const xIn = side === 'L' ? Math.max(pts[1][0], pts[2][0]) : Math.min(pts[0][0], pts[3][0]);
    const xOut = side === 'L' ? Math.min(pts[0][0], pts[3][0]) : Math.max(pts[1][0], pts[2][0]);
    if (bot - top > 9) {
      ctx.font = '700 10px var(--font-ui, system-ui)';
      ctx.fillStyle = 'rgba(60,25,0,0.85)';
      ctx.textAlign = side === 'L' ? 'right' : 'left';
      ctx.fillText(tl('GND'), xIn + (side === 'L' ? -6 : 6), (top + bot) / 2 + 4);
      ctx.textAlign = 'left';
    }
    const tolPx = 6;
    const inY = (y: number) => y >= top - 6 && y <= bot + 6;
    const lo = Math.min(xIn, xOut), hi = Math.max(xIn, xOut);
    this.handles.push({
      id: `gnd-${side}-in`,
      hit: (x, y) => inY(y) && Math.abs(x - xIn) < tolPx,
      cursor: 'ew-resize',
      title: tl('Abstand zur Masse ziehen'),
    });
    this.handles.push({
      id: `gnd-${side}-out`,
      hit: (x, y) => inY(y) && Math.abs(x - xOut) < tolPx,
      cursor: 'ew-resize',
      title: tl('Breite der Masse ziehen'),
    });
    this.handles.push({
      id: `gnd-${side}-body`,
      hit: (x, y) => inY(y) && x > lo + tolPx && x < hi - tolPx,
      cursor: 'ew-resize',
      title: tl('Massestreifen verschieben'),
    });
  }

  private drawMesh(): void {
    const f = this.field!;
    const ctx = this.ctx;
    const r = this.viewRegion();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    const { tri, xy } = f;
    const nt = tri.length / 3;
    for (let t = 0; t < nt; t++) {
      const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
      const ax = xy[2 * a], ay = xy[2 * a + 1];
      if (ax < r.x0 - 1 || ax > r.x1 + 1 || ay < r.y0 - 1 || ay > r.y1 + 1) continue;
      const px = this.wx(ax), py = this.wy(ay);
      ctx.moveTo(px, py);
      ctx.lineTo(this.wx(xy[2 * b]), this.wy(xy[2 * b + 1]));
      ctx.lineTo(this.wx(xy[2 * c]), this.wy(xy[2 * c + 1]));
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  private drawContours(): void {
    if (!this.contours.length) return;
    const ctx = this.ctx;
    const pot = this.store.ui.view === 'potential';
    ctx.lineWidth = pot ? 1 : 0.8;
    this.contours.forEach((seg, li) => {
      const major = (li + 1) % 5 === 0;
      ctx.strokeStyle = pot ? (major ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.35)') : major ? 'rgba(170,230,255,0.7)' : 'rgba(170,230,255,0.35)';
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
    const anim = this.store.ui.animate;
    ctx.lineWidth = 1.15;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const ln of this.lines) {
      const p = ln.pts;
      ctx.strokeStyle = 'rgba(235,245,255,0.78)';
      if (anim) {
        ctx.setLineDash([7, 9]);
        ctx.lineDashOffset = -this.animT * 0.03 * ln.sign;
      }
      ctx.beginPath();
      ctx.moveTo(this.wx(p[0]), this.wy(p[1]));
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(this.wx(p[i]), this.wy(p[i + 1]));
      ctx.stroke();
      ctx.setLineDash([]);
      // direction arrow at about 40 % of the line length
      if (!anim && p.length > 12) {
        let len = 0;
        for (let i = 2; i < p.length; i += 2) len += Math.hypot(this.wx(p[i]) - this.wx(p[i - 2]), this.wy(p[i + 1]) - this.wy(p[i - 1]));
        if (len < 50) continue;
        let acc = 0;
        const target = len * 0.35;
        for (let i = 2; i < p.length; i += 2) {
          const x0 = this.wx(p[i - 2]), y0 = this.wy(p[i - 1]), x1 = this.wx(p[i]), y1 = this.wy(p[i + 1]);
          const d = Math.hypot(x1 - x0, y1 - y0);
          acc += d;
          if (acc >= target && d > 0) {
            let ux = (x1 - x0) / d, uy = (y1 - y0) / d;
            if (ln.sign < 0) {
              ux = -ux;
              uy = -uy;
            }
            const s = 4.5;
            ctx.fillStyle = 'rgba(235,245,255,0.85)';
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
  /** labels of the horizontal dimensions drawn in this frame (to keep them apart) */
  private dimBoxes: { x0: number; x1: number; y: number }[] = [];

  private drawDimensions(): void {
    this.dimBoxes = [];
    const p = this.store.params;
    const st = this.st;
    const u = this.store.ui.unit;
    const ctx = this.ctx;
    const unit = UNIT_LABEL[u];
    const L = (v: number) => `${fmtLen(v, u, 4)} ${unit}`;
    const trs = st.traces.filter((t) => !t.ground).sort((a, b) => a.cx - b.cx);
    const gnds = st.traces.filter((t) => t.ground).sort((a, b) => a.cx - b.cx);
    const t1 = st.traces[0];
    const diff = isDiff(p);
    const yTopAll = Math.max(...st.traces.map((t) => t.yb + t.t), st.mask ? Math.max(...st.traces.map((t) => t.yb + t.t + st.mask!.c2)) : 0);
    const gap = 26; // px above the structure

    // reference x positions of a trace (at the reference side)
    const refEdges = (tr: typeof t1, w: number): [number, number, number] => {
      const baseDown = tr.wb >= tr.wt;
      const tw2 = trapWidths(p, w);
      let wref: number, y: number;
      const yBase = baseDown ? tr.yb : tr.yb + tr.t;
      const yNarrow = baseDown ? tr.yb + tr.t : tr.yb;
      if (p.widthRef === 'base') { wref = tw2.base; y = yBase; }
      else if (p.widthRef === 'narrow') { wref = tw2.narrow; y = yNarrow; }
      else { wref = (tw2.base + tw2.narrow) / 2; y = tr.yb + tr.t / 2; }
      return [tr.cx - wref / 2, tr.cx + wref / 2, y];
    };

    // W (both traces of a pair are equal)
    {
      const [xa, xb, yr] = refEdges(st.traces[0], p.w);
      this.dimH(xa, xb, this.wy(yTopAll) - gap, `W ${L(p.w)}`, 'w', yr);
    }
    // spacing S
    if (diff && p.topology !== 'broadside') {
      const [, xb] = refEdges(trs[0], p.w);
      const [xa2, , yr] = refEdges(trs[1], p.w);
      const yLine = this.wy(yTopAll) - gap;
      this.dimH(xb, xa2, yLine, `S ${L(p.s)}`, 's', yr, true);
    }
    // coplanar ground: G on the right, W_G of the left strip when it is asked for
    const gR = gnds.find((g) => g.cx > 0), gL = gnds.find((g) => g.cx < 0);
    if (gR) {
      const [, xb, yr] = refEdges(trs[trs.length - 1], p.w);
      const [xg] = refEdges(gR, p.cpwW);
      this.dimH(xb, xg, this.wy(yTopAll) - gap, `${p.cpwLeft === 'same' ? 'G' : 'G_R'} ${L(p.cpwG)}`, 'cpwG', yr, true);
      if (gL && p.cpwLeft === 'other') {
        const [xa, , yl] = refEdges(trs[0], p.w);
        const [, xg2] = refEdges(gL, p.cpwW);
        this.dimH(xg2, xa, this.wy(yTopAll) - gap, `G_L ${L(p.cpwGL)}`, 'cpwGL', yl, true);
      }
      if (this.highlight === 'cpwW') {
        const [xa, xc, yl] = refEdges(gR, p.cpwW);
        this.dimH(xa, xc, this.wy(yTopAll) - gap * 2, `W_G ${L(p.cpwW)}`, 'cpwW', yl);
      }
    }
    // broadside offset
    if (p.topology === 'broadside' && Math.abs(p.offset) > 1e-9) {
      const a = st.traces[0], b = st.traces[1];
      const yLine = this.wy(Math.max(a.yb + a.t, b.yb + b.t)) - gap * 2;
      this.dimH(a.cx, b.cx, yLine, `X ${L(p.offset)}`, 'offset', b.yb + b.t);
    }
    // T at the right of the rightmost trace
    if (t1.t > 0) {
      const tr = trs[trs.length - 1];
      // with coplanar ground the gap is taken by G: T goes onto the right strip
      const g = gnds.find((q) => q.cx < 0);
      if (g) {
        // on the left strip (the legend sits in the lower right)
        const xi = this.wx(g.cx + Math.max(g.wb, g.wt) / 2), xo = this.wx(g.cx - Math.max(g.wb, g.wt) / 2);
        this.dimV(Math.max(xi - 40, (xi + xo) / 2), tr.yb, tr.yb + tr.t, `T ${L(p.t)}`, 't', 'left');
      } else if (gR) {
        const xi = this.wx(gR.cx - Math.max(gR.wb, gR.wt) / 2), xo = this.wx(gR.cx + Math.max(gR.wb, gR.wt) / 2);
        this.dimV(Math.min(xi + 40, (xi + xo) / 2), tr.yb, tr.yb + tr.t, `T ${L(p.t)}`, 't', 'right');
      } else this.dimV(this.wx(tr.cx + Math.max(tr.wb, tr.wt) / 2) + 16, tr.yb, tr.yb + tr.t, `T ${L(p.t)}`, 't', 'right');
    }
    // etch
    const d = etchDelta(p);
    if (d > 0 && t1.t > 0 && (this.highlight === 'etch' || d * this.cam.scale > 3)) {
      const tr = trs[trs.length - 1];
      const baseDown = tr.wb >= tr.wt;
      const yBase = baseDown ? tr.yb : tr.yb + tr.t;
      const yN = baseDown ? tr.yb + tr.t : tr.yb;
      const xb = tr.cx + Math.max(tr.wb, tr.wt) / 2, xn = tr.cx + Math.min(tr.wb, tr.wt) / 2;
      const lbl = p.etchMode === 'angle' ? `θ ${fmt(p.etchAngle, 3)}°` : p.etchMode === 'factor' ? `EF ${fmt(p.etchFactor, 3)}` : `Δ ${L(d)}`;
      const y = this.wy(yN) + (baseDown ? -1 : 1) * 12;
      this.dimH(xn, xb, y, lbl, 'etch', yN, true, true);
      void yBase;
    }
    // heights at the left of the leftmost trace
    const leftX = this.wx(trs[0].cx - Math.max(trs[0].wb, trs[0].wt) / 2) - 22;
    const h2 = effH2(p);
    switch (p.topology) {
      case 'microstrip':
        this.dimV(leftX, 0, p.h1, `H ${L(p.h1)}`, 'h1', 'left');
        break;
      case 'embedded':
        this.dimV(leftX, 0, p.h1, `H₁ ${L(p.h1)}`, 'h1', 'left');
        this.dimV(leftX, p.h1 + p.t, p.h1 + p.t + h2, `H₂ ${L(h2)}`, 'h2', 'left');
        break;
      case 'stripline':
        this.dimV(leftX, 0, p.h1, `H₁ ${L(p.h1)}`, 'h1', 'left');
        this.dimV(leftX, p.h1 + p.t, p.h1 + p.t + h2, `${p.symmetric ? 'H₁' : 'H₂'} ${L(h2)}`, p.symmetric ? 'h1' : 'h2', 'left');
        break;
      case 'broadside': {
        const a = st.traces[0], b = st.traces[1];
        const lx = this.wx(Math.min(a.cx - Math.max(a.wb, a.wt) / 2, b.cx - Math.max(b.wb, b.wt) / 2)) - 22;
        this.dimV(lx, 0, a.yb, `H₁ ${L(p.h1)}`, 'h1', 'left');
        this.dimV(lx, a.yb + a.t, b.yb, `Hₛ ${L(p.hs)}`, 'hs', 'left');
        this.dimV(lx, b.yb + b.t, st.topGround!, `H₂ ${L(h2)}`, 'h2', 'left');
        break;
      }
    }
    // solder mask thickness labels
    if (st.mask && (this.highlight === 'c1' || this.highlight === 'c2' || this.highlight === 'c3' || this.highlight === 'mask')) {
      const m = st.mask;
      const tr = trs[trs.length - 1];
      const xr = tr.cx + Math.max(tr.wb, tr.wt) / 2 + Math.max(0.15 * (this.cam.w / this.cam.scale) * 0.2, m.c2 * 4, 0.05);
      this.dimV(this.wx(xr), m.y0, m.y0 + m.c1, `C₁ ${L(m.c1)}`, 'c1', 'right');
      this.dimV(this.wx(tr.cx), tr.yb + tr.t, tr.yb + tr.t + m.c2, `C₂ ${L(m.c2)}`, 'c2', 'right');
      if (diff) {
        const xm = (trs[0].cx + trs[1].cx) / 2;
        this.dimV(this.wx(xm), m.y0, m.y0 + m.c3, `C₃ ${L(m.c3)}`, 'c3', 'right');
      }
    }
    void ctx;
  }

  private dimStyle(id: string): { color: string; width: number; bg: string } {
    const hl = this.highlight === id;
    return hl
      ? { color: '#5fd4ff', width: 1.6, bg: 'rgba(10,70,100,0.92)' }
      : { color: 'rgba(225,235,245,0.82)', width: 1, bg: 'rgba(8,12,18,0.72)' };
  }

  /** horizontal dimension between world x0..x1 at screen y; extension lines down to world yRef */
  private dimH(x0: number, x1: number, py: number, label: string, id: string, yRef: number, inner = false, small = false): void {
    const ctx = this.ctx;
    const s = this.dimStyle(id);
    const a = this.wx(Math.min(x0, x1)), b = this.wx(Math.max(x0, x1));
    // a label that would cover one drawn before (narrow W next to S) moves a row up
    if (!small) {
      ctx.font = '600 11.5px var(--font-ui, system-ui)';
      const half = ctx.measureText(label).width / 2 + 9;
      const xm = (a + b) / 2;
      for (let k = 0; k < 4 && this.dimBoxes.some((q) => q.y === py && q.x0 < xm + half && q.x1 > xm - half); k++) py -= 24;
      this.dimBoxes.push({ x0: xm - half, x1: xm + half, y: py });
    }
    const yr = this.wy(yRef);
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.width;
    // extension lines
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(a, yr);
    ctx.lineTo(a, py);
    ctx.moveTo(b, yr);
    ctx.lineTo(b, py);
    ctx.stroke();
    ctx.setLineDash([]);
    const span = b - a;
    ctx.beginPath();
    if (span > 22) {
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
    this.label((a + b) / 2, py - (small ? 0 : 0), label, s, inner ? 'above' : 'above', small);
  }

  private dimV(px: number, y0: number, y1: number, label: string, id: string, side: 'left' | 'right'): void {
    const ctx = this.ctx;
    const s = this.dimStyle(id);
    const a = this.wy(y1), b = this.wy(y0);
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.width;
    const span = b - a;
    ctx.beginPath();
    if (span > 22) {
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
    ctx.font = `${small ? 600 : 600} ${small ? 10.5 : 11.5}px var(--font-ui, system-ui)`;
    const tw = ctx.measureText(text).width;
    const h = small ? 16 : 19;
    let bx: number, by: number;
    if (pos === 'above') {
      bx = x - tw / 2 - 7;
      by = y - h - 5;
    } else if (pos === 'left') {
      bx = x - tw - 14 - 8;
      by = y - h / 2;
    } else {
      bx = x + 8;
      by = y - h / 2;
    }
    bx = Math.max(4, Math.min(this.cam.w - tw - 18, bx));
    ctx.fillStyle = s.bg;
    roundRect(ctx, bx, by, tw + 14, h, 5);
    ctx.fill();
    ctx.fillStyle = s.color === 'rgba(225,235,245,0.82)' ? '#e8eef5' : '#fff';
    ctx.fillText(text, bx + 7, by + h / 2 + 4);
  }

  // ------------------------------------------------------------ detail lens
  /** magnified inset of a trace flank: shows thickness, etch and angle in detail */
  private drawLens(): void {
    const alpha = this.lensAlpha;
    if (alpha <= 0.01 || !this.lensPossible() || this.inLens) return;
    const tr = [...this.st.traces].filter((t) => t.t > 0 && !t.ground).sort((a, b) => b.cx - a.cx)[0];
    const ctx = this.ctx;
    const LW = Math.round(Math.min(300, this.cam.w * 0.32)), LH = Math.round(LW * 0.66);
    const X0 = 12, Y0 = 46;
    const c = traceCorners(tr); // bl, br, tr, tl
    const xb = c[1][0], xt = c[2][0];
    const mask = this.st.mask;
    const c2 = mask ? mask.c2 : 0;
    const spanY = tr.t + c2;
    const frameH = spanY * 1.75;
    const frameW = Math.max((frameH * LW) / LH, Math.abs(xb - xt) * 3);
    const scale = Math.min(LW / frameW, LH / frameH);
    const lensCam: Cam = { cx: (xb + xt) / 2 - (LW * 0.06) / scale, cy: tr.yb + spanY * 0.5, scale, w: LW, h: LH };

    const saved = { cam: this.cam, handles: this.handles };
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#0d131b';
    roundRect(ctx, X0, Y0, LW, LH, 10);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.save();
    roundRect(ctx, X0, Y0, LW, LH, 10);
    ctx.clip();
    ctx.translate(X0, Y0);
    this.cam = lensCam;
    this.handles = [];
    this.inLens = true;
    try {
      this.drawLayers(false);
      this.drawPlanes();
      this.drawMask(false);
      this.drawTraces(false);
      this.drawLensDims(tr, c);
    } finally {
      this.inLens = false;
      this.cam = saved.cam;
      this.handles = saved.handles;
    }
    ctx.restore();
    // frame and caption
    ctx.strokeStyle = 'rgba(95,212,255,0.55)';
    ctx.lineWidth = 1.2;
    roundRect(ctx, X0 + 0.5, Y0 + 0.5, LW - 1, LH - 1, 10);
    ctx.stroke();
    const zoom = scale / this.cam.scale;
    const cap = tl`Flanke · ${zoom >= 10 ? Math.round(zoom) : fmt(zoom, 2)}×`;
    ctx.font = '600 10.5px var(--font-ui, system-ui)';
    const tw = ctx.measureText(cap).width;
    ctx.fillStyle = 'rgba(8,12,18,0.8)';
    roundRect(ctx, X0 + 8, Y0 + 8, tw + 14, 18, 5);
    ctx.fill();
    ctx.fillStyle = '#9fe6ff';
    ctx.fillText(cap, X0 + 15, Y0 + 21);
    // where the lens looks in the main view
    const mx = this.wx((xb + xt) / 2), my = this.wy(tr.yb + tr.t / 2);
    if (mx > X0 + LW && mx < this.cam.w && my > 0 && my < this.cam.h) {
      ctx.strokeStyle = 'rgba(95,212,255,0.45)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(X0 + LW, Y0 + LH / 2);
      ctx.lineTo(mx - 7, my);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(mx, my, 7, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawLensDims(tr: Structure['traces'][number], c: [number, number][]): void {
    const ctx = this.ctx;
    const u = this.store.ui.unit;
    const L = (v: number) => `${fmtLen(v, u, 3)} ${UNIT_LABEL[u]}`;
    const yb = tr.yb, yt = tr.yb + tr.t;
    const xb = c[1][0], xt = c[2][0];
    const right = Math.max(xb, xt);
    // thickness
    this.dimV(this.wx(right) + 22, yb, yt, `T ${L(tr.t)}`, 't', 'right');
    // etch back (horizontal offset of the flank)
    const dx = Math.abs(xb - xt);
    const wideY = xb > xt ? yb : yt; // y of the wide edge
    if (dx > 1e-9) {
      const narrowY = wideY === yb ? yt : yb;
      const py = narrowY === yt ? this.wy(yt) - 14 : this.wy(yb) + 30;
      this.dimH(Math.min(xb, xt), Math.max(xb, xt), py, `Δ ${L(dx)}`, 'etch', narrowY, false, true);
      // flank angle at the wide corner
      const ang = Math.atan2(tr.t, dx);
      const cxp = this.wx(Math.max(xb, xt)), cyp = this.wy(wideY);
      const r = 24;
      const s = this.dimStyle('etch');
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      // from the horizontal (pointing into the trace) to the flank
      if (wideY === yb) ctx.arc(cxp, cyp, r, Math.PI, Math.PI + ang, false);
      else ctx.arc(cxp, cyp, r, Math.PI - ang, Math.PI, false);
      ctx.stroke();
      const mid = wideY === yb ? Math.PI + ang / 2 : Math.PI - ang / 2;
      this.label(cxp + Math.cos(mid) * (r + 30), cyp + Math.sin(mid) * (r + 4) + (wideY === yb ? -2 : 18), `θ ${fmt((ang * 180) / Math.PI, 3)}°`, s, 'above', true);
    }
    // solder mask over the trace
    const m = this.st.mask;
    if (m && m.c2 > 0) {
      const px = this.wx(Math.min(xb, xt)) - 46;
      this.dimV(px, yt, yt + m.c2, `C₂ ${L(m.c2)}`, 'c2', 'left');
    }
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
    const idx = this.grid.index(wx, wy);
    if (idx < 0 || !this.grid.set[idx]) {
      tip.classList.add('hidden');
      return;
    }
    const u = this.store.ui.unit;
    const g = this.grid;
    const solid = g.solid[idx];
    const em = Math.hypot(g.ex[idx], g.ey[idx], g.ez[idx]);
    const rows: [string, string][] = [
      ['x, y', `${fmtLen(wx, u, 4)}, ${fmtLen(wy, u, 4)} ${UNIT_LABEL[u]}`],
    ];
    if (solid > 0 && solid < 255) rows.push([tl('Leiter'), `${solid}`]);
    else if (solid === 255) rows.push([tl('Bereich'), tl('Masse')]);
    else {
      rows.push(['φ', `${fmt(g.phi[idx], 4)} V`]);
      rows.push(['|E|', `${fmt(em, 4)} V/mm`]);
      rows.push(['εr', fmt(g.er[idx], 3)]);
    }
    tip.innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    tip.classList.remove('hidden');
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let tx = x + 16, ty = y + 16;
    if (tx + tw > this.cam.w - 6) tx = x - tw - 16;
    if (ty + th > this.cam.h - 6) ty = y - th - 16;
    tip.style.transform = `translate(${tx}px, ${ty}px)`;
    // crosshair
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
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      zoomTo(mx, my, this.cam.scale * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), this.sx(mx), this.sy(my));
    }, { passive: false });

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
        this.drag = { kind: 'handle', id: h.id, sx: x, sy: y, cam: { ...this.cam }, p0: { ...this.store.params } };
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
        } else this.dragHandle(x, y);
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

  private dragHandle(x: number, y: number): void {
    const d = this.drag!;
    const p0 = d.p0;
    const dxw = (x - d.sx) / d.cam.scale;
    const dyw = -(y - d.sy) / d.cam.scale;
    const id = d.id!;
    const patch: Partial<Params> = {};
    const diff = isDiff(p0);
    const min = 0.001;
    if (id.startsWith('gnd-')) {
      // coplanar ground: the inner edge and the body set G, the outer edge W_G
      const [, side, part] = id.split('-');
      const out = side === 'R' ? dxw : -dxw; // movement away from the signal
      // the left strip has a gap of its own when it differs
      const gk = side === 'L' && p0.cpwLeft === 'other' ? 'cpwGL' : 'cpwG';
      if (part === 'out') patch.cpwW = Math.max(min, p0.cpwW + out);
      else patch[gk] = Math.max(min, p0[gk] + out);
      if (part === 'in') patch.cpwW = Math.max(min, p0.cpwW - out);
    } else if (id.startsWith('edge-')) {
      const [, condS, side] = id.split('-');
      const cond = Number(condS);
      const sgn = side === 'R' ? 1 : -1;
      // which trace is on which side
      const st0 = buildStructure(p0);
      const tr = st0.traces.find((t) => t.cond === cond && !t.ground)!;
      const other = st0.traces.find((t) => t.cond !== cond && !t.ground);
      const outer = !other || (side === 'R' ? tr.cx > other.cx : tr.cx < other.cx) || p0.topology === 'broadside';
      if (diff && p0.topology !== 'broadside' && !outer) {
        // inner edge: change the spacing, keep width
        patch.s = Math.max(min, p0.s - sgn * dxw * 2 * (cond === 1 ? 1 : 1) * 0.5 * 2);
        patch.s = Math.max(min, p0.s - 2 * sgn * dxw);
      } else {
        const factor = diff && p0.topology !== 'broadside' ? 1 : 2;
        patch.w = Math.max(min, p0.w + sgn * dxw * factor);
      }
    } else if (id.startsWith('body-')) {
      if (!d.axis) {
        if (Math.hypot(x - d.sx, y - d.sy) < 4) return;
        d.axis = Math.abs(x - d.sx) > Math.abs(y - d.sy) ? 'x' : 'y';
      }
      const cond = Number(id.split('-')[1]);
      if (d.axis === 'x') {
        if (p0.topology === 'broadside') patch.offset = p0.offset + (cond === 2 ? 1 : -1) * dxw * 2;
        else if (diff) {
          const st0 = buildStructure(p0);
          const tr = st0.traces.find((t) => t.cond === cond && !t.ground)!;
          const other = st0.traces.find((t) => t.cond !== cond && !t.ground)!;
          const dir = tr.cx > other.cx ? 1 : -1;
          patch.s = Math.max(min, p0.s + dir * dxw * 2);
        }
      } else {
        if (p0.topology === 'broadside') {
          if (cond === 1) {
            patch.h1 = Math.max(min, p0.h1 + dyw);
            patch.hs = Math.max(min, p0.hs - dyw);
          } else {
            patch.hs = Math.max(min, p0.hs + dyw);
            patch.h2 = Math.max(min, p0.h2 - dyw);
          }
        } else if (p0.topology === 'stripline' && !p0.symmetric) {
          const dy = Math.max(-p0.h1 + min, Math.min(p0.h2 - min, dyw));
          patch.h1 = p0.h1 + dy;
          patch.h2 = p0.h2 - dy;
        } else {
          patch.h1 = Math.max(min, p0.h1 + dyw);
        }
      }
    }
    this.store.setParams(patch);
  }

  // ------------------------------------------------------------ animation
  private syncAnimation(): void {
    const want = this.store.ui.animate && this.store.ui.showLines && this.showField();
    if (want && !this.animRaf) {
      const loop = (t: number) => {
        this.animT = t;
        this.drawOverlay();
        this.animRaf = requestAnimationFrame(loop);
      };
      this.animRaf = requestAnimationFrame(loop);
    } else if (!want && this.animRaf) {
      cancelAnimationFrame(this.animRaf);
      this.animRaf = 0;
      this.drawOverlay();
    }
  }

  currentView(): ViewMode {
    return this.store.ui.view;
  }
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
