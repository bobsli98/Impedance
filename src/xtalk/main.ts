// The crosstalk page: aggressor and victim in one cross-section, solved with
// the trace tool's field solver, and the coupled lines with an exact
// multiconductor line model.

import '../styles.css';
import '../via/via.css';
import './xtalk.css';
import { XStore, X_LEVELS, type XView, type XPrecision, type XUI } from './store';
import { LiveSolver, type SolveModel, type Stage } from '../app/solverClient';
import { XBatch } from './client';
import { XControls, X_TOPO_LABEL } from './ui/controls';
import { XCrossView } from './ui/view';
import { XResults, pct, METRIC_SHORT } from './ui/results';
import { XBottom } from './ui/bottom';
import { buildXStructure, layoutOf, geomOf, geomKey, victimOf, DEFAULT_X, sanitizeX } from './geometry';
import { combineX, fieldModes } from './solve';
import { analyse, type XAnalysis } from './mtl';
import type { XParams, XSolve } from './types';
import { el, icon, segmented, toggle, toast, download } from '../ui/dom';
import { fmt, type LengthUnit } from '../app/units';
import type { Colormap } from '../app/store';
import { suiteNav } from '../suite/nav';
import { ProfileBook } from '../suite/profiles';
import { ProfileTabs } from '../suite/profileTabs';
import { newId, xtalkName, xtalkKey, traceName, traceIsDiff, loadProject, PROJECT_KEY, LINK_LABEL, linkLabel, type XtalkProfile } from '../suite/project';
import { takeHandoff, xtalkHandoff, handoffHref } from '../suite/handoff';
import { NextSteps } from '../ui/nextSteps';
import { xtalkSummary } from '../suite/summaries';
import { openProjectDialog } from '../suite/exportDialog';
import { startNewProject } from '../suite/newProject';
import { xtalkEffective } from '../suite/reportData';
import { loadStackup, STACK_STORAGE_KEY } from '../suite/stackup';
import { metricOf } from './search';
import { tl } from '../i18n';
import { sitePage } from '../suite/site';

type Geom = ReturnType<typeof geomOf>;

// opened from the trace page with a trace profile (read before the store looks at the address)
const handed = takeHandoff();
const fromTrace = handed?.from === 'trace' ? handed.id : null;
const store = new XStore();
store.onNotice = (m) => toast(m);
const expert = () => store.ui.level === 'expert';

// ------------------------------------------------------------------ profiles
let cancelSearch = (): void => {};
const book = new ProfileBook('xtalks');
const newProfile = (): XtalkProfile => ({
  id: newId(),
  name: '',
  ...store.state,
  limit: store.ui.limit,
  metric: store.ui.metric,
  result: book.active?.result ? { ...book.active.result } : undefined,
});
function loadProfile(p: XtalkProfile): void {
  cancelSearch();
  store.loadState(p, p.id);
  store.setUI({ limit: p.limit, metric: p.metric });
}
/** a profile of this tool made from a trace profile (or the one made from it before) */
function fromTraceProfile(traceId: string, startup: boolean): boolean {
  const handoff = xtalkHandoff(traceId, loadProject(), loadStackup());
  if (!handoff) return false;
  book.put(handoff.profile);
  loadProfile(handoff.profile);
  const name = traceName(handoff.trace, loadStackup());
  const msg =
    handoff.how === 'update'
      ? tl`Querschnitt von „${name}“ übernommen; Abstand, Länge und Signal bleiben.`
      : handoff.how === 'same'
        ? tl`Crosstalk mit „${name}“`
        : tl`Crosstalk mit „${name}“ als Aggressor. Abstand D = 2·W als Start – „Abstand finden“ sucht den kleinsten für deinen Grenzwert.`;
  if (startup) setTimeout(() => toast(msg, 'ok', handoff.how === 'same' ? 3000 : 7000), 400);
  else toast(msg, 'ok', handoff.how === 'same' ? 3000 : 7000);
  return true;
}
if (fromTrace && fromTraceProfile(fromTrace, true)) {
  // shown as handed over
} else {
  const a = book.active;
  if (!a) {
    const p = newProfile();
    book.add(p);
    store.bindHistory(p.id);
  } else {
    const stored = sanitizeX({ ...DEFAULT_X, ...a.params });
    if (store.loadedFromHash && JSON.stringify(stored) !== JSON.stringify(store.params)) {
      const p = newProfile();
      book.add(p);
      store.bindHistory(p.id);
      setTimeout(() => toast(tl('Geteilter Link als neues Profil geöffnet')), 400);
    } else loadProfile(a);
  }
}
if (!expert() && store.ui.view === 'potential') store.ui.view = 'emag';

