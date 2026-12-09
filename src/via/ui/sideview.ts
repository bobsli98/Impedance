// Side view of the via: a vertical cut along the connecting traces through
// the (+) via, with stackup, copper, the 3D field and the local impedance
// profile along z.

import type { ViaStore } from '../store';
import type { ViaResult } from '../types';
import type { Field3D } from '../field3d';
import { buildViaGeom, holeRadius, type ViaGeom } from '../geometry';
import { gndPositions, sigCentres, connection } from '../slices';
import { profile } from '../line';
import { layerZ } from '../../suite/stackup';
import { fmt, fmtLen, UNIT_LABEL } from '../../app/units';
import { el } from '../../ui/dom';
import { HiDPICanvas, niceStep, tag, COPPER } from './draw';
import { sideSlice, paintSlice, probe, type Slice2D } from './fieldSlice';
import { tl } from '../../i18n';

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
  /** the 3D field, whether it belongs to the current parameters, and a status line */
  private field: Field3D | null = null;
  private fresh = false;
  private status: string | null = null;
  private slice: { field: Field3D; s: Slice2D } | null = null;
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

  /** fresh: the field belongs to the current parameters (otherwise it is shown faded) */
  setField(f: Field3D | null, fresh: boolean, status: string | null): void {
    this.field = f;
    this.fresh = fresh;
    this.status = status;
    this.draw();
  }

  private fieldMode(): boolean {
    return this.store.ui.field !== 'geometry' && !!this.geom;
  }

  private cutSlice(): Slice2D | null {
    const f = this.field;
    if (!f) return null;
    if (this.slice?.field !== f) this.slice = { field: f, s: sideSlice(f) };
    return this.slice.s;
  }

  /** half-width of the shown world: the box of the field model */
  private halfWidth(): number {
    return connection(this.store.params).half;
  }

  private layout(g: ViaGeom): Frame {
    const W = this.c.w, H = this.c.h;
    const pw = Math.round(Math.min(230, Math.max(150, W * 0.22)));
    const left = 64, right = pw + 26, top = 30, bot = 30;
    const w = W - left - right, h = H - top - bot;
    const air = g.H * 0.1;
    const zTop = -air, zBot = g.H + air;
    const hw = this.halfWidth();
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
    this.drawBands(f, g, field && !!this.field);
    if (field && this.field) this.drawField(f);
    this.drawCopper(f, g);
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
    return [[this.X(f, -r), this.Y(f, z0), 2 * r * f.s, (z1 - z0) * f.s]];
  }

  private fieldKey(): string {
    const ui = this.store.ui;
    const f = this.frame!;
    return [ui.field, ui.colormap, ui.logScale, this.c.w, this.c.h, f.s, f.cx, f.y0, this.field?.ms, this.field?.nodes].join('|');
  }

  private drawField(f: Frame): void {
    const sl = this.cutSlice();
    if (!sl) return;
    const key = this.fieldKey();
    if (!this.img || this.img.key !== key) {
      const ui = this.store.ui;
      const canvas = paintSlice(sl, ui.field === 'potential' ? 'potential' : 'emag', ui.colormap, ui.logScale, f.w, f.h, (px, py) => [
        (f.x0 + px - f.cx) / f.s,
        f.zTop + py / f.s,
      ]);
      this.img = { key, canvas };
    }
    const ctx = this.c.ctx;
    ctx.save();
    // a field of earlier parameters stays visible, faded, until the new one is there
    if (!this.fresh) ctx.globalAlpha = 0.3;
    ctx.drawImage(this.img.canvas, f.x0, f.y0, f.w, f.h);
    ctx.restore();
  }

  private drawCopper(f: Frame, g: ViaGeom): void {
    const ctx = this.c.ctx;
    const p = this.store.params;
    const conn = connection(p);
    const xl = f.x0, xr = f.x0 + f.w;
    const rect = (x0: number, z0: number, x1: number, z1: number) => {
      const a = this.X(f, x0), b = this.X(f, x1);
      ctx.fillRect(Math.min(a, b), this.Y(f, z0), Math.max(1, Math.abs(b - a)), Math.max(1.2, (z1 - z0) * f.s));
    };
    const rAp = p.antipad / 2;
    const wl = (xl - f.cx) / f.s, wr = (xr - f.cx) / f.s;
    ctx.fillStyle = COPPER;
    // planes with their antipad hole (round, or the end of the oval: same width along the cut)
    for (const b of g.bands) {
      if (!b.plane) continue;
      if (!b.drilled) {
        rect(wl, b.z0, wr, b.z1);
        continue;
      }
      const rh = holeRadius(g, b, rAp);
      rect(wl, b.z0, -rh, b.z1);
      rect(rh, b.z0, wr, b.z1);
    }
    // return vias the cut passes through (the others lie beside it, see the top view)
    const rg = p.gndDrill / 2;
    const [sx, sy] = sigCentres(p)[0];
    for (const [gx, gy] of gndPositions(p)) {
      const along = conn.axis === 'x' ? gx - sx : gy - sy;
      const across = conn.axis === 'x' ? gy - sy : gx - sx;
      if (Math.abs(across) < rg) {
        const c = Math.sqrt(rg * rg - across * across);
        ctx.fillStyle = 'rgba(212,146,79,0.85)';
        rect(along - c, 0, along + c, g.H);
      }
    }
    // barrel, pads, connecting traces
    ctx.fillStyle = COPPER;
    rect(-g.a, g.z0, g.a, g.z1);
    for (const pd of g.pads) rect(-g.rPad, pd.z0, g.rPad, pd.z1);
    const st = this.store.stack;
    const zz = layerZ(st);
    ctx.fillStyle = 'rgba(255,190,120,0.95)';
    for (const l of conn.lanes) {
      if (l.via !== 0) continue;
      const lo = conn.axis === 'x' ? l.x0 : l.y0, hi = conn.axis === 'x' ? l.x1 : l.y1;
      rect(Math.max(lo, wl), zz.cuTop[l.layer], Math.min(hi, wr), zz.cuBot[l.layer]);
    }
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
    const yTagOut = yOut + (p.exit > p.entry ? 13 : -13);
    tag(ctx, tl('Signal ein'), f.x0 + 6, yIn + (p.entry < p.exit ? -13 : 13), { color: '#ffd2a0' });
    tag(ctx, tl('Signal aus'), f.x0 + f.w - 6, yTagOut, { color: '#ffd2a0', align: 'right' });
    // dielectric annotations (geometry view)
    if (!field) {
      ctx.fillStyle = 'rgba(150,200,160,0.75)';
      ctx.font = '10.5px var(--font-ui, system-ui)';
      ctx.textAlign = 'right';
      for (const b of g.bands) {
        if (b.kind !== 'diel') continue;
        const hpx = (b.z1 - b.z0) * f.s;
        if (hpx < 13) continue;
        // the right edge belongs to the exit tag there
        if (Math.abs((this.Y(f, b.z0) + this.Y(f, b.z1)) / 2 - yTagOut) < 12) continue;
        const d = st.diel[b.idx];
        ctx.fillText(`${d.type === 'core' ? 'Core' : 'Prepreg'} · ${fmtLen(d.h, u, 3)} ${UNIT_LABEL[u]} · εr ${fmt(d.er, 3)}`, f.x0 + f.w - 6, (this.Y(f, b.z0) + this.Y(f, b.z1)) / 2 + 4);
      }
      ctx.textAlign = 'left';
    }
    // stubs
    const stubs: [number, number][] = [];
    if (g.stubTop > 0.02) stubs.push([g.z0, g.upper.z]);
    if (g.stubBot > 0.02) stubs.push([g.lower.z, g.z1]);
    const xs = this.X(f, g.rPad) + 8;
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
    const rg = p.gndDrill / 2;
    const [sx, sy] = sigCentres(p)[0];
    const conn = connection(p);
    const gndCut = gndPositions(p).some(([gx, gy]) => Math.abs(conn.axis === 'x' ? gy - sy : gx - sx) < rg);
    const cutTxt = (p.diff ? tl('Schnitt durch Via + längs der Leiterbahnen') : tl('Schnitt längs der Leiterbahnen')) + (p.gnd > 0 && !gndCut ? tl(' · Masse-Vias liegen daneben') : '');
    if (field) {
      const txt = tl`3D-Feld${p.diff ? tl(', Gegentakt') : ''} · ${cutTxt}`;
      tag(ctx, txt, f.x0 + 6, f.y0 - 14, { color: 'rgba(210,222,235,0.85)' });
      const st = this.status ?? (this.field && this.field.omitted ? tl`${this.field.omitted} Masse-Via${this.field.omitted > 1 ? 's' : ''} auf der Leiterbahn – im Feld weggelassen` : null);
      if (st) tag(ctx, st, f.x0 + f.w - 6, f.y0 - 14, { align: 'right', color: st.startsWith('⚠') ? '#f87171' : '#e8b27a' });
    } else tag(ctx, cutTxt, f.x0 + 6, f.y0 - 14, { color: 'rgba(210,222,235,0.7)' });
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
    ctx.fillText(p.diff ? tl('Z_diff lokal') : tl('Z lokal'), x0, f.y0 - 12);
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
    for (let v = 0; isFinite(zMax) && v <= zMax; v += step) {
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
    tag(ctx, tl`Ziel/Port ${fmt(zref, 3)} Ω`, x0 + 2, yB + 30, { color: '#86efac', bg: 'transparent' });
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
      lines.push(`<b>${c.name}</b> · ${c.role === 'plane' ? tl('Ebene') : tl('Signallage')} · ${fmtLen(c.t * 1000, 'mm', 3)} µm`);
    } else {
      const d = st.diel[band.idx];
      lines.push(`<b>${d.type === 'core' ? 'Core' : 'Prepreg'}</b> · ${fmtLen(d.h, u, 3)} ${UNIT_LABEL[u]} · εr ${fmt(d.er, 3)} · tan δ ${fmt(d.tand, 2)}`);
    }
    const res = this.res;
    if (res && z >= g.z0 && z <= g.z1) {
      const s = res.odd.slices.find((sl) => z >= sl.z0 && z <= sl.z1);
      if (s) {
        const zl = Math.sqrt(s.L / s.C) * (p.diff ? 2 : 1);
        lines.push(tl`Z lokal <b>${fmt(zl, 3)} Ω</b> · ${s.part === 'path' ? tl('Signalpfad') : 'Stub'}`);
        lines.push(`C ${fmt((s.C / ((s.z1 - s.z0) * 1e-3)) * 1e12 * 1e-3, 3)} pF/mm · L ${fmt((s.L / ((s.z1 - s.z0) * 1e-3)) * 1e9 * 1e-3, 3)} nH/mm`);
      }
    }
    const sl = this.store.ui.field !== 'geometry' && this.fresh ? this.cutSlice() : null;
    const pr = sl ? probe(sl, (h.x - f.cx) / f.s, z) : null;
    if (pr) lines.push(tl`|E| ${fmt(pr.e, 3)} V/mm · φ ${fmt(pr.phi, 3)} V <span class="muted">(bei ${p.diff ? '±1' : '1'} V)</span>`);
    this.tip.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
    this.tip.classList.remove('hidden');
    const tw = this.tip.offsetWidth;
    this.tip.style.left = Math.min(h.x + 14, this.c.w - tw - 8) + 'px';
    this.tip.style.top = h.y + 14 + 'px';
  }
}
