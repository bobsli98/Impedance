// What the layout check found, for others: a CSV of the findings and nets for
// spreadsheets, and a printable report (A4 landscape, light) in the style of
// the suite's report.

import { tl, lang, locale, dec, csvSep } from '../i18n';
import { fmt, fmtLen, toUnit, UNIT_LABEL } from '../app/units';
import { layerZ, type Stackup } from '../suite/stackup';
import { DISCLAIMER, DISCLAIMER_SHORT } from '../suite/disclaimer';
import { REPORT_CSS, esc } from '../suite/reportStyle';
import { ISSUE_ORDER, SEVERITY, type Evaluation, type Issue, type NetSummary, type Targets } from './evaluate';
import { KIND_LABEL, issueText, type Names } from './texts';
import type { BoardData } from './load';

export interface ExportInput {
  data: BoardData;
  ev: Evaluation;
  stack: Stackup;
  targets: Targets;
  nm: Names;
  /** where the impedances come from (formulas, field solver: how far) */
  source: string;
  date: Date;
}

/** a delay difference in ps with its sign; none below 0.05 ps */
export const signedPs = (t: number): string => (Math.abs(t) < 0.05 ? '0' : `${t < 0 ? '−' : '+'}${fmt(Math.abs(t), 2)}`);

const SEV_LABEL = () => [tl('hoch'), tl('mittel'), tl('gering')];

/** the nets as the list shows them: most findings first, then the farthest from the target */
export function sortedNets(ev: Evaluation, tg: Targets): NetSummary[] {
  const dev = (s: NetSummary) => {
    const d = Math.abs(s.zMed / (s.diff ? tg.zdiff : tg.zse) - 1);
    return isFinite(d) ? d : 9;
  };
  return [...ev.nets].sort((a, b) => b.issues - a.issues || dev(b) - dev(a));
}

/** the targets and assumptions, as label/value pairs */
function settings(x: ExportInput): [string, string][] {
  const { targets: t, nm } = x;
  const U = UNIT_LABEL[nm.unit];
  return [
    ['Single-ended', `${fmt(t.zse, 4)} Ω`],
    [tl('Differenziell'), `${fmt(t.zdiff, 4)} Ω`],
    [tl('Toleranz'), `± ${fmt(t.tol * 100, 3)} %`],
    [tl('Ab Länge'), `${fmtLen(t.minLen, nm.unit, 3)} ${U}`],
    [tl('Anstiegszeit'), t.tr > 0 ? `${fmt(t.tr, 4)} ps` : tl('aus')],
    [tl('Skew bis'), t.skew > 0 ? `${fmt(t.skew, 4)} ps` : tl('aus')],
    [tl('Flankenätzung Δ'), t.etch > 0 ? `${fmtLen(t.etch, nm.unit, 3)} ${U}` : tl('rechteckig')],
    [tl('Lötstopplack'), t.mask > 0 ? `${fmtLen(t.mask, nm.unit, 3)} / ${fmtLen(t.maskTr, nm.unit, 3)} ${U}, εr ${fmt(t.maskEr, 3)}` : tl('ohne')],
    [tl('Impedanz'), x.source],
  ];
}

