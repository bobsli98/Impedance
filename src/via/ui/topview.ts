// Top view: horizontal slice between two planes or through a plane, with the
// 2D field of the boundary-element solution (odd mode for pairs).

import type { ViaStore } from '../store';
import type { ViaResult, SliceField } from '../types';
import { gndPositions, sigCentres, topExtent } from '../slices';
import { fmtLen, UNIT_LABEL } from '../../app/units';
import { el } from '../../ui/dom';
import { HiDPICanvas, lut, niceStep, tag, COPPER } from './draw';

export class TopView {
  readonly root: HTMLElement;
  private c: HiDPICanvas;
  private res: ViaResult | null = null;
  private img: { key: string; canvas: HTMLCanvasElement } | null = null;

  constructor(private store: ViaStore) {
    this.root = el('div', { class: 'view via-view' });
    this.c = new HiDPICanvas(this.root, () => this.draw());
  }

  setResult(r: ViaResult | null): void {
    this.res = r;
    this.img = null;
    this.draw();
  }

  update(): void {
    this.draw();
  }

  private slice(): SliceField | null {
    const top = this.res?.field?.top;
    if (!top?.length) return null;
    return this.store.ui.slice === 'plane' ? top[1] ?? top[0] : top[0];
  }

  draw(): void {
    const { ctx, w: W, h: H } = this.c;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0b0f15';
    ctx.fillRect(0, 0, W, H);
    const p = this.store.params;
    const u = this.store.ui.unit;
    const sf = this.slice();
    const plane = this.store.ui.slice === 'plane';
    // world extents
    const gnd = gndPositions(p);
    const sig = sigCentres(p);
    const ext = topExtent(p);
    const pad = 30;
    const s = Math.min((W - 2 * pad) / (2 * ext), (H - 2 * pad - 20) / (2 * ext));
    if (!(s > 0) || this.root.offsetParent === null) return;
    const cx = W / 2, cy = H / 2 + 6;
    const X = (x: number) => cx + x * s, Y = (y: number) => cy - y * s;
    const rAp = p.antipad / 2;
    const holePath = (begin = true) => {
      if (begin) ctx.beginPath();
      if (p.diff && p.antipadShape === 'oval') {
        const hl = p.pitch / 2;
        ctx.moveTo(X(hl), Y(rAp));
        ctx.arc(X(hl), Y(0), rAp * s, -Math.PI / 2, Math.PI / 2, false);
        ctx.lineTo(X(-hl), Y(-rAp));
        ctx.arc(X(-hl), Y(0), rAp * s, Math.PI / 2, (3 * Math.PI) / 2, false);
        ctx.closePath();
      } else for (const [x, y] of sig) {
        ctx.moveTo(X(x) + rAp * s, Y(y));
        ctx.arc(X(x), Y(y), rAp * s, 0, 2 * Math.PI);
      }
    };
    // plane metal around the antipad
    if (plane) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      holePath(false);
      ctx.fillStyle = 'rgba(212,146,79,0.42)';
      ctx.fill('evenodd');
      ctx.restore();
    }
    // field
    const fieldOn = this.store.ui.field !== 'geometry' && sf && (plane ? this.res?.field?.top?.length === 2 : true);
    if (fieldOn && sf) this.drawField(sf, X, Y, s);
    // antipad outline
    ctx.strokeStyle = plane ? COPPER : 'rgba(212,146,79,0.55)';
    ctx.setLineDash(plane ? [] : [5, 4]);
    ctx.lineWidth = 1.2;
    holePath();
    ctx.stroke();
    ctx.setLineDash([]);
    // vias
    const disc = (x: number, y: number, r: number, fill: string) => {
      ctx.beginPath();
      ctx.arc(X(x), Y(y), Math.max(1.5, r * s), 0, 2 * Math.PI);
      ctx.fillStyle = fill;
      ctx.fill();
    };
    for (const [x, y] of gnd) disc(x, y, p.gndDrill / 2, COPPER);
    sig.forEach(([x, y], i) => {
      disc(x, y, p.drill / 2, COPPER);
      ctx.strokeStyle = 'rgba(255,220,180,0.5)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.arc(X(x), Y(y), (p.pad / 2) * s, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.setLineDash([]);
      if (p.diff) {
        ctx.fillStyle = '#0b0f15';
        ctx.font = '700 13px var(--font-ui, system-ui)';
        ctx.textAlign = 'center';
        ctx.fillText(i === 0 ? '+' : '−', X(x), Y(y) + 4.5);
      }
    });
    ctx.textAlign = 'left';
    tag(ctx, plane ? 'Schnitt durch eine Ebene' : 'Schnitt zwischen zwei Ebenen', 12, 18, { color: 'rgba(210,222,235,0.9)' });
    if (p.diff && fieldOn) tag(ctx, 'Gegentakt (odd)', 12, 40, { color: 'rgba(210,222,235,0.7)' });
    if (plane && !this.res?.field?.top?.[1] && fieldOn) tag(ctx, 'Feld nicht verfügbar', 12, 40);
    // dashed pad = annular ring on signal layers
    tag(ctx, 'gestrichelt: Pad', W - 12, H - 14, { align: 'right', color: 'rgba(210,222,235,0.6)', bg: 'transparent' });
    // scale bar
    const step = niceStep(ext, 2);
    const bx = 16, by = H - 16;
    ctx.strokeStyle = 'rgba(210,222,235,0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + step * s, by);
    ctx.stroke();
    ctx.fillStyle = 'rgba(210,222,235,0.75)';
    ctx.font = '10.5px var(--font-ui, system-ui)';
    ctx.fillText(`${fmtLen(step, u, 3)} ${UNIT_LABEL[u]}`, bx + step * s + 6, by + 4);
    if (this.res && this.store.ui.level === 'expert') {
      const r = this.res.slices2d;
      if (r) {
        const lbl = plane ? `Ersatz-Antipad r = ${r.planeR.map((v) => fmtLen(v, u, 3)).join(' / ')}` : `Ersatz-Rückstromradius R = ${r.gapR.map((v) => (isFinite(v) ? fmtLen(v, u, 3) : '∞')).join(' / ')}`;
        tag(ctx, `${lbl} ${UNIT_LABEL[u]}${p.diff ? ' (odd/even)' : ''}`, W - 12, 18, { align: 'right', color: '#e8b27a' });
      }
    }
  }

  private drawField(sf: SliceField, X: (x: number) => number, Y: (y: number) => number, s: number): void {
    const ui = this.store.ui;
    const key = [ui.field, ui.colormap, ui.logScale, sf.label, this.res?.ms].join('|');
    if (!this.img || this.img.key !== key) {
      const cv = document.createElement('canvas');
      cv.width = sf.nx;
      cv.height = sf.ny;
      const cx = cv.getContext('2d')!;
      const im = cx.createImageData(sf.nx, sf.ny);
      const L = lut(ui.colormap);
      const pot = ui.field === 'potential';
      const vals = pot ? sf.phi : sf.e;
      let lo = Infinity, hi = -Infinity;
      const finite: number[] = [];
      for (const v of vals) if (isFinite(v)) {
        finite.push(v);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      finite.sort((a, b) => a - b);
      const eref = finite[Math.floor(finite.length * 0.995)] ?? hi;
      for (let j = 0; j < sf.ny; j++) {
        for (let i = 0; i < sf.nx; i++) {
          const v = vals[j * sf.nx + i];
          if (!isFinite(v)) continue;
          let t: number;
          if (pot) t = (v - lo) / (hi - lo || 1);
          else t = ui.logScale ? 1 + Math.log10(Math.max(v / eref, 1e-6)) / 2.5 : v / eref;
          const c = Math.round(Math.min(1, Math.max(0, t)) * 255) * 3;
          // image rows run top-down, the slice grid bottom-up
          const o = ((sf.ny - 1 - j) * sf.nx + i) * 4;
          im.data[o] = L[c];
          im.data[o + 1] = L[c + 1];
          im.data[o + 2] = L[c + 2];
          im.data[o + 3] = 255;
        }
      }
      cx.putImageData(im, 0, 0);
      this.img = { key, canvas: cv };
    }
    const ctx = this.c.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    const x0 = X(sf.x0 - sf.dx / 2), y1 = Y(sf.y0 + (sf.ny - 0.5) * sf.dx);
    ctx.drawImage(this.img.canvas, x0, y1, sf.nx * sf.dx * s, sf.ny * sf.dx * s);
    ctx.restore();
  }
}