const searchBatch = new XBatch();
const sweepBatch = new XBatch();
const view = new XCrossView(store);
const controls = new XControls(store);
const results = new XResults(store, searchBatch);
cancelSearch = () => results.cancelSearch();
const bottom = new XBottom(store, sweepBatch);
results.currentKey = () => geomKey(store.params);

// ------------------------------------------------------------------ solver
const MODEL: SolveModel<Geom, XSolve> = {
  build: (g) => buildXStructure({ ...DEFAULT_X, ...g } as XParams).st,
  combine: (st, levels, res, t0, g) => combineX(st, layoutOf({ ...DEFAULT_X, ...g } as XParams), levels, res, t0),
};
let lastSol: { sol: XSolve; key: string; stage: Stage } | null = null;
let lastAn: XAnalysis | null = null;
let requested = '';

const solver = new LiveSolver<Geom, XSolve>(
  (u) => {
    if (u.error) {
      results.setError(u.error);
      bottom.setResult(null, null, null);
      view.setStatus(`<span class="err">⚠ ${u.error}</span>`);
      return;
    }
    if (!u.result) return;
    view.setStatus('');
    const key = JSON.stringify(u.params);
    lastSol = { sol: u.result, key, stage: u.stage };
    if (u.result.field) view.setField(u.result.field, key);
    reanalyse();
  },
  () => ({ drag: [1, 2], live: [2, 3], final: X_LEVELS[store.ui.precision] }),
  () => store.interacting,
  () => true,
  MODEL,
);
solver.busyChanged = (busy, stage) => {
  results.setBusy(busy ? stage : null);
  document.body.classList.toggle('solving', busy);
};
results.onPrecise = () => solver.refine(geomOf(store.params));

/** the line model with the current signal settings (cheap: no field solve) */
function reanalyse(): void {
  if (!lastSol) return;
  const p = store.params;
  const { sol, key, stage } = lastSol;
  try {
    lastAn = analyse(sol.C, sol.Cv, sol.layout, p);
  } catch (e) {
    results.setError(String((e as Error).message ?? e));
    return;
  }
  results.setResult(sol, lastAn, key, stage);
  bottom.setResult(sol, lastAn, p);
  if (key === geomKey(p)) {
    const prev = book.active?.result;
    const rk = xtalkKey(p);
    if (stage === 'final' || !prev || prev.key !== rk || !prev.precise) book.updateActive({ result: xtalkSummary(sol, lastAn.fig, rk, stage === 'final') });
    tabs.render();
  }
}

let raf = 0;
function request(): void {
  const g = geomOf(store.params);
  const k = JSON.stringify(g);
  if (k !== requested || !lastSol || (lastSol.key === k && lastSol.stage !== 'final' && !document.body.classList.contains('solving'))) {
    requested = k;
    solver.request(g);
  }
  // signal changes only need the line model: coalesce them per frame
  if (lastSol?.key === k) {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(reanalyse);
  }
}

controls.onHighlight = (d) => view.setHighlight(d);
controls.onRelease = () => {
  view.settle();
  requested = '';
  request();
};
view.onDragEnd = () => {
  requested = '';
  request();
};

