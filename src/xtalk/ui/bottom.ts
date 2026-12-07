// Lower panel of the crosstalk page: waveforms at the line ends, NEXT/FEXT
// over frequency, parameter sweeps and the method.

import type { XStore, XSweepKey, XBottomTab } from '../store';
import type { XParams, XSolve } from '../types';
import { analyse, spectrum, sMatrix, type XAnalysis } from '../mtl';
import { touchstone, freqGrid } from '../../suite/touchstone';
import type { XBatch } from '../client';
import { LineChart, type Series } from '../../ui/chart';
import { fmt, toUnit, fromUnit, UNIT_LABEL } from '../../app/units';
import { el, segmented, download, icon, toast } from '../../ui/dom';
import { tl } from '../../i18n';

const METHOD_HTML = tl`
<div class="method-grid">
  <div>
    <h4>Querschnitt</h4>
    <p>Der 2D-Feldlöser des Leiterbahn-Tools rechnet den ganzen Querschnitt mit allen Leitern:
    Aggressor, Victim, zweitem Aggressor und Guard-Leiterbahnen (an Masse). Jeder Leiter wird
    einmal auf 1 V gelegt, mit und ohne Dielektrikum. Daraus entstehen die Kapazitätsmatrix
    C und die Matrix C₀ im Vakuum, auf zwei Netzstufen gerechnet und Richardson-extrapoliert.
    Die Induktivitätsmatrix folgt aus L = C₀⁻¹/c². Ein zweiter Aggressor schaltet mit der
    Polarität, bei der sich beide Beiträge addieren (bei einem Paar neben einer Einzelleitung
    gegenphasig).</p>
    <h4>Mehrleitermodell</h4>
    <p>Die gekoppelten Leitungen werden in ihre Ausbreitungsmoden zerlegt (C·x = εeff·C₀·x). Jede
    Mode läuft mit ihrer eigenen Geschwindigkeit; in inhomogenem Dielektrikum (Microstrip)
    sind sie verschieden, und genau daraus entsteht FEXT. Die Enden sind mit
    Widerstandsnetzwerken abgeschlossen:</p>
    <ul>
      <li><b>Angepasst:</b> jede Leitung bzw. jedes Paar mit ihrer eigenen
      Wellenimpedanz in dieser Anordnung, Paare für Gegen- und Gleichtakt (π-Netzwerk).</li>
      <li><b>Serie:</b> Quellwiderstand = Z, ferne Enden offen.</li>
      <li><b>Eigene:</b> Widerstände nach Masse; bei Paaren der differenzielle Wert als 2 × R/2.</li>
    </ul>
  </div>
  <div>
    <h4>Zeit- und Frequenzbereich</h4>
    <ul>
      <li><b>Zeitbereich:</b> exakte verlustfreie Lösung mit dem Charakteristikenverfahren:
      vorlaufende und rücklaufende Wellen jeder Mode, an beiden Enden mit den Abschlüssen
      verknüpft. Der Aggressor wird mit einem Sprung angeregt (Kosinusflanke mit der
      eingestellten 10–90-%-Anstiegszeit); bei Paaren gegenphasig. Bezugsgröße 100 % ist der
      Sprung am Leitungseingang. Bei fehlangepassten eigenen Abschlüssen läuft die Rechnung,
      bis die Reflexionen abgeklungen sind.</li>
      <li><b>NEXT, FEXT:</b> Spitzenwerte der Victim-Spannung am nahen bzw. fernen Ende; bei
      Victim-Paaren die differenzielle Spannung V₊ − V₋.</li>
      <li><b>Frequenzgang:</b> dieselben Leitungen im eingeschwungenen Zustand, |V_Victim/V_Aggressor|.</li>
      <li><b>K_b, K_f, L_sat:</b> klassische Kennzahlen schwach gekoppelter Leitungen:
      NEXT<sub>max</sub> ≈ K_b = (Lm/L + Cm/C)/4, FEXT ≈ K_f·ℓ/t_r, Sättigung ab ℓ = t_r/(2·t_pd).</li>
    </ul>
    <h4>Grenzen</h4>
    <p>Verlustfrei und quasistatisch (TEM): Leiter- und dielektrische Verluste dämpfen hohe
    Frequenzen und runden die Flanken in der Praxis etwas ab. Die Leitungen laufen auf der
    Länge ℓ parallel, außerhalb ungekoppelt. Guard-Leiterbahnen gelten als ideal an Masse
    angebunden; Vias, Steckverbinder und Gehäuse sind nicht enthalten.</p>
  </div>
</div>`;

