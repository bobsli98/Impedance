import type { Params, Topology } from '../core/types';
import type { Store } from '../app/store';
import { NUM_DEFS, type NumDef, type NumKey, TOPOLOGY_LABEL, isShown } from '../app/paramDefs';
import { MATERIALS, MASK_MATERIALS, topologyDefaults } from '../app/defaults';
import { toUnit, fromUnit, UNIT_LABEL, fmt, fmtLen, OZ_MM, type LengthUnit } from '../app/units';
import { isDiff, trapWidths, etchDelta } from '../core/structure';
import { el, segmented, toggle } from './dom';

const TOPO_ICONS: Record<Topology, string> = {
  microstrip: `<svg viewBox="0 0 64 40"><rect x="4" y="32" width="56" height="4" class="cu"/><rect x="4" y="16" width="56" height="16" class="die"/><path d="M24 16l2-4h12l2 4z" class="cu"/></svg>`,
  embedded: `<svg viewBox="0 0 64 40"><rect x="4" y="32" width="56" height="4" class="cu"/><rect x="4" y="10" width="56" height="22" class="die"/><path d="M24 22l2-4h12l2 4z" class="cu"/></svg>`,
  stripline: `<svg viewBox="0 0 64 40"><rect x="4" y="33" width="56" height="4" class="cu"/><rect x="4" y="3" width="56" height="4" class="cu"/><rect x="4" y="7" width="56" height="26" class="die"/><path d="M24 22l2-4h12l2 4z" class="cu"/></svg>`,
  broadside: `<svg viewBox="0 0 64 40"><rect x="4" y="33" width="56" height="4" class="cu"/><rect x="4" y="3" width="56" height="4" class="cu"/><rect x="4" y="7" width="56" height="26" class="die"/><path d="M24 15l2 3h12l2-3z" class="cu"/><path d="M24 26l2-3h12l2 3z" class="cu"/></svg>`,
};

interface Row {
  def: NumDef;
  root: HTMLElement;
  sym: HTMLElement;
  lbl: HTMLElement;
  input: HTMLInputElement;
  unit: HTMLElement;
  slider: HTMLInputElement;
  range: [number, number];
}

export class ControlsPanel {
  readonly root: HTMLElement;
  private rows = new Map<NumKey, Row>();
  private syncers: (() => void)[] = [];
  onHighlight: (dim: string | null) => void = () => {};
  onRelease: () => void = () => {};

  constructor(private store: Store) {
    this.root = el('div', { class: 'controls' });
    this.build();
    this.sync();
  }

  private section(title: string, body: Node[], extra?: Node, cls = ''): HTMLElement {
    const sec = el('section', { class: 'card ' + cls }, [
      el('header', { class: 'card-head' }, [el('h3', {}, [title]), extra ?? null]),
      ...body,
    ]);
    return sec;
  }

