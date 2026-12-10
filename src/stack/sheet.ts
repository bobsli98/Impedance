// The fabrication sheet: drawing, layer table, vias, press cycles and remarks
// on one printable page (print or save as PDF), for the documentation and
// the fabricator.

import { fmt, fmtLen, UNIT_LABEL, type LengthUnit } from '../app/units';
import { tl, dec, lang, locale, csvSep } from '../i18n';
import { DISCLAIMER_SHORT } from '../suite/disclaimer';
import {
  isCopper, hasWeave, typeLabel, isMicrovia, gapSummary, effectiveRows, rowFill, viaRatios, protectLabel, zonesOf, zoneState, mainState, inZone,
  type TabState, type Zone,
} from './model';

/** the places in the list of all layers of the layers of one zone */
const zoneOfRows = (st: TabState, zone: string): number[] => st.rows.map((r, i) => (inZone(r, zone) ? i : -1)).filter((i) => i >= 0);
import type { ImpRow } from './impedance';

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
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
h1 { font-size: 18px; margin: 0; }
.kicker { font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: #0369a1; font-weight: 700; }
table.tb { width: auto; font-size: 10px; }
table.tb th, table.tb td { padding: 1px 6px; border-color: #ccc; }
table.tb th { background: #f3f3f3; font-weight: 600; white-space: nowrap; }
.small { font-size: 9.5px; color: #444; }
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

export function sheetHTML(all: TabState, drawing: string, unit: LengthUnit, date = new Date(), imp: ImpRow[] = []): string {
  const U = UNIT_LABEL[unit];
  const L = (mm: number) => dec(fmtLen(mm, unit, unit === 'mm' ? 3 : 4));
  const zones = zonesOf(all.doc);
  const pct = (x: number) => `${dec(String(Math.round(x * 10) / 10))} %`;
  // the layer table of each zone (rigid-flex), the first one with vias and the title block
  const tables = zones.length ? zones.map((z) => layerTable(zoneState(all, z.id), z, zoneOfRows(all, z.id))) : [layerTable(all, null, null)];
  function layerTable(st: TabState, zone: Zone | null, pos: number[] | null): { html: string; total: number } {
    const plain = st.rows;
    // as built: pressed sheets, copper with plating
    const rows = effectiveRows(st);
    const doc = st.doc;
    const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
    // several sheets between two copper layers: what the tools compute with, after the last of them
    const eqAfter = new Map<number, string>();
    for (let k = 0; k + 1 < cuIdx.length; k++) {
      const g = gapSummary(rows, cuIdx[k], cuIdx[k + 1]);
      if (g.n > 1)
        eqAfter.set(
          cuIdx[k + 1] - 1,
          `<tr class="eq"><td></td><td colspan="3">${esc(tl`Ersatz ${rows[cuIdx[k]].name}–${rows[cuIdx[k + 1]].name} (${g.n} Schichten)`)}</td><td class="num">${L(g.h)}</td><td></td><td class="num">${dec(fmt(g.er, 4))}</td><td class="num">${dec(fmt(g.tand, 3))}</td><td colspan="2"></td></tr>`,
        );
    }
    // what a thickness is made of: foil and plating, the share of copper, the thickness before pressing
    const detail = (r: (typeof rows)[number], i: number): string => {
      if (isCopper(r.type)) {
        const parts = [r.plating ? tl`${L(r.h - r.plating)} Folie + ${L(r.plating)} Galvanik` : '', tl`Cu ${pct(rowFill(plain[i]) * 100)}`];
        return parts.filter(Boolean).join(' · ');
      }
      return r.hNom !== undefined && Math.abs(r.hNom - r.h) > 1e-6 ? tl`${L(r.hNom)} vor dem Pressen` : '';
    };
    const body: string[] = [];
    rows.forEach((r, i) => {
      const cu = isCopper(r.type);
      body.push(
        `<tr class="${cu ? 'cu' : ''}"><td class="num">${pos ? pos[i] + 1 : i + 1}</td><td>${cu ? `<b>${esc(r.name)}</b>` : ''}</td><td>${esc(typeLabel(r.type))}</td><td>${esc(r.material || (cu ? tl('Kupfer') : ''))}</td>` +
          `<td class="num">${L(r.h)}</td><td class="small">${esc(detail(r, i))}</td><td class="num">${cu || r.type === 'finish' ? '' : dec(fmt(r.er, 3))}</td><td class="num">${cu || r.type === 'finish' ? '' : dec(fmt(r.tand, 3))}</td>` +
          `<td>${hasWeave(r.type) ? esc(r.cloth) : ''}</td><td>${hasWeave(r.type) ? esc(r.resin) : ''}</td></tr>`,
      );
      body.push(eqAfter.get(i) ?? '');
    });
    const total = rows.reduce((a, r) => a + r.h, 0);
    const head = zone ? `<h2>${esc(zone.name)}${zone.flex ? ` <span class="small">${tl('flexibel')}</span>` : ''} · ${L(total)} ${U}</h2>` : `<h2>${tl('Lagen')}</h2>`;
    return {
      total,
      html: `${head}
  <table><thead><tr><th class="num">#</th><th>Name</th><th>${tl('Typ')}</th><th>Material</th><th class="num">${tl('Dicke')} [${U}]</th><th>${tl('Aufbau')}</th><th class="num">Dk</th><th class="num">Df</th><th>${tl('Glasgewebe')}</th><th>${tl('Harz')}</th></tr></thead>
  <tbody>${body.join('')}</tbody><tfoot><tr><td colspan="4">${tl('Gesamt')}</td><td class="num">${L(total)}</td><td colspan="5" class="small">${doc.pressed ? tl('Prepreg und Kleber gepresst (nach Kupferanteil der Lagen daneben); Kupfer mit Galvanik') : tl('Prepreg und Kleber mit Nenndicke; Kupfer mit Galvanik')}</td></tr></tfoot></table>`,
    };
  }
  // vias, press cycles and the title block: the build-up the tools compute with (the first zone)
  const st = mainState(all);
  const doc = st.doc;
  const rows = effectiveRows(st);
  const cuN = rows.filter((r) => isCopper(r.type)).length;
  const total = tables[0].total;
  const allRows = all.rows;
  const name = (id: string) => {
    const i = allRows.findIndex((r) => r.id === id);
    if (i < 0) return '?';
    return isCopper(allRows[i].type) ? allRows[i].name : `${typeLabel(allRows[i].type)} (#${i + 1})`;
  };
  const ratios = new Map(viaRatios(st).map((x) => [x.via.id, x]));
  const viaRows = doc.vias.map((v) => {
    const r = ratios.get(v.id);
    return (
      `<tr><td>${esc(v.name)}</td><td>${esc(name(v.from))}</td><td>${esc(name(v.to))}</td><td class="num">${dec(fmt(v.drill * 1000, 4))}</td>` +
      `<td>${isMicrovia(v, rows) ? 'Microvia' : tl('gebohrt')}</td><td>${v.protect ? `${esc(v.protect)} <span class="small">${esc(protectLabel(v.protect))}</span>` : ''}</td>` +
      `<td>${v.fill === 'epoxy' ? tl('Epoxid') : v.fill === 'copper' ? tl('Kupfer') : tl('keine')}</td><td>${v.stacked ? tl('ja') : ''}</td><td>${v.capped ? tl('ja') : ''}</td>` +
      `<td class="num">${r ? `${dec(r.ar.toFixed(2))} : 1` : ''}</td></tr>`
    );
  });
  const pressRows = doc.press.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(name(p.from))}</td><td>${esc(name(p.to))}</td></tr>`);
  const impRows = imp.map((r) => {
    const z = r.z === undefined ? `<span class="small">${r.error ? esc(tl('Verknüpfung gestört')) : r.state === 'stale' ? tl('veraltet') : tl('nicht berechnet')}</span>` : `${r.state === 'approx' ? '≈ ' : ''}${dec(fmt(r.z, 4))}`;
    return (
      `<tr><td><b>${esc(r.layer)}</b></td><td>${esc(r.refs)}</td><td>${esc(r.kind)}</td><td class="num">${L(r.w)}</td><td class="num">${r.s ? L(r.s) : ''}</td>` +
      `<td class="num"><b>${dec(fmt(r.target, 4))}</b> ± ${pct(doc.zTol)}</td><td class="num">${z}</td><td>${esc(r.name)}</td></tr>`
    );
  });
  const title = doc.name || tl('Lagenaufbau');
  const tol = doc.targetH > 0 ? doc.targetTol : 10;
  const thick =
    doc.targetH > 0
      ? tl`${dec(String(doc.targetH))} mm ± ${pct(tol)} (berechnet ${dec(total.toFixed(3))} mm)`
      : tl`${dec(total.toFixed(3))} mm ± ${dec((total * tol / 100).toFixed(3))} mm`;
  const block: [string, string][] = [
    [tl('Revision'), esc(doc.rev) || '–'],
    [tl('Bearbeiter'), esc(doc.author) || '–'],
    [tl('Datum'), date.toLocaleDateString(locale())],
    [tl('IPC-6012-Klasse'), doc.ipcClass ? tl`Klasse ${doc.ipcClass}` : '–'],
    [tl('Kupferlagen'), String(cuN)],
    [zones.length ? tl`Enddicke ${zones[0].name}` : tl('Enddicke'), thick],
    ...zones.slice(1).map((z, k): [string, string] => [tl`Dicke ${z.name}`, `${dec(tables[k + 1].total.toFixed(3))} mm`]),
    [tl('Dk/Df bei'), `${dec(String(doc.freq))} GHz`],
  ];
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
<header><div><div class="kicker">${tl('Lagenaufbau')}</div><h1>${esc(title)}</h1></div>
<table class="tb">${block.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table></header>
<img class="drawing" src="${drawing}" alt="${esc(tl('Zeichnung des Lagenaufbaus'))}">
${tables.map((t) => t.html).join('\n')}
<p class="small">${tl`Dk und Df bei ${dec(String(doc.freq))} GHz. Dickentoleranz Core ± ${pct(doc.tolCore)}, Prepreg ± ${pct(doc.tolPrepreg)}.`}</p>
${impRows.length ? `<h2>${tl('Impedanzen')}</h2><table><thead><tr><th>${tl('Lage')}</th><th>${tl('Bezug')}</th><th>${tl('Leitungsart')}</th><th class="num">W [${U}]</th><th class="num">S [${U}]</th><th class="num">${tl('Ziel [Ω]')}</th><th class="num">${tl('Berechnet [Ω]')}</th><th>${tl('Profil')}</th></tr></thead><tbody>${impRows.join('')}</tbody></table><p class="small">${tl('W und S wie im Layout (an der Seite, die das Profil angibt); berechnet mit dem 2D-Feldlöser von Impedance Studio für diesen Aufbau, „≈“ nur geschätzt.')}</p>` : ''}
${viaRows.length ? `<h2>Vias</h2><table><thead><tr><th>Name</th><th>${tl('Von')}</th><th>${tl('Bis')}</th><th class="num">${tl('Bohrung')} [µm]</th><th>${tl('Art')}</th><th>IPC-4761</th><th>${tl('Füllung')}</th><th>${tl('Gestapelt')}</th><th>${tl('Deckel')}</th><th class="num">AR</th></tr></thead><tbody>${viaRows.join('')}</tbody></table>` : ''}
${pressRows.length ? `<h2>${tl('Presszyklen')}</h2><table><thead><tr><th>Name</th><th>${tl('Von')}</th><th>${tl('Bis')}</th></tr></thead><tbody>${pressRows.join('')}</tbody></table>` : ''}
${doc.remarks.trim() ? `<h2>${tl('Bemerkungen')}</h2><div class="remarks">${remarksHTML(doc.remarks)}</div>` : ''}
<p class="note">Impedance Studio · ${esc(DISCLAIMER_SHORT())}</p>
</body></html>`;
}

/** the layer table and the vias as CSV (German Excel: ';' and decimal commas) */
export function layersCSV(st: TabState, unit: LengthUnit, sep = csvSep()): string {
  const U = UNIT_LABEL[unit];
  const num = (mm: number) => dec(fmtLen(mm, unit, 5));
  const q = (v: string) => (v.includes(sep) || /["\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const line = (cells: (string | number)[]) => cells.map((c) => q(String(c))).join(sep);
  const rows = effectiveRows(st);
  const plain = st.rows;
  const zones = zonesOf(st.doc);
  // rigid-flex: which zones have the layer
  const zoneCol = (i: number) => (zones.length ? [zones.filter((z) => inZone(plain[i], z.id)).map((z) => z.name).join(', ')] : []);
  const out: string[] = [];
  out.push(line([tl('Lagenaufbau'), st.doc.name, tl('Revision'), st.doc.rev, tl('Dk/Df bei'), `${dec(String(st.doc.freq))} GHz`]));
  out.push(line(['#', 'Name', tl('Typ'), 'Material', `${tl('Dicke')} [${U}]`, `${tl('Nenndicke')} [${U}]`, `${tl('Folie')} [${U}]`, `${tl('Galvanik')} [${U}]`, `${tl('Kupferanteil')} [%]`, 'Dk', 'Df', tl('Glasgewebe'), tl('Harz'), ...(zones.length ? [tl('Zonen')] : [])]));
  rows.forEach((r, i) => {
    const cu = isCopper(r.type), diel = !cu && r.type !== 'finish';
    out.push(
      line([
        i + 1, cu ? r.name : '', typeLabel(r.type), r.material || (cu ? tl('Kupfer') : ''), num(r.h),
        r.hNom !== undefined ? num(r.hNom) : '', cu ? num(r.h - (r.plating ?? 0)) : '', cu && r.plating ? num(r.plating) : '',
        cu ? dec(String(Math.round(rowFill(plain[i]) * 1000) / 10)) : '', diel ? dec(fmt(r.er, 4)) : '', diel ? dec(fmt(r.tand, 4)) : '',
        hasWeave(r.type) ? r.cloth : '', hasWeave(r.type) ? r.resin : '', ...zoneCol(i),
      ]),
    );
  });
  if (zones.length)
    for (const z of zones) out.push(line([tl`Gesamt ${z.name}`, '', z.flex ? tl('flexibel') : '', '', num(effectiveRows(zoneState(st, z.id)).reduce((a, r) => a + r.h, 0))]));
  else out.push(line([tl('Gesamt'), '', '', '', num(rows.reduce((a, r) => a + r.h, 0))]));
  if (st.doc.vias.length) {
    const ratios = new Map(viaRatios(st).map((x) => [x.via.id, x]));
    const name = (id: string) => rows.find((r) => r.id === id)?.name ?? '?';
    out.push('');
    out.push(line(['Via', tl('Von'), tl('Bis'), `${tl('Bohrung')} [${U}]`, tl('Art'), 'IPC-4761', tl('Füllung'), tl('Gestapelt'), tl('Deckel'), 'AR']));
    for (const v of st.doc.vias) {
      const r = ratios.get(v.id);
      out.push(
        line([
          v.name, name(v.from), name(v.to), num(v.drill), isMicrovia(v, rows) ? 'Microvia' : tl('gebohrt'), v.protect ?? '',
          v.fill === 'epoxy' ? tl('Epoxid') : v.fill === 'copper' ? tl('Kupfer') : tl('keine'), v.stacked ? tl('ja') : '', v.capped ? tl('ja') : '',
          r ? dec(r.ar.toFixed(2)) : '',
        ]),
      );
    }
  }
  return '﻿' + out.join('\r\n') + '\r\n';
}
