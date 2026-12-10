import type { Params } from '../core/types';
import { QUANTITIES, type Quantity } from '../core/compute';
import type { Sensitivity, SweepPoint } from '../core/batch';
import { isDiff } from '../core/structure';
import type { Store } from '../app/store';
import { BatchRunner } from '../app/solverClient';
import { NUM_DEFS, DEF_BY_KEY, type NumKey } from '../app/paramDefs';
import { fmt, toUnit, fromUnit, UNIT_LABEL, type LengthUnit } from '../app/units';
import { LineChart } from './chart';
import { el, icon, download, segmented, toast } from './dom';
import { tl } from '../i18n';
import { parseNum } from './numText';
import { linkedTolerances } from '../suite/traceLink';

const Q_LABEL: Record<Quantity, string> = {
  z0: 'Z₀',
  zdiff: 'Z_diff',
  zcomm: 'Z_cm',
  zodd: 'Z_odd',
  zeven: 'Z_even',
  eeff: 'εeff',
  eeffOdd: 'εeff,odd',
  eeffEven: 'εeff,even',
};

const TOL_DEFAULT: Partial<Record<NumKey, number>> = {
  w: 10, s: 10, t: 10, h1: 10, h2: 10, hs: 10, er1: 5, er2: 5, ers: 5,
  maskEr: 10, c1: 30, c2: 30, c3: 30, etchDelta: 30, etchAngle: 10, etchFactor: 20,
};

export class BottomPanel {
  readonly root: HTMLElement;
  private tabSeg: ReturnType<typeof segmented<'sweep' | 'tol' | 'formulas'>>;
  private pages: Record<string, HTMLElement> = {};
  private chart = new LineChart();
  private sweepRunner = new BatchRunner();
  private tolRunner = new BatchRunner();
  private sweepData: SweepPoint[] = [];
  private sweepMeta: { key: NumKey; q: Quantity; params: Params } | null = null;
  private sweepKey!: HTMLSelectElement;
  private sweepFrom!: HTMLInputElement;
  private sweepTo!: HTMLInputElement;
  private sweepN!: HTMLInputElement;
  private sweepQ!: HTMLSelectElement;
  private sweepBtn!: HTMLButtonElement;
  private sweepStatus!: HTMLElement;
  private sweepStale!: HTMLElement;
  private tolBody!: HTMLElement;
  private tolSummary!: HTMLElement;
  private tolBtn!: HTMLButtonElement;
  /** tolerances typed in here; the others come from the layer stack tab or TOL_DEFAULT */
  private tolValues: Partial<Record<NumKey, number>> = {};
  private tolEnabled: Partial<Record<NumKey, boolean>> = {};
  private sens: Sensitivity[] = [];
  private tolParams: Params | null = null;
  private tolStale!: HTMLElement;
  private nominal = NaN;
  /** the impedance tolerance typed in here (null: the layer stack tab's, else 10 %) */
  private tolSpecOwn: number | null = null;
  private specInp!: HTMLInputElement;
  private get tolSpec(): number {
    return this.tolSpecOwn ?? this.store.stack.doc?.zTol ?? 10;
  }
  private lastKeyCtx = '';
  private lastUnit: LengthUnit | null = null;

  constructor(private store: Store) {
    this.tabSeg = segmented(
      [
        { value: 'sweep', label: tl('Parameter-Sweep') },
        { value: 'tol', label: tl('Toleranzanalyse') },
        { value: 'formulas', label: tl('Methode & Genauigkeit') },
      ],
      () => store.ui.bottomTab,
      (v) => store.setUI({ bottomTab: v }),
      'tabs',
    );
    this.pages.sweep = this.buildSweep();
    this.pages.tol = this.buildTol();
    this.pages.formulas = this.buildMethod();
    this.root = el('div', { class: 'bottom' }, [
      el('div', { class: 'bottom-head' }, [this.tabSeg.root]),
      el('div', { class: 'bottom-body' }, [this.pages.sweep, this.pages.tol, this.pages.formulas]),
    ]);
    this.sync();
  }