  private build(): void {
    const s = this.store;
    const setP = (patch: Partial<Params>) => s.setParams(patch);

    // --- topology
    const topoGrid = el('div', { class: 'topo-grid' });
    const topoBtns = (Object.keys(TOPO_ICONS) as Topology[]).map((t) => {
      const b = el('button', { type: 'button', class: 'topo', title: TOPOLOGY_LABEL[t] }, []);
      b.innerHTML = TOPO_ICONS[t] + `<span>${TOPOLOGY_LABEL[t].replace(' Microstrip', '<br>Microstrip').replace('-Stripline', '<br>Stripline')}</span>`;
      b.addEventListener('click', () => {
        if (s.params.topology === t) return;
        const diff = t === 'broadside' ? true : s.params.diff;
        setP({ topology: t, diff, ...topologyDefaults(t, diff) });
      });
      topoGrid.append(b);
      return b;
    });
    this.syncers.push(() => topoBtns.forEach((b, i) => b.classList.toggle('on', (Object.keys(TOPO_ICONS) as Topology[])[i] === s.params.topology)));
    const modeSeg = segmented<'se' | 'diff'>(
      [
        { value: 'se', label: 'Single-ended' },
        { value: 'diff', label: 'Differenziell' },
      ],
      () => (isDiff(s.params) ? 'diff' : 'se'),
      (v) => {
        if (s.params.topology === 'broadside') return;
        const diff = v === 'diff';
        if (diff === s.params.diff) return;
        setP({ diff, ...topologyDefaults(s.params.topology, diff) });
      },
      'full',
    );
    this.syncers.push(() => {
      modeSeg.sync();
      modeSeg.root.classList.toggle('disabled', s.params.topology === 'broadside');
    });
    this.root.append(this.section('Leitungstyp', [topoGrid, modeSeg.root]));

    // --- conductor
    const eqToggle = toggle('Gleiche Breiten', () => s.params.equalWidths, (v) => setP({ equalWidths: v, w2: s.params.w }));
    this.syncers.push(() => {
      eqToggle.sync();
      eqToggle.root.style.display = isDiff(s.params) && s.ui.level === 'expert' ? '' : 'none';
    });
    const ozChips = el('div', { class: 'chips' });
    for (const [lbl, oz] of [['½ oz', 0.5], ['1 oz', 1], ['2 oz', 2], ['3 oz', 3]] as [string, number][]) {
      const b = el('button', { type: 'button', class: 'chip', onclick: () => setP({ t: +(oz * OZ_MM).toFixed(4) }) }, [lbl]);
      ozChips.append(b);
      this.syncers.push(() => b.classList.toggle('on', Math.abs(s.params.t - oz * OZ_MM) < 0.0006));
    }
    this.root.append(
      this.section('Leiter', [
        this.row('w'),
        eqToggle.root,
        this.row('w2'),
        this.row('s'),
        this.row('offset'),
        this.row('t'),
        ozChips,
      ]),
    );

    // --- trapezoid / etch
    const etchSeg = segmented<Params['etchMode']>(
      [
        { value: 'none', label: 'Rechteck' },
        { value: 'delta', label: 'Δ', title: 'Ätzrückgang je Flanke' },
        { value: 'angle', label: 'Winkel', title: 'Flankenwinkel' },
        { value: 'factor', label: 'Ätzfaktor', title: 'Ätzfaktor T/Δ' },
      ],
      () => s.params.etchMode,
      (v) => setP({ etchMode: v }),
      'full',
    );
    const refSeg = segmented<Params['widthRef']>(
      [
        { value: 'base', label: 'Basis (breit)' },
        { value: 'mid', label: 'Mitte' },
        { value: 'narrow', label: 'Oberseite (schmal)' },
      ],
      () => s.params.widthRef,
      (v) => setP({ widthRef: v }),
      'full small',
    );
    const orientSeg = segmented<'down' | 'up'>(
      [
        { value: 'down', label: 'Breite Seite unten' },
        { value: 'up', label: 'Breite Seite oben' },
      ],
      () => (s.params.invert ? 'up' : 'down'),
      (v) => setP({ invert: v === 'up' }),
      'full small',
    );
    const traceOnSeg = segmented<'lower' | 'upper'>(
      [
        { value: 'lower', label: 'Auf unterem Dielektr.', title: 'Leiter auf dem unteren Dielektrikum geätzt (Basis unten), seitlich vom oberen umgeben' },
        { value: 'upper', label: 'Auf oberem Dielektr.', title: 'Leiter auf dem oberen Dielektrikum geätzt (Basis oben), seitlich vom unteren umgeben' },
      ],
      () => s.params.traceOn,
      (v) => setP({ traceOn: v }),
      'full small',
    );
    const coreSeg = segmented<'core' | 'pp'>(
      [
        { value: 'core', label: 'Kern dazwischen', title: 'Beide Leiter sind auf den Kern zwischen ihnen geätzt (Basis zum Kern)' },
        { value: 'pp', label: 'Prepreg dazwischen', title: 'Die Leiter liegen auf den äußeren Kernen, Prepreg füllt den Raum zwischen ihnen' },
      ],
      () => (s.params.coreBetween ? 'core' : 'pp'),
      (v) => setP({ coreBetween: v === 'core' }),
      'full small',
    );
    const etchInfo = el('div', { class: 'info-line' });
    const orientWrap = el('div', { class: 'sub' }, [el('div', { class: 'sub-label' }, ['Ausrichtung']), orientSeg.root, traceOnSeg.root, coreSeg.root]);
    this.syncers.push(() => {
      etchSeg.sync();
      refSeg.sync();
      orientSeg.sync();
      traceOnSeg.sync();
      coreSeg.sync();
      const p = s.params;
      orientSeg.root.style.display = p.topology === 'microstrip' || p.topology === 'embedded' ? '' : 'none';
      traceOnSeg.root.style.display = p.topology === 'stripline' ? '' : 'none';
      coreSeg.root.style.display = p.topology === 'broadside' ? '' : 'none';
      refWrap.style.display = p.etchMode === 'none' ? 'none' : '';
      const tw = trapWidths(p, p.w);
      const d = etchDelta(p);
      const ang = p.t > 0 ? (d > 0 ? (Math.atan2(p.t, d) * 180) / Math.PI : 90) : 90;
      const u = s.ui.unit;
      const clipped = p.etchMode !== 'none' && p.t > 0 && tw.narrow <= tw.base * 0.0201;
      etchInfo.innerHTML =
        p.etchMode === 'none'
          ? 'Rechteckiger Querschnitt'
          : `<span>Basis <b>${fmtLen(tw.base, u)}</b></span> · <span>Schmal <b>${fmtLen(tw.narrow, u)}</b> ${UNIT_LABEL[u]}</span> · <span>θ <b>${fmt(ang, 3)}°</b></span> · <span>Δ <b>${fmtLen(d, u, 3)}</b></span>` +
            (clipped ? `<div class="warn">Ätzung größer als die Leiterbreite zulässt: schmale Seite auf 2 % der Basis begrenzt (Dreieck).</div>` : '');
    });
    const refWrap = el('div', { class: 'sub' }, [el('div', { class: 'sub-label' }, ['W bezieht sich auf']), refSeg.root]);
    this.root.append(
      this.section('Trapezform & Ätzung', [etchSeg.root, this.row('etchDelta'), this.row('etchAngle'), this.row('etchFactor'), refWrap, orientWrap, etchInfo], undefined, 'adv'),
    );

    // --- dielectric
    const symToggle = toggle('Symmetrisch (Leiter mittig)', () => s.params.symmetric, (v) => setP({ symmetric: v, h2: s.params.h1 }));
    this.syncers.push(() => {
      symToggle.sync();
      symToggle.root.style.display = s.params.topology === 'stripline' ? '' : 'none';
    });
    this.root.append(
      this.section('Dielektrikum', [
        symToggle.root,
        this.row('h1'),
        this.row('er1', MATERIALS),
        this.row('hs'),
        this.row('ers', MATERIALS),
        this.row('h2'),
        this.row('er2', MATERIALS),
      ]),
    );

    // --- solder mask
    const maskToggle = toggle('', () => s.params.mask, (v) => setP({ mask: v }), 'Lötstopplack ein/aus');
    const maskSec = this.section('Lötstopplack', [this.row('maskEr', MASK_MATERIALS), this.row('c1'), this.row('c2'), this.row('c3')], maskToggle.root, 'mask-card');
    this.syncers.push(() => {
      maskToggle.sync();
      maskSec.style.display = s.params.topology === 'microstrip' ? '' : 'none';
      maskSec.classList.toggle('collapsed', !s.params.mask);
    });
    this.root.append(maskSec);

    // --- simple mode: what the hidden expert settings currently assume
    const assume = el('div', { class: 'assume-list' });
    const toExpert = el('button', { type: 'button', class: 'btn ghost small', onclick: () => s.setUI({ level: 'expert' }) }, ['Im Expertenmodus anpassen']);
    this.root.append(this.section('Weitere Annahmen', [assume, toExpert], undefined, 'simple-only assume'));
    this.syncers.push(() => {
      const p = s.params;
      const u = s.ui.unit;
      const L = (v: number) => `${fmtLen(v, u)} ${UNIT_LABEL[u]}`;
      const items: [string, string][] = [];
      if (p.etchMode === 'none' || p.t === 0) items.push(['Querschnitt', 'Rechteck']);
      else {
        const how =
          p.etchMode === 'angle' ? `Flanke ${fmt(p.etchAngle, 3)}°` : p.etchMode === 'factor' ? `Ätzfaktor ${fmt(p.etchFactor, 3)}` : `Δ ${L(etchDelta(p))} je Flanke`;
        items.push(['Querschnitt', `Trapez, ${how}`]);
        items.push(['W gemessen an', { base: 'breiter Seite', mid: 'Mitte', narrow: 'schmaler Seite' }[p.widthRef]]);
      }
      if (isDiff(p) && !p.equalWidths) items.push(['Breite Leiter 2', L(p.w2)]);
      if (p.topology === 'broadside' && p.offset !== 0) items.push(['Seitlicher Versatz', L(p.offset)]);
      if (p.topology === 'microstrip' && p.mask) items.push(['Lötstopplack', `εr ${fmt(p.maskEr, 3)}, ${L(p.c2)} auf Leiter`]);
      if ((p.topology === 'microstrip' || p.topology === 'embedded') && p.invert) items.push(['Ausrichtung', 'breite Seite oben']);
      if (p.topology === 'stripline' && p.traceOn === 'upper') items.push(['Ausrichtung', 'auf oberem Dielektrikum']);
      if (p.topology === 'broadside' && !p.coreBetween) items.push(['Aufbau', 'Prepreg zwischen den Leitern']);
      assume.replaceChildren(...items.map(([k, v]) => el('div', { class: 'assume-item' }, [el('span', {}, [k]), el('b', {}, [v])])));
    });
  }