// ------------------------------------------------------------------ header
const levelSeg = segmented<XUI['level']>(
  [
    { value: 'simple', label: tl('Einfach'), title: tl('Nur das Wesentliche: Anordnung, Länge, Anstiegszeit, NEXT und FEXT') },
    { value: 'expert', label: tl('Experte'), title: tl('Alle Einstellungen: Ätzung, Abschlüsse, Signalhub, Präzision, Sweeps, Matrizen') },
  ],
  () => store.ui.level,
  (v) => {
    if (v === store.ui.level) return;
    const patch: Partial<XUI> = { level: v };
    if (v === 'simple') {
      if (store.ui.view === 'potential') patch.view = 'emag';
    }
    store.setUI(patch);
  },
  'level-seg',
);
const unitSeg = segmented<LengthUnit>(
  [
    { value: 'mm', label: 'mm' },
    { value: 'um', label: 'µm' },
    { value: 'mil', label: 'mil' },
  ],
  () => store.ui.unit,
  (v) => store.setUI({ unit: v }),
);
const precSeg = segmented<XPrecision>(
  [
    { value: 'standard', label: 'Standard', title: tl('Netzstufen 3+4') },
    { value: 'high', label: tl('Hoch'), title: tl('Netzstufen 4+5') },
    { value: 'max', label: tl('Maximal'), title: tl('Netzstufen 5+6') },
  ],
  () => store.ui.precision,
  (v) => {
    store.setUI({ precision: v });
    solver.refine(geomOf(store.params));
  },
);
const exportMenu = el('div', { class: 'menu hidden' }, [
  el('button', { type: 'button', onclick: () => openProject() }, [icon('download'), tl('Profile & Export (PDF, CSV, Projekt) …')]),
  el('button', { type: 'button', onclick: () => exportJSON() }, [icon('download'), tl('Parameter & Ergebnis (JSON)')]),
  el('button', { type: 'button', onclick: () => importJSON() }, [icon('upload'), tl('Parameter ins Profil laden (JSON)')]),
  el('button', { type: 'button', onclick: () => download(tl('crosstalk-querschnitt.png'), dataURLtoBlob(view.exportPNG())) }, [icon('image'), tl('Querschnitt als PNG')]),
  el('button', { type: 'button', onclick: () => copySummary() }, [icon('copy'), tl('Zusammenfassung kopieren')]),
  el('div', { class: 'menu-sep', role: 'separator' }),
  el('button', {
    type: 'button',
    onclick: () => {
      store.reset();
      toast(tl('Profil auf Standardwerte zurückgesetzt – Strg+Z macht es rückgängig'));
    },
  }, [icon('reset'), tl('Profil zurücksetzen')]),
  el('button', { type: 'button', onclick: () => startNewProject() }, [icon('reset'), tl('Neues Projekt (alles zurücksetzen) …')]),
]);
const exportBtn = el('button', { type: 'button', class: 'btn ghost', title: tl('Export, Import und Zurücksetzen') }, [icon('download'), el('span', { class: 'btn-label' }, ['Export'])]);
exportBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  exportMenu.classList.toggle('hidden');
});
document.addEventListener('click', () => exportMenu.classList.add('hidden'));
const undoBtn = el('button', { type: 'button', class: 'btn icon-only', title: tl('Rückgängig (Strg+Z)'), onclick: () => store.undo() }, [icon('undo')]) as HTMLButtonElement;
const redoBtn = el('button', { type: 'button', class: 'btn icon-only', title: tl('Wiederholen (Strg+Y)'), onclick: () => store.redo() }, [icon('redo')]) as HTMLButtonElement;
const header = el('header', { class: 'app-header' }, [
  el('div', { class: 'brand' }, [
    el('div', { class: 'logo', html: `<svg viewBox="0 0 32 32"><path d="M3 24h26" class="g"/><path d="M4 20l1.5-6h6l1.5 6z" class="c"/><path d="M19 20l1.5-6h6l1.5 6z" class="v"/><path d="M8 11C11 5 21 5 24 11" class="w"/></svg>` }),
    el('div', {}, [el('div', { class: 'brand-name' }, ['Impedance Studio']), el('div', { class: 'brand-sub' }, [tl('Übersprechen zwischen Leitungen')])]),
    suiteNav('xtalk'),
    levelSeg.root,
  ]),
  el('div', { class: 'header-tools' }, [
    undoBtn,
    redoBtn,
    el('div', { class: 'hgroup' }, [el('span', { class: 'hlabel' }, [tl('Einheit')]), unitSeg.root]),
    el('div', { class: 'hgroup adv' }, [el('span', { class: 'hlabel' }, [tl('Präzision')]), precSeg.root]),
    el('button', { type: 'button', class: 'btn ghost', title: tl('Link mit allen Parametern kopieren'), onclick: () => share() }, [icon('share'), el('span', { class: 'btn-label' }, [tl('Teilen')])]),
    el('div', { class: 'menu-wrap' }, [exportBtn, exportMenu]),
  ]),
]);