  // ---------------------------------------------------------------- sweep
  private buildSweep(): HTMLElement {
    const s = this.store;
    this.sweepKey = el('select') as HTMLSelectElement;
    this.sweepFrom = el('input', { type: 'text', inputmode: 'decimal', class: 'short' }) as HTMLInputElement;
    this.sweepTo = el('input', { type: 'text', inputmode: 'decimal', class: 'short' }) as HTMLInputElement;
    this.sweepN = el('input', { type: 'number', min: '3', max: '200', value: '21', class: 'short' }) as HTMLInputElement;
    this.sweepQ = el('select') as HTMLSelectElement;
    this.sweepBtn = el('button', { type: 'button', class: 'btn primary' }, [icon('play'), tl('Sweep starten')]) as HTMLButtonElement;
    this.sweepStatus = el('span', { class: 'muted small' });
    this.sweepStale = el('span', { class: 'stale-badge', title: tl('Die Geometrie wurde seit dem Sweep geändert') }, [tl('veraltet')]);
    const csv = el('button', { type: 'button', class: 'btn ghost', title: tl('CSV exportieren') }, [icon('download'), 'CSV']);
    this.sweepKey.addEventListener('change', () => this.defaultRange());
    this.sweepBtn.addEventListener('click', () => this.runSweep());
    csv.addEventListener('click', () => this.exportCSV());
    this.sweepQ.addEventListener('change', () => this.drawSweep());
    this.chart.onPick = (x) => {
      if (!this.sweepMeta) return;
      const def = DEF_BY_KEY[this.sweepMeta.key];
      const v = def.kind === 'len' ? fromUnit(x, s.ui.unit) : x;
      s.setParams({ [this.sweepMeta.key]: v } as Partial<Params>);
    };
    const unitSpan = el('span', { class: 'unit sweep-unit' });
    return el('div', { class: 'page sweep' }, [
      el('div', { class: 'toolbar-row' }, [
        el('label', {}, ['Parameter ', this.sweepKey]),
        el('label', {}, [tl('von '), this.sweepFrom]),
        el('label', {}, [tl('bis '), this.sweepTo, unitSpan]),
        el('label', {}, [tl('Punkte '), this.sweepN]),
        el('label', {}, [tl('Größe '), this.sweepQ]),
        this.sweepBtn,
        csv,
        this.sweepStatus,
        this.sweepStale,
      ]),
      this.chart.root,
    ]);
  }

  private defaultRange(): void {
    const s = this.store;
    const key = this.sweepKey.value as NumKey;
    const def = DEF_BY_KEY[key];
    if (!def) return;
    const v = s.params[key];
    let a: number, b: number;
    if (def.kind === 'len') {
      if (key === 'offset') {
        a = -Math.max(0.2, s.params.w * 2);
        b = -a;
      } else if (v > 0) {
        a = v * 0.5;
        b = v * 2;
      } else {
        a = 0;
        b = def.max / 2;
      }
      this.sweepFrom.value = fmt(toUnit(a, s.ui.unit), 4);
      this.sweepTo.value = fmt(toUnit(b, s.ui.unit), 4);
    } else if (def.kind === 'er') {
      this.sweepFrom.value = fmt(Math.max(1, v * 0.7), 3);
      this.sweepTo.value = fmt(v * 1.3, 3);
    } else {
      this.sweepFrom.value = fmt(def.min, 3);
      this.sweepTo.value = fmt(def.max, 3);
    }
    const unit = this.pages.sweep?.querySelector('.sweep-unit');
    if (unit) unit.textContent = def.kind === 'len' ? UNIT_LABEL[s.ui.unit] : def.kind === 'angle' ? '°' : '';
  }

  private runSweep(): void {
    const s = this.store;
    if (this.sweepRunner.running) {
      this.sweepRunner.cancel();
      this.setSweepBusy(false);
      this.sweepStatus.textContent = tl('Abgebrochen');
      return;
    }
    const key = this.sweepKey.value as NumKey;
    const def = DEF_BY_KEY[key];
    let a = parseNum(this.sweepFrom.value), b = parseNum(this.sweepTo.value);
    const n = Math.max(3, Math.min(200, Math.round(Number(this.sweepN.value) || 21)));
    if (!isFinite(a) || !isFinite(b) || a === b) {
      toast(tl('Ungültiger Bereich'), 'err');
      return;
    }
    if (def.kind === 'len') {
      a = fromUnit(a, s.ui.unit);
      b = fromUnit(b, s.ui.unit);
    }
    a = Math.max(def.hardMin, a);
    b = Math.min(def.hardMax, b);
    const values = Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
    const q = this.sweepQ.value as Quantity;
    this.sweepMeta = { key, q, params: { ...s.params } };
    this.sweepData = [];
    this.setSweepBusy(true);
    const t0 = performance.now();
    this.sweepRunner.run({ type: 'sweep', params: { ...s.params }, key, values, indices: values.map((_, i) => i), levels: [2, 3], quantity: q }, (m) => {
      if (m.type === 'sweepPoint') {
        this.sweepData[m.index] = m.point;
        this.sweepStatus.textContent = `${this.sweepData.filter(Boolean).length}/${n}`;
        this.drawSweep();
      } else if (m.type === 'done') {
        this.setSweepBusy(false);
        this.sweepStatus.textContent = tl`${n} Punkte · ${fmt((performance.now() - t0) / 1000, 2)} s`;
      } else if (m.type === 'error') {
        this.setSweepBusy(false);
        this.sweepStatus.textContent = tl('Fehler: ') + m.message;
      }
    });
  }

