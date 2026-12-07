// Top view: a horizontal cut through the 3D field at one layer of the board
// (a copper layer or the middle of a dielectric), with the traces of the
// connection, pads, return vias and the plane around the antipad.

import type { ViaStore } from '../store';
import type { Field3D } from '../field3d';
import { buildViaGeom, holeRadius, type ViaGeom } from '../geometry';
import { gndPositions, sigCentres, connection, blockedGnd } from '../slices';
import { layerZ, type Stackup } from '../../suite/stackup';
import { fmt, fmtLen, UNIT_LABEL } from '../../app/units';
import { el } from '../../ui/dom';
import { HiDPICanvas, niceStep, tag, COPPER } from './draw';
import { topSlice, paintSlice, probe, type Slice2D } from './fieldSlice';
import { tl } from '../../i18n';

export interface CutSlot {
  slot: number;
  label: string;
  z: number;
  kind: 'cu' | 'diel';
  idx: number;
}

/** The heights a top view can cut at: every copper layer and the middle of every dielectric, top to bottom. */
export function cutSlots(st: Stackup, entry: number, exit: number): CutSlot[] {
  const z = layerZ(st);
  const out: CutSlot[] = [];
  st.cu.forEach((c, i) => {
    const port = i === entry ? tl(' · Eingang') : i === exit ? tl(' · Ausgang') : '';
    out.push({ slot: 2 * i, label: `${c.name} · ${c.role === 'plane' ? tl('Ebene') : 'Signal'}${port}`, z: (z.cuTop[i] + z.cuBot[i]) / 2, kind: 'cu', idx: i });
    if (i < st.diel.length) {
      const d = st.diel[i];
      out.push({ slot: 2 * i + 1, label: `${d.type === 'core' ? 'Core' : 'Prepreg'} ${c.name}–${st.cu[i + 1].name}`, z: (z.cuBot[i] + z.cuTop[i + 1]) / 2, kind: 'diel', idx: i });
    }
  });
  return out;
}

/** The slot shown: the chosen one, or the entry layer. */
export function currentSlot(store: ViaStore): CutSlot {
  const slots = cutSlots(store.stack, store.params.entry, store.params.exit);
  const want = store.ui.cut >= 0 ? store.ui.cut : 2 * store.params.entry;
  return slots.find((s) => s.slot === want) ?? slots[Math.min(slots.length - 1, 2 * store.params.entry)];
}

export class TopView {
  readonly root: HTMLElement;
  private c: HiDPICanvas;
  private img: { key: string; canvas: HTMLCanvasElement } | null = null;
  private field: Field3D | null = null;
  private fresh = false;
  private status: string | null = null;
  private slice: { field: Field3D; z: number; s: Slice2D } | null = null;
  private view: { cx: number; cy: number; s: number } | null = null;
  private tip: HTMLElement;
  private hover: { x: number; y: number } | null = null;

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

  setField(f: Field3D | null, fresh: boolean, status: string | null): void {
    this.field = f;
    this.fresh = fresh;
    this.status = status;
    this.draw();
  }

  update(): void {
    this.draw();
  }

  private cut(z: number): Slice2D | null {
    const f = this.field;
    if (!f) return null;
    if (this.slice?.field !== f || this.slice.z !== z) this.slice = { field: f, z, s: topSlice(f, z) };
    return this.slice.s;
  }

