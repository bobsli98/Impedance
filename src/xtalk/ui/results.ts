// Right panel of the crosstalk page: NEXT and FEXT, the crosstalk limit with
// the spacing search, and the line figures.

import type { XStore } from '../store';
import { X_LEVELS } from '../store';
import type { XSolve, XParams } from '../types';
import type { XAnalysis } from '../mtl';
import { C0 } from '../mtl';
import type { XBatch } from '../client';
import { findSpacing, metricOf, spacingKey, type XMetric, type SpacingKey } from '../search';
import { condName } from '../solve';
import { victimOf } from '../geometry';
import { fmt, fmtLen, UNIT_LABEL } from '../../app/units';
import { el, icon, toast } from '../../ui/dom';
import type { Stage } from '../../app/solverClient';
import { tl } from '../../i18n';
import { parseNum } from '../../ui/numText';

const SIMPLE_ITEMS = new Set(['Z Aggressor', 'Z Victim', tl('Laufzeit t_d'), 'L_sat', 'K_b', 'NEXT', 'FEXT']);
export const METRIC_LABEL: Record<XMetric, string> = { next: 'NEXT', fext: 'FEXT', max: 'NEXT & FEXT' };
/** the figure compared with the limit, in running text */
export const METRIC_SHORT: Record<XMetric, string> = { next: 'NEXT', fext: 'FEXT', max: 'Maximum' };
const SPACING_SYM: Record<SpacingKey, string> = { gap: 'D', offset: 'X', hs: 'Hₛ' };

/** percent with sensible digits */
export const pct = (v: number): string => {
  const x = v * 100;
  if (Math.abs(x) < 5e-4) return '0';
  return (x < 0 ? '−' : '') + fmt(Math.abs(x), 3);
};

export class XResults {
  readonly root: HTMLElement;
  private hero: HTMLElement;
  private status = el('span', { class: 'chip status' });
  private nextVal = el('div', { class: 'xt-num' });
  private fextVal = el('div', { class: 'xt-num' });
  private nextSub = el('div', { class: 'xt-sub' });
  private fextSub = el('div', { class: 'xt-sub' });
  private nextBar = el('div', { class: 'xt-bar' }, [el('i')]);
  private fextBar = el('div', { class: 'xt-bar' }, [el('i')]);
  private heroSub = el('div', { class: 'hero-sub' });
  private grid = el('div', { class: 'kv-grid' });
  private matrices = el('div', { class: 'xt-mats' });
  private matCard: HTMLElement;
  private notes = el('div', { class: 'via-warn' });
  private info = el('div', { class: 'solver-info adv' });
  private limitInput: HTMLInputElement;
  private metricSel: HTMLSelectElement;
  private limitDev = el('div', { class: 'target-dev xt-limit-dev' });
  private findBtn: HTMLButtonElement;
  private progress = el('div', { class: 'target-progress' });
  private findLabel = el('span', { class: 'xt-find-label' });
  /** neighbouring layers: search the layer distance Hₛ or the lateral offset X */
  private spacingSel: HTMLSelectElement;
  private last: { sol: XSolve; an: XAnalysis; key: string; stage: Stage } | null = null;
  private error: string | null = null;
  private busy: Stage | null = null;
  /** the cross-section key of the current inputs */
  currentKey: () => string = () => '';
  onPrecise: () => void = () => {};

