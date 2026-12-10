import '../styles.css';
import './via.css';
import { ViaStore, VIA_LEVELS, type ViaState, type ViaView, type ViaField, type ViaPrecision, type ViaUI } from './store';
import { ViaLiveSolver, ViaBatch, ViaFieldSolver, type ViaStage } from './client';
import { ViaControls } from './ui/controls';
import { SideView } from './ui/sideview';
import { TopView, cutSlots, currentSlot } from './ui/topview';
import { ViaResults } from './ui/results';
import { ViaBottom } from './ui/bottom';
import { openStackupEditor } from '../suite/stackupEditor';
import { suiteNav } from '../suite/nav';
import { DEFAULT_QUICK, layerZ, loadStackup, sanitizeQuick, STACK_STORAGE_KEY } from '../suite/stackup';
import { newId, viaAutoName, viaKey, deviation, traceName, traceIsDiff, loadProject, PROJECT_KEY, type ViaProfile } from '../suite/project';
import { takeHandoff, viaHandoff, handoffHref } from '../suite/handoff';
import { NextSteps } from '../ui/nextSteps';
import { ProfileBook } from '../suite/profiles';
import { ProfileTabs, devStatus } from '../suite/profileTabs';
import { openProjectDialog } from '../suite/exportDialog';
import { startNewProject } from '../suite/newProject';
import { viaSummary } from '../suite/summaries';
import { viaEffective } from '../suite/reportData';
import { DEFAULT_VIA } from './defaults';
import { sParams, dB } from './line';
import { el, icon, segmented, toggle, toast, download } from '../ui/dom';
import { fmt, type LengthUnit } from '../app/units';
import type { ViaResult } from './types';
import type { Field3D } from './field3d';
import { tl } from '../i18n';
import { sitePage } from '../suite/site';

// opened from the trace page with a trace profile (read before the store looks at the address)
const handed = takeHandoff();
const fromTrace = handed?.from === 'trace' ? handed.id : null;
const store = new ViaStore();

// ------------------------------------------------------------------ profiles
let cancelTarget = (): void => {};
const book = new ProfileBook('vias');
// a copy of what is shown, its result included (checked against its key on use)
const newProfile = (): ViaProfile => ({
  id: newId(),
  name: '',
  ...store.state,
  target: store.ui.target,
  targetDiff: store.ui.targetDiff,
  result: book.active?.result ? { ...book.active.result } : undefined,
});
function loadProfile(p: ViaProfile): void {
  // a target search still running belongs to the profile shown so far
  cancelTarget();
  store.loadState(p, p.id);
  store.setUI({ target: p.target, targetDiff: p.targetDiff });
}
/**
 * Board and via of a state as compared on opening a link. The stackup content
 * of a shared-mode link is left out: the page's own address still carries the
 * stackup of its last visit, which the other tool may have changed since.
 */
function stateKey(st: ViaState, shared = loadStackup()): string {
  const q = sanitizeQuick(st.quick);
  return JSON.stringify([st.mode, st.mode === 'quick' ? q : null, viaEffective({ ...st, quick: q }, shared).params]);
}
/** a profile of this tool made from a trace profile (or the one made from it before) */
function fromTraceProfile(traceId: string, startup: boolean): boolean {
  const handoff = viaHandoff(traceId, loadProject(), loadStackup());
  if (!handoff) return false;
  book.put(handoff.profile);
  loadProfile(handoff.profile);
  const name = traceName(handoff.trace, loadStackup());
  const msg =
    handoff.how === 'update'
      ? tl`Via für „${name}“: Leiterbreite und Impedanz aktualisiert; Bohrung, Pads und Antipad bleiben.`
      : handoff.how === 'same'
        ? tl`Via für „${name}“`
        : handoff.profile.mode === 'shared'
          ? tl`Via für „${name}“: Lage, Leiterbreite und Impedanz übernommen.`
          : tl`Via für „${name}“: Leiterbreite, Impedanz und εr übernommen, auf einer Schnell-Platine. Ist die Leiterbahn mit einer Lage verknüpft, startet das Via im echten Lagenaufbau.`;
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
  } else if (store.loadedFromHash && stateKey(a) !== stateKey(store.state, store.shared)) {
    // a shared link opens as a profile of its own
    const p = newProfile();
    book.add(p);
    store.bindHistory(p.id);
    const ownStack = store.stackMode === 'shared' && JSON.stringify(store.shared) !== JSON.stringify(loadStackup());
    setTimeout(
      () => toast(ownStack ? tl('Geteilter Link als neues Profil geöffnet. Sein Lagenaufbau wird erst gespeichert, wenn du ihn bearbeitest.') : tl('Geteilter Link als neues Profil geöffnet')),
      400,
    );
  } else loadProfile(a);
}
const batch = new ViaBatch();
const expert = () => store.ui.level === 'expert';
const side = new SideView(store);
const top = new TopView(store);
const controls = new ViaControls(store);
const results = new ViaResults(store, batch);
cancelTarget = () => results.cancelTarget();
const bottom = new ViaBottom(store);
const currentKey = () => JSON.stringify([store.stack, store.params]).slice(0, -1);
results.currentKey = currentKey;
let lastResult: ViaResult | null = null;