// ------------------------------------------------------------------ view toolbar
const viewSeg = segmented<XView>(
  [
    { value: 'geometry', label: tl('Geometrie') },
    { value: 'emag', label: '|E|', title: tl('Elektrische Feldstärke') },
    { value: 'potential', label: 'Potential', cls: 'adv' },
  ],
  () => store.ui.view,
  (v) => store.setUI({ view: v }),
);
const modeSel = el('select', { class: 'mode-select', title: tl('Welche Leitungen auf 1 V liegen (die anderen auf 0 V)') }) as HTMLSelectElement;
modeSel.addEventListener('change', () => store.setUI({ mode: Number(modeSel.value) }));
const cmapSel = el('select', { title: tl('Farbskala') }) as HTMLSelectElement;
for (const c of ['inferno', 'magma', 'plasma', 'viridis', 'turbo'] as Colormap[]) cmapSel.append(el('option', { value: c }, [c]));
cmapSel.addEventListener('change', () => store.setUI({ colormap: cmapSel.value as Colormap }));
const tLines = toggle(tl('Feldlinien'), () => store.ui.showLines, (v) => store.setUI({ showLines: v }), tl('Feldlinien der aktiven Leitungen; farbig: Linien, die auf einer passiven Leitung enden (Koppelkapazität)'));
const tLog = toggle('log', () => store.ui.logScale, (v) => store.setUI({ logScale: v }), tl('Logarithmische Farbskala'));
const dispPanel = el('div', { class: 'menu disp hidden' }, [el('div', { class: 'disp-row' }, [el('span', {}, [tl('Farbskala')]), cmapSel]), tLog.root]);
dispPanel.addEventListener('click', (e) => e.stopPropagation());
const dispBtn = el('button', { type: 'button', class: 'btn ghost', title: tl('Darstellungsoptionen') }, [icon('sliders'), el('span', { class: 'btn-text' }, [tl('Darstellung')])]);
dispBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  dispPanel.classList.toggle('hidden');
});
document.addEventListener('click', () => dispPanel.classList.add('hidden'));
const fitBtn = el('button', { type: 'button', class: 'btn icon-only on', title: tl('Auto-Zoom: Ansicht folgt der Geometrie (F / Doppelklick)'), onclick: () => view.fit() }, [icon('fit')]);
view.onAutoFitChange = (on) => fitBtn.classList.toggle('on', on);
const viewTitle = el('div', { class: 'view-title' });
const viewToolbar = el('div', { class: 'view-toolbar' }, [
  viewSeg.root,
  modeSel,
  el('div', { class: 'tb-group' }, [tLines.root]),
  el('div', { class: 'tb-spacer' }),
  el('div', { class: 'menu-wrap adv' }, [dispBtn, dispPanel]),
  fitBtn,
]);
view.root.append(viewTitle);

