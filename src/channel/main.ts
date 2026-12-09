// The channel page: a signal path from the trace and via profiles of the
// project, lines and lumped parts, cascaded. TDR, S-parameters, the step at
// the output and the eye of a PRBS7 pattern.

import '../styles.css';
import '../via/via.css';
import '../xtalk/xtalk.css';
import './channel.css';
import { ChStore, type ChUI, type NewElement } from './store';
import { ModelCache } from './client';
import { evaluate, type ChEval } from './evaluate';
import { resolveChannel, sanitizeChannel, channelAutoName, chainText, channelLength } from './resolve';
import { DEFAULT_CHANNEL, type ChannelParams } from './types';
import { ChControls, catalogOf } from './ui/controls';
import { ChannelView } from './ui/view';
import { ChBottom } from './ui/bottom';
import { ChResults, eyeClass } from './ui/results';
import { el, icon, segmented, toast, download } from '../ui/dom';
import { fmt, fmtLen, UNIT_LABEL, type LengthUnit } from '../app/units';
import { suiteNav } from '../suite/nav';
import { ProfileBook } from '../suite/profiles';
import { ProfileTabs } from '../suite/profileTabs';
import { newId, loadProject, PROJECT_KEY, type ChannelProfile, type Project } from '../suite/project';
import { takeHandoff } from '../suite/handoff';
import { readNetLink, type NetLink } from '../suite/netLink';
import { isUntouched } from '../suite/reportData';
import { openProjectDialog } from '../suite/exportDialog';
import { startNewProject } from '../suite/newProject';
import { channelRow } from '../suite/reportData';
import { loadStackup, STACK_STORAGE_KEY, type Stackup } from '../suite/stackup';
import { tl } from '../i18n';
import { sitePage } from '../suite/site';

// opened from another tool with a trace, via or crosstalk profile, or from the layout check with a net
const handed = takeHandoff();
const netLink = readNetLink(location.hash);
if (netLink) history.replaceState(history.state, '', location.pathname + location.search);
const store = new ChStore();
let prj: Project = loadProject();
let stack: Stackup = loadStackup();
const models = new ModelCache();

// ------------------------------------------------------------------ profiles
const book = new ProfileBook('channels');

/** a first channel from what the project has: a trace (the active one), a via to another layer, a trace there */
function starter(traceId = prj.activeTrace): ChannelParams {
  const cat = catalogOf(prj, stack);
  const t0 = cat.traces.find((t) => t.id === traceId) ?? cat.traces[0];
  if (!t0) return sanitizeChannel(DEFAULT_CHANNEL);
  const diff = t0.diff;
  const vias = cat.vias.filter((v) => v.diff === diff);
  const v = vias.find((x) => t0.layer !== null && x.entry === t0.layer) ?? vias.find((x) => x.id === prj.activeVia) ?? vias[0];
  const els: NewElement[] = [{ kind: 'trace', ref: t0.id, len: 30 }];
  if (v) {
    els.push({ kind: 'via', ref: v.id });
    const t1 = cat.traces.find((x) => x.diff === diff && v.exit !== null && x.layer === v.exit) ?? t0;
    els.push({ kind: 'trace', ref: t1.id, len: 20 });
  }
  return chain(diff, els);
}

const chain = (diff: boolean, els: NewElement[]): ChannelParams =>
  sanitizeChannel({ ...DEFAULT_CHANNEL, diff, elements: els.map((e) => ({ ...e, id: newId() })) });

/** a channel around a via: a trace on its entry layer (or the one it was made for), the via, a trace on its exit layer */
function viaStarter(viaId: string): ChannelParams | null {
  const cat = catalogOf(prj, stack);
  const v = cat.vias.find((x) => x.id === viaId);
  if (!v) return null;
  const traces = cat.traces.filter((t) => t.diff === v.diff);
  const made = prj.vias.find((x) => x.id === viaId)?.from;
  const t0 = traces.find((t) => v.entry !== null && t.layer === v.entry) ?? traces.find((t) => t.id === made) ?? traces.find((t) => t.id === prj.activeTrace) ?? traces[0];
  const t1 = traces.find((t) => v.exit !== null && t.layer === v.exit) ?? t0;
  return chain(v.diff, [...(t0 ? [{ kind: 'trace', ref: t0.id, len: 30 } as const] : []), { kind: 'via', ref: v.id }, ...(t1 ? [{ kind: 'trace', ref: t1.id, len: 20 } as const] : [])]);
}