const solver = new ViaLiveSolver(
  (u) => {
    // ignore results for parameter sets that are no longer current
    if (!u.key.startsWith(currentKey())) return;
    if (u.error) {
      results.setError(u.error);
      side.setResult(null);
      bottom.setResult(null);
      lastResult = null;
      return;
    }
    if (!u.result) return;
    lastResult = u.result;
    // keep a compact result with the profile, for the tabs and the report
    const key = viaKey(store.stack, store.params);
    const prev = book.active?.result;
    if (u.stage === 'final' || !prev || prev.key !== key || !prev.precise) book.updateActive({ result: viaSummary(u.result, store.params, key, u.stage === 'final') });
    tabs.render();
    results.setResult(u.result, u.key, u.stage);
    side.setResult(u.result);
    bottom.setResult(u.result);
    // the field picture follows once the numbers are final
    if (u.stage === 'final') requestField();
  },
  () => ({ drag: [1, 2], live: [1, 2], final: VIA_LEVELS[store.ui.precision] }),
  () => store.interacting,
);
solver.busyChanged = (busy, stage: ViaStage | null) => {
  results.setBusy(busy ? stage : null);
  document.body.classList.toggle('solving', busy);
};
controls.onRelease = () => solver.request(store.stack, store.params);
controls.onEditStack = () => openStackupEditor(store.stack, store.ui.unit, (s) => store.setStack(s));