// ------------------------------------------------------------------ layout
const splitter = el('div', { class: 'splitter', title: tl('Ziehen zum Anpassen · Doppelklick: ein-/ausklappen') });
const setBottomHeight = (h: number) => {
  const clamped = Math.max(44, Math.min(window.innerHeight * 0.7, h));
  bottom.root.style.height = clamped + 'px';
  bottom.root.classList.toggle('collapsed', clamped <= 46);
  localStorage.setItem('xtalk-bottom-h', String(clamped));
};
setBottomHeight(Number(localStorage.getItem('xtalk-bottom-h')) || Math.round(Math.min(330, Math.max(230, window.innerHeight * 0.32))));
splitter.addEventListener('pointerdown', (e) => {
  splitter.setPointerCapture(e.pointerId);
  const y0 = e.clientY, h0 = bottom.root.getBoundingClientRect().height;
  const move = (ev: PointerEvent) => setBottomHeight(h0 - (ev.clientY - y0));
  const up = () => {
    splitter.removeEventListener('pointermove', move);
    splitter.removeEventListener('pointerup', up);
  };
  splitter.addEventListener('pointermove', move);
  splitter.addEventListener('pointerup', up);
});
let lastOpenH = 330;
splitter.addEventListener('dblclick', () => {
  const h = bottom.root.getBoundingClientRect().height;
  if (h > 46) {
    lastOpenH = h;
    setBottomHeight(44);
  } else setBottomHeight(lastOpenH);
});

// ------------------------------------------------------------------ profile tabs
const tabs = new ProfileTabs(
  {
    items: () =>
      book.items.map((x) => {
        const eff = x.id === book.activeId ? { params: store.params, error: undefined } : xtalkEffective(x, store.stack);
        const r = x.result && x.result.key === xtalkKey(eff.params) ? x.result : undefined;
        const lim = x.id === book.activeId ? store.ui.limit : x.limit;
        const metric = x.id === book.activeId ? store.ui.metric : x.metric;
        const m = r ? metricOf(r, metric) : undefined;
        const ratio = m !== undefined ? m / (lim / 100) : null;
        const name = xtalkName(x, store.stack);
        return {
          id: x.id,
          label: name,
          sub: r ? `NEXT ${pct(r.next)} % · FEXT ${pct(r.fext)} %` : '–',
          status: ratio === null ? '' : ratio <= 0.8 ? 'ok' : ratio <= 1 ? 'warn' : 'bad',
          title: tl`${name}${x.link ? tl` – verknüpft mit ${linkLabel(store.stack, x.link)}${x.overrides.length ? tl(', lokal überschrieben') : ''}` : ''}${eff.error ? ` – ${eff.error}` : ''}${
            m !== undefined ? tl` – ${METRIC_SHORT[metric]} ${pct(m)} % bei Grenzwert ${fmt(lim, 3)} %` : tl(' – noch kein Ergebnis (wird beim Öffnen oder im Bericht berechnet)')
          }\nDoppelklick: umbenennen`,
        };
      }),
    active: () => book.activeId,
    select: (id) => {
      book.setActive(id);
      loadProfile(book.active!);
    },
    add: () => {
      cancelSearch();
      const p = newProfile();
      book.add(p);
      store.bindHistory(p.id);
      tabs.render();
      toast(tl('Neues Profil als Kopie angelegt'));
    },
    duplicate: (id) => {
      const src = book.items.find((x) => x.id === id);
      if (!src) return;
      const p: XtalkProfile = { ...structuredClone(src), id: newId(), name: src.name ? tl`${src.name} (Kopie)` : '', from: undefined };
      book.add(p, id);
      loadProfile(p);
    },
    rename: (id, name) => {
      book.rename(id, name);
      tabs.render();
    },
    remove: (id) => {
      const wasActive = id === book.activeId;
      book.remove(id);
      if (wasActive) loadProfile(book.active!);
      else tabs.render();
    },
    openProject: () => openProject(),
    sources: () => {
      const s = loadStackup();
      return loadProject().traces.map((t) => ({ id: t.id, label: traceName(t, s), sub: tl`${traceIsDiff(t.params) ? 'Diff' : 'Single'} · Ziel ${fmt(traceIsDiff(t.params) ? t.targetDiff : t.target, 4)} Ω` }));
    },
    fromSource: (id) => {
      book.flush();
      if (fromTraceProfile(id, false)) tabs.render();
      else toast(tl('Das Leiterbahn-Profil gibt es nicht mehr'), 'err');
    },
  },
  tl('Crosstalk-Profile'),
  { button: tl('Aus Leiterbahn …'), title: tl('Ein Profil aus einem Leiterbahn-Profil des Projekts machen (Lage, Leiterbreite, Impedanz), oder das schon daraus gemachte öffnen'), head: tl('Leiterbahn-Profil übernehmen') },
);