  private row(key: NumKey, presets?: { name: string; er: number; note?: string }[]): HTMLElement {
    const def = NUM_DEFS.find((d) => d.key === key)!;
    const s = this.store;
    const sym = el('span', { class: 'sym' });
    const lbl = el('span', { class: 'lbl' });
    const input = el('input', { type: 'text', inputmode: 'decimal', spellcheck: 'false', 'aria-label': key }) as HTMLInputElement;
    const unit = el('span', { class: 'unit' });
    const slider = el('input', { type: 'range', min: '0', max: '1000', step: '1', class: 'slider', 'aria-label': key }) as HTMLInputElement;
    const num = el('div', { class: 'num' }, [input, unit]);
    const head = el('div', { class: 'prow-head' }, [sym, lbl, num]);
    if (presets) {
      const sel = el('select', { class: 'preset', title: 'Material wählen' }) as HTMLSelectElement;
      sel.append(el('option', { value: '' }, ['▾']));
      presets.forEach((m, i) => sel.append(el('option', { value: String(i) }, [`${m.name} (${m.er})`])));
      sel.addEventListener('change', () => {
        const m = presets[Number(sel.value)];
        if (m) s.setParams({ [key]: m.er } as Partial<Params>);
        sel.value = '';
      });
      head.append(sel);
    }
    const root = el('div', { class: 'prow', 'data-key': key }, [head, slider]);
    const row: Row = { def, root, sym, lbl, input, unit, slider, range: [def.min, def.max] };
    this.rows.set(key, row);

    root.addEventListener('mouseenter', () => this.onHighlight(def.dim ?? null));
    root.addEventListener('mouseleave', () => this.onHighlight(null));
    input.addEventListener('focus', () => {
      this.onHighlight(def.dim ?? null);
      input.select();
    });
    input.addEventListener('blur', () => {
      this.commitInput(row);
      this.onHighlight(null);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.commitInput(row);
        input.select();
      } else if (e.key === 'Escape') {
        this.syncRow(row, true);
        input.blur();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        this.nudge(row, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
      }
    });
    input.addEventListener('wheel', (e) => {
      if (document.activeElement !== input) return;
      e.preventDefault();
      this.nudge(row, e.deltaY < 0 ? 1 : -1, e.shiftKey ? 10 : 1);
    }, { passive: false });
    slider.addEventListener('input', () => {
      s.interacting = true;
      const v = this.fromSlider(row, Number(slider.value));
      s.setParams({ [key]: this.round(def, v) } as Partial<Params>);
    });
    slider.addEventListener('change', () => {
      s.interacting = false;
      this.onRelease();
    });
    slider.addEventListener('pointerup', () => {
      s.interacting = false;
    });
    return root;
  }

