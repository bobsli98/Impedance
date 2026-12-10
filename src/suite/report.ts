// The printable report: stackup, impedance table of the traces, via table.
// A standalone HTML document (light, A4 landscape) shown in the project
// dialog and printed from there (or saved as PDF by the browser).

import type { LengthUnit } from '../app/units';
import { fmt, fmtLen, toUnit, UNIT_LABEL } from '../app/units';
import { layerZ, type PartType, type StackPart, type Stackup } from './stackup';
import { etchDelta, effH2, hatchLabel, hasCpw } from '../core/structure';
import { deviation, traceIsDiff, traceName, viaAutoName, xtalkName, type LinkKey } from './project';
import type { ReportModel, TraceRow, ViaRow, XtalkRow, ChannelRow } from './reportData';
import { chainText, channelAutoName, channelLength } from '../channel/resolve';
import { tl, lang, locale } from '../i18n';
import { DISCLAIMER, DISCLAIMER_SHORT } from './disclaimer';
import { REPORT_CSS, esc } from './reportStyle';


const TOPO: Record<string, string> = { microstrip: 'Microstrip', embedded: 'Embedded Microstrip', stripline: 'Stripline', broadside: tl('Broadside-Stripline') };
export const WIDTH_REF: Record<string, string> = { base: tl('breite Seite'), mid: tl('Mitte'), narrow: tl('schmale Seite') };

/** "8 Lagen (4 Ebenen), 1,6 mm, εr 4,2" for a via's quick board */
export function quickBoardText(q: { n: number; er: number; roles: string[] }, H: string): string {
  const planes = q.roles.filter((r) => r === 'plane').length;
  return tl`${q.n} Lagen (${planes === 1 ? tl`${1} Ebene` : tl`${planes} Ebenen`}), ${H}, εr ${fmt(q.er, 3)}`;
}

export interface ReportOptions {
  unit: LengthUnit;
  date: Date;
  /** results still being computed */
  pending: boolean;
  /** the drawing of the layer stack tab and its remarks (browser only; else a simple sketch) */
  stack?: { src: string; width: number; remarks: string };
}

