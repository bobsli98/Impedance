import './styles.css';
import { Store, PRECISION_LEVELS, type ViewMode, type Colormap, type Precision, type Level, type UIState } from './app/store';
import { LiveSolver, BatchRunner, type Stage } from './app/solverClient';
import { ControlsPanel } from './ui/controls';
import { ResultsPanel } from './ui/results';
import { CrossSectionView } from './ui/view';
import { BottomPanel } from './ui/bottom';
import { el, icon, segmented, toggle, toast, download } from './ui/dom';
import { DEFAULT_PARAMS, topologyDefaults } from './app/defaults';
import { TOPOLOGY_LABEL } from './app/paramDefs';
import { isDiff, hasCpw } from './core/structure';
import { fmt, type LengthUnit } from './app/units';
import type { ComputeResult } from './core/compute';
import { suiteNav } from './suite/nav';
import { ProfileBook } from './suite/profiles';
import { ProfileTabs, devStatus } from './suite/profileTabs';
import { newId, traceName, traceKey, deviation, traceIsDiff, PROJECT_KEY, LINK_LABEL, linkLabel, type TraceProfile } from './suite/project';
import { traceSummary } from './suite/summaries';
import { openProjectDialog } from './suite/exportDialog';
import { startNewProject } from './suite/newProject';
import { NextSteps } from './ui/nextSteps';
import { handoffHref } from './suite/handoff';
import { traceEffective } from './suite/reportData';
import { loadStackup, STACK_STORAGE_KEY } from './suite/stackup';
import { sanitize } from './app/paramDefs';
import { tl } from './i18n';
import { sitePage } from './suite/site';

const store = new Store();
store.onNotice = (m) => toast(m);

// ------------------------------------------------------------------ profiles
let cancelTarget = (): void => {};
const book = new ProfileBook('traces');
// a copy of what is shown, its result included (checked against its key on use)
const newProfile = (): TraceProfile => ({
  id: newId(),
  name: '',
  ...store.state,
  target: store.ui.target,
  targetDiff: store.ui.targetDiff,
  result: book.active?.result ? { ...book.active.result } : undefined,
});
function loadProfile(p: TraceProfile): void {
  // a target search still running belongs to the profile shown so far
  cancelTarget();
  store.loadState(p, p.id);
  store.setUI({ target: p.target, targetDiff: p.targetDiff });
}
{
  const a = book.active;
  if (!a) {
    // a topic page (microstrip.html, stripline.html, …) starts a first visit in its topology
    const [topo, mode] = (document.querySelector<HTMLMetaElement>('meta[name="tool-preset"]')?.content ?? '').split(':');
    if (!store.loadedFromHash && topo in TOPOLOGY_LABEL) {
      const t = topo as keyof typeof TOPOLOGY_LABEL, diff = mode === 'diff';
      store.setParams({ topology: t, diff, ...topologyDefaults(t, diff) }, { history: false });
    }
    const p = newProfile();
    book.add(p);
    store.bindHistory(p.id);
  } else {
    const stored = { ...DEFAULT_PARAMS, ...a.params };
    sanitize(stored);
    if (store.loadedFromHash && JSON.stringify(stored) !== JSON.stringify(store.params)) {
      // a shared link opens as a profile of its own
      const p = newProfile();
      book.add(p);
      store.bindHistory(p.id);
      setTimeout(() => toast(tl('Geteilter Link als neues Profil geöffnet')), 400);
    } else loadProfile(a);
  }
}
const targetBatch = new BatchRunner();
const expert = () => store.ui.level === 'expert';
// simple mode only offers |E| and geometry and always shows the odd mode
if (!expert() && (store.ui.view === 'potential' || store.ui.view === 'energy')) store.ui.view = 'emag';

const view = new CrossSectionView(store);
const controls = new ControlsPanel(store);
const results = new ResultsPanel(store, targetBatch);
cancelTarget = () => results.cancelTarget();
const bottom = new BottomPanel(store);
let lastResult: ComputeResult | null = null;
let lastStage: Stage | null = null;