  constructor(private store: XStore, private batch: XBatch) {
    const col = (label: string, title: string, val: HTMLElement, sub: HTMLElement, bar: HTMLElement) =>
      el('div', { class: 'xt-col', title }, [el('div', { class: 'xt-lbl' }, [label]), val, sub, bar]);
    this.hero = el('section', { class: 'card hero xt-hero' }, [
      el('div', { class: 'hero-top' }, [el('div', { class: 'hero-label' }, [tl('Übersprechen auf das Victim')]), this.status]),
      el('div', { class: 'xt-cols' }, [
        col('NEXT', tl('Near-End Crosstalk: Spitzenwert am nahen Ende des Victims (auf der Seite des Aggressor-Treibers), bezogen auf den Aggressor-Sprung'), this.nextVal, this.nextSub, this.nextBar),
        col('FEXT', tl('Far-End Crosstalk: Spitzenwert am fernen Ende des Victims, bezogen auf den Aggressor-Sprung'), this.fextVal, this.fextSub, this.fextBar),
      ]),
      this.heroSub,
    ]);
    this.limitInput = el('input', { type: 'text', inputmode: 'decimal', class: 'target-input' }) as HTMLInputElement;
    const commit = () => {
      const v = parseNum(this.limitInput.value.replace('%', ''));
      if (isFinite(v) && v > 0) store.setUI({ limit: v });
      this.sync();
    };
    this.limitInput.addEventListener('change', commit);
    this.limitInput.addEventListener('keydown', (e) => e.key === 'Enter' && commit());
    this.metricSel = el('select', { class: 'target-key xt-metric', title: tl('Welcher Wert den Grenzwert einhalten muss') }) as HTMLSelectElement;
    for (const k of ['max', 'next', 'fext'] as XMetric[]) this.metricSel.append(el('option', { value: k }, [METRIC_LABEL[k]]));
    this.metricSel.addEventListener('change', () => store.setUI({ metric: this.metricSel.value as XMetric }));
    this.spacingSel = el('select', { class: 'target-key xt-spacing', title: tl('Was die Suche verändert: den kleinsten Wert, bei dem der Grenzwert eingehalten ist') }) as HTMLSelectElement;
    this.spacingSel.append(
      el('option', { value: 'hs', title: tl('Kleinste Dicke des Dielektrikums zwischen den beiden Signallagen') }, [tl('Lagenabstand Hₛ')]),
      el('option', { value: 'offset', title: tl('Kleinster seitlicher Versatz der Leiter zwischen den Lagen') }, [tl('Versatz X')]),
    );
    this.spacingSel.addEventListener('change', () => store.setUI({ spacingBy: this.spacingSel.value === 'offset' ? 'offset' : 'hs' }));
    this.findBtn = el('button', { type: 'button', class: 'btn primary' }, [icon('target'), tl('Abstand finden')]) as HTMLButtonElement;
    this.findBtn.addEventListener('click', () => this.runSearch());
    this.setSearching(false);
    const limit = el('section', { class: 'card target' }, [
      el('header', { class: 'card-head' }, [el('h3', {}, [tl('Grenzwert')])]),
      el('div', { class: 'target-row' }, [this.metricSel, el('span', { class: 'xt-le' }, ['≤']), this.limitInput, el('span', { class: 'unit' }, ['%'])]),
      el('div', { class: 'target-row' }, [this.limitDev]),
      el('div', { class: 'target-row' }, [this.findLabel, this.spacingSel, this.findBtn]),
      this.progress,
    ]);
    this.matCard = el('section', { class: 'card adv xt-mat-card' }, [el('header', { class: 'card-head' }, [el('h3', {}, [tl('Leitungsmatrizen')])]), this.matrices]);
    this.root = el('div', { class: 'results' }, [
      this.hero,
      limit,
      el('section', { class: 'card' }, [el('header', { class: 'card-head' }, [el('h3', {}, [tl('Kennwerte')])]), this.grid]),
      this.matCard,
      this.notes,
      this.info,
    ]);
  }

  setBusy(stage: Stage | null): void {
    this.busy = stage;
    this.syncStatus();
  }

  setResult(sol: XSolve, an: XAnalysis, key: string, stage: Stage): void {
    this.last = { sol, an, key, stage };
    this.error = null;
    this.sync();
  }

  setError(msg: string): void {
    this.error = msg;
    this.sync();
  }

  get analysis(): XAnalysis | null {
    return this.last?.an ?? null;
  }

  private syncStatus(): void {
    const current = !!this.last && this.last.key === this.currentKey();
    const precise = current && this.last!.stage === 'final';
    const b = this.busy;
    this.status.className = 'chip status ' + (b ? (b === 'final' ? 'refining' : 'busy') : this.error ? 'error' : precise ? 'done' : 'live');
    this.status.textContent = b === 'final' ? tl('präzise …') : b ? 'live …' : this.error ? tl('Fehler') : precise ? tl('präzise') : 'live';
    this.status.title = precise || b ? '' : tl('Klicken: präzise rechnen (Strg+Enter)');
    this.status.onclick = precise || b ? null : () => this.onPrecise();
  }