const resultFits = (x: XtalkProfile, key: string) => key === xtalkKey(xtalkEffective(x, store.stack).params);

function openProject(): void {
  openProjectDialog({
    unit: store.ui.unit,
    flush: () => book.flush(),
    onStored: () => {
      book.syncFromStorage(resultFits);
      tabs.render();
    },
    onImported: () => {
      book.reload();
      store.refreshStack(loadStackup());
      if (book.active) loadProfile(book.active);
      else book.add(newProfile());
      tabs.render();
    },
  });
}

window.addEventListener('storage', (e) => {
  if (e.key === STACK_STORAGE_KEY) store.refreshStack(loadStackup());
  if (e.key === PROJECT_KEY) {
    if (book.syncFromStorage(resultFits)) {
      if (book.active) loadProfile(book.active);
      else book.add(newProfile());
    }
    tabs.render();
  }
});

// ------------------------------------------------------------------ next questions
const next = new NextSteps(
  [
    {
      glyph: 'channel',
      q: () => tl('Was kostet das Übersprechen im Kanal?'),
      tool: tl('Kanal'),
      sub: tl('Augendiagramm mit Aggressor'),
      href: () => handoffHref('channel', 'xtalk', book.activeId),
    },
    { glyph: 'trace', q: () => tl('Welche Impedanz hat die Leitung?'), tool: tl('Leiterbahn'), sub: tl('Z₀, Zdiff, Breite'), href: () => './index.html' },
    { glyph: 'report', q: () => tl('Brauchst du das Ergebnis schriftlich?'), tool: tl('Bericht'), sub: tl('PDF, CSV, Projektdatei'), run: () => openProject() },
  ],
  tl('Ein Klick öffnet das passende Werkzeug mit diesem Profil.'),
  () => book.flush(),
);

const center = el('main', { class: 'center' }, [tabs.root, el('div', { class: 'view-card' }, [viewToolbar, view.root]), splitter, bottom.root]);
const app = el('div', { class: 'app xt-app' }, [
  header,
  el('div', { class: 'layout' }, [el('aside', { class: 'left' }, [controls.root]), center, el('aside', { class: 'right' }, [results.root, next.root])]),
]);
document.getElementById('app')!.replaceWith(app);
sitePage(app, tl('Impedance Studio – Übersprechen (Crosstalk)'));

