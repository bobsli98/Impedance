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
import { loadStackup, saveStackup, MASK_COLORS, STACK_STORAGE_KEY, DOC_FREQS, IPC4761, IPC_CLASSES, MAX_ZONES, isPressable, type StackVia, type ViaKind, type ViaFill, type PartType } from '../suite/stackup';
import { loadProject, updateProject, PROJECT_KEY } from '../suite/project';
import { impedanceRows } from './impedance';
import { tl, dec } from '../i18n';
import { numText, parseNum } from '../ui/numText';
import {
  flatten, unflatten, checkState, isCopper, isDielectric, hasWeave, typeLabel, ROW_TYPES, freshId, defaultsOf, renumberRows,
  setField, setType, insertAt, removeAt, moveRow, forceSymmetry, isSymmetric, metrics, advice, gapSummary, stackedMicroviaRisk, TAB_PRESETS,
  effectiveRows, rowFill, removeRows, duplicateRows, protectEffect, protectLabel, viaRatios, compareStates,
  zonesOf, inZone, inheritZones, setInZone, zoneSummaries,
  type Row, type RowType, type TabState, type Zone,
} from './model';
import { loadLibrary, saveLibrary, parseLibrary, dkDfAt, matches, rowTypeOf, MAT_TYPES, DEFAULT_LIBRARY, type Material, type MatType } from './materials';
import { drawStack, DEFAULT_VIEW, COL_IDS, type ColId, type DrawView, type HitBox } from './draw';
import { fromLegacy, toLegacy, ipc2581, fileStem, fromFileSheets, type Imported, type LegacyTrace } from './exchange';
import { profilesFromLegacy } from './traces';
import type { Stackup } from '../suite/stackup';
import { sheetHTML, layersCSV } from './sheet';

// ------------------------------------------------------------------ UI settings
interface StackUI {
  unit: LengthUnit;
  view: DrawView;
  tab: 'layers' | 'vias' | 'press' | 'imp' | 'info' | 'cmp';
  compactTable: boolean;
  palette: 'active' | 'library';
  matType: MatType | 'All';
}
const UI_KEY = 'stack-ui';
type Tab = StackUI['tab'];

function loadUI(): StackUI {
  const def: StackUI = { unit: 'um', view: structuredClone(DEFAULT_VIEW), tab: 'layers', compactTable: false, palette: 'active', matType: 'All' };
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
        fit: v.fit !== false,
        viaInfo: v.viaInfo === true,
        remarks: v.remarks === 'bottom' ? 'bottom' : 'side',
        light: v.light === true,
      },
      tab: r.tab === 'vias' || r.tab === 'press' || r.tab === 'imp' || r.tab === 'info' ? r.tab : 'layers',
      compactTable: r.compactTable === true,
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
/** the layer last picked (where new layers go, what the drawing marks) */
let selected: string | null = null;
/** all picked layers (Shift/Strg+click picks more) */
const sel = new Set<string>();
let hovered: string | null = null;
const past: string[] = [];
const future: string[] = [];

const used = () => new Set([...st.rows.map((r) => r.id), ...st.doc.vias.map((v) => v.id), ...st.doc.press.map((p) => p.id)]);
const indexOf = (id: string | null) => (id ? st.rows.findIndex((r) => r.id === id) : -1);

/** write the build-up for the suite; the list as stored (repaired) comes back */
function persist(): void {
  const s = unflatten(st);
  saveStackup(s);
  st = flatten(s);
  if (selected && indexOf(selected) < 0) selected = null;
  for (const id of [...sel]) if (indexOf(id) < 0) sel.delete(id);
}

/** take a new state if it is a build-up; false (with the reason shown) if not */
function commit(next: TabState, note?: string, ms = 3500): boolean {
  const bad = checkState(next);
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
  if (note) toast(note, 'ok', ms, { label: tl('Rückgängig'), run: undo });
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
  if (e.key === PROJECT_KEY && ui.tab === 'imp') renderImp();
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

/**
 * A text field of a table. With `col`, Enter goes on to the same column of
 * the next layer that has one (Shift+Enter: the one before), as in a sheet.
 */
function cellInput(value: string, cls: string, title: string, onSet: (v: string) => void, col?: string): HTMLInputElement {
  const i = el('input', { type: 'text', class: cls, value, title, spellcheck: 'false', 'data-col': col }) as HTMLInputElement;
  i.addEventListener('change', () => onSet(i.value));
  i.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const id = (i.closest('tr.sk-row') as HTMLElement | null)?.dataset.id;
    i.blur();
    if (col && id) focusNext(id, col, e.shiftKey ? -1 : 1);
  });
  return i;
}