const SWEEP_KEYS: { key: XSweepKey; label: string; len: boolean; signal?: boolean; stacked?: boolean; same?: boolean }[] = [
  { key: 'gap', label: tl('D Abstand'), len: true, same: true },
  { key: 'len', label: tl('ℓ gekoppelte Länge'), len: true, signal: true },
  { key: 'rise', label: tl('t_r Anstiegszeit (ps)'), len: false, signal: true },
  { key: 'h1', label: tl('H₁ Höhe über der Ebene'), len: true },
  { key: 'w', label: tl('W Leiterbreite'), len: true },
  { key: 'offset', label: tl('X seitlicher Versatz'), len: true, stacked: true },
  { key: 'hs', label: tl('Hₛ Abstand der Lagen'), len: true, stacked: true },
];

interface SweepRow {
  x: number;
  next: number;
  fext: number;
}

export class XBottom {
  readonly root: HTMLElement;
  private tabSeg: { root: HTMLElement; sync: () => void };
  private pages: Record<XBottomTab, HTMLElement>;
  private tChart = new LineChart();
  private fChart = new LineChart();
  private sChart = new LineChart();
  private tNote = el('span', { class: 'hint' });
  private fNote = el('span', { class: 'hint' });
  private unitSeg: { root: HTMLElement; sync: () => void };
  private an: XAnalysis | null = null;
  private sol: XSolve | null = null;
  private params: XParams | null = null;
  private specKey = '';
  private spec: ReturnType<typeof spectrum> | null = null;
  // sweep
  private sKey!: HTMLSelectElement;
  private sFrom!: HTMLInputElement;
  private sTo!: HTMLInputElement;
  private sN!: HTMLInputElement;
  private sBtn!: HTMLButtonElement;
  private sStatus = el('span', { class: 'muted small' });
  private sStale = el('span', { class: 'stale-badge', title: tl('Die Eingaben wurden seit dem Sweep geändert') }, [tl('veraltet')]);
  private sData: SweepRow[] = [];
  private sMeta: { key: XSweepKey; params: XParams } | null = null;
  private sRun = 0;

  constructor(private store: XStore, private batch: XBatch) {
    this.tabSeg = segmented<XBottomTab>(
      [
        { value: 'time', label: tl('Zeitbereich') },
        { value: 'freq', label: tl('Frequenzgang') },
        { value: 'sweep', label: 'Sweep' },
        { value: 'method', label: tl('Methode') },
      ],
      () => store.ui.bottomTab,
      (v) => store.setUI({ bottomTab: v }),
      'tabs',
    );
    this.unitSeg = segmented<'pct' | 'mv'>(
      [
        { value: 'pct', label: '%', title: tl('Bezogen auf den Aggressor-Sprung') },
        { value: 'mv', label: 'mV', title: tl('Bei dem eingestellten Signalhub') },
      ],
      () => (store.ui.mv ? 'mv' : 'pct'),
      (v) => store.setUI({ mv: v === 'mv' }),
      'small',
    );
    const csvT = el('button', { type: 'button', class: 'btn ghost', title: tl('Spannungsverläufe als CSV') }, [icon('download'), 'CSV']);
    csvT.addEventListener('click', () => this.csvTime());
    const csvF = el('button', { type: 'button', class: 'btn ghost', title: tl('Frequenzgang als CSV') }, [icon('download'), 'CSV']);
    csvF.addEventListener('click', () => this.csvFreq());
    const tsF = el('button', { type: 'button', class: 'btn ghost', title: tl('S-Parameter der gekoppelten Leitungen als Touchstone-Datei (alle Leitungsenden als Ports)') }, [icon('download'), 'Touchstone']);
    tsF.addEventListener('click', () => this.touchstoneFreq());
    this.pages = {
      time: el('div', { class: 'page' }, [el('div', { class: 'toolbar-row' }, [this.tNote, el('div', { class: 'tb-spacer' }), this.unitSeg.root, csvT]), this.tChart.root]),
      freq: el('div', { class: 'page' }, [el('div', { class: 'toolbar-row' }, [this.fNote, el('div', { class: 'tb-spacer' }), tsF, csvF]), this.fChart.root]),
      sweep: this.buildSweep(),
      method: el('div', { class: 'page method', html: METHOD_HTML }),
    };
    this.root = el('section', { class: 'bottom card' }, [
      el('header', { class: 'bottom-head' }, [this.tabSeg.root]),
      el('div', { class: 'bottom-body' }, Object.values(this.pages)),
    ]);
  }