  private setSweepBusy(b: boolean): void {
    this.sweepBtn.replaceChildren(icon(b ? 'stop' : 'play'), b ? tl('Stopp') : tl('Sweep starten'));
    this.sweepBtn.classList.toggle('busy', b);
  }

  private drawSweep(): void {
    const s = this.store;
    if (!this.sweepMeta) {
      this.chart.set([], { xLabel: '', yLabel: '', xFormat: String, yFormat: String });
      return;
    }
    const { key } = this.sweepMeta;
    const q = this.sweepQ.value as Quantity;
    const def = DEF_BY_KEY[key];
    const conv = (x: number) => (def.kind === 'len' ? toUnit(x, s.ui.unit) : x);
    const pts = this.sweepData.filter(Boolean);
    const solver = pts.filter((p) => p.y[q] !== undefined).map((p) => ({ x: conv(p.x), y: p.y[q]! }));
    const formula = q === this.sweepMeta.q ? pts.filter((p) => p.formula !== undefined && isFinite(p.formula)).map((p) => ({ x: conv(p.x), y: p.formula! })) : [];
    const p = this.sweepMeta.params;
    const unit = def.kind === 'len' ? UNIT_LABEL[s.ui.unit] : def.kind === 'angle' ? '°' : '';
    const tgt = q === 'zdiff' ? s.ui.targetDiff : q === 'z0' && !isDiff(p) ? s.ui.target : undefined;
    this.chart.set(
      [
        { name: tl`${Q_LABEL[q]} Feldlöser`, color: '#5fd4ff', points: solver },
        ...(formula.length ? [{ name: tl('Formel'), color: '#ffb35c', dashed: true, points: formula }] : []),
      ],
      {
        xLabel: `${def.symbol(p)} ${def.label(p)}${unit ? ` [${unit}]` : ''}`,
        yLabel: q.startsWith('eeff') ? Q_LABEL[q] : `${Q_LABEL[q]} [Ω]`,
        xFormat: (v) => fmt(v, 4),
        yFormat: (v) => fmt(v, 4),
        xName: def.symbol(p),
        marker: conv(s.params[key]),
        hline: tgt !== undefined && s.ui.targetOn ? { y: tgt, label: tl`Ziel ${fmt(tgt, 4)} Ω` } : undefined,
      },
    );
  }

  private exportCSV(): void {
    if (!this.sweepMeta || !this.sweepData.length) {
      toast(tl('Keine Sweep-Daten'), 'err');
      return;
    }
    const s = this.store;
    const def = DEF_BY_KEY[this.sweepMeta.key];
    const qs = QUANTITIES;
    const used = qs.filter((q) => this.sweepData.some((p) => p && p.y[q] !== undefined));
    const head = [`${def.key}${def.kind === 'len' ? `_${s.ui.unit}` : ''}`, ...used, 'formula_' + this.sweepMeta.q];
    const lines = [head.join(';')];
    for (const p of this.sweepData) {
      if (!p) continue;
      const x = def.kind === 'len' ? toUnit(p.x, s.ui.unit) : p.x;
      lines.push([x, ...used.map((q) => p.y[q] ?? ''), p.formula ?? ''].map((v) => (typeof v === 'number' ? v.toPrecision(8) : v)).join(';'));
    }
    download(`sweep_${def.key}.csv`, lines.join('\n'), 'text/csv');
  }

