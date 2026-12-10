// The layout check: an IPC-2581 file in, the impedance of every trace out,
// from the copper it actually has above and below. Shows where a trace has
// no reference, crosses a gap or a split, changes reference, jumps in
// impedance or leaves its pair partner. The file is read in the browser.

import '../styles.css';
import './board.css';
import { el, icon, segmented, toggle, toast, download } from '../ui/dom';
import { fmt, fmtLen, fromUnit, UNIT_LABEL, type LengthUnit } from '../app/units';
import { suiteNav } from '../suite/nav';
import { sitePage } from '../suite/site';
import { openStackupEditor } from '../suite/stackupEditor';
import { loadStackup, saveStackup, sanitizeStackup, layerZ, type Stackup } from '../suite/stackup';
import { tl, workerName } from '../i18n';
import { parseNum } from '../ui/numText';
import type { BoardResponse } from './board.worker';
import type { BoardData } from './load';
import { evaluate, procOf, DEFAULT_TARGETS, ISSUE_ORDER, SEVERITY, type Evaluation, type Issue, type IssueKind, type Targets } from './evaluate';
import { stackFromFile, fits } from './stack';
import { BoardView, BINS, NOREF_COLOR, PLANE_TRACE_COLOR, binOf, type Hit } from './view';
import { KIND_LABEL, KIND_HELP, issueText, type Names } from './texts';
import { FAR } from './analyze';
import { demoBoard } from './demo';
import { traceParams, traceHref, type Stretch } from './handoff';
import { Refiner, cutsOf } from './refine';
import { boardCSV, boardReportHTML, signedPs, type ExportInput } from './export';
import { netPath, pathChain, channelHref, linkPorts, type NetPath } from './netpath';

// ------------------------------------------------------------------ state
const TARGET_KEY = 'board-targets';
const SOLVER_KEY = 'board-solver';
const UNIT_KEY = 'board-unit';
const stackKey = (name: string, n: number) => `board-stack:${name}:${n}`;

function loadJSON<T>(key: string): T | null {
  try {
    const s = localStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
}
function saveJSON(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode */
  }
}

function sanitizeTargets(r: Partial<Targets> | null): Targets {
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return {
    zse: num(r?.zse, 5, 500, DEFAULT_TARGETS.zse),
    zdiff: num(r?.zdiff, 10, 1000, DEFAULT_TARGETS.zdiff),
    tol: num(r?.tol, 0.01, 0.5, DEFAULT_TARGETS.tol),
    minLen: num(r?.minLen, 0, 50, DEFAULT_TARGETS.minLen),
    etch: num(r?.etch, 0, 0.2, DEFAULT_TARGETS.etch),
    mask: num(r?.mask, 0, 0.2, DEFAULT_TARGETS.mask),
    maskTr: num(r?.maskTr, 0, 0.2, DEFAULT_TARGETS.maskTr),
    maskEr: num(r?.maskEr, 1, 10, DEFAULT_TARGETS.maskEr),
    tr: num(r?.tr, 0, 10000, DEFAULT_TARGETS.tr),
    skew: num(r?.skew, 0, 10000, DEFAULT_TARGETS.skew),
  };
}

let data: BoardData | null = null;
let stack: Stackup | null = null;
let stackNote = { guessed: false, erMissing: false, edited: false };
let targets = sanitizeTargets(loadJSON<Targets>(TARGET_KEY));
/** every cross-section solved with the field solver in the background */
let solverOn = loadJSON<boolean>(SOLVER_KEY) !== false;
const refiner = new Refiner();
let unit: LengthUnit = ((): LengthUnit => {
  let u: string | null = null;
  try {
    u = localStorage.getItem(UNIT_KEY);
  } catch {
    /* storage blocked */
  }
  return u === 'mil' || u === 'um' ? u : 'mm';
})();
let ev: Evaluation | null = null;
let netQuery = '';
let tab: 'issues' | 'nets' = 'issues';
/** the setting fields, shown again after a change of unit */
const fieldSyncs: (() => void)[] = [];
const kinds = new Set<IssueKind>(ISSUE_ORDER.filter((k) => k !== 'antipad'));

const view = new BoardView();
view.st.kinds = kinds as Set<string>;

const names = (): Names => ({
  net: (n) => (data && n >= 0 ? data.nets[n] || tl('(ohne Netz)') : '–'),
  layer: (l) => (data && l >= 0 ? data.layers[l].name : '–'),
  unit,
});
/** a reference: its layer, and the net of the copper there unless the layer is named after it */
const refName = (l: number, n: number) => {
  const nm = names(), a = nm.layer(l), b = n >= 0 ? nm.net(n) : '';
  return b && b !== a ? `${a} (${b})` : a;
};
const L = (mm: number, d = 3) => `${fmtLen(mm, unit, d)} ${UNIT_LABEL[unit]}`;
const ohm = (z: number) => (isFinite(z) ? `${fmt(z, 3)} Ω` : '–');

// ------------------------------------------------------------------ the file
let worker: Worker | null = null;
const progress = el('div', { class: 'bd-progress', hidden: true }, [el('div', { class: 'bd-progress-bar' }), el('span', { class: 'bd-progress-text' })]);

function setProgress(text: string | null, f = 0): void {
  progress.hidden = text === null;
  if (text === null) return;
  (progress.firstChild as HTMLElement).style.width = `${Math.round(Math.min(1, Math.max(0, f)) * 100)}%`;
  (progress.lastChild as HTMLElement).textContent = text;
}

function load(file: Blob, name: string): void {
  worker?.terminate();
  worker = new Worker(new URL('./board.worker.ts', import.meta.url), { type: 'module', name: workerName() });
  setProgress(tl('Datei lesen'), 0);
  worker.onmessage = (e: MessageEvent<BoardResponse>) => {
    const m = e.data;
    if (m.kind === 'progress') setProgress(m.stage, m.f);
    else if (m.kind === 'error') {
      setProgress(null);
      toast(m.error, 'err', 7000);
      worker?.terminate();
      worker = null;
    } else {
      setProgress(null);
      worker?.terminate();
      worker = null;
      opened(m.data, m.ms);
    }
  };
  worker.onerror = (e) => {
    e.preventDefault();
    setProgress(null);
    worker?.terminate();
    worker = null;
    toast(tl('Die Datei konnte nicht gelesen werden (zu groß für den Speicher?).'), 'err', 7000);
  };
  worker.postMessage({ file, name });
}

let loadMs = 0;
function opened(d: BoardData, ms: number): void {
  data = d;
  loadMs = ms;
  view.st.selNet = -1;
  view.st.selIssue = -1;
  view.st.layer = firstSignalLayer(d);
  view.st.hidden = new Set();
  view.st.copper = new Set();
  // the search text stays; its nets are looked up again in the new file
  netFilterFor(d);
  const stored = loadJSON<Stackup>(stackKey(d.name, d.layers.length));
  const fromFile = stackFromFile(d.layers, d.stack, fillRatios(d));
  if (stored && fits(sanitizeStackup(stored), d.layers.length)) {
    stack = sanitizeStackup(stored);
    stackNote = { guessed: fromFile.guessed, erMissing: fromFile.erMissing, edited: true };
  } else {
    stack = fromFile.stack;
    stackNote = { guessed: fromFile.guessed, erMissing: fromFile.erMissing, edited: false };
  }
  // the solder mask of the file's stackup (on the trace: three quarters of it)
  const fm = d.stack.mask?.top ?? d.stack.mask?.bottom ?? null;
  maskFromFile = !!fm;
  if (fm) {
    targets = sanitizeTargets({ ...targets, mask: fm.t, maskTr: Math.round(7500 * fm.t) / 1e4, maskEr: fm.er ?? targets.maskEr });
    saveJSON(TARGET_KEY, targets);
  }
  view.setData(d);
  recompute();
  renderAll();
  if (fromFile.guessed && !stackNote.edited) setTimeout(() => toast(tl('Die Datei enthält keine Lagendicken. Bitte den Lagenaufbau eingeben, bis dahin gilt ein gleichmäßiger Aufbau von 1,6 mm.'), 'err', 8000), 300);
}

/** share of the board each copper layer covers */
function fillRatios(d: BoardData): number[] {
  return d.rasters.map((r) => {
    let n = 0;
    for (let i = 0; i < r.length; i++) if (r[i]) n++;
    return n / r.length;
  });
}

