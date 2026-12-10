// Dialog of the trace and the crosstalk tool: link the profile to a signal
// layer of the suite's shared stackup (the one the via tool uses as well), or
// to two neighbouring signal layers between the same planes (broadside /
// neighbouring layer). The values are taken over and followed; changes in the
// tool stay local.

import type { Params } from '../core/types';
import type { LengthUnit } from '../app/units';
import type { LinkedValues } from '../suite/project';
import { loadStackup, saveStackup, signalLayers, layerZ, zonesOf, zoneStack, STACK_PRESETS, type Stackup } from '../suite/stackup';
import { traceFromLayer, dualFromLayers, dualPairs } from '../suite/traceLink';
import { openStackupEditor } from '../suite/stackupEditor';
import { TOPOLOGY_LABEL } from '../app/paramDefs';
import { fmt, fmtLen, toUnit, UNIT_LABEL } from '../app/units';
import { el, toast, segmented } from './dom';
import '../suite/suite.css';
import { tl } from '../i18n';

/** what the dialog needs of a page's store (trace and crosstalk tool) */
export interface LinkHost {
  ui: { unit: LengthUnit };
  params: Pick<Params, 'topology' | 'diff'>;
  linkInfo(): (LinkedValues & { error?: undefined }) | { error: string } | null;
  /** the link as stored (its zone) */
  link: { zone?: string } | null;
  linkTo(layer: number, pair?: number, zone?: string): void;
  refreshStack(s: Stackup): void;
}

export interface PickerOptions {
  /** the tool's name in the explanation */
  tool: string;
  /**
   * Two neighbouring layers: 'unordered' (trace tool: one pair, the two
   * traces are alike) or 'ordered' (crosstalk tool: aggressor on the first
   * layer, victim on the second, both ways round).
   */
  pairs: 'ordered' | 'unordered';
  /** what two layers make (the line type's name) */
  pairLabel: string;
  pairNote: string;
}

const TRACE_PICKER: PickerOptions = {
  tool: tl('Leiterbahn-Tool'),
  pairs: 'unordered',
  pairLabel: TOPOLOGY_LABEL.broadside,
  pairNote: tl('Zwei benachbarte Lagen zwischen denselben Ebenen: je eine Leiterbahn des Paars auf jeder Lage.'),
};