// ------------------------------------------------------------------ syncing
function syncToolbar(): void {
  const ui = store.ui;
  undoBtn.disabled = !store.canUndo;
  redoBtn.disabled = !store.canRedo;
  document.body.classList.toggle('simple', !expert());
  levelSeg.sync();
  viewSeg.sync();
  unitSeg.sync();
  precSeg.sync();
  tLines.sync();
  tLog.sync();
  cmapSel.value = ui.colormap;
  const fieldView = ui.view !== 'geometry';
  viewToolbar.classList.toggle('geometry', !fieldView);
  const modes = fieldModes(layoutOf(store.params)).map((m) => m.name);
  const shown = expert() ? modes : modes.slice(0, 2);
  const sig = shown.join('|');
  if (modeSel.dataset.sig !== sig) {
    modeSel.dataset.sig = sig;
    modeSel.replaceChildren(...shown.map((n, i) => el('option', { value: String(i) }, [n])));
  }
  if (ui.mode >= shown.length) store.ui.mode = 0;
  modeSel.value = String(store.ui.mode);
  modeSel.style.display = fieldView ? '' : 'none';
  const p = store.params;
  const v = victimOf(p);
  const kind = (d: boolean) => (d ? tl('Paar') : 'Single');
  viewTitle.innerHTML = `<b>${X_TOPO_LABEL[p.topology]}</b> · Aggressor ${kind(p.diff)} → Victim ${kind(v.diff)}${p.both && p.topology !== 'broadside' ? tl(' · beidseitig') : ''}${
    p.guard && p.topology !== 'broadside' ? tl(' · mit Guard') : ''
  }`;
}

store.subscribe(({ params, ui }) => {
  if (params) book.updateActive(store.state);
  if (ui) {
    const a = book.active;
    if (a && (a.limit !== store.ui.limit || a.metric !== store.ui.metric)) book.updateActive({ limit: store.ui.limit, metric: store.ui.metric });
  }
  if (params) {
    view.setParams(store.params);
    controls.sync();
    syncToolbar();
    request();
    results.sync();
    bottom.sync();
  }
  if (ui) {
    controls.sync();
    results.sync();
    bottom.sync();
    syncToolbar();
    view.uiChanged();
  }
  tabs.render();
  next.sync();
});

document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  const inField = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  if (document.querySelector('.modal-overlay')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    if (inField && tag !== 'SELECT' && (e.target as HTMLInputElement).type === 'text') return;
    e.preventDefault();
    store.undo();
  } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
    if (inField && (e.target as HTMLInputElement).type === 'text') return;
    e.preventDefault();
    store.redo();
  } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    solver.refine(geomOf(store.params));
  } else if (!inField && e.key === 'f') view.fit();
});

// ------------------------------------------------------------------ actions
function share(): void {
  const url = store.shareURL();
  navigator.clipboard?.writeText(url).then(
    () => toast(tl('Link in die Zwischenablage kopiert')),
    () => prompt(tl('Link kopieren:'), url),
  );
}

