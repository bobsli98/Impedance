// Side view of the channel: the copper layers of the shared stackup and the
// signal path through them, element by element. The width of an element
// follows its delay (with a minimum), so that the view lines up with the TDR.

import type { Stackup } from '../../suite/stackup';
import type { ChEval, ElState } from '../evaluate';
import { C0 } from '../model';
import { fmt, fmtLen, UNIT_LABEL, type LengthUnit } from '../../app/units';
import { el } from '../../ui/dom';
import { tl } from '../../i18n';

const NS = 'http://www.w3.org/2000/svg';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface Placed {
  item: ElState;
  x0: number;
  x1: number;
  /** y where the path enters and leaves */
  yIn: number;
  yOut: number;
}

export class ChannelView {
  readonly root: HTMLElement;
  private svg: SVGSVGElement;
  private ev: ChEval | null = null;
  private stack: Stackup | null = null;
  private unit: LengthUnit = 'mm';
  private hover: string | null = null;
  private selected: string | null = null;
  /** round-trip time of the TDR cursor (ps) */
  private cursor: number | null = null;
  private placed: Placed[] = [];
  private w = 800;
  private h = 300;
  onHover: (id: string | null) => void = () => {};
  onSelect: (id: string) => void = () => {};

  constructor() {
    if (!document.getElementById('ch-svg-style')) document.head.append(el('style', { id: 'ch-svg-style' }, [SVG_STYLE]));
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('class', 'ch-svg');
    this.root = el('div', { class: 'view ch-view' });
    this.root.append(this.svg);
    new ResizeObserver(() => {
      const r = this.root.getBoundingClientRect();
      this.w = Math.max(200, r.width);
      this.h = Math.max(120, r.height);
      this.draw();
    }).observe(this.root);
    this.svg.addEventListener('pointermove', (e) => {
      const g = (e.target as Element).closest('[data-id]');
      const id = g?.getAttribute('data-id') ?? null;
      if (id !== this.hover) {
        this.hover = id;
        this.onHover(id);
        this.draw();
      }
    });
    this.svg.addEventListener('pointerleave', () => {
      if (this.hover === null) return;
      this.hover = null;
      this.onHover(null);
      this.draw();
    });
    this.svg.addEventListener('click', (e) => {
      const id = (e.target as Element).closest('[data-id]')?.getAttribute('data-id');
      if (id) this.onSelect(id);
    });
  }

  set(ev: ChEval, stack: Stackup, unit: LengthUnit): void {
    this.ev = ev;
    this.stack = stack;
    this.unit = unit;
    this.draw();
  }

  /** an element hovered elsewhere (card, table, TDR band) */
  setHighlight(id: string | null): void {
    if (id === this.hover) return;
    this.hover = id;
    this.draw();
  }

  setSelected(id: string | null): void {
    if (id === this.selected) return;
    this.selected = id;
    this.draw();
  }

  setCursor(t: number | null): void {
    if (t === this.cursor) return;
    this.cursor = t;
    this.draw();
  }

  /** the view as a standalone SVG file */
  exportSVG(): string {
    const s = this.svg.cloneNode(true) as SVGSVGElement;
    s.setAttribute('xmlns', NS);
    s.setAttribute('width', String(this.w));
    s.setAttribute('height', String(this.h));
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', '#0b0f15');
    s.prepend(bg);
    const style = document.createElementNS(NS, 'style');
    style.textContent = SVG_STYLE;
    s.prepend(style);
    return new XMLSerializer().serializeToString(s);
  }