const solver = new LiveSolver(
  (u) => {
    if (u.error) {
      results.setError(u.error);
      view.setStatus(`<span class="err">⚠ ${u.error}</span>`);
      return;
    }
    if (!u.result) return;
    lastResult = u.result;
    lastStage = u.stage;
    if (JSON.stringify(u.params) === JSON.stringify(store.params)) {
      const prev = book.active?.result;
      const key = traceKey(u.params);
      // a hatched plane still being computed: the profile keeps its last value
      const settled = !u.result.hatchPending && !u.result.hatch?.approx;
      if (settled && (u.stage === 'final' || !prev || prev.key !== key || !prev.precise)) book.updateActive({ result: traceSummary(u.result, key, u.stage === 'final') });
      tabs.render();
    }
    results.setResult(u.result, u.params, u.stage);
    if (u.result.field) view.setField(u.result.field, u.params, u.result.hatchField, !!(u.result.hatchPending || u.result.hatch?.approx));
  },
  () => ({ drag: [1, 2], live: [2, 3], final: PRECISION_LEVELS[store.ui.precision] }),
  () => store.interacting,
  // simple mode has no precise button: it always refines automatically
  () => store.ui.autoPrecise || !expert(),
);
results.onPrecise = () => solver.refine(store.params);
solver.busyChanged = (busy, stage) => {
  results.setBusy(busy, stage);
  document.body.classList.toggle('solving', busy);
};

controls.onHighlight = (d) => view.setHighlight(d);
controls.onRelease = () => {
  view.settle();
  solver.request(store.params);
};
view.onDragEnd = () => solver.request(store.params);

// ------------------------------------------------------------------ header
const levelSeg = segmented<Level>(
  [
    { value: 'simple', label: tl('Einfach'), title: tl('Nur das Wesentliche: Leiter, Dielektrikum, Ergebnis') },
    { value: 'expert', label: tl('Experte'), title: tl('Alle Einstellungen: Ätzung, Lötstopplack-Dicken, Präzision, Sweeps, Toleranzanalyse, Formelvergleich') },
  ],
  () => store.ui.level,
  (v) => setLevel(v),
  'level-seg',
);
function setLevel(v: Level): void {
  if (v === store.ui.level) return;
  const patch: Partial<UIState> = { level: v };
  if (v === 'simple') {
    if (store.ui.view === 'potential' || store.ui.view === 'energy') patch.view = 'emag';
    patch.mode = 0;
  }
  store.setUI(patch);
  if (v === 'simple') solver.refine(store.params);
}
const unitSeg = segmented<LengthUnit>(
  [
    { value: 'mm', label: 'mm' },
    { value: 'um', label: 'µm' },
    { value: 'mil', label: 'mil' },
  ],
  () => store.ui.unit,
  (v) => store.setUI({ unit: v }),
);
const precSeg = segmented<Precision>(
  [
    { value: 'standard', label: 'Standard', title: tl('Netzstufen 3+4, ca. 0,01 %') },
    { value: 'high', label: tl('Hoch'), title: tl('Netzstufen 4+5, ca. 0,005 %') },
    { value: 'max', label: tl('Maximal'), title: tl('Netzstufen 5+6, ca. 0,001 %') },
  ],
  () => store.ui.precision,
  (v) => {
    store.setUI({ precision: v });
    // re-run only if a precise result is (or should be) shown
    if (store.ui.autoPrecise || lastStage === 'final') solver.refine(store.params);
  },
);