/** a channel with a crosstalk aggressor: the victim's trace over the coupled length, the aggressor alongside (far-end crosstalk at the receiver) */
function xtalkStarter(xId: string): { params: ChannelParams; trace: string } | null {
  const cat = catalogOf(prj, stack);
  const x = cat.xtalks.find((q) => q.id === xId);
  if (!x) return null;
  const traces = cat.traces.filter((t) => t.diff === x.diff);
  const made = prj.xtalks.find((q) => q.id === xId)?.from;
  const t = traces.find((q) => q.id === made) ?? traces.find((q) => x.layer !== null && q.layer === x.layer) ?? traces.find((q) => q.id === prj.activeTrace) ?? traces[0];
  if (!t) return null;
  return { params: chain(x.diff, [{ kind: 'trace', ref: t.id, len: x.len, xt: { ref: x.id, len: x.len, dir: 'fext' } }]), trace: t.name };
}

const newProfile = (params: ChannelParams = store.params): ChannelProfile => ({ id: newId(), name: '', params: structuredClone(params) });

function loadProfile(p: ChannelProfile): void {
  selected = null;
  store.loadState(sanitizeChannel(p.params), p.id);
}

let selected: string | null = null;
/**
 * The channel for a profile another tool opened this page with: a channel that
 * has it already, else a new one (in place of the untouched default).
 */
function openHanded(h: { from: 'trace' | 'via' | 'xtalk'; id: string }): boolean {
  const cat = catalogOf(prj, stack);
  const els = (c: ChannelProfile) => sanitizeChannel(c.params).elements;
  let has: ChannelProfile | undefined;
  let params: ChannelParams | null = null;
  let same = '', made = '';
  if (h.from === 'trace') {
    const t = cat.traces.find((q) => q.id === h.id);
    if (!t) return false;
    has = book.items.find((c) => els(c).some((e) => e.kind === 'trace' && e.ref === h.id));
    same = tl`Kanal mit „${t.name}“`;
    params = has ? null : starter(h.id);
    const v = params?.elements.find((e) => e.kind === 'via');
    const vname = v ? cat.vias.find((q) => q.id === v.ref)?.name : undefined;
    made = vname
      ? tl`Kanal mit „${t.name}“ und dem Via „${vname}“ angelegt. Stecker, Leitungen und Bauteile fügst du in der Kette hinzu.`
      : tl`Kanal mit „${t.name}“ angelegt. Vias, Stecker und Bauteile fügst du in der Kette hinzu.`;
  } else if (h.from === 'via') {
    const v = cat.vias.find((q) => q.id === h.id);
    if (!v) return false;
    has = book.items.find((c) => els(c).some((e) => e.kind === 'via' && e.ref === h.id));
    same = tl`Kanal mit dem Via „${v.name}“`;
    params = has ? null : viaStarter(h.id);
    made = params?.elements.some((e) => e.kind === 'trace')
      ? tl`Kanal um das Via „${v.name}“ angelegt, mit Leiterbahnen aus deinen Profilen davor und danach.`
      : tl`Kanal mit dem Via „${v.name}“ angelegt. Leiterbahnen, Stecker und Bauteile fügst du in der Kette hinzu.`;
  } else {
    const x = cat.xtalks.find((q) => q.id === h.id);
    if (!x) return false;
    has = book.items.find((c) => els(c).some((e) => e.kind === 'trace' && e.xt?.ref === h.id));
    same = tl`Kanal mit dem Aggressor aus „${x.name}“`;
    const st = has ? null : xtalkStarter(h.id);
    if (!has && !st) {
      setTimeout(() => toast(tl('Für dieses Crosstalk-Profil gibt es keine Leiterbahn mit passender Signalart als Victim. Lege sie im Leiterbahn-Tool an.'), 'err', 7000), 400);
      return false;
    }
    params = st?.params ?? null;
    made = st ? tl`Kanal mit „${st.trace}“ als Victim angelegt; der Aggressor aus „${x.name}“ läuft daneben. Das Augendiagramm zeigt, was das Übersprechen kostet.` : '';
  }
  if (has) {
    book.setActive(has.id);
    loadProfile(has);
    setTimeout(() => toast(same, 'ok', 3000), 400);
    return true;
  }
  if (!params) return false;
  const only = book.items.length === 1 && isUntouched('channels', book.items[0]) ? book.items[0] : null;
  const p: ChannelProfile = only ? { ...only, params: structuredClone(params), result: undefined } : newProfile(params);
  book.put(p);
  loadProfile(p);
  setTimeout(() => toast(made, 'ok', 7000), 400);
  return true;
}
/**
 * A net of the layout check as a channel of lines: one of the same name is
 * brought up to date, else a new one (in place of the untouched default).
 */