  private draw(): void {
    const ev = this.ev, s = this.stack;
    const { w, h } = this;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    if (!ev || !s) return;
    const items = ev.items;
    if (!items.length) {
      // narrow (a phone): the buttons are below the picture, not on the left, and the long hint would not fit
      const hint = w < 480 ? tl('Elemente mit den Knöpfen „+ …“ anfügen') : tl('Links mit „+ Leiterbahn“, „+ Via“, „+ Leitung“ oder „+ Bauteil“ anfügen');
      this.svg.innerHTML = `<text x="${w / 2}" y="${h / 2 - 6}" class="empty">${tl('Noch keine Elemente')}</text><text x="${w / 2}" y="${h / 2 + 14}" class="empty sub">${hint}</text>`;
      this.placed = [];
      return;
    }
    // ---- layers: dielectric heights with a floor, so that thin ones stay visible
    const left = 64, right = 18, top = 52, bottom = 46;
    const n = s.cu.length;
    const mean = s.diel.reduce((a, d) => a + d.h, 0) / Math.max(1, s.diel.length);
    const wts = s.diel.map((d) => Math.max(d.h, 0.45 * mean));
    const sumW = wts.reduce((a, b) => a + b, 0) || 1;
    const avail = Math.max(40, h - top - bottom);
    const ys: number[] = [top];
    for (let k = 0; k < n - 1; k++) ys.push(ys[k] + (wts[k] / sumW) * avail);
    const yOf = (i: number | null) => (i !== null && i >= 0 && i < n ? ys[i] : ys[0]);

    // ---- widths after the delay
    const portW = 46;
    const x0 = left + portW, x1 = w - right - portW;
    const est = (it: ElState): number => {
      if (it.delay !== null) return it.delay;
      const e = it.el;
      if (e.kind === 'trace') return (e.len * Math.sqrt(3.4)) / C0;
      if (e.kind === 'line') return e.stub ? 0 : (e.len * Math.sqrt(e.eeff)) / C0;
      if (e.kind === 'via') return 15;
      return 0;
    };
    const minW = (it: ElState): number => (it.el.kind === 'via' ? 30 : it.el.kind === 'part' || (it.el.kind === 'line' && it.el.stub) ? 40 : 52);
    const d = items.map(est);
    const span = Math.max(20, x1 - x0);
    let mins = items.map(minW);
    const sumMin = mins.reduce((a, b) => a + b, 0);
    if (sumMin > span) mins = mins.map((m) => (m * span) / sumMin);
    const widths = mins.slice();
    let free = items.map((_, i) => i);
    for (let pass = 0; pass < 6; pass++) {
      const fixed = widths.reduce((a, b, i) => a + (free.includes(i) ? 0 : b), 0);
      const dsum = free.reduce((a, i) => a + d[i], 0);
      const k = dsum > 0 ? (span - fixed) / dsum : 0;
      let changed = false;
      for (const i of free) widths[i] = Math.max(mins[i], k * d[i]);
      const nf = free.filter((i) => k * d[i] > mins[i]);
      if (nf.length !== free.length) changed = true;
      free = nf;
      if (!changed) break;
    }
    // what is left over (all at their minimum) is shared out evenly
    const tot = widths.reduce((a, b) => a + b, 0);
    if (tot < span) widths.forEach((_, i) => (widths[i] += (span - tot) / items.length));
    else if (tot > span) widths.forEach((_, i) => (widths[i] *= span / tot));

    // ---- where the path runs
    const firstLayer = items.find((i) => i.layerIn !== null)?.layerIn ?? 0;
    let cur: number = firstLayer;
    let x = x0;
    this.placed = items.map((it, i) => {
      const a = x;
      x += widths[i];
      let yIn = yOf(cur), yOut = yIn;
      if (it.el.kind === 'trace' && it.layerIn !== null) {
        yIn = yOut = yOf(it.layerIn);
        cur = it.layerIn;
      } else if (it.el.kind === 'via' && it.layerIn !== null && it.layerOut !== null) {
        yIn = yOf(it.layerIn);
        yOut = yOf(it.layerOut);
        cur = it.layerOut;
      }
      return { item: it, x0: a, x1: x, yIn, yOut };
    });

    const diff = ev.params.diff;
    const u = this.unit;
    const L = (mm: number) => `${fmtLen(mm, u, 3)} ${UNIT_LABEL[u]}`;
    const out: string[] = [];
    // dielectrics and copper
    for (let k = 0; k < n - 1; k++) out.push(`<rect x="${left}" y="${ys[k]}" width="${w - left - right}" height="${ys[k + 1] - ys[k]}" class="diel ${s.diel[k].type}"/>`);
    s.cu.forEach((c, i) => {
      const y = ys[i];
      if (c.role === 'plane') out.push(`<rect x="${left}" y="${y - 2}" width="${w - left - right}" height="4" class="plane"/>`);
      else out.push(`<line x1="${left}" x2="${w - right}" y1="${y}" y2="${y}" class="sig"/>`);
      out.push(`<text x="${left - 8}" y="${y + 4}" class="lname ${c.role}">${esc(c.name)}</text>`);
    });
    // ports
    const p0 = this.placed[0], pn = this.placed[this.placed.length - 1];
    const zp = diff ? ev.params.zRefDiff : ev.params.zRef;
    const port = (xa: number, xb: number, y: number, label: string, anchor: 'start' | 'end') => {
      const xc = anchor === 'start' ? xa : xb;
      out.push(`<line x1="${xa}" x2="${xb}" y1="${y}" y2="${y}" class="lead"/>`);
      out.push(`<circle cx="${xc}" cy="${y}" r="5" class="port"/>`);
      out.push(`<text x="${xc}" y="${y - 12}" class="plabel" text-anchor="${anchor}">${label} <tspan class="psub">${fmt(zp, 4)} Ω</tspan></text>`);
    };
    port(left + 6, p0.x0, p0.yIn, 'Port 1', 'start');
    port(pn.x1, w - right - 6, pn.yOut, 'Port 2', 'end');

    // labels, shortened where neighbours would overlap
    const xs = this.placed.map((pl) => (pl.x0 + pl.x1) / 2);
    const heads = fitRow(xs, items.map((it, i) => `${i + 1} ${it.el.kind === 'via' ? 'Via' : it.label}`), 6.1, left, w - right);
    const kinds = fitRow(xs, items.map((it) => (it.el.kind === 'trace' || it.el.kind === 'via' ? it.layerText || it.kindLabel : it.kindLabel)), 5.6, left, w - right);
    const figTexts = items.map((it) => {
        const e = it.el;
        const fig: string[] = [];
        if (e.kind === 'trace' || e.kind === 'line') fig.push(L(e.len));
        if (it.z !== null && e.kind !== 'via') fig.push(`${fmt(it.z, 3)} Ω`);
        if (e.kind === 'via' && it.delay !== null) fig.push(`${fmt(it.delay, 2)} ps`);
        if (e.kind === 'part') fig.push([e.c ? `${fmt(e.c, 3)} pF` : '', e.l ? `${fmt(e.l, 3)} nH` : '', e.r ? `${fmt(e.r, 3)} Ω` : ''].filter(Boolean).join(' '));
        return fig.join(' · ');
      });
    // a part's values sit lower (below its capacitor) than the others: two rows
    const lower = items.map((it) => (it.el.kind === 'part' && it.el.c > 0) || (it.el.kind === 'line' && !!it.el.stub));
    const upperFit = fitRow(xs, figTexts.map((t, i) => (lower[i] ? '' : t)), 5.8, left, w - right);
    const lowerFit = fitRow(xs, figTexts.map((t, i) => (lower[i] ? t : '')), 5.8, left, w - right);
    const figs = items.map((_, i) => (lower[i] ? lowerFit[i] : upperFit[i]));

    // elements
    const off = diff ? 3 : 0;
    this.placed.forEach((pl, i) => {
      const it = pl.item;
      const id = it.el.id;
      const cls = ['el', 'k-' + it.el.kind, it.error ? 'err' : it.warn ? 'warn' : '', it.pending ? 'pending' : '', id === this.hover ? 'hi' : '', id === this.selected ? 'sel' : ''].join(' ');
      const g: string[] = [];
      const xm = (pl.x0 + pl.x1) / 2;
      const top0 = Math.min(pl.yIn, pl.yOut);
      // hit area over the full height
      g.push(`<rect x="${pl.x0}" y="${top - 40}" width="${pl.x1 - pl.x0}" height="${h - top - bottom + 66}" class="hit"/>`);
      const pathH = (y: number, xa: number, xb: number, dashed = false) => {
        for (const o of diff ? [-off, off] : [0]) g.push(`<line x1="${xa}" x2="${xb}" y1="${y + o}" y2="${y + o}" class="path${dashed ? ' dashed' : ''}"/>`);
      };
      const e = it.el;
      if (e.kind === 'trace') {
        g.push(`<rect x="${pl.x0 + 1}" y="${pl.yIn - 7}" width="${pl.x1 - pl.x0 - 2}" height="14" rx="3" class="tube"/>`);
        pathH(pl.yIn, pl.x0, pl.x1);
        if (e.xt && it.input?.kind === 'trace' && it.input.xt) {
          // the aggressor alongside, over the coupled length, its direction as an arrow
          const xa = pl.x0 + 3, xb = pl.x0 + 3 + Math.max(10, (pl.x1 - pl.x0 - 6) * Math.min(1, it.input.xt.len / Math.max(e.len, 1e-9)));
          const y = pl.yIn + (diff ? 13 : 11);
          const tip = e.xt.dir === 'fext' ? xb : xa, d = e.xt.dir === 'fext' ? -1 : 1;
          g.push(`<line x1="${xa}" x2="${xb}" y1="${y}" y2="${y}" class="agg${it.xtUsed ? '' : ' off'}"/>`);
          g.push(`<path d="M${tip} ${y} l${5 * d} -3.5 v7 z" class="agg-tip${it.xtUsed ? '' : ' off'}"/>`);
          g.push(tl`<title>Aggressor ${esc(it.xt?.label ?? '')}: ${e.xt.dir === 'fext' ? tl('gleiche Richtung (FEXT)') : tl('Gegenrichtung (NEXT)')}, ${L(it.input.xt.len)} gekoppelt</title>`);
        }
      } else if (e.kind === 'line' && e.stub) {
        // an open stub: the path runs on, the stub hangs off it and ends open
        pathH(pl.yIn, pl.x0, pl.x1);
        const yc = pl.yIn + 24;
        g.push(`<line x1="${xm}" x2="${xm}" y1="${pl.yIn}" y2="${yc}" class="path dashed"/>`);
        g.push(`<circle cx="${xm}" cy="${yc + 3}" r="3" class="stubend"/>`);
      } else if (e.kind === 'line') {
        g.push(`<rect x="${pl.x0 + 1}" y="${pl.yIn - 7}" width="${pl.x1 - pl.x0 - 2}" height="14" rx="7" class="tube ext"/>`);
        pathH(pl.yIn, pl.x0, pl.x1, true);
      } else if (e.kind === 'via') {
        const inp = it.input?.kind === 'via' ? it.input : null;
        const known = it.layerIn !== null && it.layerOut !== null && inp;
        if (known) {
          const ya = yOf(inp.params.from), yb = yOf(inp.params.to);
          const bw = Math.min(16, pl.x1 - pl.x0 - 8);
          g.push(`<rect x="${xm - bw / 2}" y="${ya - 3}" width="${bw}" height="${yb - ya + 6}" rx="2" class="barrel"/>`);
          pathH(pl.yIn, pl.x0, xm);
          pathH(pl.yOut, xm, pl.x1);
          for (const o of diff ? [-off, off] : [0]) g.push(`<line x1="${xm + o}" x2="${xm + o}" y1="${pl.yIn}" y2="${pl.yOut}" class="path"/>`);
        } else {
          // own stackup: the via is not placed in this one
          g.push(`<rect x="${xm - 11}" y="${pl.yIn - 16}" width="22" height="32" rx="4" class="barrel own"/>`);
          pathH(pl.yIn, pl.x0, xm - 11);
          pathH(pl.yIn, xm + 11, pl.x1);
        }
      } else {
        // part: series box on the path, shunt capacitor to the plane below
        pathH(pl.yIn, pl.x0, pl.x1);
        const bw = Math.min(26, pl.x1 - pl.x0 - 6);
        if (e.l > 0 || e.r > 0) g.push(`<rect x="${xm - bw / 2}" y="${pl.yIn - 6}" width="${bw}" height="12" rx="2" class="pbox"/>`);
        if (e.c > 0) {
          const yc = pl.yIn + 22;
          g.push(`<line x1="${xm}" x2="${xm}" y1="${pl.yIn}" y2="${yc - 3}" class="wire"/>`);
          g.push(`<line x1="${xm - 8}" x2="${xm + 8}" y1="${yc - 3}" y2="${yc - 3}" class="cap"/><line x1="${xm - 8}" x2="${xm + 8}" y1="${yc + 3}" y2="${yc + 3}" class="cap"/>`);
          g.push(`<line x1="${xm}" x2="${xm}" y1="${yc + 3}" y2="${yc + 9}" class="wire"/><line x1="${xm - 6}" x2="${xm + 6}" y1="${yc + 9}" y2="${yc + 9}" class="wire"/><line x1="${xm - 3}" x2="${xm + 3}" y1="${yc + 12}" y2="${yc + 12}" class="wire"/>`);
        }
      }
      // labels: number and name on top, figures below
      g.push(`<text x="${xm}" y="${top - 26}" class="elabel">${esc(heads[i])}</text>`);
      g.push(`<text x="${xm}" y="${top - 13}" class="ekind">${esc(kinds[i])}</text>`);
      const yLab = Math.max(pl.yIn, pl.yOut) + ((e.kind === 'part' && e.c > 0) || (e.kind === 'line' && e.stub) ? 44 : 22);
      if (figs[i]) g.push(`<text x="${xm}" y="${Math.min(h - 8, yLab)}" class="efig">${esc(figs[i])}</text>`);
      if (it.pending) g.push(tl`<text x="${xm}" y="${top0 - 12}" class="ebusy">rechnet …</text>`);
      else if (it.error) g.push(`<text x="${xm}" y="${top0 - 12}" class="emark err">⚠</text>`);
      else if (it.warn) g.push(`<text x="${xm}" y="${top0 - 12}" class="emark warn">⚠</text>`);
      // separator to the next element
      if (i < this.placed.length - 1) g.push(`<line x1="${pl.x1}" x2="${pl.x1}" y1="${top - 8}" y2="${h - bottom + 6}" class="sep"/>`);
      out.push(`<g class="${cls}" data-id="${esc(id)}"><title>${esc(this.tip(it, i))}</title>${g.join('')}</g>`);
    });

    // TDR cursor: where the step is at half the round-trip time
    if (this.cursor !== null && ev.windows) {
      const t = this.cursor / 2;
      const k = ev.windows.findIndex((wi) => t >= wi.t0 && t <= wi.t1);
      if (k >= 0) {
        const wi = ev.windows[k], pl = this.placed[k];
        const f = wi.t1 > wi.t0 ? (t - wi.t0) / (wi.t1 - wi.t0) : 0.5;
        const cx = pl.x0 + f * (pl.x1 - pl.x0);
        const cy = pl.item.el.kind === 'via' ? (f < 0.5 ? pl.yIn : pl.yOut) : pl.yIn;
        out.push(`<line x1="${cx}" x2="${cx}" y1="${top - 6}" y2="${h - bottom + 4}" class="cursor"/><circle cx="${cx}" cy="${cy}" r="4.5" class="cursor-dot"/>`);
      }
    }
    // scale note
    out.push(tl`<text x="${w - right}" y="${h - 8}" class="note" text-anchor="end">Breite ∝ Laufzeit · Lagen nicht maßstäblich</text>`);
    this.svg.innerHTML = out.join('');
  }