const exportMenu = el('div', { class: 'menu hidden' }, [
  el('button', { type: 'button', onclick: () => openProject() }, [icon('download'), tl('Profile & Export (PDF, CSV, Projekt) …')]),
  el('button', { type: 'button', onclick: () => exportJSON() }, [icon('download'), tl('Parameter & Ergebnis (JSON)')]),
  el('button', { type: 'button', onclick: () => importJSON() }, [icon('upload'), tl('Parameter ins Profil laden (JSON)')]),
  el('button', { type: 'button', onclick: () => download(tl('querschnitt.png'), dataURLtoBlob(view.exportPNG())) }, [icon('image'), tl('Querschnitt als PNG')]),
  el('button', { type: 'button', onclick: () => copySummary() }, [icon('copy'), tl('Zusammenfassung kopieren')]),
  el('div', { class: 'menu-sep', role: 'separator' }),
  el('button', {
    type: 'button',
    onclick: () => {
      store.unlink();
      store.setParams({ ...DEFAULT_PARAMS });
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
    el('div', { class: 'logo', html: `<svg viewBox="0 0 32 32"><path d="M3 24h26" class="g"/><path d="M10 20l2-7h8l2 7z" class="c"/><path d="M4 9c4 0 4-4 8-4s4 4 8 4 4-4 8-4" class="w"/></svg>` }),
    el('div', {}, [el('div', { class: 'brand-name' }, ['Impedance Studio']), el('div', { class: 'brand-sub' }, [tl('2D-Feldlöser für Leiterbahnen')])]),
    suiteNav('trace'),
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
const viewSeg = segmented<ViewMode>(
  [
    { value: 'geometry', label: tl('Geometrie') },
    { value: 'emag', label: '|E|', title: tl('Elektrische Feldstärke') },
    { value: 'potential', label: 'Potential', cls: 'adv' },
    { value: 'energy', label: tl('Energie'), title: tl('Elektrische Energiedichte εr|E|²'), cls: 'adv' },
  ],
  () => store.ui.view,
  (v) => store.setUI({ view: v }),
);
const modeSel = el('select', { class: 'mode-select', title: tl('Anregung') }) as HTMLSelectElement;
modeSel.addEventListener('change', () => store.setUI({ mode: Number(modeSel.value) }));
const cmapSel = el('select', { title: tl('Farbskala') }) as HTMLSelectElement;
for (const c of ['inferno', 'magma', 'plasma', 'viridis', 'turbo'] as Colormap[]) cmapSel.append(el('option', { value: c }, [c]));
cmapSel.addEventListener('change', () => store.setUI({ colormap: cmapSel.value as Colormap }));
const tLines = toggle(tl('Feldlinien'), () => store.ui.showLines, (v) => store.setUI({ showLines: v }));
const tAnim = toggle('Animation', () => store.ui.animate, (v) => store.setUI({ animate: v }));
const tCont = toggle(tl('Äquipotential'), () => store.ui.showContours, (v) => store.setUI({ showContours: v }));
const tMesh = toggle(tl('Rechennetz'), () => store.ui.showMesh, (v) => store.setUI({ showMesh: v }));
const tDims = toggle(tl('Maße'), () => store.ui.showDims, (v) => store.setUI({ showDims: v }));
const tLog = toggle('log', () => store.ui.logScale, (v) => store.setUI({ logScale: v }), tl('Logarithmische Farbskala'));
const densSel = el('select', { title: tl('Feldliniendichte') }) as HTMLSelectElement;
for (const [l, v] of [[tl('dünn'), 0.6], ['normal', 1], [tl('dicht'), 1.7], [tl('sehr dicht'), 2.6]] as [string, number][]) densSel.append(el('option', { value: String(v) }, [l]));
densSel.addEventListener('change', () => store.setUI({ lineDensity: Number(densSel.value) }));
const fitBtn = el('button', { type: 'button', class: 'btn icon-only on', title: tl('Auto-Zoom: Ansicht folgt der Geometrie (F / Doppelklick). Zoomen oder Verschieben schaltet ihn ab.'), onclick: () => view.fit() }, [icon('fit')]);
view.onAutoFitChange = (on) => fitBtn.classList.toggle('on', on);
const lensSel = el('select', { title: tl('Vergrößerte Ansicht der Leiterflanke') }) as HTMLSelectElement;
for (const [l, v] of [[tl('automatisch'), 'auto'], [tl('immer'), 'on'], [tl('aus'), 'off']]) lensSel.append(el('option', { value: v }, [l]));
lensSel.addEventListener('change', () => store.setUI({ lens: lensSel.value as 'auto' | 'on' | 'off' }));
const viewTitle = el('div', { class: 'view-title' });
const dispPanel = el('div', { class: 'menu disp hidden' }, [
  el('div', { class: 'disp-row' }, [el('span', {}, [tl('Farbskala')]), cmapSel]),
  el('div', { class: 'disp-row' }, [el('span', {}, [tl('Feldliniendichte')]), densSel]),
  el('div', { class: 'disp-row' }, [el('span', {}, [tl('Detail-Lupe')]), lensSel]),
  tCont.root,
  tLog.root,
  tAnim.root,
  tMesh.root,
  tDims.root,
]);
dispPanel.addEventListener('click', (e) => e.stopPropagation());
const dispBtn = el('button', { type: 'button', class: 'btn ghost', title: tl('Darstellungsoptionen') }, [icon('sliders'), el('span', { class: 'btn-text' }, [tl('Darstellung')])]);
dispBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  dispPanel.classList.toggle('hidden');
});
document.addEventListener('click', () => dispPanel.classList.add('hidden'));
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
const splitter = el('div', { class: 'splitter adv', title: tl('Ziehen zum Anpassen · Doppelklick: ein-/ausklappen') });
const setBottomHeight = (h: number) => {
  const clamped = Math.max(44, Math.min(window.innerHeight * 0.7, h));
  bottom.root.style.height = clamped + 'px';
  bottom.root.classList.toggle('collapsed', clamped <= 46);
  localStorage.setItem('impedance-bottom-h', String(clamped));
};
// default: about a third of the window, so the cross-section keeps the larger share
setBottomHeight(Number(localStorage.getItem('impedance-bottom-h')) || Math.round(Math.min(330, Math.max(230, window.innerHeight * 0.3))));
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
bottom.root.classList.add('adv');
// ------------------------------------------------------------------ profile tabs
const tabs = new ProfileTabs(
  {
    items: () =>
      book.items.map((p) => {
        const diff = traceIsDiff(p.params);
        const eff = p.id === book.activeId ? { params: store.params, error: undefined } : traceEffective(p, store.stack);
        // a result computed before the stackup changed is not shown
        const r = p.result && p.result.key === traceKey(eff.params) ? p.result : undefined;
        const z = r ? (diff ? r.zdiff : r.z0) : undefined;
        const target = diff ? p.targetDiff : p.target;
        const dev = store.ui.targetOn ? deviation(z, target) : null;
        const name = traceName(p, store.stack);
        return {
          id: p.id,
          label: name,
          sub: z !== undefined ? `${fmt(z, 4)} Ω${dev !== null ? ` · ${dev >= 0 ? '+' : ''}${fmt(dev, 2)} %` : ''}` : '–',
          status: devStatus(dev),
          title: tl`${name}${p.link ? tl` – verknüpft mit ${linkLabel(store.stack, p.link)}${p.overrides.length ? tl(', lokal überschrieben') : ''}` : ''}${eff.error ? ` – ${eff.error}` : ''}${
            dev !== null ? tl` – Ziel ${fmt(target, 4)} Ω` : ''
          }${z === undefined ? tl(' – noch kein Ergebnis (wird beim Öffnen oder im Bericht berechnet)') : ''}\nDoppelklick: umbenennen`,
        };
      }),
    active: () => book.activeId,
    select: (id) => {
      book.setActive(id);
      loadProfile(book.active!);
    },
    add: () => {
      cancelTarget();
      const p = newProfile();
      book.add(p);
      store.bindHistory(p.id);
      tabs.render();
      toast(tl('Neues Profil als Kopie angelegt'));
    },
    duplicate: (id) => {
      const src = book.items.find((x) => x.id === id);
      if (!src) return;
      const p: TraceProfile = { ...structuredClone(src), id: newId(), name: src.name ? tl`${src.name} (Kopie)` : '' };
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
  },
  tl('Leiterbahn-Profile'),
);

/** a stored result belongs to the profile's current inputs */
const resultFits = (p: TraceProfile, key: string) => key === traceKey(traceEffective(p, store.stack).params);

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
      else {
        const p = newProfile();
        book.add(p);
      }
      tabs.render();
    },
  });
}