  // ---------------------------------------------------------------- tolerance
  private buildTol(): HTMLElement {
    this.tolBody = el('tbody');
    this.tolSummary = el('div', { class: 'tol-summary' });
    this.tolStale = el('span', { class: 'stale-badge', title: tl('Die Geometrie wurde seit der Analyse geändert') }, [tl('veraltet')]);
    this.tolBtn = el('button', { type: 'button', class: 'btn primary' }, [icon('play'), tl('Analysieren')]) as HTMLButtonElement;
    this.tolBtn.addEventListener('click', () => this.runTol());
    const spec = (this.specInp = el('input', { type: 'text', inputmode: 'decimal', class: 'short', value: String(this.tolSpec), title: tl('Erlaubte Abweichung der Impedanz; leer: Wert aus dem Reiter Lagenaufbau (Angaben)') }) as HTMLInputElement);
    spec.addEventListener('change', () => {
      const v = parseNum(spec.value);
      if (!spec.value.trim()) this.tolSpecOwn = null;
      else if (v > 0) this.tolSpecOwn = v;
      this.renderTol();
    });
    return el('div', { class: 'page tol' }, [
      el('div', { class: 'toolbar-row' }, [
        this.tolBtn,
        el('label', {}, [tl('Spezifikation ± '), spec, el('span', { class: 'unit' }, ['%'])]),
        this.tolStale,
        el('span', { class: 'muted small' }, [tl('Empfindlichkeit per zentraler Differenz (Feldlöser), Worst-Case = Σ|∂Z/∂x·Δx|, RSS = √Σ(∂Z/∂x·Δx)²')]),
      ]),
      el('div', { class: 'tol-wrap' }, [
        this.tolSummary,
        el('table', { class: 'tol-table' }, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', {}, ['']),
              el('th', {}, ['Parameter']),
              el('th', {}, ['Nominal']),
              el('th', {}, [tl('± Toleranz')]),
              el('th', {}, ['∂Z / 1 %']),
              el('th', { class: 'bar-col' }, [tl('Beitrag ΔZ')]),
            ]),
          ]),
          this.tolBody,
        ]),
      ]),
    ]);
  }

  /** ± % of a parameter: typed in here, else the layer stack tab's thickness tolerance of a linked height, else the default */
  private tolOf(k: NumKey): { v: number; stack: boolean } {
    const own = this.tolValues[k];
    if (own !== undefined) return { v: own, stack: false };
    const st = this.stackTol()[k as 'h1' | 'h2' | 'hs'];
    if (st !== undefined) return { v: st, stack: true };
    return { v: TOL_DEFAULT[k] ?? 10, stack: false };
  }

  /** thickness tolerances of the linked heights that still follow the stackup */
  private stackTol(): Partial<Record<'h1' | 'h2' | 'hs', number>> {
    const s = this.store;
    const info = s.linkInfo();
    if (!info || 'error' in info) return {};
    // in the build-up of the link's zone (rigid-flex)
    const out = linkedTolerances(info.src.stack, info.src.idx, info.src.idx2);
    for (const k of Object.keys(out) as ('h1' | 'h2' | 'hs')[]) if (s.overrides.includes(k) || (info.values as Record<string, unknown>)[k] === undefined) delete out[k];
    return out;
  }

  private tolKeys(): NumKey[] {
    const p = this.store.params;
    return NUM_DEFS.filter((d) => d.visible(p) && d.sweepable && d.key !== 'offset' && !(d.key === 't' && p.t === 0)).map((d) => d.key);
  }

  /** the tolerance analysis of the shown geometry: started unless running or already done for it */
  startTol(): void {
    if (this.tolRunner.running || (this.tolParams && this.sens.length && sameParams(this.tolParams, this.store.params))) return;
    this.runTol();
  }

  private runTol(): void {
    const s = this.store;
    if (this.tolRunner.running) {
      this.tolRunner.cancel();
      this.setTolBusy(false);
      return;
    }
    const keys = this.tolKeys().filter((k) => this.tolEnabled[k] !== false);
    const q: Quantity = isDiff(s.params) ? 'zdiff' : 'z0';
    this.sens = [];
    this.tolParams = { ...s.params };
    this.nominal = NaN;
    this.setTolBusy(true);
    this.renderTol();
    this.tolRunner.run({ type: 'sens', params: { ...s.params }, keys, quantity: q, levels: [3, 4] }, (m) => {
      if (m.type === 'sens') {
        this.sens.push(m.result);
        this.renderTol();
      } else if (m.type === 'nominal') {
        this.nominal = m.z;
        this.renderTol();
      } else if (m.type === 'done' || m.type === 'error') {
        this.setTolBusy(false);
        if (m.type === 'error') toast(m.message, 'err');
      }
    });
  }

  private setTolBusy(b: boolean): void {
    this.tolBtn.replaceChildren(icon(b ? 'stop' : 'play'), b ? tl('Stopp') : tl('Analysieren'));
    this.tolBtn.classList.toggle('busy', b);
  }

  private renderTol(): void {
    const s = this.store;
    const p = s.params;
    const keys = this.tolKeys();
    const u = s.ui.unit;
    const contrib: { key: NumKey; dz: number }[] = [];
    for (const k of keys) {
      const sens = this.sens.find((x) => x.key === k);
      const tol = this.tolOf(k).v;
      if (sens && this.tolEnabled[k] !== false) contrib.push({ key: k, dz: Math.abs(sens.dzdx * Math.abs(sens.base) * tol / 100) });
    }
    if (document.activeElement !== this.specInp) this.specInp.value = fmt(this.tolSpec, 3);
    const maxC = Math.max(1e-9, ...contrib.map((c) => c.dz));
    this.tolBody.innerHTML = '';
    for (const k of keys) {
      const def = DEF_BY_KEY[k];
      const sens = this.sens.find((x) => x.key === k);
      const cb = el('input', { type: 'checkbox' }) as HTMLInputElement;
      cb.checked = this.tolEnabled[k] !== false;
      cb.addEventListener('change', () => {
        this.tolEnabled[k] = cb.checked;
        this.renderTol();
      });
      const tol = this.tolOf(k);
      const tinp = el('input', { type: 'text', inputmode: 'decimal', class: 'short', value: fmt(tol.v, 3) }) as HTMLInputElement;
      tinp.addEventListener('change', () => {
        // empty: back to the stackup's or the default tolerance
        if (!tinp.value.trim()) delete this.tolValues[k];
        else {
          const v = parseNum(tinp.value);
          if (v >= 0) this.tolValues[k] = v;
        }
        this.renderTol();
      });
      const src = tol.stack
        ? el('span', { class: 'link-mark from', title: tl('Dickentoleranz aus dem Reiter Lagenaufbau (Core und Prepreg über diesen Abstand). Eine Eingabe hier gilt nur für diese Analyse; leer lassen für den Wert aus dem Lagenaufbau.') }, [tl('Aufbau')])
        : null;
      const v = p[k];
      const nominal = def.kind === 'len' ? `${fmt(toUnit(v, u), 4)} ${UNIT_LABEL[u]}` : def.kind === 'angle' ? `${fmt(v, 3)}°` : fmt(v, 4);
      const c = contrib.find((x) => x.key === k);
      const per1 = sens ? sens.dzdx * Math.abs(sens.base) * 0.01 : NaN;
      const bar = el('div', { class: 'tbar' }, [el('div', { class: 'tbar-fill', style: `width:${c ? (100 * c.dz) / maxC : 0}%` })]);
      this.tolBody.append(
        el('tr', { class: cb.checked ? '' : 'off' }, [
          el('td', {}, [cb]),
          el('td', {}, [el('b', {}, [def.symbol(p)]), ' ', el('span', { class: 'muted' }, [def.label(p)])]),
          el('td', {}, [nominal]),
          el('td', {}, [tinp, el('span', { class: 'unit' }, ['%']), ...(src ? [' ', src] : [])]),
          el('td', { class: 'num' }, [sens ? `${per1 >= 0 ? '+' : ''}${fmt(per1, 3)} Ω` : this.tolRunner.running ? '…' : '–']),
          el('td', { class: 'bar-col' }, [el('div', { class: 'bar-cell' }, [bar, el('span', { class: 'num' }, [c ? `±${fmt(c.dz, 3)} Ω` : ''])])]),
        ]),
      );
    }
    if (!contrib.length) {
      this.tolSummary.innerHTML = tl('<div class="muted">Analyse starten, um Empfindlichkeiten und Streubereich zu berechnen.</div>');
      return;
    }
    const z0 = isFinite(this.nominal) ? this.nominal : this.sens[0] ? (this.sens[0].zPlus + this.sens[0].zMinus) / 2 : NaN;
    const wc = contrib.reduce((a, c) => a + c.dz, 0);
    const rss = Math.sqrt(contrib.reduce((a, c) => a + c.dz * c.dz, 0));
    const spec = (this.tolSpec / 100) * z0;
    const ok = (d: number) => (d <= spec ? 'good' : 'bad');
    this.tolSummary.innerHTML = tl`
      <div class="ts-item"><span>Nominal</span><b>${fmt(z0, 5)} Ω</b></div>
      <div class="ts-item ${ok(wc)}"><span>Worst Case</span><b>${fmt(z0 - wc, 4)} … ${fmt(z0 + wc, 4)} Ω</b><small>±${fmt(wc, 3)} Ω (±${fmt((100 * wc) / z0, 3)} %)</small></div>
      <div class="ts-item ${ok(rss)}"><span>Statistisch (RSS)</span><b>${fmt(z0 - rss, 4)} … ${fmt(z0 + rss, 4)} Ω</b><small>±${fmt(rss, 3)} Ω (±${fmt((100 * rss) / z0, 3)} %)</small></div>
      <div class="ts-item"><span>Spezifikation</span><b>±${fmt(this.tolSpec, 3)} % = ±${fmt(spec, 3)} Ω</b></div>`;
  }

  // ---------------------------------------------------------------- method
  private buildMethod(): HTMLElement {
    return el('div', { class: 'page method', html: METHOD_HTML });
  }

  sync(): void {
    const s = this.store;
    const p = s.params;
    this.tabSeg.sync();
    for (const [k, page] of Object.entries(this.pages)) page.style.display = k === s.ui.bottomTab ? '' : 'none';
    // sweep parameter choices
    if (this.lastUnit !== null && this.lastUnit !== s.ui.unit) this.convertRange(this.lastUnit);
    this.lastUnit = s.ui.unit;
    const ctx = `${p.topology}|${isDiff(p)}|${p.etchMode}|${p.mask}|${p.symmetric}`;
    if (ctx !== this.lastKeyCtx) {
      this.lastKeyCtx = ctx;
      const prev = this.sweepKey.value;
      this.sweepKey.innerHTML = '';
      for (const d of NUM_DEFS.filter((d) => d.visible(p) && d.sweepable)) this.sweepKey.append(el('option', { value: d.key }, [`${d.symbol(p)} – ${d.label(p)}`]));
      if ([...this.sweepKey.options].some((o) => o.value === prev)) this.sweepKey.value = prev;
      const qPrev = this.sweepQ.value;
      this.sweepQ.innerHTML = '';
      const qs: Quantity[] = isDiff(p) ? ['zdiff', 'zcomm', 'zodd', 'zeven', 'eeffOdd', 'eeffEven'] : ['z0', 'eeff'];
      for (const q of qs) this.sweepQ.append(el('option', { value: q }, [Q_LABEL[q]]));
      if (qs.includes(qPrev as Quantity)) this.sweepQ.value = qPrev;
      if (this.sweepKey.value !== prev || !this.sweepFrom.value) this.defaultRange();
      this.sens = [];
      this.tolParams = null;
    }
    const m = this.sweepMeta;
    this.sweepStale.hidden = !m || sameParams(m.params, p, m.key);
    this.tolStale.hidden = !this.tolParams || sameParams(this.tolParams, p);
    this.drawSweep();
    if (s.ui.bottomTab === 'tol') this.renderTol();
  }

  /** Re-express the sweep range in the new length unit instead of resetting it. */
  private convertRange(from: LengthUnit): void {
    const def = DEF_BY_KEY[this.sweepKey.value as NumKey];
    if (!def || def.kind !== 'len') return;
    const to = this.store.ui.unit;
    for (const inp of [this.sweepFrom, this.sweepTo]) {
      const v = parseNum(inp.value);
      if (isFinite(v)) inp.value = fmt(toUnit(fromUnit(v, from), to), 4);
    }
    const unit = this.pages.sweep?.querySelector('.sweep-unit');
    if (unit) unit.textContent = UNIT_LABEL[to];
  }
}

