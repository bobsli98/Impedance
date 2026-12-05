// Side view of the via (cut through the axis): stackup, copper, field of the
// axisymmetric solution and the local impedance profile along z.

import type { ViaStore } from '../store';
import type { ViaResult, RZField } from '../types';
import { buildViaGeom, holeRadius, type ViaGeom } from '../geometry';
import { gndPositions } from '../slices';
import { profile } from '../line';
import { layerZ } from '../../suite/stackup';
import { fmt, fmtLen, UNIT_LABEL } from '../../app/units';
import { el } from '../../ui/dom';
import { HiDPICanvas, lut, findCell, weightedPercentile, niceStep, tag, COPPER } from './draw';

interface Frame {
  /** main area in px */
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** world → px */
  s: number;
  cx: number;
  zTop: number;
  /** profile strip */
  px0: number;
  pw: number;
}

export class SideView {
  readonly root: HTMLElement;
  private c: HiDPICanvas;
  private geom: ViaGeom | null = null;
  private geomErr: string | null = null;
  private res: ViaResult | null = null;
  private img: { key: string; canvas: HTMLCanvasElement } | null = null;
  private nodeE: { field: RZField; e: Float32Array; eref: number } | null = null;
  private frame: Frame | null = null;
  private hover: { x: number; y: number } | null = null;
  private tip: HTMLElement;