  private tip(it: ElState, i: number): string {
    const lines = [`${i + 1}. ${it.kindLabel}: ${it.label}${it.layerText ? ` (${it.layerText})` : ''}`];
    if (it.z !== null) lines.push(`Z = ${fmt(it.z, 4)} Ω`);
    if (it.delay !== null) lines.push(tl`Laufzeit ${fmt(it.delay, 4)} ps`);
    if (it.gamma !== null) lines.push(tl`Reflexion am Anfang ${fmt(it.gamma * 100, 3)} %`);
    if (it.error) lines.push(`⚠ ${it.error}`);
    else if (it.warn) lines.push(`⚠ ${it.warn}`);
    lines.push(tl('Klicken: Element in der Liste zeigen'));
    return lines.join('\n');
  }
}

/** the view's look, also embedded in exported SVG files */
export const SVG_STYLE = `
.ch-svg text{font:11px Inter,'Segoe UI',system-ui,sans-serif;fill:rgba(210,222,235,.75)}
.ch-svg .empty{text-anchor:middle;font-size:13px;fill:rgba(210,222,235,.8)}
.ch-svg .empty.sub{font-size:11.5px;fill:rgba(210,222,235,.5)}
.ch-svg .diel{fill:rgba(120,150,110,.10)}
.ch-svg .diel.core{fill:rgba(120,150,110,.16)}
.ch-svg .plane{fill:#b87a3e;opacity:.75}
.ch-svg .sig{stroke:rgba(212,146,79,.35);stroke-dasharray:3 4}
.ch-svg .lname{text-anchor:end;font-size:10.5px;fill:rgba(210,222,235,.55)}
.ch-svg .lname.plane{fill:rgba(212,146,79,.75)}
.ch-svg .lead{stroke:rgba(95,212,255,.55);stroke-width:2}
.ch-svg .port{fill:#0b0f15;stroke:#5fd4ff;stroke-width:2}
.ch-svg .plabel{font-weight:600;fill:#cfe9f5}
.ch-svg .psub{font-size:10px;fill:rgba(210,222,235,.55)}
.ch-svg .hit{fill:transparent}
.ch-svg .el.hi .hit,.ch-svg .el.sel .hit{fill:rgba(95,212,255,.06)}
.ch-svg .el.sel .hit{fill:rgba(95,212,255,.1)}
.ch-svg .tube{fill:rgba(212,146,79,.28);stroke:rgba(212,146,79,.7)}
.ch-svg .agg{stroke:#f87171;stroke-width:2;stroke-dasharray:6 3;opacity:.9}
.ch-svg .agg-tip{fill:#f87171;opacity:.9}
.ch-svg .agg.off,.ch-svg .agg-tip.off{opacity:.35}
.ch-svg .tube.ext{fill:rgba(192,132,252,.16);stroke:rgba(192,132,252,.6)}
.ch-svg .path{stroke:#5fd4ff;stroke-width:2.4;stroke-linecap:round}
.ch-svg .path.dashed{stroke:#c084fc;stroke-dasharray:6 4}
.ch-svg .barrel{fill:rgba(212,146,79,.45);stroke:#d4924f}
.ch-svg .barrel.own{fill:rgba(212,146,79,.2);stroke-dasharray:3 3}
.ch-svg .pbox{fill:#1d2733;stroke:#fbbf24}
.ch-svg .wire{stroke:#fbbf24;stroke-width:1.4}
.ch-svg .cap{stroke:#fbbf24;stroke-width:2.4}
.ch-svg .stubend{fill:#1d2733;stroke:#c084fc;stroke-width:1.6}
.ch-svg .sep{stroke:rgba(255,255,255,.06);stroke-dasharray:2 4}
.ch-svg .elabel{text-anchor:middle;font-weight:600;fill:#dbe7f2}
.ch-svg .ekind{text-anchor:middle;font-size:10px;fill:rgba(210,222,235,.5)}
.ch-svg .efig{text-anchor:middle;font-size:10.5px;fill:rgba(210,222,235,.7)}
.ch-svg .ebusy{text-anchor:middle;font-size:10px;fill:#fbbf24}
.ch-svg .emark{text-anchor:middle;font-size:13px}
.ch-svg .emark.err{fill:#f87171}
.ch-svg .emark.warn{fill:#fbbf24}
.ch-svg .el.err .path{stroke:#f87171}
.ch-svg .el.pending .path{stroke:rgba(95,212,255,.35)}
.ch-svg .el.hi .path,.ch-svg .el.sel .path{stroke-width:3.4;filter:drop-shadow(0 0 4px rgba(95,212,255,.8))}
.ch-svg .el.hi .elabel,.ch-svg .el.sel .elabel{fill:#7fe0ff}
.ch-svg .cursor{stroke:rgba(255,190,90,.75);stroke-dasharray:3 3}
.ch-svg .cursor-dot{fill:#ffbe5a}
.ch-svg .note{font-size:10px;fill:rgba(210,222,235,.35)}
`;