  setResult(sol: XSolve | null, an: XAnalysis | null, params: XParams | null): void {
    this.sol = sol;
    this.an = an;
    this.params = params;
    this.spec = null;
    this.sync();
  }

  sync(): void {
    const s = this.store;
    this.tabSeg.sync();
    this.unitSeg.sync();
    for (const [k, pg] of Object.entries(this.pages)) pg.classList.toggle('hidden', k !== s.ui.bottomTab);
    this.syncSweepKeys();
    this.sStale.style.display = this.sMeta && JSON.stringify(this.sMeta.params) !== JSON.stringify(s.params) ? '' : 'none';
    if (s.ui.bottomTab === 'time') this.drawTime();
    else if (s.ui.bottomTab === 'freq') this.drawFreq();
    else if (s.ui.bottomTab === 'sweep') this.drawSweep();
  }

  // ---------------------------------------------------------------- time
  private drawTime(): void {
    const an = this.an, p = this.params;
    const s = this.store;
    const mv = s.ui.mv;
    const unit = mv ? 'mV' : '%';
    if (!an || !p) {
      this.tChart.set([], { xLabel: 't (ps)', yLabel: unit, xFormat: (v) => fmt(v, 3), yFormat: (v) => fmt(v, 3), empty: [tl('Noch kein Ergebnis'), ''] });
      return;
    }
    const w = an.waves;
    const k = mv ? p.swing : 100;
    const series: Series[] = [
      { name: tl('Victim nahes Ende (NEXT)'), color: '#5fd4ff', points: decimate(w.vNear, w.dt, k) },
      { name: tl('Victim fernes Ende (FEXT)'), color: '#c084fc', points: decimate(w.vFar, w.dt, k) },
    ];
    if (w.cmNear && s.ui.level === 'expert') {
      series.push({ name: tl('Gleichtakt nah'), color: '#5fd4ff', dashed: true, points: decimate(w.cmNear, w.dt, k) });
      series.push({ name: tl('Gleichtakt fern'), color: '#c084fc', dashed: true, points: decimate(w.cmFar!, w.dt, k) });
    }
    series.push({ name: tl('Aggressor Eingang'), color: 'rgba(255,138,92,0.75)', dashed: true, axis: 'right', points: decimate(w.aNear, w.dt, k) });
    series.push({ name: tl('Aggressor Ende'), color: 'rgba(255,190,140,0.6)', dashed: true, axis: 'right', points: decimate(w.aFar, w.dt, k) });
    const lim = s.ui.limitOn ? (s.ui.limit / 100) * k : undefined;
    this.tChart.set(series, {
      xLabel: 't (ps)',
      yLabel: `Victim [${unit}]`,
      y2Label: `Aggressor [${unit}]`,
      xFormat: (v) => fmt(v, 4),
      yFormat: (v) => fmt(v, 3),
      // on the side of the larger signal
      hline: lim !== undefined ? { y: Math.sign((an.fig.next >= an.fig.fext ? an.fig.nextSigned : an.fig.fextSigned) || 1) * lim, label: tl`Grenzwert ${fmt(s.ui.limit, 3)} %` } : undefined,
      crossings: false,
    });
    const f = an.fig;
    this.tNote.textContent = tl`Laufzeit t_d ${fmt(f.td, 4)} ps · NEXT dauert 2·t_d · FEXT kommt nach t_d`;
    this.tNote.title = tl('Sprung am Aggressor-Eingang zur Zeit 0; Bezug 100 % = Sprung am Leitungseingang');
  }