// ------------------------------------------------------------------ header
const levelSeg = segmented<'simple' | 'expert'>(
  [
    { value: 'simple', label: tl('Einfach'), title: tl('Das Wesentliche: Lagen, Bohrung, Pads, Antipad, Masse-Vias') },
    { value: 'expert', label: tl('Experte'), title: tl('Alle Einstellungen: Präzision, Port-Impedanz, Frequenzen, Ersatzradien') },
  ],
  () => store.ui.level,
  (v) => store.setUI({ level: v, ...(v === 'simple' && store.ui.field === 'potential' ? { field: 'emag' as ViaField } : {}) }),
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
const precSeg = segmented<ViaPrecision>(
  [
    { value: 'standard', label: 'Standard', title: tl('Netzstufen 2+3') },
    { value: 'high', label: tl('Hoch'), title: tl('Netzstufen 3+4') },
    { value: 'max', label: tl('Maximal'), title: tl('Netzstufen 4+5') },
  ],
  () => store.ui.precision,
  (v) => {
    store.setUI({ precision: v });
    solver.refine(store.stack, store.params);
  },
);
const exportMenu = el('div', { class: 'menu hidden' }, [
  el('button', { type: 'button', onclick: () => openProject() }, [icon('download'), tl('Profile & Export (PDF, CSV, Projekt) …')]),
  el('button', { type: 'button', onclick: () => exportJSON() }, [icon('download'), tl('Parameter & Ergebnis (JSON)')]),
  el('button', { type: 'button', onclick: () => importJSON() }, [icon('upload'), tl('Parameter ins Profil laden (JSON)')]),
  el('button', { type: 'button', onclick: () => copySummary() }, [icon('copy'), tl('Zusammenfassung kopieren')]),
  el('div', { class: 'menu-sep', role: 'separator' }),
  el('button', {
    type: 'button',
    onclick: () => {
      store.setQuick({ ...DEFAULT_QUICK }, { ...DEFAULT_VIA }, true);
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
    el('div', { class: 'logo', html: `<svg viewBox="0 0 32 32"><path d="M3 9h9M20 9h9M3 16h9M20 16h9M3 23h9M20 23h9" class="g"/><rect x="14" y="5" width="4" height="22" rx="1" class="v"/></svg>` }),
    el('div', {}, [el('div', { class: 'brand-name' }, ['Impedance Studio']), el('div', { class: 'brand-sub' }, [tl('Vias im Lagenaufbau')])]),
    suiteNav('via'),
    levelSeg.root,
  ]),
  el('div', { class: 'header-tools' }, [
    undoBtn,
    redoBtn,
    el('div', { class: 'hgroup' }, [el('span', { class: 'hlabel' }, [tl('Einheit')]), unitSeg.root]),
    el('div', { class: 'hgroup adv' }, [el('span', { class: 'hlabel' }, [tl('Präzision')]), precSeg.root]),
    el('button', { type: 'button', class: 'btn ghost', title: tl('Link mit allen Parametern und dem Lagenaufbau kopieren'), onclick: () => share() }, [icon('share'), el('span', { class: 'btn-label' }, [tl('Teilen')])]),
    el('div', { class: 'menu-wrap' }, [exportBtn, exportMenu]),
  ]),
]);

// ------------------------------------------------------------------ view
const viewSeg = segmented<ViaView>(
  [
    { value: 'side', label: tl('Seitenansicht'), title: tl('Schnitt längs durch das Via mit Lagenaufbau und Z-Profil') },
    { value: 'top', label: tl('Draufsicht'), title: tl('Horizontaler Schnitt mit Masse-Vias und Antipad') },
  ],
  () => store.ui.view,
  (v) => store.setUI({ view: v }),
);
const fieldSeg = segmented<ViaField>(
  [
    { value: 'geometry', label: tl('Geometrie') },
    { value: 'emag', label: '|E|', title: tl('Elektrische Feldstärke') },
    { value: 'potential', label: 'Potential', cls: 'adv' },
  ],
  () => store.ui.field,
  (v) => store.setUI({ field: v }),
);
// height of the top view: a copper layer or the middle of a dielectric
const cutSel = el('select', { title: tl('Höhe des Schnitts der Draufsicht'), class: 'cut-select' }) as HTMLSelectElement;
cutSel.addEventListener('change', () => store.setUI({ cut: Number(cutSel.value) }));
function syncCutSelect(): void {
  const slots = cutSlots(store.stack, store.params.entry, store.params.exit);
  const cur = currentSlot(store).slot;
  const sig = JSON.stringify(slots.map((x) => x.label));
  if (cutSel.dataset.sig !== sig) {
    cutSel.replaceChildren(...slots.map((x) => el('option', { value: String(x.slot) }, [x.label])));
    cutSel.dataset.sig = sig;
  }
  cutSel.value = String(cur);
}

// ------------------------------------------------------------------ 3D field for the pictures
const fieldKey = () => JSON.stringify([store.stack, store.params, store.ui.precision]);
let field: { key: string; field: Field3D | null; error?: string } | null = null;
const fieldSolver = new ViaFieldSolver((key, f, error) => {
  field = { key, field: f, error };
  pushField();
});
function requestField(): void {
  if (store.ui.field === 'geometry' || !lastResult) return;
  const k = fieldKey();
  if (field?.key === k) return;
  fieldSolver.request(k, store.stack, store.params, store.ui.precision);
}
/** Hand the field to the views: current, or the previous one faded while the next is computed. */
function pushField(): void {
  const fresh = !!field && field.key === fieldKey();
  const status = fresh ? (field!.error ? tl`⚠ Feld: ${field!.error}` : null) : lastResult ? tl('Feld wird berechnet …') : null;
  // without valid numbers (geometry error) there is no field either
  const f = fresh || lastResult ? (field?.field ?? null) : null;
  side.setField(f, fresh && !!f, status);
  top.setField(f, fresh && !!f, status);
}
const cmapSel = el('select', { title: tl('Farbskala'), class: 'adv' }) as HTMLSelectElement;
for (const c of ['inferno', 'magma', 'plasma', 'viridis', 'turbo']) cmapSel.append(el('option', { value: c }, [c]));
cmapSel.addEventListener('change', () => store.setUI({ colormap: cmapSel.value as ViaUI['colormap'] }));
const tLog = toggle('log', () => store.ui.logScale, (v) => store.setUI({ logScale: v }), tl('Logarithmische Farbskala'));
tLog.root.classList.add('adv');
const viewHost = el('div', { class: 'via-views' }, [side.root, top.root]);
const viewToolbar = el('div', { class: 'view-toolbar' }, [viewSeg.root, fieldSeg.root, cutSel, el('div', { class: 'tb-spacer' }), cmapSel, tLog.root]);

// ------------------------------------------------------------------ layout
const splitter = el('div', { class: 'splitter', title: tl('Ziehen zum Anpassen · Doppelklick: ein-/ausklappen') });
const setBottomHeight = (h: number) => {
  const c = Math.max(44, Math.min(window.innerHeight * 0.7, h));
  bottom.root.style.height = c + 'px';
  bottom.root.classList.toggle('collapsed', c <= 46);
  localStorage.setItem('via-bottom-h', String(c));
};
setBottomHeight(Number(localStorage.getItem('via-bottom-h')) || Math.round(Math.min(300, Math.max(220, window.innerHeight * 0.28))));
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
let lastOpenH = 300;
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
      book.items.map((p) => {
        // its layers found again in a changed stackup
        const eff = p.id === book.activeId ? { stack: store.stack, params: store.params } : viaEffective(p, store.shared);
        const r = p.result && p.result.key === viaKey(eff.stack, eff.params) ? p.result : undefined;
        const target = p.params.diff ? p.targetDiff : p.target;
        const dev = store.ui.targetOn ? deviation(r?.zvia, target) : null;
        const name = p.name || viaAutoName({ ...p, params: eff.params }, eff.stack);
        return {
          id: p.id,
          label: name,
          sub: r ? `${fmt(r.zvia, 4)} Ω${dev !== null ? ` · ${dev >= 0 ? '+' : ''}${fmt(dev, 2)} %` : ''}` : '–',
          status: devStatus(dev),
          title: tl`${name} – ${p.mode === 'quick' ? tl`Schnell-Leiterplatte, ${p.quick.n} Lagen` : tl('gemeinsamer Lagenaufbau')}${dev !== null ? tl` – Ziel ${fmt(target, 4)} Ω` : ''}${
            r ? '' : tl(' – noch kein Ergebnis (wird beim Öffnen oder im Bericht berechnet)')
          }\nDoppelklick: umbenennen`,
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
      const p: ViaProfile = { ...structuredClone(src), id: newId(), name: src.name ? tl`${src.name} (Kopie)` : '', from: undefined };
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
  tl('Via-Profile'),
  { button: tl('Aus Leiterbahn …'), title: tl('Ein Profil aus einem Leiterbahn-Profil des Projekts machen (Lage, Leiterbreite, Impedanz), oder das schon daraus gemachte öffnen'), head: tl('Leiterbahn-Profil übernehmen') },
);

/** a stored result belongs to the profile's current inputs */
const resultFits = (p: ViaProfile, key: string) => {
  const e = viaEffective(p, store.shared);
  return key === viaKey(e.stack, e.params);
};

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
      store.refreshShared(loadStackup());
      if (book.active) loadProfile(book.active);
      else book.add(newProfile());
      tabs.render();
    },
  });
}

