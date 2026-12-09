import type { Params } from '../core/types';
import type { ComputeResult, Quantity } from '../core/compute';
import { estimate } from '../core/analytic';
import { isDiff, hatchOn } from '../core/structure';
import { C0 } from '../core/solve';
import { PRECISION_LEVELS, type Store } from '../app/store';
import type { BatchRunner, Stage } from '../app/solverClient';
import { NUM_DEFS, DEF_BY_KEY, isShown, type NumKey } from '../app/paramDefs';
import { fmt, fmtLen, UNIT_LABEL } from '../app/units';
import { el, icon, toast, toggle } from './dom';
import { tl } from '../i18n';
import { parseNum } from './numText';

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** line parameters shown in simple mode */
const SIMPLE_ITEMS = new Set(['εeff', tl('Laufzeit'), 'L′', 'C′', 'Z_odd', 'Z_cm', 'εeff odd', tl('Laufzeit odd'), tl('Z massiv'), 'Δ Hatch']);

export class ResultsPanel {
  readonly root: HTMLElement;
  private hero: HTMLElement;
  private heroLabel: HTMLElement;
  private heroValue: HTMLElement;
  private heroSub: HTMLElement;
  private statusChip: HTMLElement;
  private targetBox: HTMLElement;
  private grid: HTMLElement;
  private formulas: HTMLElement;
  private info: HTMLElement;
  private last: { r: ComputeResult; params: Params; stage: Stage } | null = null;
  private error: string | null = null;
  private targetInput!: HTMLInputElement;
  private targetKey!: HTMLSelectElement;
  private targetBtn!: HTMLButtonElement;
  private targetDev!: HTMLElement;
  private targetProgress!: HTMLElement;
  private preciseBtn: HTMLButtonElement;
  private autoToggle: { root: HTMLElement; sync: () => void };
  private busy: Stage | null = null;
  /** start the precise solver */
  onPrecise: () => void = () => {};

  constructor(private store: Store, private batch: BatchRunner) {
    this.heroLabel = el('div', { class: 'hero-label' });
    this.heroValue = el('div', { class: 'hero-value' });
    this.heroSub = el('div', { class: 'hero-sub' });
    this.statusChip = el('span', { class: 'chip status' });
    this.preciseBtn = el('button', { type: 'button', class: 'btn precise', title: tl('Feines Netz mit der gewählten Präzision rechnen (Strg+Enter)') }) as HTMLButtonElement;
    this.preciseBtn.addEventListener('click', () => this.onPrecise());
    this.autoToggle = toggle('Auto', () => store.ui.autoPrecise, (v) => {
      store.setUI({ autoPrecise: v });
      if (v) this.onPrecise();
    }, tl('Präzise Rechnung nach jeder Änderung automatisch starten'));
    this.autoToggle.root.classList.add('small');
    this.hero = el('section', { class: 'card hero' }, [
      el('div', { class: 'hero-top' }, [this.heroLabel, this.statusChip]),
      this.heroValue,
      this.heroSub,
      el('div', { class: 'hero-actions adv' }, [this.preciseBtn, this.autoToggle.root]),
    ]);
    this.targetBox = this.buildTarget();
    this.grid = el('div', { class: 'kv-grid' });
    this.formulas = el('div', { class: 'formulas' });
    this.info = el('div', { class: 'solver-info adv' });
    this.root = el('div', { class: 'results' }, [
      this.hero,
      this.targetBox,
      el('section', { class: 'card' }, [el('header', { class: 'card-head' }, [el('h3', {}, [tl('Leitungsparameter')])]), this.grid]),
      el('section', { class: 'card adv' }, [el('header', { class: 'card-head' }, [el('h3', {}, [tl('Vergleich mit Formeln')])]), this.formulas]),
      this.info,
    ]);
  }

  private targetQuantity(): Quantity {
    return isDiff(this.store.params) ? 'zdiff' : 'z0';
  }