  // ---------------------------------------------------------------- frequency
  private drawFreq(): void {
    const an = this.an, p = this.params;
    if (!an || !p) {
      this.fChart.set([], { xLabel: 'f (GHz)', yLabel: 'dB', xFormat: (v) => fmt(v, 3), yFormat: (v) => fmt(v, 3), empty: [tl('Noch kein Ergebnis'), ''] });
      return;
    }
    const key = `${p.len}|${p.fMax}`;
    if (!this.spec || this.specKey !== key) {
      this.spec = spectrum(an.modal, an.setup, p.len, p.fMax);
      this.specKey = key;
    }
    const sp = this.spec;
    const dB = (v: number) => 20 * Math.log10(Math.max(v, 1e-9));
    const pts = (a: Float64Array) => Array.from(sp.f, (f, i) => ({ x: f, y: dB(a[i]) }));
    this.fChart.set(
      [
        { name: 'NEXT', color: '#5fd4ff', points: pts(sp.next) },
        { name: 'FEXT', color: '#c084fc', points: pts(sp.fext) },
        { name: tl('Durchgang Aggressor'), color: 'rgba(255,138,92,0.75)', dashed: true, axis: 'right', points: pts(sp.thru) },
      ],
      {
        xLabel: 'f (GHz)',
        yLabel: tl('Übersprechen [dB]'),
        y2Label: tl('Durchgang [dB]'),
        xFormat: (v) => fmt(v, 3),
        yFormat: (v) => fmt(v, 3),
        hline: this.store.ui.limitOn ? { y: dB(this.store.ui.limit / 100), label: tl`Grenzwert ${fmt(this.store.ui.limit, 3)} %` } : undefined,
        crossings: false,
      },
    );
    let mx = 0, at = 0;
    sp.next.forEach((v, i) => v > mx && ((mx = v), (at = sp.f[i])));
    this.fNote.textContent = tl`NEXT höchstens ${fmt(dB(mx), 3)} dB bei ${fmt(at, 3)} GHz · Welligkeit alle ${fmt(500 / an.fig.td, 3)} GHz`;
    this.fNote.title = tl('|V_Victim / V_Aggressor| bei Sinusanregung. Die Maxima liegen im Abstand 1/(2·t_d).');
  }

  // ---------------------------------------------------------------- sweep
  private buildSweep(): HTMLElement {
    const s = this.store;
    this.sKey = el('select') as HTMLSelectElement;
    this.sFrom = el('input', { type: 'text', inputmode: 'decimal', class: 'short' }) as HTMLInputElement;
    this.sTo = el('input', { type: 'text', inputmode: 'decimal', class: 'short' }) as HTMLInputElement;
    this.sN = el('input', { type: 'number', min: '3', max: '100', value: '15', class: 'short' }) as HTMLInputElement;
    this.sBtn = el('button', { type: 'button', class: 'btn primary' }, [icon('play'), tl('Sweep starten')]) as HTMLButtonElement;
    const csv = el('button', { type: 'button', class: 'btn ghost', title: tl('CSV exportieren') }, [icon('download'), 'CSV']);
    this.sKey.addEventListener('change', () => {
      s.setUI({ sweepKey: this.sKey.value as XSweepKey });
      this.defaultRange();
    });
    this.sBtn.addEventListener('click', () => this.runSweep());
    csv.addEventListener('click', () => this.csvSweep());
    this.sChart.onPick = (x) => {
      if (!this.sMeta) return;
      const d = SWEEP_KEYS.find((k) => k.key === this.sMeta!.key)!;
      s.setParams({ [d.key]: d.len ? fromUnit(x, s.ui.unit) : x } as Partial<XParams>);
    };
    return el('div', { class: 'page sweep' }, [
      el('div', { class: 'toolbar-row' }, [
        el('label', {}, ['Parameter ', this.sKey]),
        el('label', {}, [tl('von '), this.sFrom]),
        el('label', {}, [tl('bis '), this.sTo, el('span', { class: 'unit sweep-unit' })]),
        el('label', {}, [tl('Punkte '), this.sN]),
        this.sBtn,
        csv,
        this.sStatus,
        this.sStale,
      ]),
      this.sChart.root,
    ]);
  }