  cancelSearch(): void {
    if (!this.batch.running) return;
    this.batch.cancel();
    this.setSearching(false);
    this.progress.textContent = '';
  }

  private setSearching(on: boolean): void {
    this.findBtn.classList.toggle('busy', on);
    // between layers the choice of what to search stands next to it
    const stacked = spacingKey(this.store.params) !== 'gap';
    this.findBtn.replaceChildren(icon(on ? 'stop' : 'target'), on ? tl('Abbrechen') : stacked ? tl('Finden') : tl('Abstand finden'));
  }

  private runSearch(): void {
    const s = this.store;
    if (this.batch.running) {
      this.cancelSearch();
      this.progress.textContent = tl('Abgebrochen');
      return;
    }
    const p = { ...s.params };
    const key = spacingKey(p, s.ui.spacingBy);
    const sym = SPACING_SYM[key];
    const u = s.ui.unit;
    const limit = s.ui.limit / 100;
    this.setSearching(true);
    this.progress.textContent = tl('Suche …');
    let n = 0;
    const lv = X_LEVELS[s.ui.precision];
    findSpacing(p, s.ui.metric, limit, (q, levels) => this.batch.solve(q, levels), { coarse: [2, 3], fine: lv }, (x, v) => {
      n++;
      this.progress.textContent = tl`Schritt ${n}: ${sym} ${fmtLen(x, u)} ${UNIT_LABEL[u]} → ${pct(v)} %`;
    }, key)
      .then((r) => {
        this.setSearching(false);
        this.progress.textContent = '';
        // the profile may have changed meanwhile: apply only to the same inputs
        if (JSON.stringify(s.params) !== JSON.stringify(p)) {
          toast(tl`Ergebnis verworfen: die Eingaben haben sich während der Suche geändert (${sym} ${fmtLen(r.value, u)} ${UNIT_LABEL[u]})`, 'err');
          return;
        }
        const value = key === 'offset' ? Math.sign(p.offset || 1) * r.value : r.value;
        s.setParams({ [key]: value } as Partial<XParams>);
        const xv = `${sym} = ${fmtLen(r.value, u)} ${UNIT_LABEL[u]}`;
        // linked to the stackup: the layer distance is now a local value
        const local = key === 'hs' && s.link && s.overrides.includes('hs') ? tl(' · weicht vom Lagenaufbau ab') : '';
        if (r.ok) toast(`${xv} → ${METRIC_SHORT[s.ui.metric]} ${pct(r.achieved)} %${local}`);
        else toast(`${r.message ?? tl('Grenzwert nicht genau erreicht')} – ${xv}${isFinite(r.achieved) ? `, ${pct(r.achieved)} %` : ''}`, 'err');
      })
      .catch((e: Error) => {
        this.setSearching(false);
        this.progress.textContent = '';
        if (e.message) toast(tl('Fehler: ') + e.message, 'err');
      });
  }