  constructor(private store: ViaStore) {
    this.root = el('div', { class: 'view via-view' });
    this.c = new HiDPICanvas(this.root, () => this.draw());
    this.tip = el('div', { class: 'tooltip hidden' });
    this.root.append(this.tip);
    this.c.canvas.addEventListener('pointermove', (e) => {
      const r = this.c.canvas.getBoundingClientRect();
      this.hover = { x: e.clientX - r.left, y: e.clientY - r.top };
      this.updateTip();
    });
    this.c.canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.tip.classList.add('hidden');
    });
  }

  update(): void {
    try {
      this.geom = buildViaGeom(this.store.stack, this.store.params);
      this.geomErr = null;
    } catch (e) {
      this.geom = null;
      this.geomErr = (e as Error).message;
    }
    this.draw();
  }

  setResult(r: ViaResult | null): void {
    this.res = r;
    this.draw();
  }

  private fieldMode(): boolean {
    return this.store.ui.field !== 'geometry' && !!this.res?.field && !!this.geom;
  }

  /** half-width of the shown world */
  private halfWidth(g: ViaGeom): number {
    const p = this.store.params;
    const gnd = p.gnd > 0 ? p.gndDist + p.gndDrill / 2 : 0;
    if (this.fieldMode()) {
      const R = this.res!.odd.Rshell;
      const cap = Math.max(gnd, p.antipad / 2, g.rPad) * 1.7;
      return Math.max(Math.min(R, cap), p.antipad / 2, g.rPad) * 1.1;
    }
    if (p.diff) return (p.pitch / 2 + Math.max(gnd, p.antipad / 2, g.rPad)) * 1.1;
    return Math.max(gnd, p.antipad / 2, g.rPad) * 1.15;
  }

  private layout(g: ViaGeom): Frame {
    const W = this.c.w, H = this.c.h;
    const pw = Math.round(Math.min(230, Math.max(150, W * 0.22)));
    const left = 64, right = pw + 26, top = 30, bot = 30;
    const w = W - left - right, h = H - top - bot;
    const air = g.H * 0.1;
    const zTop = -air, zBot = g.H + air;
    const hw = this.halfWidth(g);
    const s = Math.min(w / (2 * hw), h / (zBot - zTop));
    const used = (zBot - zTop) * s;
    return { x0: left, y0: top + (h - used) / 2, w, h: used, s, cx: left + w / 2, zTop, px0: W - pw - 10, pw };
  }

  private X(f: Frame, x: number): number {
    return f.cx + x * f.s;
  }
  private Y(f: Frame, z: number): number {
    return f.y0 + (z - f.zTop) * f.s;
  }

  draw(): void {
    const { ctx, w: W, h: H } = this.c;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = getComputedStyle(this.root).getPropertyValue('--view-bg') || '#0b0f15';
    ctx.fillRect(0, 0, W, H);
    const g = this.geom;
    if (!g) {
      this.drawStackOnly();
      return;
    }
    const f = (this.frame = this.layout(g));
    const field = this.fieldMode();
    this.drawBands(f, g, field);
    if (field) this.drawField(f);
    this.drawCopper(f, g, field);
    this.drawLabels(f, g, field);
    this.drawProfile(f, g);
  }

  /** without a valid via: show the stackup and the reason */
  private drawStackOnly(): void {
    const { ctx, w: W, h: H } = this.c;
    const st = this.store.stack;
    const z = layerZ(st);
    const top = 40, h = H - 90;
    const s = h / z.H;
    st.cu.forEach((c, i) => {
      ctx.fillStyle = c.role === 'plane' ? COPPER : 'rgba(212,146,79,0.35)';
      ctx.fillRect(80, top + z.cuTop[i] * s, W - 160, Math.max(2, c.t * s));
      ctx.fillStyle = 'rgba(220,230,240,0.7)';
      ctx.font = '11px var(--font-ui, system-ui)';
      ctx.fillText(c.name, 30, top + (z.cuTop[i] + c.t / 2) * s + 4);
    });
    if (this.geomErr) tag(ctx, '⚠ ' + this.geomErr, W / 2, H - 28, { align: 'center', color: '#f87171' });
  }

  private drawBands(f: Frame, g: ViaGeom, field: boolean): void {
    const ctx = this.c.ctx;
    const xl = f.x0, xr = f.x0 + f.w;
    for (const b of g.bands) {
      if (b.kind !== 'diel') continue;
      const y0 = this.Y(f, b.z0), y1 = this.Y(f, b.z1);
      // permittivity tints the laminate: higher εr → denser green
      const a = field ? 0.0 : Math.min(0.3, 0.08 + (b.er - 3) * 0.06);
      ctx.fillStyle = `rgba(70,140,90,${a})`;
      ctx.fillRect(xl, y0, xr - xl, y1 - y0);
    }
    // board outline
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(xl + 0.5, this.Y(f, 0) + 0.5, xr - xl - 1, this.Y(f, g.H) - this.Y(f, 0));
    if (!field) {
      // back-drilled holes are empty
      for (const h of g.holes) this.holeRects(f, h.z0, h.z1, h.r).forEach(([x, y, w, hh]) => {
        ctx.fillStyle = '#0b0f15';
        ctx.fillRect(x, y, w, hh);
      });
    }
  }

  private holeRects(f: Frame, z0: number, z1: number, r: number): [number, number, number, number][] {
    const p = this.store.params;
    const cs = p.diff && !this.fieldMode() ? [-p.pitch / 2, p.pitch / 2] : [0];
    return cs.map((c) => [this.X(f, c - r), this.Y(f, z0), 2 * r * f.s, (z1 - z0) * f.s]);
  }

  private fieldKey(): string {
    const ui = this.store.ui;
    const f = this.frame!;
    return [ui.field, ui.colormap, ui.logScale, this.c.w, this.c.h, f.s, f.cx, f.y0, this.res?.ms, this.res?.levels.join()].join('|');
  }

  private nodeField(field: RZField): { e: Float32Array; eref: number } {
    if (this.nodeE?.field === field) return this.nodeE;
    const { r, z, u, cell } = field;
    const nr = r.length, nz = z.length;
    const e = new Float32Array(nr * nz), wsum = new Float32Array(nr * nz);
    const cellE: number[] = [], cellW: number[] = [];
    for (let k = 0; k < nz - 1; k++) {
      for (let i = 0; i < nr - 1; i++) {
        const q = k * (nr - 1) + i;
        if (cell[q] !== 0) continue;
        const n = k * nr + i;
        const dr = r[i + 1] - r[i], dz = z[k + 1] - z[k];
        const gr = (u[n + 1] - u[n] + u[n + nr + 1] - u[n + nr]) / (2 * dr);
        const gz = (u[n + nr] - u[n] + u[n + nr + 1] - u[n + 1]) / (2 * dz);
        const m = Math.hypot(gr, gz);
        cellE.push(m);
        cellW.push(dr * dz);
        for (const nn of [n, n + 1, n + nr, n + nr + 1]) {
          e[nn] += m;
          wsum[nn] += 1;
        }
      }
    }
    for (let n = 0; n < e.length; n++) e[n] = wsum[n] > 0 ? e[n] / wsum[n] : 0;
    const eref = weightedPercentile(cellE, cellW, 0.99);
    this.nodeE = { field, e, eref };
    return this.nodeE;
  }

  private drawField(f: Frame): void {
    const res = this.res!;
    const fld = res.field!.rz;
    const key = this.fieldKey();
    if (!this.img || this.img.key !== key) {
      const W = Math.round(f.w), Hh = Math.round(f.h);
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, W);
      cv.height = Math.max(1, Hh);
      const cx = cv.getContext('2d')!;
      const im = cx.createImageData(cv.width, cv.height);
      const { r, z, u, cell } = fld;
      const nr = r.length;
      const ui = this.store.ui;
      const L = lut(ui.colormap);
      const pot = ui.field === 'potential';
      const ne = pot ? null : this.nodeField(fld);
      const R = r[nr - 1];
      const logS = ui.logScale;
      for (let py = 0; py < cv.height; py++) {
        const zz = f.zTop + (py + 0.5) / f.s;
        const k = findCell(z, zz);
        const tz = Math.min(1, Math.max(0, (zz - z[k]) / (z[k + 1] - z[k])));
        for (let px = 0; px < cv.width; px++) {
          const xx = (f.x0 + px + 0.5 - f.cx) / f.s;
          const rr = Math.abs(xx);
          if (rr >= R) continue;
          const i = findCell(r, rr);
          if (cell[k * (nr - 1) + i] !== 0) continue;
          const tr = (rr - r[i]) / (r[i + 1] - r[i]);
          const n = k * nr + i;
          const a = pot ? u : ne!.e;
          const v = (1 - tz) * ((1 - tr) * a[n] + tr * a[n + 1]) + tz * ((1 - tr) * a[n + nr] + tr * a[n + nr + 1]);
          let t: number;
          if (pot) t = v;
          else {
            const x = v / ne!.eref;
            t = logS ? 1 + Math.log10(Math.max(x, 1e-6)) / 2 : x;
          }
          const c = Math.round(Math.min(1, Math.max(0, t)) * 255) * 3;
          const o = (py * cv.width + px) * 4;
          im.data[o] = L[c];
          im.data[o + 1] = L[c + 1];
          im.data[o + 2] = L[c + 2];
          im.data[o + 3] = 255;
        }
      }
      cx.putImageData(im, 0, 0);
      this.img = { key, canvas: cv };
    }
    this.c.ctx.drawImage(this.img.canvas, f.x0, f.y0, f.w, f.h);
  }

  private drawCopper(f: Frame, g: ViaGeom, field: boolean): void {
    const ctx = this.c.ctx;
    const p = this.store.params;
    const pair = p.diff && !field;
    const cs = pair ? [-p.pitch / 2, p.pitch / 2] : [0];
    const xl = f.x0, xr = f.x0 + f.w;
    const rect = (x0: number, z0: number, x1: number, z1: number) => {
      const a = this.X(f, x0), b = this.X(f, x1);
      ctx.fillRect(Math.min(a, b), this.Y(f, z0), Math.max(1, Math.abs(b - a)), Math.max(1.2, (z1 - z0) * f.s));
    };
    const rAp = field ? this.res!.odd.rAp : p.antipad / 2;
    ctx.fillStyle = COPPER;
    // planes with their antipad holes
    for (const b of g.bands) {
      if (!b.plane) continue;
      const wl = (xl - f.cx) / f.s, wr = (xr - f.cx) / f.s;
      if (!b.drilled) {
        rect(wl, b.z0, wr, b.z1);
        continue;
      }
      const rh = holeRadius(g, b, rAp);
      if (pair && p.antipadShape === 'oval') {
        rect(wl, b.z0, -p.pitch / 2 - rh, b.z1);
        rect(p.pitch / 2 + rh, b.z0, wr, b.z1);
      } else if (pair) {
        rect(wl, b.z0, -p.pitch / 2 - rh, b.z1);
        if (p.pitch / 2 - rh > -p.pitch / 2 + rh) rect(-p.pitch / 2 + rh, b.z0, p.pitch / 2 - rh, b.z1);
        rect(p.pitch / 2 + rh, b.z0, wr, b.z1);
      } else {
        rect(wl, b.z0, -rh, b.z1);
        rect(rh, b.z0, wr, b.z1);
      }
    }
    // return vias in the cut plane (through the whole board)
    if (!field && p.gnd > 0) {
      const gr = p.gndDrill / 2;
      ctx.fillStyle = 'rgba(212,146,79,0.7)';
      for (const [x, y] of gndPositions(p)) if (Math.abs(y) < 1e-6) rect(x - gr, 0, x + gr, g.H);
    }
    // equivalent return shell of the axisymmetric model
    if (field) {
      const R = this.res!.odd.Rshell;
      if (this.X(f, R) < xr) {
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = 'rgba(212,146,79,0.8)';
        ctx.lineWidth = 1.5;
        for (const sx of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(this.X(f, sx * R), this.Y(f, 0));
          ctx.lineTo(this.X(f, sx * R), this.Y(f, g.H));
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    // barrel, pads, connecting traces
    ctx.fillStyle = COPPER;
    for (const c of cs) {
      rect(c - g.a, g.z0, c + g.a, g.z1);
      for (const pd of g.pads) rect(c - g.rPad, pd.z0, c + g.rPad, pd.z1);
    }
    const st = this.store.stack;
    const zz = layerZ(st);
    const trace = (layer: number, dir: -1 | 1) => {
      const c = pair ? (dir < 0 ? cs[0] : cs[1]) : 0;
      const edge = dir < 0 ? (xl - f.cx) / f.s : (xr - f.cx) / f.s;
      ctx.fillStyle = 'rgba(255,190,120,0.95)';
      rect(Math.min(c, edge), zz.cuTop[layer], Math.max(c, edge), zz.cuBot[layer]);
    };
    trace(p.entry, -1);
    trace(p.exit, 1);
    // back-drill outline
    if (g.holes.length) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(160,200,255,0.55)';
      for (const h of g.holes) for (const [x, y, w, hh] of this.holeRects(f, h.z0, h.z1, h.r)) ctx.strokeRect(x + 0.5, y + 0.5, w - 1, hh - 1);
      ctx.restore();
    }
  }

  private drawLabels(f: Frame, g: ViaGeom, field: boolean): void {
    const ctx = this.c.ctx;
    const st = this.store.stack;
    const p = this.store.params;
    const u = this.store.ui.unit;
    const zz = layerZ(st);
    ctx.font = '11px var(--font-ui, system-ui)';
    ctx.textAlign = 'right';
    st.cu.forEach((c, i) => {
      const y = this.Y(f, (zz.cuTop[i] + zz.cuBot[i]) / 2);
      const isPort = i === p.entry || i === p.exit;
      ctx.fillStyle = isPort ? 'rgba(255,200,140,0.95)' : c.role === 'plane' ? 'rgba(212,146,79,0.8)' : 'rgba(210,222,235,0.6)';
      ctx.font = (isPort ? '600 ' : '') + '11px var(--font-ui, system-ui)';
      ctx.fillText(c.name, f.x0 - 10, y + 4);
    });
    ctx.textAlign = 'left';
    ctx.font = '11px var(--font-ui, system-ui)';
    // signal direction
    const yIn = this.Y(f, (zz.cuTop[p.entry] + zz.cuBot[p.entry]) / 2);
    const yOut = this.Y(f, (zz.cuTop[p.exit] + zz.cuBot[p.exit]) / 2);
    tag(ctx, 'Signal ein', f.x0 + 6, yIn + (p.entry < p.exit ? -13 : 13), { color: '#ffd2a0' });
    tag(ctx, 'Signal aus', f.x0 + f.w - 6, yOut + (p.exit > p.entry ? 13 : -13), { color: '#ffd2a0', align: 'right' });
    // dielectric annotations (geometry view)
    if (!field) {
      ctx.fillStyle = 'rgba(150,200,160,0.75)';
      ctx.font = '10.5px var(--font-ui, system-ui)';
      ctx.textAlign = 'right';
      for (const b of g.bands) {
        if (b.kind !== 'diel') continue;
        const hpx = (b.z1 - b.z0) * f.s;
        if (hpx < 13) continue;
        const d = st.diel[b.idx];
        ctx.fillText(`${d.type === 'core' ? 'Core' : 'Prepreg'} · ${fmtLen(d.h, u, 3)} ${UNIT_LABEL[u]} · εr ${fmt(d.er, 3)}`, f.x0 + f.w - 6, (this.Y(f, b.z0) + this.Y(f, b.z1)) / 2 + 4);
      }
      ctx.textAlign = 'left';
    }
    // stubs
    const stubs: [number, number][] = [];
    if (g.stubTop > 0.02) stubs.push([g.z0, g.upper.z]);
    if (g.stubBot > 0.02) stubs.push([g.lower.z, g.z1]);
    const xs = this.X(f, (p.diff && !field ? p.pitch / 2 : 0) + g.rPad) + 8;
    for (const [a, b] of stubs) {
      const ya = this.Y(f, a), yb = this.Y(f, b);
      ctx.strokeStyle = 'rgba(251,146,60,0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(xs, ya);
      ctx.lineTo(xs + 5, ya);
      ctx.lineTo(xs + 5, yb);
      ctx.lineTo(xs, yb);
      ctx.stroke();
      if (yb - ya > 18) tag(ctx, `Stub ${fmtLen(b - a, u, 3)} ${UNIT_LABEL[u]}`, xs + 9, (ya + yb) / 2, { color: '#fdba74' });
    }
    if (field) {
      const R = this.res!.odd.Rshell;
      const txt = p.diff ? 'Feld: Ersatzmodell je Via, Gegentakt (rotationssymmetrisch)' : 'Feld: rotationssymmetrische Lösung';
      tag(ctx, txt, f.x0 + 6, f.y0 - 14, { color: 'rgba(210,222,235,0.85)' });
      if (this.X(f, R) < f.x0 + f.w) tag(ctx, `Rückstrom-Ersatzradius ${fmtLen(R, u, 3)} ${UNIT_LABEL[u]}`, this.X(f, R) - 4, this.Y(f, g.H) + 14, { align: 'right', color: '#e8b27a' });
    }
  }

  private drawProfile(f: Frame, g: ViaGeom): void {
    const ctx = this.c.ctx;
    const res = this.res;
    const p = this.store.params;
    const x0 = f.px0, w = f.pw;
    const yA = this.Y(f, 0), yB = this.Y(f, g.H);
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fillRect(x0, f.y0, w, f.h);
    ctx.fillStyle = 'rgba(210,222,235,0.75)';
    ctx.font = '600 11px var(--font-ui, system-ui)';
    ctx.textAlign = 'left';
    ctx.fillText(p.diff ? 'Z_diff lokal' : 'Z lokal', x0, f.y0 - 12);
    if (!res) return;
    const k = p.diff ? 2 : 1;
    const prof = profile(res.odd).map((s) => ({ ...s, zl: s.zl * k }));
    const zref = p.diff ? p.zRefDiff : p.zRef;
    const pathMax = Math.max(...prof.filter((s) => s.part === 'path').map((s) => s.zl));
    const zMax = Math.max(zref * 1.35, pathMax * 1.1, res.zvia * 1.3);
    const X = (z: number) => x0 + 6 + (Math.min(z, zMax) / zMax) * (w - 12);
    // grid
    ctx.font = '10px var(--font-ui, system-ui)';
    const step = niceStep(zMax, 3);
    for (let v = 0; v <= zMax; v += step) {
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath();
      ctx.moveTo(X(v) + 0.5, yA);
      ctx.lineTo(X(v) + 0.5, yB);
      ctx.stroke();
      ctx.fillStyle = 'rgba(210,222,235,0.5)';
      ctx.textAlign = 'center';
      ctx.fillText(fmt(v, 3), X(v), yB + 14);
    }
    // reference
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = 'rgba(120,220,140,0.8)';
    ctx.beginPath();
    ctx.moveTo(X(zref), yA);
    ctx.lineTo(X(zref), yB);
    ctx.stroke();
    // path mean
    ctx.strokeStyle = 'rgba(95,212,255,0.6)';
    ctx.beginPath();
    ctx.moveTo(X(res.zvia), this.Y(f, g.upper.z));
    ctx.lineTo(X(res.zvia), this.Y(f, g.lower.z));
    ctx.stroke();
    ctx.restore();
    // step plot
    ctx.lineWidth = 1.8;
    let prev: { x: number; y: number; part: string } | null = null;
    for (const s of prof) {
      const xs = X(s.zl), ya = this.Y(f, s.z0), yb = this.Y(f, s.z1);
      ctx.strokeStyle = s.part === 'path' ? '#5fd4ff' : 'rgba(251,146,60,0.85)';
      ctx.beginPath();
      if (prev && Math.abs(prev.y - ya) < 1) ctx.moveTo(prev.x, ya);
      else ctx.moveTo(xs, ya);
      ctx.lineTo(xs, ya);
      ctx.lineTo(xs, yb);
      ctx.stroke();
      prev = { x: xs, y: yb, part: s.part };
    }
    ctx.textAlign = 'left';
    tag(ctx, `Ziel/Port ${fmt(zref, 3)} Ω`, x0 + 2, yB + 30, { color: '#86efac', bg: 'transparent' });
  }

  private updateTip(): void {
    const f = this.frame, g = this.geom, h = this.hover;
    if (!f || !g || !h) return this.tip.classList.add('hidden');
    const z = f.zTop + (h.y - f.y0) / f.s;
    const p = this.store.params;
    const st = this.store.stack;
    const u = this.store.ui.unit;
    if (z < 0 || z > g.H) return this.tip.classList.add('hidden');
    const band = g.bands.find((b) => z >= b.z0 && z <= b.z1);
    if (!band) return this.tip.classList.add('hidden');
    const lines: string[] = [];
    if (band.kind === 'cu') {
      const c = st.cu[band.idx];
      lines.push(`<b>${c.name}</b> · ${c.role === 'plane' ? 'Ebene' : 'Signallage'} · ${fmtLen(c.t * 1000, 'mm', 3)} µm`);
    } else {
      const d = st.diel[band.idx];
      lines.push(`<b>${d.type === 'core' ? 'Core' : 'Prepreg'}</b> · ${fmtLen(d.h, u, 3)} ${UNIT_LABEL[u]} · εr ${fmt(d.er, 3)} · tan δ ${fmt(d.tand, 2)}`);
    }
    const res = this.res;
    if (res && z >= g.z0 && z <= g.z1) {
      const s = res.odd.slices.find((sl) => z >= sl.z0 && z <= sl.z1);
      if (s) {
        const zl = Math.sqrt(s.L / s.C) * (p.diff ? 2 : 1);
        lines.push(`Z lokal <b>${fmt(zl, 3)} Ω</b> · ${s.part === 'path' ? 'Signalpfad' : 'Stub'}`);
        lines.push(`C ${fmt((s.C / ((s.z1 - s.z0) * 1e-3)) * 1e12 * 1e-3, 3)} pF/mm · L ${fmt((s.L / ((s.z1 - s.z0) * 1e-3)) * 1e9 * 1e-3, 3)} nH/mm`);
      }
    }
    this.tip.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
    this.tip.classList.remove('hidden');
    const tw = this.tip.offsetWidth;
    this.tip.style.left = Math.min(h.x + 14, this.c.w - tw - 8) + 'px';
    this.tip.style.top = h.y + 14 + 'px';
  }
}
