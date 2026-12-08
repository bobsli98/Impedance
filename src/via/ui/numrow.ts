// Generic parameter row (slider + text field with units and arithmetic), in
// the look of the trace tool's rows.

import { toUnit, fromUnit, UNIT_LABEL, fmt, type LengthUnit } from '../../app/units';
import { el } from '../../ui/dom';
import { numText } from '../../ui/numText';

export interface NumSpec {
  sym: string | (() => string);
  label: string | (() => string);
  kind: 'len' | 'num' | 'int' | 'freq' | 'ohm' | 'ps' | 'mv' | 'pf' | 'nh' | 'gbps' | 'msm' | 'um' | 'dbm';
  min: number;
  max: number;
  log?: boolean;
  hardMin: number;
  hardMax: number;
  get: () => number;
  set: (v: number) => void;
  visible?: () => boolean;
  /** only offered in expert mode */
  advanced?: boolean;
  title?: string;
  /** dimension of the drawing to highlight while the row is hovered */
  dim?: string;
  /** marker after the label (e.g. a value taken from the linked stackup) and its click */
  mark?: () => { cls: string; text: string; title: string } | null;
  onMark?: () => void;
}

const UNIT_OF: Record<NumSpec['kind'], string> = { len: '', num: '', int: '', freq: 'GHz', ohm: 'Ω', ps: 'ps', mv: 'mV', pf: 'pF', nh: 'nH', gbps: 'Gbit/s', msm: 'MS/m', um: 'µm', dbm: 'dB/m' };

export class NumRow {
  readonly root: HTMLElement;
  private input: HTMLInputElement;
  private slider: HTMLInputElement;
  private unit: HTMLElement;
  private range: [number, number];
  /** the text sync() last put into the field */
  private shownText = '';
  private sym: HTMLElement;
  private lbl: HTMLElement;
  private markBtn: HTMLButtonElement | null = null;