/** the layer with the most trace length */
function firstSignalLayer(d: BoardData): number {
  const len = new Float64Array(d.layers.length);
  const T = d.traces;
  for (let s = 0; s < T.n; s++) if (!d.plane[T.net[s]]) len[T.layer[s]] += Math.hypot(T.xy[4 * s + 2] - T.xy[4 * s], T.xy[4 * s + 3] - T.xy[4 * s + 1]);
  let best = 0;
  len.forEach((v, i) => v > len[best] && (best = i));
  return best;
}

function recompute(): void {
  if (!data || !stack) {
    ev = null;
    view.setEvaluation(null, targets);
    return;
  }
  // the selected finding is an index into the list: find it again in the new one
  const was = ev && view.st.selIssue >= 0 ? ev.issues[view.st.selIssue] : null;
  const t0 = performance.now();
  ev = evaluate(data, stack, targets, solverOn ? refiner.solved(stack, procOf(targets)) : undefined);
  // a big board takes a while to evaluate: the solver's results come in less often then
  refiner.every = Math.max(1500, 8 * (performance.now() - t0));
  view.st.selIssue = was ? ev.issues.findIndex((is) => is.kind === was.kind && is.net === was.net && is.layer === was.layer && Math.hypot(is.x - was.x, is.y - was.y) < 0.5) : -1;
  view.setEvaluation(ev, targets);
  // the cross-sections not solved yet go to the field solver
  if (solverOn) refiner.start(stack, procOf(targets), cutsOf(data, ev.cpw, targets.minLen));
  renderSolver();
}

// results of the field solver: the evaluation again, the lists with it
refiner.onResults = () => {
  if (!data || !stack || !solverOn) return;
  recompute();
  renderLists();
  renderSelection();
};

// ------------------------------------------------------------------ left: file
const fileInput = el('input', { type: 'file', accept: '.xml,.cvg,.ipc,.2581,.gz,.zip,application/xml,text/xml,application/zip', hidden: true }) as HTMLInputElement;
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) load(f, f.name);
  fileInput.value = '';
});
const drop = el('button', { type: 'button', class: 'bd-drop' }, [
  icon('upload'),
  el('b', {}, [tl('IPC-2581-Datei öffnen')]),
  el('span', {}, [tl('oder hierher ziehen (.xml, .cvg, .zip)')]),
]);
drop.addEventListener('click', () => fileInput.click());
const demoBtn = el('button', { type: 'button', class: 'btn small ghost' }, [tl('Beispiel-Board laden')]);
demoBtn.addEventListener('click', () => load(new Blob([demoBoard()], { type: 'text/xml' }), tl('Beispiel-Board')));
const fileInfo = el('div', { class: 'bd-fileinfo' });
// what was found, for others
const csvBtn = el('button', { type: 'button', class: 'btn small ghost', title: tl('Alle Befunde und Netze als Tabelle (Semikolon, Dezimalkomma)'), disabled: true }, ['CSV']) as HTMLButtonElement;
const reportBtn = el('button', { type: 'button', class: 'btn small ghost', title: tl('Ziel, Lagenaufbau, Befunde der Paare und Netze als Bericht: drucken oder im Druckdialog als PDF speichern'), disabled: true }, [
  icon('download'),
  tl('Bericht'),
]) as HTMLButtonElement;
const exportInput = (): ExportInput | null =>
  data && ev && stack ? { data, ev, stack, targets, nm: names(), source: solverStatus.textContent || tl('Formeln'), date: new Date() } : null;
/** the file's name without its extension, safe as part of a file name */
const baseName = () => (data?.name ?? 'board').replace(/\.(xml|cvg|zip|gz)$/i, '').replace(/\.(xml|cvg)$/i, '').replace(/[^\w.-]+/g, '_');
csvBtn.addEventListener('click', () => {
  const x = exportInput();
  if (x) download(`layout-check-${baseName()}.csv`, boardCSV(x), 'text/csv;charset=utf-8');
});
reportBtn.addEventListener('click', () => {
  const x = exportInput();
  if (!x) return;
  // printed from a frame of its own: the browser's print dialog also saves it as PDF
  const f = el('iframe', { class: 'bd-print', title: tl('Bericht') }) as HTMLIFrameElement;
  f.srcdoc = boardReportHTML(x);
  f.addEventListener('load', () => {
    const w = f.contentWindow;
    if (!w) return;
    w.addEventListener('afterprint', () => f.remove());
    w.focus();
    w.print();
  });
  document.body.append(f);
});
const fileCard = el('section', { class: 'card' }, [
  el('div', { class: 'card-head' }, [el('h3', {}, [tl('Layout')])]),
  drop,
  fileInput,
  progress,
  fileInfo,
  el('div', { class: 'bd-row' }, [demoBtn]),
  el('div', { class: 'bd-row' }, [el('span', { class: 'muted small' }, [tl('Befunde exportieren')]), el('div', { class: 'tb-spacer' }), csvBtn, reportBtn]),
  el('p', { class: 'muted small' }, [tl('Die Datei wird nur in deinem Browser gelesen und nirgends hochgeladen. Altium, Allegro, PADS, Zuken, KiCad und andere schreiben IPC-2581 (Rev. A–C).')]),
]);

function renderFile(): void {
  if (!data) {
    fileInfo.replaceChildren();
    return;
  }
  const d = data;
  const traced = new Set<number>();
  for (let s = 0; s < d.traces.n; s++) if (!d.plane[d.traces.net[s]]) traced.add(d.traces.net[s]);
  const pairs = [...d.partner].filter((p, i) => p > i).length;
  const row = (k: string, v: string) => el('div', { class: 'bd-kv' }, [el('span', {}, [k]), el('b', {}, [v])]);
  fileInfo.replaceChildren(
    el('div', { class: 'bd-filename', title: d.name }, [d.name]),
    row(tl('Erzeugt von'), d.software || '–'),
    row(tl('Kupferlagen'), String(d.layers.length)),
    row(tl('Signalnetze'), `${traced.size}${pairs ? tl` · ${pairs} Paare` : ''}`),
    row(tl('Leiterbahn-Stücke'), String(d.traces.n)),
    row(tl('Raster'), `${L(d.grid.c, 2)} · ${(loadMs / 1000).toFixed(1)} s`),
    ...d.notes.map((n) => el('p', { class: 'bd-note' }, ['⚠ ', n])),
  );
}