function summaryText(): string {
  const p = store.params;
  const v = victimOf(p);
  const lines = [tl`Impedance Studio – Crosstalk, ${X_TOPO_LABEL[p.topology]}: Aggressor ${p.diff ? tl('Paar') : 'Single'} → Victim ${v.diff ? tl('Paar') : 'Single'}`];
  const a = book.active;
  if (a) {
    const li = store.linkInfo();
    const where = li && !('error' in li) ? (li.idx2 !== undefined ? tl`, Aggressor auf ${store.stack.cu[li.idx].name}, Victim auf ${store.stack.cu[li.idx2].name}` : tl`, Lage ${store.stack.cu[li.idx].name}`) : '';
    const layer = where ? tl`${where} aus dem Lagenaufbau${store.overrides.length ? tl` (lokal: ${store.overrides.map((k) => LINK_LABEL[k]).join(', ')})` : ''}` : '';
    lines.push(tl`Profil ${xtalkName(a, store.stack)}${layer}`);
  }
  const arr = p.topology === 'broadside' ? `Hₛ = ${fmt(p.hs, 4)} mm, X = ${fmt(p.offset, 4)} mm` : `D = ${fmt(p.gap, 4)} mm${p.both ? tl(', Aggressor beidseitig') : ''}${p.guard ? `, Guard W_G = ${fmt(p.wg, 4)} mm` : ''}`;
  lines.push(tl`Anordnung: ${arr}`);
  const term = { matched: tl('angepasst'), series: tl('Serienabschluss (ferne Enden offen)'), custom: tl`eigene (R_Q ${fmt(p.rSrc, 4)} Ω, R_L ${fmt(p.rLoad, 4)} Ω, R_NE ${fmt(p.rNear, 4)} Ω, R_FE ${fmt(p.rFar, 4)} Ω)` }[p.term];
  lines.push(tl`ℓ = ${fmt(p.len, 4)} mm, t_r = ${fmt(p.rise, 4)} ps, Abschluss ${term}, Signalhub ${fmt(p.swing, 4)} mV`);
  const f = lastAn?.fig;
  if (f && lastSol?.key === geomKey(p)) {
    lines.push(`NEXT = ${pct(f.nextSigned)} % (${fmt(f.next * p.swing, 4)} mV), FEXT = ${pct(f.fextSigned)} % (${fmt(f.fext * p.swing, 4)} mV)`);
    lines.push(`Z Aggressor = ${fmt(f.zA, 5)} Ω, Z Victim = ${fmt(f.zV, 5)} Ω, t_d = ${fmt(f.td, 4)} ps, Kb = ${pct(f.coupling.kb)} %, Lsat = ${fmt(f.lsat, 4)} mm`);
    lines.push(tl`Grenzwert ${METRIC_SHORT[store.ui.metric]} ≤ ${fmt(store.ui.limit, 3)} %: ${metricOf(f, store.ui.metric) <= store.ui.limit / 100 ? tl('eingehalten') : tl('überschritten')}`);
  }
  lines.push(tl('Parameter (mm): ') + JSON.stringify(p));
  lines.push(store.shareURL());
  return lines.join('\n');
}

function copySummary(): void {
  navigator.clipboard?.writeText(summaryText()).then(() => toast(tl('Zusammenfassung kopiert')));
}

function exportJSON(): void {
  const f = lastAn?.fig;
  const out = {
    app: 'Impedance Studio',
    tool: 'crosstalk',
    version: 1,
    units: tl('mm, ps, mV, Ω; Übersprechen als Anteil des Aggressor-Sprungs'),
    params: store.params,
    result:
      f && lastSol && lastSol.key === geomKey(store.params)
        ? {
            next: f.nextSigned,
            fext: f.fextSigned,
            nextMv: f.nextSigned * store.params.swing,
            fextMv: f.fextSigned * store.params.swing,
            nextAtPs: f.nextAt,
            fextAtPs: f.fextAt,
            zA: f.zA,
            zV: f.zV,
            td: f.td,
            lsat: f.lsat,
            kb: f.coupling.kb,
            kfPsPerMm: f.coupling.kf,
            C_F_per_m: lastSol.sol.C,
            L_H_per_m: Array.from(lastAn!.modal.L),
            relErr: lastSol.sol.relErr,
            levels: lastSol.sol.levels,
          }
        : null,
  };
  download('crosstalk.json', JSON.stringify(out, null, 2), 'application/json');
}

function importJSON(): void {
  const inp = el('input', { type: 'file', accept: '.json,application/json' }) as HTMLInputElement;
  inp.addEventListener('change', async () => {
    const f = inp.files?.[0];
    if (!f) return;
    try {
      const text = await f.text();
      if (JSON.parse(text)?.kind === 'project') {
        toast(tl('Das ist eine Projektdatei – sie wird unter „Profile & Export“ geladen'), 'err');
        return;
      }
      store.importJSON(text);
      toast(tl('Parameter geladen'));
    } catch {
      toast(tl('Datei konnte nicht gelesen werden'), 'err');
    }
  });
  inp.click();
}

function dataURLtoBlob(url: string): Blob {
  const [head, b64] = url.split(',');
  const mime = head.match(/:(.*?);/)![1];
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

// ------------------------------------------------------------------ start
tabs.render();
syncToolbar();
view.setParams(store.params);
view.uiChanged();
results.sync();
bottom.sync();
request();
