import type { ViaStore, ViaBottomTab } from '../store';
import type { ViaResult } from '../types';
import { sweep, tdr, sParams, dB, viaABCD } from '../line';
import { touchstone, abcdToS, pairToSingle, freqGrid } from '../../suite/touchstone';
import { LineChart, type Series } from '../../ui/chart';
import { fmt } from '../../app/units';
import { el, segmented, download, icon } from '../../ui/dom';
import { tl } from '../../i18n';

const METHOD_HTML = tl`
<div class="method-grid">
  <div>
    <h4>Modell</h4>
    <p>Ein Via wird als kurze, entlang der Bohrung veränderliche Leitung beschrieben. Für jede
    Scheibe entlang z gibt es eine Kapazität C und eine Induktivität L. Zwischen den
    Anschlusslagen bilden sie den Signalpfad, darüber und darunter hängen offene Stubs.</p>
    <ul>
      <li><b>Kapazität:</b> rotationssymmetrischer FEM-Feldlöser in der r–z-Ebene
      (lineare Dreiecke, Gewicht 2πr, gestaffeltes Netz an allen Kanten, IC-PCG).
      Er erfasst Pads, Antipads, Ebenen, Rückbohrung und jede Lage mit eigenem εr.
      Die Ladung je Scheibe ergibt C(z).</li>
      <li><b>Induktivität:</b> Der Strom fließt auf der Hülse, das Magnetfeld ist H = I/2πr bis
      zum nächsten Rückleiter. Das ist zwischen den Ebenen der Masse-Via-Ring und in einer
      Ebene der Rand des Antipads. Daraus folgt L(z) = μ₀/2π · ln(r_außen/r_innen).</li>
      <li><b>Masse-Vias, Paare, ovale Antipads:</b> 2D-Randelement-Schnitte, einmal zwischen
      den Ebenen und einmal durch eine Ebene. Sie bestimmen je Mode die
      Ersatzradien des koaxialen Rückleiters und des Antipads, die im r–z-Modell dieselbe
      Kapazität je Länge ergeben. Bei einem Via mit rundem Antipad ist das exakt; bei Paaren
      und diskreten Masse-Vias ist es ein Ersatzmodell.</li>
      <li><b>Feldbild:</b> eigene 3D-Lösung (quasistatisch, finite Integration auf einem
      gestuften Gitter, MIC-PCG) mit allem, was das Ersatzmodell nicht hat: den
      Leiterbahnen an Eingang und Ausgang (Breite W, sie laufen in entgegengesetzte
      Richtungen zwischen den Masse-Vias hindurch), jedem Masse-Via einzeln, runden oder
      ovalen Antipads und der Rückbohrung. Die Seitenansicht ist der Schnitt längs der
      Leiterbahnen, die Draufsicht ein Schnitt auf der gewählten Lage. Das Bild dient dem
      Verständnis; die Kennwerte kommen aus dem Leitungsmodell von Pad zu Pad.</li>
    </ul>
  </div>
  <div>
    <h4>Ergebnisse</h4>
    <ul>
      <li><b>Z_via</b> = √(L/C) des Signalpfads, <b>Laufzeit</b> = Σ√(L·C) der Scheiben.
      Paare: Z_diff = 2·Z_odd, Z_cm = Z_even/2.</li>
      <li><b>Z-Profil:</b> lokale Impedanz √(L/C) jeder Scheibe. Pads und Ebenen senken sie;
      das TDR glättet sie mit der Anstiegszeit.</li>
      <li><b>Frequenzgang:</b> Jede Scheibe ist ein kurzes Leitungsstück mit dem tan δ ihrer
      Lage, die Stubs sind offene Leitungen. S-Parameter beziehen sich auf die eingestellte
      Port-Impedanz; Paare zeigen die Gegentaktparameter Sdd.</li>
      <li><b>TDR:</b> Sprungantwort aus S11 (Gauß-Flanke, 10–90 %) per FFT, mit
      Z = Z_ref·(1+ρ)/(1−ρ).</li>
      <li><b>Stub-Resonanz:</b> der Einbruch von S21 durch den längeren Stub, aus dem Leitungsmodell.
      Er liegt unter der λ/4-Abschätzung f = 1/(4·τ_Stub), weil Pads und Antipads den Stub
      kapazitiv belasten. Rückbohren verkürzt den Stub.</li>
    </ul>
    <h4>Grenzen</h4>
    <p>Das Modell ist quasistatisch. Es gilt, solange die Ebenenabstände klein gegen die
    Wellenlänge sind. Resonanzen der Ebenenpaare und Abstrahlung bildet es nicht ab; die
    Leiterbahnanschlüsse gehen nur ins Feldbild ein, nicht in die Kennwerte. Bei nur einem oder zwei Masse-Vias und bei
    gestaffelten Microvias ist es eine Näherung. Gestapelte Microvias werden als eine Hülse
    mit Pads auf jeder Lage gerechnet.</p>
  </div>
</div>`;