/** focus the field `col` of the next (dir 1) or previous (−1) layer after `id` that has one */
function focusNext(id: string, col: string, dir: 1 | -1): void {
  const at = indexOf(id);
  const fields = [...tbody.querySelectorAll<HTMLInputElement>(`input[data-col="${col}"]`)];
  const pos = (f: HTMLInputElement) => indexOf((f.closest('tr') as HTMLElement).dataset.id ?? null);
  const next = dir > 0 ? fields.find((f) => pos(f) > at) : fields.reverse().find((f) => pos(f) >= 0 && pos(f) < at);
  if (!next) return;
  next.focus();
  next.select();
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
const cfgIn = el('input', { type: 'file', accept: '.json,application/json', hidden: true }) as HTMLInputElement;
const ipcIn = el('input', { type: 'file', accept: '.xml,.cvg,.ipc,.2581,.zip,.gz', hidden: true }) as HTMLInputElement;
/** IPC-2581 for Allegro: one file per zone of a rigid-flex board */
const ipcSlot = el('div', { class: 'menu-slot' });
function fillIpcSlot(): void {
  const zones = zonesOf(st.doc);
  const item = (zone: Zone | null) =>
    el('button', {
      type: 'button',
      title: zone ? tl('Allegro liest einen Aufbau je Datei: für jede Zone eine eigene') : '',
      onclick: () => download(`${fileStem(st)}${zone ? '_' + zone.name.replace(/[^a-z0-9_.-]/gi, '_') : ''}_Allegro_IPC2581.xml`, ipc2581(st, new Date(), zone?.id), 'application/xml'),
    }, [icon('download'), zone ? tl`Zone „${zone.name}“ als IPC-2581` : tl('Lagenaufbau als IPC-2581')]);
  ipcSlot.replaceChildren(...(zones.length ? zones.map(item) : [item(null)]));
}
const exportMenu = el('div', { class: 'menu hidden' }, [
  el('button', { type: 'button', onclick: () => printSheet() }, [icon('download'), tl('Fertigungsblatt drucken / PDF')]),
  el('button', { type: 'button', onclick: () => exportPNG() }, [icon('image'), tl('Zeichnung als PNG')]),
  el('button', { type: 'button', onclick: () => download(`${fileStem(st)}_layers.csv`, layersCSV(st, ui.unit), 'text/csv') }, [icon('download'), tl('Lagen und Vias als CSV')]),
  ipcSlot,
  el('div', { class: 'menu-sep', role: 'separator' }),
  el('button', { type: 'button', onclick: () => download(`${fileStem(st)}_suite.json`, JSON.stringify(toLegacy(st, ui.view, lib), null, 2), 'application/json') }, [icon('download'), tl('Lagenaufbau speichern (Suite-JSON)')]),
  el('button', { type: 'button', onclick: () => fileIn.click() }, [icon('upload'), tl('Lagenaufbau laden (Suite-JSON) …')]),
  el('button', { type: 'button', onclick: () => ipcIn.click(), title: tl('Den Lagenaufbau aus einer IPC-2581-Datei lesen (z. B. vom Hersteller oder aus dem Layout) und mit dem aktuellen vergleichen') }, [icon('upload'), tl('Lagenaufbau laden (IPC-2581) …')]),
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
  fillIpcSlot();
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
const metric = (title: string, value: string, cls = '', tip = '', sub = '') =>
  el('div', { class: 'sk-metric ' + cls, title: tip }, [el('div', { class: 'sk-m-title' }, [title]), el('div', { class: 'sk-m-val' }, [value]), sub ? el('div', { class: 'sk-m-sub' }, [sub]) : null]);
const pctText = (x: number, sign = false) => `${sign && x >= 0 ? '+' : ''}${dec(String(Math.round(x * 10) / 10))} %`;

function renderMetrics(): void {
  const m = metrics(st);
  const ar = m.ar;
  const dev = m.targetDev;
  const zs = zoneSummaries(st);
  // rigid-flex: the thickness of each zone; the other figures are of the first zone
  const zoneMetrics = zs.slice(1).map((z) =>
    metric(
      tl`Dicke ${z.zone.name}`,
      `${dec(z.total.toFixed(3))} mm`,
      z.zone.flex ? 'flex' : '',
      z.bend !== null ? tl`Biegeradius statisch etwa ab ${dec(z.bend.toFixed(2))} mm: Richtwert nach IPC-2223 für ${z.copper} Kupferlagen (dynamisch deutlich mehr; Hersteller fragen)` : '',
      z.bend !== null ? tl`Radius ≥ ${dec(z.bend.toFixed(1))} mm` : tl`${z.copper} Kupferlagen`,
    ),
  );
  metricsRow.replaceChildren(
    metric(
      zs.length ? tl`Dicke ${zs[0].zone.name}` : tl('Gesamtdicke'),
      `${dec(m.total.toFixed(3))} mm`,
      dev === null ? '' : Math.abs(dev) <= st.doc.targetTol ? 'ok' : 'warn',
      st.doc.pressed
        ? tl('Summe aller Lagen wie gefertigt: Prepreg gepresst, Kupfer mit Galvanik, mit Lack und Oberfläche')
        : tl('Summe aller Lagen: Kupfer mit Galvanik, Prepreg ungepresst, mit Lack und Oberfläche'),
      dev === null ? (st.doc.pressed ? tl('gepresst') : '') : tl`Ziel ${dec(String(st.doc.targetH))} mm ± ${pctText(st.doc.targetTol)}: ${pctText(dev, true)}`,
    ),
    ...zoneMetrics,
    metric(tl('Signal / Ebene'), `${m.signals} / ${m.planes}`, '', tl('Kupferlagen als Signallage und als Ebene'), tl`${m.signals + m.planes} Kupferlagen`),
    metric(tl('εr des Boards'), m.erBoard === null ? '–' : dec(fmt(m.erBoard, 3)), '', tl('Dickengewichtetes Mittel aller Isolationsschichten (Übersicht; die Werkzeuge rechnen mit den Werten zwischen den Kupferlagen)')),
    metric(
      tl('Max. Aspektverhältnis'),
      ar ? `${dec(ar.ar.toFixed(2))} : 1` : '–',
      ar ? (ar.ok ? 'ok' : 'warn') : '',
      ar ? tl`Schlechtestes Via: ${ar.via}. Übliche Grenzen: Microvia 0,75 : 1, gebohrt 8 : 1 (Bohrtiefe zu Durchmesser; beim Hersteller nachfragen)` : tl('Keine Vias definiert'),
      ar ? (ar.ok ? tl`Grenze ${dec(String(ar.limit))} : 1 · ${ar.via}` : tl`über ${dec(String(ar.limit))} : 1 · ${ar.via}`) : '',
    ),
    metric(tl('Verzugsrisiko'), m.balanced ? tl('gering') : tl('mittel'), m.balanced ? 'ok' : 'warn', tl('Typen und Dicken oben und unten gleich (± 5 µm)'), m.balanced ? tl('symmetrisch') : tl('unsymmetrisch')),
    metric(tl('Presszyklen'), String(st.doc.press.length)),
  );
}

// ------------------------------------------------------------------ symmetry bar and advice
const symToggle = toggle(tl('Symmetrisch bearbeiten'), () => st.doc.symmetric, (v) => {
  const next = withDoc({ symmetric: v });
  if (v && !isSymmetric(st.rows)) next.rows = forceSymmetry(st.rows);
  commit(next, v && !isSymmetric(st.rows) ? tl('Untere Hälfte an die obere angeglichen') : undefined);
}, tl('Änderungen werden an der Mitte gespiegelt'));
/** a loaded build-up next to the current one (renderCmp) */
const cmpPanel = el('section', { class: 'sk-cmp', hidden: true });
const adviceChip = el('button', { type: 'button', class: 'sk-advice-chip', 'aria-expanded': 'false' });
const adviceList = el('div', { class: 'sk-advice', hidden: true });
adviceChip.addEventListener('click', () => {
  adviceList.hidden = !adviceList.hidden;
  adviceChip.setAttribute('aria-expanded', String(!adviceList.hidden));
});
const mirrorBtn = el('button', { type: 'button', class: 'btn small', title: tl('Untere Hälfte an die obere angleichen') }, [tl('Oben → unten spiegeln')]);
mirrorBtn.addEventListener('click', () => commit(withRows(forceSymmetry(st.rows)), tl('Untere Hälfte an die obere angeglichen')));

function renderAdvice(): void {
  const all = advice(st);
  const warns = all.filter((a) => a.level === 'warn'), infos = all.filter((a) => a.level === 'info');
  adviceChip.hidden = !all.length;
  adviceChip.classList.toggle('info', !warns.length);
  const nInfo = infos.length === 1 ? tl('1 Info') : tl`${infos.length} Infos`;
  adviceChip.textContent = warns.length
    ? `⚠ ${warns.length === 1 ? tl('1 Hinweis') : tl`${warns.length} Hinweise`}${infos.length ? ` · ${nInfo}` : ''}`
    : `ℹ ${nInfo}`;
  adviceList.classList.toggle('info', !warns.length);
  adviceList.replaceChildren(
    el('div', { class: 'sk-advice-title' }, [tl('Hinweise zum Aufbau')]),
    el('ul', {}, [...warns, ...infos].map((x) => el('li', { class: x.level }, [x.text]))),
  );
  if (!all.length) adviceList.hidden = true;
}

// ------------------------------------------------------------------ layer table
const tabSeg = segmented<Tab>(
  [
    { value: 'layers', label: tl('Lagen') },
    { value: 'vias', label: 'Vias' },
    { value: 'press', label: tl('Presszyklen') },
    { value: 'imp', label: tl('Impedanzen'), title: tl('Leiterbahn-Profile, die mit Lagen dieses Aufbaus verknüpft sind (für das Fertigungsblatt)') },
    { value: 'info', label: tl('Angaben'), title: tl('Schriftfeld, Zieldicke, Toleranzen, Frequenz der Materialwerte') },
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
const pressT = toggle(
  tl('Prepreg gepresst'),
  () => st.doc.pressed,
  (v) => commit(withDoc({ pressed: v }), v ? tl('Prepreg und Kleber jetzt mit gepresster Dicke') : tl('Prepreg und Kleber wieder mit Nenndicke')),
  tl('Prepreg und Kleber werden beim Verpressen dünner: ihr Harz füllt die Lücken der Kupferlage daneben (je Lage nach Kupferanteil). Eingegeben wird die Nenndicke; Zeichnung, Gesamtdicke und alle Werkzeuge nehmen die gepresste.'),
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
    const fresh = new Set(out.filter((r) => !rows.some((x) => x.id === r.id)).map((r) => r.id));
    commit(withRows(inheritZones(out, fresh, zonesOf(st.doc))));
    return;
  }
  const at0 = indexOf(selected);
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  const at = at0 >= 0 ? at0 : cuIdx[Math.floor((cuIdx.length - 1) / 2)];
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
  // new layers (and their twins) take the zones of the layers around them
  const fresh = new Set(out.filter((r) => !rows.some((x) => x.id === r.id)).map((r) => r.id));
  if (commit(withRows(inheritZones(out, fresh, zonesOf(st.doc))))) pick(block[block.length - 1].id);
}

// ------------------------------------------------------------------ zones (rigid-flex)
/** the zones of the board: name, flexible or not; which layers each has the column Zonen says */
const zoneBar = el('div', { class: 'sk-zones' });
const zoneBtn = el('button', { type: 'button', class: 'btn small', title: tl('Bereiche mit eigenem Aufbau anlegen, z. B. starr und flexibel (Starrflex)') }, [tl('Starrflex-Zonen')]);
zoneBtn.addEventListener('click', () => {
  const zones: Zone[] = [{ id: 'z1', name: tl('Starr'), flex: false }, { id: 'z2', name: 'Flex', flex: true }];
  commit(withDoc({ zones }), tl('Zonen „Starr“ und „Flex“ angelegt: in der Spalte Zonen festlegen, welche Lagen es in der Flexzone gibt'), 7000);
});

function newZoneId(zones: Zone[]): string {
  let k = zones.length + 1;
  while (zones.some((z) => z.id === 'z' + k)) k++;
  return 'z' + k;
}

/** remove a zone (not the first); layers only it had go with it, and all zones with the last but one */
function removeZone(id: string): void {
  const zones = zonesOf(st.doc);
  const rest = zones.filter((z) => z.id !== id);
  const keep = (r: Row) => rest.some((z) => inZone(r, z.id));
  let rows = st.rows.filter(keep).map((r) => ({ ...r, out: r.out?.filter((z) => z !== id) }));
  if (rest.length < 2) rows = st.rows.filter((r) => inZone(r, rest[0].id)).map((r) => ({ ...r, out: undefined }));
  for (const r of rows) if (!r.out?.length) delete r.out;
  const gone = st.rows.length - rows.length;
  const z = zones.find((x) => x.id === id)!;
  commit(
    { ...st, rows, doc: { ...st.doc, zones: rest.length < 2 ? undefined : rest } },
    gone ? tl`Zone „${z.name}“ entfernt, mit ${gone} Lagen, die nur sie hatte` : tl`Zone „${z.name}“ entfernt`,
  );
}

function renderZones(): void {
  const zones = zonesOf(st.doc);
  zoneBtn.hidden = zones.length > 0;
  zoneBar.hidden = !zones.length;
  if (!zones.length) return;
  const sums = new Map(zoneSummaries(st).map((x) => [x.zone.id, x]));
  const setZone = (i: number, patch: Partial<Zone>) => commit(withDoc({ zones: zones.map((z, k) => (k === i ? { ...z, ...patch } : z)) }));
  const add = zones.length < MAX_ZONES
    ? el('button', {
        type: 'button',
        class: 'btn small ghost',
        title: tl('Weitere Zone: hat zuerst dieselben Lagen wie die erste'),
        onclick: () => commit(withDoc({ zones: [...zones, { id: newZoneId(zones), name: `Zone ${zones.length + 1}`, flex: false }] })),
      }, [tl('+ Zone')])
    : el('span');
  zoneBar.replaceChildren(
    el('span', { class: 'sk-zones-l' }, [tl('Zonen')]),
    ...zones.map((z, i) => {
      const name = el('input', { type: 'text', class: 'sk-in sk-zname', value: z.name, maxlength: '24', title: i ? tl('Name der Zone') : tl('Name der ersten Zone: sie hat alle Kupferlagen, die Werkzeuge rechnen mit ihr') }) as HTMLInputElement;
      name.addEventListener('change', () => {
        const v = name.value.replace(/[<>&"]/g, '').trim().slice(0, 24);
        if (!v || zones.some((x, k) => k !== i && x.name === v)) return void (toast(tl('Jede Zone braucht einen eigenen Namen'), 'err'), render());
        setZone(i, { name: v });
      });
      const flex = el('input', { type: 'checkbox' }) as HTMLInputElement;
      flex.checked = z.flex;
      flex.addEventListener('change', () => setZone(i, { flex: flex.checked }));
      const sum = sums.get(z.id);
      return el('div', { class: `sk-zone${z.flex ? ' flex' : ''}${i ? '' : ' main'}` }, [
        name,
        el('label', { class: 'sk-zflex', title: tl('Biegbarer Bereich: Hinweise zu Glasgewebe, Coverlay und Biegeradius') }, [flex, tl('flexibel')]),
        sum ? el('span', { class: 'sk-zsum muted small' }, [`${dec(sum.total.toFixed(3))} mm`]) : null,
        i
          ? el('button', { type: 'button', class: 'btn small ghost sk-zdel', title: tl('Zone entfernen'), onclick: () => removeZone(z.id) }, ['✕'])
          : null,
      ]);
    }),
    add,
  );
}

/** the zone chips of one layer: which zones have it */
function zoneCell(r: Row, i: number): HTMLElement {
  const zones = zonesOf(st.doc);
  return el('div', { class: 'sk-zchips' }, zones.map((z, k) => {
    const on = inZone(r, z.id);
    const locked = k === 0 && isCopper(r.type);
    const b = el('button', {
      type: 'button',
      class: `sk-zchip${on ? ' on' : ''}${z.flex ? ' flex' : ''}`,
      'aria-pressed': String(on),
      title: locked ? tl`Kupferlagen gehören immer zur ersten Zone „${z.name}“` : on ? tl`In Zone „${z.name}“ – klicken zum Entfernen` : tl`Nicht in Zone „${z.name}“ – klicken zum Hinzufügen`,
    }, [z.name]) as HTMLButtonElement;
    b.disabled = locked;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      commit(withRows(setInZone(st.rows, i, z.id, !on, st.doc.symmetric)));
    });
    return b;
  }));
}

/** the picked layers in list order */
const picked = (): string[] => st.rows.filter((r) => sel.has(r.id)).map((r) => r.id);

function duplicate(): void {
  const ids = picked();
  if (!ids.length) return void toast(tl('Zuerst Lagen in der Tabelle wählen'), 'err');
  const r = duplicateRows(st.rows, new Set(ids), st.doc.symmetric, used());
  if (commit(withRows(r.rows), r.copies.length === 1 ? tl('Lage dupliziert') : tl`${r.copies.length} Lagen eingefügt`)) {
    sel.clear();
    for (const id of r.copies) sel.add(id);
    selected = r.copies[r.copies.length - 1] ?? null;
    render();
  }
}

function removePicked(): void {
  const ids = picked();
  if (!ids.length) return;
  const n = ids.length;
  if (commit(withRows(removeRows(st.rows, new Set(ids), st.doc.symmetric)), n > 1 ? tl`${n} Lagen entfernt` : undefined)) {
    sel.clear();
    selected = null;
    render();
  }
}

const tbody = el('tbody');
const layerTable = el('table', { class: 'sk-table sk-layers' }, [
  el('thead', {}, [
    el('tr', {}, [
      el('th', { class: 'sk-h-drag' }),
      el('th', {}, ['Name']),
      el('th', {}, [tl('Typ')]),
      el('th', { class: 'sk-h-zones', title: tl('Welche Zonen die Lage haben (Starrflex)') }, [tl('Zonen')]),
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

/** copper foils as fabricators name them: oz and µm */
const FOILS: [string, number][] = [
  ['⅓ oz', 0.012],
  ['½ oz', 0.018],
  ['1 oz', 0.035],
  ['2 oz', 0.07],
  ['3 oz', 0.105],
];

function typeSelect(r: Row, i: number): HTMLSelectElement {
  const s = el('select', { title: tl('Typ der Lage') }, ROW_TYPES.map((t) => el('option', { value: t }, [typeLabel(t)]))) as HTMLSelectElement;
  s.value = r.type;
  s.addEventListener('change', () => commit(withRows(setType(st.rows, i, s.value as RowType, st.doc.symmetric))));
  return s;
}

/** how a layer differs from the library material it came from, or null */
function libDiff(r: Row): { m: Material; diffs: string[] } | null {
  if (!r.matId || !isDielectric(r.type)) return null;
  const m = lib.lib.find((x) => x.id === r.matId);
  if (!m) return null;
  const { dk, df } = dkDfAt(m, st.doc.freq);
  const d: string[] = [];
  const mType = rowTypeOf(m.type);
  if (mType !== r.type) d.push(tl`Typ ${typeLabel(r.type)} statt ${typeLabel(mType)}`);
  if (Math.abs(r.h - m.thickness / 1000) > 0.0005) d.push(tl`Dicke ${showLen(r.h)} statt ${showLen(m.thickness / 1000)} ${U()}`);
  if (Math.abs(r.er - dk) > 0.005) d.push(tl`εr ${dec(fmt(r.er, 4))} statt ${dec(fmt(dk, 4))}`);
  if (Math.abs(r.tand - df) > 0.00005) d.push(tl`tan δ ${dec(fmt(r.tand, 3))} statt ${dec(fmt(df, 3))}`);
  return d.length ? { m, diffs: d } : null;
}

function matCell(r: Row, i: number): HTMLElement {
  const m = cellInput(r.material, 'sk-in sk-in-mat', 'Material', (v) => {
    const name = v.replace(/[<>&"]/g, '').trim().slice(0, 40);
    let rows = setField(st.rows, i, 'material', name, st.doc.symmetric);
    // a different name: no longer the library material
    if (name !== r.material) rows = setField(rows, i, 'matId', undefined, st.doc.symmetric);
    commit(withRows(rows));
  }, 'material');
  if (isCopper(r.type)) m.placeholder = tl('Kupfer');
  if (r.material.length > 12) m.title = r.material;
  const dif = libDiff(r);
  if (!dif) return m;
  const badge = el('button', {
    type: 'button',
    class: 'sk-dev',
    title: tl`Weicht von „${dif.m.material}“ der Bibliothek ab (@ ${dec(String(st.doc.freq))} GHz): ${dif.diffs.join('; ')}. Klicken setzt die Werte der Bibliothek.`,
  }, ['≠']);
  badge.addEventListener('click', (e) => {
    e.stopPropagation();
    applyMaterial(dif.m, [i]);
  });
  return el('span', { class: 'sk-matcell' }, [m, badge]);
}

/** copper: foil, plating and copper share in the cells the dielectrics use for εr … resin */
function copperCell(r: Row, i: number): HTMLElement {
  const foil = el('select', { class: 'sk-foil', title: tl('Basiskupfer (Folie) wählen: setzt die Dicke') }, [
    el('option', { value: '' }, ['– oz']),
    ...FOILS.map(([l, mm]) => el('option', { value: String(mm), title: `${dec(String(Math.round(mm * 1e4) / 10))} µm` }, [l])),
  ]) as HTMLSelectElement;
  const hit = FOILS.find(([, mm]) => Math.abs(mm - r.h) < 0.001);
  foil.value = hit ? String(hit[1]) : '';
  foil.addEventListener('change', () => foil.value && commit(withRows(setField(st.rows, i, 'h', Number(foil.value), st.doc.symmetric))));
  const plating = cellInput(r.plating ? showLen(r.plating) : '', 'sk-in sk-in-short', tl('Galvanik: aufplattiertes Kupfer (Außenlagen und Lagen mit Microvias), z. B. 25 µm; leer: keine'), (v) => {
    const t = v.trim() ? readLen(v, true) : 0;
    if (t === null || t > 0.2) return void (toast(tl('Ungültige Galvanikdicke'), 'err'), render());
    commit(withRows(setField(st.rows, i, 'plating', t || undefined, st.doc.symmetric)));
  }, 'plating');
  plating.placeholder = tl('Galv.');
  const fill = cellInput(dec(String(Math.round(rowFill(r) * 100))), 'sk-in sk-in-pct', tl('Kupferanteil der Lage in %: wie viel Fläche Kupfer bleibt (Ebenen um 90, Signallagen um 50). Bestimmt, wie viel Harz das Prepreg daneben beim Pressen abgibt.'), (v) => {
    const x = parseNum(v);
    if (!(x >= 0 && x <= 100)) return void (toast(tl('Kupferanteil zwischen 0 und 100 %'), 'err'), render());
    commit(withRows(setField(st.rows, i, 'fill', x / 100, false)));
  }, 'fill');
  if (r.fill === undefined) fill.classList.add('dflt');
  return el('div', { class: 'sk-cu' }, [
    foil,
    el('label', { class: 'sk-cu-f', title: plating.title }, ['+', plating]),
    el('label', { class: 'sk-cu-f', title: fill.title }, [tl('Cu'), fill, '%']),
  ]);
}

function renderTable(): void {
  (layerTable.querySelector('.sk-h-th') as HTMLElement).textContent = `${tl('Dicke')} [${U()}]`;
  layerTable.classList.toggle('compact', ui.compactTable);
  const zones = zonesOf(st.doc);
  layerTable.classList.toggle('has-zones', zones.length > 0);
  // rigid-flex: what the tools get is the first zone
  const inMain = (r: Row) => !zones.length || inZone(r, zones[0].id);
  const rows = st.rows;
  const eff = effectiveRows(st);
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  const unit = U();
  const out: HTMLElement[] = [];
  rows.forEach((r, i) => {
    const cu = isCopper(r.type);
    const na = (label: string) => el('td', { class: 'na', 'data-label': label }, [el('span', { class: 'sk-dash' }, ['—'])]);
    const del = el('button', { type: 'button', class: 'btn small ghost sk-del', title: tl('Lage entfernen') }, ['✕']);
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      commit(withRows(removeAt(st.rows, i, st.doc.symmetric)));
    });
    const handle = el('span', { class: 'sk-handle', title: tl('Ziehen zum Verschieben (oder Alt+↑/↓)') }, ['⋮⋮']);
    handle.addEventListener('pointerdown', (e) => startDrag(e, i));
    // thickness: as entered; below it what is built (pressed sheet, foil with plating)
    const e = eff[i];
    const built =
      cu && r.plating ? tl`Σ ${showLen(e.h)} mit Galvanik`
      : e.hNom !== undefined && Math.abs(e.hNom - e.h) > 1e-6 ? tl`gepresst ${showLen(e.h)}`
      : '';
    const hIn = cellInput(showLen(r.h), 'sk-in sk-in-num', cu ? tl('Basiskupfer (Folie), z. B. 18 oder 0,5oz') : st.doc.pressed && isPressable(r.type as PartType) ? tl('Nenndicke vor dem Pressen') : tl('Dicke'), (v) => {
      const h = readLen(v, cu);
      if (h === null || (cu && h > 0.5) || h > 10) {
        toast(tl('Ungültige Dicke'), 'err');
        render();
        return;
      }
      commit(withRows(setField(st.rows, i, 'h', h, st.doc.symmetric)));
    }, 'h');
    const cells: HTMLElement[] = [
      el('td', { class: 'sk-c-handle' }, [handle]),
      cu
        ? el('td', { 'data-label': 'Name' }, [cellInput(r.name, 'sk-in sk-in-name', tl('Name der Kupferlage'), (v) => commit(withRows(setField(st.rows, i, 'name', v.replace(/[<>&"]/g, '').trim().slice(0, 24), false))), 'name')])
        : na('Name'),
      el('td', { 'data-label': tl('Typ') }, [typeSelect(r, i)]),
      ...(zones.length ? [el('td', { class: 'sk-c-zones', 'data-label': tl('Zonen') }, [zoneCell(r, i)])] : []),
      el('td', { 'data-label': 'Material' }, [matCell(r, i)]),
      el('td', { class: 'num', 'data-label': `${tl('Dicke')} [${unit}]` }, [hIn, built ? el('div', { class: 'sk-built' }, [built]) : null]),
    ];
    if (cu) cells.push(el('td', { colspan: '4', class: 'sk-c-cu', 'data-label': tl('Kupfer') }, [copperCell(r, i)]));
    else if (r.type === 'finish') cells.push(na('εr'), na('tan δ'), na(tl('Glasgewebe')), na(tl('Harz')));
    else {
      cells.push(
        el('td', { class: 'num', 'data-label': 'εr' }, [
          cellInput(fmt(r.er, 4), 'sk-in sk-in-short', tl('Permittivität (Dk)'), (v) => {
            const x = parseNum(v);
            if (!(x >= 1 && x <= 20)) return void (toast(tl('εr zwischen 1 und 20'), 'err'), render());
            commit(withRows(setField(st.rows, i, 'er', x, st.doc.symmetric)));
          }, 'er'),
        ]),
        el('td', { class: 'num', 'data-label': 'tan δ' }, [
          cellInput(fmt(r.tand, 3), 'sk-in sk-in-tand', tl('Verlustfaktor (Df)'), (v) => {
            const x = parseNum(v);
            if (!(x >= 0 && x <= 0.2)) return void (toast(tl('tan δ zwischen 0 und 0,2'), 'err'), render());
            commit(withRows(setField(st.rows, i, 'tand', x, st.doc.symmetric)));
          }, 'tand'),
        ]),
      );
      if (hasWeave(r.type))
        cells.push(
          el('td', { 'data-label': tl('Glasgewebe') }, [cellInput(r.cloth, 'sk-in sk-in-cloth', tl('Glasgewebe, z. B. 1080'), (v) => commit(withRows(setField(st.rows, i, 'cloth', v.replace(/[<>&"]/g, '').trim().slice(0, 20), st.doc.symmetric))), 'cloth')]),
          el('td', { 'data-label': tl('Harz') }, [cellInput(r.resin, 'sk-in sk-in-resin', tl('Harzgehalt, z. B. 65%'), (v) => commit(withRows(setField(st.rows, i, 'resin', v.replace(/[<>&"]/g, '').trim().slice(0, 20), st.doc.symmetric))), 'resin')]),
        );
      else cells.push(na(tl('Glasgewebe')), na(tl('Harz')));
    }
    cells.push(el('td', { class: 'sk-act' }, [del]));
    const tr = el('tr', { class: `sk-row t-${r.type}${sel.has(r.id) ? ' sel' : ''}${inMain(r) ? '' : ' sk-extra'}`, 'data-i': String(i), 'data-id': r.id }, cells);
    tr.addEventListener('pointerenter', () => setHover(r.id));
    tr.addEventListener('pointerleave', () => setHover(null));
    tr.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('input, select, button')) return;
      if (ev.shiftKey) pick(r.id, 'range');
      else if (ev.ctrlKey || ev.metaKey) pick(r.id, 'toggle');
      else pick(sel.size === 1 && sel.has(r.id) ? null : r.id);
    });
    tr.addEventListener('focusin', () => {
      if (!sel.has(r.id)) pick(r.id, 'one', false);
    });
    // a material from the palette dropped onto the layer
    tr.addEventListener('dragover', (ev) => {
      if (!ev.dataTransfer?.types.includes('application/x-material')) return;
      ev.preventDefault();
      tr.classList.add('drop');
    });
    tr.addEventListener('dragleave', () => tr.classList.remove('drop'));
    tr.addEventListener('drop', (ev) => {
      const id = ev.dataTransfer?.getData('application/x-material');
      tr.classList.remove('drop');
      if (!id) return;
      ev.preventDefault();
      const m = lib.lib.find((x) => x.id === id);
      // dropped on a picked layer: onto all picked ones
      if (m) applyMaterial(m, sel.has(r.id) ? picked().map(indexOf) : [i]);
    });
    out.push(tr);
    // after the last sheet between two copper layers: what the other tools get
    const k = cuIdx.indexOf(i + 1);
    if (k > 0) {
      const a = cuIdx[k - 1], b = cuIdx[k];
      const between = eff.slice(a + 1, b).filter(inMain);
      const g = gapSummary([eff[a], ...between, eff[b]], 0, between.length + 1);
      const pressedGap = st.doc.pressed && between.some((x) => isPressable(x.type as PartType));
      if (g.n > 1 || pressedGap)
        out.push(
          el('tr', { class: 'sk-eq', title: tl('Die anderen Werkzeuge rechnen zwischen diesen Kupferlagen mit einer Schicht: Summe der Dicken (gepresst, wenn eingeschaltet), εr in Reihe (H/Σ h/εr), tan δ nach Feldenergie gewichtet') }, [
            el('td', {}),
            el('td', { colspan: zones.length ? '4' : '3' }, [
              g.n > 1 ? tl`↳ Ersatz ${rows[a].name}–${rows[b].name} für die Berechnung (${g.n} Schichten)` : tl`↳ ${rows[a].name}–${rows[b].name} gepresst für die Berechnung`,
              zones.length ? ` · ${zones[0].name}` : '',
            ]),
            el('td', { class: 'num' }, [showLen(g.h)]),
            el('td', { class: 'num' }, [dec(fmt(g.er, 4))]),
            el('td', { class: 'num' }, [dec(fmt(g.tand, 3))]),
            el('td', { colspan: '3' }),
          ]),
        );
    }
  });
  tbody.replaceChildren(...out);
  renderBulk();
}

// ---- picking layers: click one, Shift+click a range, Strg/⌘+click more
function pick(id: string | null, how: 'one' | 'toggle' | 'range' = 'one', redraw = true): void {
  if (how === 'toggle' && id) {
    if (sel.has(id)) {
      sel.delete(id);
      if (selected === id) selected = picked().pop() ?? null;
    } else {
      sel.add(id);
      selected = id;
    }
  } else if (how === 'range' && id && selected) {
    const [a, b] = [indexOf(selected), indexOf(id)].sort((x, y) => x - y);
    sel.clear();
    for (let k = a; k <= b; k++) sel.add(st.rows[k].id);
  } else {
    sel.clear();
    if (id) sel.add(id);
    selected = id;
  }
  for (const tr of tbody.querySelectorAll('tr.sk-row')) tr.classList.toggle('sel', sel.has((tr as HTMLElement).dataset.id ?? ''));
  renderBulk();
  if (redraw) drawSoon();
  syncPaletteHint();
}

const bulkBar = el('div', { class: 'sk-bulk', hidden: true });
function renderBulk(): void {
  const n = picked().length;
  bulkBar.hidden = n < 2;
  if (n < 2) return;
  bulkBar.replaceChildren(
    el('span', { class: 'sk-bulk-n' }, [tl`${n} Lagen gewählt`]),
    el('div', { class: 'tb-spacer' }),
    el('button', { type: 'button', class: 'btn small', onclick: () => duplicate(), title: tl('Strg+D') }, [icon('copy'), tl('Duplizieren')]),
    el('button', { type: 'button', class: 'btn small', onclick: () => removePicked(), title: tl('Entf') }, ['✕ ', tl('Entfernen')]),
    el('button', { type: 'button', class: 'btn small ghost', onclick: () => pick(null), title: 'Esc' }, [tl('Auswahl aufheben')]),
    ...bulkZones(),
    el('div', { class: 'sk-bulk-hint muted small' }, [tl('Material aus der Bibliothek anklicken setzt es in alle gewählten Isolationsschichten.')]),
  );
}

/** rigid-flex: put all picked layers into a zone, or take them out (copper stays in the first) */
function bulkZones(): HTMLElement[] {
  const zones = zonesOf(st.doc);
  if (!zones.length) return [];
  const ids = picked();
  return [
    el('div', { class: 'sk-zchips sk-bulk-zones' }, [
      el('span', { class: 'muted small' }, [tl('Zonen:')]),
      ...zones.map((z, k) => {
        const rows = st.rows.filter((r) => ids.includes(r.id));
        const all = rows.every((r) => inZone(r, z.id)), some = rows.some((r) => inZone(r, z.id));
        const b = el('button', {
          type: 'button',
          class: `sk-zchip${all ? ' on' : some ? ' on some' : ''}${z.flex ? ' flex' : ''}`,
          title: all ? tl`Alle gewählten Lagen aus Zone „${z.name}“ nehmen` : tl`Alle gewählten Lagen in Zone „${z.name}“ aufnehmen`,
        }, [z.name]);
        b.addEventListener('click', () => {
          let next = st.rows;
          for (const id of ids) {
            const i = next.findIndex((r) => r.id === id);
            if (i < 0 || (all && k === 0 && isCopper(next[i].type))) continue;
            next = setInZone(next, i, z.id, !all, false);
          }
          commit(withRows(next));
        });
        return b;
      }),
    ]),
  ];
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
const dupBtn = el('button', { type: 'button', class: 'btn small', title: tl('Gewählte Lagen darunter noch einmal einfügen (Strg+D)') }, [icon('copy'), tl('Duplizieren')]) as HTMLButtonElement;
dupBtn.addEventListener('click', () => duplicate());

// ------------------------------------------------------------------ material palette
const matSearch = el('input', { type: 'search', class: 'sk-mat-search', placeholder: tl('Suchen, z. B. 370HR 75') }) as HTMLInputElement;
matSearch.addEventListener('input', () => renderPalette());
const matTypeSel = el('select', {}, [el('option', { value: 'All' }, [tl('Alle Typen')]), ...MAT_TYPES.map((t) => el('option', { value: t }, [typeLabel(rowTypeOf(t))]))]) as HTMLSelectElement;
matTypeSel.addEventListener('change', () => {
  ui.matType = matTypeSel.value as StackUI['matType'];
  saveUI();
  renderPalette();
});
/** a select of the project frequency (Dk/Df of the library materials) */
function freqSelect(): HTMLSelectElement {
  const s = el('select', { title: tl('Frequenz, für die Dk und Df der Materialien gelten (eine für den ganzen Aufbau)') }, DOC_FREQS.map((f) => el('option', { value: String(f) }, [`@ ${dec(String(f))} GHz`]))) as HTMLSelectElement;
  s.addEventListener('change', () => setFreq(Number(s.value)));
  return s;
}
const freqSel = freqSelect();

/** a new project frequency: layers that hold their library values take those of the new frequency; edited ones stay */
function setFreq(f: number): void {
  if (f === st.doc.freq) return;
  let n = 0;
  const rows = st.rows.map((r) => {
    const m = r.matId && isDielectric(r.type) ? lib.lib.find((x) => x.id === r.matId) : undefined;
    if (!m) return r;
    const old = dkDfAt(m, st.doc.freq);
    if (Math.abs(r.er - old.dk) > 0.005 || Math.abs(r.tand - old.df) > 0.00005) return r;
    const { dk, df } = dkDfAt(m, f);
    n++;
    return { ...r, er: dk, tand: df };
  });
  commit({ ...st, rows, doc: { ...st.doc, freq: f } }, n ? tl`Dk und Df von ${n} Schichten auf ${dec(String(f))} GHz gesetzt` : tl`Materialwerte jetzt für ${dec(String(f))} GHz`);
}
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
  const ds = picked().map(indexOf).filter((i) => isDielectric(st.rows[i].type));
  const r = st.rows[indexOf(selected)];
  paletteHint.textContent =
    ds.length > 1
      ? tl`Klick auf ein Material setzt es in die ${ds.length} gewählten Isolationsschichten.`
      : r && isDielectric(r.type)
        ? tl`Klick auf ein Material setzt es in die gewählte Lage (${typeLabel(r.type)} #${indexOf(selected) + 1}); oder auf eine Isolationsschicht ziehen.`
        : tl('Eine Isolationsschicht in der Tabelle wählen und ein Material anklicken, oder das Material auf die Schicht ziehen.');
}

/**
 * A library material into the layers `idx` (the dielectrics among them), and
 * their twins when symmetric. A material of another kind changes the type of
 * the layer (a core onto a prepreg layer makes it a core): that is said.
 */
function applyMaterial(m: Material, idx: number[]): void {
  const ok = idx.filter((i) => st.rows[i] && isDielectric(st.rows[i].type));
  if (!ok.length) {
    toast(tl('Materialien gehören auf Isolationsschichten, nicht auf Kupfer oder Oberflächen'), 'err', 4000);
    return;
  }
  const { dk, df } = dkDfAt(m, st.doc.freq);
  const type = rowTypeOf(m.type);
  const weave = hasWeave(type);
  const patch: Partial<Row> = { type, material: m.material, cloth: weave ? m.clothType ?? '' : '', resin: weave ? m.resin ?? '' : '', h: m.thickness / 1000, er: dk, tand: df, matId: m.id };
  const out = st.rows.map((x) => ({ ...x }));
  const was = new Set<RowType>();
  const n = out.length;
  for (const i of ok) {
    if (out[i].type !== type) was.add(out[i].type);
    Object.assign(out[i], patch);
    const j = n - 1 - i;
    if (st.doc.symmetric && j !== i && isDielectric(out[j].type) && !ok.includes(j)) Object.assign(out[j], patch);
  }
  const what = ok.length > 1 ? tl`${m.material} in ${ok.length} Schichten gesetzt` : tl`${m.material} gesetzt`;
  if (was.size) commit(withRows(out), tl`${what} – Typ geändert: ${[...was].map(typeLabel).join(', ')} → ${typeLabel(type)}`, 7000);
  else commit(withRows(out), what);
}

function renderPalette(): void {
  matTypeSel.value = ui.matType;
  freqSel.value = String(st.doc.freq);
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
      const { dk, df } = dkDfAt(m, st.doc.freq);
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
        el('div', { class: 'sk-mat-det sk-mat-f' }, [`@ ${dec(String(st.doc.freq))} GHz: Dk ${dec(dk.toFixed(2))} · Df ${dec(df.toFixed(4))}`]),
      ]);
      card.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('application/x-material', m.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      });
      const use = () => {
        const idx = picked().map(indexOf);
        if (!idx.length) toast(tl('Zuerst eine Isolationsschicht in der Tabelle wählen'), 'err', 3500);
        else applyMaterial(m, idx);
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
  const vias = st.doc.vias.map((v, k) => {
    if (k !== i) return v;
    const n = { ...v, ...patch };
    // fill or cap set by hand against the protection type: the type no longer holds
    if (n.protect && !('protect' in patch)) {
      const e = protectEffect(n.protect, n.fill);
      if (e && (e.fill !== n.fill || e.capped !== n.capped)) n.protect = '';
    }
    return n;
  });
  commit(withDoc({ vias }));
}

function renderVias(): void {
  const cu = st.rows.filter((r) => isCopper(r.type));
  const ratios = new Map(viaRatios(st).map((x) => [x.via.id, x]));
  const cuSel = (val: string, set: (id: string) => void) => {
    const s = el('select', {}, cu.map((c) => el('option', { value: c.id }, [c.name]))) as HTMLSelectElement;
    s.value = val;
    s.addEventListener('change', () => set(s.value));
    return s;
  };
  const sel = <T extends string>(opts: [T, string, string?][], val: T, set: (v: T) => void, title = '') => {
    const s = el('select', { title }, opts.map(([v, l, t]) => el('option', { value: v, title: t }, [l]))) as HTMLSelectElement;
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
      const r = ratios.get(v.id);
      const prot = sel<string>(
        [['', '—', tl('nicht angegeben')], ...IPC4761.map((p): [string, string, string] => [p, `${tl('Typ')} ${p}`, protectLabel(p)])],
        v.protect ?? '',
        (p) => setVia(i, { protect: p, ...(protectEffect(p, v.fill) ?? {}) }),
        v.protect ? `IPC-4761 ${tl('Typ')} ${v.protect}: ${protectLabel(v.protect)}` : tl('Via-Schutz nach IPC-4761 (setzt Füllung und Deckel der Zeichnung)'),
      );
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
        el('td', {}, [prot]),
        el('td', {}, [sel<ViaFill>([['none', tl('keine (Luft)')], ['epoxy', tl('Epoxid')], ['copper', tl('Kupfer')]], v.fill, (f) => setVia(i, { fill: f }))]),
        el('td', { class: 'ctr' }, [check(v.capped, tl('Überplattiert (Deckel)'), (b) => setVia(i, { capped: b }))]),
        el('td', { class: 'ctr' }, [check(v.stacked, tl('Mit anschließenden gestapelten Vias in einer Spalte'), (b) => setVia(i, { stacked: b }))]),
        el('td', { class: 'num' }, [
          r
            ? el('span', { class: 'sk-ar ' + (r.ar <= r.limit ? 'ok' : 'warn'), title: tl`Bohrtiefe zu Durchmesser; übliche Grenze ${dec(String(r.limit))} : 1` }, [`${dec(r.ar.toFixed(2))} : 1`])
            : '–',
        ]),
        el('td', { class: 'sk-act' }, [del]),
      ]);
    }),
  );
  if (!st.doc.vias.length) viaBody.append(el('tr', {}, [el('td', { colspan: '11', class: 'muted sk-empty' }, [tl('Noch keine Vias. Sie erscheinen in der Zeichnung und auf dem Fertigungsblatt; berechnet werden Vias im Reiter Via.')])]));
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
          el('th', { title: tl('Via-Schutz nach IPC-4761: abgedeckt, verschlossen, gefüllt, überplattiert') }, ['IPC-4761']),
          el('th', {}, [tl('Füllung')]),
          el('th', {}, [tl('Deckel')]),
          el('th', {}, [tl('Gestapelt')]),
          el('th', { class: 'num', title: tl('Aspektverhältnis: Bohrtiefe zu Durchmesser') }, ['AR']),
          el('th', {}),
        ]),
      ]),
      viaBody,
    ]),
  ]),
  el('p', { class: 'muted small sk-foot' }, [tl('IPC-4761 beschreibt den Via-Schutz: I abgedeckt (Tenting), II zusätzlich mit Lack, III verschlossen (Plugging), IV zusätzlich mit Lack, V gefüllt, VI gefüllt mit Lack, VII gefüllt und überplattiert; a einseitig, b beidseitig. Die Wahl setzt Füllung und Deckel der Zeichnung.')]),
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
  el('div', { class: 'sk-sec-head' }, [densitySeg.root, pressT.root, el('div', { class: 'tb-spacer' }), zoneBtn, dupBtn, addCu, addDiel, addFin]),
  zoneBar,
  bulkBar,
  el('div', { class: 'sk-scroll' }, [layerTable]),
  el('p', { class: 'muted small sk-foot' }, [
    tl('Zwischen zwei Kupferlagen dürfen beliebig viele Schichten liegen (z. B. Kleber und Polyimid). Die anderen Werkzeuge rechnen dort mit einer Ersatzschicht: Summe der Dicken, εr in Reihe, tan δ nach Feldenergie gewichtet. Zeilen am ⋮⋮ ziehen oder mit Alt+↑/↓ verschieben; Shift- oder Strg-Klick wählt mehrere, Enter springt zur nächsten Zeile, Strg+D dupliziert.'),
  ]),
  palettePanel,
]);

// ------------------------------------------------------------------ details: title block, thickness, tolerances, frequency
const infoPanel = el('section', { class: 'sk-sub sk-info' });
const freqSel2 = freqSelect();

function renderInfo(): void {
  if (ui.tab !== 'info') return;
  const d = st.doc;
  const text = (key: 'rev' | 'author', ph: string, max: number) => {
    const i = el('input', { type: 'text', class: 'sk-in sk-in-wide', value: d[key], placeholder: ph, maxlength: String(max), spellcheck: 'false' }) as HTMLInputElement;
    i.addEventListener('change', () => {
      const v = i.value.replace(/[<>&"]/g, '').trim().slice(0, max);
      if (v !== st.doc[key]) commit(withDoc({ [key]: v }));
    });
    return i;
  };
  const pct = (key: 'targetTol' | 'tolCore' | 'tolPrepreg' | 'zTol', title: string) =>
    el('span', { class: 'sk-pct' }, [
      '± ',
      cellInput(dec(String(d[key])), 'sk-in sk-in-short', title, (v) => {
        const x = parseNum(v);
        if (!(x >= 0 && x <= 50)) return void (toast(tl('Toleranz zwischen 0 und 50 %'), 'err'), render());
        commit(withDoc({ [key]: x }));
      }),
      ' %',
    ]);
  const ipc = el('select', { title: tl('Leistungsklasse nach IPC-6012 (Abnahme der Leiterplatte)') }, IPC_CLASSES.map((c) => el('option', { value: c }, [c ? tl`Klasse ${c}` : '—']))) as HTMLSelectElement;
  ipc.value = d.ipcClass;
  ipc.addEventListener('change', () => commit(withDoc({ ipcClass: ipc.value })));
  const target = cellInput(d.targetH ? dec(String(d.targetH)) : '', 'sk-in sk-in-num', tl('Verlangte Enddicke der Leiterplatte in mm (leer: keine)'), (v) => {
    const x = v.trim() ? parseNum(v) : 0;
    if (!(x === 0 || (x >= 0.05 && x <= 20))) return void (toast(tl('Zieldicke zwischen 0,05 und 20 mm'), 'err'), render());
    commit(withDoc({ targetH: x }));
  });
  target.placeholder = '—';
  const m = metrics(st);
  const field = (label: string, ctl: Node, hint = '') =>
    el('div', { class: 'sk-field' }, [el('span', { class: 'sk-field-l' }, [label]), el('span', { class: 'sk-field-c' }, [ctl]), hint ? el('span', { class: 'sk-field-h muted small' }, [hint]) : null]);
  const group = (title: string, ...kids: (Node | null)[]) => el('fieldset', { class: 'sk-group' }, [el('legend', {}, [title]), ...kids]);
  freqSel2.value = String(d.freq);
  infoPanel.replaceChildren(
    group(
      tl('Schriftfeld des Fertigungsblatts'),
      field(tl('Revision'), text('rev', tl('z. B. B'), 20)),
      field(tl('Bearbeiter'), text('author', tl('Name oder Kürzel'), 40)),
      field(tl('IPC-6012-Klasse'), ipc),
    ),
    group(
      tl('Dicke'),
      field(
        tl('Zieldicke'),
        el('span', { class: 'sk-inline' }, [target, ' mm ', pct('targetTol', tl('Erlaubte Abweichung der Enddicke'))]),
        m.targetDev === null ? tl`Ist ${dec(m.total.toFixed(3))} mm` : tl`Ist ${dec(m.total.toFixed(3))} mm (${pctText(m.targetDev, true)})`,
      ),
      field(tl('Pressen'), pressT2.root, tl('Prepreg und Kleber mit gepresster Dicke, nach dem Kupferanteil der Lagen daneben')),
    ),
    group(
      tl('Toleranzen'),
      field(tl('Dicke Core'), pct('tolCore', tl('Dickentoleranz der Cores (und Polyimid)'))),
      field(tl('Dicke Prepreg'), pct('tolPrepreg', tl('Dickentoleranz von Prepreg und Kleber nach dem Pressen'))),
      field(tl('Impedanz'), pct('zTol', tl('Erlaubte Abweichung der Impedanzen auf dem Fertigungsblatt'))),
      el('p', { class: 'muted small sk-foot' }, [
        tl('Die Dickentoleranzen gehen in die Toleranzanalyse des Reiters Leiterbahn ein, wenn das Profil mit einer Lage verknüpft ist (H über die Schichten bis zur Bezugsebene, Kupfer ± 10 %).'),
      ]),
    ),
    group(
      tl('Materialwerte'),
      field(tl('Frequenz für Dk/Df'), freqSel2, tl('Eine Frequenz für den ganzen Aufbau; Schichten mit Werten aus der Bibliothek werden umgestellt. Der Reiter Kanal kann sie als Bezugsfrequenz übernehmen.')),
    ),
  );
  pressT2.sync();
}
const pressT2 = toggle(tl('Prepreg gepresst'), () => st.doc.pressed, (v) => commit(withDoc({ pressed: v })));

// ------------------------------------------------------------------ controlled impedances
const impPanel = el('section', { class: 'sk-sub' });

function openTrace(id: string): void {
  updateProject((p) => {
    p.activeTrace = id;
  });
  location.href = './index.html';
}

function renderImp(): void {
  if (ui.tab !== 'imp') return;
  const { rows, unlinked } = impedanceRows(unflatten(st), loadProject());
  const tol = st.doc.zTol;
  const U2 = U();
  const zCell = (r: (typeof rows)[number]) => {
    if (r.error) return el('td', { class: 'sk-z warn', colspan: '2', title: r.error }, [tl('Verknüpfung gestört')]);
    if (r.z === undefined)
      return el('td', { class: 'sk-z muted', colspan: '2', title: tl('Im Reiter Leiterbahn berechnen (Profil öffnen)') }, [r.state === 'stale' ? tl('veraltet – neu rechnen') : tl('nicht berechnet')]);
    const ok = r.dev !== null && Math.abs(r.dev) <= tol;
    return [
      el('td', { class: 'num sk-z' }, [(r.state === 'approx' ? '≈ ' : '') + dec(fmt(r.z, 4))]),
      el('td', { class: 'num ' + (r.dev === null ? '' : ok ? 'ok' : 'warn') }, [r.dev === null ? '' : pctText(r.dev, true)]),
    ];
  };
  const body = rows.map((r) => {
    const tr = el('tr', { class: 'sk-imp-row', title: tl('Im Reiter Leiterbahn öffnen'), tabindex: '0' }, [
      el('td', {}, [el('b', {}, [r.layer])]),
      el('td', {}, [r.name]),
      el('td', {}, [r.refs]),
      el('td', {}, [r.kind]),
      el('td', { class: 'num' }, [showLen(r.w)]),
      el('td', { class: 'num' }, [r.s ? showLen(r.s) : '']),
      el('td', { class: 'num' }, [`${dec(fmt(r.target, 4))} ± ${dec(String(tol))} %`]),
      ...[zCell(r)].flat(),
    ]);
    tr.addEventListener('click', () => openTrace(r.profile.id));
    tr.addEventListener('keydown', (e) => e.key === 'Enter' && openTrace(r.profile.id));
    return tr;
  });
  impPanel.replaceChildren(
    el('div', { class: 'sk-sec-head' }, [
      el('span', { class: 'sk-sec-title' }, [tl('Impedanzen der verknüpften Leiterbahn-Profile')]),
      el('div', { class: 'tb-spacer' }),
      el('button', { type: 'button', class: 'btn small', onclick: () => cfgIn.click(), title: tl('Leiterbahnen (layerConfigs) aus einer Datei des Suite-Tools als Profile anlegen, mit den Lagen verknüpft') }, [icon('upload'), tl('Aus Suite-JSON …')]),
      el('a', { class: 'btn small primary', href: './index.html' }, [tl('Zum Reiter Leiterbahn')]),
    ]),
    el('div', { class: 'sk-scroll' }, [
      el('table', { class: 'sk-table sk-imp' }, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', {}, [tl('Lage')]),
            el('th', {}, [tl('Profil')]),
            el('th', {}, [tl('Bezug')]),
            el('th', {}, [tl('Leitungsart')]),
            el('th', { class: 'num' }, [`W [${U2}]`]),
            el('th', { class: 'num' }, [`S [${U2}]`]),
            el('th', { class: 'num' }, [tl('Ziel [Ω]')]),
            el('th', { class: 'num' }, ['Z [Ω]']),
            el('th', { class: 'num' }, [tl('Abw.')]),
          ]),
        ]),
        el('tbody', {}, body.length ? body : [el('tr', {}, [el('td', { colspan: '9', class: 'muted sk-empty' }, [tl('Noch kein Leiterbahn-Profil mit einer Lage dieses Aufbaus verknüpft. Im Reiter Leiterbahn ein Profil mit einer Signallage verknüpfen und rechnen; es erscheint dann hier und auf dem Fertigungsblatt.')])])]),
      ]),
    ]),
    el('p', { class: 'muted small sk-foot' }, [
      tl`Z wie zuletzt im Reiter Leiterbahn berechnet, für den Aufbau wie er jetzt ist; „≈“ nur die Schnellschätzung. W an der Seite, die das Profil angibt. Toleranz ± ${dec(String(tol))} % unter „Angaben“. Klick auf eine Zeile öffnet das Profil.`,
      unlinked ? ' ' + (unlinked === 1 ? tl('1 weiteres Profil ist nicht verknüpft (nicht auf dem Blatt).') : tl`${unlinked} weitere Profile sind nicht verknüpft (nicht auf dem Blatt).`) : '',
    ]),
  );
}


// ------------------------------------------------------------------ drawing
const canvas = el('canvas', { class: 'sk-canvas' }) as HTMLCanvasElement;
const viewport = el('div', { class: 'sk-viewport' }, [canvas]);
const previewTag = el('span', { class: 'sk-preview-tag', title: tl('Die Zeichnung zeigt den geladenen Aufbau, bis du ihn übernimmst oder verwirfst') }, [tl('Vorschau: geladener Aufbau')]);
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
  // while a loaded build-up waits for "Übernehmen", the drawing previews it (not clickable)
  if (incoming) {
    drawStack(canvas, { st: incoming.state, view: ui.view, unit: ui.unit, hovered: null, width: viewport.clientWidth });
    hits = [];
  } else hits = drawStack(canvas, { st, view: ui.view, unit: ui.unit, hovered: hovered ?? selected, width: viewport.clientWidth });
  previewTag.hidden = !incoming;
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
  pick(h.id);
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
const pngBtn = el('button', { type: 'button', class: 'btn small icon-only', title: tl('Zeichnung als PNG speichern'), 'aria-label': tl('Zeichnung als PNG speichern'), onclick: () => exportPNG() }, [icon('image')]);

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
  el('div', { class: 'sk-sec-head' }, [el('span', { class: 'sk-sec-title' }, [tl('Zeichnung')]), previewTag, el('div', { class: 'tb-spacer' }), maskSel, fitT.root, compactT.root, lightT.root, pngBtn]),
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
  cmpPanel,
  tabSeg.root,
  layersPanel,
  viaPanel,
  pressPanel,
  impPanel,
  infoPanel,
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
  cfgIn,
  ipcIn,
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
  impPanel.hidden = ui.tab !== 'imp';
  infoPanel.hidden = ui.tab !== 'info';
  pressT.sync();
  mirrorBtn.hidden = !st.doc.symmetric && isSymmetric(st.rows);
  renderMetrics();
  renderAdvice();
  renderZones();
  renderTable();
  renderVias();
  renderPress();
  renderImp();
  renderInfo();
  renderCmp();
  renderPalette();
  syncPaletteHint();
  syncHistory();
  drawSoon();
}

// ------------------------------------------------------------------ files and exports
function readFile(input: HTMLInputElement, use: (data: unknown, name: string) => void): void {
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  f.text()
    .then((t) => use(JSON.parse(t), f.name))
    .catch(() => toast(tl('Die Datei ist kein gültiges JSON'), 'err', 4000));
}
fileIn.addEventListener('change', () =>
  readFile(fileIn, (data, name) => {
    const r = fromLegacy(data);
    if ('error' in r) return void toast(r.error, 'err', 6000);
    showIncoming(name, r.state, r);
  }),
);
ipcIn.addEventListener('change', async () => {
  const f = ipcIn.files?.[0];
  ipcIn.value = '';
  if (!f) return;
  try {
    const { readIpc2581, fileText } = await import('../board/ipc2581');
    const board = readIpc2581(await fileText(await f.arrayBuffer()));
    const r = fromFileSheets(board.stack.sheets ?? [], f.name.replace(/\.[^.]+$/, ''));
    if ('error' in r) return void toast(r.error, 'err', 6000);
    showIncoming(`${f.name} (IPC-2581)`, r);
  } catch {
    toast(tl('Die Datei ließ sich nicht als IPC-2581 lesen'), 'err', 5000);
  }
});
cfgIn.addEventListener('change', () =>
  readFile(cfgIn, (data) => {
    const r = fromLegacy(data);
    if ('error' in r) return void toast(r.error, 'err', 6000);
    if (!r.traces.length) return void toast(tl('Die Datei enthält keine Leiterbahnen (layerConfigs)'), 'err', 5000);
    // the file's copper layers by their place onto this build-up's
    const fileCu = r.state.rows.filter((x) => isCopper(x.type)).map((x) => x.id);
    const n = st.rows.filter((x) => isCopper(x.type)).length;
    if (fileCu.length !== n) return void toast(tl`Die Datei hat ${fileCu.length} Kupferlagen, dieser Aufbau ${n}: zuerst den Aufbau der Datei laden`, 'err', 6500);
    addTraces(r.traces, (_, t) => {
      const k = fileCu.indexOf(t.layer);
      return k >= 0 ? k : null;
    });
  }),
);

/** trace profiles for the traces of the original tool, linked to this build-up */
function addTraces(traces: LegacyTrace[], layerOf: (shared: Stackup, t: LegacyTrace) => number | null): void {
  const shared = unflatten(st);
  let n = 0, skipped = 0;
  updateProject((p) => {
    const r = profilesFromLegacy(traces, shared, (t) => layerOf(shared, t), p.traces);
    p.traces.push(...r.profiles);
    n = r.profiles.length;
    skipped = r.skipped;
  });
  const note = n ? (n === 1 ? tl('1 Leiterbahn-Profil angelegt') : tl`${n} Leiterbahn-Profile angelegt`) : tl('Keine neuen Leiterbahn-Profile');
  toast(skipped ? `${note} · ${tl`${skipped} übersprungen (Ebene oder schon vorhanden)`}` : note, 'ok', 5500);
  renderImp();
}

// ---- a loaded build-up: compared with the current one before it replaces it
let incoming: { src: string; state: TabState; imp?: Imported } | null = null;
let takeTraces = true;

function showIncoming(src: string, state: TabState, imp?: Imported): void {
  incoming = { src, state, imp };
  takeTraces = true;
  renderCmp();
  cmpPanel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function acceptIncoming(): void {
  if (!incoming) return;
  const { state, imp } = incoming;
  if (imp) {
    // "Breite anpassen" belongs to this screen, not to the file
    const { fit: _fit, ...view } = imp.view;
    Object.assign(ui.view, view);
    if (imp.library) {
      lib = { lib: imp.library, pinned: imp.pinned ?? imp.library.slice(0, 12).map((m) => m.id) };
      saveLibrary(lib);
    }
    saveUI();
    for (const t of [fitT, compactT]) t.sync();
    for (const cb of colBar.querySelectorAll('input')) cb.remove();
    rebuildColBar();
  }
  incoming = null;
  const ok = commit(state, tl`Lagenaufbau „${state.doc.name || tl('ohne Namen')}“ übernommen`);
  if (ok && imp && takeTraces && imp.traces.length)
    addTraces(imp.traces, (shared, t) => {
      const k = shared.cu.findIndex((c) => c.id === t.layer);
      return k >= 0 ? k : null;
    });
}

function renderCmp(): void {
  cmpPanel.hidden = !incoming;
  drawSoon();
  if (!incoming) return;
  const c = compareStates(st, incoming.state);
  const dev = (a: number, b: number) => (a > 0 ? ((b - a) / a) * 100 : 0);
  const dCell = (a: number, b: number) => {
    const d = dev(a, b);
    return el('td', { class: 'num ' + (Math.abs(d) > 2 ? 'warn' : Math.abs(d) < 0.05 ? 'same' : '') }, [Math.abs(d) < 0.05 ? '=' : pctText(d, true)]);
  };
  const label = (a: string, b: string) => (a === b ? a : `${a} / ${b}`);
  const body: HTMLElement[] = [];
  c.copper.forEach((x, k) => {
    body.push(
      el('tr', { class: 'cu' }, [el('td', {}, [label(x.a, x.b)]), el('td', { class: 'num' }, [showLen(x.ta)]), el('td', { class: 'num' }, [showLen(x.tb)]), dCell(x.ta, x.tb), el('td', { colspan: '3' })]),
    );
    const g = c.gaps[k];
    if (g)
      body.push(
        el('tr', {}, [
          el('td', { class: 'muted' }, [label(g.a, g.b)]),
          el('td', { class: 'num' }, [showLen(g.ha)]),
          el('td', { class: 'num' }, [showLen(g.hb)]),
          dCell(g.ha, g.hb),
          el('td', { class: 'num' }, [dec(fmt(g.era, 4))]),
          el('td', { class: 'num' }, [dec(fmt(g.erb, 4))]),
          dCell(g.era, g.erb),
        ]),
      );
  });
  const takeBox = el('input', { type: 'checkbox' }) as HTMLInputElement;
  takeBox.checked = takeTraces;
  takeBox.addEventListener('change', () => (takeTraces = takeBox.checked));
  const nTr = incoming.imp?.traces.length ?? 0;
  cmpPanel.replaceChildren(
    el('div', { class: 'sk-sec-head' }, [
      el('span', { class: 'sk-sec-title' }, [tl`Geladen: ${incoming.src}`]),
      el('div', { class: 'tb-spacer' }),
      el('button', { type: 'button', class: 'btn small primary', onclick: () => acceptIncoming() }, [icon('check'), tl('Übernehmen')]),
      el('button', { type: 'button', class: 'btn small ghost', onclick: () => ((incoming = null), renderCmp()) }, [tl('Verwerfen')]),
    ]),
    el('div', { class: 'muted small' }, [
      c.cuA === c.cuB
        ? tl('Vergleich mit dem aktuellen Aufbau: Kupfer wie gefertigt und was die Werkzeuge zwischen den Kupferlagen rechnen. Abweichungen über 2 % gelb.')
        : tl`Der geladene Aufbau hat ${c.cuB} Kupferlagen, der aktuelle ${c.cuA}: nur die Gesamtdicke ist vergleichbar.`,
      ' ',
      tl('Die Zeichnung zeigt schon den geladenen Aufbau; Tabelle und Werkzeuge erst nach „Übernehmen“.'),
    ]),
    el('div', { class: 'sk-scroll' }, [
      el('table', { class: 'sk-table sk-cmp-t' }, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', {}, [tl('Lage / Abstand')]),
            el('th', { class: 'num' }, [`${tl('Aktuell')} [${U()}]`]),
            el('th', { class: 'num' }, [`${tl('Geladen')} [${U()}]`]),
            el('th', { class: 'num' }, ['Δ']),
            el('th', { class: 'num' }, [`εr ${tl('aktuell')}`]),
            el('th', { class: 'num' }, [`εr ${tl('geladen')}`]),
            el('th', { class: 'num' }, ['Δ']),
          ]),
        ]),
        el('tbody', {}, body),
        el('tfoot', {}, [
          el('tr', {}, [el('td', {}, [tl('Gesamtdicke')]), el('td', { class: 'num' }, [`${dec(c.totalA.toFixed(3))} mm`]), el('td', { class: 'num' }, [`${dec(c.totalB.toFixed(3))} mm`]), dCell(c.totalA, c.totalB), el('td', { colspan: '3' })]),
        ]),
      ]),
    ]),
  );
  if (nTr)
    cmpPanel.append(
      el('label', { class: 'sk-check' }, [takeBox, nTr === 1 ? tl('1 Leiterbahn aus der Datei als Profil anlegen (mit der Lage verknüpft)') : tl`${nTr} Leiterbahnen aus der Datei als Profile anlegen (mit den Lagen verknüpft)`]),
    );
}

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
  const html = sheetHTML(st, picture(true, 2, false).toDataURL('image/png'), ui.unit, new Date(), impedanceRows(unflatten(st), loadProject()).rows);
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
  } else if (!inField && (e.key === 'Delete' || e.key === 'Backspace') && sel.size && ui.tab === 'layers') {
    e.preventDefault();
    removePicked();
  } else if (mod && k === 'd' && !inField && sel.size && ui.tab === 'layers') {
    e.preventDefault();
    duplicate();
  } else if (!inField && e.key === 'Escape' && sel.size) pick(null);
});

renumberRows(st.rows);
render();