// ------------------------------------------------------------------ left: stackup
const stackBody = el('div', { class: 'bd-stack' });
const editBtn = el('button', { type: 'button', class: 'btn small' }, [tl('Lagen definieren …')]);
editBtn.addEventListener('click', () => {
  if (!data || !stack) return;
  openStackupEditor(
    stack,
    unit,
    (s) => {
      stack = s;
      stackNote.edited = true;
      saveJSON(stackKey(data!.name, data!.layers.length), s);
      recompute();
      renderAll();
    },
    { fixed: true, note: tl('Die Kupferlagen kommen aus der Datei. Dicken und εr bestimmen die Abstände zu den Referenzflächen und damit die Impedanz.') },
  );
});
const toSuiteBtn = el('button', { type: 'button', class: 'btn small ghost', title: tl('Diesen Lagenaufbau für Leiterbahn, Via, Crosstalk und Kanal übernehmen') }, [tl('Für die Suite übernehmen')]);
toSuiteBtn.addEventListener('click', () => {
  if (!stack) return;
  if (!confirm(tl('Den Lagenaufbau der Suite durch den dieses Boards ersetzen?'))) return;
  // the documentation of the layer stack tab (name, remarks, solder mask) stays; vias and press cycles of other copper layers drop out
  const doc = loadStackup().doc;
  // copper share of each layer from the file: the layer stack tab presses the prepregs with it
  const fill = data && data.rasters.length === stack.cu.length ? fillRatios(data) : [];
  const cu = stack.cu.map((c, i) => ({ ...c, ...(fill[i] !== undefined && fill[i] > 0 ? { fill: Math.round(fill[i] * 100) / 100 } : {}) }));
  saveStackup(sanitizeStackup({ ...stack, cu, ...(doc ? { doc } : {}) }));
  toast(tl('Lagenaufbau übernommen: die anderen Werkzeuge rechnen jetzt damit.'));
});
const fromFileBtn = el('button', { type: 'button', class: 'btn small ghost', title: tl('Eigene Änderungen verwerfen') }, [tl('Aus der Datei')]);
fromFileBtn.addEventListener('click', () => {
  if (!data) return;
  const f = stackFromFile(data.layers, data.stack, fillRatios(data));
  stack = f.stack;
  stackNote = { guessed: f.guessed, erMissing: f.erMissing, edited: false };
  try {
    localStorage.removeItem(stackKey(data.name, data.layers.length));
  } catch {
    /* private mode */
  }
  recompute();
  renderAll();
});
/** where the solder mask comes from */
const maskNote = el('p', { class: 'muted small bd-mask-note' });
let maskFromFile = false;
function renderMaskNote(): void {
  maskNote.textContent = targets.mask > 0 ? (maskFromFile ? tl('Lötstopplack auf den Außenlagen, Dicke aus der Datei') : tl('Lötstopplack auf den Außenlagen')) : tl('Lötstopplack: ohne (0)');
}
const stackCard = el('section', { class: 'card' }, [
  el('div', { class: 'card-head' }, [el('h3', {}, [tl('Lagenaufbau')])]),
  stackBody,
  el('div', { class: 'bd-row' }, [editBtn, fromFileBtn, toSuiteBtn]),
  el('div', { class: 'bd-fields bd-etch' }, [
    numField(
      tl('Flankenätzung Δ'),
      () => targets.etch,
      (v) => (targets.etch = v),
      null,
      tl('Geätzte Leiterbahnen sind Trapeze: auf der Seite, auf der sie geätzt wurden (Kern bzw. Substrat), so breit wie in der Datei, auf der anderen um 2·Δ schmaler. 0 = rechteckig. Das Leiterbahn-Tool startet mit 12,5 µm.'),
    ),
    el('p', { class: 'muted small' }, [tl('je Seite, Trapez · 0 = rechteckig')]),
  ]),
  maskNote,
  el('div', { class: 'bd-fields bd-mask' }, [
    numField(tl('auf Substrat'), () => targets.mask, (v) => ((targets.mask = v), (maskFromFile = false)), null, tl('Dicke des Lötstopplacks auf dem Substrat und zwischen den Leiterbahnen eines Paars. 0 = ohne Lack.')),
    numField(tl('auf Leiterbahn'), () => targets.maskTr, (v) => ((targets.maskTr = v), (maskFromFile = false)), null, tl('Dicke des Lötstopplacks auf der Leiterbahn (meist dünner als auf dem Substrat).')),
    numField('εr', () => targets.maskEr, (v) => ((targets.maskEr = v), (maskFromFile = false)), '', tl('Dielektrizitätszahl des Lötstopplacks (LPI typisch 3,3–4).')),
  ]),
]);

function renderStack(): void {
  renderMaskNote();
  const on = !!(data && stack);
  for (const b of [editBtn, toSuiteBtn, fromFileBtn]) (b as HTMLButtonElement).disabled = !on;
  fromFileBtn.classList.toggle('hidden', !stackNote.edited);
  if (!data || !stack) {
    stackBody.replaceChildren(el('p', { class: 'muted small' }, [tl('Kommt aus der Datei; fehlen Dicken oder εr, gibst du sie hier ein.')]));
    return;
  }
  const s = stack;
  const z = layerZ(s);
  const rows: HTMLElement[] = [];
  s.cu.forEach((c, i) => {
    rows.push(
      el('tr', { class: 'cu' + (i === view.st.layer ? ' on' : '') }, [
        el('td', { class: 'nm', title: data!.layers[i].name }, [c.name]),
        el('td', { class: 'num' }, [L(c.t)]),
        el('td', { class: 'muted' }, [data!.layers[i].negative ? tl('negativ') : c.role === 'plane' ? tl('Referenz') : '']),
      ]),
    );
    if (i < s.diel.length)
      rows.push(el('tr', { class: 'diel' }, [el('td', {}, []), el('td', { class: 'num' }, [L(s.diel[i].h)]), el('td', { class: 'muted' }, [`εr ${fmt(s.diel[i].er, 3)}`])]));
  });
  const notes: HTMLElement[] = [];
  if (stackNote.guessed && !stackNote.edited) notes.push(el('p', { class: 'bd-warn' }, [tl('Die Datei enthält keine Dicken: gleichmäßiger Aufbau von 1,6 mm angenommen. Bitte die Lagen definieren.')]));
  else if (stackNote.erMissing && !stackNote.edited) notes.push(el('p', { class: 'bd-warn' }, [tl('εr fehlt in der Datei: 4,2 angenommen. Bitte prüfen.')]));
  stackBody.replaceChildren(
    ...notes,
    el('table', { class: 'bd-stack-table' }, [el('tbody', {}, rows)]),
    el('p', { class: 'muted small' }, [tl`Gesamt ${L(z.H)}${stackNote.edited ? tl(' · bearbeitet') : tl(' · aus der Datei')}`]),
  );
}

// ------------------------------------------------------------------ left: targets
/** a setting; suffix null: a length (mm inside), shown in the unit chosen */
function numField(label: string, get: () => number, set: (v: number) => void, suffix: string | null, title?: string): HTMLElement {
  const inp = el('input', { type: 'text', class: 'bd-num', title }) as HTMLInputElement;
  const em = el('em', {});
  const show = () => {
    inp.value = suffix === null ? fmtLen(get(), unit, 3) : fmt(get(), 4);
    em.textContent = suffix ?? UNIT_LABEL[unit];
  };
  inp.addEventListener('change', () => {
    const v = parseNum(inp.value);
    if (isFinite(v)) set(suffix === null ? fromUnit(v, unit) : v);
    targets = sanitizeTargets(targets);
    saveJSON(TARGET_KEY, targets);
    recompute();
    renderAll();
  });
  inp.addEventListener('keydown', (e) => e.key === 'Enter' && inp.blur());
  fieldSyncs.push(show);
  show();
  return el('label', { class: 'bd-field', title }, [el('span', {}, [label]), inp, em]);
}
const solverStatus = el('p', { class: 'muted small bd-solver' });
const solverToggle = toggle(
  tl('Mit dem Feldlöser nachrechnen'),
  () => solverOn,
  (v) => {
    solverOn = v;
    saveJSON(SOLVER_KEY, v);
    if (!v) refiner.stop();
    recompute();
    renderLists();
    renderSelection();
  },
  tl('Jeder Querschnitt des Boards (Lage, Breite, Referenzen, Paarabstand, Pads) wird im Hintergrund mit dem Feldlöser des Leiterbahn-Tools gerechnet, der häufigste zuerst; bis dahin gelten die Formeln.'),
);
solverToggle.root.classList.add('bd-solver-sw');
const targetCard = el('section', { class: 'card' }, [
  el('div', { class: 'card-head' }, [el('h3', {}, [tl('Ziel')])]),
  el('div', { class: 'bd-fields' }, [
    numField('Single-ended', () => targets.zse, (v) => (targets.zse = v), 'Ω'),
    numField(tl('Differenziell'), () => targets.zdiff, (v) => (targets.zdiff = v), 'Ω'),
    numField(tl('Toleranz'), () => targets.tol * 100, (v) => (targets.tol = v / 100), '± %'),
    numField(tl('Ab Länge'), () => targets.minLen, (v) => (targets.minLen = v), null, tl('Kürzere Befunde werden nicht gelistet (außer Lücken und Splits)')),
    numField(
      tl('Anstiegszeit'),
      () => targets.tr,
      (v) => (targets.tr = v),
      'ps',
      tl('10–90 % der schnellsten Flanke, etwa ein Drittel der Bitdauer (10 Gbit/s: 30 ps). Pads, Stubs, Abzweige und kurze Z-Sprünge werden nach ihrer Reflexion bei dieser Flanke bewertet und gelistet, wenn sie so stark reflektieren wie eine lange Leitung am Rand der Toleranz. 0 = jede Abweichung listen.'),
    ),
    numField(
      tl('Skew bis'),
      () => targets.skew,
      (v) => (targets.skew = v),
      'ps',
      tl('Größter Laufzeitunterschied zwischen den beiden Leitungen eines Paars, über das ganze Netz (Leiterbahnen und Vias). Üblich sind wenige ps, höchstens ein Zehntel der Anstiegszeit. 0 = nicht prüfen.'),
    ),
  ]),
  el('p', { class: 'muted small' }, [tl('Paare erkennt das Werkzeug an den Netznamen (…_P/…_N, …+/…−, …DP/…DM). Flächen- und Versorgungsnetze werden nicht bewertet.')]),
  solverToggle.root,
  solverStatus,
]);