  draw(): void {
    const { ctx, w: W, h: H } = this.c;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0b0f15';
    ctx.fillRect(0, 0, W, H);
    if (this.root.offsetParent === null) return;
    const p = this.store.params;
    const u = this.store.ui.unit;
    let g: ViaGeom;
    try {
      g = buildViaGeom(this.store.stack, p);
    } catch (e) {
      tag(ctx, '⚠ ' + (e as Error).message, W / 2, H / 2, { align: 'center', color: '#f87171' });
      return;
    }
    const slot = currentSlot(this.store);
    const conn = connection(p);
    const half = conn.half;
    const pad = 30;
    const s = Math.min((W - 2 * pad) / (2 * half), (H - 2 * pad - 24) / (2 * half));
    if (!(s > 0)) return;
    const cx = W / 2, cy = H / 2 + 8;
    this.view = { cx, cy, s };
    const X = (x: number) => cx + x * s, Y = (y: number) => cy - y * s;
    const band = g.bands.find((b) => b.kind === slot.kind && b.idx === slot.idx)!;
    const sig = sigCentres(p);
    const rAp = p.antipad / 2;
    const fieldOn = this.store.ui.field !== 'geometry';
    // board area
    ctx.fillStyle = 'rgba(70,140,90,0.10)';
    ctx.fillRect(X(-half), Y(half), 2 * half * s, 2 * half * s);

    const holeR = band.plane && band.drilled ? holeRadius(g, band, rAp) : 0;
    // outline of the antipad(s) with radius r: one shared oval or a circle per via
    const antipad = (r: number, oval: boolean) => {
      if (oval) {
        const hl = p.pitch / 2;
        ctx.moveTo(X(hl), Y(r));
        ctx.arc(X(hl), Y(0), r * s, -Math.PI / 2, Math.PI / 2, false);
        ctx.lineTo(X(-hl), Y(-r));
        ctx.arc(X(-hl), Y(0), r * s, Math.PI / 2, (3 * Math.PI) / 2, false);
        ctx.closePath();
      } else
        for (const [x, y] of sig) {
          ctx.moveTo(X(x) + r * s, Y(y));
          ctx.arc(X(x), Y(y), r * s, 0, 2 * Math.PI);
        }
    };
    const ovalAp = p.diff && p.antipadShape === 'oval';
    // field
    const sl = fieldOn ? this.cut(slot.z) : null;
    if (sl) {
      const ui = this.store.ui;
      const key = [ui.field, ui.colormap, ui.logScale, W, H, slot.z, this.field?.ms, this.field?.nodes].join('|');
      if (!this.img || this.img.key !== key) {
        const x0 = X(-half), y0 = Y(half), w = 2 * half * s;
        const canvas = paintSlice(sl, ui.field === 'potential' ? 'potential' : 'emag', ui.colormap, ui.logScale, w, w, (px, py) => [(x0 + px - cx) / s, (cy - (y0 + py)) / s]);
        this.img = { key, canvas };
      }
      ctx.save();
      if (!this.fresh) ctx.globalAlpha = 0.3;
      ctx.drawImage(this.img.canvas, X(-half), Y(half), 2 * half * s, 2 * half * s);
      ctx.restore();
    }
    // a plane: copper all around the antipad
    if (band.plane) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(X(-half), Y(half), 2 * half * s, 2 * half * s);
      if (holeR > 0) antipad(holeR, ovalAp && holeR === rAp);
      ctx.fillStyle = '#6e5033';
      ctx.fill('evenodd');
      ctx.restore();
    }
    // antipad outline: solid in a plane, dashed elsewhere (as a reference)
    if (holeR > 0 || !band.plane) {
      const r0 = holeR || rAp;
      ctx.save();
      ctx.strokeStyle = band.plane ? COPPER : 'rgba(212,146,79,0.45)';
      ctx.setLineDash(band.plane ? [] : [5, 4]);
      ctx.lineWidth = 1.2;
      // in a plane the hole itself, elsewhere the antipad of the planes for orientation
      ctx.beginPath();
      antipad(r0, ovalAp && r0 === rAp);
      ctx.stroke();
      ctx.restore();
    }
    // traces on this layer
    const onLayer = slot.kind === 'cu' ? conn.lanes.filter((l) => l.layer === slot.idx) : [];
    ctx.fillStyle = 'rgba(255,190,120,0.95)';
    for (const l of onLayer) ctx.fillRect(X(l.x0), Y(l.y1), (l.x1 - l.x0) * s, (l.y1 - l.y0) * s);
    // barrel, pad, back-drill
    const inBarrel = slot.z >= g.z0 && slot.z <= g.z1;
    const hasPad = slot.kind === 'cu' && inBarrel && g.pads.some((pd) => pd.layer === slot.idx);
    const hole = g.holes.find((h) => slot.z >= h.z0 && slot.z <= h.z1);
    const disc = (x: number, y: number, r: number, fill: string) => {
      ctx.beginPath();
      ctx.arc(X(x), Y(y), Math.max(1.5, r * s), 0, 2 * Math.PI);
      ctx.fillStyle = fill;
      ctx.fill();
    };
    sig.forEach(([x, y], i) => {
      if (hasPad) disc(x, y, g.rPad, COPPER);
      if (inBarrel) disc(x, y, g.a, hasPad ? '#e7a868' : COPPER);
      if (hole) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(160,200,255,0.7)';
        ctx.beginPath();
        ctx.arc(X(x), Y(y), hole.r * s, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.restore();
      }
      if (p.diff && (inBarrel || hasPad)) {
        ctx.fillStyle = '#0b0f15';
        ctx.font = '700 13px var(--font-ui, system-ui)';
        ctx.textAlign = 'center';
        ctx.fillText(i === 0 ? '+' : '−', X(x), Y(y) + 4.5);
      }
    });
    // return vias (through the whole board); the ones on a trace are left out of the field
    const blocked = blockedGnd(p, conn.lanes);
    gndPositions(p).forEach(([x, y], i) => {
      if (fieldOn && blocked[i]) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(248,113,113,0.9)';
        ctx.beginPath();
        ctx.arc(X(x), Y(y), (p.gndDrill / 2) * s, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.restore();
      } else disc(x, y, p.gndDrill / 2, COPPER);
    });