/**
 * Labels centred at `xs`, shortened so that neighbours do not overlap (`px`:
 * width of a character); a label that does not fit keeps its first word
 * (the element's number) if that fits.
 */
export function fitRow(xs: number[], texts: string[], px: number, lo: number, hi: number): string[] {
  const n = xs.length;
  const want = texts.map((t) => (t.length * px) / 2 + 3);
  const left: number[] = [], right: number[] = [];
  if (n) {
    left[0] = xs[0] - lo;
    right[n - 1] = hi - xs[n - 1];
  }
  for (let i = 1; i < n; i++) {
    const gap = xs[i] - xs[i - 1];
    const a = want[i - 1], b = want[i];
    if (a + b <= gap) [right[i - 1], left[i]] = [a, b];
    else if (a <= gap / 2) [right[i - 1], left[i]] = [a, gap - a];
    else if (b <= gap / 2) [right[i - 1], left[i]] = [gap - b, b];
    else right[i - 1] = left[i] = gap / 2;
  }
  return texts.map((t, i) => {
    const max = Math.floor((2 * Math.min(left[i], right[i]) - 4) / px);
    if (t.length <= max) return t;
    if (max > 3) return t.slice(0, max - 1) + '…';
    const first = t.split(' ')[0];
    return first.length <= Math.max(max, 1) + 1 ? first : '';
  });
}