function openNetLink(l: NetLink): boolean {
  if (!l.lines.length) return false;
  const params = sanitizeChannel({
    ...DEFAULT_CHANNEL,
    diff: l.diff,
    zRef: l.zRef,
    zRefDiff: l.zRefDiff,
    rise: l.rise,
    elements: l.lines.map((x) => ({ id: newId(), kind: 'line', name: x.name, z: x.z, eeff: x.eeff, len: x.len, tand: x.tand, ac: x.ac, ...(x.stub ? { stub: true } : {}) })),
  });
  const name = l.name.slice(0, 60);
  const has = book.items.find((c) => c.name === name);
  const only = book.items.length === 1 && isUntouched('channels', book.items[0]) ? book.items[0] : null;
  const p: ChannelProfile = has ? { ...has, params, result: undefined } : only ? { ...only, name, params, result: undefined } : { ...newProfile(params), name };
  book.put(p);
  loadProfile(p);
  setTimeout(
    () =>
      toast(
        tl`„${name}“ aus dem Layout-Check: ${params.elements.length} Elemente mit Impedanz und Laufzeit von dort. Vias zählen nur mit ihrer Laufzeit, Treiber und Empfänger fehlen – die Kurve zeigt die Leitung, nicht das ganze Signal.`,
        'ok',
        9000,
      ),
    400,
  );
  return true;
}

if (!(netLink && openNetLink(netLink)) && !(handed && openHanded(handed))) {
  const a = book.active;
  if (!a) {
    const p = newProfile(starter());
    book.add(p);
    store.loadState(p.params, p.id);
  } else {
    // still empty and unnamed (opened before the project had profiles): start it now
    if (!a.name && !sanitizeChannel(a.params).elements.length && prj.traces.length) book.updateActive({ params: starter(), result: undefined });
    loadProfile(book.active!);
  }
}

// ------------------------------------------------------------------ parts
const controls = new ChControls(store);
const view = new ChannelView();
const bottom = new ChBottom(store);
const results = new ChResults(store);
controls.onNotice = (m) => toast(m, 'err');

let ev: ChEval = evaluate(store.params, prj, stack, models);

/** evaluate the shown channel: request missing models, analyse what is complete */
function refresh(): void {
  const inputs = resolveChannel(store.params, prj, stack)
    .items.filter((i) => !i.error && i.input)
    .map((i) => i.input!);
  models.prune(new Set(inputs.flatMap((i) => ('key' in i ? [i.key, ...(i.kind === 'trace' && i.xt ? [i.xt.key] : [])] : []))));
  models.need(inputs);
  try {
    ev = evaluate(store.params, prj, stack, models);
  } catch (e) {
    ev = { ...evaluate(store.params, prj, stack, { ...models, trace: () => undefined, via: () => undefined, isPending: () => false, error: () => undefined }), error: String((e as Error).message ?? e) };
  }
  const cat = catalogOf(prj, stack);
  controls.setStackFreq(stack.doc ? stack.doc.freq : null);
  controls.set(ev, cat);
  view.set(ev, stack, store.ui.unit);
  bottom.set(ev);
  results.set(ev, models.busy);
  syncTitle();
  // the result goes with the profile (tabs, report)
  const a = book.active;
  if (ev.an && a && (a.result?.key !== ev.key || !a.result.precise)) book.updateActive({ result: ev.an.summary });
  tabs.render();
}

let raf = 0;
function refreshSoon(): void {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(refresh);
}
models.onChange = refreshSoon;