  private buildTarget(): HTMLElement {
    const s = this.store;
    this.targetInput = el('input', { type: 'text', inputmode: 'decimal', class: 'target-input' }) as HTMLInputElement;
    const commit = () => {
      const v = parseNum(this.targetInput.value);
      if (isFinite(v) && v > 0) s.setUI(isDiff(s.params) ? { targetDiff: v } : { target: v });
      this.sync();
    };
    this.targetInput.addEventListener('change', commit);
    this.targetInput.addEventListener('keydown', (e) => e.key === 'Enter' && commit());
    this.targetKey = el('select', { class: 'target-key', title: tl('Parameter, der variiert wird') }) as HTMLSelectElement;
    this.targetBtn = el('button', { type: 'button', class: 'btn primary' }, [icon('target'), tl('Anpassen')]) as HTMLButtonElement;
    this.targetBtn.addEventListener('click', () => this.runTarget());
    this.targetDev = el('div', { class: 'target-dev' });
    this.targetProgress = el('div', { class: 'target-progress' });
    return el('section', { class: 'card target' }, [
      el('header', { class: 'card-head' }, [el('h3', {}, [tl('Zielimpedanz')])]),
      el('div', { class: 'target-row' }, [
        el('label', { class: 'target-label' }, [el('span', { class: 'tq' }), this.targetInput, el('span', { class: 'unit' }, ['Ω'])]),
        this.targetDev,
      ]),
      // the parameter to vary on a row of its own: its name (e.g. „S – Abstand (Kante–Kante)“) stays readable
      el('div', { class: 'target-row target-act' }, [this.targetKey, this.targetBtn]),
      this.targetProgress,
    ]);
  }

  /** stop a running target search (another profile is shown now) */
  cancelTarget(): void {
    if (!this.batch.running) return;
    this.batch.cancel();
    this.targetBtn.classList.remove('busy');
    this.targetProgress.textContent = '';
  }

  private runTarget(): void {
    const s = this.store;
    if (this.batch.running) {
      this.batch.cancel();
      this.targetBtn.classList.remove('busy');
      this.targetProgress.textContent = tl('Abgebrochen');
      return;
    }
    const key = this.targetKey.value as NumKey;
    const target = isDiff(s.params) ? s.ui.targetDiff : s.ui.target;
    const q = this.targetQuantity();
    const p0 = { ...s.params };
    this.targetBtn.classList.add('busy');
    this.targetProgress.textContent = tl('Suche …');
    let steps = 0;
    // hatched planes: between the steps the unit cell is solved again, which takes a while
    let lastStep = performance.now();
    let stepText = tl('Suche …');
    const hatch = hatchOn(p0);
    const tick = hatch
      ? window.setInterval(() => {
          if (!this.targetBtn.classList.contains('busy')) return window.clearInterval(tick);
          if (performance.now() - lastStep > 1200) this.targetProgress.textContent = tl`${stepText} · gehachte Fläche wird gerechnet …`;
        }, 400)
      : 0;
    const done = () => {
      if (tick) window.clearInterval(tick);
      this.targetBtn.classList.remove('busy');
    };
    // polish on the chosen precision, so the precise result afterwards hits the target
    const levels = PRECISION_LEVELS[s.ui.precision];
    this.batch.run({ type: 'target', params: p0, key, quantity: q, target, levels }, (m) => {
      if (m.type === 'targetStep') {
        steps++;
        const def = DEF_BY_KEY[key];
        const xv = def.kind === 'len' ? `${fmtLen(m.x, s.ui.unit)} ${UNIT_LABEL[s.ui.unit]}` : fmt(m.x, 4);
        stepText = tl`Schritt ${steps}: ${def.symbol(p0)} = ${xv} → ${fmt(m.z, 5)} Ω`;
        this.targetProgress.textContent = stepText;
        lastStep = performance.now();
      } else if (m.type === 'target') {
        done();
        const r = m.result;
        s.setParams({ [key]: r.value } as Partial<Params>);
        this.onPrecise();
        this.targetProgress.textContent = '';
        const def = DEF_BY_KEY[key];
        const xv = def.kind === 'len' ? `${fmtLen(r.value, s.ui.unit)} ${UNIT_LABEL[s.ui.unit]}` : fmt(r.value, 4);
        if (r.ok) toast(`${def.symbol(p0)} = ${xv} → ${fmt(r.achieved, 5)} Ω`);
        else toast(`${r.message ?? tl('Kein exaktes Ergebnis')} (${fmt(r.achieved, 4)} Ω)`, 'err');
      } else if (m.type === 'error') {
        done();
        this.targetProgress.textContent = '';
        toast(tl('Fehler: ') + m.message, 'err');
      }
    });
  }