// ---------------------------------------------------------------- CSV
const num = (v: number | undefined, digits = 4) => (v === undefined || !isFinite(v) ? '' : dec(String(Number(v.toPrecision(digits)))));
const cell = (raw: string, sep: string) => {
  // text that a spreadsheet would run as a formula stays text
  const s = /^[=+@\t\r]/.test(raw) || (raw.startsWith('-') && !/^-[\d.,]+$/.test(raw)) ? "'" + raw : raw;
  return s.includes(sep) || /["\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** findings and nets as CSV (German: semicolons and decimal commas, English: commas and points; UTF-8 with BOM) */
export function boardCSV(x: ExportInput): string {
  const { data: d, ev, nm } = x;
  const U = UNIT_LABEL[nm.unit];
  const len = (mm: number) => num(toUnit(mm, nm.unit), 5);
  const sev = SEV_LABEL();
  const rows: string[][] = [];
  rows.push([tl('Layout-Check'), d.name], [tl('Erzeugt von'), d.software], [tl('Datum'), x.date.toISOString().slice(0, 10)]);
  for (const [k, v] of settings(x)) rows.push([k, v]);
  rows.push([]);
  rows.push([tl('Befunde')]);
  rows.push([
    tl('Nr'), tl('Art'), tl('Schwere'), tl('Netz'), tl('Lage'), tl('Beschreibung'), tl`Länge [${U}]`, `X [${U}]`, `Y [${U}]`, 'Z [Ω]', tl('Z des Netzes [Ω]'), tl('Reflexion [%]'), tl('Skew [ps]'),
    tl('Bezugslage'), tl('Bezugsnetz'), tl('Nur Einzelleitung'),
  ]);
  ev.issues.forEach((is, i) =>
    rows.push([
      String(i + 1), KIND_LABEL[is.kind], sev[SEVERITY[is.kind]], nm.net(is.net), nm.layer(is.layer), issueText(is, nm), len(is.len), len(is.x), len(is.y),
      num(is.z), num(is.zNet), is.refl !== undefined ? num(is.refl * 100, 3) : '', is.dt !== undefined ? num(is.dt, 3) : '',
      is.refLayer >= 0 ? nm.layer(is.refLayer) : '', is.refNet >= 0 ? nm.net(is.refNet) : '', is.minor ? tl('ja') : '',
    ]),
  );
  rows.push([]);
  rows.push([tl('Netze')]);
  rows.push([tl('Netz'), tl('Partner'), tl('Modus'), tl('Ziel [Ω]'), tl('Z Median [Ω]'), tl('Z min [Ω]'), tl('Z max [Ω]'), tl('Abweichung [%]'), tl`Länge [${U}]`, tl('Laufzeit [ps]'), tl('Skew [ps]'), tl('Befunde'), tl('Lagen')]);
  for (const s of sortedNets(ev, x.targets)) {
    const tz = s.diff ? x.targets.zdiff : x.targets.zse;
    rows.push([
      nm.net(s.net), s.diff ? nm.net(d.partner[s.net]) : '', s.diff ? tl('differenziell') : 'single-ended', num(tz), num(s.zMed), num(s.zMin), num(s.zMax), num((s.zMed / tz - 1) * 100, 3),
      len(s.path), num(s.delay, 5), num(s.skew, 3), String(s.issues), s.layers.map((l) => nm.layer(l)).join(' '),
    ]);
  }
  rows.push([], [DISCLAIMER_SHORT()]);
  const sep = csvSep();
  return '﻿' + rows.map((r) => r.map((c) => cell(c, sep)).join(sep)).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- report
/** rows of a table beyond this are left to the CSV */
const REPORT_MAX = 400;

export function boardReportHTML(x: ExportInput): string {
  const { data: d, ev, nm, stack } = x;
  const U = UNIT_LABEL[nm.unit];
  const L = (mm: number, digits = 3) => `${fmtLen(mm, nm.unit, digits)} ${U}`;
  const ohm = (z: number) => (isFinite(z) ? fmt(z, 4) : '–');
  const date = x.date.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
  const title = tl`Layout-Check: ${d.name}`;
  const pairs = [...d.partner].filter((p, i) => p > i).length;
  const sev = SEV_LABEL();

  // targets and the stackup side by side
  const set = settings(x)
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`)
    .join('');
  const lz = layerZ(stack);
  const stk = stack.cu
    .map((c, i) => {
      const dl = stack.diel[i];
      return (
        `<tr class="cu ${c.role}"><td><b>${esc(c.name)}</b></td><td>${c.role === 'plane' ? tl('Ebene') : 'Signal'}</td><td class="num">${fmtLen(c.t, nm.unit, 3)}</td><td></td></tr>` +
        (dl ? `<tr class="diel"><td></td><td>${dl.type === 'core' ? 'Core' : 'Prepreg'}</td><td class="num">${fmtLen(dl.h, nm.unit, 4)}</td><td class="num">${fmt(dl.er, 3)}</td></tr>` : '')
      );
    })
    .join('');
  const head = `<div class="stack">
    <table class="grid kv"><thead><tr><th colspan="2">${tl('Ziel und Annahmen')}</th></tr></thead><tbody>${set}</tbody></table>
    <table class="grid stk"><thead><tr><th>${tl('Lage')}</th><th>${tl('Art')}</th><th class="num">${tl`Dicke [${U}]`}</th><th class="num">εr</th></tr></thead><tbody>${stk}</tbody>
      <tfoot><tr><td colspan="2">${tl('Gesamt')}</td><td class="num"><b>${fmt(toUnit(lz.H, nm.unit), 4)}</b></td><td></td></tr></tfoot></table>
  </div>`;

  // how many of each kind, on pairs and in all
  const listed = ev.issues.filter((is) => !is.minor);
  const count = (k: Issue['kind'], all: boolean) => (all ? ev.issues : listed).filter((is) => is.kind === k).length;
  const kindRows = ISSUE_ORDER.filter((k) => count(k, true))
    .map((k) => `<tr><td>${esc(KIND_LABEL[k])}</td><td>${sev[SEVERITY[k]]}</td><td class="num"><b>${count(k, false)}</b></td><td class="num">${count(k, true) - count(k, false) || ''}</td></tr>`)
    .join('');
  const summary = kindRows
    ? `<h2>${tl('Übersicht')}</h2><table class="grid count"><thead><tr><th>${tl('Art')}</th><th>${tl('Schwere')}</th><th class="num">${tl('Befunde')}</th><th class="num">${tl('dazu auf Einzelleitungen')}</th></tr></thead><tbody>${kindRows}</tbody></table>
      <p class="foot">${tl('Pads, Vias und Abzweige auf Einzelleitungen (an fast jedem Pin einer) stehen nur in der Zahl und in der CSV.')}</p>`
    : `<p>${tl('Keine Befunde: alle Leiterbahnen haben durchgehend eine Referenz und springen nicht in der Impedanz.')}</p>`;

  const issueRows = listed
    .slice(0, REPORT_MAX)
    .map(
      (is, i) =>
        `<tr><td class="num">${i + 1}</td><td class="sev${SEVERITY[is.kind]}">${esc(KIND_LABEL[is.kind])}</td><td><b>${esc(nm.net(is.net))}</b></td><td>${esc(nm.layer(is.layer))}</td><td>${esc(issueText(is, nm))}</td><td class="num">${fmtLen(is.x, nm.unit, 4)}, ${fmtLen(is.y, nm.unit, 4)}</td></tr>`,
    )
    .join('');
  const issues = listed.length
    ? `<h2>${tl('Befunde')}</h2><table class="grid"><thead><tr><th class="num">${tl('Nr')}</th><th>${tl('Art')}</th><th>${tl('Netz')}</th><th>${tl('Lage')}</th><th>${tl('Beschreibung')}</th><th class="num">${tl`Ort X, Y [${U}]`}</th></tr></thead><tbody>${issueRows}</tbody></table>
      ${listed.length > REPORT_MAX ? `<p class="foot">${tl`… und ${listed.length - REPORT_MAX} weitere, alle in der CSV.`}</p>` : ''}`
    : '';

  const nets = sortedNets(ev, x.targets);
  const netRows = nets
    .slice(0, REPORT_MAX)
    .map((s) => {
      const tz = s.diff ? x.targets.zdiff : x.targets.zse;
      const dv = (s.zMed / tz - 1) * 100;
      const cls = !isFinite(dv) ? '' : Math.abs(dv) <= x.targets.tol * 50 ? 'ok' : Math.abs(dv) <= x.targets.tol * 100 ? 'warn' : 'bad';
      const skew = isFinite(s.skew) ? signedPs(s.skew) : '';
      const skewCls = isFinite(s.skew) && x.targets.skew > 0 && Math.abs(s.skew) > x.targets.skew ? 'bad' : '';
      return `<tr><td><b>${esc(nm.net(s.net))}</b>${s.diff ? ` <span class="muted">⇄ ${esc(nm.net(d.partner[s.net]))}</span>` : ''}</td><td class="num">${fmt(tz, 4)}</td><td class="num"><b>${ohm(s.zMed)}</b></td>
        <td class="num">${isFinite(s.zMin) ? `${fmt(s.zMin, 3)}–${fmt(s.zMax, 3)}` : '–'}</td><td class="num ${cls}">${isFinite(dv) ? `${dv >= 0 ? '+' : ''}${fmt(dv, 2)} %` : '–'}</td>
        <td class="num">${L(s.path, 4)}</td><td class="num">${fmt(s.delay, 4)}</td><td class="num ${skewCls}">${skew}</td><td class="num">${s.issues || ''}</td><td class="small">${esc(s.layers.map((l) => nm.layer(l)).join(', '))}</td></tr>`;
    })
    .join('');
  const netTable = `<h2>${tl('Netze')}</h2><table class="grid"><thead><tr><th>${tl('Netz')}</th><th class="num">${tl('Ziel [Ω]')}</th><th class="num">${tl('Z Median [Ω]')}</th><th class="num">${tl('Bereich [Ω]')}</th><th class="num">${tl('Abweichung')}</th>
      <th class="num">${tl('Länge')}</th><th class="num">${tl('Laufzeit [ps]')}</th><th class="num">${tl('Skew [ps]')}</th><th class="num">${tl('Befunde')}</th><th>${tl('Lagen')}</th></tr></thead><tbody>${netRows}</tbody></table>
    ${nets.length > REPORT_MAX ? `<p class="foot">${tl`… und ${nets.length - REPORT_MAX} weitere, alle in der CSV.`}</p>` : ''}`;

  const method = tl(
    'Impedanz je Querschnitt aus geschlossenen Formeln (Microstrip nach Hammerstad–Jensen, überdeckte Microstrip, unsymmetrische Stripline, gekoppelte Paare) mit Trapez und Lötstopplack, mit dem 2D-Feldlöser nachgerechnet, soweit eingeschaltet. Referenzen aus einem Raster der Kupferlagen. Kurze Diskontinuitäten nach ihrer Reflexion bei der Anstiegszeit, Laufzeit aus εeff, Rückstrom am Via nach Abstandsregeln. Einzelheiten in der Methodenbeschreibung von Impedance Studio.',
  );
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${REPORT_CSS}${CSS}</style></head><body>
    <header><div><h1>${esc(title)}</h1><div class="meta">${esc(d.software || '–')} · ${tl`${d.layers.length} Kupferlagen`} · ${tl`${ev.nets.length} Signalnetze`}${pairs ? tl` · ${pairs} Paare` : ''} · ${tl`Längen in ${U}`}</div></div><div class="meta right">Impedance Studio<br>${date}</div></header>
    <div class="disclaimer">${esc(DISCLAIMER_SHORT())}</div>
    ${head}${summary}${issues}${netTable}
    <p class="method">${esc(method)}</p>
    <p class="disclaimer-full"><b>${tl('Haftungsausschluss')}:</b> ${esc(DISCLAIMER())}</p>
  </body></html>`;
}

const CSS = `
table.kv { width: auto; min-width: 300px; }
table.kv td { padding: 2px 6px; }
table.count { width: auto; min-width: 420px; }
td.sev0 { color: #b91c1c; font-weight: 600; white-space: nowrap; }
td.sev1 { color: #b45309; font-weight: 600; white-space: nowrap; }
td.sev2 { color: #475569; white-space: nowrap; }
`;