// hover and selection, shared by the panels
const setHover = (id: string | null) => {
  view.setHighlight(id);
  controls.setHighlight(id);
  results.setHighlight(id);
  bottom.setHighlight(id);
};
const setSelected = (id: string | null, scroll = true) => {
  selected = id;
  controls.setSelected(id, scroll);
  view.setSelected(id);
  results.setSelected(id);
};
controls.onHover = view.onHover = results.onHover = setHover;
controls.onSelect = (id) => setSelected(id, false);
view.onSelect = results.onSelect = (id) => setSelected(id);
bottom.onTdrHover = (t) => view.setCursor(t);
controls.onRelease = refreshSoon;

// ------------------------------------------------------------------ header
const levelSeg = segmented<ChUI['level']>(
  [
    { value: 'simple', label: tl('Einfach'), title: tl('Nur das Wesentliche: Elemente, Längen, Datenrate, Anstiegszeit') },
    { value: 'expert', label: tl('Experte'), title: tl('Alle Einstellungen: Frequenzbereich, Verlustfaktoren, Serienwiderstände, weitere Kennwerte') },
  ],
  () => store.ui.level,
  (v) => store.setUI({ level: v }),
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
const exportMenu = el('div', { class: 'menu hidden' }, [
  el('button', { type: 'button', onclick: () => openProject() }, [icon('download'), tl('Profile & Export (PDF, CSV, Projekt) …')]),
  el('button', { type: 'button', onclick: () => exportJSON() }, [icon('download'), tl('Kanal & Ergebnis (JSON)')]),
  el('button', { type: 'button', onclick: () => importJSON() }, [icon('upload'), tl('Kanal ins Profil laden (JSON)')]),
  el('button', { type: 'button', onclick: () => download(tl('kanal.svg'), view.exportSVG(), 'image/svg+xml') }, [icon('image'), tl('Ansicht als SVG')]),
  el('button', { type: 'button', onclick: () => copySummary() }, [icon('copy'), tl('Zusammenfassung kopieren')]),
  el('div', { class: 'menu-sep', role: 'separator' }),
  el('button', {
    type: 'button',
    onclick: () => {
      store.reset();
      toast(tl('Kanal geleert – Strg+Z macht es rückgängig'));
    },
  }, [icon('reset'), tl('Kanal leeren')]),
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
    el('div', { class: 'logo', html: `<svg viewBox="0 0 32 32"><path d="M3 9h9v14h17" class="w"/><path d="M9 6h6v20H9z" class="c"/></svg>` }),
    el('div', {}, [el('div', { class: 'brand-name' }, ['Impedance Studio']), el('div', { class: 'brand-sub' }, [tl('Kanal: Leiterbahn, Via, Bauteil')])]),
    suiteNav('channel'),
    levelSeg.root,
  ]),
  el('div', { class: 'header-tools' }, [
    undoBtn,
    redoBtn,
    el('div', { class: 'hgroup' }, [el('span', { class: 'hlabel' }, [tl('Einheit')]), unitSeg.root]),
    el('div', { class: 'menu-wrap' }, [exportBtn, exportMenu]),
  ]),
]);

// ------------------------------------------------------------------ view card
const viewTitle = el('div', { class: 'ch-view-title' });
const viewToolbar = el('div', { class: 'view-toolbar' }, [viewTitle, el('div', { class: 'tb-spacer' })]);

function syncTitle(): void {
  const p = store.params;
  const u = store.ui.unit;
  const n = p.elements.length;
  const len = channelLength(p);
  const parts = [`<b>${p.diff ? tl('Differenziell') : 'Single-ended'}</b>`, `${n} ${n === 1 ? tl('Element') : tl('Elemente')}`];
  if (len > 0) parts.push(`${fmtLen(len, u, 4)} ${UNIT_LABEL[u]}`);
  if (ev.an) parts.push(tl`Laufzeit ${fmt(ev.an.summary.delay, 4)} ps`);
  viewTitle.innerHTML = parts.join(' · ');
}