  private keysFor(p: XParams) {
    const stacked = p.topology === 'broadside';
    return SWEEP_KEYS.filter((k) => (k.stacked ? stacked : !(stacked && k.same)));
  }

  private syncSweepKeys(): void {
    const p = this.store.params;
    const keys = this.keysFor(p);
    const sig = keys.map((k) => k.key).join();
    if (this.sKey.dataset.sig !== sig) {
      this.sKey.dataset.sig = sig;
      this.sKey.replaceChildren(...keys.map((k) => el('option', { value: k.key }, [k.label])));
      this.sKey.value = keys.some((k) => k.key === this.store.ui.sweepKey) ? this.store.ui.sweepKey : keys[0].key;
      this.defaultRange();
    }
    const unit = this.pages?.sweep.querySelector('.sweep-unit');
    const d = SWEEP_KEYS.find((k) => k.key === this.sKey.value);
    if (unit && d) unit.textContent = d.len ? UNIT_LABEL[this.store.ui.unit] : 'ps';
  }

  private defaultRange(): void {
    const s = this.store;
    const key = this.sKey.value as XSweepKey;
    const d = SWEEP_KEYS.find((k) => k.key === key);
    if (!d) return;
    const v = s.params[key] as number;
    let a: number, b: number;
    if (key === 'offset') {
      b = Math.max(0.3, s.params.w * 4);
      a = 0;
    } else if (key === 'len') {
      a = Math.max(1, v / 10);
      b = v * 4;
    } else if (key === 'rise') {
      a = Math.max(5, v / 5);
      b = v * 5;
    } else {
      a = v * 0.4;
      b = v * 4;
    }
    const show = (x: number) => fmt(d.len ? toUnit(x, s.ui.unit) : x, 4);
    this.sFrom.value = show(a);
    this.sTo.value = show(b);
  }

  private runSweep(): void {
    const s = this.store;
    if (this.sBtn.classList.contains('busy')) {
      this.sRun++;
      this.batch.cancel();
      this.setBusy(false);
      this.sStatus.textContent = tl('Abgebrochen');
      return;
    }
    const key = this.sKey.value as XSweepKey;
    const d = SWEEP_KEYS.find((k) => k.key === key)!;
    const parse = (t: string) => Number(t.replace(/,/g, '.'));
    let a = parse(this.sFrom.value), b = parse(this.sTo.value);
    const n = Math.max(3, Math.min(100, Math.round(Number(this.sN.value) || 15)));
    if (!isFinite(a) || !isFinite(b) || a === b) {
      toast(tl('Ungültiger Bereich'), 'err');
      return;
    }
    if (d.len) (a = fromUnit(a, s.ui.unit)), (b = fromUnit(b, s.ui.unit));
    if (key !== 'offset') (a = Math.max(1e-3, a)), (b = Math.max(1e-3, b));
    // spacings, lengths and times are spread logarithmically
    const logx = key !== 'offset' && a > 0 && b > 0 && Math.max(a, b) / Math.min(a, b) > 4;
    const values = Array.from({ length: n }, (_, i) => (logx ? a * Math.pow(b / a, i / (n - 1)) : a + ((b - a) * i) / (n - 1)));
    const p0 = { ...s.params };
    this.sMeta = { key, params: p0 };
    this.sData = [];
    const run = ++this.sRun;
    const t0 = performance.now();
    const add = (x: number, an: XAnalysis) => {
      if (run !== this.sRun) return;
      this.sData.push({ x, next: an.fig.next, fext: an.fig.fext });
      this.sData.sort((u, v) => u.x - v.x);
      this.sStatus.textContent = `${this.sData.length}/${n}`;
      this.drawSweep();
    };
    if (d.signal) {
      // only the line model changes: the solved cross-section is reused
      const sol = this.sol;
      if (!sol) return;
      for (const x of values) add(x, analyse(sol.C, sol.Cv, sol.layout, { ...p0, [key]: x }));
      this.sStatus.textContent = tl`${n} Punkte · ${fmt(performance.now() - t0, 3)} ms`;
      this.sChart.root.classList.remove('busy');
      return;
    }
    this.setBusy(true);
    let open = n, errs = 0;
    for (const x of values) {
      const q = { ...p0, [key]: x } as XParams;
      if (key === 'h1' && p0.topology === 'stripline' && p0.symmetric) q.h2 = x;
      this.batch.solve(q, [2, 3]).then((r) => {
        if (run !== this.sRun) return;
        if (r.ok) add(x, analyse(r.C, r.Cv, r.layout, q));
        else errs++;
        if (--open === 0) {
          this.setBusy(false);
          this.sStatus.textContent = tl`${n - errs} Punkte · ${fmt((performance.now() - t0) / 1000, 2)} s${errs ? tl` · ${errs} nicht lösbar` : ''}`;
        }
      });
    }
  }