// the shared stackup and the project may change in the via tool (another tab)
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
const pair = () => isDiff(store.params);
const next = new NextSteps(
  [
    {
      glyph: 'xtalk',
      q: () => (pair() ? tl('Wie viel koppelt ins Nachbarpaar?') : tl('Wie viel koppelt in die Nachbarleitung?')),
      tool: 'Crosstalk',
      sub: tl('NEXT, FEXT, Abstand'),
      href: () => handoffHref('xtalk', 'trace', book.activeId),
      // a broadside pair (stacked over two layers) is no aggressor the crosstalk tool can model
      when: () => store.params.topology !== 'broadside',
    },
    {
      glyph: 'via',
      q: () => (pair() ? tl('Was macht das Via-Paar beim Lagenwechsel?') : tl('Was macht das Via beim Lagenwechsel?')),
      tool: 'Via',
      sub: tl('Impedanz, Stub, S-Parameter'),
      href: () => handoffHref('via', 'trace', book.activeId),
    },
    { glyph: 'channel', q: () => tl('Kommt das Signal sauber an?'), tool: tl('Kanal'), sub: tl('TDR, Dämpfung, Auge'), href: () => handoffHref('channel', 'trace', book.activeId) },
    {
      glyph: 'tol',
      q: () => tl('Hält der Wert die Fertigungstoleranzen?'),
      tool: tl('Toleranzanalyse'),
      sub: tl('Streuung von Z'),
      run: () => {
        setLevel('expert');
        store.setUI({ bottomTab: 'tol' });
        if (bottom.root.getBoundingClientRect().height <= 46) setBottomHeight(lastOpenH);
        bottom.startTol();
        requestAnimationFrame(() => bottom.root.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
      },
    },
    { glyph: 'report', q: () => tl('Brauchst du das Ergebnis schriftlich?'), tool: tl('Bericht'), sub: tl('PDF, CSV, Projektdatei'), run: () => openProject() },
  ],
  tl('Ein Klick öffnet das passende Werkzeug mit dieser Leitung.'),
  () => {
    book.updateActive(store.state);
    book.flush();
  },
);

const center = el('main', { class: 'center' }, [
  tabs.root,
  el('div', { class: 'view-card' }, [viewToolbar, view.root]),
  splitter,
  bottom.root,
]);
const app = el('div', { class: 'app' }, [
  header,
  el('div', { class: 'layout' }, [el('aside', { class: 'left' }, [controls.root]), center, el('aside', { class: 'right' }, [results.root, next.root])]),
]);
document.getElementById('app')!.replaceWith(app);
sitePage(app, tl('Impedance Studio – Impedanzrechner für Leiterbahnen'));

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
  [tLines, tAnim, tCont, tMesh, tDims, tLog].forEach((t) => t.sync());
  cmapSel.value = ui.colormap;
  densSel.value = String(ui.lineDensity);
  lensSel.value = ui.lens;
  const fieldView = ui.view !== 'geometry';
  viewToolbar.classList.toggle('geometry', !fieldView);
  const diff = isDiff(store.params);
  modeSel.style.display = diff && fieldView && expert() ? '' : 'none';
  const names = [tl('Differenziell (odd)'), tl('Gleichtakt (even)'), tl('Nur Leiter 1')];
  if (modeSel.options.length !== names.length) {
    modeSel.innerHTML = '';
    names.forEach((n, i) => modeSel.append(el('option', { value: String(i) }, [n])));
  }
  modeSel.value = String(diff ? ui.mode : 0);
  const p = store.params;
  viewTitle.innerHTML = `<b>${TOPOLOGY_LABEL[p.topology]}</b> · ${diff ? tl('differenziell') : 'single-ended'}${
    p.topology === 'stripline' ? (p.symmetric ? tl(' · symmetrisch') : tl(' · asymmetrisch')) : ''
  }${p.topology === 'microstrip' && p.mask ? tl(' · mit Lötstopplack') : ''}${hasCpw(p) ? tl(' · koplanare Masse') : ''}`;
}

