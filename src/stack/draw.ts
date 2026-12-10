// The drawing of the build-up for documentation and the fabricator, after the
// original tool: the layers with their textures, the legend beside them with
// leader lines, the vias (drilled, laser, filled, capped, stacked), the press
// cycles, the total thickness and the remarks (simple markdown).

import { fmtLen, fmt, UNIT_LABEL, type LengthUnit } from '../app/units';
import { tl, dec } from '../i18n';
import { isCopper, hasWeave, typeLabel, isMicrovia, stackedGroups, effectiveRows, zonesOf, zoneState, type EffRow, type Row, type TabState, type Zone } from './model';
import type { StackVia } from '../suite/stackup';

export type ColId = 'type' | 'material' | 'thickness' | 'layer' | 'dk' | 'df' | 'cloth' | 'resin';
export const COL_IDS: ColId[] = ['type', 'material', 'thickness', 'layer', 'dk', 'df', 'cloth', 'resin'];

export interface DrawView {
  cols: Record<ColId, boolean>;
  /** heights compressed, not to scale */
  compact: boolean;
  /** fit the panel width on screen: tighter layout, long texts cut, then shrunk (down to 60 %) */
  fit: boolean;
  viaInfo: boolean;
  remarks: 'side' | 'bottom';
  /** white background (for documents) */
  light: boolean;
}

export const DEFAULT_VIEW: DrawView = {
  cols: { type: true, material: true, thickness: true, layer: true, dk: true, df: false, cloth: false, resin: false },
  compact: false,
  fit: true,
  viaInfo: false,
  remarks: 'side',
  light: false,
};

export interface DrawInput {
  st: TabState;
  view: DrawView;
  unit: LengthUnit;
  hovered: string | null;
  /** width available on screen (css px) */
  width: number;
}

/** where each layer was drawn (css px), for hover and click */
export interface HitBox {
  id: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

// ------------------------------------------------------------------ remarks (markdown subset)
interface Seg {
  text: string;
  bold: boolean;
  italic: boolean;
}
interface Block {
  kind: 'h1' | 'h2' | 'h3' | 'p' | 'blank';
  segs: Seg[];
  size: number;
  bold: boolean;
  lh: number;
  gap: number;
}

/** ***bold italic***, **bold** / __bold__, *italic* / _italic_ (longer markers first) */
export function inlineMarkdown(text: string): Seg[] {
  const re = /\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|_(.+?)_/g;
  const out: Seg[] = [];
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), bold: false, italic: false });
    if (m[1] !== undefined) out.push({ text: m[1], bold: true, italic: true });
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ text: (m[2] ?? m[3])!, bold: true, italic: false });
    else out.push({ text: (m[4] ?? m[5])!, bold: false, italic: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), bold: false, italic: false });
  return out.length ? out : [{ text, bold: false, italic: false }];
}

export function parseRemarks(text: string): Block[] {
  if (!text.trim()) return [];
  return text.split('\n').map((raw): Block => {
    const line = raw.replace(/\s+$/, '');
    const h = /^(#{1,3})\s*(.+)$/.exec(line);
    if (h) {
      const lv = h[1].length, segs = inlineMarkdown(h[2].trim());
      if (lv === 1) return { kind: 'h1', segs, size: 16, bold: true, lh: 24, gap: 4 };
      if (lv === 2) return { kind: 'h2', segs, size: 14, bold: true, lh: 20, gap: 3 };
      return { kind: 'h3', segs, size: 12, bold: true, lh: 18, gap: 2 };
    }
    if (!line.trim()) return { kind: 'blank', segs: [], size: 11, bold: false, lh: 12, gap: 0 };
    return { kind: 'p', segs: inlineMarkdown(line), size: 11, bold: false, lh: 16, gap: 0 };
  });
}

const UI_FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const NUM_FONT = "'JetBrains Mono', 'SF Mono', ui-monospace, Menlo, Consolas, monospace";
const font = (size: number, bold: boolean, italic: boolean) => `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px ${UI_FONT}`;

/** `text` cut with … to at most `max` px in the current font */
function clip(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let k = text.length;
  while (k > 1 && ctx.measureText(text.slice(0, k) + '…').width > max) k--;
  return text.slice(0, k) + '…';
}
const blocksHeight = (bs: Block[]) => bs.reduce((a, b) => a + b.gap + b.lh, 0);

/** break blocks into lines of at most `max` px (side column), keeping bold and italic runs */
function wrapBlocks(ctx: CanvasRenderingContext2D, blocks: Block[], max: number): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.kind === 'blank') {
      out.push(b);
      continue;
    }
    let line: Seg[] = [], w = 0, first = true;
    const push = () => {
      out.push({ ...b, segs: line, gap: first ? b.gap : 0 });
      first = false;
      line = [];
      w = 0;
    };
    for (const seg of b.segs)
      for (const tok of seg.text.split(/(\s+)/)) {
        if (!tok) continue;
        ctx.font = font(b.size, b.bold || seg.bold, seg.italic);
        let rest = tok;
        while (rest) {
          const tw = ctx.measureText(rest).width;
          if (w + tw <= max) {
            line.push({ ...seg, text: rest });
            w += tw;
            break;
          }
          if (/^\s+$/.test(rest)) break;
          if (line.length && tw <= max) {
            push();
            continue;
          }
          // a word longer than the column: break it
          let k = rest.length;
          while (k > 1 && w + ctx.measureText(rest.slice(0, k)).width > max) k--;
          line.push({ ...seg, text: rest.slice(0, k) });
          push();
          rest = rest.slice(k);
        }
      }
    if (line.length || first) push();
  }
  return out;
}