  private setBusy(b: boolean): void {
    this.sBtn.replaceChildren(icon(b ? 'stop' : 'play'), b ? tl('Stopp') : tl('Sweep starten'));
    this.sBtn.classList.toggle('busy', b);
  }

  private drawSweep(): void {
    const s = this.store;
    if (!this.sMeta) {
      this.sChart.set([], { xLabel: '', yLabel: '', xFormat: String, yFormat: String, empty: [tl('Parameter wählen und Sweep starten'), tl('NEXT und FEXT über einem Parameter')] });
      return;
    }
    const d = SWEEP_KEYS.find((k) => k.key === this.sMeta!.key)!;
    const conv = (x: number) => (d.len ? toUnit(x, s.ui.unit) : x);
    const mv = s.ui.mv;
    const k = mv ? this.sMeta.params.swing : 100;
    const unit = mv ? 'mV' : '%';
    this.sChart.set(
      [
        { name: 'NEXT', color: '#5fd4ff', points: this.sData.map((r) => ({ x: conv(r.x), y: r.next * k })) },
        { name: 'FEXT', color: '#c084fc', points: this.sData.map((r) => ({ x: conv(r.x), y: r.fext * k })) },
      ],
      {
        xLabel: `${d.label}${d.len ? ` [${UNIT_LABEL[s.ui.unit]}]` : ''}`,
        yLabel: tl`Übersprechen [${unit}]`,
        xFormat: (v) => fmt(v, 4),
        yFormat: (v) => fmt(v, 3),
        xName: d.label.split(' ')[0],
        marker: conv(s.params[d.key] as number),
        hline: s.ui.limitOn ? { y: (s.ui.limit / 100) * k, label: tl`Grenzwert ${fmt(s.ui.limit, 3)} %` } : undefined,
      },
    );
  }

  // ---------------------------------------------------------------- CSV
  private csvTime(): void {
    const an = this.an, p = this.params;
    if (!an || !p) return;
    const w = an.waves;
    const pick = Math.max(1, Math.floor(w.count / 4000));
    const lines = [`t_ps;victim_near_pct;victim_far_pct;aggressor_near_pct;aggressor_far_pct${w.cmNear ? ';victim_cm_near_pct;victim_cm_far_pct' : ''}`];
    for (let i = 0; i < w.count; i += pick) {
      const row = [w.dt * i, w.vNear[i] * 100, w.vFar[i] * 100, w.aNear[i] * 100, w.aFar[i] * 100];
      if (w.cmNear) row.push(w.cmNear[i] * 100, w.cmFar![i] * 100);
      lines.push(row.map((v, j) => (j ? v.toFixed(5) : v.toFixed(3))).join(';'));
    }
    download(tl('crosstalk-zeitbereich.csv'), lines.join('\n'), 'text/csv');
  }