export class ViaBottom {
  readonly root: HTMLElement;
  private tabSeg: { root: HTMLElement; sync: () => void };
  private pages: Record<ViaBottomTab, HTMLElement>;
  private sChart = new LineChart();
  private tChart = new LineChart();
  private res: ViaResult | null = null;
  private sNote = el('span', { class: 'hint' });
  private tNote = el('span', { class: 'hint' });

  constructor(private store: ViaStore) {
    this.tabSeg = segmented<ViaBottomTab>(
      [
        { value: 'sparam', label: tl('Frequenzgang') },
        { value: 'tdr', label: 'TDR' },
        { value: 'method', label: tl('Methode') },
      ],
      () => store.ui.bottomTab,
      (v) => store.setUI({ bottomTab: v }),
      'tabs',
    );
    const csv = el('button', { type: 'button', class: 'btn ghost', title: tl('S-Parameter als CSV') }, [icon('download'), 'CSV']);
    csv.addEventListener('click', () => this.exportCSV());
    const ts = el('button', { type: 'button', class: 'btn ghost', title: tl('S-Parameter als Touchstone-Datei für Schaltungssimulatoren (.s2p, Paar: .s4p)') }, [icon('download'), 'Touchstone']);
    ts.addEventListener('click', () => this.exportTouchstone());
    this.pages = {
      sparam: el('div', { class: 'page' }, [el('div', { class: 'toolbar-row' }, [this.sNote, el('div', { class: 'tb-spacer' }), ts, csv]), this.sChart.root]),
      tdr: el('div', { class: 'page' }, [el('div', { class: 'toolbar-row' }, [this.tNote]), this.tChart.root]),
      method: el('div', { class: 'page method', html: METHOD_HTML }),
    };
    this.root = el('section', { class: 'bottom card' }, [
      el('header', { class: 'bottom-head' }, [this.tabSeg.root]),
      el('div', { class: 'bottom-body' }, Object.values(this.pages)),
    ]);
  }

  setResult(r: ViaResult | null): void {
    this.res = r;
    this.sync();
  }

  sync(): void {
    const s = this.store;
    this.tabSeg.sync();
    for (const [k, pg] of Object.entries(this.pages)) pg.classList.toggle('hidden', k !== s.ui.bottomTab);
    const r = this.res;
    if (!r) {
      this.sChart.set([], { xLabel: 'f (GHz)', yLabel: 'dB', xFormat: (v) => fmt(v, 3), yFormat: (v) => fmt(v, 3), empty: [tl('Noch kein Ergebnis'), ''] });
      this.tChart.set([], { xLabel: 't (ps)', yLabel: 'Ω', xFormat: (v) => fmt(v, 3), yFormat: (v) => fmt(v, 3), empty: [tl('Noch kein Ergebnis'), ''] });
      return;
    }
    const p = s.params;
    const expert = s.ui.level === 'expert';
    const zref = r.diff ? p.zRefDiff : p.zRef;
    if (s.ui.bottomTab === 'sparam') {
      const sw = sweep(r.odd, p.fMax, r.diff ? zref / 2 : zref);
      const pre = r.diff ? 'Sdd' : 'S';
      const series: Series[] = [
        { name: `|${pre}21|`, color: '#5fd4ff', points: sw.f.map((f, i) => ({ x: f, y: sw.s21[i] })) },
        { name: `|${pre}11|`, color: '#fb923c', points: sw.f.map((f, i) => ({ x: f, y: sw.s11[i] })) },
      ];
      if (r.diff && r.even && expert) {
        // common mode against half the single-ended port impedance pair (2·Zref/4 = Z_cm reference)
        const sc = sweep(r.even, p.fMax, zref / 2);
        series.push({ name: '|Scc21|', color: '#a78bfa', dashed: true, points: sc.f.map((f, i) => ({ x: f, y: sc.s21[i] })) });
      }
      this.sChart.set(series, {
        xLabel: 'f (GHz)',
        yLabel: 'dB',
        xFormat: (v) => fmt(v, 3),
        yFormat: (v) => fmt(v, 3),
        marker: p.fEval,
        xName: 'f',
      });
      // the notch as in the key figures (found exactly, not on the plot's grid)
      const notch = r.stubLen > 0.02 && isFinite(r.fStub) && r.fStub < p.fMax ? tl` · Einbruch bei ${fmt(r.fStub, 3)} GHz (${fmt(dB(sParams(r.odd, r.fStub, r.diff ? zref / 2 : zref).s21), 3)} dB)` : '';
      this.sNote.textContent = tl`Ports ${fmt(zref, 3)} Ω${r.diff ? tl(' differenziell') : ''}${notch}`;
    } else if (s.ui.bottomTab === 'tdr') {
      const tEnd = Math.max(60, 2 * (r.delay + Math.max(r.odd.tstubTop, r.odd.tstubBot)) * 1e12 + 5 * p.rise);
      const k = r.diff ? 2 : 1;
      const t = tdr(r.odd, r.diff ? zref / 2 : zref, p.rise, tEnd);
      this.tChart.set([{ name: r.diff ? 'Z_diff (TDR)' : 'Z (TDR)', color: '#5fd4ff', points: t.t.map((x, i) => ({ x, y: t.z[i] * k })) }], {
        xLabel: 't (ps)',
        yLabel: 'Ω',
        xFormat: (v) => fmt(v, 3),
        yFormat: (v) => fmt(v, 3),
        hline: { y: zref, label: `${fmt(zref, 3)} Ω` },
      });
      const zmin = Math.min(...t.z) * k;
      this.tNote.textContent = tl`Anstiegszeit ${fmt(p.rise, 3)} ps · Minimum ${fmt(zmin, 3)} Ω · Hin- und Rücklauf, Zeit ab Einstiegslage`;
    }
  }