  private round(def: NumDef, v: number): number {
    if (def.kind === 'er') return Math.round(v * 1000) / 1000;
    if (def.kind === 'angle') return Math.round(v * 10) / 10;
    if (def.kind === 'factor') return Math.round(v * 100) / 100;
    // lengths: round to 4 significant digits in the display unit
    const u = this.store.ui.unit;
    const dv = toUnit(v, u);
    if (dv === 0) return 0;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(dv))) - 3);
    return fromUnit(Math.round(dv / mag) * mag, u);
  }

  private nudge(row: Row, dir: number, mult: number): void {
    const def = row.def;
    const p = this.store.params;
    const v = p[def.key];
    let step: number;
    if (def.kind === 'er') step = 0.01 * mult;
    else if (def.kind === 'angle') step = 0.5 * mult;
    else if (def.kind === 'factor') step = 0.05 * mult;
    else {
      const u = this.store.ui.unit;
      const base = u === 'mm' ? 0.001 : u === 'um' ? 0.001 : 0.0254 * 0.1;
      step = base * mult * (Math.abs(v) > 1 ? 10 : 1);
    }
    const nv = Math.min(def.hardMax, Math.max(def.hardMin, v + dir * step));
    this.store.setParams({ [def.key]: this.round(def, nv) } as Partial<Params>);
  }

  private commitInput(row: Row): void {
    const txt = row.input.value.trim().replace(',', '.');
    if (!txt) return this.syncRow(row, true);
    let v: number;
    try {
      // allow simple arithmetic like 0.2+0.05 or 5mil
      // (copper thickness also accepts ounces: "1oz", "0.5 oz")
      const m = txt.match(/^([-+*/().\d\seE]+)\s*(mm|um|µm|mil|oz)?$/i);
      if (!m) throw new Error();
      const unit = m[2]?.toLowerCase();
      if (unit && row.def.kind !== 'len') throw new Error();
      if (unit === 'oz' && row.def.key !== 't') throw new Error();
      // eslint-disable-next-line no-new-func
      v = Function(`"use strict";return (${m[1]})`)();
      if (unit === 'oz') v *= OZ_MM;
      else if (row.def.kind === 'len') v = fromUnit(v, unit ? (unit === 'µm' ? 'um' : (unit as LengthUnit)) : this.store.ui.unit);
    } catch {
      row.input.classList.add('invalid');
      setTimeout(() => row.input.classList.remove('invalid'), 800);
      return this.syncRow(row, true);
    }
    if (!isFinite(v)) return this.syncRow(row, true);
    v = Math.min(row.def.hardMax, Math.max(row.def.hardMin, v));
    this.store.setParams({ [row.def.key]: v } as Partial<Params>);
    this.syncRow(row, true);
    this.onRelease();
  }

  private toSlider(row: Row, v: number): number {
    const [a, b] = row.range;
    if (row.def.log && a > 0) return (1000 * Math.log(Math.max(v, a) / a)) / Math.log(b / a);
    return (1000 * (v - a)) / (b - a);
  }

  private fromSlider(row: Row, s: number): number {
    const [a, b] = row.range;
    if (row.def.log && a > 0) return a * Math.pow(b / a, s / 1000);
    return a + ((b - a) * s) / 1000;
  }

  private syncRow(row: Row, force = false): void {
    const p = this.store.params;
    const def = row.def;
    const v = p[def.key];
    const u = this.store.ui.unit;
    row.sym.textContent = def.symbol(p);
    row.lbl.textContent = def.label(p);
    row.unit.textContent = def.kind === 'len' ? UNIT_LABEL[u] : def.kind === 'angle' ? '°' : '';
    // extend the slider range when the value leaves it
    let [a, b] = [def.min, def.max];
    if (v > b) b = v * 1.5;
    if (v < a) a = def.log ? v / 1.5 : v;
    row.range = [a, b];
    if (force || document.activeElement !== row.input) {
      row.input.value = def.kind === 'len' ? fmt(toUnit(v, u), 4) : fmt(v, 4);
    }
    if (!this.store.interacting || document.activeElement !== row.slider) row.slider.value = String(Math.round(this.toSlider(row, v)));
    const pct = this.toSlider(row, v) / 10;
    row.slider.style.setProperty('--pct', `${Math.max(0, Math.min(100, pct))}%`);
    row.root.style.display = isShown(def, p, this.store.ui.level === 'expert') ? '' : 'none';
  }

  sync(): void {
    for (const row of this.rows.values()) this.syncRow(row);
    for (const f of this.syncers) f();
  }
}