/** how far the field solver is */
function renderSolver(): void {
  solverToggle.sync();
  if (!data || !stack) {
    solverStatus.textContent = '';
    return;
  }
  if (!solverOn) {
    solverStatus.textContent = tl('Aus: alle Werte aus den Formeln.');
    return;
  }
  const { done, total } = refiner.progress();
  solverStatus.textContent = done < total ? tl`Feldlöser rechnet: ${done} von ${total} Querschnitten, die übrigen aus den Formeln.` : tl`Alle ${total} Querschnitte mit dem Feldlöser gerechnet.`;
}

// ------------------------------------------------------------------ display
const layerSel = el('select', { class: 'bd-layer-sel' }) as HTMLSelectElement;
layerSel.addEventListener('change', () => {
  view.st.layer = Number(layerSel.value);
  layersChanged();
});
function layersChanged(): void {
  view.draw();
  renderStack();
  renderLayerPanel();
  renderLists();
  renderSelection();
  syncTitle();
}

/** which layers are drawn, whose copper lies behind them, which are reference layers */
const layerSummary = el('summary', { class: 'btn small', title: tl('Lagen ein- und ausblenden, Kupfer zeigen, Referenzlagen festlegen') });
const layerPop = el('div', { class: 'bd-layers-pop' });
const layerPanel = el('details', { class: 'bd-layers' }, [layerSummary, layerPop]) as HTMLDetailsElement;
// keep the panel inside the window (on a phone the button sits far right)
layerPanel.addEventListener('toggle', () => {
  if (!layerPanel.open) return;
  layerPop.style.left = '0px';
  const r = layerPop.getBoundingClientRect();
  const over = r.right - (document.documentElement.clientWidth - 8);
  if (over > 0) layerPop.style.left = `${-Math.min(over, r.left - 8)}px`;
});
document.addEventListener('pointerdown', (e) => {
  if (layerPanel.open && !layerPanel.contains(e.target as Node)) layerPanel.open = false;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && layerPanel.open) layerPanel.open = false;
});
function setRef(i: number, on: boolean): void {
  if (!data || !stack) return;
  stack = sanitizeStackup({ ...stack, cu: stack.cu.map((c, k) => (k === i ? { ...c, role: on ? ('plane' as const) : ('signal' as const) } : c)) });
  stackNote.edited = true;
  saveJSON(stackKey(data.name, data.layers.length), stack);
  recompute();
  renderAll();
}
function renderLayerPanel(): void {
  const d = data;
  layerPanel.classList.toggle('hidden', !d);
  if (!d) {
    layerPanel.open = false;
    return;
  }
  const nL = d.layers.length;
  const st = view.st;
  const shown = Array.from({ length: nL }, (_, i) => view.shows(i)).filter(Boolean).length;
  layerSummary.replaceChildren(tl('Lagen'), el('span', { class: 'muted' }, [` ${shown}/${nL} ▾`]));
  /** show only these layers' traces (all layers, the ones not hidden) */
  const showOnly = (vis: (i: number) => boolean) => {
    st.hidden = new Set(Array.from({ length: nL }, (_, i) => i).filter((i) => !vis(i)));
    st.layer = -1;
    layerSel.value = '-1';
    layersChanged();
  };
  const cb = (on: boolean, title: string, set: (v: boolean) => void, disabled = false) => {
    const i = el('input', { type: 'checkbox', title, ...(disabled ? { disabled: true } : {}) }) as HTMLInputElement;
    i.checked = on;
    i.addEventListener('change', () => set(i.checked));
    return el('td', { class: 'c' }, [i]);
  };
  const rows = d.layers.map((l, i) =>
    el('tr', { class: i === st.layer ? 'on' : '' }, [
      el('td', { class: 'nm', title: l.name }, [el('span', { class: 'muted' }, [`${i + 1} · `]), stack?.cu[i]?.name ?? l.name]),
      cb(view.shows(i), tl('Leiterbahnen, Pads und Befunde dieser Lage zeigen'), (v) => {
        const vis = new Set(Array.from({ length: nL }, (_, k) => k).filter((k) => view.shows(k)));
        if (v) vis.add(i);
        else vis.delete(i);
        showOnly((k) => vis.has(k));
      }),
      cb(st.copper.has(i), tl('Das Kupfer dieser Lage hinter den Leiterbahnen zeigen, nach Netz gefärbt'), (v) => {
        if (v) st.copper.add(i);
        else st.copper.delete(i);
        view.draw();
      }),
      cb(stack?.cu[i]?.role === 'plane', tl('Referenzlage: Lücken, Splits und Kanten im Kupfer dieser Lage werden als Befund gemeldet. Kupferflächen auf anderen Lagen zählen nur für die Impedanz.'), (v) => setRef(i, v), !stack),
    ]),
  );
  const all = el('button', { type: 'button', class: 'btn small ghost' }, [tl('alle')]);
  all.addEventListener('click', () => showOnly(() => true));
  const sig = el('button', { type: 'button', class: 'btn small ghost', title: tl('Nur Lagen zeigen, die keine Referenzlagen sind') }, [tl('Signallagen')]);
  sig.addEventListener('click', () => showOnly((i) => stack?.cu[i]?.role !== 'plane'));
  const noCu = el('button', { type: 'button', class: 'btn small ghost' }, [tl('kein Kupfer')]);
  noCu.addEventListener('click', () => {
    st.copper.clear();
    renderLayerPanel();
    view.draw();
  });
  layerPop.replaceChildren(
    el('table', { class: 'bd-layers-table' }, [
      el('thead', {}, [el('tr', {}, [el('th', {}, [tl('Lage')]), el('th', {}, [tl('sichtbar')]), el('th', {}, [tl('Kupfer')]), el('th', {}, [tl('Referenz')])])]),
      el('tbody', {}, rows),
    ]),
    el('div', { class: 'bd-row' }, [all, sig, noCu]),
    el('p', { class: 'muted small' }, [tl('Referenzlagen: Lücken und Splits werden nur in ihnen gesucht. Kupferflächen auf Signallagen ändern die Impedanz, eine Lücke darin ist aber keine überquerte Referenz, solange dahinter eine Referenzlage liegt.')]),
  );
}
const refsToggle = toggle(
  tl('Referenzlagen zeigen'),
  () => view.st.showRefs,
  (v) => {
    view.st.showRefs = v;
    view.draw();
  },
  tl('Hinter den Leiterbahnen das Kupfer der Lagen, auf die sie sich meist beziehen (darüber und darunter), nach Netz gefärbt'),
);
const viasToggle = toggle(tl('Vias'), () => view.st.showVias, (v) => {
  view.st.showVias = v;
  view.draw();
});
const netSearch = el('input', { type: 'search', class: 'bd-search', placeholder: tl('Netz suchen …') }) as HTMLInputElement;
netSearch.addEventListener('input', () => {
  netQuery = netSearch.value.trim();
  applyNetFilter();
});
function netFilterFor(d: BoardData | null): void {
  if (!d || !netQuery) view.st.netFilter = null;
  else {
    const q = netQuery.toLowerCase();
    const set = new Set<number>();
    d.nets.forEach((n, i) => n.toLowerCase().includes(q) && set.add(i));
    view.st.netFilter = set;
  }
}
function applyNetFilter(): void {
  netFilterFor(data);
  view.refilter();
  renderLists();
}
const unitSeg = segmented<LengthUnit>(
  [
    { value: 'mm', label: 'mm' },
    { value: 'mil', label: 'mil' },
  ],
  () => unit,
  (u) => {
    unit = u;
    try {
      localStorage.setItem(UNIT_KEY, u);
    } catch {
      /* storage blocked */
    }
    unitSeg.sync();
    renderAll();
  },
  'small',
);
function renderLayerSel(): void {
  layerSel.replaceChildren(el('option', { value: '-1' }, [tl('Alle Lagen')]));
  data?.layers.forEach((l, i) => layerSel.append(el('option', { value: String(i) }, [`${i + 1} · ${l.name}`])));
  layerSel.value = String(view.st.layer);
  layerSel.disabled = !data;
}

