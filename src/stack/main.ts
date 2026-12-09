// The layer stack tab: the build-up of the board as a fabricator documents it
// (after the stackup tool the user brought in), and the stackup every other
// tool of the suite computes with. Several sheets between two copper layers
// become one equivalent dielectric for the tools; the solvers are unchanged.

import '../styles.css';
import './stack.css';
import { el, icon, segmented, toggle, toast, download } from '../ui/dom';
import { fmt, fmtLen, fromUnit, UNIT_LABEL, OZ_MM, type LengthUnit } from '../app/units';
import { suiteNav } from '../suite/nav';
import { sitePage } from '../suite/site';
import { startNewProject } from '../suite/newProject';
import { openProjectDialog } from '../suite/exportDialog';
import { loadStackup, saveStackup, MASK_COLORS, STACK_STORAGE_KEY, type StackVia, type ViaKind, type ViaFill } from '../suite/stackup';
import { tl, dec } from '../i18n';
import { numText, parseNum } from '../ui/numText';
import {
  flatten, unflatten, checkRows, isCopper, isDielectric, hasWeave, typeLabel, ROW_TYPES, freshId, defaultsOf, renumberRows,
  setField, setType, insertAt, removeAt, moveRow, forceSymmetry, isSymmetric, metrics, advice, gapSummary, stackedMicroviaRisk, TAB_PRESETS,
  type Row, type RowType, type TabState,
} from './model';
import { loadLibrary, saveLibrary, parseLibrary, dkDfAt, matches, rowTypeOf, MAT_TYPES, DEFAULT_LIBRARY, type Material, type MatType } from './materials';
import { drawStack, DEFAULT_VIEW, COL_IDS, type ColId, type DrawView, type HitBox } from './draw';
import { fromLegacy, toLegacy, ipc2581, fileStem } from './exchange';
import { sheetHTML } from './sheet';

// ------------------------------------------------------------------ UI settings
interface StackUI {
  unit: LengthUnit;
  view: DrawView;
  tab: 'layers' | 'vias' | 'press';
  compactTable: boolean;
  freq: number;
  palette: 'active' | 'library';
  matType: MatType | 'All';
}
const UI_KEY = 'stack-ui';
const FREQS = [1, 2.5, 5, 10, 20];

function loadUI(): StackUI {
  const def: StackUI = { unit: 'um', view: structuredClone(DEFAULT_VIEW), tab: 'layers', compactTable: false, freq: 2.5, palette: 'active', matType: 'All' };
  try {
    const r = JSON.parse(localStorage.getItem(UI_KEY) ?? 'null') as Partial<StackUI> | null;
    if (!r) return def;
    const v = (r.view ?? {}) as Partial<DrawView>;
    const cols = { ...def.view.cols };
    for (const c of COL_IDS) if (typeof v.cols?.[c] === 'boolean') cols[c] = v.cols[c];
    return {
      unit: r.unit === 'mm' || r.unit === 'mil' ? r.unit : 'um',
      view: {
        cols,
        compact: v.compact === true,
        fit: v.fit === true,
        viaInfo: v.viaInfo === true,
        remarks: v.remarks === 'bottom' ? 'bottom' : 'side',
        light: v.light === true,
      },
      tab: r.tab === 'vias' || r.tab === 'press' ? r.tab : 'layers',
      compactTable: r.compactTable === true,
      freq: FREQS.includes(r.freq as number) ? (r.freq as number) : 2.5,
      palette: r.palette === 'library' ? 'library' : 'active',
      matType: MAT_TYPES.includes(r.matType as MatType) ? (r.matType as MatType) : 'All',
    };
  } catch {
    return def;
  }
}
const ui = loadUI();
const saveUI = () => {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(ui));
  } catch {
    /* private mode */
  }
};

// ------------------------------------------------------------------ state and history
let st: TabState = flatten(loadStackup());
let lib = loadLibrary();
let selected: string | null = null;
let hovered: string | null = null;
const past: string[] = [];
const future: string[] = [];

const used = () => new Set([...st.rows.map((r) => r.id), ...st.doc.vias.map((v) => v.id), ...st.doc.press.map((p) => p.id)]);
const indexOf = (id: string | null) => (id ? st.rows.findIndex((r) => r.id === id) : -1);

/** write the build-up for the suite; the list as stored (repaired) comes back */
function persist(): void {
  const s = unflatten(st);
  saveStackup(s);
  const keepSel = selected;
  st = flatten(s);
  if (keepSel && indexOf(keepSel) < 0) selected = null;
}

/** take a new state if it is a build-up; false (with the reason shown) if not */
function commit(next: TabState, note?: string): boolean {
  const bad = checkRows(next.rows);
  if (bad) {
    toast(bad, 'err', 4500);
    render();
    return false;
  }
  past.push(JSON.stringify(st));
  if (past.length > 100) past.shift();
  future.length = 0;
  st = next;
  persist();
  render();
  if (note) toast(note, 'ok', 3500, { label: tl('Rückgängig'), run: undo });
  return true;
}
const withRows = (rows: Row[]): TabState => ({ ...st, preset: 'custom', rows });
const withDoc = (patch: Partial<TabState['doc']>): TabState => ({ ...st, doc: { ...st.doc, ...patch } });

function undo(): void {
  const prev = past.pop();
  if (!prev) return;
  future.push(JSON.stringify(st));
  st = JSON.parse(prev);
  persist();
  render();
}
function redo(): void {
  const next = future.pop();
  if (!next) return;
  past.push(JSON.stringify(st));
  st = JSON.parse(next);
  persist();
  render();
}

// another tab of the browser changed the stackup
window.addEventListener('storage', (e: StorageEvent) => {
  if (e.key !== STACK_STORAGE_KEY) return;
  st = flatten(loadStackup());
  past.length = future.length = 0;
  render();
});

// ------------------------------------------------------------------ inputs
const U = () => UNIT_LABEL[ui.unit];
const showLen = (mm: number) => fmtLen(mm, ui.unit, 4);

/** a length typed in the current unit, or with its own (mm, µm, mil, oz for copper) */
function readLen(text: string, oz: boolean): number | null {
  const m = (numText(text) ?? '').match(/^([\d.]+)\s*(mm|um|µm|mil|oz)?$/i);
  const v = m ? Number(m[1]) : NaN;
  if (!isFinite(v) || v <= 0) return null;
  const u = m![2]?.toLowerCase();
  if (u === 'oz') return oz ? v * OZ_MM : null;
  return fromUnit(v, u ? (u === 'µm' ? 'um' : (u as LengthUnit)) : ui.unit);
}

function cellInput(value: string, cls: string, title: string, onSet: (v: string) => void): HTMLInputElement {
  const i = el('input', { type: 'text', class: cls, value, title, spellcheck: 'false' }) as HTMLInputElement;
  i.addEventListener('change', () => onSet(i.value));
  i.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') i.blur();
  });
  return i;
}

