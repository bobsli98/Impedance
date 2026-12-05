// Dialog of the trace tool: take the cross-section of one signal layer from
// the suite's shared stackup (the one the via tool uses as well).

import type { Store } from '../app/store';
import { loadStackup, saveStackup, signalLayers, layerZ, STACK_PRESETS, type Stackup } from '../suite/stackup';
import { traceFromLayer } from '../suite/traceLink';
import { openStackupEditor } from '../suite/stackupEditor';
import { TOPOLOGY_LABEL } from '../app/paramDefs';
import { fmt, fmtLen, toUnit, UNIT_LABEL } from '../app/units';
import { el, toast } from './dom';
import '../suite/suite.css';

export function openLayerPicker(store: Store): void {
  let s: Stackup = loadStackup();
  const u = store.ui.unit;
  const len = (v: number) => `${fmtLen(v, u)} ${UNIT_LABEL[u]}`;
  const list = el('div', { class: 'lp-list' });
  const head = el('div', { class: 'muted small' });

  function render(): void {
    const preset = STACK_PRESETS.find((p) => p.id === s.preset);
    const planes = s.cu.filter((c) => c.role === 'plane').length;
    head.textContent = `${preset ? preset.label : `Eigener Aufbau · ${s.cu.length} Lagen`} · davon ${planes} Ebenen · Gesamtdicke ${fmt(toUnit(layerZ(s).H, u), 4)} ${UNIT_LABEL[u]}`;
    const rows: HTMLElement[] = [];
    for (const i of signalLayers(s)) {
      const m = traceFromLayer(s, i, store.params);
      const name = el('span', { class: 'lp-name' }, [s.cu[i].name]);
      if ('error' in m) {
        rows.push(el('button', { type: 'button', class: 'lp-row', disabled: true }, [name, el('span', { class: 'lp-topo' }, ['–']), el('span', { class: 'lp-dims muted' }, [m.error])]));
        continue;
      }
      const p = m.patch;
      const dims =
        m.topology === 'stripline'
          ? `H₁ ${len(p.h1!)} · εr ${fmt(p.er1!, 3)}  ·  H₂ ${len(p.h2!)} · εr ${fmt(p.er2!, 3)}`
          : m.topology === 'embedded'
            ? `H ${len(p.h1!)} · εr ${fmt(p.er1!, 3)}  ·  Deckschicht ${len(p.h2!)} · εr ${fmt(p.er2!, 3)}`
            : `H ${len(p.h1!)} · εr ${fmt(p.er1!, 3)}`;
      const row = el('button', { type: 'button', class: 'lp-row', title: `${s.cu[i].name} übernehmen` }, [
        name,
        el('span', { class: 'lp-topo' }, [TOPOLOGY_LABEL[m.topology]]),
        el('span', { class: 'lp-dims' }, [`${dims}  ·  T ${len(p.t!)}`]),
      ]);
      row.addEventListener('click', () => {
        store.setParams(p);
        close();
        toast(`${s.cu[i].name} übernommen: ${TOPOLOGY_LABEL[m.topology]} – Strg+Z macht es rückgängig`);
      });
      rows.push(row);
    }
    if (!rows.length) rows.push(el('div', { class: 'muted small' }, ['Der Aufbau hat keine Signallage.']));
    list.replaceChildren(...rows);
  }

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !document.querySelector('.stk-modal')) close();
  };
  const edit = el('button', { type: 'button', class: 'btn ghost' }, ['Lagenaufbau bearbeiten …']);
  edit.addEventListener('click', () =>
    openStackupEditor(s, u, (ns) => {
      s = ns;
      saveStackup(s);
      render();
    }),
  );
  const cancel = el('button', { type: 'button', class: 'btn ghost' }, ['Abbrechen']);
  cancel.addEventListener('click', close);
  const dialog = el('div', { class: 'modal lp-modal', role: 'dialog', 'aria-label': 'Lage aus dem Lagenaufbau übernehmen' }, [
    el('header', { class: 'modal-head' }, [el('h3', {}, ['Lage aus dem Lagenaufbau'])]),
    el('p', { class: 'muted small' }, [
      'Der Lagenaufbau ist derselbe wie im Via-Tool. Die nächsten Ebenen über und unter der Lage werden zu Bezugsebenen, die Dielektrika dazwischen zu H mit dickengewichtetem εr. Breite, Abstand und Ätzform bleiben unverändert.',
    ]),
    head,
    list,
    el('footer', { class: 'modal-foot' }, [edit, el('div', { class: 'tb-spacer' }), cancel]),
  ]);
  const overlay = el('div', { class: 'modal-overlay' }, [dialog]);
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey);
  render();
  document.body.append(overlay);
}