  setBusy(busy: boolean, stage: Stage | null): void {
    this.busy = busy ? stage : null;
    this.syncStatus();
  }

  private isPrecise(): boolean {
    return !!this.last && this.last.stage === 'final' && JSON.stringify(this.last.params) === JSON.stringify(this.store.params);
  }

  private syncStatus(): void {
    const busy = this.busy;
    const precise = this.isPrecise();
    this.statusChip.className = 'chip status ' + (busy ? (busy === 'final' ? 'refining' : 'busy') : this.error ? 'error' : precise ? 'done' : 'live');
    this.statusChip.textContent = busy === 'final' ? tl('präzise …') : busy ? 'live …' : this.error ? tl('Fehler') : precise ? tl('präzise') : 'live';
    const b = this.preciseBtn;
    b.replaceChildren();
    b.disabled = busy === 'final' || precise || !!this.error;
    b.classList.toggle('done', precise && busy !== 'final');
    b.classList.toggle('running', busy === 'final');
    if (busy === 'final') b.append(el('span', { class: 'spinner' }), tl('Rechnet …'));
    else if (precise) b.append(icon('check'), tl('Aktuell'));
    else b.append(icon('zap'), tl('Präzise berechnen'));
    this.autoToggle.sync();
  }

  setResult(r: ComputeResult, params: Params, stage: Stage): void {
    this.last = { r, params, stage };
    this.error = null;
    this.sync();
  }

  setError(msg: string): void {
    this.error = msg;
    this.sync();
  }