// the shared stackup and the project may change in the trace tool (another tab)
window.addEventListener('storage', (e) => {
  if (e.key === STACK_STORAGE_KEY) store.refreshShared(loadStackup());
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
      q: () => (store.params.diff ? tl('Wie wirkt das Via-Paar im ganzen Signalpfad?') : tl('Wie wirkt das Via im ganzen Signalpfad?')),
      tool: tl('Kanal'),
      sub: tl('TDR, Dämpfung, Auge'),
      href: () => handoffHref('channel', 'via', book.activeId),
    },
    { glyph: 'trace', q: () => tl('Welche Leiterbreite ergibt die Zielimpedanz?'), tool: tl('Leiterbahn'), sub: tl('Z₀, Zdiff, Breite'), href: () => './index.html' },
    { glyph: 'report', q: () => tl('Brauchst du das Ergebnis schriftlich?'), tool: tl('Bericht'), sub: tl('PDF, CSV, Projektdatei'), run: () => openProject() },
  ],
  tl('Ein Klick öffnet das passende Werkzeug mit diesem Via.'),
  () => book.flush(),
);

const center = el('main', { class: 'center' }, [tabs.root, el('div', { class: 'view-card' }, [viewToolbar, viewHost]), splitter, bottom.root]);
const app = el('div', { class: 'app via-app' }, [
  header,
  el('div', { class: 'layout' }, [el('aside', { class: 'left' }, [controls.root]), center, el('aside', { class: 'right' }, [results.root, next.root])]),
]);
document.getElementById('app')!.replaceWith(app);
sitePage(app, tl('Impedance Studio – Via-Impedanz'));