  constructor(
    readonly spec: NumSpec,
    private ctx: { unit: () => LengthUnit; expert: () => boolean; setInteracting: (v: boolean) => void; release: () => void; highlight?: (dim: string | null) => void },
  ) {
    const text = (v: string | (() => string)) => (typeof v === 'function' ? v() : v);
    const sym = (this.sym = el('span', { class: 'sym' }, [text(spec.sym)]));
    const lbl = (this.lbl = el('span', { class: 'lbl', title: spec.title ?? text(spec.label) }, [text(spec.label)]));
    this.input = el('input', { type: 'text', inputmode: 'decimal', spellcheck: 'false', 'aria-label': spec.label }) as HTMLInputElement;
    this.unit = el('span', { class: 'unit' });
    this.slider = el('input', { type: 'range', min: '0', max: '1000', step: '1', class: 'slider', 'aria-label': spec.label }) as HTMLInputElement;
    const head = el('div', { class: 'prow-head' }, [sym, lbl]);
    if (spec.mark) {
      this.markBtn = el('button', { type: 'button', class: 'link-mark', tabindex: '-1' }) as HTMLButtonElement;
      this.markBtn.addEventListener('click', () => spec.onMark?.());
      head.append(this.markBtn);
    }
    head.append(el('div', { class: 'num' }, [this.input, this.unit]));
    this.root = el('div', { class: 'prow' }, [head, this.slider]);
    if (spec.dim && ctx.highlight) {
      this.root.addEventListener('mouseenter', () => ctx.highlight!(spec.dim!));
      this.root.addEventListener('mouseleave', () => ctx.highlight!(null));
    }
    this.range = [spec.min, spec.max];
    const input = this.input;
    input.addEventListener('focus', () => input.select());
    input.addEventListener('blur', () => this.commit());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.commit();
        input.select();
      } else if (e.key === 'Escape') {
        this.sync(true);
        input.blur();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        this.nudge(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
      }
    });
    input.addEventListener(
      'wheel',
      (e) => {
        if (document.activeElement !== input) return;
        e.preventDefault();
        this.nudge(e.deltaY < 0 ? 1 : -1, e.shiftKey ? 10 : 1);
      },
      { passive: false },
    );
    this.slider.addEventListener('input', () => {
      this.ctx.setInteracting(true);
      spec.set(this.round(this.fromSlider(Number(this.slider.value))));
    });
    this.slider.addEventListener('change', () => {
      this.ctx.setInteracting(false);
      this.ctx.release();
    });
    this.slider.addEventListener('pointerup', () => this.ctx.setInteracting(false));
  }

  private round(v: number): number {
    const k = this.spec.kind;
    if (k === 'int') return Math.round(v);
    if (k !== 'len') {
      if (v === 0) return 0;
      const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(v))) - 2);
      return Math.round(v / mag) * mag;
    }
    const u = this.ctx.unit();
    const dv = toUnit(v, u);
    if (dv === 0) return 0;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(dv))) - 2);
    return fromUnit(Math.round(dv / mag) * mag, u);
  }

  private nudge(dir: number, mult: number): void {
    const s = this.spec;
    const v = s.get();
    let step: number;
    if (s.kind === 'int') step = 1;
    else if (s.kind === 'len') {
      const u = this.ctx.unit();
      step = (u === 'mil' ? 0.0254 * 0.5 : 0.005) * mult;
    } else step = Math.max(Math.abs(v) * 0.01, 0.01) * mult;
    s.set(this.round(Math.min(s.hardMax, Math.max(s.hardMin, v + dir * step))));
  }

  private commit(): void {
    const s = this.spec;
    // leaving an untouched field must not write back its rounded display value
    if (this.input.value === this.shownText) return;
    // empty, or ambiguous like 1,000 in English: the value stays
    const txt = numText(this.input.value);
    if (!txt) return this.sync(true);
    let v: number;
    try {
      const m = txt.match(/^([-+*/().\d\seE]+)\s*(mm|um|µm|mil)?$/i);
      if (!m) throw new Error();
      const unit = m[2]?.toLowerCase();
      if (unit && s.kind !== 'len') throw new Error();
      // eslint-disable-next-line no-new-func
      v = Function(`"use strict";return (${m[1]})`)();
      if (s.kind === 'len') v = fromUnit(v, unit ? (unit === 'µm' ? 'um' : (unit as LengthUnit)) : this.ctx.unit());
    } catch {
      this.input.classList.add('invalid');
      setTimeout(() => this.input.classList.remove('invalid'), 800);
      return this.sync(true);
    }
    if (!isFinite(v)) return this.sync(true);
    if (s.kind === 'int') v = Math.round(v);
    s.set(Math.min(s.hardMax, Math.max(s.hardMin, v)));
    this.sync(true);
    this.ctx.release();
  }

  private toSlider(v: number): number {
    const [a, b] = this.range;
    if (this.spec.log && a > 0) return (1000 * Math.log(Math.max(v, a) / a)) / Math.log(b / a);
    return (1000 * (v - a)) / (b - a);
  }

  private fromSlider(x: number): number {
    const [a, b] = this.range;
    if (this.spec.log && a > 0) return a * Math.pow(b / a, x / 1000);
    return a + ((b - a) * x) / 1000;
  }

  sync(force = false): void {
    const s = this.spec;
    const v = s.get();
    if (typeof s.sym === 'function') this.sym.textContent = s.sym();
    if (typeof s.label === 'function') {
      this.lbl.textContent = s.label();
      if (!s.title) this.lbl.title = this.lbl.textContent;
    }
    if (this.markBtn) {
      const m = s.mark!();
      this.markBtn.className = 'link-mark' + (m ? ' ' + m.cls : '');
      this.markBtn.textContent = m?.text ?? '';
      this.markBtn.title = m?.title ?? '';
      this.root.classList.toggle('linked', m?.cls === 'from');
      this.root.classList.toggle('overridden', m?.cls === 'over');
    }
    const u = this.ctx.unit();
    this.unit.textContent = s.kind === 'len' ? UNIT_LABEL[u] : UNIT_OF[s.kind];
    let [a, b] = [s.min, s.max];
    if (v > b) b = v * 1.5;
    if (v < a) a = s.log ? v / 1.5 : v;
    this.range = [a, b];
    if (force || document.activeElement !== this.input) {
      this.input.value = s.kind === 'len' ? fmt(toUnit(v, u), 4) : s.kind === 'int' ? String(v) : fmt(v, 4);
      this.shownText = this.input.value;
    }
    if (document.activeElement !== this.slider) this.slider.value = String(Math.round(this.toSlider(v)));
    this.slider.style.setProperty('--pct', `${Math.max(0, Math.min(100, this.toSlider(v) / 10))}%`);
    const shown = (s.visible ? s.visible() : true) && (this.ctx.expert() || !s.advanced);
    this.root.style.display = shown ? '' : 'none';
  }
}