/** True when both parameter sets describe the same structure (optionally ignoring one key). */
function sameParams(a: Params, b: Params, ignore?: keyof Params): boolean {
  for (const k of Object.keys(b) as (keyof Params)[]) {
    if (k === ignore) continue;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

const METHOD_HTML = tl`
<div class="method-grid">
  <div>
    <h4>Numerischer Feldlöser</h4>
    <p>Der Querschnitt wird als zweidimensionales elektrostatisches Problem (quasi-TEM) gelöst:
    ∇·(ε<sub>r</sub>∇φ) = 0. Diskretisiert wird mit linearen finiten Elementen auf einem
    <b>randangepassten, gradierten Netz</b>: Trapezflanken, Lötstopplack-Konturen und alle Lagengrenzen
    liegen exakt auf Netzkanten. Zu Leiterkanten hin wird geometrisch verfeinert, um die Feldsingularität aufzulösen.</p>
    <p>Das Gleichungssystem wird mit vorkonditionierten konjugierten Gradienten (IC(0)) im Web Worker gelöst.
    Aus der Feldenergie folgt die Maxwell-Kapazitätsmatrix <b>C</b>; eine zweite Lösung ohne Dielektrika liefert
    <b>C₀</b> und daraus <b>L = μ₀ε₀·C₀⁻¹</b>.</p>
  </div>
  <div>
    <h4>Genauigkeit</h4>
    <p>Jede Lösung wird auf zwei Netzstufen berechnet und per <b>Richardson-Extrapolation</b> (Fehler ∝ h²)
    auf Netzweite null hochgerechnet. Validierung gegen exakte konforme Abbildungen (t = 0) und veröffentlichte Werte:</p>
    <table class="mini">
      <tr><th>Fall</th><th>Abweichung</th></tr>
      <tr><td>Stripline (Cohn), Stufen 3+4</td><td>0,01 %</td></tr>
      <tr><td>Stripline (Cohn), Stufen 5+6</td><td>0,001 %</td></tr>
      <tr><td>Gekoppelte Stripline Z<sub>odd</sub>/Z<sub>even</sub> (Cohn)</td><td>&lt; 0,03 %</td></tr>
      <tr><td>Broadside-Stripline (Cohn 1960), w/b ≥ 0,4</td><td>&lt; 0,01 %</td></tr>
      <tr><td>Rogers-Beispiele Broadside (RT/duroid 5880, 6002, 6006, TMM 10)</td><td>alle Stellen (0,01 Ω / 0,01 dB)</td></tr>
      <tr><td>Dicke Stripline (Wheeler 1978, Formel ±0,5 %)</td><td>≤ 0,5 %</td></tr>
      <tr><td>Microstrip mit Dicke (Hammerstad-Jensen)</td><td>≤ 0,3 %</td></tr>
    </table>
    <p><b>Live und präzise:</b> Während man zieht, rechnet die App auf den Stufen 1+2, nach dem Loslassen auf 2+3.
    Diese Live-Werte liegen typisch innerhalb von 0,05 %. <b>Präzise berechnen</b> (Strg+Enter) rechnet mit der gewählten
    Präzision. Mit <i>Auto</i> geschieht das nach jeder Änderung. Bereits präzise gerechnete Parameter-Sätze kommen
    aus dem Cache, etwa bei Rückgängig/Wiederholen.</p>
    <p class="muted">Der angezeigte <b>numerische Fehler</b> (±… Ω unter dem Ergebnis) schätzt nur den Restfehler der Diskretisierung
    ab. Die reale Genauigkeit begrenzen die Eingabedaten: ε<sub>r</sub> bei der Frequenz und die Fertigungsstreuung von
    Breite, Dicke und Höhe – deren Wirkung zeigt die <b>Toleranzanalyse</b>.</p>
  </div>
  <div>
    <h4>Differenzielle Größen</h4>
    <p>Aus <b>L</b> und <b>C</b> wird die Wellenwiderstandsmatrix <b>Z<sub>c</sub> = (LC)<sup>−½</sup>L</b> bestimmt.
    Daraus: Z<sub>diff</sub> = Z₁₁ + Z₂₂ − 2Z₁₂ und Z<sub>cm</sub> = (Z₁₁ + Z₂₂ + 2Z₁₂)/4 –
    korrekt auch bei asymmetrischem Lagenaufbau (Broadside). Bei symmetrischen Paaren gilt Z<sub>diff</sub> = 2Z<sub>odd</sub>,
    Z<sub>cm</sub> = Z<sub>even</sub>/2. Die modalen ε<sub>eff</sub> sind die Eigenwerte von <b>C₀⁻¹C</b>,
    das Nahnebensprechen folgt aus K<sub>b</sub> = ¼(C<sub>m</sub>/C + L<sub>m</sub>/L), das Fernnebensprechen
    aus der halben Laufzeitdifferenz der Moden, K<sub>f</sub> = (τ<sub>odd</sub> − τ<sub>even</sub>)/2.</p>
    <h4>Konventionen</h4>
    <ul>
      <li><b>H</b> wird jeweils von der Leiterunter- bzw. -oberkante zur Bezugsebene gemessen.</li>
      <li><b>W</b> bezieht sich auf die gewählte Seite des Trapezes (Basis, Mitte oder schmale Seite), <b>S</b> ebenso.</li>
      <li>Δ ist der Ätzrückgang je Flanke, θ der Flankenwinkel zur Horizontalen, Ätzfaktor = T/Δ. Δ = 0 bzw. θ = 90° ergibt ein Rechteck.</li>
      <li>Lötstopplack: C₁ über Substrat, C₂ über und seitlich am Leiter, C₃ zwischen den Leitern.</li>
    </ul>
  </div>
  <div>
    <h4>Gehachte Bezugsflächen</h4>
    <p>Eine gitterförmige Fläche (Hatch) wiederholt sich entlang der Leitung. Gerechnet wird eine <b>3D-Gitterzelle</b>
    zwischen zwei Spiegelebenen (Länge P/2 bei 90°, P/√2 bei 45°) mit finiter Integration auf einem Rechteckgitter:
    Elektrostatik für <b>C</b> und <b>C₀</b>, Magnetostatik mit idealen Leitern für <b>L</b> – das Magnetfeld greift
    stärker durch die Öffnungen als das elektrische, daher gilt mit Hatch L·C₀ ≠ μ₀ε₀.</p>
    <p>Dieselbe Zelle ohne Öffnungen dient als Bezug: ihr Verhältnis überträgt die Wirkung auf das genaue 2D-Ergebnis,
    Netzfehler der Zelle heben sich so weitgehend auf. Bei 45° liegen die Stege als Treppe auf dem Gitter; zwischen den
    zwei nächsten darstellbaren Stegbreiten wird interpoliert. Die Leiterverluste folgen aus der Wheeler-Regel auf dem
    Gitter (Oberflächen verschieben), getrennt für Fläche und Leiter; das Kanal-Tool übernimmt beide Faktoren.</p>
    <p class="muted">Quasi-statisch: gültig, solange das Raster klein gegen die Wellenlänge ist. Angezeigt wird der Mittelwert
    über die Zelle – ist das Raster groß gegen den Abstand zur Fläche, schwankt die Impedanz entlang der Leitung.
    Live mit grober, präzise mit feinerer Zelle (Unterschied typisch unter 0,3 %). Das Feldbild ist ein Schnitt durch die
    elektrische Lösung der Zelle, die Lage des Schnitts stellt der Schieber unter der Draufsicht ein; es ist so grob wie
    die Zelle. Das Crosstalk-Tool rechnet mit massiven Flächen.</p>
  </div>
  <div>
    <h4>Näherungsformeln zum Vergleich</h4>
    <ul>
      <li><b>Microstrip:</b> Hammerstad-Jensen mit Dickenkorrektur, IPC-2141; Paare nach Kirschning-Jansen
      (Breitenkorrektur für T, Flankenkapazität im Odd-Mode).</li>
      <li><b>Lötstopplack und Embedded:</b> Korrektur der effektiven Permittivität je Mode.</li>
      <li><b>Stripline:</b> Cohn (exakt für T = 0), Wheeler für dicke Leiter. Asymmetrische Lagen und
      versetzte Paare werden als Summe der Kapazitäten beider Hälften gerechnet.</li>
      <li><b>Broadside:</b> Odd-Mode-Wandmodell mit der Mittelebene als elektrischer Wand; bei T = 0, homogen und ohne
      Versatz zusätzlich Cohn 1960 (exakte Abbildung). Für reale Kupferdicken taugt Cohn nicht: schon 5 µm ändern
      Z<sub>diff</sub> um einige Prozent, 35 µm um 10–25 %.</li>
    </ul>
    <p class="muted">Formeln setzen rechteckige Leiter voraus; Trapeze gehen mit ihrer mittleren Breite ein.
    Typische Abweichung zum Feldlöser: unter 1 % (Microstrip, Stripline), 1–3 % bei Paaren in geschichteten Medien.</p>
  </div>
  <div>
    <h4>Bedienung</h4>
    <ul>
      <li>Zahlenfelder: Pfeiltasten ↑/↓ (Shift ×10, Alt ×0,1), Mausrad bei Fokus, Rechenausdrücke wie <code>0.2+0.05</code>,
      Einheiten wie <code>5mil</code> oder <code>35um</code>, bei der Kupferdicke auch <code>1oz</code>.</li>
      <li>Im Querschnitt: Leiterkanten ziehen ändert W bzw. S, Leiter ziehen ändert Höhe bzw. Abstand. Mausrad zoomt, Ziehen verschiebt;
      <kbd>F</kbd> oder Doppelklick schaltet den Auto-Zoom wieder ein.</li>
      <li><kbd>Strg</kbd>+<kbd>Enter</kbd>: präzise berechnen · <kbd>Strg</kbd>+<kbd>Z</kbd> / <kbd>Strg</kbd>+<kbd>Y</kbd>: Rückgängig / Wiederholen.</li>
      <li>Der Zustand steckt in der URL – „Teilen“ kopiert einen Link mit allen Parametern.</li>
      <li><b>Einfach</b> blendet alles außer Leiter, Dielektrikum und Ergebnis aus; die Experten-Einstellungen gelten dabei weiter.</li>
    </ul>
  </div>
</div>`;