// ------------------------------------------------------------------ centre
const fitBtn = el('button', { type: 'button', class: 'btn icon-only', title: tl('Ganzes Board zeigen') }, [icon('fit')]);
fitBtn.addEventListener('click', () => view.fit());
const toolbar = el('div', { class: 'view-toolbar bd-toolbar' }, [
  el('label', { class: 'bd-layer' }, [el('span', { class: 'muted' }, [tl('Lage')]), layerSel]),
  layerPanel,
  refsToggle.root,
  viasToggle.root,
  el('div', { class: 'tb-spacer' }),
  fitBtn,
]);
refsToggle.root.title = tl('Das Kupfer der Lagen darüber und darunter hinter der gewählten Lage zeigen, nach Netz gefärbt');
const readout = el('div', { class: 'bd-readout', hidden: true });
const legend = el('div', { class: 'legend bd-legend', hidden: true });
const empty = el('div', { class: 'bd-empty' }, [
  el('h2', {}, [tl('Z0 und Rückstromwege direkt aus dem Layout')]),
  el('p', {}, [
    tl('Öffne eine IPC-2581-Datei deines Boards. Für jede Leiterbahn sucht das Werkzeug die Kupferflächen darüber und darunter, rechnet daraus die Impedanz und zeigt, wo sie springt: fehlende oder falsche Referenzen, überquerte Splits und Lücken, Einschnürungen, getrennte Paare, Pads, Via-Stubs und Abzweige.'),
  ]),
  el('p', { class: 'muted' }, [tl('Zuerst mit Formeln gerechnet, dann im Hintergrund jeder Querschnitt mit dem Feldlöser des Leiterbahn-Tools, mit Flankenätzung und Lötstopplack. Masse auf der eigenen Lage ist nicht darin; eine Stelle ganz genau rechnest du im Leiterbahn-Tool.')]),
]);
view.root.append(readout, legend, empty);
const center = el('main', { class: 'center' }, [el('div', { class: 'view-card bd-view-card' }, [toolbar, view.root])]);

function syncTitle(): void {
  empty.hidden = !!data;
  legend.hidden = !data;
  fitBtn.disabled = !data;
}

function renderLegend(): void {
  const t = targets.tol * 100;
  const sw = (color: string, label: string) => el('div', { class: 'bd-lg-row' }, [el('i', { style: `background:${color}` }), label]);
  legend.replaceChildren(
    el('div', { class: 'legend-title' }, [tl('Impedanz zum Ziel')]),
    el('div', { class: 'bd-lg-bar' }, BINS.map((b) => el('i', { style: `background:${b.color}` }))),
    el('div', { class: 'legend-ticks' }, [el('span', {}, [`−${fmt(3 * t, 2)} %`]), el('span', {}, [`±${fmt(t, 2)} %`]), el('span', {}, [`+${fmt(3 * t, 2)} %`])]),
    sw(NOREF_COLOR, tl('ohne Referenz')),
    sw(PLANE_TRACE_COLOR, tl('Fläche, Versorgung: nicht bewertet')),
  );
}

// hover read-out
view.onHover = (h: Hit | null) => {
  if (!h || !data) {
    readout.hidden = true;
    return;
  }
  readout.hidden = false;
  readout.replaceChildren(...describe(h));
};
view.onPick = (h: Hit | null) => {
  if (!data) return;
  view.st.selNet = h ? h.net : -1;
  view.st.selIssue = !h || !ev ? -1 : h.run >= 0 ? ev.issueOf[h.run] : h.pad >= 0 ? ev.padIssue[h.pad] : h.via >= 0 ? viaIssue(h.via) : -1;
  view.draw();
  renderLists();
  renderSelection();
};

/** the finding at a via: its return path, else its stub */
function viaIssue(via: number): number {
  const at = (k: IssueKind) => ev!.issues.findIndex((is) => is.kind === k && is.site === via);
  const r = at('retpath');
  return r >= 0 ? r : at('stub');
}

/** where the number comes from */
const source = (s: boolean | 'solver' | 'scaled' | 'formula') =>
  ' · ' + (s === true || s === 'solver' ? tl('Feldlöser') : s === 'scaled' ? tl('Formel, am Feldlöser angeglichen') : tl('Formel'));

/** what is under the pointer */
function describe(h: Hit): HTMLElement[] {
  const d = data!, T = d.traces, R = d.runs, nm = names();
  const net = h.net;
  const p = d.partner[net];
  const out: HTMLElement[] = [el('b', {}, [nm.net(net), p >= 0 ? el('span', { class: 'muted' }, [` ⇄ ${nm.net(p)}`]) : ''])];
  const flag = (is: number) => {
    if (is >= 0 && ev) out.push(el('div', { class: 'bd-ro-issue sev' + SEVERITY[ev.issues[is].kind] }, [KIND_LABEL[ev.issues[is].kind]]));
  };
  if (h.pad >= 0) {
    const pd = d.disc.pads[h.pad];
    out.push(el('div', {}, [`${nm.layer(pd.layer)} · ${tl('Pad')} ${L(pd.w)} × ${L(pd.len)}`]));
    if (!ev) return out;
    const z = ev.padZ[h.pad], sum = ev.nets.find((x) => x.net === net);
    const zt = isFinite(z) ? `${p >= 0 ? 'Zdiff' : 'Z₀'} ${ohm(z)}` : tl('ohne Referenz');
    const v = ev.model.get(pd.layer, pd.w, pd.refA, pd.refB, pd.gap, pd.pw);
    out.push(
      el('div', { class: 'bd-ro-z' }, [
        zt,
        el('span', { class: 'muted' }, [
          isFinite(z) ? source(ev.model.solved(pd.layer, pd.w, pd.refA, pd.refB, pd.gap, pd.pw)) : '',
          sum && isFinite(sum.zMed) ? tl` · Leitung ${ohm(sum.zMed)}` : '',
        ]),
      ]),
    );
    if (pd.refA >= 0) out.push(el('div', { class: 'muted' }, [`${tl('oben')}: ${refName(pd.refA, pd.netA)}, ${L(v.hA)}`]));
    if (pd.refB >= 0) out.push(el('div', { class: 'muted' }, [`${tl('unten')}: ${refName(pd.refB, pd.netB)}, ${L(v.hB)}`]));
    flag(ev.padIssue[h.pad]);
    return out;
  }
  if (h.via >= 0) {
    const v = d.disc.vias[h.via], hole = d.holes[v.hole];
    out.push(el('div', {}, [tl`Via ⌀ ${L(hole.d)}, ${nm.layer(v.from)}–${nm.layer(v.to)}`]));
    out.push(el('div', { class: 'muted' }, [tl`Signal auf ${nm.layer(v.lo)}–${nm.layer(v.hi)}`]));
    if (!ev) return out;
    out.push(
      el('div', { class: 'bd-ro-z' }, [
        ev.stubEnd[h.via] >= 0 ? tl`Stub ${L(ev.stub[h.via])} bis ${nm.layer(ev.stubEnd[h.via])}, λ/4 bei ${fmt(ev.stubF[h.via], 3)} GHz` : tl('kein Stub'),
      ]),
    );
    const rp = ev.issues.find((is) => is.kind === 'retpath' && is.site === h.via);
    if (rp) out.push(el('div', { class: 'muted' }, [issueText(rp, nm)]));
    flag(ev.issues.findIndex((is) => is.kind === 'stub' && is.site === h.via));
    flag(ev.issues.findIndex((is) => is.kind === 'retpath' && is.site === h.via));
    return out;
  }
  const s = h.seg;
  out.push(el('div', {}, [`${nm.layer(T.layer[s])} · ${tl('Breite')} ${L(T.w[s])}`]));
  if (h.run < 0 || !ev) {
    out.push(el('div', { class: 'muted' }, [d.plane[net] ? tl('Flächen- oder Versorgungsnetz, nicht bewertet') : tl('nicht bewertet')]));
    return out;
  }
  const i = h.run;
  const cp = ev.cpw[i];
  const v = ev.model.get(T.layer[s], T.w[s], R.refA[i], R.refB[i], R.gap[i], R.pw[i], cp);
  const kind = { ms: 'Microstrip', ems: tl('Microstrip, überdeckt'), sl: 'Stripline', none: tl('ohne Referenz') }[v.kind];
  const zt = p >= 0 ? (isFinite(v.zd) ? `Zdiff ${ohm(v.zd)} (${tl('Spalt')} ${L(R.gap[i])})` : tl`Zdiff ≈ ${ohm(2 * v.z)} (${tl('nicht gekoppelt')})`) : `Z₀ ${ohm(v.z)}`;
  out.push(el('div', { class: 'bd-ro-z' }, [zt, el('span', { class: 'muted' }, [` · ${kind}`, v.kind !== 'none' ? source(ev.model.source(T.layer[s], T.w[s], R.refA[i], R.refB[i], R.gap[i], R.pw[i], cp)) : ''])]));
  const side = (ref: number, rn: number, hh: number, edge: number, lab: string) =>
    el('div', { class: 'muted' }, [
      `${lab}: `,
      ref >= 0 ? `${refName(ref, rn)}, ${L(hh)}` : '–',
      ref >= 0 && edge < FAR ? tl` · Kante ${L(Math.max(0, edge))}` : '',
    ]);
  out.push(side(R.refA[i], R.netA[i], v.hA, R.edgeA[i], tl('oben')), side(R.refB[i], R.netB[i], v.hB, R.edgeB[i], tl('unten')));
  if (cp) {
    // the copper of a plane net beside it on its own layer: in the impedance
    // as measured (the model takes them on a grid of a few percent)
    const [g1, n1, g2] = R.sgB[i] < R.sgA[i] ? [R.sgB[i], R.snB[i], R.sgA[i]] : [R.sgA[i], R.snA[i], R.sgB[i]];
    const gnd = nm.net(n1);
    const gaps = isFinite(cp.g2) ? `${L(g1)} / ${L(g2)}` : tl`${L(g1)}, einseitig`;
    out.push(el('div', { class: 'muted' }, [tl`koplanar: ${gnd}, Abstand ${gaps}`]));
  }
  flag(ev.issueOf[i]);
  return out;
}