export function openLayerPicker(store: LinkHost, opts: PickerOptions = TRACE_PICKER): void {
  const tool = opts.tool;
  let s: Stackup = loadStackup();
  const u = store.ui.unit;
  const len = (v: number) => `${fmtLen(v, u)} ${UNIT_LABEL[u]}`;
  // a symbol stays with its value and the value with its unit when a line wraps
  const keep = (t: string) => t.replace(/(\S) (?=[-\d])/g, '$1\u00a0').replace(/(\d) (?=(mm|µm|mil)(\s|$))/g, '$1\u00a0');
  const list = el('div', { class: 'lp-list' });
  const head = el('div', { class: 'muted small' });
  // rigid-flex: the zone whose build-up the layer is taken from (the one linked to first)
  const zoneBox = el('div', { class: 'lp-zones' });
  let zone: string | undefined = store.link?.zone;

  function render(): void {
    const zones = zonesOf(s);
    if (!zones.some((z) => z.id === zone)) zone = zones[0]?.id;
    zoneBox.hidden = !zones.length;
    if (zones.length) {
      const seg = segmented(zones.map((z) => ({ value: z.id, label: z.flex ? `${z.name} · ${tl('flexibel')}` : z.name })), () => zone ?? '', (v) => {
        zone = v;
        render();
      });
      zoneBox.replaceChildren(el('span', { class: 'muted small' }, [tl('Zone (Starrflex):')]), seg.root);
    }
    const full = s;
    const zs = zoneStack(full, zone);
    // the copper layer i of the zone's build-up in the whole stackup
    const main = (i: number) => (zs === full || !zs ? i : full.cu.findIndex((c) => c.id === zs.cu[i].id));
    const zoneArg = zones.length && zone !== zones[0].id ? zone : undefined;
    if (!zs) {
      head.textContent = '';
      list.replaceChildren(el('div', { class: 'muted small' }, [tl('Die Zone hat keine zwei Kupferlagen.')]));
      return;
    }
    const s0 = zs;
    const preset = STACK_PRESETS.find((p) => p.id === full.preset);
    const planes = s0.cu.filter((c) => c.role === 'plane').length;
    head.textContent = tl`${preset ? preset.label : tl`Eigener Aufbau · ${s0.cu.length} Lagen`} · davon ${planes} Ebenen · Gesamtdicke ${fmt(toUnit(layerZ(s0).H, u), 4)} ${UNIT_LABEL[u]}`;
    const rows: HTMLElement[] = [];
    const li = store.linkInfo();
    // what is linked now, as places in the shown build-up (only when it is the linked zone's)
    const ok = li && !('error' in li) && (store.link?.zone ?? zones[0]?.id) === zone ? li.src : null;
    const linkedIdx = ok && ok.idx2 === undefined ? ok.idx : -1;
    const pairs = dualPairs(s0);
    if (pairs.length) rows.push(el('div', { class: 'lp-sec' }, [tl('Eine Lage')]));
    for (const i of signalLayers(s0)) {
      const m = traceFromLayer(s0, i, store.params);
      const name = el('span', { class: 'lp-name' }, [s0.cu[i].name]);
      if ('error' in m) {
        rows.push(el('button', { type: 'button', class: 'lp-row', disabled: true }, [name, el('span', { class: 'lp-topo' }, ['–']), el('span', { class: 'lp-dims muted' }, [m.error])]));
        continue;
      }
      const p = m.patch;
      const dims =
        m.topology === 'stripline'
          ? `H₁ ${len(p.h1!)} · εr ${fmt(p.er1!, 3)}  ·  H₂ ${len(p.h2!)} · εr ${fmt(p.er2!, 3)}`
          : m.topology === 'embedded'
            ? tl`H ${len(p.h1!)} · εr ${fmt(p.er1!, 3)}  ·  Deckschicht ${len(p.h2!)} · εr ${fmt(p.er2!, 3)}`
            : `H ${len(p.h1!)} · εr ${fmt(p.er1!, 3)}`;
      const row = el('button', { type: 'button', class: 'lp-row' + (i === linkedIdx ? ' on' : ''), title: i === linkedIdx ? tl`Bereits mit ${s0.cu[i].name} verknüpft` : tl`Mit ${s0.cu[i].name} verknüpfen` }, [
        name,
        el('span', { class: 'lp-topo' }, [TOPOLOGY_LABEL[m.topology]]),
        el('span', { class: 'lp-dims' }, [keep(`${dims}  ·  T ${len(p.t!)}`)]),
      ]);
      row.addEventListener('click', () => {
        // the layer it is linked to already: keep the local overrides
        if (i === linkedIdx) return close();
        store.linkTo(main(i), undefined, zoneArg);
        close();
        toast(tl`Mit ${s0.cu[i].name} verknüpft: ${TOPOLOGY_LABEL[m.topology]} – Strg+Z macht es rückgängig`);
      });
      rows.push(row);
    }
    if (!signalLayers(s0).length) rows.push(el('div', { class: 'muted small' }, [tl('Der Aufbau hat keine Signallage.')]));
    if (pairs.length) {
      rows.push(el('div', { class: 'lp-sec' }, [tl('Zwei Lagen'), el('span', { class: 'muted' }, [` · ${opts.pairNote}`])]));
      // trace tool: trace 1 (drawn below) on the lower layer; crosstalk tool: both ways round
      const ways: [number, number][] = opts.pairs === 'ordered' ? pairs.flatMap(([a, b]) => [[a, b], [b, a]] as [number, number][]) : pairs.map(([a, b]) => [b, a]);
      for (const [a, b] of ways) {
        const m = dualFromLayers(s0, a, b);
        if ('error' in m) continue;
        const p = m.patch;
        const on = !!ok && ok.idx2 !== undefined && (opts.pairs === 'ordered' ? ok.idx === a && ok.idx2 === b : Math.min(ok.idx, ok.idx2) === Math.min(a, b) && Math.max(ok.idx, ok.idx2) === Math.max(a, b));
        const label = opts.pairs === 'ordered' ? `${s0.cu[a].name} → ${s0.cu[b].name}` : `${s0.cu[b].name}/${s0.cu[a].name}`;
        const what = opts.pairs === 'ordered' ? tl`Aggressor auf ${s0.cu[a].name}, Victim auf ${s0.cu[b].name}` : tl`${s0.cu[b].name} und ${s0.cu[a].name}`;
        const dims = tl`H₁ ${len(p.h1!)} · εr ${fmt(p.er1!, 3)}  ·  H₂ ${len(p.h2!)} · εr ${fmt(p.er2!, 3)}\nzwischen Hₛ ${len(p.hs!)} · εr ${fmt(p.ers!, 3)} (${p.coreBetween ? tl('Kern') : 'Prepreg'})  ·  T ${len(p.t!)}`;
        const row = el('button', { type: 'button', class: 'lp-row pair' + (on ? ' on' : ''), title: on ? tl`Bereits mit ${what} verknüpft` : tl`Mit ${what} verknüpfen` }, [
          el('span', { class: 'lp-name' }, [label]),
          el('span', { class: 'lp-topo' }, [opts.pairLabel]),
          el('span', { class: 'lp-dims' }, [keep(dims)]),
        ]);
        row.addEventListener('click', () => {
          if (on) return close();
          store.linkTo(main(a), main(b), zoneArg);
          close();
          toast(tl`Mit ${what} verknüpft: ${opts.pairLabel} – Strg+Z macht es rückgängig`);
        });
        rows.push(row);
      }
    }
    list.replaceChildren(...rows);
  }

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !document.querySelector('.stk-modal')) close();
  };
  const edit = el('button', { type: 'button', class: 'btn ghost' }, [tl('Lagenaufbau bearbeiten …')]);
  edit.addEventListener('click', () =>
    openStackupEditor(s, u, (ns) => {
      s = ns;
      saveStackup(s);
      store.refreshStack(s);
      render();
    }),
  );
  const cancel = el('button', { type: 'button', class: 'btn ghost' }, [tl('Abbrechen')]);
  cancel.addEventListener('click', close);
  const dialog = el('div', { class: 'modal lp-modal', role: 'dialog', 'aria-label': tl('Lage aus dem Lagenaufbau übernehmen') }, [
    el('header', { class: 'modal-head' }, [el('h3', {}, [tl('Mit Lagenaufbau verknüpfen')])]),
    el('p', { class: 'muted small' }, [
      tl`Der Lagenaufbau ist derselbe wie in den anderen Tools. Die nächsten Ebenen über und unter der Lage werden zu Bezugsebenen, die Dielektrika dazwischen zu H mit dickengewichtetem εr. Ändert sich der Aufbau, folgen die Werte. Was du im ${tool} änderst, gilt nur für dieses Profil und wird nicht in den Lagenaufbau geschrieben. Breite, Abstand und Ätzform bleiben unverändert.`,
    ]),
    zoneBox,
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