// ------------------------------------------------------------------ syncing
function syncToolbar(): void {
  document.body.classList.toggle('simple', !expert());
  undoBtn.disabled = !store.canUndo;
  redoBtn.disabled = !store.canRedo;
  levelSeg.sync();
  unitSeg.sync();
  precSeg.sync();
  viewSeg.sync();
  fieldSeg.sync();
  syncCutSelect();
  tLog.sync();
  cmapSel.value = store.ui.colormap;
  cutSel.style.display = store.ui.view === 'top' ? '' : 'none';
  const fieldShown = store.ui.field !== 'geometry';
  cmapSel.style.display = fieldShown ? '' : 'none';
  tLog.root.style.display = fieldShown && store.ui.field === 'emag' ? '' : 'none';
  side.root.style.display = store.ui.view === 'side' ? '' : 'none';
  top.root.style.display = store.ui.view === 'top' ? '' : 'none';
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
    controls.sync();
    side.update();
    top.update();
    results.sync();
    syncToolbar();
    pushField();
    solver.request(store.stack, store.params);
  }
  if (ui) {
    controls.sync();
    results.sync();
    bottom.sync();
    syncToolbar();
    pushField();
    requestField();
  }
});

document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  const inField = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  if (document.querySelector('.modal-overlay')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    if (inField && (e.target as HTMLInputElement).type === 'text') return;
    e.preventDefault();
    store.undo();
  } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
    if (inField && (e.target as HTMLInputElement).type === 'text') return;
    e.preventDefault();
    store.redo();
  }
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
  const p = store.params, s = store.stack, r = lastResult;
  const lines = [tl`Impedance Studio – Via ${s.cu[p.entry].name} → ${s.cu[p.exit].name} (${p.diff ? tl('differenziell') : 'single-ended'})`];
  if (book.active?.name) lines.push(tl`Profil ${book.active.name}`);
  const H = fmt(layerZ(s).H, 4);
  lines.push(
    store.stackMode === 'quick'
      ? tl`Leiterplatte ${s.cu.length} Lagen, ${H} mm, εr ${fmt(store.quick.er, 3)} (gleichmäßig)`
      : tl`Lagenaufbau ${s.cu.length} Lagen, ${H} mm`,
  );
  lines.push(tl`Bohrung ${p.drill} mm, Pad ${p.pad} mm, Antipad ${p.antipad} mm${p.diff ? tl`, Pitch ${p.pitch} mm` : ''}, ${p.gnd} Masse-Vias im Abstand ${p.gndDist} mm`);
  if (r) {
    const zref = r.diff ? p.zRefDiff : p.zRef;
    const sp = sParams(r.odd, p.fEval, r.diff ? zref / 2 : zref);
    lines.push(tl`${r.diff ? 'Z_diff' : 'Z_via'} = ${fmt(r.zvia, 4)} Ω, L = ${fmt(r.L * 1e12, 4)} pH, C = ${fmt(r.C * 1e15, 4)} fF, Laufzeit ${fmt(r.delay * 1e12, 3)} ps`);
    lines.push(tl`|S21| = ${fmt(dB(sp.s21), 3)} dB, |S11| = ${fmt(dB(sp.s11), 3)} dB bei ${p.fEval} GHz` + (r.stubLen > 0.02 ? tl`, Stub-Resonanz ${fmt(r.fStub, 3)} GHz` : ''));
  }
  lines.push(store.shareURL());
  return lines.join('\n');
}

function copySummary(): void {
  navigator.clipboard?.writeText(summaryText()).then(() => toast(tl('Zusammenfassung kopiert')));
}

function exportJSON(): void {
  const r = lastResult;
  const out = {
    app: 'Impedance Studio – Via',
    version: 1,
    units: 'mm, GHz, s, H, F',
    params: store.params,
    board: { mode: store.stackMode, quick: store.stackMode === 'quick' ? store.quick : undefined },
    stackup: store.stack,
    result: r,
  };
  download('via.json', JSON.stringify(out, null, 2), 'application/json');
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

// ------------------------------------------------------------------ start
tabs.render();
syncToolbar();
side.update();
top.update();
results.sync();
bottom.sync();
solver.request(store.stack, store.params);
