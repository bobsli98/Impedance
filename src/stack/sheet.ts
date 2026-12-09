// The fabrication sheet: drawing, layer table, vias, press cycles and remarks
// on one printable page (print or save as PDF), for the documentation and
// the fabricator.

import { fmt, fmtLen, UNIT_LABEL, type LengthUnit } from '../app/units';
import { tl, dec, lang, locale } from '../i18n';
import { DISCLAIMER_SHORT } from '../suite/disclaimer';
import { isCopper, hasWeave, typeLabel, isMicrovia, gapSummary, type TabState } from './model';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** the remarks as HTML: headings, bold, italic, list lines */
export function remarksHTML(text: string): string {
  const inline = (s: string) =>
    esc(s)
      .replace(/\*\*\*(.+?)\*\*\*/g, '<b><i>$1</i></b>')
      .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<b>${a ?? b}</b>`)
      .replace(/\*(.+?)\*|_(.+?)_/g, (_, a, b) => `<i>${a ?? b}</i>`);
  return text
    .split('\n')
    .map((l) => {
      const h = /^(#{1,3})\s*(.+)$/.exec(l);
      if (h) return `<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`;
      return l.trim() ? `<div>${inline(l)}</div>` : '<div class="gap"></div>';
    })
    .join('');
}

const CSS = `
@page { size: A4 portrait; margin: 12mm; }
body { font: 11px/1.4 system-ui, sans-serif; color: #111; margin: 18px; }
header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
h1 { font-size: 18px; margin: 0; }
h2 { font-size: 13px; margin: 14px 0 6px; }
h3, h4, h5 { margin: 8px 0 2px; }
.meta { color: #555; font-size: 10px; text-align: right; }
img.drawing { width: 100%; height: auto; border: 1px solid #ccc; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #bbb; padding: 3px 6px; text-align: left; }
th { background: #eee; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
tr.cu td { background: #f6e7d8; }
tr.eq td { background: #f4f4f4; color: #444; font-style: italic; }
tfoot td { font-weight: bold; }
.remarks div.gap { height: 6px; }
.note { color: #555; font-size: 10px; margin-top: 12px; }
`;

export function sheetHTML(st: TabState, drawing: string, unit: LengthUnit, date = new Date()): string {
  const U = UNIT_LABEL[unit];
  const L = (mm: number) => dec(fmtLen(mm, unit, unit === 'mm' ? 3 : 4));
  const rows = st.rows;
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  const name = (id: string) => {
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) return '?';
    return isCopper(rows[i].type) ? rows[i].name : `${typeLabel(rows[i].type)} (#${i + 1})`;
  };
  // several sheets between two copper layers: what the tools compute with, after the last of them
  const eqAfter = new Map<number, string>();
  for (let k = 0; k + 1 < cuIdx.length; k++) {
    const g = gapSummary(rows, cuIdx[k], cuIdx[k + 1]);
    if (g.n > 1)
      eqAfter.set(
        cuIdx[k + 1] - 1,
        `<tr class="eq"><td></td><td colspan="3">${esc(tl`Ersatz ${rows[cuIdx[k]].name}–${rows[cuIdx[k + 1]].name} (${g.n} Schichten)`)}</td><td class="num">${L(g.h)}</td><td class="num">${dec(fmt(g.er, 4))}</td><td class="num">${dec(fmt(g.tand, 3))}</td><td colspan="2"></td></tr>`,
      );
  }
  const body: string[] = [];
  rows.forEach((r, i) => {
    const cu = isCopper(r.type);
    body.push(
      `<tr class="${cu ? 'cu' : ''}"><td class="num">${i + 1}</td><td>${cu ? `<b>${esc(r.name)}</b>` : ''}</td><td>${esc(typeLabel(r.type))}</td><td>${esc(r.material || (cu ? tl('Kupfer') : ''))}</td>` +
        `<td class="num">${L(r.h)}</td><td class="num">${cu || r.type === 'finish' ? '' : dec(fmt(r.er, 3))}</td><td class="num">${cu || r.type === 'finish' ? '' : dec(fmt(r.tand, 3))}</td>` +
        `<td>${hasWeave(r.type) ? esc(r.cloth) : ''}</td><td>${hasWeave(r.type) ? esc(r.resin) : ''}</td></tr>`,
    );
    body.push(eqAfter.get(i) ?? '');
  });
  const total = rows.reduce((a, r) => a + r.h, 0);
  const viaRows = st.doc.vias.map(
    (v) =>
      `<tr><td>${esc(v.name)}</td><td>${esc(name(v.from))}</td><td>${esc(name(v.to))}</td><td class="num">${dec(fmt(v.drill * 1000, 4))}</td>` +
      `<td>${isMicrovia(v, rows) ? 'Microvia' : tl('gebohrt')}</td><td>${v.fill === 'epoxy' ? tl('Epoxid') : v.fill === 'copper' ? tl('Kupfer') : tl('keine')}</td><td>${v.stacked ? tl('ja') : ''}</td><td>${v.capped ? tl('ja') : ''}</td></tr>`,
  );
  const pressRows = st.doc.press.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(name(p.from))}</td><td>${esc(name(p.to))}</td></tr>`);
  const title = st.doc.name || tl('Lagenaufbau');
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
<header><div><h1>${esc(title)}</h1><div>${tl`${cuIdx.length} Kupferlagen · Gesamtdicke ${dec(total.toFixed(3))} mm ± ${dec((total * 0.1).toFixed(3))} mm`}</div></div><div class="meta">Impedance Studio<br>${date.toLocaleDateString(locale())}</div></header>
<img class="drawing" src="${drawing}" alt="${esc(tl('Zeichnung des Lagenaufbaus'))}">
<h2>${tl('Lagen')}</h2>
<table><thead><tr><th class="num">#</th><th>Name</th><th>${tl('Typ')}</th><th>Material</th><th class="num">${tl('Dicke')} [${U}]</th><th class="num">Dk</th><th class="num">Df</th><th>${tl('Glasgewebe')}</th><th>${tl('Harz')}</th></tr></thead>
<tbody>${body.join('')}</tbody><tfoot><tr><td colspan="4">${tl('Gesamt')}</td><td class="num">${L(total)}</td><td colspan="4"></td></tr></tfoot></table>
${viaRows.length ? `<h2>Vias</h2><table><thead><tr><th>Name</th><th>${tl('Von')}</th><th>${tl('Bis')}</th><th class="num">${tl('Bohrung')} [µm]</th><th>${tl('Art')}</th><th>${tl('Füllung')}</th><th>${tl('Gestapelt')}</th><th>${tl('Deckel')}</th></tr></thead><tbody>${viaRows.join('')}</tbody></table>` : ''}
${pressRows.length ? `<h2>${tl('Presszyklen')}</h2><table><thead><tr><th>Name</th><th>${tl('Von')}</th><th>${tl('Bis')}</th></tr></thead><tbody>${pressRows.join('')}</tbody></table>` : ''}
${st.doc.remarks.trim() ? `<h2>${tl('Bemerkungen')}</h2><div class="remarks">${remarksHTML(st.doc.remarks)}</div>` : ''}
<p class="note">${esc(DISCLAIMER_SHORT())}</p>
</body></html>`;
}