    // labels
    ctx.textAlign = 'left';
    tag(ctx, tl`Schnitt: ${slot.label}`, 12, 18, { color: 'rgba(210,222,235,0.92)' });
    const sub = [fieldOn ? tl('3D-Feld') + (p.diff ? tl(', Gegentakt') : '') : '', slot.kind === 'cu' && !onLayer.length && !band.plane ? tl('keine Anbindung auf dieser Lage') : ''].filter(Boolean).join(' · ');
    if (sub) tag(ctx, sub, 12, 40, { color: 'rgba(210,222,235,0.65)' });
    if (fieldOn && this.status) tag(ctx, this.status, W - 12, 18, { align: 'right', color: this.status.startsWith('⚠') ? '#f87171' : '#e8b27a' });
    for (const l of onLayer) {
      if (l.via !== 0) continue;
      const lbl = l.port === 'entry' ? tl('Signal ein') : tl('Signal aus');
      if (conn.axis === 'x') tag(ctx, lbl, l.port === 'entry' ? X(-half) + 4 : X(half) - 4, Y(l.y1) - 12, { color: '#ffd2a0', align: l.port === 'entry' ? 'left' : 'right' });
      else tag(ctx, lbl, X(l.x0) - 6, l.port === 'entry' ? Y(-half) - 10 : Y(half) + 12, { color: '#ffd2a0', align: 'right' });
    }
    // scale bar
    const step = niceStep(half, 2);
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
  }

  private updateTip(): void {
    const v = this.view, h = this.hover;
    const sl = this.store.ui.field !== 'geometry' && this.fresh && this.slice ? this.slice.s : null;
    if (!v || !h || !sl) return this.tip.classList.add('hidden');
    const pr = probe(sl, (h.x - v.cx) / v.s, (v.cy - h.y) / v.s);
    if (!pr) return this.tip.classList.add('hidden');
    const p = this.store.params;
    this.tip.innerHTML = tl`<div>|E| <b>${fmt(pr.e, 3)} V/mm</b> · φ ${fmt(pr.phi, 3)} V <span class="muted">(bei ${p.diff ? '±1' : '1'} V)</span></div>`;
    this.tip.classList.remove('hidden');
    const tw = this.tip.offsetWidth;
    this.tip.style.left = Math.min(h.x + 14, this.c.w - tw - 8) + 'px';
    this.tip.style.top = h.y + 14 + 'px';
  }
}