// ------------------------------------------------------------------ layout
const splitter = el('div', { class: 'splitter', title: tl('Ziehen zum Anpassen · Doppelklick: ein-/ausklappen') });
const setBottomHeight = (h: number) => {
  const clamped = Math.max(44, Math.min(window.innerHeight * 0.75, h));
  bottom.root.style.height = clamped + 'px';
  bottom.root.classList.toggle('collapsed', clamped <= 46);
  localStorage.setItem('channel-bottom-h', String(clamped));
};
setBottomHeight(Number(localStorage.getItem('channel-bottom-h')) || Math.round(Math.min(380, Math.max(260, window.innerHeight * 0.4))));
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
let lastOpenH = 380;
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
      book.items.map((c) => {
        const active = c.id === book.activeId;
        const row = active ? null : channelRow(c, prj, stack);
        const params = active ? store.params : row!.params;
        const items = active ? ev.items : row!.items;
        const key = active ? ev.key : row!.key;
        const r = key && c.result && c.result.key === key ? c.result : undefined;
        const name = c.name || channelAutoName(params, items);
        // an empty chain is not an error worth a red mark
        const error = params.elements.length ? (active ? ev.error : row!.error) : undefined;
        return {
          id: c.id,
          label: name,
          sub: r ? tl`Auge ${fmt(r.eyeH * 100, 3)} % · ${fmt(r.il, 3)} dB` : error ? '⚠' : '–',
          status: r ? (({ good: 'ok', warn: 'warn', bad: 'bad' } as const)[eyeClass(r.eyeH)]) : error ? 'bad' : '',
          title: tl`${name}${error ? ` – ${error}` : r ? tl` – Augenhöhe ${fmt(r.eyeH * 100, 3)} %, |S21| ${fmt(r.il, 3)} dB bei ${fmt(r.fN, 3)} GHz` : tl(' – noch kein Ergebnis')}\nDoppelklick: umbenennen`,
        };
      }),
    active: () => book.activeId,
    select: (id) => {
      book.setActive(id);
      loadProfile(book.active!);
    },
    add: () => {
      const p = newProfile();
      book.add(p);
      store.bindHistory(p.id);
      tabs.render();
      toast(tl('Neues Profil als Kopie angelegt'));
    },
    duplicate: (id) => {
      const src = book.items.find((x) => x.id === id);
      if (!src) return;
      const p: ChannelProfile = { ...structuredClone(src), id: newId(), name: src.name ? tl`${src.name} (Kopie)` : '' };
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
  tl('Kanal-Profile'),
);

const resultFits = (c: ChannelProfile, key: string) => key === channelRow(c, prj, stack).key;

function openProject(): void {
  openProjectDialog({
    unit: store.ui.unit,
    flush: () => book.flush(),
    onStored: () => {
      prj = loadProject();
      book.syncFromStorage(resultFits);
      refresh();
    },
    onImported: () => {
      prj = loadProject();
      stack = loadStackup();
      book.reload();
      if (book.active) loadProfile(book.active);
      else {
        const p = newProfile(starter());
        book.add(p);
        loadProfile(p);
      }
      refresh();
    },
  });
}

window.addEventListener('storage', (e) => {
  if (e.key === STACK_STORAGE_KEY) {
    stack = loadStackup();
    refresh();
  }
  if (e.key === PROJECT_KEY) {
    prj = loadProject();
    if (book.syncFromStorage(resultFits)) {
      if (book.active) loadProfile(book.active);
      else book.add(newProfile(starter()));
    }
    refresh();
  }
});
// back from another tool in the same tab (bfcache): its profiles may have changed
window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  prj = loadProject();
  stack = loadStackup();
  refresh();
});

const center = el('main', { class: 'center' }, [tabs.root, el('div', { class: 'view-card' }, [viewToolbar, view.root]), splitter, bottom.root]);
const app = el('div', { class: 'app ch-app' }, [
  header,
  el('div', { class: 'layout' }, [el('aside', { class: 'left' }, [controls.root]), center, el('aside', { class: 'right' }, [results.root])]),
]);
document.getElementById('app')!.replaceWith(app);
sitePage(app, tl('Impedance Studio – Kanal'));

// ------------------------------------------------------------------ syncing
function syncToolbar(): void {
  undoBtn.disabled = !store.canUndo;
  redoBtn.disabled = !store.canRedo;
  document.body.classList.toggle('simple', store.ui.level !== 'expert');
  levelSeg.sync();
  unitSeg.sync();
}