// ------------------------------------------------------------------ right: selection, findings, nets
const selCard = el('section', { class: 'card bd-sel', hidden: true });
const tabSeg = segmented<'issues' | 'nets'>(
  [
    { value: 'issues', label: tl('Befunde') },
    { value: 'nets', label: tl('Netze') },
  ],
  () => tab,
  (v) => {
    tab = v;
    tabSeg.sync();
    renderLists();
  },
  'full tabs',
);
const chips = el('div', { class: 'bd-chips' });
const list = el('div', { class: 'bd-list' });
const listCard = el('section', { class: 'card bd-list-card' }, [tabSeg.root, netSearch, chips, list]);

const LIST_MAX = 400;

function renderLists(): void {
  tabSeg.sync();
  if (!data || !ev) {
    chips.replaceChildren();
    list.replaceChildren(el('p', { class: 'muted small' }, [tl('Noch kein Layout geladen.')]));
    return;
  }
  const nm = names();
  const filt = view.st.netFilter;
  if (tab === 'issues') {
    // pads, stubs and tees of single-ended nets only when the nets are filtered
    const here = (is: Issue) => (!filt || filt.has(is.net)) && view.shows(is.layer);
    const minor = filt ? 0 : ev.issues.filter((is) => is.minor && here(is)).length;
    const counts = new Map<IssueKind, number>();
    for (const is of ev.issues) if (here(is) && (filt || !is.minor)) counts.set(is.kind, (counts.get(is.kind) ?? 0) + 1);
    chips.hidden = false;
    chips.replaceChildren(
      ...ISSUE_ORDER.filter((k) => counts.get(k)).map((k) => {
        const b = el('button', { type: 'button', class: `bd-chip sev${SEVERITY[k]}${kinds.has(k) ? ' on' : ''}`, title: KIND_HELP[k] }, [KIND_LABEL[k], el('b', {}, [String(counts.get(k))])]);
        b.addEventListener('click', () => {
          if (kinds.has(k)) kinds.delete(k);
          else kinds.add(k);
          view.draw();
          renderLists();
        });
        return b;
      }),
    );
    const shown = ev.issues.map((is, i) => [is, i] as const).filter(([is]) => kinds.has(is.kind) && here(is) && (filt || !is.minor));
    const more = minor ? [el('p', { class: 'muted small' }, [tl`Dazu ${minor} Pads, Vias und Abzweige auf Einzelleitungen (an fast jedem Pin einer): filtere nach Netz, um sie zu sehen.`])] : [];
    if (!shown.length) {
      list.replaceChildren(
        el('p', { class: 'muted small' }, [
          ev.issues.length ? tl('Keine Befunde in dieser Auswahl.') : tl('Keine Befunde: alle Leiterbahnen haben durchgehend eine Referenz und springen nicht in der Impedanz.'),
        ]),
        ...more,
      );
      return;
    }
    // a long list: the first of each kind, so that every kind shown has its share
    const per = new Map<IssueKind, number>();
    for (const [is] of shown) per.set(is.kind, (per.get(is.kind) ?? 0) + 1);
    const cap = shown.length > LIST_MAX ? Math.max(20, Math.floor(LIST_MAX / per.size)) : Infinity;
    const rows: HTMLElement[] = [];
    const seen = new Map<IssueKind, number>();
    for (const [is, i] of shown) {
      const n = (seen.get(is.kind) ?? 0) + 1;
      seen.set(is.kind, n);
      if (n > cap) continue;
      const row = el('button', { type: 'button', class: `bd-item sev${SEVERITY[is.kind]}${i === view.st.selIssue ? ' on' : ''}`, title: KIND_HELP[is.kind] }, [
        el('div', { class: 'bd-item-head' }, [el('i', { class: 'dot' }), el('b', {}, [KIND_LABEL[is.kind]]), el('span', { class: 'bd-net' }, [nm.net(is.net)]), el('span', { class: 'muted' }, [nm.layer(is.layer)])]),
        el('div', { class: 'bd-item-text' }, [issueText(is, nm)]),
      ]);
      row.addEventListener('click', () => pickIssue(i));
      rows.push(row);
      if (n === cap && per.get(is.kind)! > cap) {
        const k = is.kind;
        const only = el('button', { type: 'button', class: 'btn small ghost' }, [tl('nur diese Art zeigen')]);
        only.addEventListener('click', () => {
          kinds.clear();
          kinds.add(k);
          view.draw();
          renderLists();
        });
        rows.push(el('div', { class: 'bd-more muted small' }, [el('span', {}, [tl`… und ${per.get(k)! - cap} weitere: ${KIND_LABEL[k]}`]), only]));
      }
    }
    list.replaceChildren(...rows, ...more);
  } else {
    chips.hidden = true;
    const rows = ev.nets
      .filter((s) => (!filt || filt.has(s.net)) && s.layers.some((l) => view.shows(l)))
      .map((s) => ({ s, dev: Math.abs(s.zMed / (s.diff ? targets.zdiff : targets.zse) - 1) }))
      .sort((a, b) => b.s.issues - a.s.issues || (isFinite(b.dev) ? b.dev : 9) - (isFinite(a.dev) ? a.dev : 9));
    list.replaceChildren(
      el('div', { class: 'bd-nethead muted' }, [el('span', {}, [tl('Netz')]), el('span', {}, [tl('Z (Median)')]), el('span', {}, [tl('Bereich')]), el('span', {}, ['⚠'])]),
      ...rows.slice(0, LIST_MAX).map(({ s }) => {
        const tz = s.diff ? targets.zdiff : targets.zse;
        const b = binOf(s.zMed, tz, targets.tol);
        const row = el('button', { type: 'button', class: 'bd-netrow' + (view.st.selNet === s.net ? ' on' : '') }, [
          el('span', { class: 'bd-net', title: nm.net(s.net) }, [nm.net(s.net), s.diff ? el('i', { class: 'muted' }, [' ⇄']) : '']),
          el('span', { class: 'bd-z', style: `color:${b < 0 ? NOREF_COLOR : BINS[b].color}` }, [ohm(s.zMed)]),
          el('span', { class: 'muted' }, [isFinite(s.zMin) ? `${fmt(s.zMin, 3)}–${fmt(s.zMax, 3)}` : '–']),
          el('span', {}, [s.issues ? String(s.issues) : '']),
        ]);
        row.addEventListener('click', () => pickNet(s.net, true));
        return row;
      }),
      ...(rows.length > LIST_MAX ? [el('p', { class: 'muted small' }, [tl`… und ${rows.length - LIST_MAX} weitere.`])] : []),
    );
  }
}