function drawBlocks(ctx: CanvasRenderingContext2D, blocks: Block[], x: number, y: number, main: string, muted: string): number {
  for (const b of blocks) {
    y += b.gap;
    if (b.kind !== 'blank') {
      ctx.fillStyle = b.kind === 'p' ? muted : main;
      let xx = x;
      for (const s of b.segs) {
        ctx.font = font(b.size, b.bold || s.bold, s.italic);
        ctx.fillText(s.text, xx, y);
        xx += ctx.measureText(s.text).width;
      }
    }
    y += b.lh;
  }
  return y;
}

// ------------------------------------------------------------------ textures
function pattern(ctx: CanvasRenderingContext2D, size: number, paint: (p: CanvasRenderingContext2D) => void): CanvasPattern | string {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const p = c.getContext('2d');
  if (!p) return '#888';
  paint(p);
  return ctx.createPattern(c, 'repeat') ?? '#888';
}
const lines = (p: CanvasRenderingContext2D, color: string, w: number, segs: number[][]) => {
  p.strokeStyle = color;
  p.lineWidth = w;
  p.beginPath();
  for (const [a, b, c, d] of segs) {
    p.moveTo(a, b);
    p.lineTo(c, d);
  }
  p.stroke();
};

function textures(ctx: CanvasRenderingContext2D, dark: boolean) {
  if (dark)
    return {
      copper: pattern(ctx, 10, (p) => {
        p.fillStyle = '#d4924f';
        p.fillRect(0, 0, 10, 10);
        lines(p, 'rgba(90, 40, 10, 0.18)', 1, [[0, 10, 10, 0], [-5, 5, 5, -5], [5, 15, 15, 5]]);
      }),
      core: pattern(ctx, 12, (p) => {
        p.fillStyle = '#2b5a42';
        p.fillRect(0, 0, 12, 12);
        lines(p, 'rgba(170, 235, 195, 0.16)', 1, [[0, 3, 12, 3], [0, 9, 12, 9], [3, 0, 3, 12], [9, 0, 9, 12]]);
      }),
      prepreg: pattern(ctx, 12, (p) => {
        p.fillStyle = '#1f4433';
        p.fillRect(0, 0, 12, 12);
        lines(p, 'rgba(150, 225, 180, 0.2)', 1, [[0, 12, 12, 0], [-6, 6, 6, -6], [6, 18, 18, 6]]);
      }),
      polyimide: pattern(ctx, 6, (p) => {
        p.fillStyle = '#8a6514';
        p.fillRect(0, 0, 6, 6);
        lines(p, 'rgba(255, 215, 120, 0.3)', 1, [[0, 1.5, 6, 1.5], [0, 4.5, 6, 4.5]]);
      }),
      adhesive: pattern(ctx, 8, (p) => {
        p.fillStyle = '#4b3c2d';
        p.fillRect(0, 0, 8, 8);
        lines(p, 'rgba(225, 185, 140, 0.25)', 1, [[0, 8, 8, 0], [-4, 4, 4, -4], [4, 12, 12, 4]]);
      }),
    };
  return {
    copper: pattern(ctx, 10, (p) => {
      p.fillStyle = '#c86837';
      p.fillRect(0, 0, 10, 10);
      lines(p, 'rgba(70, 20, 0, 0.12)', 1, [[0, 10, 10, 0], [-5, 5, 5, -5], [5, 15, 15, 5]]);
      lines(p, 'rgba(255, 215, 175, 0.18)', 1, [[0, 9, 9, 0], [-4, 5, 5, -4], [5, 14, 14, 5]]);
    }),
    core: pattern(ctx, 16, (p) => {
      p.fillStyle = '#a8b37c';
      p.fillRect(0, 0, 16, 16);
      lines(p, 'rgba(0, 0, 0, 0.08)', 1.5, [[0, 4, 16, 4], [0, 12, 16, 12], [4, 0, 4, 16], [12, 0, 12, 16]]);
      lines(p, 'rgba(255, 255, 255, 0.12)', 1, [[0, 3, 16, 3], [3, 0, 3, 16]]);
    }),
    prepreg: pattern(ctx, 16, (p) => {
      p.fillStyle = '#d1bfae';
      p.fillRect(0, 0, 16, 16);
      lines(p, 'rgba(255, 255, 255, 0.22)', 1.5, [[0, 16, 16, 0], [0, 0, 16, 16]]);
      lines(p, 'rgba(0, 0, 0, 0.06)', 1, [[0, 8, 8, 0], [8, 16, 16, 8]]);
    }),
    polyimide: pattern(ctx, 6, (p) => {
      p.fillStyle = '#ffc107';
      p.fillRect(0, 0, 6, 6);
      lines(p, 'rgba(255, 255, 255, 0.35)', 1, [[0, 1.5, 6, 1.5], [0, 4.5, 6, 4.5]]);
    }),
    adhesive: pattern(ctx, 8, (p) => {
      p.fillStyle = '#d8c0aa';
      p.fillRect(0, 0, 8, 8);
      lines(p, 'rgba(139, 69, 19, 0.22)', 1.5, [[0, 8, 8, 0], [-4, 4, 4, -4], [4, 12, 12, 4]]);
    }),
  };
}

