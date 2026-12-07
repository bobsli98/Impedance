// Right panel of the channel page: the eye opening, the figures at the
// Nyquist frequency and from the TDR, the elements with their impedance,
// delay and reflection, and what does not fit together.

import type { ChStore } from '../store';
import type { ChEval } from '../evaluate';
import { zOfRho } from '../model';
import { riseOf } from './bottom';
import { fmt, fmtLen, UNIT_LABEL } from '../../app/units';
import { el } from '../../ui/dom';
import { tl } from '../../i18n';

const SIMPLE_ITEMS = new Set([tl('|S21| bei f_N'), tl('|S11| bei f_N'), 'Z min (TDR)', 'Z max (TDR)', tl('Laufzeit'), tl('Länge'), tl('Übersprechen (XT)'), tl('Auge mit XT')]);

/** traffic light of the eye: height as part of the step, width as part of the UI */
export const eyeClass = (h: number): 'good' | 'warn' | 'bad' => (h >= 0.5 ? 'good' : h >= 0.2 ? 'warn' : 'bad');
const widthClass = (w: number): 'good' | 'warn' | 'bad' => (w >= 0.6 ? 'good' : w >= 0.3 ? 'warn' : 'bad');

export class ChResults {
  readonly root: HTMLElement;
  private hero: HTMLElement;
  private status = el('span', { class: 'chip status' });
  private hVal = el('div', { class: 'xt-num' });
  private wVal = el('div', { class: 'xt-num' });
  private hSub = el('div', { class: 'xt-sub' });
  private wSub = el('div', { class: 'xt-sub' });
  private hBar = el('div', { class: 'xt-bar' }, [el('i')]);
  private wBar = el('div', { class: 'xt-bar' }, [el('i')]);
  private heroSub = el('div', { class: 'hero-sub' });
  private grid = el('div', { class: 'kv-grid' });
  private table = el('table', { class: 'ch-table' });
  private notes = el('div', { class: 'via-warn' });
  private ev: ChEval | null = null;
  private hi: string | null = null;
  private sel: string | null = null;
  onHover: (id: string | null) => void = () => {};
  onSelect: (id: string) => void = () => {};

  constructor(private store: ChStore) {
    const col = (label: string, title: string, val: HTMLElement, sub: HTMLElement, bar: HTMLElement) =>
      el('div', { class: 'xt-col', title }, [el('div', { class: 'xt-lbl' }, [label]), val, sub, bar]);
    this.hero = el('section', { class: 'card hero xt-hero ch-hero' }, [
      el('div', { class: 'hero-top' }, [el('div', { class: 'hero-label' }, [tl('Augenöffnung am Port 2')]), this.status]),
      el('div', { class: 'xt-cols' }, [
        col(tl('HÖHE'), tl('Vertikale Öffnung im besten Abtastpunkt: kleinste „1“ minus größte „0“, bezogen auf den einfallenden Sprung'), this.hVal, this.hSub, this.hBar),
        col(tl('BREITE'), tl('Wie lange das Auge um den besten Abtastpunkt offen bleibt, als Anteil des Bitintervalls (UI)'), this.wVal, this.wSub, this.wBar),
      ]),
      this.heroSub,
    ]);
    this.table.addEventListener('pointerover', (e) => {
      const id = (e.target as Element).closest('tr[data-id]')?.getAttribute('data-id') ?? null;
      this.onHover(id);
    });
    this.table.addEventListener('pointerleave', () => this.onHover(null));
    this.table.addEventListener('click', (e) => {
      const id = (e.target as Element).closest('tr[data-id]')?.getAttribute('data-id');
      if (id) this.onSelect(id);
    });
    this.root = el('div', { class: 'results' }, [
      this.hero,
      el('section', { class: 'card' }, [el('header', { class: 'card-head' }, [el('h3', {}, [tl('Kennwerte')])]), this.grid]),
      el('section', { class: 'card' }, [el('header', { class: 'card-head' }, [el('h3', {}, [tl('Elemente')])]), this.table]),
      this.notes,
    ]);
  }

  set(ev: ChEval, busy: boolean): void {
    this.ev = ev;
    const empty = !ev.params.elements.length;
    this.status.className = 'chip status ' + (empty ? 'live' : ev.error ? 'error' : busy || !ev.complete ? 'busy' : 'done');
    this.status.textContent = empty ? tl('leer') : ev.error ? tl('Fehler') : busy || !ev.complete ? tl('rechnet …') : tl('fertig');
    this.sync();
  }