function pickIssue(i: number): void {
  if (!ev || !data) return;
  const is = ev.issues[i];
  view.st.selIssue = i;
  view.st.selNet = is.net;
  if (!view.shows(is.layer)) {
    if (view.st.layer >= 0) {
      view.st.layer = is.layer;
      layerSel.value = String(is.layer);
    } else view.st.hidden.delete(is.layer);
    renderStack();
    renderLayerPanel();
  }
  view.focus(is.box);
  renderLists();
  renderSelection();
}

function netBox(net: number): [number, number, number, number] | null {
  const T = data!.traces;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let s = 0; s < T.n; s++) {
    if (T.net[s] !== net) continue;
    for (const k of [0, 2]) {
      x0 = Math.min(x0, T.xy[4 * s + k]);
      x1 = Math.max(x1, T.xy[4 * s + k]);
      y0 = Math.min(y0, T.xy[4 * s + k + 1]);
      y1 = Math.max(y1, T.xy[4 * s + k + 1]);
    }
  }
  return isFinite(x0) ? [x0, y0, x1, y1] : null;
}

function pickNet(net: number, zoom: boolean): void {
  view.st.selNet = net;
  view.st.selIssue = -1;
  const b = zoom ? netBox(net) : null;
  if (b) view.focus(b);
  else view.draw();
  renderLists();
  renderSelection();
}

/** the selected net: per layer its width, impedance and references */
function renderSelection(): void {
  const net = view.st.selNet;
  if (!data || !ev || net < 0) {
    selCard.hidden = true;
    return;
  }
  selCard.hidden = false;
  const d = data, T = d.traces, R = d.runs, nm = names();
  const p = d.partner[net];
  const sum = ev.nets.find((s) => s.net === net);
  const stretchOf = (i: number): Stretch => {
    const coupled = ev!.coupled[i] > 0;
    return { layer: T.layer[R.seg[i]], w: T.w[R.seg[i]], refA: R.refA[i], refB: R.refB[i], gap: coupled ? R.gap[i] : -1, pw: coupled ? R.pw[i] : 0, cpw: ev!.cpw[i] };
  };
  const per = new Map<number, { len: number; w: Map<number, number>; refs: Map<string, number>; cuts: Map<string, { len: number; run: number }> }>();
  for (let i = 0; i < R.n; i++) {
    const s = R.seg[i];
    if (T.net[s] !== net) continue;
    const l = Math.hypot(T.xy[4 * s + 2] - T.xy[4 * s], T.xy[4 * s + 3] - T.xy[4 * s + 1]) * (R.t1[i] - R.t0[i]);
    let a = per.get(T.layer[s]);
    if (!a) per.set(T.layer[s], (a = { len: 0, w: new Map(), refs: new Map(), cuts: new Map() }));
    a.len += l;
    a.w.set(T.w[s], (a.w.get(T.w[s]) ?? 0) + l);
    const ref = [R.refA[i] >= 0 ? refName(R.refA[i], R.netA[i]) : '', R.refB[i] >= 0 ? refName(R.refB[i], R.netB[i]) : ''].filter(Boolean).join(' + ') || tl('keine');
    a.refs.set(ref, (a.refs.get(ref) ?? 0) + l);
    // the cross-sections of the net: same width, references and coupling
    if (R.refA[i] >= 0 || R.refB[i] >= 0) {
      const st = stretchOf(i);
      const key = `${st.w}|${st.refA}|${st.refB}|${st.gap}|${st.pw}|${st.cpw ? `${st.cpw.g}|${st.cpw.g2}|${st.cpw.wg}` : ''}`;
      const c = a.cuts.get(key);
      if (c) c.len += l;
      else a.cuts.set(key, { len: l, run: i });
    }
  }
  // the trace tool gets the selected finding's stretch, else the longest cross-section on the layer shown
  let cut: Stretch | null = null, cutText = '';
  const iss = view.st.selIssue >= 0 ? ev.issues[view.st.selIssue] : null;
  if (iss && iss.net === net && iss.kind === 'pad' && iss.site !== undefined) {
    const pd = d.disc.pads[iss.site];
    if (pd.refA >= 0 || pd.refB >= 0) {
      cut = { layer: pd.layer, w: pd.w, refA: pd.refA, refB: pd.refB, gap: pd.gap, pw: pd.gap >= 0 ? pd.pw : 0 };
      cutText = tl('Dieses Pad im Leiterbahn-Tool rechnen');
    }
  } else if (iss && iss.net === net) {
    const r = iss.runs.find((i) => R.refA[i] >= 0 || R.refB[i] >= 0);
    if (r !== undefined) {
      cut = stretchOf(r);
      cutText = tl('Diese Stelle im Leiterbahn-Tool rechnen');
    }
  }
  if (!cut) {
    const layers = [...per].filter(([, a]) => a.cuts.size > 0).sort((x, y) => (y[0] === view.st.layer ? 1 : 0) - (x[0] === view.st.layer ? 1 : 0) || y[1].len - x[1].len);
    if (layers.length) {
      const [l, a] = layers[0];
      cut = stretchOf([...a.cuts.values()].sort((x, y) => y.len - x.len)[0].run);
      cutText = tl`Längsten Abschnitt auf ${nm.layer(l)} im Leiterbahn-Tool rechnen`;
    }
  }
  const cutParams = cut && stack ? traceParams(stack, cut, procOf(targets)) : null;
  const top = (m: Map<string | number, number>) => [...m].sort((x, y) => y[1] - x[1]);
  const close = el('button', { type: 'button', class: 'btn icon-only small ghost', title: tl('Auswahl aufheben') }, ['×']);
  close.addEventListener('click', () => {
    view.st.selNet = -1;
    view.st.selIssue = -1;
    view.draw();
    renderSelection();
    renderLists();
  });
  const layersBox = [...per].sort((a, b) => a[0] - b[0]).map(([l, a]) =>
    el('div', { class: 'bd-sel-layer' }, [
      el('div', {}, [el('b', {}, [nm.layer(l)]), el('span', { class: 'muted' }, [` · ${L(a.len, 3)}`])]),
      el('div', { class: 'muted small' }, [tl('Breite') + ' ' + top(a.w).slice(0, 3).map(([w]) => L(Number(w))).join(', ')]),
      el('div', { class: 'muted small' }, [tl('Referenz') + ': ' + top(a.refs).slice(0, 2).map(([r]) => r).join(' · ')]),
    ]),
  );
  // the net's discontinuities: pads, via stubs, branches
  const disc: HTMLElement[] = [];
  const padZ = d.disc.pads.map((pd, i) => (pd.net === net && !pd.via ? ev!.padZ[i] : NaN)).filter((z) => isFinite(z));
  if (padZ.length === 1) disc.push(el('div', {}, [tl`Ein Pad: ${ohm(padZ[0])}`]));
  else if (padZ.length) disc.push(el('div', {}, [tl`${padZ.length} Pads: ${fmt(Math.min(...padZ), 3)}–${fmt(Math.max(...padZ), 3)} Ω`]));
  let sv = -1, nv = 0;
  d.disc.vias.forEach((v, i) => {
    if (v.net !== net) return;
    nv++;
    if (sv < 0 || ev!.stub[i] > ev!.stub[sv]) sv = i;
  });
  if (nv)
    disc.push(
      el('div', {}, [
        sv >= 0 && ev.stubEnd[sv] >= 0
          ? nv === 1
            ? tl`Ein Via, Stub ${L(ev.stub[sv])} (λ/4 bei ${fmt(ev.stubF[sv], 3)} GHz)`
            : tl`${nv} Vias, längster Stub ${L(ev.stub[sv])} (λ/4 bei ${fmt(ev.stubF[sv], 3)} GHz)`
          : nv === 1
            ? tl('Ein Via ohne Stub')
            : tl`${nv} Vias ohne Stub`,
      ]),
    );
  const br = d.disc.branches.filter((b) => b.net === net);
  if (br.length === 1) disc.push(el('div', {}, [br[0].kind === 'open' ? tl`Ein offenes Ende, ${L(br[0].stub)}` : tl`Ein Abzweig, ${L(br[0].stub)}`]));
  else if (br.length) disc.push(el('div', {}, [tl`${br.length} Abzweige oder offene Enden, längster ${L(Math.max(...br.map((b) => b.stub)))}`]));
  // delay along the net, and against the partner
  const sk = sum && isFinite(sum.skew) ? tl` · Skew ${signedPs(sum.skew)} ps` : '';
  const delayLine =
    sum && sum.delay > 0
      ? el('div', { class: 'bd-sel-delay small ' + (Math.abs(sum.skew) > targets.skew && targets.skew > 0 ? 'bd-hot' : 'muted'), title: tl('Laufzeit über alle Leiterbahnen und die Via-Hülsen zwischen den benutzten Lagen; Skew gegen die Partnerleitung') }, [
          tl`Laufzeit ${fmt(sum.delay, 4)} ps (${L(sum.path, 4)})` + sk,
        ])
      : '';
  const discBox = disc.length ? el('div', { class: 'bd-sel-layer' }, [el('b', {}, [tl('Diskontinuitäten')]), el('div', { class: 'muted small' }, disc)]) : '';
  const toTrace = cutParams
    ? el('a', { class: 'btn small ghost', href: traceHref(cutParams, unit), title: tl('Öffnet den Querschnitt dieses Abschnitts (Breite, Abstände, εr aus dem Lagenaufbau) als neues Profil im Leiterbahn-Tool, mit dem Feldlöser statt der Näherungsformel') }, [cutText])
    : el('p', { class: 'muted small' }, [tl('Ohne Referenzfläche gibt es keinen Querschnitt zum Nachrechnen.')]);
  selCard.replaceChildren(
    el('div', { class: 'card-head' }, [el('h3', {}, [tl('Netz')]), close]),
    el('div', { class: 'bd-sel-name' }, [nm.net(net), p >= 0 ? el('span', { class: 'muted' }, [` ⇄ ${nm.net(p)}`]) : '']),
    sum
      ? el('div', { class: 'bd-sel-z' }, [
          el('b', {}, [ohm(sum.zMed)]),
          el('span', { class: 'muted' }, [` ${p >= 0 ? tl('differenziell') : 'single-ended'} · ${isFinite(sum.zMin) ? `${fmt(sum.zMin, 3)}–${fmt(sum.zMax, 3)} Ω` : ''} · ${L(sum.len, 3)}`]),
        ])
      : el('p', { class: 'muted small' }, [d.plane[net] ? tl('Flächen- oder Versorgungsnetz, nicht bewertet') : tl('nicht bewertet')]),
    delayLine,
    ...layersBox,
    discBox,
    toTrace,
    tdrBox(net),
  );
}