// ------------------------------------------------------------------ header
const unitSeg = segmented<LengthUnit>(
  [
    { value: 'mm', label: 'mm' },
    { value: 'um', label: 'µm' },
    { value: 'mil', label: 'mil' },
  ],
  () => ui.unit,
  (v) => {
    ui.unit = v;
    saveUI();
    render();
  },
);
const fileIn = el('input', { type: 'file', accept: '.json,application/json', hidden: true }) as HTMLInputElement;
const libIn = el('input', { type: 'file', accept: '.json,application/json', hidden: true }) as HTMLInputElement;
const exportMenu = el('div', { class: 'menu hidden' }, [
  el('button', { type: 'button', onclick: () => printSheet() }, [icon('download'), tl('Fertigungsblatt drucken / PDF')]),
  el('button', { type: 'button', onclick: () => exportPNG() }, [icon('image'), tl('Zeichnung als PNG')]),
  el('button', { type: 'button', onclick: () => download(`${fileStem(st)}_Allegro_IPC2581.xml`, ipc2581(st), 'application/xml') }, [icon('download'), tl('Lagenaufbau als IPC-2581')]),
  el('div', { class: 'menu-sep', role: 'separator' }),
  el('button', { type: 'button', onclick: () => download(`${fileStem(st)}_suite.json`, JSON.stringify(toLegacy(st, ui.view, lib), null, 2), 'application/json') }, [icon('download'), tl('Lagenaufbau speichern (Suite-JSON)')]),
  el('button', { type: 'button', onclick: () => fileIn.click() }, [icon('upload'), tl('Lagenaufbau laden (Suite-JSON) …')]),
  el('button', { type: 'button', onclick: () => libIn.click() }, [icon('upload'), tl('Materialbibliothek laden (JSON) …')]),
  el('button', { type: 'button', onclick: () => download('material_library.json', JSON.stringify(lib.lib, null, 2), 'application/json') }, [icon('download'), tl('Materialbibliothek speichern (JSON)')]),
  el('div', { class: 'menu-sep', role: 'separator' }),
  el('button', { type: 'button', onclick: () => openProject() }, [icon('download'), tl('Profile & Export (PDF, CSV, Projekt) …')]),
  el('div', { class: 'menu-sep', role: 'separator' }),
  el('button', { type: 'button', onclick: () => commit(TAB_PRESETS.find((p) => p.id === '8l')!.make(), tl('Lagenaufbau zurückgesetzt')) }, [icon('reset'), tl('Lagenaufbau zurücksetzen')]),
  el('button', { type: 'button', onclick: () => startNewProject() }, [icon('reset'), tl('Neues Projekt (alles zurücksetzen) …')]),
]);
const exportBtn = el('button', { type: 'button', class: 'btn ghost', title: tl('Export, Import und Zurücksetzen') }, [icon('download'), el('span', { class: 'btn-label' }, ['Export'])]);
exportBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  exportMenu.classList.toggle('hidden');
});
document.addEventListener('click', () => exportMenu.classList.add('hidden'));
const undoBtn = el('button', { type: 'button', class: 'btn icon-only', title: tl('Rückgängig (Strg+Z)'), onclick: () => undo() }, [icon('undo')]) as HTMLButtonElement;
const redoBtn = el('button', { type: 'button', class: 'btn icon-only', title: tl('Wiederholen (Strg+Y)'), onclick: () => redo() }, [icon('redo')]) as HTMLButtonElement;
const header = el('header', { class: 'app-header' }, [
  el('div', { class: 'brand' }, [
    el('div', { class: 'logo', html: `<svg viewBox="0 0 32 32"><path d="M3 9h9v14h17" class="w"/><path d="M9 6h6v20H9z" class="c"/></svg>` }),
    el('div', {}, [el('div', { class: 'brand-name' }, ['Impedance Studio']), el('div', { class: 'brand-sub' }, [tl('Lagenaufbau für alle Werkzeuge')])]),
    suiteNav('stack'),
  ]),
  el('div', { class: 'header-tools' }, [
    undoBtn,
    redoBtn,
    el('div', { class: 'hgroup' }, [el('span', { class: 'hlabel' }, [tl('Einheit')]), unitSeg.root]),
    el('div', { class: 'menu-wrap' }, [exportBtn, exportMenu]),
  ]),
]);