  sync(): void {
    const s = this.store;
    const p = s.params;
    const diff = isDiff(p);
    this.syncStatus();
    // target controls
    const tq = this.targetBox.querySelector('.tq')!;
    tq.textContent = diff ? 'Z_diff' : 'Z₀';
    const tv = diff ? s.ui.targetDiff : s.ui.target;
    if (document.activeElement !== this.targetInput) this.targetInput.value = fmt(tv, 4);
    const expert = s.ui.level === 'expert';
    const keys = NUM_DEFS.filter((d) => d.sweepable && isShown(d, p, expert) && d.kind === 'len' && d.key !== 'offset' && d.key !== 'hatchOffset');
    const prev = this.targetKey.value;
    this.targetKey.innerHTML = '';
    for (const d of keys) this.targetKey.append(el('option', { value: d.key }, [`${d.symbol(p)} – ${d.label(p)}`]));
    if (keys.some((k) => k.key === prev)) this.targetKey.value = prev;
    else this.targetKey.value = diff && p.topology !== 'broadside' ? 's' : 'w';

    if (this.error) {
      this.heroValue.innerHTML = `<span class="err">—</span>`;
      this.heroSub.textContent = this.error;
      return;
    }
    if (!this.last) {
      this.heroLabel.textContent = diff ? tl('Differenzielle Impedanz') : tl('Wellenwiderstand Z₀');
      this.heroValue.innerHTML = '<span class="muted">…</span>';
      return;
    }
    const { r, params } = this.last;
    const b = r.best;
    const lastDiff = b.nCond === 2;
    const z = lastDiff ? b.zdiff! : b.z0;
    this.heroLabel.textContent = lastDiff ? tl('Differenzielle Impedanz') : tl('Wellenwiderstand Z₀');
    const stale = JSON.stringify(params) !== JSON.stringify(p);
    this.hero.classList.toggle('stale', stale);
    this.heroValue.innerHTML = `${fmt(z, 5, true)}<span class="unit">Ω</span>`;
    const unc = isFinite(r.relErr) ? r.relErr * z : NaN;
    // the numerical error of the solution only; what the manufacturing spread does is in the tolerance analysis
    this.heroSub.innerHTML = tl`${this.last.stage === 'final' ? tl('Präzise') : tl('Live-Ergebnis')} · numerischer Fehler ±${fmt(Math.max(unc, 0.0005), 1)} Ω <span class="muted">(${fmt(r.relErr * 100, 1)} %)</span>`;
    this.heroSub.title =
      tl('Geschätzter numerischer Fehler der Feldlösung (Unterschied der Netzstufen nach Richardson-Extrapolation). ') +
      tl('Nicht enthalten: Fertigungsstreuung von Breite, Dicke, Höhe und εr – die zeigt die Toleranzanalyse unten.');
    // hatched planes: where the value stands
    const hs = r.hatch;
    let hatchNote = '';
    if (r.hatchError) hatchNote = tl`<div class="hatch-note err">Gehachte Fläche nicht berechenbar (${esc(r.hatchError)}): Wert für massive Fläche</div>`;
    else if (r.hatchPending) hatchNote = tl`<div class="hatch-note pending"><span class="spinner"></span>Gehachte Fläche wird gerechnet … Wert für massive Fläche</div>`;
    else if (hs?.approx) hatchNote = tl`<div class="hatch-note pending"><span class="spinner"></span>Hatch-Wirkung geschätzt (letzte Zellrechnung), wird nachgerechnet …</div>`;
    else if (hs) {
      const zs = lastDiff ? hs.solid.zdiff! : hs.solid.z0;
      hatchNote = tl`<div class="hatch-note">mit gehachter Fläche · massiv ${fmt(zs, 4, true)} Ω (${z >= zs ? '+' : '−'}${fmt(Math.abs(z - zs), 3)} Ω)${hs.level === 'live' ? tl(' · Hatch-Zelle grob') : ''}</div>`;
    }
    this.heroSub.insertAdjacentHTML('beforeend', hatchNote);

    // target deviation
    if (lastDiff === diff) {
      const dev = z - tv;
      const rel = dev / tv;
      const cls = Math.abs(rel) < 0.01 ? 'good' : Math.abs(rel) < 0.05 ? 'warn' : 'bad';
      this.targetDev.className = 'target-dev ' + cls;
      this.targetDev.innerHTML =
        Math.abs(dev) < 5e-4
          ? tl`✓ <span>getroffen</span>`
          : `${dev >= 0 ? '+' : '−'}${fmt(Math.abs(dev), 3)} Ω <span>(${rel >= 0 ? '+' : '−'}${fmt(Math.abs(rel) * 100, 2)} %)</span>`;
    }

    // key values
    const items: [string, string, string?, string?][] = [];
    const ee = b.eeff;
    const delayPsMm = (Math.sqrt(lastDiff ? b.eeffOdd! : ee) / C0) * 1e9; // ps per mm
    if (lastDiff) {
      items.push(['Z_odd', `${fmt(b.zodd!, 5, true)} Ω`, tl('Odd-Mode-Impedanz (= Z_diff/2)')]);
      items.push(['Z_even', `${fmt(b.zeven!, 5, true)} Ω`, tl('Even-Mode-Impedanz')]);
      items.push(['Z_cm', `${fmt(b.zcomm!, 5, true)} Ω`, tl('Gleichtaktimpedanz (= Z_even/2)')]);
      const k = (b.zeven! - b.zodd!) / (b.zeven! + b.zodd!);
      items.push([tl('Kopplung k'), fmt(k, 4, true), tl('Kopplungsfaktor (Z_even − Z_odd)/(Z_even + Z_odd)')]);
      items.push(['εeff odd', fmt(b.eeffOdd!, 5, true)]);
      items.push(['εeff even', fmt(b.eeffEven!, 5, true)]);
      const delayEven = (Math.sqrt(b.eeffEven!) / C0) * 1e9;
      items.push([tl('Laufzeit odd'), `${fmt(delayPsMm, 4, true)} ps/mm`, `${fmt(delayPsMm * 25.4, 4, true)} ps/inch`]);
      items.push([tl('Laufzeit even'), `${fmt(delayEven, 4, true)} ps/mm`, `${fmt(delayEven * 25.4, 4, true)} ps/inch`]);
      const [L11, L12, , L22] = b.L;
      const [C11, C12, , C22] = b.C;
      const kb = 0.25 * (Math.abs(C12) / Math.sqrt(C11 * C22) + Math.abs(L12) / Math.sqrt(L11 * L22));
      items.push(['NEXT', `${fmt(kb * 100, 3, true)} %`, tl('Sättigendes Nahnebensprechen K_b = ¼(C_m/C + L_m/L) aus den Matrizen')]);
      // far-end crosstalk: half the odd/even delay difference (zero in a homogeneous dielectric)
      const kf = (delayPsMm - delayEven) / 2;
      items.push(['FEXT K_f', `${fmt(kf, 3, true)} ps/mm`, tl('Fernnebensprechen: V_FEXT/V ≈ K_f · Länge / Anstiegszeit (0 bei homogenem Dielektrikum)')]);
      items.push(['L₁₁ / L₁₂', `${fmt(L11 * 1e6, 4, true)} / ${fmt(L12 * 1e6, 4, true)} nH/mm`, tl('Induktivitätsmatrix'), 'wide']);
      items.push(['C₁₁ / C₁₂', `${fmt(C11 * 1e9, 4, true)} / ${fmt(C12 * 1e9, 4, true)} pF/mm`, tl('Maxwell-Kapazitätsmatrix'), 'wide']);
    } else {
      items.push(['εeff', fmt(ee, 5, true), tl('Effektive Permittivität')]);
      items.push(['v/c', fmt(1 / Math.sqrt(ee), 4, true), tl('Ausbreitungsgeschwindigkeit relativ zu c₀')]);
      items.push([tl('Laufzeit'), `${fmt(delayPsMm, 4, true)} ps/mm`, `${fmt(delayPsMm * 25.4, 4, true)} ps/inch`]);
      items.push(['L′', `${fmt(b.L[0] * 1e6, 4, true)} nH/mm`, tl('Induktivitätsbelag')]);
      items.push(['C′', `${fmt(b.C[0] * 1e9, 4, true)} pF/mm`, tl('Kapazitätsbelag')]);
      items.push([tl('C′ (Luft)'), `${fmt(b.C0[0] * 1e9, 4, true)} pF/mm`]);
      const lam = 1000 * (C0 / 1e9) / Math.sqrt(ee);
      items.push([tl('λ bei 1 GHz'), `${fmt(lam, 4, true)} mm`]);
      items.push([tl('λ/10 bei 1 GHz'), `${fmt(lam / 10, 4, true)} mm`, tl('Grenze für „elektrisch kurz“')]);
    }
    if (hs) {
      const sb = hs.solid;
      const zs = lastDiff ? sb.zdiff! : sb.z0;
      const ratio = (a: number, b: number) => `× ${fmt(a / b, 4, true)}`;
      const L = (m: number[]) => (lastDiff ? m[0] - m[1] : m[0]);
      const C = (m: number[]) => (lastDiff ? m[0] - m[1] : m[0]);
      const sg = z >= zs ? '+' : '−';
      items.push([tl('Z massiv'), `${fmt(zs, 5, true)} Ω`, tl('Dieselbe Leitung über massiven Flächen')], [
        'Δ Hatch',
        `${sg}${fmt((Math.abs(z - zs) / zs) * 100, 3, true)} %`,
        tl`Änderung der Impedanz durch die Öffnungen der gehachten Fläche: ${sg}${fmt(Math.abs(z - zs), 4)} Ω`,
      ]);
      items.push([tl('L′ / massiv'), ratio(L(b.L), L(sb.L)), lastDiff ? tl('Odd-Mode-Induktivität gegen massive Flächen') : tl('Induktivitätsbelag gegen massive Flächen: das Magnetfeld greift durch die Öffnungen')]);
      items.push([tl('C′ / massiv'), ratio(C(b.C), C(sb.C)), lastDiff ? tl('Odd-Mode-Kapazität gegen massive Flächen') : tl('Kapazitätsbelag gegen massive Flächen')]);
      const lo = hs.corr.loss;
      const plane = lastDiff ? lo.planeOdd ?? lo.planeSe : lo.planeSe;
      const trace = lastDiff ? lo.traceOdd ?? lo.traceSe : lo.traceSe;
      items.push([tl('Verlust Fläche'), `× ${fmt(plane, 3, true)}`, tl('Leiterverluste in der Referenzfläche gegen massiv (Strom drängt sich in die Stege) – wirkt im Kanal-Tool')]);
      items.push([tl('Verlust Leiter'), `× ${fmt(trace, 3, true)}`, tl('Leiterverluste in der Leiterbahn gegen massive Flächen')]);
    }
    this.grid.innerHTML = '';
    const shown = expert ? items : items.filter(([k]) => SIMPLE_ITEMS.has(k));
    for (const [k, v, t, c] of shown) this.grid.append(el('div', { class: 'kv ' + (c ?? ''), title: t ?? '' }, [el('span', {}, [k]), el('b', {}, [v])]));

    // formula comparison
    const est = estimate(params);
    this.formulas.innerHTML = '';
    const tbl = el('table', { class: 'ftable' });
    tbl.append(el('tr', {}, [el('th', {}, [tl('Methode')]), el('th', {}, [lastDiff ? 'Z_diff' : 'Z₀']), el('th', {}, [tl('Abw.')])]));
    // the formulas know only solid planes: compared with the solid-plane field result
    const zRef = hs ? (lastDiff ? hs.solid.zdiff! : hs.solid.z0) : z;
    if (hs) tbl.append(el('tr', { class: 'solver' }, [el('td', {}, [tl('Feldlöser mit Hatch')]), el('td', {}, [`${fmt(z, 5, true)} Ω`]), el('td', {}, ['—'])]));
    tbl.append(
      el('tr', { class: 'solver' }, [el('td', {}, [hs ? tl('Feldlöser, massiv') : tl('Feldlöser (FEM)')]), el('td', {}, [`${fmt(zRef, 5, true)} Ω`]), el('td', {}, ['—'])]),
    );
    for (const e of est) {
      const ez = lastDiff ? e.zdiff : e.z0;
      if (ez === undefined) continue;
      const dev = (ez - zRef) / zRef;
      const cls = Math.abs(dev) < 0.01 ? 'good' : Math.abs(dev) < 0.04 ? 'warn' : 'bad';
      tbl.append(
        el('tr', { title: e.note ?? '' }, [
          el('td', {}, [e.method, e.note ? el('span', { class: 'note' }, [' *']) : null]),
          el('td', {}, [`${fmt(ez, 4)} Ω`]),
          el('td', { class: cls }, [`${dev >= 0 ? '+' : ''}${fmt(dev * 100, 2)} %`]),
        ]),
      );
    }
    this.formulas.append(tbl);
    const notes = est.filter((e) => e.note).map((e) => e.note!);
    if (notes.length) this.formulas.append(el('div', { class: 'muted small' }, ['* ' + notes.join(' · ')]));
    if (hs) this.formulas.append(el('div', { class: 'muted small' }, [tl('Die Formeln gelten für massive Flächen.')]));

    // solver info
    const lv = r.levels.join('+');
    this.info.innerHTML = tl`<span>${fmt(r.fine.nodes / 1000, 3)}k Knoten</span><span>Stufen ${lv}</span><span>${fmt(r.ms, 3)} ms</span><span>Richardson-extrapoliert</span>`;
    if (hs && !hs.approx)
      this.info.innerHTML += tl`<span>Hatch-Zelle ${hs.level === 'fine' ? tl('fein') : tl('grob')}: ${fmt(hs.corr.nodes / 1000, 3)}k Unbekannte, ${fmt(hs.corr.ms / 1000, 2)} s</span>`;
  }
}