store.subscribe(({ params, ui }) => {
  if (params) book.updateActive(store.state);
  if (ui) {
    const a = book.active;
    if (a && (a.target !== store.ui.target || a.targetDiff !== store.ui.targetDiff)) book.updateActive({ target: store.ui.target, targetDiff: store.ui.targetDiff });
  }
  tabs.render();
  next.sync();
  if (params) {
    if (!isDiff(store.params) && store.ui.mode !== 0) store.ui.mode = 0;
    view.setParams(store.params);
    controls.sync();
    results.sync();
    bottom.sync();
    syncToolbar();
    solver.request(store.params);
  }
  if (ui) {
    controls.sync();
    results.sync();
    bottom.sync();
    syncToolbar();
    view.uiChanged();
  }
});

// keyboard shortcuts
document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  const inField = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  // dialogs (layer, stackup, export) have their own keys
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
    solver.refine(store.params);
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
  const r = lastResult?.best;
  const lines = [`Impedance Studio – ${TOPOLOGY_LABEL[p.topology]} (${isDiff(p) ? tl('differenziell') : 'single-ended'})`];
  const a = book.active;
  if (a) {
    const li = store.linkInfo();
    const where = li && !('error' in li) ? (li.idx2 !== undefined ? tl`, Lagen ${store.stack.cu[li.idx].name}/${store.stack.cu[li.idx2].name}` : tl`, Lage ${store.stack.cu[li.idx].name}`) : '';
    const layer = where ? tl`${where} aus dem Lagenaufbau${store.overrides.length ? tl` (lokal: ${store.overrides.map((k) => LINK_LABEL[k]).join(', ')})` : ''}` : '';
    lines.push(tl`Profil ${traceName(a, store.stack)}${layer}`);
  }
  if (r) {
    if (r.nCond === 2) {
      lines.push(`Zdiff = ${fmt(r.zdiff!, 5)} Ω, Zcm = ${fmt(r.zcomm!, 5)} Ω, Zodd = ${fmt(r.zodd!, 5)} Ω, Zeven = ${fmt(r.zeven!, 5)} Ω`);
      lines.push(`εeff,odd = ${fmt(r.eeffOdd!, 5)}, εeff,even = ${fmt(r.eeffEven!, 5)}`);
    } else lines.push(`Z0 = ${fmt(r.z0, 5)} Ω, εeff = ${fmt(r.eeff, 5)}`);
  }
  lines.push(tl('Parameter (mm): ') + JSON.stringify(p));
  lines.push(store.shareURL());
  return lines.join('\n');
}

function copySummary(): void {
  navigator.clipboard?.writeText(summaryText()).then(() => toast(tl('Zusammenfassung kopiert')));
}

function exportJSON(): void {
  const r = lastResult;
  const out = {
    app: 'Impedance Studio',
    version: 1,
    units: 'mm',
    params: store.params,
    result: r ? { ...r.best, relErr: r.relErr, levels: r.levels } : null,
  };
  download(tl('impedanz.json'), JSON.stringify(out, null, 2), 'application/json');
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
solver.request(store.params);