// ------------------------------------------------------------------ title row: name, preset, metrics
const nameIn = el('input', { type: 'text', class: 'sk-name', maxlength: '80', placeholder: tl('Name des Aufbaus, z. B. Mainboard_v1.0') }) as HTMLInputElement;
nameIn.addEventListener('change', () => {
  const v = nameIn.value.replace(/[<>&"]/g, '').trim();
  if (v !== st.doc.name) commit(withDoc({ name: v }));
});
const presetSel = el('select', { class: 'sk-preset', title: tl('Vorlage laden') }) as HTMLSelectElement;
presetSel.append(el('option', { value: '' }, [tl('Vorlage laden …')]), ...TAB_PRESETS.map((p) => el('option', { value: p.id }, [p.label])));
presetSel.addEventListener('change', () => {
  const p = TAB_PRESETS.find((x) => x.id === presetSel.value);
  presetSel.value = '';
  if (p) commit(p.make(), tl`Vorlage „${p.label}“ geladen`);
});
const metricsRow = el('div', { class: 'sk-metrics' });
const metric = (title: string, value: string, cls = '', tip = '') =>
  el('div', { class: 'sk-metric ' + cls, title: tip }, [el('div', { class: 'sk-m-title' }, [title]), el('div', { class: 'sk-m-val' }, [value])]);

function renderMetrics(): void {
  const m = metrics(st);
  const ar = m.ar;
  metricsRow.replaceChildren(
    metric(tl('Gesamtdicke'), `${dec(m.total.toFixed(3))} mm`, '', tl('Summe aller Lagen, mit Lack und Oberfläche')),
    metric(tl('Signal / Ebene'), tl`${m.signals} Signal / ${m.planes} Ebene`),
    metric(tl('εr des Boards'), m.erBoard === null ? '–' : dec(fmt(m.erBoard, 3)), '', tl('Dickengewichtetes Mittel aller Isolationsschichten (Übersicht; die Werkzeuge rechnen mit den Werten zwischen den Kupferlagen)')),
    metric(
      tl('Max. Aspektverhältnis'),
      ar ? `${dec(ar.ar.toFixed(2))} : 1 (${ar.ok ? tl`OK ≤ ${dec(String(ar.limit))} : 1` : tl`hoch > ${dec(String(ar.limit))} : 1`})` : '–',
      ar ? (ar.ok ? 'ok' : 'warn') : '',
      ar ? tl`Schlechtestes Via: ${ar.via}. Übliche Grenzen: Microvia 0,75 : 1, gebohrt 8 : 1 (Bohrtiefe zu Durchmesser; beim Hersteller nachfragen)` : tl('Keine Vias definiert'),
    ),
    metric(tl('Verzugsrisiko'), m.balanced ? tl('gering (symmetrisch)') : tl('mittel (unsymmetrisch)'), m.balanced ? 'ok' : 'warn', tl('Typen und Dicken oben und unten gleich (± 5 µm)')),
    metric(tl('Presszyklen'), String(st.doc.press.length)),
  );
}

// ------------------------------------------------------------------ symmetry bar and advice
const symToggle = toggle(tl('Symmetrisch bearbeiten'), () => st.doc.symmetric, (v) => {
  const next = withDoc({ symmetric: v });
  if (v && !isSymmetric(st.rows)) next.rows = forceSymmetry(st.rows);
  commit(next, v && !isSymmetric(st.rows) ? tl('Untere Hälfte an die obere angeglichen') : undefined);
}, tl('Änderungen werden an der Mitte gespiegelt'));
const adviceChip = el('button', { type: 'button', class: 'sk-advice-chip', 'aria-expanded': 'false' });
const adviceList = el('div', { class: 'sk-advice', hidden: true });
adviceChip.addEventListener('click', () => {
  adviceList.hidden = !adviceList.hidden;
  adviceChip.setAttribute('aria-expanded', String(!adviceList.hidden));
});
const mirrorBtn = el('button', { type: 'button', class: 'btn small', title: tl('Untere Hälfte an die obere angleichen') }, [tl('Oben → unten spiegeln')]);
mirrorBtn.addEventListener('click', () => commit(withRows(forceSymmetry(st.rows)), tl('Untere Hälfte an die obere angeglichen')));

function renderAdvice(): void {
  const w = advice(st);
  adviceChip.hidden = !w.length;
  adviceChip.textContent = `⚠ ${w.length === 1 ? tl('1 Hinweis') : tl`${w.length} Hinweise`}`;
  adviceList.replaceChildren(el('div', { class: 'sk-advice-title' }, [tl('Hinweise zum Aufbau')]), el('ul', {}, w.map((x) => el('li', {}, [x]))));
  if (!w.length) adviceList.hidden = true;
}

// ------------------------------------------------------------------ layer table
const tabSeg = segmented<StackUI['tab']>(
  [
    { value: 'layers', label: tl('Lagen') },
    { value: 'vias', label: 'Vias' },
    { value: 'press', label: tl('Presszyklen') },
  ],
  () => ui.tab,
  (v) => {
    ui.tab = v;
    saveUI();
    render();
  },
  'sk-tabs',
);
const densitySeg = segmented<'normal' | 'compact'>(
  [
    { value: 'normal', label: tl('Normal') },
    { value: 'compact', label: tl('Kompakt') },
  ],
  () => (ui.compactTable ? 'compact' : 'normal'),
  (v) => {
    ui.compactTable = v === 'compact';
    saveUI();
    render();
  },
);

/** a new layer: below the selected one, else in the middle */
function addLayer(kind: 'copper' | 'dielectric' | 'finish'): void {
  const ids = used();
  const rows = st.rows;
  if (kind === 'finish') {
    const first = rows.findIndex((r) => isCopper(r.type));
    const fin = (): Row => ({ id: freshId(ids, 'p'), name: '', ...defaultsOf('finish') });
    const out = rows.map((r) => ({ ...r }));
    // on the outer copper: above the top one, and below the bottom one when symmetric
    if (st.doc.symmetric) {
      let last = -1;
      out.forEach((r, i) => isCopper(r.type) && (last = i));
      out.splice(last + 1, 0, fin());
    }
    out.splice(first, 0, fin());
    commit(withRows(out));
    return;
  }
  const sel = indexOf(selected);
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  const at = sel >= 0 ? sel : cuIdx[Math.floor((cuIdx.length - 1) / 2)];
  const below = rows[at];
  const diel = (): Row => {
    // a copy of the dielectric next to it, else a prepreg
    const ref = rows[at + 1] && isDielectric(rows[at + 1].type) ? rows[at + 1] : isDielectric(below.type) ? below : null;
    return ref ? { ...ref, id: freshId(ids, 'p') } : { id: freshId(ids, 'p'), name: '', ...defaultsOf('prepreg') };
  };
  let block: Row[];
  if (kind === 'dielectric') block = [diel()];
  else {
    const cu: Row = { id: freshId(ids, 'k'), name: '', ...defaultsOf('signal') };
    block = isCopper(below.type) ? [diel(), cu] : [cu, diel()];
  }
  const out = insertAt(rows, at + 1, block, st.doc.symmetric, ids);
  if (commit(withRows(out))) {
    selected = block[block.length - 1].id;
    render();
  }
}

const tbody = el('tbody');
const layerTable = el('table', { class: 'sk-table' }, [
  el('thead', {}, [
    el('tr', {}, [
      el('th', { class: 'sk-h-drag' }),
      el('th', {}, ['Name']),
      el('th', {}, [tl('Typ')]),
      el('th', {}, ['Material']),
      el('th', { class: 'num sk-h-th' }),
      el('th', { class: 'num', title: tl('Permittivität (Dk)') }, ['εr']),
      el('th', { class: 'num', title: tl('Verlustfaktor (Df)') }, ['tan δ']),
      el('th', {}, [tl('Glasgewebe')]),
      el('th', {}, [tl('Harz')]),
      el('th', {}),
    ]),
  ]),
  tbody,
]);

function typeSelect(r: Row, i: number): HTMLSelectElement {
  const s = el('select', { title: tl('Typ der Lage') }, ROW_TYPES.map((t) => el('option', { value: t }, [typeLabel(t)]))) as HTMLSelectElement;
  s.value = r.type;
  s.addEventListener('change', () => commit(withRows(setType(st.rows, i, s.value as RowType, st.doc.symmetric))));
  return s;
}

function matInput(r: Row, i: number): HTMLInputElement {
  const m = cellInput(r.material, 'sk-in sk-in-mat', 'Material', (v) => commit(withRows(setField(st.rows, i, 'material', v.replace(/[<>&"]/g, '').trim().slice(0, 40), st.doc.symmetric))));
  if (isCopper(r.type)) m.placeholder = tl('Kupfer');
  return m;
}

function renderTable(): void {
  (layerTable.querySelector('.sk-h-th') as HTMLElement).textContent = `${tl('Dicke')} [${U()}]`;
  layerTable.classList.toggle('compact', ui.compactTable);
  const rows = st.rows;
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  const out: HTMLElement[] = [];
  rows.forEach((r, i) => {
    const cu = isCopper(r.type);
    const plain = (s: string) => el('span', { class: 'sk-dash' }, [s]);
    const del = el('button', { type: 'button', class: 'btn small ghost sk-del', title: tl('Lage entfernen') }, ['✕']);
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      commit(withRows(removeAt(st.rows, i, st.doc.symmetric)));
    });
    const handle = el('span', { class: 'sk-handle', title: tl('Ziehen zum Verschieben (oder Alt+↑/↓)') }, ['⋮⋮']);
    handle.addEventListener('pointerdown', (e) => startDrag(e, i));
    const tr = el('tr', { class: `sk-row t-${r.type}${r.id === selected ? ' sel' : ''}`, 'data-i': String(i), 'data-id': r.id }, [
      el('td', {}, [handle]),
      el('td', {}, [cu ? cellInput(r.name, 'sk-in sk-in-name', tl('Name der Kupferlage'), (v) => commit(withRows(setField(st.rows, i, 'name', v.replace(/[<>&"]/g, '').trim().slice(0, 24), false)))) : plain('—')]),
      el('td', {}, [typeSelect(r, i)]),
      el('td', {}, [matInput(r, i)]),
      el('td', { class: 'num' }, [
        cellInput(showLen(r.h), 'sk-in sk-in-num', cu ? tl('Kupferdicke (auch 1oz)') : tl('Dicke'), (v) => {
          const h = readLen(v, cu);
          if (h === null || (cu && h > 0.5) || h > 10) {
            toast(tl('Ungültige Dicke'), 'err');
            render();
            return;
          }
          commit(withRows(setField(st.rows, i, 'h', h, st.doc.symmetric)));
        }),
      ]),
      el('td', { class: 'num' }, [
        cu || r.type === 'finish'
          ? plain('—')
          : cellInput(fmt(r.er, 4), 'sk-in sk-in-short', tl('Permittivität (Dk)'), (v) => {
              const x = parseNum(v);
              if (!(x >= 1 && x <= 20)) return void (toast(tl('εr zwischen 1 und 20'), 'err'), render());
              commit(withRows(setField(st.rows, i, 'er', x, st.doc.symmetric)));
            }),
      ]),
      el('td', { class: 'num' }, [
        cu || r.type === 'finish'
          ? plain('—')
          : cellInput(fmt(r.tand, 3), 'sk-in sk-in-tand', tl('Verlustfaktor (Df)'), (v) => {
              const x = parseNum(v);
              if (!(x >= 0 && x <= 0.2)) return void (toast(tl('tan δ zwischen 0 und 0,2'), 'err'), render());
              commit(withRows(setField(st.rows, i, 'tand', x, st.doc.symmetric)));
            }),
      ]),
      el('td', {}, [hasWeave(r.type) ? cellInput(r.cloth, 'sk-in sk-in-cloth', tl('Glasgewebe, z. B. 1080'), (v) => commit(withRows(setField(st.rows, i, 'cloth', v.replace(/[<>&"]/g, '').trim().slice(0, 20), st.doc.symmetric)))) : plain('—')]),
      el('td', {}, [hasWeave(r.type) ? cellInput(r.resin, 'sk-in sk-in-resin', tl('Harzgehalt, z. B. 65%'), (v) => commit(withRows(setField(st.rows, i, 'resin', v.replace(/[<>&"]/g, '').trim().slice(0, 20), st.doc.symmetric)))) : plain('—')]),
      el('td', { class: 'sk-act' }, [del]),
    ]);
    tr.addEventListener('pointerenter', () => setHover(r.id));
    tr.addEventListener('pointerleave', () => setHover(null));
    tr.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('input, select, button')) return;
      select(r.id === selected ? null : r.id);
    });
    tr.addEventListener('focusin', () => select(r.id, false));
    // a material from the palette dropped onto the layer
    tr.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('application/x-material')) return;
      e.preventDefault();
      tr.classList.add('drop');
    });
    tr.addEventListener('dragleave', () => tr.classList.remove('drop'));
    tr.addEventListener('drop', (e) => {
      const id = e.dataTransfer?.getData('application/x-material');
      tr.classList.remove('drop');
      if (!id) return;
      e.preventDefault();
      const m = lib.lib.find((x) => x.id === id);
      if (m) applyMaterial(m, i);
    });
    out.push(tr);
    // after the last sheet between two copper layers: what the other tools get
    const k = cuIdx.indexOf(i + 1);
    if (k > 0) {
      const g = gapSummary(rows, cuIdx[k - 1], cuIdx[k]);
      if (g.n > 1)
        out.push(
          el('tr', { class: 'sk-eq', title: tl('Die anderen Werkzeuge rechnen zwischen diesen Kupferlagen mit einer Schicht: Summe der Dicken, εr in Reihe (H/Σ h/εr), tan δ nach Feldenergie gewichtet') }, [
            el('td', {}),
            el('td', { colspan: '3' }, [tl`↳ Ersatz ${rows[cuIdx[k - 1]].name}–${rows[cuIdx[k]].name} für die Berechnung (${g.n} Schichten)`]),
            el('td', { class: 'num' }, [showLen(g.h)]),
            el('td', { class: 'num' }, [dec(fmt(g.er, 4))]),
            el('td', { class: 'num' }, [dec(fmt(g.tand, 3))]),
            el('td', { colspan: '3' }),
          ]),
        );
    }
  });
  tbody.replaceChildren(...out);
}

function select(id: string | null, redraw = true): void {
  if (selected === id) return;
  selected = id;
  for (const tr of tbody.querySelectorAll('tr.sk-row')) tr.classList.toggle('sel', (tr as HTMLElement).dataset.id === id);
  if (redraw) drawSoon();
  syncPaletteHint();
}

/** move a layer (its twin along when symmetric) */
function moveTo(from: number, to: number): void {
  const next = moveRow(st.rows, from, to, st.doc.symmetric);
  const broke = st.doc.symmetric && isSymmetric(st.rows) && !isSymmetric(next);
  commit(withRows(next), broke ? tl('Die Mittellage verschoben: der Aufbau ist nicht mehr symmetrisch') : undefined);
}

// ---- moving a layer by its handle (mouse and touch)
let drag: { from: number; to: number; ghost: HTMLElement } | null = null;
function startDrag(e: PointerEvent, from: number): void {
  e.preventDefault();
  const tr = (e.target as HTMLElement).closest('tr')!;
  tr.classList.add('dragging');
  drag = { from, to: from, ghost: tr };
  const move = (ev: PointerEvent) => {
    if (!drag) return;
    const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('tr.sk-row') as HTMLElement | null;
    for (const r of tbody.querySelectorAll('.over-top, .over-bot')) r.classList.remove('over-top', 'over-bot');
    if (!over) return;
    const i = Number(over.dataset.i);
    const box = over.getBoundingClientRect();
    const below = ev.clientY > box.top + box.height / 2;
    over.classList.add(below ? 'over-bot' : 'over-top');
    drag.to = below ? i + 1 : i;
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    if (!drag) return;
    const { from: f, to } = drag;
    drag = null;
    if (to !== f && to !== f + 1) moveTo(f, to);
    else render();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
}

const addCu = el('button', { type: 'button', class: 'btn small primary', title: tl('Kupferlage mit Isolationsschicht unter der gewählten Lage einfügen') }, [tl('+ Kupferlage')]);
addCu.addEventListener('click', () => addLayer('copper'));
const addDiel = el('button', { type: 'button', class: 'btn small primary', title: tl('Isolationsschicht unter der gewählten Lage einfügen (Prepreg, Core, Polyimid, Kleber …)') }, [tl('+ Isolationsschicht')]);
addDiel.addEventListener('click', () => addLayer('dielectric'));
const addFin = el('button', { type: 'button', class: 'btn small primary', title: tl('Oberfläche (z. B. ENIG) auf das äußere Kupfer') }, [tl('+ Oberfläche')]);
addFin.addEventListener('click', () => addLayer('finish'));

// ------------------------------------------------------------------ material palette
const matSearch = el('input', { type: 'search', class: 'sk-mat-search', placeholder: tl('Suchen, z. B. 370HR 75') }) as HTMLInputElement;
matSearch.addEventListener('input', () => renderPalette());
const matTypeSel = el('select', {}, [el('option', { value: 'All' }, [tl('Alle Typen')]), ...MAT_TYPES.map((t) => el('option', { value: t }, [typeLabel(rowTypeOf(t))]))]) as HTMLSelectElement;
matTypeSel.addEventListener('change', () => {
  ui.matType = matTypeSel.value as StackUI['matType'];
  saveUI();
  renderPalette();
});
const freqSel = el('select', { title: tl('Frequenz für Dk und Df der Materialien') }, FREQS.map((f) => el('option', { value: String(f) }, [`@ ${dec(String(f))} GHz`]))) as HTMLSelectElement;
freqSel.addEventListener('change', () => {
  ui.freq = Number(freqSel.value);
  saveUI();
  renderPalette();
});
const paletteSeg = segmented<StackUI['palette']>(
  [
    { value: 'active', label: tl('★ Aktive Palette') },
    { value: 'library', label: tl('Ganze Bibliothek') },
  ],
  () => ui.palette,
  (v) => {
    ui.palette = v;
    saveUI();
    renderPalette();
  },
);
const matGrid = el('div', { class: 'sk-mat-grid' });
const paletteHint = el('div', { class: 'sk-mat-hint muted small' });

function syncPaletteHint(): void {
  const r = st.rows[indexOf(selected)];
  paletteHint.textContent = r && isDielectric(r.type)
    ? tl`Klick auf ein Material setzt es in die gewählte Lage (${typeLabel(r.type)} #${indexOf(selected) + 1}); oder auf eine Isolationsschicht ziehen.`
    : tl('Eine Isolationsschicht in der Tabelle wählen und ein Material anklicken, oder das Material auf die Schicht ziehen.');
}

function applyMaterial(m: Material, i: number): void {
  const r = st.rows[i];
  if (!r || !isDielectric(r.type)) {
    toast(tl('Materialien gehören auf Isolationsschichten, nicht auf Kupfer oder Oberflächen'), 'err', 4000);
    return;
  }
  const { dk, df } = dkDfAt(m, ui.freq);
  const patch = { type: rowTypeOf(m.type), material: m.material, cloth: m.clothType ?? '', resin: m.resin ?? '', h: m.thickness / 1000, er: dk, tand: df };
  const out = st.rows.map((x) => ({ ...x }));
  Object.assign(out[i], patch);
  const j = out.length - 1 - i;
  if (st.doc.symmetric && j !== i && isDielectric(out[j].type)) Object.assign(out[j], patch);
  commit(withRows(out), tl`${m.material} gesetzt`);
}

function renderPalette(): void {
  matTypeSel.value = ui.matType;
  freqSel.value = String(ui.freq);
  paletteSeg.sync();
  const list = lib.lib.filter((m) => matches(m, matSearch.value, ui.matType) && (ui.palette === 'library' || lib.pinned.includes(m.id)));
  if (!list.length) {
    matGrid.replaceChildren(
      el('div', { class: 'sk-mat-empty muted' }, [ui.palette === 'active' ? tl('Keine Materialien in der aktiven Palette. Unter „Ganze Bibliothek“ mit ☆ welche anheften.') : tl('Kein passendes Material in der Bibliothek.')]),
    );
    return;
  }
  matGrid.replaceChildren(
    ...list.slice(0, 300).map((m) => {
      const { dk, df } = dkDfAt(m, ui.freq);
      const pinned = lib.pinned.includes(m.id);
      const pin = el('button', { type: 'button', class: 'sk-pin' + (pinned ? ' on' : ''), title: pinned ? tl('Aus der aktiven Palette nehmen') : tl('In die aktive Palette') }, [pinned ? '★' : '☆']);
      pin.addEventListener('click', (e) => {
        e.stopPropagation();
        lib.pinned = pinned ? lib.pinned.filter((x) => x !== m.id) : [...lib.pinned, m.id];
        saveLibrary(lib);
        renderPalette();
      });
      const card = el('div', { class: 'sk-mat', draggable: 'true', tabindex: '0', role: 'button', title: tl('Auf die gewählte Isolationsschicht setzen') }, [
        pin,
        el('div', { class: 'sk-mat-head' }, [el('span', {}, [`${m.material}${m.clothType ? ` (${m.clothType})` : ''}`]), el('span', { class: 'sk-mat-tag' }, [typeLabel(rowTypeOf(m.type))])]),
        el('div', { class: 'sk-mat-det' }, [`${dec(fmt(m.thickness, 4))} µm${m.resin ? ` · ${tl('Harz')} ${m.resin}` : ''}`]),
        el('div', { class: 'sk-mat-det sk-mat-f' }, [`@ ${dec(String(ui.freq))} GHz: Dk ${dec(dk.toFixed(2))} · Df ${dec(df.toFixed(4))}`]),
      ]);
      card.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('application/x-material', m.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      });
      const use = () => {
        const i = indexOf(selected);
        if (i < 0) toast(tl('Zuerst eine Isolationsschicht in der Tabelle wählen'), 'err', 3500);
        else applyMaterial(m, i);
      };
      card.addEventListener('click', use);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          use();
        }
      });
      return card;
    }),
  );
}

const palettePanel = el('section', { class: 'sk-palette' }, [
  el('div', { class: 'sk-sec-head' }, [
    el('span', { class: 'sk-sec-title' }, [tl('Materialbibliothek')]),
    el('div', { class: 'tb-spacer' }),
    el('button', { type: 'button', class: 'btn small ghost', onclick: () => libIn.click(), title: tl('Bibliothek im JSON-Format des Suite-Tools laden') }, [icon('upload'), tl('Laden')]),
    el('button', {
      type: 'button',
      class: 'btn small ghost',
      title: tl('Mitgelieferte Bibliothek wiederherstellen'),
      onclick: () => {
        lib = structuredClone(DEFAULT_LIBRARY);
        saveLibrary(lib);
        renderPalette();
      },
    }, [icon('reset')]),
  ]),
  el('div', { class: 'sk-mat-bar' }, [paletteSeg.root, matSearch, matTypeSel, freqSel]),
  paletteHint,
  matGrid,
]);

// ------------------------------------------------------------------ vias
const viaBody = el('tbody');
const viaWarn = el('div', { class: 'sk-warnbox', hidden: true }, [
  tl('⚠ Gestapelte Microvias: aneinandergereihte Microvias können an den Grenzflächen reißen oder schlecht gefüllt sein – IPC-6012 und die Grenzen des Herstellers für gestapelte Microvias prüfen.'),
]);
const addVia = el('button', { type: 'button', class: 'btn small primary' }, [tl('+ Via')]);
addVia.addEventListener('click', () => {
  const cu = st.rows.filter((r) => isCopper(r.type));
  const v: StackVia = { id: freshId(used(), 'v'), name: `Via ${st.doc.vias.length + 1}`, from: cu[0].id, to: cu[cu.length - 1].id, drill: 0.2, kind: 'auto', fill: 'none', stacked: false, capped: false };
  commit(withDoc({ vias: [...st.doc.vias, v] }));
});

function setVia(i: number, patch: Partial<StackVia>): void {
  const vias = st.doc.vias.map((v, k) => (k === i ? { ...v, ...patch } : v));
  commit(withDoc({ vias }));
}

function renderVias(): void {
  const cu = st.rows.filter((r) => isCopper(r.type));
  const cuSel = (val: string, set: (id: string) => void) => {
    const s = el('select', {}, cu.map((c) => el('option', { value: c.id }, [c.name]))) as HTMLSelectElement;
    s.value = val;
    s.addEventListener('change', () => set(s.value));
    return s;
  };
  const sel = <T extends string>(opts: [T, string][], val: T, set: (v: T) => void) => {
    const s = el('select', {}, opts.map(([v, l]) => el('option', { value: v }, [l]))) as HTMLSelectElement;
    s.value = val;
    s.addEventListener('change', () => set(s.value as T));
    return s;
  };
  const check = (val: boolean, title: string, set: (v: boolean) => void) => {
    const c = el('input', { type: 'checkbox', title }) as HTMLInputElement;
    c.checked = val;
    c.addEventListener('change', () => set(c.checked));
    return c;
  };
  viaBody.replaceChildren(
    ...st.doc.vias.map((v, i) => {
      const del = el('button', { type: 'button', class: 'btn small ghost sk-del', title: tl('Via entfernen') }, ['✕']);
      del.addEventListener('click', () => commit(withDoc({ vias: st.doc.vias.filter((_, k) => k !== i) })));
      return el('tr', {}, [
        el('td', {}, [cellInput(v.name, 'sk-in sk-in-name', 'Name', (x) => setVia(i, { name: x.replace(/[<>&"]/g, '').trim().slice(0, 40) || v.name }))]),
        el('td', {}, [cuSel(v.from, (id) => setVia(i, { from: id }))]),
        el('td', {}, [cuSel(v.to, (id) => setVia(i, { to: id }))]),
        el('td', { class: 'num' }, [
          cellInput(showLen(v.drill), 'sk-in sk-in-num', tl('Bohrdurchmesser'), (x) => {
            const d = readLen(x, false);
            if (d === null || d > 10) return void (toast(tl('Ungültiger Durchmesser'), 'err'), render());
            setVia(i, { drill: d });
          }),
        ]),
        el('td', {}, [sel<ViaKind>([['auto', 'Auto'], ['drilled', tl('gebohrt')], ['microvia', 'Microvia']], v.kind, (k) => setVia(i, { kind: k }))]),
        el('td', {}, [sel<ViaFill>([['none', tl('keine (Luft)')], ['epoxy', tl('Epoxid')], ['copper', tl('Kupfer')]], v.fill, (f) => setVia(i, { fill: f }))]),
        el('td', { class: 'ctr' }, [check(v.stacked, tl('Mit anschließenden gestapelten Vias in einer Spalte'), (b) => setVia(i, { stacked: b }))]),
        el('td', { class: 'ctr' }, [check(v.capped, tl('Überplattiert (Deckel)'), (b) => setVia(i, { capped: b }))]),
        el('td', { class: 'sk-act' }, [del]),
      ]);
    }),
  );
  if (!st.doc.vias.length) viaBody.append(el('tr', {}, [el('td', { colspan: '9', class: 'muted sk-empty' }, [tl('Noch keine Vias. Sie erscheinen in der Zeichnung und auf dem Fertigungsblatt; berechnet werden Vias im Reiter Via.')])]));
  viaWarn.hidden = !stackedMicroviaRisk(st.doc.vias, st.rows);
}
const viaPanel = el('section', { class: 'sk-sub' }, [
  el('div', { class: 'sk-sec-head' }, [el('span', { class: 'sk-sec-title' }, [tl('Via-Typen des Aufbaus')]), el('div', { class: 'tb-spacer' }), addVia]),
  viaWarn,
  el('div', { class: 'sk-scroll' }, [
    el('table', { class: 'sk-table' }, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', {}, ['Name']),
          el('th', {}, [tl('Von')]),
          el('th', {}, [tl('Bis')]),
          el('th', { class: 'num sk-h-drill' }),
          el('th', {}, [tl('Art')]),
          el('th', {}, [tl('Füllung')]),
          el('th', {}, [tl('Gestapelt')]),
          el('th', {}, [tl('Deckel')]),
          el('th', {}),
        ]),
      ]),
      viaBody,
    ]),
  ]),
]);

// ------------------------------------------------------------------ press cycles
const pressBody = el('tbody');
const addPress = el('button', { type: 'button', class: 'btn small primary' }, [tl('+ Presszyklus')]);
addPress.addEventListener('click', () => {
  const r = st.rows;
  commit(withDoc({ press: [...st.doc.press, { id: freshId(used(), 'm'), name: tl`Presszyklus ${st.doc.press.length + 1}`, from: r[0].id, to: r[r.length - 1].id }] }));
});
const rowLabel = (r: Row, i: number) => (isCopper(r.type) ? `${r.name} (${typeLabel(r.type)})` : `${typeLabel(r.type)} #${i + 1}`);

function renderPress(): void {
  const anySel = (val: string, set: (id: string) => void) => {
    const s = el('select', {}, st.rows.map((r, i) => el('option', { value: r.id }, [rowLabel(r, i)]))) as HTMLSelectElement;
    s.value = val;
    s.addEventListener('change', () => set(s.value));
    return s;
  };
  const setP = (i: number, patch: Partial<TabState['doc']['press'][number]>) => commit(withDoc({ press: st.doc.press.map((p, k) => (k === i ? { ...p, ...patch } : p)) }));
  pressBody.replaceChildren(
    ...st.doc.press.map((p, i) => {
      const del = el('button', { type: 'button', class: 'btn small ghost sk-del', title: tl('Presszyklus entfernen') }, ['✕']);
      del.addEventListener('click', () => commit(withDoc({ press: st.doc.press.filter((_, k) => k !== i) })));
      return el('tr', {}, [
        el('td', {}, [cellInput(p.name, 'sk-in sk-in-wide', 'Name', (x) => setP(i, { name: x.replace(/[<>&"]/g, '').trim().slice(0, 40) || p.name }))]),
        el('td', {}, [anySel(p.from, (id) => setP(i, { from: id }))]),
        el('td', {}, [anySel(p.to, (id) => setP(i, { to: id }))]),
        el('td', { class: 'sk-act' }, [del]),
      ]);
    }),
  );
  if (!st.doc.press.length) pressBody.append(el('tr', {}, [el('td', { colspan: '4', class: 'muted sk-empty' }, [tl('Keine Presszyklen (sequentielles Laminieren). Sie erscheinen als Klammern links der Zeichnung.')])]));
}
const pressPanel = el('section', { class: 'sk-sub' }, [
  el('div', { class: 'sk-sec-head' }, [el('span', { class: 'sk-sec-title' }, [tl('Presszyklen (sequentielles Laminieren)')]), el('div', { class: 'tb-spacer' }), addPress]),
  el('div', { class: 'sk-scroll' }, [
    el('table', { class: 'sk-table' }, [el('thead', {}, [el('tr', {}, [el('th', {}, ['Name']), el('th', {}, [tl('Von')]), el('th', {}, [tl('Bis')]), el('th', {})])]), pressBody]),
  ]),
]);

const layersPanel = el('section', { class: 'sk-sub' }, [
  el('div', { class: 'sk-sec-head' }, [densitySeg.root, el('div', { class: 'tb-spacer' }), addCu, addDiel, addFin]),
  el('div', { class: 'sk-scroll' }, [layerTable]),
  el('p', { class: 'muted small sk-foot' }, [
    tl('Zwischen zwei Kupferlagen dürfen beliebig viele Schichten liegen (z. B. Kleber und Polyimid). Die anderen Werkzeuge rechnen dort mit einer Ersatzschicht: Summe der Dicken, εr in Reihe, tan δ nach Feldenergie gewichtet. Zeilen am ⋮⋮ ziehen oder mit Alt+↑/↓ verschieben.'),
  ]),
  palettePanel,
]);

// ------------------------------------------------------------------ drawing
const canvas = el('canvas', { class: 'sk-canvas' }) as HTMLCanvasElement;
const viewport = el('div', { class: 'sk-viewport' }, [canvas]);
let hits: HitBox[] = [];
let drawQueued = false;
function drawSoon(): void {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    draw();
  });
}
function draw(): void {
  hits = drawStack(canvas, { st, view: ui.view, unit: ui.unit, hovered: hovered ?? selected, width: viewport.clientWidth });
}
function setHover(id: string | null): void {
  if (hovered === id) return;
  hovered = id;
  drawSoon();
}
canvas.addEventListener('pointermove', (e) => {
  const b = canvas.getBoundingClientRect();
  const x = e.clientX - b.left, y = e.clientY - b.top;
  const h = hits.find((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
  canvas.style.cursor = h ? 'pointer' : '';
  setHover(h?.id ?? null);
});
canvas.addEventListener('pointerleave', () => setHover(null));
canvas.addEventListener('click', (e) => {
  const b = canvas.getBoundingClientRect();
  const x = e.clientX - b.left, y = e.clientY - b.top;
  const h = hits.find((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
  if (!h) return;
  if (ui.tab !== 'layers') {
    ui.tab = 'layers';
    saveUI();
    render();
  }
  select(h.id);
  tbody.querySelector(`tr[data-id="${h.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
new ResizeObserver(() => drawSoon()).observe(viewport);

const maskSel = el('select', { title: tl('Farbe des Lötstopplacks') }, MASK_COLORS.map((c, i) => el('option', { value: c }, [[tl('Grün'), tl('Schwarz'), tl('Blau'), tl('Rot'), tl('Gelb')][i]]))) as HTMLSelectElement;
maskSel.addEventListener('change', () => commit(withDoc({ maskColor: maskSel.value })));
const viewToggle = (label: string, key: 'fit' | 'compact' | 'viaInfo' | 'light', title: string) =>
  toggle(label, () => ui.view[key], (v) => {
    ui.view[key] = v;
    saveUI();
    drawSoon();
  }, title);
const fitT = viewToggle(tl('Breite anpassen'), 'fit', tl('Vorschau auf die Breite verkleinern (bis 70 %); PNG und Fertigungsblatt bleiben in voller Größe'));
const compactT = viewToggle(tl('Kompakt'), 'compact', tl('Dicke Lagen gestaucht, dünne sichtbar (nicht maßstäblich)'));
const lightT = viewToggle(tl('Hell'), 'light', tl('Weißer Hintergrund, wie für Dokumente'));
const colLabels: Record<ColId, string> = { type: tl('Typ'), material: 'Material', thickness: tl('Dicke'), layer: 'Name', dk: 'Dk', df: 'Df', cloth: tl('Glasgewebe'), resin: tl('Harz') };
const colBar = el('div', { class: 'sk-cols' }, [
  el('span', { class: 'sk-cols-title' }, [tl('Legende:')]),
  ...COL_IDS.map((c) => {
    const cb = el('input', { type: 'checkbox' }) as HTMLInputElement;
    cb.checked = ui.view.cols[c];
    cb.addEventListener('change', () => {
      ui.view.cols[c] = cb.checked;
      saveUI();
      drawSoon();
    });
    return el('label', {}, [cb, colLabels[c]]);
  }),
  (() => {
    const cb = el('input', { type: 'checkbox' }) as HTMLInputElement;
    cb.checked = ui.view.viaInfo;
    cb.addEventListener('change', () => {
      ui.view.viaInfo = cb.checked;
      saveUI();
      drawSoon();
    });
    return el('label', {}, [cb, tl('Via-Angaben')]);
  })(),
]);
const pngBtn = el('button', { type: 'button', class: 'btn small', onclick: () => exportPNG() }, [icon('image'), 'PNG']);

// ---- remarks
const remarksIn = el('textarea', { class: 'sk-remarks', rows: '8', spellcheck: 'true', placeholder: tl('# Bemerkungen\n## Vias\n- … („Vorlage“ fügt eine Gliederung für den Hersteller ein)') }) as HTMLTextAreaElement;
let remarksArmed = true, remarksTimer = 0, remarksSave = 0;
remarksIn.addEventListener('input', () => {
  // one undo step per burst of typing
  if (remarksArmed) {
    past.push(JSON.stringify(st));
    future.length = 0;
    remarksArmed = false;
  }
  st.doc.remarks = remarksIn.value.slice(0, 8000);
  clearTimeout(remarksTimer);
  remarksTimer = window.setTimeout(() => (remarksArmed = true), 800);
  clearTimeout(remarksSave);
  remarksSave = window.setTimeout(() => saveStackup(unflatten(st)), 400);
  syncHistory();
  drawSoon();
});
remarksIn.addEventListener('blur', () => {
  remarksArmed = true;
  clearTimeout(remarksSave);
  saveStackup(unflatten(st));
});
addEventListener('pagehide', () => saveStackup(unflatten(st)));
const placeSeg = segmented<'side' | 'bottom'>(
  [
    { value: 'side', label: tl('Seitlich') },
    { value: 'bottom', label: tl('Unten') },
  ],
  () => ui.view.remarks,
  (v) => {
    ui.view.remarks = v;
    saveUI();
    placeSeg.sync();
    drawSoon();
  },
);
const templateBtn = el('button', { type: 'button', class: 'btn small ghost', title: tl('Vorlage für die Angaben an den Hersteller einfügen') }, [tl('Vorlage')]);
templateBtn.addEventListener('click', () => {
  const t = REMARKS_TEMPLATE();
  commit(withDoc({ remarks: st.doc.remarks.trim() ? `${st.doc.remarks.replace(/\s+$/, '')}\n\n${t}` : t }));
});
const REMARKS_TEMPLATE = () =>
  tl`# Bemerkungen

## Vias
- Typ / Spanne:
- Füllung: (z. B. keine / Epoxid / Kupfer)
- Deckel: (z. B. keiner / überplattiert / IPC Typ VII)
- Presszyklus / IPC-Via-Typ:

## Leiter
- Min. Leiterbreite / Abstand:
- Kupferstärke (außen / innen):

## Aufbau / Materialien
- Materialsystem:
- Oberfläche:
- Lötstopplack:

## Elektrisch
- Ziel Z0 / Zdiff:
- Impedanzkontrolle: ja/nein

## Sonstiges
- `;

const preview = el('section', { class: 'sk-preview' }, [
  el('div', { class: 'sk-sec-head' }, [el('span', { class: 'sk-sec-title' }, [tl('Zeichnung')]), el('div', { class: 'tb-spacer' }), maskSel, fitT.root, compactT.root, lightT.root, pngBtn]),
  colBar,
  viewport,
  el('div', { class: 'sk-remarks-box' }, [
    el('div', { class: 'sk-sec-head' }, [el('label', { class: 'sk-sec-title' }, [tl('Bemerkungen (auf Zeichnung und Fertigungsblatt)')]), el('div', { class: 'tb-spacer' }), templateBtn, placeSeg.root]),
    el('div', { class: 'muted small' }, [tl('Markdown: # Überschrift, **fett**, *kursiv*. „Seitlich“ setzt die Bemerkungen in eine Spalte neben die Legende.')]),
    remarksIn,
  ]),
]);

// ------------------------------------------------------------------ page
const editor = el('section', { class: 'sk-editor' }, [
  el('div', { class: 'sk-symbar' }, [symToggle.root, el('div', { class: 'tb-spacer' }), adviceChip, mirrorBtn]),
  adviceList,
  tabSeg.root,
  layersPanel,
  viaPanel,
  pressPanel,
]);
const intro = el('p', { class: 'sk-intro muted' }, [
  tl('Der Lagenaufbau gilt für die ganze Suite: Leiterbahn, Via, Crosstalk und Kanal rechnen damit, sobald ein Profil mit einer Lage verknüpft ist. Die Löser bleiben dieselben.'),
]);
const app = el('div', { class: 'app sk-app' }, [
  header,
  el('main', { class: 'sk-main' }, [
    el('div', { class: 'sk-top' }, [nameIn, presetSel, intro]),
    metricsRow,
    el('div', { class: 'sk-work' }, [editor, preview]),
  ]),
  fileIn,
  libIn,
]);
document.getElementById('app')!.replaceWith(app);
sitePage(app, tl('Impedance Studio – Lagenaufbau'));

function syncHistory(): void {
  undoBtn.disabled = !past.length;
  redoBtn.disabled = !future.length;
}

function render(): void {
  unitSeg.sync();
  tabSeg.sync();
  densitySeg.sync();
  symToggle.sync();
  fitT.sync();
  compactT.sync();
  lightT.sync();
  placeSeg.sync();
  if (document.activeElement !== nameIn) nameIn.value = st.doc.name;
  if (document.activeElement !== remarksIn) remarksIn.value = st.doc.remarks;
  maskSel.value = st.doc.maskColor;
  (viaPanel.querySelector('.sk-h-drill') as HTMLElement).textContent = `${tl('Bohrung')} [${U()}]`;
  layersPanel.hidden = ui.tab !== 'layers';
  viaPanel.hidden = ui.tab !== 'vias';
  pressPanel.hidden = ui.tab !== 'press';
  mirrorBtn.hidden = !st.doc.symmetric && isSymmetric(st.rows);
  renderMetrics();
  renderAdvice();
  renderTable();
  renderVias();
  renderPress();
  renderPalette();
  syncPaletteHint();
  syncHistory();
  drawSoon();
}

// ------------------------------------------------------------------ files and exports
function readFile(input: HTMLInputElement, use: (data: unknown) => void): void {
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  f.text()
    .then((t) => use(JSON.parse(t)))
    .catch(() => toast(tl('Die Datei ist kein gültiges JSON'), 'err', 4000));
}
fileIn.addEventListener('change', () =>
  readFile(fileIn, (data) => {
    const r = fromLegacy(data);
    if ('error' in r) return void toast(r.error, 'err', 6000);
    Object.assign(ui.view, r.view);
    if (r.library) {
      lib = { lib: r.library, pinned: r.pinned ?? r.library.slice(0, 12).map((m) => m.id) };
      saveLibrary(lib);
    }
    saveUI();
    for (const t of [fitT, compactT]) t.sync();
    for (const cb of colBar.querySelectorAll('input')) cb.remove();
    rebuildColBar();
    commit(r.state, tl`Lagenaufbau „${r.state.doc.name || tl('ohne Namen')}“ geladen`);
  }),
);
libIn.addEventListener('change', () =>
  readFile(libIn, (data) => {
    const m = parseLibrary(data);
    if (!m || !m.length) return void toast(tl('Keine Materialbibliothek: erwartet wird eine Liste von Materialien (JSON)'), 'err', 5000);
    lib = { lib: m, pinned: lib.pinned.filter((id) => m.some((x) => x.id === id)) };
    if (!lib.pinned.length) ui.palette = 'library';
    saveLibrary(lib);
    saveUI();
    renderPalette();
    toast(tl`${m.length} Materialien geladen`);
  }),
);
function rebuildColBar(): void {
  colBar.querySelectorAll('label').forEach((l, k) => {
    const cb = el('input', { type: 'checkbox' }) as HTMLInputElement;
    if (k < COL_IDS.length) {
      const c = COL_IDS[k];
      cb.checked = ui.view.cols[c];
      cb.addEventListener('change', () => {
        ui.view.cols[c] = cb.checked;
        saveUI();
        drawSoon();
      });
    } else {
      cb.checked = ui.view.viaInfo;
      cb.addEventListener('change', () => {
        ui.view.viaInfo = cb.checked;
        saveUI();
        drawSoon();
      });
    }
    l.prepend(cb);
  });
}

/** the drawing at full size, independent of what is shown */
function picture(light: boolean, scale = 2, remarks = true): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const of = remarks ? st : { ...st, doc: { ...st.doc, remarks: '' } };
  drawStack(c, { st: of, view: { ...ui.view, fit: false, light }, unit: ui.unit, hovered: null, width: 0 }, scale);
  return c;
}
function exportPNG(): void {
  picture(ui.view.light, 3).toBlob((b) => b && download(`${fileStem(st)}_stackup.png`, b, 'image/png'), 'image/png');
}
function printSheet(): void {
  // the sheet sets the remarks as text below the drawing (searchable in the PDF), not twice
  const html = sheetHTML(st, picture(true, 2, false).toDataURL('image/png'), ui.unit);
  const frame = el('iframe', { class: 'sk-print-frame', title: tl('Fertigungsblatt') }) as HTMLIFrameElement;
  frame.addEventListener('load', () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
  });
  frame.srcdoc = html;
  document.body.append(frame);
}
function openProject(): void {
  openProjectDialog({
    unit: ui.unit === 'um' ? 'mm' : ui.unit,
    flush: () => saveStackup(unflatten(st)),
    onStored: () => {},
    onImported: () => {
      st = flatten(loadStackup());
      past.length = future.length = 0;
      render();
    },
  });
}

// ------------------------------------------------------------------ keys
document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  const inField = t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA';
  if (document.querySelector('.modal-overlay')) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z' && !e.shiftKey) {
    if (inField && t.tagName !== 'SELECT') return;
    e.preventDefault();
    undo();
  } else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) {
    if (inField && t.tagName !== 'SELECT') return;
    e.preventDefault();
    redo();
  } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && selected) {
    const i = indexOf(selected);
    if (i < 0) return;
    e.preventDefault();
    const to = e.key === 'ArrowUp' ? i - 1 : i + 2;
    if (to < 0 || to > st.rows.length) return;
    moveTo(i, to);
    tbody.querySelector(`tr[data-id="${selected}"] input, tr[data-id="${selected}"] select`)?.closest('tr')?.scrollIntoView({ block: 'nearest' });
  } else if (!inField && (e.key === 'Delete' || e.key === 'Backspace') && selected) {
    const i = indexOf(selected);
    if (i < 0) return;
    e.preventDefault();
    commit(withRows(removeAt(st.rows, i, st.doc.symmetric)));
  } else if (!inField && e.key === 'Escape' && selected) select(null);
});

renumberRows(st.rows);
render();
