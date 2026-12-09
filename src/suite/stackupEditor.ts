// Modal editor for the shared stackup.

import {
  STACK_PRESETS, presetStackup, layerZ, insertLayerBelow, removeLayer, sanitizeStackup, renumber,
  type Stackup, type CopperRole, type DielType,
} from './stackup';
import { toUnit, fromUnit, fmt, UNIT_LABEL, OZ_MM, type LengthUnit } from '../app/units';
import { el } from '../ui/dom';
import './suite.css';
import { tl } from '../i18n';
import { numText, parseNum } from '../ui/numText';
import { stackPageHref } from './nav';

export interface EditorOptions {
  /** the copper layers are given (a board's): no presets, no adding or removing, names and roles fixed */
  fixed?: boolean;
  /** text in place of the note about the suite */
  note?: string;
}

export function openStackupEditor(start: Stackup, unit: LengthUnit, onApply: (s: Stackup) => void, opts: EditorOptions = {}): void {
  let s: Stackup = structuredClone(start);
  const body = el('tbody');
  const total = el('span', { class: 'stk-total' });
  const presetSel = el('select', { title: tl('Vorlage laden') }) as HTMLSelectElement;
  presetSel.append(el('option', { value: '' }, [tl('Vorlage laden …')]));
  for (const p of STACK_PRESETS) presetSel.append(el('option', { value: p.id }, [p.label]));
  presetSel.addEventListener('change', () => {
    if (!presetSel.value) return;
    s = presetStackup(presetSel.value);
    presetSel.value = '';
    render();
  });

  const lenInput = (get: () => number, set: (v: number) => void, title: string, oz = false) => {
    const i = el('input', { type: 'text', class: 'stk-num', value: fmt(toUnit(get(), unit), 4), title }) as HTMLInputElement;
    i.addEventListener('change', () => {
      const m = (numText(i.value) ?? '').match(/^([\d.]+)\s*(mm|um|µm|mil|oz)?$/i);
      const v = m ? Number(m[1]) : NaN;
      if (isFinite(v) && v > 0) {
        const u = m![2]?.toLowerCase();
        set(u === 'oz' && oz ? v * OZ_MM : fromUnit(v, u ? (u === 'µm' ? 'um' : (u as LengthUnit)) : unit));
        s.preset = 'custom';
      }
      render();
    });
    return i;
  };
  const numInput = (get: () => number, set: (v: number) => void, title: string, lo: number, hi: number) => {
    const i = el('input', { type: 'text', class: 'stk-num short', value: fmt(get(), 4), title }) as HTMLInputElement;
    i.addEventListener('change', () => {
      const v = parseNum(i.value);
      if (isFinite(v) && v >= lo && v <= hi) {
        set(v);
        s.preset = 'custom';
      }
      render();
    });
    return i;
  };

  function render(): void {
    s = sanitizeStackup(s);
    const z = layerZ(s);
    const rows: HTMLElement[] = [];
    s.cu.forEach((c, i) => {
      const name = el('input', { type: 'text', class: 'stk-name', value: c.name, maxlength: '24', readonly: !!opts.fixed }) as HTMLInputElement;
      name.addEventListener('change', () => {
        c.name = name.value.replace(/[<>&"]/g, '').trim() || 'L' + (i + 1);
        s.preset = 'custom';
      });
      const role = el('select', {}, [el('option', { value: 'signal' }, ['Signal']), el('option', { value: 'plane' }, [tl('Ebene (Masse/Versorgung)')])]) as HTMLSelectElement;
      role.value = c.role;
      if (opts.fixed) role.hidden = true;
      role.addEventListener('change', () => {
        c.role = role.value as CopperRole;
        s.preset = 'custom';
        render();
      });
      const add = el('button', { type: 'button', class: 'btn small ghost', title: tl('Lage darunter einfügen') }, ['+']);
      add.addEventListener('click', () => {
        insertLayerBelow(s, i);
        render();
      });
      const del = el('button', { type: 'button', class: 'btn small ghost', title: tl('Lage entfernen'), disabled: s.cu.length <= 2 }, ['−']);
      del.addEventListener('click', () => {
        removeLayer(s, i);
        render();
      });
      rows.push(
        el('tr', { class: 'stk-cu ' + c.role }, [
          el('td', {}, [el('span', { class: 'stk-sw' })]),
          el('td', {}, [name]),
          el('td', {}, [role]),
          el('td', { class: 'num' }, [lenInput(() => c.t, (v) => (c.t = v), tl('Kupferdicke (auch 1oz)'), true), el('span', { class: 'unit' }, [UNIT_LABEL[unit]])]),
          el('td', {}, []),
          el('td', {}, []),
          el('td', { class: 'muted small' }, [`z ${fmt(toUnit(z.cuTop[i], unit), 4)}`]),
          el('td', { class: 'stk-act' }, opts.fixed ? [] : [add, del]),
        ]),
      );
      if (i < s.diel.length && (s.diel[i].parts?.length ?? 0) > 1) {
        // several sheets: edited in the layer stack tab, shown here as their equivalent
        const d = s.diel[i];
        const note = tl`aus ${d.parts!.length} Schichten – im Reiter Lagenaufbau bearbeiten`;
        rows.push(
          el('tr', { class: 'stk-diel ' + d.type, title: note }, [
            el('td', {}, [el('span', { class: 'stk-sw' })]),
            el('td', {}, []),
            el('td', { class: 'muted small' }, [tl`${d.parts!.length} Schichten`]),
            el('td', { class: 'num' }, [el('span', { class: 'stk-fixed' }, [fmt(toUnit(d.h, unit), 4)]), el('span', { class: 'unit' }, [UNIT_LABEL[unit]])]),
            el('td', { class: 'num' }, [el('span', { class: 'lab' }, ['εr']), el('span', { class: 'stk-fixed' }, [fmt(d.er, 4)])]),
            el('td', { class: 'num' }, [el('span', { class: 'lab' }, ['tan δ']), el('span', { class: 'stk-fixed' }, [fmt(d.tand, 3)])]),
            el('td', { class: 'muted small' }, [el('a', { href: stackPageHref() }, [tl('Lagenaufbau')])]),
            el('td', {}, []),
          ]),
        );
      } else if (i < s.diel.length) {
        const d = s.diel[i];
        const type = el('select', {}, [el('option', { value: 'prepreg' }, ['Prepreg']), el('option', { value: 'core' }, ['Core'])]) as HTMLSelectElement;
        type.value = d.type;
        type.addEventListener('change', () => {
          d.type = type.value as DielType;
          s.preset = 'custom';
        });
        rows.push(
          el('tr', { class: 'stk-diel ' + d.type }, [
            el('td', {}, [el('span', { class: 'stk-sw' })]),
            el('td', {}, []),
            el('td', {}, [type]),
            el('td', { class: 'num' }, [lenInput(() => d.h, (v) => (d.h = v), tl('Dicke')), el('span', { class: 'unit' }, [UNIT_LABEL[unit]])]),
            el('td', { class: 'num' }, [el('span', { class: 'lab' }, ['εr']), numInput(() => d.er, (v) => (d.er = v), tl('Permittivität'), 1, 20)]),
            el('td', { class: 'num' }, [el('span', { class: 'lab' }, ['tan δ']), numInput(() => d.tand, (v) => (d.tand = v), tl('Verlustfaktor'), 0, 0.2)]),
            el('td', {}, []),
            el('td', {}, []),
          ]),
        );
      }
    });
    body.replaceChildren(...rows);
    const planes = s.cu.filter((c) => c.role === 'plane').length;
    total.textContent = tl`${s.cu.length} Lagen · ${planes} Ebenen · Gesamtdicke ${fmt(toUnit(z.H, unit), 4)} ${UNIT_LABEL[unit]}`;
  }

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const apply = el('button', { type: 'button', class: 'btn primary' }, [tl('Übernehmen')]);
  apply.addEventListener('click', () => {
    renumber(s);
    onApply(sanitizeStackup(s));
    close();
  });
  const cancel = el('button', { type: 'button', class: 'btn ghost' }, [tl('Abbrechen')]);
  cancel.addEventListener('click', close);
  const dialog = el('div', { class: 'modal stk-modal', role: 'dialog', 'aria-label': tl('Lagenaufbau bearbeiten') }, [
    el('header', { class: 'modal-head' }, [el('h3', {}, [tl('Lagenaufbau')]), opts.fixed ? null : presetSel]),
    el('p', { class: 'muted small' }, [
      opts.note ??
        tl('Gilt für die ganze Suite: das Via-Tool rechnet mit dem vollständigen Aufbau. Ebenen bekommen dort, wo ein Via sie durchquert, ein Antipad. Zwischen den Kupferstrukturen einer Lage liegt das Harz des angrenzenden Prepregs.'),
    ]),
    el('div', { class: 'stk-scroll' }, [el('table', { class: 'stk-table' }, [body])]),
    el('footer', { class: 'modal-foot' }, [total, el('div', { class: 'tb-spacer' }), cancel, apply]),
  ]);
  const overlay = el('div', { class: 'modal-overlay' }, [dialog]);
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey);
  render();
  document.body.append(overlay);
}