  private csvFreq(): void {
    if (!this.spec) this.drawFreq();
    const sp = this.spec;
    if (!sp) return;
    const dB = (v: number) => (20 * Math.log10(Math.max(v, 1e-12))).toFixed(4);
    const lines = ['f_GHz;NEXT_dB;FEXT_dB;thru_dB'];
    sp.f.forEach((f, i) => lines.push(`${fmt(f, 6)};${dB(sp.next[i])};${dB(sp.fext[i])};${dB(sp.thru[i])}`));
    download(tl('crosstalk-frequenzgang.csv'), lines.join('\n'), 'text/csv');
  }

  private touchstoneFreq(): void {
    const an = this.an, sol = this.sol, p = this.params;
    if (!an || !sol || !p) return;
    const conds = sol.layout.conds, n = conds.length, r0 = 50;
    const roleName = { a: tl('Aggressor'), v: 'Victim', a2: tl('zweiter Aggressor') };
    const names = conds.map((c) => roleName[c.role] + (conds.filter((d) => d.role === c.role).length > 1 ? (c.sign > 0 ? ' +' : ' −') : ''));
    const delayPs = ((p.len * 1e-3) / Math.min(...an.modal.v)) * 1e12;
    const txt = touchstone({
      title: tl`Gekoppelte Leitungen, ${fmt(p.len, 4)} mm`,
      ports: [...names.map((x) => tl`${x}, nahes Ende`), ...names.map((x) => tl`${x}, fernes Ende`)],
      r0,
      f: freqGrid(p.fMax, delayPs),
      S: (f) => {
        const { re, im } = sMatrix(an.modal, p.len, f, r0);
        const N = 2 * n;
        return Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => [re[i * N + j], im[i * N + j]] as [number, number]));
      },
      notes: [
        tl('Verlustfreies Mehrleitermodell aus dem 2D-Feldlöser; Bezug sind Masse und Schirmleitungen.'),
        tl`Jedes Leitungsende einzeln an ${r0} Ω; Paare als zwei Ports – differenzielle Größen per Mixed-Mode-Umrechnung im Simulator.`,
      ],
    });
    download(`crosstalk.s${2 * n}p`, txt, 'text/plain');
  }

  private csvSweep(): void {
    if (!this.sMeta || !this.sData.length) return;
    const d = SWEEP_KEYS.find((k) => k.key === this.sMeta!.key)!;
    const lines = [`${d.key}_${d.len ? 'mm' : 'ps'};NEXT_pct;FEXT_pct`];
    for (const r of this.sData) lines.push(`${fmt(r.x, 6)};${(r.next * 100).toFixed(5)};${(r.fext * 100).toFixed(5)}`);
    download('crosstalk-sweep.csv', lines.join('\n'), 'text/csv');
  }
}

/** at most ~1600 points: min and max of each bucket, so spikes survive */
function decimate(a: Float32Array, dt: number, k: number): { x: number; y: number }[] {
  const n = a.length;
  const buckets = 800;
  if (n <= buckets * 2) return Array.from(a, (v, i) => ({ x: i * dt, y: v * k }));
  const out: { x: number; y: number }[] = [];
  const step = n / buckets;
  for (let b = 0; b < buckets; b++) {
    const i0 = Math.floor(b * step), i1 = Math.min(n, Math.floor((b + 1) * step));
    let lo = i0, hi = i0;
    for (let i = i0; i < i1; i++) {
      if (a[i] < a[lo]) lo = i;
      if (a[i] > a[hi]) hi = i;
    }
    const [f, s] = lo < hi ? [lo, hi] : [hi, lo];
    out.push({ x: f * dt, y: a[f] * k });
    if (s !== f) out.push({ x: s * dt, y: a[s] * k });
  }
  return out;
}