// ------------------------------------------------------------------ the drawing
const SCALE = 3;
const THICKNESS_OFFSET = 40;
const REMARKS_GAP = 56;
const REMARKS_PAD = 18;
const SIDE_W = 280;
const SIDE_GAP = 28;

/** gap between the cross-sections of the zones of a rigid-flex board (room for the zone's heading) */
const SECTION_GAP = 64;

export function drawStack(canvas: HTMLCanvasElement, inp: DrawInput, pixelScale = SCALE): HitBox[] {
  const { st, view, unit } = inp;
  // one cross-section per zone of a rigid-flex board, the first with vias and press cycles;
  // as built: pressed sheets, copper with plating
  const zones = zonesOf(st.doc);
  const sections: { zone: Zone | null; rows: EffRow[] }[] = zones.length
    ? zones.map((zone) => ({ zone, rows: effectiveRows(zoneState(st, zone.id)) }))
    : [{ zone: null, rows: effectiveRows(st) }];
  const rows: EffRow[] = sections[0].rows;
  const allRows = sections.flatMap((x) => x.rows);
  const vias = st.doc.vias, press = st.doc.press;
  const dark = !view.light;
  const bg = dark ? '#0b0f15' : '#ffffff';
  const main = dark ? '#e6edf3' : '#0f172a';
  const muted = dark ? '#8796a8' : '#334155';
  const accent = dark ? '#5fd4ff' : '#0369a1';
  const fitting = view.fit && inp.width > 0;

  const cuRows = rows.filter((r) => isCopper(r.type));
  const idx = new Map(rows.map((r, i) => [r.id, i]));

  // ---- horizontal layout
  const pressW = 28;
  const pressMargin = press.length ? press.length * pressW + 10 : 0;
  // the dimension of the total thickness left of everything
  const stackX = 46 + pressMargin;
  let maxDrillPx = 14;
  for (const v of vias) maxDrillPx = Math.max(maxDrillPx, Math.max(6, Math.min(26, (v.drill * 1000) / 18)));
  const slotW = Math.max(90, Math.ceil(maxDrillPx + 60));

  // stacked vias share a slot
  const { root } = stackedGroups(vias, rows);
  const rootX = new Map<number, number>();
  const viaX: number[] = [];
  let slots = 0;
  vias.forEach((v, i) => {
    const ok = idx.has(v.from) && idx.has(v.to);
    if (!ok) {
      viaX[i] = stackX + 35;
      return;
    }
    let x = v.stacked ? rootX.get(root(i)) : undefined;
    if (x === undefined) {
      x = stackX + 35 + slots * slotW;
      slots++;
      if (v.stacked) rootX.set(root(i), x);
    }
    viaX[i] = x;
  });

  const titleY = 30;
  const reach = view.viaInfo ? 65 : 20;
  const startY = view.compact ? Math.max(85, Math.ceil(titleY + 15 + reach)) : Math.max(120, Math.ceil(titleY + 25 + reach));

  // ---- heights: true scale with a floor, or compressed (thickness^0.6) and monotonic;
  // set by the first section, the same for all (a layer is as high in every zone)
  const th = (r: Row) => (r.h > 0 ? r.h : 0);
  const total = rows.reduce((a, r) => a + th(r), 0);
  let heightOf: (r: Row) => number;
  if (view.compact) {
    const floor = 12, budget = Math.min(400, Math.max(220, rows.length * 24));
    const ws = rows.reduce((a, r) => a + Math.pow(th(r), 0.6), 0);
    const share = Math.max(rows.length * 4, budget - rows.length * floor);
    heightOf = (r) => floor + (ws > 0 ? (share * Math.pow(th(r), 0.6)) / ws : 0);
  } else {
    const avail = Math.max(450, rows.length * 36);
    heightOf = (r) => Math.max(14, total > 0 ? (th(r) / total) * avail : 0);
  }
  const sectionH = sections.map((x) => x.rows.reduce((a, r) => a + heightOf(r), 0));
  const stackH = sectionH.reduce((a, h) => a + h, 0) + SECTION_GAP * (sections.length - 1);

  const blocks = parseRemarks(st.doc.remarks);
  const side = view.remarks === 'side';
  // rigid-flex: the notes (with the other zones' thickness) on a line of their own
  const noteLine = zones.length ? 16 : 0;
  const after = (!side && blocks.length ? THICKNESS_OFFSET + REMARKS_GAP + blocksHeight(blocks) + REMARKS_PAD : THICKNESS_OFFSET + 16) + noteLine;
  const cssH = startY + stackH + after;

  let stackW = Math.max(160, slots * slotW + 30);
  let gap = 120;

  // ---- legend columns
  const dash = '—';
  const val = (s: string) => (s.trim() ? s : dash);
  const len = (mm: number) => dec(fmtLen(mm, unit, unit === 'mm' ? 3 : 4));
  const thick = (r: EffRow) =>
    isCopper(r.type) && r.plating ? `${len(r.h - r.plating)}+${len(r.plating)} ${UNIT_LABEL[unit]}` : `${len(r.h)} ${UNIT_LABEL[unit]}`;
  const allCols: { id: ColId; head: string; width: number; num?: boolean; get: (r: EffRow) => string }[] = [
    { id: 'type', head: tl('Typ'), width: 80, get: (r) => typeLabel(r.type) },
    { id: 'material', head: 'Material', width: 90, get: (r) => val(r.material || (isCopper(r.type) ? tl('Kupfer') : '')) },
    { id: 'thickness', head: tl('Dicke'), width: 76, num: true, get: thick },
    { id: 'layer', head: 'Name', width: 70, get: (r) => (isCopper(r.type) ? val(r.name) : dash) },
    { id: 'dk', head: 'Dk', width: 50, num: true, get: (r) => (isCopper(r.type) || r.type === 'finish' ? dash : dec(fmt(r.er, 3))) },
    { id: 'df', head: 'Df', width: 56, num: true, get: (r) => (isCopper(r.type) || r.type === 'finish' ? dash : dec(fmt(r.tand, 3))) },
    { id: 'cloth', head: tl('Glasgewebe'), width: 62, get: (r) => (hasWeave(r.type) ? val(r.cloth) : dash) },
    { id: 'resin', head: tl('Harz'), width: 50, get: (r) => (hasWeave(r.type) ? val(r.resin) : dash) },
  ];
  const cols = allCols.filter((c) => view.cols[c.id]);
  const tctx = canvas.getContext('2d');
  if (!tctx) return [];
  const cellFont = (c: { num?: boolean }, bold = false) => `${bold ? 'bold ' : ''}${c.num ? 10.5 : 11}px ${c.num ? NUM_FONT : UI_FONT}`;
  const widths = cols.map((c) => {
    tctx.font = `bold 10px ${UI_FONT}`;
    let w = tctx.measureText(c.head.toUpperCase()).width + 16;
    tctx.font = cellFont(c, true);
    for (const r of allRows) w = Math.max(w, tctx.measureText(c.get(r)).width + 16);
    return Math.max(c.width, Math.ceil(w));
  });
  const SWATCH = 14;
  let sideW = SIDE_W;
  const colsW = () => widths.reduce((a, b) => a + b, 0);
  const sideExtra = () => (side && blocks.length ? SIDE_GAP + sideW + 24 : 0);
  const need = () => stackX + stackW + gap + SWATCH + colsW() + 24 + sideExtra();
  // fitting the panel: closer together, long texts cut (material first), the remarks column narrower
  if (fitting) {
    const avail = inp.width - 4;
    if (need() > avail) gap = 48;
    if (need() > avail) stackW = Math.max(slots * slotW + 30, 110);
    if (need() > avail && side && blocks.length) sideW = Math.max(180, sideW - (need() - avail));
    for (const id of ['material', 'type', 'cloth', 'layer'] as ColId[]) {
      const k = cols.findIndex((c) => c.id === id);
      const over = need() - avail;
      if (k < 0 || over <= 0) continue;
      widths[k] = Math.max(id === 'material' ? 84 : 58, widths[k] - over);
    }
  }
  const tableX = stackX + stackW + gap + SWATCH;
  const sideX = tableX + colsW() + SIDE_GAP;
  const cssW = Math.max(inp.width - 4, need());

  canvas.width = Math.round(cssW * pixelScale);
  canvas.height = Math.round(cssH * pixelScale);
  // Fit width shrinks only what is shown; the picture keeps its resolution
  const fitK = fitting && cssW > inp.width - 4 ? Math.max(0.6, (inp.width - 4) / cssW) : 1;
  canvas.style.width = `${cssW * fitK}px`;
  canvas.style.height = `${cssH * fitK}px`;

  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cssW, cssH);
  const tx = textures(ctx, dark);
  const epoxy = dark ? '#8d5b4c' : '#a16854';

  ctx.font = `bold 15px ${UI_FONT}`;
  if (dark) {
    ctx.fillStyle = accent;
    ctx.font = `bold 10.5px ${UI_FONT}`;
    const head = tl('Lagenaufbau').toUpperCase();
    ctx.fillText(head, 22, titleY);
    if (st.doc.name) {
      const w = ctx.measureText(head).width;
      ctx.fillStyle = main;
      ctx.font = `bold 15px ${UI_FONT}`;
      ctx.fillText(st.doc.name, 22 + w + 10, titleY + 1);
    }
  } else {
    ctx.fillStyle = main;
    ctx.fillText(st.doc.name ? `${tl('Lagenaufbau')} – ${st.doc.name}` : tl('Lagenaufbau'), 22, titleY);
  }

  // ---- legend columns: the heads once at the top
  ctx.fillStyle = dark ? accent : main;
  ctx.font = `bold ${dark ? 10 : 11}px ${UI_FONT}`;
  let cx = tableX;
  cols.forEach((c, k) => {
    ctx.fillText(dark ? c.head.toUpperCase() : c.head, cx, startY - 12);
    cx += widths[k];
  });
  if (dark) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tableX - SWATCH, startY - 6.5);
    ctx.lineTo(tableX + colsW() - 8, startY - 6.5);
    ctx.stroke();
  }
  const lineEnd = tableX - SWATCH - 4;
  const elbow = stackX + stackW + Math.min(40, (lineEnd - 18 - stackX - stackW) / 3);
  const swatchFill = (r: Row) =>
    r.type === 'mask' ? st.doc.maskColor
    : r.type === 'finish' ? '#d4af37'
    : isCopper(r.type) ? (dark ? '#d4924f' : '#c86837')
    : r.type === 'prepreg' ? (dark ? '#2f6a4d' : '#d1bfae')
    : r.type === 'core' ? (dark ? '#3f7d5c' : '#a8b37c')
    : r.type === 'polyimide' ? (dark ? '#b08417' : '#ffc107')
    : dark ? '#6b5640' : '#d8c0aa';
  const flexColor = dark ? '#fbbf24' : '#b45309';

  const hits: HitBox[] = [];
  /** one cross-section from `top` down: the layers, the dimension of its thickness, the legend; where its layers are */
  function drawSection(secRows: EffRow[], top: number, zone: Zone | null, k: number): { ys: { y: number; h: number; c: number }[]; bottom: number } {
    // ---- layers
    const ys: { y: number; h: number; c: number }[] = [];
    let y = top;
    secRows.forEach((r) => {
      const h = heightOf(r);
      ys.push({ y, h, c: y + h / 2 });
      const fill =
        r.type === 'mask' ? st.doc.maskColor
        : r.type === 'finish' ? '#d4af37'
        : isCopper(r.type) ? tx.copper
        : r.type === 'prepreg' ? tx.prepreg
        : r.type === 'core' ? tx.core
        : r.type === 'polyimide' ? tx.polyimide
        : tx.adhesive;
      ctx.fillStyle = fill;
      ctx.fillRect(stackX, y, stackW, h);
      ctx.strokeStyle = dark ? 'rgba(11, 15, 21, 0.85)' : '#1e293b';
      ctx.lineWidth = dark ? 1 : 0.8;
      ctx.strokeRect(stackX, y, stackW, h);
      if (r.id === inp.hovered) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.6;
        ctx.strokeRect(stackX + 0.8, y + 0.8, stackW - 1.6, h - 1.6);
      }
      hits.push({ id: r.id, x0: stackX, x1: stackX + stackW, y0: y, y1: y + h });
      y += h;
    });
    const bottom = y;
    // the outer edges of the copper-to-copper build-up
    if (secRows.length > 1 && !dark) {
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(stackX, top + ys[0].h, stackW, 3);
      ctx.fillRect(stackX, ys[secRows.length - 1].y - 3, stackW, 3);
    }
    // a flexible zone: a wavy line along the stack
    if (zone?.flex) {
      ctx.strokeStyle = flexColor;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let yy = top; yy <= bottom; yy += 2) {
        const xx = stackX + stackW + 6 + 2.5 * Math.sin(((yy - top) / 10) * Math.PI);
        if (yy === top) ctx.moveTo(xx, yy);
        else ctx.lineTo(xx, yy);
      }
      ctx.stroke();
    }
    // the zone's name above its section (the first: unless via labels are there)
    if (zone && (k > 0 || !view.viaInfo)) {
      ctx.font = `bold 11px ${UI_FONT}`;
      ctx.fillStyle = zone.flex ? flexColor : dark ? accent : main;
      const head = dark ? zone.name.toUpperCase() : zone.name;
      ctx.fillText(head, stackX, top - 10);
      if (zone.flex) {
        const w = ctx.measureText(head).width;
        ctx.font = `italic 10.5px ${UI_FONT}`;
        ctx.fillStyle = muted;
        ctx.fillText(tl('flexibel'), stackX + w + 8, top - 10);
      }
    }

    // ---- dimension of the thickness
    const secTotal = secRows.reduce((a, r) => a + th(r), 0);
    {
      const dx = 26;
      ctx.strokeStyle = muted;
      ctx.fillStyle = muted;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(dx - 6, top);
      ctx.lineTo(stackX - 2 - (k === 0 ? pressMargin : 0), top);
      ctx.moveTo(dx - 6, bottom);
      ctx.lineTo(stackX - 2 - (k === 0 ? pressMargin : 0), bottom);
      ctx.moveTo(dx, top + 1);
      ctx.lineTo(dx, bottom - 1);
      ctx.stroke();
      for (const [yy, d] of [[top, 1], [bottom, -1]] as const) {
        ctx.beginPath();
        ctx.moveTo(dx, yy);
        ctx.lineTo(dx - 3.5, yy + 7 * d);
        ctx.lineTo(dx + 3.5, yy + 7 * d);
        ctx.closePath();
        ctx.fill();
      }
      ctx.save();
      ctx.translate(dx - 6, (top + bottom) / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.font = `10.5px ${NUM_FONT}`;
      const label = `${dec(secTotal.toFixed(3))} mm`;
      const lw = ctx.measureText(label).width + 8;
      ctx.fillStyle = bg;
      ctx.fillRect(-lw / 2, -9, lw, 12);
      ctx.fillStyle = main;
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }

    // ---- legend: rows at the layer centres, kept apart, with bent leader lines
    const pitch = Math.max(12, Math.min(16, (bottom - top) / Math.max(1, secRows.length)));
    const centres = ys.map((v) => v.c);
    const labelY = centres.slice();
    for (let i = 1; i < labelY.length; i++) labelY[i] = Math.max(labelY[i], labelY[i - 1] + pitch);
    if (labelY.length) {
      const last = labelY.length - 1;
      labelY[last] = centres[last];
      for (let i = last - 1; i >= 0; i--) labelY[i] = Math.min(labelY[i], labelY[i + 1] - pitch);
      labelY[0] = Math.max(labelY[0], top + 2);
      for (let i = 1; i < labelY.length; i++) labelY[i] = Math.max(labelY[i], labelY[i - 1] + pitch);
    }
    secRows.forEach((r, i) => {
      const hov = r.id === inp.hovered;
      ctx.strokeStyle = hov ? accent : dark ? 'rgba(135, 150, 168, 0.35)' : '#cbd5e1';
      ctx.lineWidth = hov ? 1.4 : 0.8;
      ctx.beginPath();
      ctx.moveTo(stackX + stackW + (zone?.flex ? 10 : 0), centres[i]);
      ctx.lineTo(elbow, centres[i]);
      ctx.lineTo(lineEnd - 14, labelY[i]);
      ctx.lineTo(lineEnd, labelY[i]);
      ctx.stroke();
      // the layer's colour at the start of its legend row
      ctx.fillStyle = swatchFill(r);
      ctx.fillRect(tableX - SWATCH, labelY[i] - 3.5, 8, 7);
      let x = tableX;
      cols.forEach((c, kc) => {
        ctx.font = cellFont(c, hov);
        ctx.fillStyle = hov ? accent : c.id === 'type' || c.id === 'layer' ? main : dark ? '#c3cfdc' : main;
        ctx.fillText(clip(ctx, c.get(r), widths[kc] - 8), x, labelY[i] + 4);
        x += widths[kc];
      });
      hits.push({ id: r.id, x0: tableX - SWATCH - 4, x1: tableX + colsW(), y0: labelY[i] - pitch / 2, y1: labelY[i] + pitch / 2 });
    });
    return { ys, bottom };
  }

  let ys: { y: number; h: number; c: number }[] = [];
  let bottomY = startY;
  {
    let top = startY;
    sections.forEach((sec, k) => {
      const r = drawSection(sec.rows, top, sec.zone, k);
      if (k === 0) ys = r.ys;
      bottomY = r.bottom;
      top = r.bottom + SECTION_GAP;
    });
  }

  // ---- press cycles: brackets left of the first section, the shortest innermost
  const pressColor = dark ? '#38bdf8' : '#0369a1';
  press
    .map((p) => {
      const a = idx.get(p.from), b = idx.get(p.to);
      return a === undefined || b === undefined ? null : { p, lo: Math.min(a, b), hi: Math.max(a, b) };
    })
    .filter((x): x is { p: (typeof press)[number]; lo: number; hi: number } => !!x)
    .sort((a, b) => a.hi - a.lo - (b.hi - b.lo) || a.lo - b.lo)
    .forEach(({ p, lo, hi }, k) => {
      const top = ys[lo].y, bot = ys[hi].y + ys[hi].h;
      const px = stackX - 15 - k * pressW;
      ctx.strokeStyle = pressColor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, top);
      ctx.lineTo(stackX - 2, top);
      ctx.moveTo(px, bot);
      ctx.lineTo(stackX - 2, bot);
      ctx.moveTo(px, top);
      ctx.lineTo(px, bot);
      const a = 4;
      ctx.moveTo(px - a, top + a);
      ctx.lineTo(px, top);
      ctx.lineTo(px + a, top + a);
      ctx.moveTo(px - a, bot - a);
      ctx.lineTo(px, bot);
      ctx.lineTo(px + a, bot - a);
      ctx.stroke();
      ctx.save();
      ctx.translate(px - 6, (top + bot) / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = pressColor;
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(p.name, 0, 0);
      ctx.restore();
    });

  // ---- vias
  const midCu = (cuRows.length - 1) / 2;
  vias.forEach((v, i) => drawVia(ctx, v, i));
  function drawVia(ctx: CanvasRenderingContext2D, v: StackVia, i: number): void {
    const a = idx.get(v.from), b = idx.get(v.to);
    if (a === undefined || b === undefined) return;
    const ca = cuRows.findIndex((c) => c.id === v.from), cb = cuRows.findIndex((c) => c.id === v.to);
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const topRow = a < b ? a : b, botRow = a < b ? b : a;
    const top = ys[lo].y, bot = ys[hi].y + ys[hi].h;
    const x = viaX[i];
    const micro = isMicrovia(v, rows);
    const drill = Math.max(8, Math.min(26, (v.drill * 1000) / 16));
    const wall = 2.5, barrel = drill + 2 * wall;
    const padW = Math.max(barrel + 24, Math.round(drill * 2.4));
    const coreFill = v.fill === 'epoxy' ? epoxy : v.fill === 'copper' ? '#f59e0b' : bg;
    // an open hole shows through the mask and the finish outside it
    let maskTop = top, maskBot = bot;
    if (!v.capped) {
      const through = (t: Row['type']) => t === 'finish' || (!micro && t === 'mask');
      for (let k = lo - 1; k >= 0 && through(rows[k].type); k--) maskTop = ys[k].y;
      for (let k = hi + 1; k < rows.length && through(rows[k].type); k++) maskBot = ys[k].y + ys[k].h;
    }
    const pad = (row: number, w: number, edges = false) => {
      const { y: ly, h: lh } = ys[row];
      ctx.fillStyle = tx.copper;
      ctx.fillRect(x - w / 2, ly, w, lh);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x - w / 2, ly, w, lh);
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(x - w / 2 - 0.5, ly - 0.5, w + 1, lh + 1);
      if (edges) {
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(x - w / 2, ly, 2, lh);
        ctx.fillRect(x + w / 2 - 2, ly, 2, lh);
      }
    };
    if (micro) {
      // laser vias open towards the outside they were drilled from
      const down = (ca + cb) / 2 <= midCu;
      const wide = barrel + 6, narrow = Math.max(7, barrel * 0.65);
      const topO = down ? wide : narrow, botO = down ? narrow : wide;
      const topC = down ? drill + 6 : Math.max(5, drill * 0.65), botC = down ? Math.max(5, drill * 0.65) : drill + 6;
      const topPad = Math.max(topO + 18, padW), botPad = Math.max(botO + 18, padW);
      pad(topRow, topPad);
      pad(botRow, botPad);
      ctx.fillStyle = tx.copper;
      ctx.beginPath();
      ctx.moveTo(x - topO / 2, top);
      ctx.lineTo(x + topO / 2, top);
      ctx.lineTo(x + botO / 2, bot);
      ctx.lineTo(x - botO / 2, bot);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = coreFill;
      ctx.beginPath();
      ctx.moveTo(x - topC / 2, top + 0.5);
      ctx.lineTo(x + topC / 2, top + 0.5);
      ctx.lineTo(x + botC / 2, bot - 0.5);
      ctx.lineTo(x - botC / 2, bot - 0.5);
      ctx.closePath();
      ctx.fill();
      if (v.fill !== 'copper') {
        ctx.strokeStyle = v.fill === 'epoxy' ? '#6d4c41' : '#78350f';
        ctx.lineWidth = v.fill === 'epoxy' ? 0.8 : 0.6;
        ctx.stroke();
      }
      ctx.fillStyle = bg;
      if (maskTop < top) ctx.fillRect(x - topC / 2, maskTop, topC, top - maskTop);
      if (maskBot > bot) ctx.fillRect(x - botC / 2, bot, botC, maskBot - bot);
      if (v.capped) {
        pad(topRow, topPad);
        pad(botRow, botPad);
      }
    } else {
      for (let k = lo; k <= hi; k++) if (isCopper(rows[k].type)) pad(k, padW, true);
      ctx.fillStyle = tx.copper;
      ctx.fillRect(x - barrel / 2, top, barrel, bot - top);
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 1;
      ctx.strokeRect(x - barrel / 2, top, barrel, bot - top);
      ctx.fillStyle = coreFill;
      ctx.fillRect(x - drill / 2, top - 0.5, drill, bot - top + 1);
      ctx.strokeStyle = v.fill === 'epoxy' ? '#bcaaa4' : '#78350f';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x - drill / 2, top);
      ctx.lineTo(x - drill / 2, bot);
      ctx.moveTo(x + drill / 2, top);
      ctx.lineTo(x + drill / 2, bot);
      ctx.stroke();
      ctx.fillStyle = bg;
      if (maskTop < top) ctx.fillRect(x - drill / 2, maskTop, drill, top - maskTop);
      if (maskBot > bot) ctx.fillRect(x - drill / 2, bot, drill, maskBot - bot);
      if (v.capped) {
        pad(topRow, padW);
        pad(botRow, padW);
      }
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.45)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x - barrel / 2 + 0.8, top + 1);
      ctx.lineTo(x - barrel / 2 + 0.8, bot - 1);
      ctx.moveTo(x + barrel / 2 - 0.8, top + 1);
      ctx.lineTo(x + barrel / 2 - 0.8, bot - 1);
      ctx.stroke();
    }
  }

  // ---- via labels above the stack: vias of one slot with the same drill and fill share one
  if (view.viaInfo) {
    const bySlot = new Map<number, { drill: number; fill: string; vias: StackVia[]; top: number }[]>();
    vias.forEach((v, i) => {
      const a = idx.get(v.from), b = idx.get(v.to);
      if (a === undefined || b === undefined) return;
      const list = bySlot.get(viaX[i]) ?? [];
      let g = list.find((s) => s.drill === v.drill && s.fill === v.fill);
      if (!g) list.push((g = { drill: v.drill, fill: v.fill, vias: [], top: Infinity }));
      g.vias.push(v);
      g.top = Math.min(g.top, ys[Math.min(a, b)].y);
      bySlot.set(viaX[i], list);
    });
    let k = 0;
    const lineColor = dark ? '#38bdf8' : '#2563eb';
    const fillName = (f: string) => (f === 'epoxy' ? tl('Epoxid') : f === 'copper' ? tl('Kupfer') : '');
    for (const [vx, groups] of bySlot)
      for (const g of groups) {
        const ly = k++ % 2 === 0 ? startY - 20 : startY - 48;
        const f = fillName(g.fill);
        ctx.fillStyle = main;
        ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${g.vias.map((v) => v.name).join(', ')}${f ? ` [${f}]` : ''} (ø${dec(fmt(g.drill * 1000, 4))} µm)`, vx, ly);
        ctx.textAlign = 'left';
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(vx, ly + 3);
        ctx.lineTo(vx, g.top - 2);
        ctx.stroke();
        ctx.fillStyle = lineColor;
        ctx.beginPath();
        ctx.arc(vx, g.top - 2, 2.5, 0, 2 * Math.PI);
        ctx.fill();
      }
  }

  // ---- total thickness (± 10 %) and remarks
  ctx.textAlign = 'left';
  ctx.fillStyle = main;
  ctx.font = 'bold 12px system-ui, sans-serif';
  const ty = bottomY + THICKNESS_OFFSET;
  const tol = st.doc.targetH > 0 ? st.doc.targetTol : 10;
  const tText =
    st.doc.targetH > 0
      ? tl`Gesamtdicke: ${dec(total.toFixed(3))} mm (Ziel ${dec(String(st.doc.targetH))} mm ± ${dec(String(tol))} %)`
      : tl`Gesamtdicke: ${dec(total.toFixed(3))} mm ± ${dec((total * tol / 100).toFixed(3))} mm`;
  ctx.font = `bold 12px ${UI_FONT}`;
  // rigid-flex: the first zone's, the others' among the notes
  const tLine = zones.length ? `${zones[0].name} – ${tText}` : tText;
  ctx.fillText(tLine, 22, ty);
  const notes = [
    ...sections.slice(1).map((x) => `${x.zone!.name}: ${dec(x.rows.reduce((a, r) => a + th(r), 0).toFixed(3))} mm`),
    st.doc.pressed ? tl('Prepreg-Dicken gepresst') : '',
    view.compact ? tl('Kompakte Ansicht: Lagendicken nicht maßstäblich') : '',
  ].filter(Boolean);
  if (notes.length) {
    const w = ctx.measureText(tLine).width;
    ctx.font = `italic 10px ${UI_FONT}`;
    ctx.fillStyle = dark ? '#8796a8' : '#64748b';
    if (noteLine) ctx.fillText(notes.join(' · '), 22, ty + noteLine);
    else ctx.fillText(notes.join(' · '), 22 + w + 14, ty);
  }
  if (blocks.length) {
    if (side) {
      const laid = wrapBlocks(ctx, blocks, sideW);
      const dx = tableX + colsW() + SIDE_GAP / 2;
      ctx.strokeStyle = dark ? 'rgba(148, 163, 184, 0.65)' : 'rgba(100, 116, 139, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(dx + 0.5, startY - 10);
      ctx.lineTo(dx + 0.5, Math.max(bottomY + 10, startY + blocksHeight(laid)));
      ctx.stroke();
      drawBlocks(ctx, laid, sideX, startY, main, dark ? '#c3cfdc' : muted);
    } else drawBlocks(ctx, blocks, 22, ty + noteLine + REMARKS_GAP, main, dark ? '#c3cfdc' : muted);
  }
  // hit boxes in the css px of the shown canvas
  return hits.map((h) => ({ ...h, x0: h.x0 * fitK, x1: h.x1 * fitK, y0: h.y0 * fitK, y1: h.y1 * fitK }));
}