store.subscribe(({ params, ui }) => {
  if (params) book.updateActive({ params: structuredClone(store.params) });
  syncToolbar();
  if (params) {
    if (store.interacting) refreshSoon();
    else refresh();
    if (selected && !store.params.elements.some((e) => e.id === selected)) setSelected(null, false);
  }
  if (ui) {
    controls.sync();
    bottom.sync();
    results.sync();
    view.set(ev, stack, store.ui.unit);
    syncTitle();
  }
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
  } else if (!inField && (e.key === 'Delete' || e.key === 'Backspace') && selected) {
    e.preventDefault();
    store.removeElement(selected);
  } else if (!inField && e.key === 'Escape' && selected) setSelected(null, false);
});

// ------------------------------------------------------------------ actions
function summaryText(): string {
  const p = store.params;
  const u = store.ui.unit;
  const L = (mm: number) => `${fmtLen(mm, u, 4)} ${UNIT_LABEL[u]}`;
  const a = book.active;
  const name = a ? a.name || channelAutoName(p, ev.items) : '';
  const lines = [tl`Impedance Studio – Kanal ${name}`, tl`${p.diff ? tl`Differenziell, Ports ${fmt(p.zRefDiff, 4)} Ω` : tl`Single-ended, Ports ${fmt(p.zRef, 4)} Ω`}; ${fmt(p.rate, 4)} Gbit/s, t_r ${fmt(p.rise, 3)} ps`];
  lines.push(tl`Kette: ${chainText(ev.items, p.diff, L)}`);
  ev.items.forEach((it, i) => {
    lines.push(`  ${i + 1}. ${it.kindLabel} ${it.label}${it.layerText ? ` (${it.layerText})` : ''}: ${it.z !== null ? `Z ${fmt(it.z, 4)} Ω, ` : ''}${it.delay !== null ? `τ ${fmt(it.delay, 4)} ps` : ''}${it.error ? ` ⚠ ${it.error}` : it.warn ? ` ⚠ ${it.warn}` : ''}`);
  });
  const s = ev.an?.summary;
  if (s) {
    const dd = p.diff ? 'dd' : '';
    lines.push(tl`|S${dd}21| ${fmt(s.il, 3)} dB, |S${dd}11| ${fmt(s.rl, 3)} dB bei f_N ${fmt(s.fN, 3)} GHz`);
    lines.push(tl`TDR Z ${fmt(s.zmin, 4)} … ${fmt(s.zmax, 4)} Ω, Laufzeit ${fmt(s.delay, 4)} ps`);
    lines.push(tl`Auge (PRBS7): Höhe ${fmt(s.eyeH * 100, 3)} %, Breite ${fmt(s.eyeW, 3)} ps (${fmt((s.eyeW / s.ui) * 100, 3)} % UI)`);
  } else if (ev.error) lines.push(`⚠ ${ev.error}`);
  return lines.join('\n');
}

function copySummary(): void {
  navigator.clipboard?.writeText(summaryText()).then(() => toast(tl('Zusammenfassung kopiert')));
}

function exportJSON(): void {
  const s = ev.an?.summary;
  const out = {
    app: 'Impedance Studio',
    tool: 'channel',
    version: 1,
    units: tl('mm, ps, GHz, Gbit/s, Ω, pF, nH; Augenhöhe als Anteil des einfallenden Sprungs'),
    params: store.params,
    elements: ev.items.map((it) => ({ kind: it.el.kind, label: it.label, layers: it.layerText, z: it.z, delayPs: it.delay, gamma: it.gamma, error: it.error, warn: it.warn })),
    result: s ? { ilDb: s.il, rlDb: s.rl, fNyquistGHz: s.fN, zMin: s.zmin, zMax: s.zmax, delayPs: s.delay, eyeHeight: s.eyeH, eyeWidthPs: s.eyeW, uiPs: s.ui } : null,
  };
  download(tl('kanal.json'), JSON.stringify(out, null, 2), 'application/json');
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
      toast(tl('Kanal geladen'));
    } catch {
      toast(tl('Datei konnte nicht gelesen werden'), 'err');
    }
  });
  inp.click();
}

// ------------------------------------------------------------------ start
syncToolbar();
refresh();