export function reportHTML(m: ReportModel, o: ReportOptions): string {
  const u = o.unit;
  const U = UNIT_LABEL[u];
  const L = (mm: number) => fmtLen(mm, u, 4);
  const title = m.name || tl('Impedanzprofile');
  const date = o.date.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' });

  // ------------------------------------------------------------ traces
  const traceCell = (r: TraceRow, k: LinkKey, text: string) => (r.profile.link && r.profile.overrides.includes(k) ? `${text}<sup>*</sup>` : text);
  const zCell = (z: number | undefined, target: number, err?: string) => {
    if (err) return `<td class="err" colspan="2">${esc(err)}</td>`;
    if (z === undefined) return `<td class="num pending">${o.pending ? '…' : '–'}</td><td></td>`;
    const d = deviation(z, target);
    if (d === null) return `<td class="num"><b>${fmt(z, 4)}</b></td><td></td>`;
    const cls = Math.abs(d) <= 2 ? 'ok' : Math.abs(d) <= 10 ? 'warn' : 'bad';
    return `<td class="num"><b>${fmt(z, 4)}</b></td><td class="num ${cls}">${d >= 0 ? '+' : ''}${fmt(d, 2)} %</td>`;
  };
  const traceRows = m.traces
    .map((r, i) => {
      const p = r.params;
      const diff = traceIsDiff(p);
      const res = r.result;
      const target = diff ? r.profile.targetDiff : r.profile.target;
      const z = res ? (diff ? res.zdiff : res.z0) : undefined;
      const two = p.topology !== 'microstrip';
      const d = p.t > 0 ? etchDelta(p) : 0;
      const wNote = d > 0 ? `<div class="note">${WIDTH_REF[p.widthRef]}, Δ ${L(d)}</div>` : '';
      const sCell =
        p.topology === 'broadside'
          ? tl`${L(p.hs)} / ${fmt(p.ers, 3)}<div class="note">Abstand / εr dazwischen${p.offset ? tl`, Versatz ${L(p.offset)}` : ''}</div>`
          : diff
            ? L(p.s)
            : '';
      const h2Cell = two
        ? `${traceCell(r, 'h2', L(effH2(p)))} / ${traceCell(r, 'er2', fmt(p.er2, 3))}${p.topology === 'stripline' && p.symmetric ? tl('<div class="note">symmetrisch</div>') : p.topology === 'embedded' ? tl('<div class="note">bis Oberfläche</div>') : ''}`
        : p.mask
          ? tl`<span class="note">Lötstopplack εr ${fmt(p.maskEr, 3)}, ${L(p.c2)} auf Leiter</span>`
          : '';
      const hl = hatchLabel(p);
      const hatchNote = hl ? `<div class="note">${hl}, P ${L(p.hatchPitch)} / B ${L(p.hatchBar)}</div>` : '';
      const solid = res?.zSolid !== undefined && hl ? tl`massiv ${fmt(res.zSolid, 4)}` : '';
      const extra = [res && diff ? `Z<sub>odd</sub> ${fmt(res.zodd!, 4)} · Z<sub>cm</sub> ${fmt(res.zcomm!, 4)}` : '', solid].filter(Boolean).join('<br>');
      const eeff = res ? fmt(diff ? res.eeffOdd! : res.eeff, 4) : '';
      return `<tr>
        <td class="num">T${i + 1}</td>
        <td><b>${esc(traceName(r.profile, m.shared))}</b>${r.linkError ? `<div class="note warn">${esc(r.linkError)}</div>` : ''}</td>
        <td>${r.profile.link ? esc(r.layer) : tl('<span class="muted">eigene Werte</span>')}</td>
        <td>${esc(r.refs)}${hatchNote}</td>
        <td>${traceCell(r, 'topology', TOPO[p.topology])}<div class="note">${diff ? tl('differenziell') : 'single-ended'}</div>${
          hasCpw(p)
            ? tl`<div class="note">koplanare Masse: G ${L(p.cpwG)}${p.cpwLeft === 'other' ? tl`, links ${L(p.cpwGL)}` : p.cpwLeft === 'none' ? tl(', nur einseitig') : ''}, W<sub>G</sub> ${L(p.cpwW)}</div>`
            : ''
        }</td>
        <td class="num">${L(p.w)}${wNote}</td>
        <td class="num">${sCell}</td>
        <td class="num">${traceCell(r, 't', L(p.t))}</td>
        <td class="num">${traceCell(r, 'h1', L(p.h1))} / ${traceCell(r, 'er1', fmt(p.er1, 3))}</td>
        <td class="num">${h2Cell}</td>
        <td class="num">${fmt(target, 4)}</td>
        ${zCell(z, target, r.error)}
        <td class="num small">${extra}${extra && eeff ? '<br>' : ''}${eeff ? `ε<sub>eff</sub> ${eeff}` : ''}</td>
      </tr>`;
    })
    .join('');
  const anyOverride = m.traces.some((r) => r.profile.link && r.profile.overrides.length);
  const anyHatch = m.traces.some((r) => hatchLabel(r.params));
  const anyCpw = m.traces.some((r) => hasCpw(r.params));
  const traceTable = m.traces.length
    ? tl`<h2>Leiterbahnen</h2>
      <table class="grid">
        <thead><tr>
          <th>Nr</th><th>Profil</th><th>Lage</th><th>Bezug</th><th>Leitungsart</th>
          <th class="num">W [${U}]</th><th class="num">S [${U}]</th><th class="num">T [${U}]</th>
          <th class="num">H₁ [${U}] / εr₁</th><th class="num">H₂ [${U}] / εr₂</th>
          <th class="num">Ziel [Ω]</th><th class="num">Z [Ω]</th><th class="num">Abw.</th><th class="num">Weitere</th>
        </tr></thead>
        <tbody>${traceRows}</tbody>
      </table>
      <p class="foot">W an der angegebenen Seite des trapezförmigen Leiters, Δ Ätzrückgang je Flanke; H₁ vom Leiter bis zur unteren Bezugsebene, H₂ bis zur oberen (Embedded: bis zur Oberfläche); Broadside: Abstand der beiden Leiter. ${
        anyOverride ? tl('<sup>*</sup> lokal abweichend vom Lagenaufbau. ') : ''
      }Z bei differenziellen Paaren: Z<sub>diff</sub>.${
        anyHatch ? tl(' Gehachte Bezugsflächen (P Raster, B Stegbreite) als 3D-Gitterzelle gerechnet; „massiv“: dieselbe Leitung über massiven Flächen.') : ''
      }${anyCpw ? tl(' Koplanare Masse: Massestreifen der Breite W<sub>G</sub> im Abstand G auf der Leiterlage, auf Massepotential.') : ''}</p>`
    : '';

  // ------------------------------------------------------------ vias
  const viaRows = m.vias
    .map((r: ViaRow, i) => {
      const p = r.params, s = r.stack, res = r.result;
      const nm = (k: number) => s.cu[k]?.name ?? `L${k + 1}`;
      const target = p.diff ? r.profile.targetDiff : r.profile.target;
      const span = p.kind === 'through' ? tl('durchgehend') : `${p.kind === 'micro' ? 'Microvia' : 'Blind/Buried'} ${nm(p.from)}–${nm(p.to)}`;
      const bd = [p.bdTop ? tl('oben') : '', p.bdBot ? tl('unten') : ''].filter(Boolean).join(', ');
      const board = r.profile.mode === 'quick' ? quickBoardText(r.profile.quick, `${L(layerZ(s).H)} ${U}`) : tl('gemeinsamer Lagenaufbau');
      return `<tr>
        <td class="num">V${i + 1}</td>
        <td><b>${esc(r.profile.name || viaAutoName(r, s))}</b><div class="note">${esc(board)}</div></td>
        <td>${esc(nm(p.entry))} → ${esc(nm(p.exit))}<div class="note">${esc(span)}</div></td>
        <td class="mode">${p.diff ? tl`differenziell<div class="note">Pitch ${L(p.pitch)}</div>` : 'single-ended'}</td>
        <td class="num">${L(p.drill)} / ${L(p.pad)} / ${L(p.antipad)}${p.diff ? `<div class="note">${p.antipadShape === 'oval' ? tl('ovales Antipad') : tl('runde Antipads')}</div>` : ''}</td>
        <td class="num">${p.gnd ? `${p.gnd} × ${L(p.gndDist)}` : '–'}</td>
        <td class="num">${res ? L(res.stubLen) : ''}${bd ? tl`<div class="note">rückgebohrt ${bd}</div>` : ''}</td>
        <td class="num">${fmt(target, 4)}</td>
        ${zCell(res?.zvia, target, r.error)}
        <td class="num">${res ? fmt(res.L * 1e12, 4) : ''}</td>
        <td class="num">${res ? fmt(res.C * 1e15, 4) : ''}</td>
        <td class="num">${res ? fmt(res.delay * 1e12, 3) : ''}</td>
        <td class="num">${res && res.stubLen > 0.02 ? fmt(res.fStub, 3) : '–'}</td>
        <td class="num small">${res ? tl`${fmt(res.s21, 3)} / ${fmt(res.s11, 3)} dB<div class="note">bei ${fmt(res.fEval, 3)} GHz</div>` : ''}</td>
      </tr>`;
    })
    .join('');
  const viaTable = m.vias.length
    ? tl`<h2>Vias</h2>
      <table class="grid">
        <thead><tr>
          <th>Nr</th><th>Profil</th><th>Signalpfad</th><th>Modus</th><th class="num">Bohrung / Pad / Antipad Ø [${U}]</th><th class="num">Masse-Vias [${U}]</th>
          <th class="num">Stub [${U}]</th><th class="num">Ziel [Ω]</th><th class="num">Z [Ω]</th><th class="num">Abw.</th>
          <th class="num">L [pH]</th><th class="num">C [fF]</th><th class="num">Laufzeit [ps]</th><th class="num">Stub-Res. [GHz]</th><th class="num">|S21| / |S11|</th>
        </tr></thead>
        <tbody>${viaRows}</tbody>
      </table>
      <p class="foot">Z: Z<sub>via</sub> bzw. Z<sub>diff</sub> des Signalpfads (√(L/C)); L, C und Laufzeit des Signalpfads; Masse-Vias: Anzahl × Abstand Mitte–Mitte.</p>`
    : '';

  // ------------------------------------------------------------ crosstalk
  const pctOf = (v: number) => (v * 100 < 5e-4 ? '0' : fmt(v * 100, 3));
  const METRIC: Record<string, string> = { next: 'NEXT', fext: 'FEXT', max: tl('NEXT und FEXT') };
  const TERM: Record<string, string> = { matched: tl('angepasst'), series: tl('Serienabschluss'), custom: tl('eigene Abschlüsse') };
  const xtalkRows = m.xtalks
    .map((r: XtalkRow, i) => {
      const p = r.params, res = r.result;
      const bs = p.topology === 'broadside';
      const vd = p.vicSame ? p.diff : p.vicDiff;
      const wv = p.vicSame ? p.w : p.wv, sv = p.vicSame ? p.s : p.sv;
      const grp = (d: boolean, w: number, sp: number) => (d ? tl`Paar ${L(w)} / ${L(sp)}` : `Single ${L(w)}`);
      const arr = bs
        ? tl`Nachbarlage, H<sub>s</sub> ${L(p.hs)} (εr ${fmt(p.ers, 3)}), X ${L(p.offset)}`
        : `D ${L(p.gap)}${p.both ? tl(', beidseitig') : ''}${p.guard ? `, Guard ${L(p.wg)}` : ''}`;
      const lim = r.profile.limit;
      const val = (v: number | undefined, mv: boolean) => (v === undefined ? '' : `${pctOf(v)} %${mv ? `<div class="note">${fmt(v * p.swing, 3)} mV</div>` : ''}`);
      const m0 = res ? (r.profile.metric === 'next' ? res.next : r.profile.metric === 'fext' ? res.fext : Math.max(res.next, res.fext)) : undefined;
      const cls = m0 === undefined ? '' : m0 <= (lim / 100) * 0.8 ? 'ok' : m0 <= lim / 100 ? 'warn' : 'bad';
      const resCells = r.error
        ? `<td class="err" colspan="4">${esc(r.error)}</td>`
        : res
          ? `<td class="num"><b>${val(res.next, true)}</b></td><td class="num"><b>${val(res.fext, true)}</b></td><td class="num ${cls}">${m0! <= lim / 100 ? tl('eingehalten') : tl('überschritten')}</td>
             <td class="num small">Z ${fmt(res.zA, 4)} / ${fmt(res.zV, 4)} Ω<div class="note">K<sub>b</sub> ${pctOf(Math.abs(res.kb))} %, t<sub>d</sub> ${fmt(res.td, 4)} ps</div></td>`
          : `<td class="num pending">${o.pending ? '…' : '–'}</td><td></td><td></td><td></td>`;
      return `<tr>
        <td class="num">X${i + 1}</td>
        <td><b>${esc(xtalkName(r.profile, m.shared))}</b>${r.linkError ? `<div class="note warn">${esc(r.linkError)}</div>` : ''}</td>
        <td>${r.layer !== '–' ? esc(r.layer) : tl('<span class="muted">eigene Werte</span>')}<div class="note">${p.topology === 'broadside' ? (r.layerIdx2 !== null ? 'Dual-Stripline (Aggressor → Victim)' : 'Dual-Stripline') : TOPO[p.topology]}</div></td>
        <td class="num">${grp(p.diff, p.w, p.s)}</td>
        <td class="num">${grp(vd, wv, sv)}</td>
        <td>${arr}</td>
        <td class="num">${L(p.h1)} / ${fmt(p.er1, 3)}</td>
        <td class="num">${L(p.len)}<div class="note">t<sub>r</sub> ${fmt(p.rise, 3)} ps, ${TERM[p.term]}</div></td>
        <td class="num">${fmt(lim, 3)} %<div class="note">${METRIC[r.profile.metric]}</div></td>
        ${resCells}
      </tr>`;
    })
    .join('');
  const xtalkTable = m.xtalks.length
    ? tl`<h2>Übersprechen (Crosstalk)</h2>
      <table class="grid">
        <thead><tr>
          <th>Nr</th><th>Profil</th><th>Lage</th><th class="num">Aggressor W / S [${U}]</th><th class="num">Victim W / S [${U}]</th><th>Anordnung [${U}]</th>
          <th class="num">H₁ [${U}] / εr₁</th><th class="num">Länge [${U}]</th><th class="num">Grenzwert</th>
          <th class="num">NEXT</th><th class="num">FEXT</th><th class="num">Bewertung</th><th class="num">Weitere</th>
        </tr></thead>
        <tbody>${xtalkRows}</tbody>
      </table>
      <p class="foot">NEXT/FEXT: Spitzenwert der Victim-Spannung am nahen bzw. fernen Ende, bezogen auf den Aggressor-Sprung (mV beim eingestellten Signalhub), verlustfreies Mehrleitermodell; D Abstand Kante–Kante, X seitlicher Versatz zwischen den Lagen; Z: Aggressor / Victim (Paare differenziell).</p>`
    : '';

  // ------------------------------------------------------------ channels
  const chRows = m.channels
    .map((r: ChannelRow, i) => {
      const p = r.params, res = r.result;
      const zref = p.diff ? p.zRefDiff : p.zRef;
      const warn = r.items.filter((x) => x.warn).map((x) => `${x.kindLabel} ${r.items.indexOf(x) + 1}: ${x.warn}`);
      const eyeCls = res ? (res.eyeH >= 0.5 ? 'ok' : res.eyeH >= 0.2 ? 'warn' : 'bad') : '';
      const resCells = r.error
        ? `<td class="err" colspan="5">${esc(r.error)}</td>`
        : res
          ? tl`<td class="num">${fmt(res.delay, 4)}</td><td class="num">${fmt(res.zmin, 3)} – ${fmt(res.zmax, 3)}</td>
             <td class="num"><b>${fmt(res.il, 3)}</b> / ${fmt(res.rl, 3)}<div class="note">bei ${fmt(res.fN, 3)} GHz</div></td>
             <td class="num ${eyeCls}"><b>${fmt(res.eyeH * 100, 3)} %</b><div class="note">${fmt(res.ui ? (res.eyeW / res.ui) * 100 : 0, 3)} % UI</div>${
               res.eyeHX !== undefined ? tl`<div class="note ${res.eyeHX >= 0.5 ? '' : res.eyeHX >= 0.2 ? 'warn' : 'bad'}">mit Übersprechen ${fmt(res.eyeHX * 100, 3)} %</div>` : ''
             }</td>`
          : `<td class="num pending">${o.pending ? '…' : '–'}</td><td></td><td></td><td></td>`;
      return tl`<tr>
        <td class="num">K${i + 1}</td>
        <td><b>${esc(r.profile.name || channelAutoName(p, r.items))}</b>${warn.map((w) => `<div class="note warn">${esc(w)}</div>`).join('')}</td>
        <td class="chain">${esc(chainText(r.items, p.diff, (mm) => `${L(mm)} ${U}`))}<div class="note">${p.cond ? tl`Leiterverluste: σ ${fmt(p.sigma, 3)} MS/m, R<sub>q</sub> ${fmt(p.rq, 2)} µm` : tl('ohne Leiterverluste')} · εr/tan δ bei ${fmt(p.fRef, 3)} GHz (kausal)</div>${r.items
          .map((it, k) => (it.el.kind === 'trace' && it.el.xt && it.xt && it.input?.kind === 'trace' && it.input.xt ? tl`<div class="note">Aggressor an ${k + 1}: ${esc(it.xt.label)}, ${L(it.input.xt.len)} ${U}, ${it.el.xt.dir === 'fext' ? tl('gleiche Richtung') : tl('Gegenrichtung')}</div>` : ''))
          .join('')}</td>
        <td class="num">${fmt(zref, 4)} Ω<div class="note">${p.diff ? tl('differenziell') : 'single-ended'}</div></td>
        <td class="num">${L(channelLength(p))}<div class="note">${fmt(p.rate, 4)} Gbit/s, t<sub>r</sub> ${fmt(p.rise, 3)} ps</div></td>
        ${resCells}
      </tr>`;
    })
    .join('');
  const chTable = m.channels.length
    ? tl`<h2>Kanäle</h2>
      <table class="grid">
        <thead><tr>
          <th>Nr</th><th>Profil</th><th>Kette</th><th class="num">Ports</th><th class="num">Länge [${U}]</th>
          <th class="num">Laufzeit [ps]</th><th class="num">Z (TDR) [Ω]</th><th class="num">|S21| / |S11| [dB]</th><th class="num">Augenöffnung</th>
        </tr></thead>
        <tbody>${chRows}</tbody>
      </table>
      <p class="foot">Kaskade der Leiterbahn- und Via-Profile; Leiterbahnen mit dielektrischen Verlusten (tan δ der Lagen, gewichtet mit dem Anteil der Feldenergie, Luft verlustfrei; kausales Djordjevic-Sarkar-Modell um die Bezugsfrequenz) und Leiterverlusten (Skin-Effekt aus dem Feldlöser, Rauheit nach Groiss), soweit eingeschaltet. Z (TDR): kleinste und größte Impedanz entlang des Kanals bei der eingestellten Anstiegszeit. S-Parameter bei der Nyquist-Frequenz (halbe Datenrate), Paare als Sdd. Augenöffnung: vertikal bezogen auf den Signalhub (PRBS7, NRZ), darunter die horizontale Öffnung und, mit Aggressoren, die Höhe nach ihrem Übersprechen im ungünstigsten Fall (Bitfolge und Phase, ungedämpft bis zum Empfänger).</p>`
    : '';

  // ------------------------------------------------------------ stackup
  const pic = o.stack;
  const stackSec = !m.sharedUsed
    ? ''
    : pic
      ? `<h2>${tl('Lagenaufbau')}</h2><img class="stk-img" src="${pic.src}" style="width:${pic.width}px" alt="${esc(tl('Zeichnung des Lagenaufbaus'))}">${stackTable(m.shared, m.traces, m.vias, m.xtalks, u)}${
          pic.remarks ? `<div class="stk-remarks"><h3>${tl('Bemerkungen')}</h3>${pic.remarks}</div>` : ''
        }`
      : tl`<h2>Lagenaufbau</h2><div class="stack">${stackSVG(m.shared, m.traces, m.xtalks)}${stackTable(m.shared, m.traces, m.vias, m.xtalks, u)}</div>`;

  const empty = !m.traces.length && !m.vias.length && !m.xtalks.length && !m.channels.length ? tl('<p>Noch keine Profile.</p>') : '';
  const nOf = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const counts = [
    nOf(m.traces.length, tl`${m.traces.length} Leiterbahn`, tl`${m.traces.length} Leiterbahnen`),
    nOf(m.vias.length, tl`${m.vias.length} Via`, tl`${m.vias.length} Vias`),
    m.xtalks.length ? nOf(m.xtalks.length, tl`${m.xtalks.length} Crosstalk-Profil`, tl`${m.xtalks.length} Crosstalk-Profile`) : '',
    m.channels.length ? nOf(m.channels.length, tl`${m.channels.length} Kanal`, tl`${m.channels.length} Kanäle`) : '',
  ].filter(Boolean);
  const method =
    tl('Leiterbahnen: 2D-Feldlöser (quasi-TEM, finite Elemente, Richardson-extrapoliert). Vias: rotationssymmetrischer Feldlöser mit 2D-Randelement-Schnitten, quasistatisch.') +
    (m.xtalks.length ? tl(' Crosstalk: derselbe 2D-Feldlöser für alle Leiter, verlustfreies Mehrleitermodell (Modalzerlegung, Zeitbereich nach dem Charakteristikenverfahren).') : '') +
    (m.channels.length ? tl(' Kanäle: Kettenschaltung der Zweitore, Zeitbereich per FFT einer Gauß-Flanke.') : '');
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${REPORT_CSS}</style></head><body>
    <header><div><h1>${esc(title)}</h1><div class="meta">${m.name ? tl('Impedanzprofile · ') : ''}${counts.join(', ')} · ${tl`Längen in ${U}`}</div></div><div class="meta right">Impedance Studio<br>${date}</div></header>
    <div class="disclaimer">${esc(DISCLAIMER_SHORT())}</div>
    ${empty}${stackSec}${traceTable}${viaTable}${xtalkTable}${chTable}
    <p class="method">${method}</p>
    <p class="disclaimer-full"><b>${tl('Haftungsausschluss')}:</b> ${esc(DISCLAIMER())}</p>
  </body></html>`;
}

function stackTable(s: Stackup, traces: TraceRow[], vias: ViaRow[], xtalks: XtalkRow[], u: LengthUnit): string {
  const U = UNIT_LABEL[u];
  // traces on the layer, vias of the shared stackup entering or leaving there
  const users = (i: number) =>
    [
      ...traces.map((t, k) => (t.layerIdx === i || t.layerIdx2 === i ? `T${k + 1}` : '')),
      ...vias.map((v, k) => (v.profile.mode === 'shared' && (v.params.entry === i || v.params.exit === i) ? `V${k + 1}` : '')),
      ...xtalks.map((x, k) => (x.layerIdx === i || x.layerIdx2 === i ? `X${k + 1}` : '')),
    ]
      .filter(Boolean)
      .join(', ');
  const rows: string[] = [];
  const kind = (p: StackPart) => esc(partLabel(p.type) + (p.material ? ` · ${p.material}` : ''));
  const partRow = (p: StackPart, cls: string) =>
    `<tr class="${cls}"><td></td><td>${kind(p)}</td><td class="num">${fmtLen(p.h, u, 4)}</td><td class="num">${p.type === 'finish' ? '' : fmt(p.er, 3)}</td><td class="num">${p.type === 'finish' ? '' : fmt(p.tand, 3)}</td><td></td></tr>`;
  const top = s.doc?.top ?? [], bot = s.doc?.bot ?? [];
  for (const p of top) rows.push(partRow(p, 'outer'));
  s.cu.forEach((c, i) => {
    const cm = c.material ? ` · ${esc(c.material)}` : '';
    rows.push(`<tr class="cu ${c.role}"><td><b>${esc(c.name)}</b></td><td>${c.role === 'plane' ? tl('Ebene') : 'Signal'}${cm}</td><td class="num">${fmtLen(c.t, u, 3)}</td><td></td><td></td><td>${users(i)}</td></tr>`);
    const d = s.diel[i];
    if (!d) return;
    const parts = d.parts ?? [];
    if (parts.length > 1) {
      // the sheets as built
      for (const p of parts) rows.push(partRow(p, 'diel'));
    } else {
      const m = parts[0]?.material ? ` · ${esc(parts[0].material)}` : '';
      const label = parts[0] ? partLabel(parts[0].type) : d.type === 'core' ? 'Core' : 'Prepreg';
      rows.push(`<tr class="diel"><td></td><td>${esc(label)}${m}</td><td class="num">${fmtLen(d.h, u, 4)}</td><td class="num">${fmt(d.er, 3)}</td><td class="num">${fmt(d.tand, 3)}</td><td></td></tr>`);
    }
  });
  for (const p of bot) rows.push(partRow(p, 'outer'));
  const H = layerZ(s).H;
  const outer = [...top, ...bot].reduce((a, p) => a + p.h, 0);
  const foot = outer
    ? tl`<tr><td colspan="2">Kupfer und Isolation</td><td class="num"><b>${fmt(toUnit(H, u), 4)}</b></td><td colspan="3"></td></tr><tr><td colspan="2">Gesamt mit Außenlagen</td><td class="num"><b>${fmt(toUnit(H + outer, u), 4)}</b></td><td colspan="3"></td></tr>`
    : tl`<tr><td colspan="2">Gesamt</td><td class="num"><b>${fmt(toUnit(H, u), 4)}</b></td><td colspan="3"></td></tr>`;
  return tl`<table class="grid stk"><thead><tr><th>Lage</th><th>Art</th><th class="num">Dicke [${U}]</th><th class="num">εr</th><th class="num">tan δ</th><th>Profile</th></tr></thead><tbody>${rows.join('')}</tbody>
    <tfoot>${foot}</tfoot></table>`;
}

const partLabel = (t: PartType): string =>
  ({ prepreg: 'Prepreg', core: 'Core', polyimide: tl('Polyimid'), adhesive: tl('Kleber'), mask: tl('Lötstopplack'), finish: tl('Oberfläche') })[t];

function stackSVG(s: Stackup, traces: TraceRow[], xtalks: XtalkRow[]): string {
  const W = 230, x0 = 58, w = 150;
  const H = layerZ(s).H;
  const cuH = 6;
  const avail = Math.max(160, Math.min(320, 26 * s.cu.length));
  const dh = s.diel.map((d) => Math.max(9, (d.h / H) * avail));
  let y = 8;
  const parts: string[] = [];
  s.cu.forEach((c, i) => {
    const on = (r: { layerIdx: number | null; layerIdx2: number | null }) => r.layerIdx === i || r.layerIdx2 === i;
    const used = traces.some(on) || xtalks.some(on);
    if (c.role === 'plane') parts.push(`<rect x="${x0}" y="${y}" width="${w}" height="${cuH}" fill="#c27a3a"/>`);
    else
      for (const [a, b] of [[0.06, 0.2], [0.34, 0.5], [0.62, 0.72], [0.82, 0.95]])
        parts.push(`<rect x="${x0 + a * w}" y="${y}" width="${(b - a) * w}" height="${cuH}" fill="${used ? '#0e7490' : '#c27a3a'}"/>`);
    parts.push(`<text x="${x0 - 8}" y="${y + cuH - 0.5}" text-anchor="end" class="${used ? 'b' : ''}">${esc(c.name)}</text>`);
    y += cuH;
    if (i < s.diel.length) {
      const d = s.diel[i];
      parts.push(`<rect x="${x0}" y="${y}" width="${w}" height="${dh[i]}" fill="${d.type === 'core' ? '#b7cfa6' : '#dde9cf'}"/>`);
      y += dh[i];
    }
  });
  return `<svg class="stk-svg" viewBox="0 0 ${W} ${y + 8}" width="${W}" height="${y + 8}">${parts.join('')}</svg>`;
}