  private exportCSV(): void {
    const r = this.res;
    if (!r) return;
    const p = this.store.params;
    const zref = r.diff ? p.zRefDiff : p.zRef;
    const sw = sweep(r.odd, p.fMax, r.diff ? zref / 2 : zref, 401);
    const lines = [`f_GHz;${r.diff ? 'Sdd21_dB;Sdd11_dB' : 'S21_dB;S11_dB'}`];
    sw.f.forEach((f, i) => lines.push(`${fmt(f, 6)};${sw.s21[i].toFixed(4)};${sw.s11[i].toFixed(4)}`));
    download(tl('via-sparameter.csv'), lines.join('\n'), 'text/csv');
  }

  private exportTouchstone(): void {
    const r = this.res;
    if (!r) return;
    const p = this.store.params;
    const w = (f: number) => Math.max(2 * Math.PI * f * 1e9, 1);
    const f = freqGrid(p.fMax);
    const notes = [tl('Quasistatisches Leitungsmodell der Via (Hülse, Pads, Stubs) mit dielektrischen Verlusten, ohne Leiterverluste.')];
    if (r.diff && r.even) {
      // the pair as four single-ended ports at half the differential reference each
      const z = p.zRefDiff / 2;
      const txt = touchstone({
        title: tl`Via, differenzielles Paar, Signalpfad L${p.entry + 1} → L${p.exit + 1}`,
        ports: [tl`P an L${p.entry + 1}`, tl`N an L${p.entry + 1}`, tl`P an L${p.exit + 1}`, tl`N an L${p.exit + 1}`],
        r0: z,
        f,
        S: (fg) => pairToSingle(abcdToS(viaABCD(r.odd, w(fg)), z), abcdToS(viaABCD(r.even!, w(fg)), z)),
        notes: [...notes, tl`Aus Odd- und Even-Mode zusammengesetzt (symmetrisches Paar, ohne Modenkonversion); differenzielle Bezugsimpedanz ${p.zRefDiff} Ω.`],
      });
      download('via.s4p', txt, 'text/plain');
      return;
    }
    const z = r.diff ? p.zRefDiff : p.zRef;
    const txt = touchstone({
      title: r.diff ? tl`Via, Differenzmodus (Sdd), Signalpfad L${p.entry + 1} → L${p.exit + 1}` : tl`Via, Signalpfad L${p.entry + 1} → L${p.exit + 1}`,
      ports: [tl`Einstieg L${p.entry + 1}`, tl`Ausstieg L${p.exit + 1}`],
      r0: z,
      f,
      S: (fg) => abcdToS(viaABCD(r.odd, w(fg)), r.diff ? z / 2 : z),
      notes,
    });
    download('via.s2p', txt, 'text/plain');
  }
}