/**
 * The net's path as a channel for the channel tool's TDR, from either end:
 * its pieces with the impedance and delay found here, vias as delay, branches
 * and via stubs as open stubs. What it can and cannot say is in its tooltip.
 */
function tdrBox(net: number): HTMLElement | string {
  if (!data || !ev || !stack) return '';
  // a pair from its first line (the partner runs alongside)
  const p0 = data.partner[net];
  const lead = p0 >= 0 && p0 < net ? p0 : net;
  let path: NetPath | null = null;
  try {
    path = netPath(data, ev, stack, lead);
  } catch {
    path = null;
  }
  if (!path) return '';
  const nm = names();
  const pnames = { layer: (l: number) => nm.layer(l), pad: tl('Pad'), branch: tl('Abzweig'), viastub: tl('Via-Stub') };
  const ports = linkPorts(targets);
  const endName = (i: 0 | 1) => path!.ends[i] || (i === 0 ? tl('Ende 1') : tl('Ende 2'));
  const link = (rev: boolean) => {
    const p = rev ? { ...path!, pieces: [...path!.pieces].reverse(), ends: [path!.ends[1], path!.ends[0]] as [string, string] } : path!;
    const [a, b] = rev ? [endName(1), endName(0)] : [endName(0), endName(1)];
    const lines = pathChain(p, pnames, ports.rise);
    const href = channelHref({ name: `TDR ${nm.net(lead)}${path!.diff ? ` ⇄ ${nm.net(data!.partner[lead])}` : ''} (${a} → ${b})`.slice(0, 60), diff: path!.diff, ...ports, lines });
    return el('a', { class: 'btn small ghost', href, target: '_blank', rel: 'noopener', title: tl`TDR von ${a} aus: ${lines.length} Elemente im Kanal-Tool` }, [tl`ab ${a}`]);
  };
  const facts = [tl`Pfad ${L(path.len, 3)}`, path.vias ? (path.vias === 1 ? tl('ein Via') : tl`${path.vias} Vias`) : '', path.off > 0.05 ? tl`${L(path.off, 2)} abseits (Stiche)` : ''].filter(Boolean).join(' · ');
  const warn = path.noref > 0.2 * path.len ? el('div', { class: 'bd-hot small' }, [tl`${L(path.noref, 2)} ohne Referenz: Z dort unbestimmt, im Kanal aus den Nachbarn`]) : '';
  return el(
    'div',
    {
      class: 'bd-sel-layer bd-tdr',
      title: tl(
        'Der Pfad des Netzes zwischen seinen Enden als Kette im Kanal-Tool: jedes Stück mit Impedanz, εeff und tan δ aus diesem Check, Vias nur mit ihrer Laufzeit, Abzweige und ungenutzte Via-Enden als offene Stiche. Die Stufen der TDR-Kurve sind so genau wie die Impedanzen hier (Formeln und Feldlöser, 1–2 %), Orte und Laufzeiten wie εeff. Pads, Vias und Stiche sind Abschätzungen; Treiber, Gehäuse, Stecker und Empfänger fehlen, die Enden sind mit den Zielwerten abgeschlossen. Die Fertigung streut Z meist um ±10 %.',
      ),
    },
    [
      el('b', {}, [tl('TDR im Kanal-Tool')]),
      el('div', { class: 'muted small' }, [facts]),
      warn,
      el('div', { class: 'bd-tdr-btns' }, [link(false), link(true)]),
    ],
  );
}

// ------------------------------------------------------------------ page
const header = el('header', { class: 'app-header' }, [
  el('div', { class: 'brand' }, [
    el('div', { class: 'logo', html: `<svg viewBox="0 0 32 32"><path d="M4 26h24" class="g"/><path d="M4 8h8l4 6h12" class="w"/><path d="M4 17h9l3-3" class="w"/></svg>` }),
    el('div', {}, [el('div', { class: 'brand-name' }, ['Impedance Studio']), el('div', { class: 'brand-sub' }, [tl('Layout: Z0 und Referenzen aus IPC-2581')])]),
    suiteNav('board'),
  ]),
  el('div', { class: 'header-tools' }, [el('div', { class: 'hgroup' }, [el('span', { class: 'hlabel' }, [tl('Einheit')]), unitSeg.root])]),
]);
const app = el('div', { class: 'app bd-app' }, [
  header,
  el('div', { class: 'layout' }, [el('aside', { class: 'left' }, [fileCard, stackCard, targetCard]), center, el('aside', { class: 'right' }, [selCard, listCard])]),
]);
document.getElementById('app')!.replaceWith(app);
sitePage(app, tl('Impedance Studio – Layout-Check'));

// a file dropped anywhere on the page
app.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  app.classList.add('dropping');
});
app.addEventListener('dragleave', (e) => {
  if (e.target === app || !(e.relatedTarget instanceof Node) || !app.contains(e.relatedTarget)) app.classList.remove('dropping');
});
app.addEventListener('drop', (e) => {
  e.preventDefault();
  app.classList.remove('dropping');
  const f = e.dataTransfer?.files?.[0];
  if (f) load(f, f.name);
});

function renderAll(): void {
  renderFile();
  csvBtn.disabled = reportBtn.disabled = !data;
  renderStack();
  renderLayerSel();
  renderLayerPanel();
  renderLegend();
  syncTitle();
  renderLists();
  renderSelection();
  refsToggle.sync();
  viasToggle.sync();
  unitSeg.sync();
  for (const f of fieldSyncs) f();
}
renderAll();