  setHighlight(id: string | null): void {
    if (id === this.hi) return;
    this.hi = id;
    for (const tr of this.table.querySelectorAll('tr[data-id]')) tr.classList.toggle('hi', tr.getAttribute('data-id') === id);
  }

  setSelected(id: string | null): void {
    this.sel = id;
    for (const tr of this.table.querySelectorAll('tr[data-id]')) tr.classList.toggle('sel', tr.getAttribute('data-id') === id);
  }

  sync(): void {
    const ev = this.ev;
    if (!ev) return;
    const s = this.store;
    const u = s.ui.unit;
    const expert = s.ui.level === 'expert';
    const p = ev.params;
    const an = ev.an;
    const dd = p.diff ? 'dd' : '';
    // hero
    if (an) {
      const e = an.eye;
      this.hVal.innerHTML = `${fmt(e.height * 100, 3)}<span class="unit">%</span>`;
      this.wVal.innerHTML = `${fmt((e.width / e.ui) * 100, 3)}<span class="unit">% UI</span>`;
      const hx = an.summary.eyeHX;
      if (an.xt && hx !== undefined) {
        this.hSub.textContent = tl`mit XT ${fmt(hx * 100, 3)} %`;
        this.hSub.title = tl('Augenhöhe mit dem Übersprechen (XT) der Aggressoren im ungünstigsten Fall (Bitfolge und Phase)');
        this.hSub.className = 'xt-sub xtc-' + eyeClass(hx);
      } else {
        this.hSub.textContent = tl`Pegel ${fmt(e.level * 100, 3)} %`;
        this.hSub.title = tl('Pegel am Ausgang nach dem Einschwingen, bezogen auf den einfallenden Sprung');
        this.hSub.className = 'xt-sub';
      }
      this.wSub.textContent = tl`${fmt(e.width, 3)} ps von ${fmt(e.ui, 4)} ps`;
      const bar = (b: HTMLElement, v: number, cls: string) => {
        (b.firstElementChild as HTMLElement).style.width = `${Math.max(0, Math.min(100, v * 100))}%`;
        b.className = 'xt-bar ' + cls;
      };
      bar(this.hBar, e.height, eyeClass(e.height));
      bar(this.wBar, e.width / e.ui, widthClass(e.width / e.ui));
      this.hero.classList.remove('stale');
    } else {
      this.hVal.innerHTML = this.wVal.innerHTML = ev.error && p.elements.length ? '<span class="err">—</span>' : '<span class="muted">…</span>';
      this.hSub.textContent = this.wSub.textContent = '';
      for (const b of [this.hBar, this.wBar]) (b.firstElementChild as HTMLElement).style.width = '0';
    }
    this.heroSub.textContent = !p.elements.length ? tl('Links Leiterbahnen, Vias, Leitungen oder Bauteile anfügen') : ev.error ?? `PRBS7 · ${fmt(p.rate, 4)} Gbit/s · t_r ${fmt(p.rise, 3)} ps · ${p.diff ? `Diff ${fmt(p.zRefDiff, 4)} Ω` : `SE ${fmt(p.zRef, 4)} Ω`}`;
    this.heroSub.classList.toggle('err', !!ev.error && p.elements.length > 0);

    // figures
    const items: [string, string, string?][] = [];
    if (an) {
      const sm = an.summary;
      items.push([tl`|S21| bei f_N`, `${fmt(sm.il, 3)} dB`, tl`Einfügedämpfung |S${dd}21| bei der Nyquist-Frequenz ${fmt(sm.fN, 3)} GHz (halbe Datenrate)`]);
      items.push([tl`|S11| bei f_N`, `${fmt(sm.rl, 3)} dB`, tl`Reflexion |S${dd}11| bei ${fmt(sm.fN, 3)} GHz; unter −15 dB gilt meist als gut angepasst`]);
      items.push(['Z min (TDR)', `${fmt(sm.zmin, 4)} Ω`, tl('Kleinste Impedanz im TDR über den Hin- und Rücklauf (mit der eingestellten Anstiegszeit)')]);
      items.push(['Z max (TDR)', `${fmt(sm.zmax, 4)} Ω`, tl('Größte Impedanz im TDR über den Hin- und Rücklauf')]);
      if (an.xt) {
        items.push([tl('Übersprechen (XT)'), `${fmt(an.xt.x * 100, 3)} %`, tl('Wie weit die Aggressoren das Auge im ungünstigsten Fall schließen: Bandbreite ihres Rauschens bei ungünstigster Bitfolge und Phase, bezogen auf den einfallenden Sprung')]);
        items.push([tl('Auge mit XT'), `${fmt((sm.eyeHX ?? 0) * 100, 3)} %`, tl('Augenhöhe abzüglich des Übersprechens (XT)')]);
      }
      items.push([tl('Laufzeit'), `${fmt(sm.delay, 4)} ps`, tl('Summe der Laufzeiten aller Elemente')]);
      const len = p.elements.reduce((a, e) => a + (e.kind === 'trace' || e.kind === 'line' ? e.len : 0), 0);
      items.push([tl('Länge'), `${fmtLen(len, u, 4)} ${UNIT_LABEL[u]}`, tl('Leiterbahnen und Leitungen (ohne Vias)')]);
      const lt = ev.items.reduce((a, it) => a + (it.loss?.total ?? 0), 0), lc = ev.items.reduce((a, it) => a + (it.loss?.cond ?? 0), 0);
      items.push([tl('Leiter bei f_N'), p.cond ? `${fmt(lc, 3)} dB` : tl('aus'), tl('Dämpfung der Leiter (Skin-Effekt, Rauheit) aller Leiterbahnen und Leitungen bei f_N, angepasst gerechnet')]);
      items.push([tl('Dielektrikum bei f_N'), `${fmt(lt - lc, 3)} dB`, tl('Dämpfung durch tan δ aller Leiterbahnen und Leitungen bei f_N, angepasst gerechnet')]);
      items.push(['f_N', `${fmt(sm.fN, 3)} GHz`, tl('Nyquist-Frequenz: halbe Datenrate')]);
      items.push(['UI', `${fmt(sm.ui, 4)} ps`, tl('Bitintervall 1/Datenrate')]);
      const r = riseOf(an.time.t, an.time.v2, an.eye.level);
      items.push([tl('t_r Ausgang'), r !== null ? `${fmt(r, 3)} ps` : '–', tl('10–90-%-Anstiegszeit am Port 2 (am Eingang: die eingestellte)')]);
      let rmax = 0;
      an.time.t.forEach((t, i) => t >= 0 && t <= 2 * sm.delay && (rmax = Math.max(rmax, Math.abs(an.time.rho[i]))));
      items.push(['|ρ| max', `${fmt(rmax * 100, 3)} %`, tl`Größte Reflexion im TDR (ρ = ±${fmt(rmax * 100, 3)} % entspricht ${fmt(zOfRho(rmax, ev.z0) * ev.zk, 4)} bzw. ${fmt(zOfRho(-rmax, ev.z0) * ev.zk, 4)} Ω)`]);
    }
    const shown = expert ? items : items.filter(([k]) => SIMPLE_ITEMS.has(k));
    this.grid.replaceChildren(...shown.map(([k, v, t]) => el('div', { class: 'kv', title: t ?? '' }, [el('span', {}, [k.replace('S21', `S${dd}21`).replace('S11', `S${dd}11`)]), el('b', {}, [v])])));
    this.grid.style.display = shown.length ? '' : 'none';

    // elements
    const head = el('tr', {}, [el('th', {}, ['#']), el('th', {}, [tl('Element')]), el('th', { title: p.diff ? tl('Differenzielle Impedanz') : tl('Impedanz') }, [p.diff ? 'Zdiff' : 'Z']), el('th', { title: tl('Laufzeit') }, ['τ']), el('th', { title: tl`Dämpfung bei f_N = ${fmt(p.rate / 2, 3)} GHz (dB), angepasst gerechnet: Leiter und Dielektrikum` }, ['IL']), el('th', { title: tl('Reflexion am Anfang des Elements gegen das Element davor') }, ['Γ'])]);
    const rows = ev.items.map((it, i) => {
      const state = it.error ? 'err' : it.warn ? 'warn' : it.pending ? 'busy' : '';
      const g = it.gamma;
      const gCls = g === null ? '' : Math.abs(g) >= 0.1 ? 'bad' : Math.abs(g) >= 0.05 ? 'warn' : '';
      const name = el('td', { class: 'name', title: it.label }, [el('div', {}, [it.label]), el('div', { class: 'sub' }, [[it.kindLabel, it.layerText, it.xtUsed ? 'XT' : ''].filter(Boolean).join(' · ')])]);
      return el('tr', { 'data-id': it.el.id, class: [state, it.el.id === this.hi ? 'hi' : '', it.el.id === this.sel ? 'sel' : ''].join(' '), title: it.error ?? it.warn ?? '' }, [
        el('td', { class: 'idx' }, [String(i + 1)]),
        name,
        el('td', {}, [it.pending ? '…' : it.z !== null ? fmt(it.z, 4) : '–']),
        el('td', {}, [it.pending ? '…' : it.delay !== null ? fmt(it.delay, 3) : '–']),
        el('td', { title: it.loss ? tl`Leiter ${fmt(it.loss.cond, 3)} dB · Dielektrikum ${fmt(it.loss.total - it.loss.cond, 3)} dB` : '' }, [it.pending ? '…' : it.loss ? fmt(it.loss.total, 2) : '–']),
        el('td', { class: gCls, title: g !== null ? `${fmt(g * 100, 3)} %` : '' }, [g === null ? '–' : Math.abs(g) < 0.001 ? '0 %' : `${g > 0 ? '+' : '−'}${fmt(Math.abs(g) * 100, 2)} %`]),
      ]);
    });
    this.table.replaceChildren(head, ...rows);
    if (!rows.length) this.table.append(el('tr', {}, [el('td', { colspan: '6', class: 'muted' }, [tl('Noch keine Elemente')])]));

    // notes
    const notes: [string, string][] = [];
    ev.items.forEach((it, i) => {
      if (it.error) notes.push(['err', `${it.kindLabel} ${i + 1}: ${it.error}`]);
      else if (it.warn) notes.push(['warn', `${it.kindLabel} ${i + 1}: ${it.warn}`]);
      if (!it.error && it.xtWarn) notes.push(['warn', tl`${it.kindLabel} ${i + 1}, Aggressor: ${it.xtWarn}`]);
    });
    ev.items.forEach((it, i) => {
      if (it.el.kind === 'via' && it.layerIn === null && !it.error) notes.push(['info', tl`Via ${i + 1} nutzt einen eigenen Lagenaufbau: ob es auf den richtigen Lagen liegt, wird nicht geprüft.`]);
    });
    const worst = ev.items.reduce<{ i: number; g: number }>((a, it, i) => (it.gamma !== null && Math.abs(it.gamma) > Math.abs(a.g) ? { i, g: it.gamma } : a), { i: -1, g: 0 });
    if (Math.abs(worst.g) >= 0.1)
      notes.push(['warn', tl`Die größte Stoßstelle liegt am Anfang von Element ${worst.i + 1} (${ev.items[worst.i].label}): ${fmt(Math.abs(worst.g) * 100, 3)} % Reflexion.`]);
    if (an && an.eye.height < 0.2) notes.push(['warn', an.eye.height > 0 ? tl('Das Auge ist fast geschlossen: Stoßstellen verringern, Leitungen kürzen, Datenrate senken oder Entzerrung vorsehen.') : tl('Das Auge ist geschlossen: Stoßstellen verringern, Leitungen kürzen, Datenrate senken oder Entzerrung vorsehen.')]);
    if (an?.xt && an.summary.eyeHX !== undefined && an.eye.height >= 0.2 && an.summary.eyeHX < 0.2) {
      const worst = an.xt.parts.reduce((a, q) => (q.hi - q.lo > a.hi - a.lo ? q : a));
      const fext = worst.dir === 'fext';
      notes.push(['warn', tl`Mit Übersprechen ist das Auge ${an.summary.eyeHX > 0 ? tl('fast ') : ''}geschlossen. Am meisten trägt Element ${ev.items.findIndex((it) => it.el.id === worst.id) + 1} bei: Abstand vergrößern, gekoppelte Länge kürzen${fext ? tl(', Stripline statt Microstrip (kaum Fernübersprechen)') : ''} oder Schirmleiter vorsehen.`]);
    }
    if (an?.xt) notes.push(['info', tl('Übersprechen: Aggressoren mit Datenrate, Anstiegszeit und Hub des Kanals, ungünstigste Bitfolge und Phase je Aggressor, ungedämpft bis Port 2 (sicher abgeschätzt).')]);
    if (p.diff && ev.items.length) notes.push(['info', tl('Differenziell im Gegentakt gerechnet (je Leitung Zdiff/2); Modenkonversion durch Unsymmetrie ist nicht enthalten.')]);
    if (ev.items.length && !p.cond) notes.push(['info', tl('Leiterverluste sind ausgeschaltet: |S21| und das Auge sind zu günstig, besonders bei langen Leitungen und hohen Datenraten.')]);
    this.notes.replaceChildren(...notes.map(([c, t]) => el('div', { class: 'warn-item ' + c }, [c === 'info' ? 'ℹ ' : '⚠ ', t])));
  }
}