  sync(): void {
    const s = this.store;
    const p = s.params;
    const u = s.ui.unit;
    const L = (v: number) => `${fmtLen(v, u, 4)} ${UNIT_LABEL[u]}`;
    const expert = s.ui.level === 'expert';
    this.syncStatus();
    if (document.activeElement !== this.limitInput) this.limitInput.value = fmt(s.ui.limit, 3);
    this.metricSel.value = s.ui.metric;
    const key = spacingKey(p, s.ui.spacingBy);
    this.findLabel.textContent = tl('kleinster Abstand D');
    this.findLabel.classList.toggle('hidden', key !== 'gap');
    this.spacingSel.classList.toggle('hidden', key === 'gap');
    this.spacingSel.value = s.ui.spacingBy;
    if (!this.batch.running) this.setSearching(false);
    this.findBtn.title =
      key === 'gap'
        ? tl('Sucht den kleinsten Abstand D, bei dem das Übersprechen den Grenzwert einhält (mehrere Querschnitte parallel)')
        : key === 'hs'
          ? tl('Sucht die kleinste Dicke Hₛ des Dielektrikums zwischen den Lagen, bei der das Übersprechen den Grenzwert einhält. Die Abstände zu den Bezugsflächen bleiben.')
          : tl('Sucht den kleinsten seitlichen Versatz X zwischen den Lagen, bei dem das Übersprechen den Grenzwert einhält');

    if (this.error) {
      this.nextVal.innerHTML = this.fextVal.innerHTML = '<span class="err">—</span>';
      this.nextSub.textContent = this.fextSub.textContent = '';
      this.heroSub.textContent = this.error;
      this.hero.classList.remove('stale');
      this.grid.replaceChildren();
      this.notes.replaceChildren();
      this.limitDev.textContent = '';
      return;
    }
    if (!this.last) {
      this.nextVal.innerHTML = this.fextVal.innerHTML = '<span class="muted">…</span>';
      return;
    }
    const { sol, an } = this.last;
    const f = an.fig;
    const stale = this.last.key !== this.currentKey();
    this.hero.classList.toggle('stale', stale);
    const mv = (v: number) => (Math.abs(v) * 100 < 5e-4 ? '0 mV' : `${fmt(Math.abs(v) * p.swing, 3)} mV`);
    const num = (e: HTMLElement, v: number) => {
      const t = pct(v);
      e.innerHTML = `${t}<span class="unit">%</span>`;
      // small values have many digits: shrink instead of overflowing the column
      e.classList.toggle('long', t.length >= 6);
      e.classList.toggle('xlong', t.length >= 7);
    };
    num(this.nextVal, f.nextSigned);
    num(this.fextVal, f.fextSigned);
    this.nextSub.textContent = mv(f.next);
    this.fextSub.textContent = mv(f.fext);
    this.nextSub.title = tl`bei ${fmt(p.swing, 4)} mV Signalhub; Spitze nach ${fmt(f.nextAt, 3)} ps`;
    this.fextSub.title = tl`bei ${fmt(p.swing, 4)} mV Signalhub; Spitze nach ${fmt(f.fextAt, 3)} ps`;
    const lim = s.ui.limit / 100;
    const bar = (b: HTMLElement, v: number) => {
      const r = v / lim;
      const i = b.firstElementChild as HTMLElement;
      i.style.width = `${Math.min(100, r * 100)}%`;
      b.className = 'xt-bar ' + (r <= 0.8 ? 'good' : r <= 1 ? 'warn' : 'bad');
      b.title = tl`${fmt(r * 100, 3)} % des Grenzwerts ${fmt(s.ui.limit, 3)} %`;
    };
    bar(this.nextBar, f.next);
    bar(this.fextBar, f.fext);
    const term = { matched: tl('angepasst'), series: tl('Serienabschluss'), custom: tl('eigene Abschlüsse') }[p.term];
    this.heroSub.textContent = `ℓ ${L(p.len)} · t_r ${fmt(p.rise, 3)} ps · ${term}`;
    this.heroSub.title = tl`Netzfehler etwa ±${fmt(Math.max(sol.relErr, 1e-5) * 100, 1)} % (Kopplung, aus zwei Netzstufen geschätzt)`;
    // limit
    const m = metricOf(f, s.ui.metric);
    const ratio = m / lim;
    this.limitDev.className = 'target-dev xt-limit-dev ' + (ratio <= 0.8 ? 'good' : ratio <= 1 ? 'warn' : 'bad');
    this.limitDev.innerHTML =
      ratio <= 1
        ? tl`✓ eingehalten <span>· ${METRIC_SHORT[s.ui.metric]} ${pct(m)} % = ${fmt(ratio * 100, 3)} % des Grenzwerts</span>`
        : tl`✗ überschritten <span>· ${METRIC_SHORT[s.ui.metric]} ${pct(m)} % = ${fmt(ratio, 3)}× Grenzwert</span>`;

    // figures
    const c = f.coupling;
    const lay = sol.layout;
    const v = victimOf(p);
    const items: [string, string, string?, string?][] = [];
    items.push(['Z Aggressor', `${fmt(f.zA, 4, true)} Ω`, lay.aggDiff ? tl('Differenzielle Impedanz des Aggressors in dieser Anordnung') : tl('Impedanz des Aggressors in dieser Anordnung (die anderen Leitungen auf Masse)')]);
    items.push(['Z Victim', `${fmt(f.zV, 4, true)} Ω`, v.diff ? tl('Differenzielle Impedanz des Victims') : tl('Impedanz des Victims')]);
    items.push(['NEXT', mv(f.next), tl`Spitze am nahen Ende nach ${fmt(f.nextAt, 3)} ps`]);
    items.push(['FEXT', mv(f.fext), tl`Spitze am fernen Ende nach ${fmt(f.fextAt, 3)} ps`]);
    items.push([tl('Laufzeit t_d'), `${fmt(f.td, 4, true)} ps`, tl`Laufzeit über die gekoppelte Länge (${fmt(c.tpd, 4)} ps/mm)`]);
    items.push(['L_sat', L(f.lsat), tl('Sättigungslänge t_r/(2·t_pd): ab dieser Länge erreicht NEXT seinen Höchstwert K_b')]);
    items.push(['K_b', `${pct(c.kb)} %`, tl('Rückwärts-Koppelkoeffizient (Lm/L + Cm/C)/4 eines Aggressors: NEXT bei gesättigter Länge und angepassten Enden. Das Vorzeichen folgt der Polarität (bei Paaren: welche Leitung näher liegt).')]);
    items.push(['K_f', Math.abs(c.kf * 1000) < 0.005 ? '≈ 0 ps/m' : `${fmt(c.kf * 1000, 4, true)} ps/m`, tl('Vorwärts-Koppelkoeffizient ½(Cm/C − Lm/L)·t_pd: FEXT ≈ K_f·ℓ/t_r. In homogenem Dielektrikum (Stripline) null.')]);
    if (f.cmNext !== undefined) {
      items.push([tl('NEXT Gleichtakt'), `${pct(f.cmNext)} %`, tl('Gleichtakt-Spannung (V₊ + V₋)/2 am nahen Ende des Victim-Paars')]);
      items.push([tl('FEXT Gleichtakt'), `${pct(f.cmFext ?? 0)} %`, tl('Gleichtakt-Spannung am fernen Ende des Victim-Paars')]);
    }
    items.push(['Cm/C', `${pct(c.cm)} %`, tl('Kapazitive Kopplung: Koppelkapazität bezogen auf die Eigenkapazität')]);
    items.push(['Lm/L', `${pct(c.lm)} %`, tl('Induktive Kopplung: Gegeninduktivität bezogen auf die Eigeninduktivität')]);
    const md = an.modal;
    const eeff = [...md.eeff].sort((a, b) => a - b);
    const same = eeff[eeff.length - 1] - eeff[0] < 1e-3 * eeff[0];
    const eeffText = same ? tl`${fmt(eeff[0], 4)} (alle gleich)` : eeff.length > 3 ? tl`${fmt(eeff[0], 4)} … ${fmt(eeff[eeff.length - 1], 4)} (${eeff.length} Moden)` : eeff.map((e) => fmt(e, 4)).join(' / ');
    items.push([tl('εeff Moden'), eeffText, tl`Effektive Permittivität der Ausbreitungsmoden: ${eeff.map((e) => fmt(e, 4)).join(' / ')}. Unterschiedliche Werte: inhomogenes Dielektrikum, FEXT ≠ 0`, 'wide']);
    if (!lay.stacked) {
      // H: to the nearest plane (between two planes the closer one)
      const h = p.topology === 'stripline' ? Math.min(p.h1, p.symmetric ? p.h1 : p.h2) : p.h1;
      items.push(['D / H', fmt(p.gap / h, 3), tl('Abstand bezogen auf die Höhe über der nächsten Bezugsebene (Faustregel: D ≥ 3·H für wenig Kopplung)')]);
    }
    const shown = expert ? items : items.filter(([k]) => SIMPLE_ITEMS.has(k));
    this.grid.replaceChildren(...shown.map(([k, val, t, cls]) => el('div', { class: 'kv ' + (cls ?? ''), title: t ?? '' }, [el('span', {}, [k]), el('b', {}, [val])])));

    // L and C matrices
    const n = md.n;
    const names = Array.from({ length: n }, (_, i) => condName(lay, i));
    const table = (title: string, M: ArrayLike<number>, scale: number, unit: string) => {
      const head = el('tr', {}, [el('th', {}, [unit]), ...names.map((nm) => el('th', {}, [nm]))]);
      // larger matrices: fewer digits so that they fit the panel
      const digits = n > 4 ? 3 : 4;
      const rows = names.map((nm, i) => el('tr', {}, [el('th', {}, [nm]), ...names.map((_, j) => el('td', { class: i === j ? 'diag' : '' }, [fmt(M[i * n + j] * scale, digits)]))]));
      return el('div', { class: 'xt-mat' + (n > 4 ? ' dense' : '') }, [el('div', { class: 'xt-mat-title' }, [title]), el('table', {}, [head, ...rows])]);
    };
    if (expert) {
      this.matrices.replaceChildren(
        table(tl('Kapazität C'), sol.C, 1e12, 'pF/m'),
        table(tl('Induktivität L'), md.L, 1e9, 'nH/m'),
        el('div', { class: 'xt-mat-note muted' }, [tl`L = C₀⁻¹/c², c = ${fmt(C0 / 1e6, 4)} mm/ns; Nebendiagonale von C negativ (Maxwell-Form)`]),
      );
    }
    this.matCard.style.display = expert ? '' : 'none';

    // notes
    const notes: string[] = [];
    // with a second aggressor, NEXT saturates at twice K_b
    const two = lay.conds.some((cc) => cc.role === 'a2');
    const kbAll = Math.max(Math.abs(c.kb) * (two ? 2 : 1), 1e-12);
    if (p.len < f.lsat && p.term === 'matched')
      notes.push(tl`Die gekoppelte Länge (${L(p.len)}) ist kürzer als die Sättigungslänge ${L(f.lsat)}: NEXT erreicht nur ${fmt(Math.min(100, (f.next / kbAll) * 100), 3)} % ${two ? tl('von 2·K_b (zwei Aggressoren)') : tl('von K_b')}.`);
    if (lay.aggDiff !== lay.vicDiff && Math.abs(c.kb) < 1e-5 && f.next < 1e-5)
      notes.push(tl('Symmetrische Anordnung: die beiden Leiter des Paars koppeln gleich stark und gegenphasig, ihre Beiträge heben sich auf.'));
    if (same) notes.push(tl('Homogenes Dielektrikum: alle Moden laufen gleich schnell, kapazitive und induktive Kopplung heben sich am fernen Ende auf. FEXT ist sehr klein.'));
    if (p.topology === 'microstrip' && f.fext > f.next) notes.push(tl('Microstrip: FEXT wächst mit der Länge und kürzerer Anstiegszeit; eingebettete Lagen oder Stripline senken es stark.'));
    if (p.guard && p.term !== 'matched') notes.push(tl('Guard-Leiterbahn: ideal an Masse angenommen (Vias in kurzen Abständen); eine schwach angebundene Guard kann Übersprechen auch erhöhen.'));
    else if (p.guard) notes.push(tl('Guard-Leiterbahn: ideal an Masse angenommen (Vias in kurzen Abständen entlang der Leitung).'));
    if (p.term === 'series') notes.push(tl('Serienabschluss: die fernen Enden sind offen, FEXT steigt dort bis auf das Doppelte, und auch der reflektierte Aggressor spricht über. NEXT läuft in den angepassten Treiber.'));
    this.notes.replaceChildren(...notes.map((t) => el('div', { class: 'warn-item info' }, ['ℹ ', t])));
    this.info.innerHTML = tl`<span>Netz ±${fmt(Math.max(sol.relErr, 1e-5) * 100, 1)} %</span><span>Stufen ${sol.levels.join('+')}</span><span>${sol.nodes} Knoten</span><span>${fmt(sol.ms, 3)} ms</span><span>${n} Leiter</span><span>${an.waves.count} Zeitschritte</span>`;
  }
}
