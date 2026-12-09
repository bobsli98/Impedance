// Left panel of the channel page: single-ended or differential and the port
// impedance, the chain of elements (trace and via profiles of the project,
// lines with own values, lumped parts) and the signal.

import type { ChStore, NewElement } from '../store';
import type { ChEval, ElState } from '../evaluate';
import type { ChElement, LineEl, PartEl, TraceEl, XtDir } from '../types';
import type { Project } from '../../suite/project';
import type { Stackup } from '../../suite/stackup';
import { traceName, traceIsDiff, viaAutoName, xtalkName, updateProject } from '../../suite/project';
import { traceEffective, viaEffective, xtalkEffective } from '../../suite/effective';
import { victimOf } from '../../xtalk/geometry';
import { fmt } from '../../app/units';
import { el, segmented, toggle } from '../../ui/dom';
import { NumRow, type NumSpec } from '../../via/ui/numrow';
import { tl, dec } from '../../i18n';

export interface Catalog {
  traces: { id: string; name: string; diff: boolean; layer: number | null }[];
  vias: { id: string; name: string; diff: boolean; entry: number | null; exit: number | null }[];
  /** crosstalk profiles: whether the victim is a pair, its layer, the profile's coupled length */
  xtalks: { id: string; name: string; diff: boolean; layer: number | null; len: number }[];
}

export function catalogOf(prj: Pick<Project, 'traces' | 'vias'> & { xtalks?: Project['xtalks'] }, s: Stackup): Catalog {
  return {
    xtalks: (prj.xtalks ?? []).map((x) => {
      const e = xtalkEffective(x, s);
      return { id: x.id, name: xtalkName(x, s), diff: victimOf(e.params).diff, layer: e.idx2 ?? e.idx, len: e.params.len };
    }),
    traces: prj.traces.map((t) => {
      const e = traceEffective(t, s);
      return { id: t.id, name: traceName(t, s), diff: traceIsDiff(e.params), layer: e.idx };
    }),
    vias: prj.vias.map((v) => {
      const { stack, params } = viaEffective(v, s);
      const shared = v.mode === 'shared';
      return { id: v.id, name: v.name || viaAutoName({ params }, stack), diff: params.diff, entry: shared ? params.entry : null, exit: shared ? params.exit : null };
    }),
  };
}

const PART_PRESETS: { name: string; c: number; l: number; r: number; title: string }[] = [
  { name: tl('Koppelkondensator'), c: 0.3, l: 0.5, r: 0, title: tl('AC-Koppelkondensator 0402 mit Pads: Padkapazität und Bauteil-ESL (die Kapazität selbst ist bei diesen Frequenzen ein Kurzschluss)') },
  { name: tl('ESD-Schutz'), c: 0.35, l: 0, r: 0, title: tl('ESD-Schutzdiode: Sperrschichtkapazität nach Masse') },
  { name: 'Pad', c: 0.15, l: 0, r: 0, title: tl('Bestückungs- oder Testpad: Querkapazität') },
  { name: tl('Serienwiderstand'), c: 0.1, l: 0.4, r: 22, title: tl('Serienwiderstand 0402 (z. B. Quellabschluss) mit Pads') },
  { name: tl('Bonddraht'), c: 0, l: 1, r: 0, title: tl('Bonddraht, ~1 nH je mm') },
];

const LINE_PRESETS: { name: string; z: number; zd: number; eeff: number; len: number; tand: number; ac: number; title: string }[] = [
  { name: tl('Steckverbinder'), z: 50, zd: 100, eeff: 3, len: 8, tand: 0.01, ac: 0, title: tl('Board-to-Board- oder Kantensteckverbinder') },
  { name: tl('Koaxkabel'), z: 50, zd: 100, eeff: 2.1, len: 300, tand: 0.0003, ac: 0.4, title: tl('Koaxial- bzw. Twinax-Kabel (PE-Dielektrikum), Leiterdämpfung ~0,4 dB/m bei 1 GHz') },
  { name: tl('Gehäuse'), z: 50, zd: 100, eeff: 3.8, len: 3, tand: 0.01, ac: 20, title: tl('Leitung im Gehäuse/Substrat eines Bausteins: schmale Leiter, ~20 dB/m bei 1 GHz') },
];

/** copper foils and their RMS roughness (µm) */
const FOILS: { name: string; rq: number; title: string }[] = [
  { name: tl('glatt (ideal)'), rq: 0, title: tl('Ohne Rauheit: nur der Skin-Effekt') },
  { name: 'HVLP', rq: 0.35, title: tl('Hyper Very Low Profile, R_z ≈ 1,5–2 µm') },
  { name: 'VLP', rq: 0.6, title: tl('Very Low Profile, R_z ≈ 3 µm') },
  { name: 'RTF', rq: 1, title: tl('Reverse Treated Foil, R_z ≈ 5 µm') },
  { name: 'Standard (ED)', rq: 2, title: tl('Elektrolytisch abgeschiedene Standardfolie, R_z ≈ 8–10 µm') },
];

interface Card {
  root: HTMLElement;
  sync: () => void;
}

export class ChControls {
  readonly root: HTMLElement;
  private rows: NumRow[] = [];
  private chain = el('div', { class: 'ch-chain' });
  private cards = new Map<string, Card>();
  /** the elements the cards were built for (none yet: not even an empty chain) */
  private sig: string | null = null;
  private addNote = el('div', { class: 'hint-line ch-add-note' });
  /** shown while the project has no trace or via profiles to put into the chain */
  private profNote = el('div', { class: 'hint-line ch-prof-note' });
  private profSig = '';
  private diffSeg: { root: HTMLElement; sync: () => void };
  private condSw: { root: HTMLElement; sync: () => void };
  private foil = el('select', { class: 'ch-foil-sel', title: tl('Kupferfolie: setzt die Rauheit') }) as HTMLSelectElement;
  private foilRow: HTMLElement;
  /** the layer stack tab's frequency for εr and tan δ, when it differs from f_ref */
  private fRefNote = el('div', { class: 'ch-fref-note' });
  private stackFreq: number | null = null;
  private ev: ChEval | null = null;
  private cat: Catalog = { traces: [], vias: [], xtalks: [] };
  private hi: string | null = null;
  selected: string | null = null;
  onHover: (id: string | null) => void = () => {};
  onSelect: (id: string | null) => void = () => {};
  onRelease: () => void = () => {};

  constructor(private store: ChStore) {
    const s = store;
    this.diffSeg = segmented<'se' | 'diff'>(
      [
        { value: 'se', label: 'Single-ended', title: tl('Eine Leitung gegen Masse') },
        { value: 'diff', label: tl('Differenziell'), title: tl('Paare: differenzielle Impedanz, Sdd-Parameter') },
      ],
      () => (s.params.diff ? 'diff' : 'se'),
      (v) => s.setParams({ diff: v === 'diff' }, true),
      'full',
    );
    this.condSw = toggle(tl('Leiterverluste'), () => s.params.cond, (v) => s.setParams({ cond: v }, true), tl('Skin-Effekt und Rauheit der Leiter (aus dem Feld der Leiterbahn-Profile)'));
    this.foil.append(el('option', { value: '' }, [tl('eigene')]), ...FOILS.map((f, i) => el('option', { value: String(i), title: f.title }, [`${f.name} · ${fmt(f.rq, 2)} µm`])));
    this.foil.addEventListener('change', () => {
      const f = FOILS[Number(this.foil.value)];
      if (this.foil.value !== '' && f) s.setParams({ rq: f.rq }, true);
    });
    this.foilRow = el('div', { class: 'ch-foil' }, [el('span', { class: 'lbl' }, [tl('Kupferfolie')]), this.foil]);
    const add = (label: string, title: string, f: () => void) => el('button', { type: 'button', class: 'btn ghost ch-add', title, onclick: f }, ['+ ', label]);
    const chainCard = el('section', { class: 'card ch-chain-card' }, [
      el('header', { class: 'card-head' }, [el('h3', {}, [tl('Kette')]), el('span', { class: 'hint ch-chain-hint' }, ['Port 1 → Port 2'])]),
      this.chain,
      el('div', { class: 'ch-adds' }, [
        add(tl('Leiterbahn'), tl('Ein Leiterbahn-Profil des Projekts mit einer Länge'), () => this.addTrace()),
        add('Via', tl('Ein Via-Profil des Projekts'), () => this.addVia()),
        add(tl('Leitung'), tl('Eine Leitung mit eigenen Werten: Steckverbinder, Kabel, Gehäuse'), () => this.addLine()),
        add(tl('Bauteil'), tl('Konzentriert: Querkapazität, Serien-L und -R (Pads, Koppelkondensator, ESD)'), () => this.addPart()),
      ]),
      this.addNote,
      this.profNote,
    ]);
    this.root = el('div', { class: 'controls' }, [
      el('section', { class: 'card' }, [
        el('header', { class: 'card-head' }, [el('h3', {}, [tl('Kanal')])]),
        this.diffSeg.root,
        this.row({
          sym: 'Z_P', label: () => (s.params.diff ? tl('Port-Impedanz differenziell') : tl('Port-Impedanz')), kind: 'ohm', min: 20, max: 150, hardMin: 1, hardMax: 2000,
          title: tl('Quelle und Last an beiden Enden des Kanals'),
          get: () => (s.params.diff ? s.params.zRefDiff : s.params.zRef),
          set: (v) => s.setParams(s.params.diff ? { zRefDiff: v } : { zRef: v }),
        }),
      ]),
      chainCard,
      el('section', { class: 'card' }, [
        el('header', { class: 'card-head' }, [el('h3', {}, ['Signal'])]),
        this.row({ sym: 'R', label: tl('Datenrate (NRZ)'), kind: 'gbps', min: 1, max: 64, log: true, hardMin: 0.1, hardMax: 224, title: tl('Datenrate; die Nyquist-Frequenz ist die Hälfte'), get: () => s.params.rate, set: (v) => s.setParams({ rate: v }) }),
        this.row({ sym: 't_r', label: tl('Anstiegszeit 10–90 %'), kind: 'ps', min: 10, max: 200, log: true, hardMin: 5, hardMax: 2000, title: tl('Flanke der Quelle für TDR, Sprungantwort und Auge'), get: () => s.params.rise, set: (v) => s.setParams({ rise: v }) }),
        this.row({ sym: 'f_max', label: tl('Frequenzbereich bis'), kind: 'freq', min: 1, max: 80, log: true, hardMin: 0.1, hardMax: 200, advanced: true, get: () => s.params.fMax, set: (v) => s.setParams({ fMax: v }) }),
      ]),
      el('section', { class: 'card' }, [
        el('header', { class: 'card-head' }, [el('h3', {}, [tl('Verluste')])]),
        this.condSw.root,
        this.foilRow,
        this.row({
          sym: 'R_q', label: tl('Rauheit (RMS)'), kind: 'um', min: 0, max: 3, hardMin: 0, hardMax: 10,
          title: tl('RMS-Rauheit der Kupferoberflächen; erhöht den Leiterwiderstand, sobald die Skintiefe in ihre Größenordnung kommt (Groiss, höchstens ×2)'),
          visible: () => s.params.cond,
          get: () => s.params.rq, set: (v) => s.setParams({ rq: Math.round(v * 100) / 100 }),
        }),
        this.row({
          sym: 'σ', label: tl('Leitfähigkeit'), kind: 'msm', min: 10, max: 60, hardMin: 1, hardMax: 100, advanced: true,
          title: tl('Leitfähigkeit des Kupfers (rein: 58 MS/m; galvanisch oft 45–50 MS/m)'),
          visible: () => s.params.cond,
          get: () => s.params.sigma, set: (v) => s.setParams({ sigma: Math.round(v * 10) / 10 }),
        }),
        this.row({
          sym: 'tan δ', label: tl('ohne Lagenaufbau'), kind: 'num', min: 0, max: 0.03, hardMin: 0, hardMax: 0.2, advanced: true,
          title: tl('Für Leiterbahnen, deren Profil nicht mit dem Lagenaufbau verknüpft ist; verknüpfte nehmen tan δ der Lagen zwischen ihren Bezugsebenen'),
          get: () => s.params.tand, set: (v) => s.setParams({ tand: Math.round(v * 10000) / 10000 }),
        }),
        this.row({
          sym: 'f_ref', label: tl('Bezugsfrequenz'), kind: 'freq', min: 0.1, max: 20, log: true, hardMin: 0.01, hardMax: 100, advanced: true,
          title:
            tl('Frequenz, für die εr und tan δ der Lagen gelten (Datenblatt, meist 1 oder 10 GHz). Das Dielektrikum folgt dem kausalen ') +
            tl('Djordjevic-Sarkar-Modell: darüber sinkt εr um etwa 1,5·tan δ je Dekade, darunter steigt es; tan δ bleibt fast gleich.'),
          get: () => s.params.fRef, set: (v) => s.setParams({ fRef: Math.round(v * 1000) / 1000 }),
        }),
        this.fRefNote,
      ]),
    ]);
  }

  private expert = () => this.store.ui.level === 'expert';

  private row(spec: NumSpec, list = this.rows): HTMLElement {
    const r = new NumRow(spec, {
      unit: () => this.store.ui.unit,
      expert: this.expert,
      setInteracting: (v) => (this.store.interacting = v),
      release: () => this.onRelease(),
    });
    list.push(r);
    return r.root;
  }

  /** new data: the evaluated channel and the profiles to choose from */
  set(ev: ChEval, cat: Catalog): void {
    this.ev = ev;
    this.cat = cat;
    this.sync();
  }

  setHighlight(id: string | null): void {
    if (id === this.hi) return;
    this.hi = id;
    for (const [k, c] of this.cards) c.root.classList.toggle('hi', k === id);
  }

  setSelected(id: string | null, scroll = false): void {
    this.selected = id;
    for (const [k, c] of this.cards) c.root.classList.toggle('sel', k === id);
    if (scroll && id) this.cards.get(id)?.root.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    this.syncAddNote();
  }

  sync(): void {
    this.diffSeg.sync();
    this.condSw.sync();
    const p = this.store.params;
    const fi = FOILS.findIndex((f) => Math.abs(f.rq - p.rq) < 1e-9);
    this.foil.value = fi >= 0 ? String(fi) : '';
    this.foilRow.style.display = p.cond ? '' : 'none';
    for (const r of this.rows) r.sync();
    const els = this.store.params.elements;
    const sig = els.map((e) => `${e.id}:${e.kind}`).join(',');
    if (sig !== this.sig) {
      this.sig = sig;
      const old = this.cards;
      this.cards = new Map();
      for (const e of els) this.cards.set(e.id, old.get(e.id) ?? this.card(e));
      this.chain.replaceChildren(...els.map((e) => this.cards.get(e.id)!.root));
      if (!els.length) this.chain.append(el('div', { class: 'ch-empty' }, [tl('Noch keine Elemente. Ein Kanal beginnt meist mit einer Leiterbahn; Vias, Steckverbinder und Bauteile kommen dazwischen.')]));
      if (this.selected && !this.cards.has(this.selected)) this.selected = null;
    }
    for (const [id, c] of this.cards) {
      c.sync();
      c.root.classList.toggle('sel', id === this.selected);
      c.root.classList.toggle('hi', id === this.hi);
    }
    this.syncAddNote();
    this.syncProfNote();
    this.syncFRef();
  }

  /** the frequency the layer stack tab gives εr and tan δ for (null: none documented) */
  setStackFreq(f: number | null): void {
    this.stackFreq = f;
    this.syncFRef();
  }

  /** offer the layer stack tab's frequency as f_ref; only a click changes it */
  private syncFRef(): void {
    const f = this.stackFreq, s = this.store;
    const show = f !== null && Math.abs(f - s.params.fRef) > 1e-9;
    this.fRefNote.hidden = !show;
    if (!show) return;
    const ghz = (v: number) => `${dec(String(v))} GHz`;
    this.fRefNote.replaceChildren(
      el('span', {}, [tl`Der Lagenaufbau gibt εr und tan δ bei ${ghz(f)} an, der Kanal rechnet mit f_ref = ${ghz(s.params.fRef)}.`]),
      el('button', { type: 'button', class: 'link-btn', title: tl('Bezugsfrequenz des Kanals auf die Frequenz der Materialwerte im Lagenaufbau setzen'), onclick: () => s.setParams({ fRef: f }, true) }, [tl`${ghz(f)} übernehmen`]),
    );
  }

  /** a lasting hint with links when the project lacks trace or via profiles */
  private syncProfNote(): void {
    const noT = !this.cat.traces.length, noV = !this.cat.vias.length;
    const sig = `${noT}${noV}`;
    if (sig === this.profSig) return;
    this.profSig = sig;
    const link = (href: string, txt: string) => el('a', { href }, [txt]);
    const parts: (Node | string)[] =
      noT && noV
        ? [tl('Das Projekt hat noch keine Leiterbahn- und Via-Profile: sie entstehen im '), link('./index.html', tl('Leiterbahn-Tool')), tl(' und im '), link('./via.html', tl('Via-Tool')), tl('. Leitungen und Bauteile mit eigenen Werten gehen auch ohne.')]
        : noT
          ? [tl('Noch kein Leiterbahn-Profil im Projekt – im '), link('./index.html', tl('Leiterbahn-Tool')), tl(' anlegen.')]
          : noV
            ? [tl('Noch kein Via-Profil im Projekt – im '), link('./via.html', tl('Via-Tool')), tl(' anlegen.')]
            : [];
    this.profNote.replaceChildren(...parts);
    this.profNote.style.display = parts.length ? '' : 'none';
  }

  private syncAddNote(): void {
    const els = this.store.params.elements;
    const i = this.selected ? els.findIndex((e) => e.id === this.selected) : -1;
    this.addNote.textContent = i >= 0 && i < els.length - 1 ? tl`Neue Elemente kommen nach Element ${i + 1} (ausgewählt).` : '';
  }

  // ------------------------------------------------------------ adding
  /** where a new element goes: after the selected one, else at the end */
  private insertAt(): number {
    const els = this.store.params.elements;
    const i = this.selected ? els.findIndex((e) => e.id === this.selected) : -1;
    return i >= 0 ? i + 1 : els.length;
  }

  /** the copper layer where the chain is before position `at` */
  private layerBefore(at: number): number | null {
    const items = this.ev?.items ?? [];
    for (let i = Math.min(at, items.length) - 1; i >= 0; i--) if (items[i].layerOut !== null) return items[i].layerOut;
    return null;
  }

  private add(e: NewElement): void {
    const id = this.store.addElement(e, this.insertAt());
    this.selected = id;
    this.onSelect(id);
  }

  private addTrace(): void {
    const diff = this.store.params.diff;
    const at = this.insertAt();
    const layer = this.layerBefore(at);
    const list = this.cat.traces;
    if (!list.length) return this.onNotice(tl('Das Projekt hat noch kein Leiterbahn-Profil – im Leiterbahn-Tool anlegen'));
    const t = list.find((x) => x.diff === diff && layer !== null && x.layer === layer) ?? list.find((x) => x.diff === diff) ?? list[0];
    this.add({ kind: 'trace', ref: t.id, len: 25 });
  }

  private addVia(): void {
    const diff = this.store.params.diff;
    const at = this.insertAt();
    const layer = this.layerBefore(at);
    const list = this.cat.vias;
    if (!list.length) return this.onNotice(tl('Das Projekt hat noch kein Via-Profil – im Via-Tool anlegen'));
    const v = list.find((x) => x.diff === diff && layer !== null && x.entry === layer) ?? list.find((x) => x.diff === diff) ?? list[0];
    this.add({ kind: 'via', ref: v.id });
  }

  private addLine(): void {
    const p = this.store.params;
    this.add({ kind: 'line', name: '', z: p.diff ? p.zRefDiff : p.zRef, eeff: 3, len: 10, tand: 0.01, ac: 0 });
  }

  private addPart(): void {
    this.add({ kind: 'part', name: '', c: 0.2, l: 0, r: 0 });
  }

  onNotice: (msg: string) => void = () => {};

  // ------------------------------------------------------------ cards
  private item(id: string): ElState | undefined {
    return this.ev?.items.find((i) => i.el.id === id);
  }

  private card(e0: ChElement): Card {
    const s = this.store;
    const id = e0.id;
    const cur = () => s.params.elements.find((x) => x.id === id);
    const rows: NumRow[] = [];
    const idx = el('span', { class: 'ch-idx' });
    const kind = el('span', { class: 'ch-kind' }, [{ trace: tl('Leiterbahn'), via: 'Via', line: tl('Leitung'), part: tl('Bauteil') }[e0.kind]]);
    const mark = el('span', { class: 'ch-mark' });
    const btn = (txt: string, title: string, f: () => void) => {
      const b = el('button', { type: 'button', class: 'ch-ibtn', title }, [txt]) as HTMLButtonElement;
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        f();
      });
      return b;
    };
    const up = btn('↑', tl('Nach vorn (Richtung Port 1)'), () => s.moveElement(id, -1));
    const down = btn('↓', tl('Nach hinten (Richtung Port 2)'), () => s.moveElement(id, 1));
    const dup = btn('⧉', tl('Duplizieren'), () => {
      const nid = s.duplicateElement(id);
      if (nid) this.onSelect(nid);
    });
    const del = btn('✕', tl('Entfernen'), () => s.removeElement(id));
    const head = el('div', { class: 'ch-el-head' }, [idx, kind, mark, el('div', { class: 'tb-spacer' }), up, down, dup, del]);
    const body: HTMLElement[] = [];
    const info = el('div', { class: 'ch-info' });
    const msg = el('div', { class: 'ch-msg' });
    const syncers: (() => void)[] = [];
    const ctx = { unit: () => s.ui.unit, expert: this.expert, setInteracting: (v: boolean) => (s.interacting = v), release: () => this.onRelease() };
    const num = (spec: NumSpec) => {
      const r = new NumRow(spec, ctx);
      rows.push(r);
      return r.root;
    };
    const upd = (patch: Record<string, unknown>, step?: boolean) => s.updateElement(id, patch as Partial<Omit<ChElement, 'id' | 'kind'>>, step);

    if (e0.kind === 'trace' || e0.kind === 'via') {
      const sel = el('select', { class: 'ch-ref', title: e0.kind === 'trace' ? tl('Leiterbahn-Profil des Projekts') : tl('Via-Profil des Projekts') }) as HTMLSelectElement;
      sel.addEventListener('change', () => upd({ ref: sel.value }));
      const open = el('a', { class: 'ch-open', href: e0.kind === 'trace' ? './index.html' : './via.html', title: tl`Dieses Profil im ${e0.kind === 'trace' ? tl('Leiterbahn') : 'Via'}-Tool öffnen` }, [tl('öffnen ↗')]) as HTMLAnchorElement;
      const activate = () => {
        const ref = (cur() as { ref?: string } | undefined)?.ref;
        if (ref) updateProject((p) => (e0.kind === 'trace' ? (p.activeTrace = ref) : (p.activeVia = ref)));
      };
      open.addEventListener('click', activate);
      open.addEventListener('auxclick', activate);
      body.push(el('div', { class: 'ch-ref-row' }, [sel, open]));
      syncers.push(() => {
        const e = cur() as { ref: string } | undefined;
        if (!e) return;
        const diff = s.params.diff;
        const list: { id: string; name: string; diff: boolean }[] = e0.kind === 'trace' ? this.cat.traces : this.cat.vias;
        const sig = JSON.stringify([list, diff, e.ref]);
        if (sel.dataset.sig !== sig) {
          sel.dataset.sig = sig;
          const ok = list.filter((x) => x.diff === diff), other = list.filter((x) => x.diff !== diff);
          const opt = (x: { id: string; name: string }) => el('option', { value: x.id }, [x.name]);
          sel.replaceChildren(...ok.map(opt));
          if (other.length) sel.append(el('optgroup', { label: diff ? tl('Single-ended (passt nicht)') : tl('Differenziell (passt nicht)') }, other.map(opt)));
          if (!list.some((x) => x.id === e.ref)) sel.prepend(el('option', { value: e.ref }, [tl('– Profil fehlt –')]));
          sel.value = e.ref;
        }
      });
      if (e0.kind === 'trace') {
        body.push(num({ sym: 'ℓ', label: tl('Länge'), kind: 'len', min: 0.5, max: 300, log: true, hardMin: 0, hardMax: 2000, get: () => (cur() as { len: number } | undefined)?.len ?? 0, set: (v) => upd({ len: v }) }));
        this.aggressor(cur as () => TraceEl | undefined, upd, num, body, syncers);
      }
    } else {
      const name = el('input', { type: 'text', class: 'ch-name', placeholder: e0.kind === 'line' ? tl('Leitung') : tl('Bauteil'), maxlength: '40', spellcheck: 'false', title: tl('Name (frei)') }) as HTMLInputElement;
      name.addEventListener('change', () => upd({ name: name.value.trim() }));
      const preset = el('select', { class: 'preset', title: tl('Typische Werte') }) as HTMLSelectElement;
      preset.append(el('option', { value: '' }, ['▾']));
      if (e0.kind === 'part') PART_PRESETS.forEach((p, i) => preset.append(el('option', { value: String(i), title: p.title }, [`${p.name} (${[p.c ? `${fmt(p.c, 3)} pF` : '', p.l ? `${fmt(p.l, 3)} nH` : '', p.r ? `${fmt(p.r, 3)} Ω` : ''].filter(Boolean).join(', ')})`])));
      else LINE_PRESETS.forEach((p, i) => preset.append(el('option', { value: String(i), title: p.title }, [p.name])));
      preset.addEventListener('change', () => {
        const i = Number(preset.value);
        preset.value = '';
        if (e0.kind === 'part') {
          const p = PART_PRESETS[i];
          if (p) upd({ name: p.name, c: p.c, l: p.l, r: p.r });
        } else {
          const p = LINE_PRESETS[i];
          if (p) upd({ name: p.name, z: s.params.diff ? p.zd : p.z, eeff: p.eeff, len: p.len, tand: p.tand, ac: p.ac });
        }
      });
      body.push(el('div', { class: 'ch-ref-row' }, [name, preset]));
      syncers.push(() => {
        const e = cur() as LineEl | PartEl | undefined;
        if (e && document.activeElement !== name) name.value = e.name;
      });
      if (e0.kind === 'line') {
        const g = () => cur() as LineEl | undefined;
        body.push(
          num({ sym: 'Z', label: () => (s.params.diff ? tl('Impedanz differenziell') : tl('Impedanz')), kind: 'ohm', min: 20, max: 150, hardMin: 1, hardMax: 2000, get: () => g()?.z ?? 50, set: (v) => upd({ z: v }) }),
          num({ sym: 'ℓ', label: tl('Länge'), kind: 'len', min: 0.5, max: 1000, log: true, hardMin: 0, hardMax: 2000, get: () => g()?.len ?? 0, set: (v) => upd({ len: v }) }),
          num({ sym: 'εeff', label: tl('Effektive Permittivität'), kind: 'num', min: 1, max: 6, hardMin: 1, hardMax: 20, title: tl('Bestimmt die Laufzeit: τ = ℓ·√εeff / c'), get: () => g()?.eeff ?? 3, set: (v) => upd({ eeff: Math.round(v * 1000) / 1000 }) }),
          num({ sym: 'tan δ', label: tl('Verlustfaktor'), kind: 'num', min: 0, max: 0.03, hardMin: 0, hardMax: 0.2, advanced: true, get: () => g()?.tand ?? 0, set: (v) => upd({ tand: Math.round(v * 10000) / 10000 }) }),
          num({
            sym: 'α_c', label: tl('Leiterdämpfung bei 1 GHz'), kind: 'dbm', min: 0, max: 5, hardMin: 0, hardMax: 1000, advanced: true,
            title: tl('Dämpfung der Leiter bei 1 GHz; wächst mit √f (Skin-Effekt). Wirkt nur mit eingeschalteten Leiterverlusten.'),
            get: () => g()?.ac ?? 0, set: (v) => upd({ ac: Math.round(v * 1000) / 1000 }),
          }),
        );
        const stub = toggle(tl('Offener Stich'), () => !!g()?.stub, (v) => upd({ stub: v }), tl('Hängt offen am Pfad, statt in ihm zu liegen: ein Abzweig der Leiterbahn oder das ungenutzte Ende eines Vias'));
        body.push(stub.root);
        syncers.push(stub.sync);
      } else {
        const g = () => cur() as PartEl | undefined;
        body.push(
          num({ sym: 'C', label: tl('Querkapazität nach Masse'), kind: 'pf', min: 0, max: 2, hardMin: 0, hardMax: 1000, title: tl('Je Leitung (bei Paaren: jede Leitung nach Masse)'), get: () => g()?.c ?? 0, set: (v) => upd({ c: v }) }),
          num({ sym: 'L', label: tl('Serieninduktivität'), kind: 'nh', min: 0, max: 5, hardMin: 0, hardMax: 1000, get: () => g()?.l ?? 0, set: (v) => upd({ l: v }) }),
          num({ sym: 'R', label: tl('Serienwiderstand'), kind: 'ohm', min: 0, max: 100, hardMin: 0, hardMax: 1e6, advanced: true, get: () => g()?.r ?? 0, set: (v) => upd({ r: v }) }),
        );
      }
    }
    body.push(info, msg);
    const root = el('div', { class: 'ch-el ' + e0.kind, 'data-id': id }, [head, ...body]);
    root.addEventListener('mouseenter', () => this.onHover(id));
    root.addEventListener('mouseleave', () => this.onHover(null));
    root.addEventListener('pointerdown', (ev) => {
      if ((ev.target as Element).closest('button, a')) return;
      if (this.selected !== id) this.onSelect(id);
    });
    const sync = () => {
      const els = s.params.elements;
      const i = els.findIndex((x) => x.id === id);
      idx.textContent = String(i + 1);
      up.disabled = i <= 0;
      down.disabled = i >= els.length - 1;
      for (const f of syncers) f();
      for (const r of rows) r.sync();
      const it = this.item(id);
      root.classList.toggle('err', !!it?.error);
      const warn = it?.warn ?? it?.xtWarn;
      root.classList.toggle('warn', !it?.error && !!warn);
      mark.textContent = it?.pending ? tl('rechnet …') : it?.error || warn ? '⚠' : '';
      mark.className = 'ch-mark ' + (it?.pending ? 'busy' : it?.error ? 'err' : warn ? 'warn' : '');
      msg.textContent = it?.error ?? warn ?? '';
      msg.className = 'ch-msg ' + (it?.error ? 'err' : warn ? 'warn' : '');
      info.textContent = it ? this.infoText(it) : '';
    };
    return { root, sync };
  }

  /** a neighbouring signal along a trace: crosstalk profile, coupled length, direction */
  private aggressor(
    cur: () => TraceEl | undefined,
    upd: (patch: Record<string, unknown>, step?: boolean) => void,
    num: (spec: NumSpec) => HTMLElement,
    body: HTMLElement[],
    syncers: (() => void)[],
  ): void {
    const s = this.store;
    const sel = el('select', { class: 'ch-ref ch-xt', title: tl('Ein Nachbarsignal neben dieser Leiterbahn, aus einem Crosstalk-Profil des Projekts (das Opfer ist der Kanal)') }) as HTMLSelectElement;
    sel.addEventListener('change', () => {
      const e = cur();
      if (!e) return;
      if (!sel.value) return upd({ xt: undefined }, true);
      const x = this.cat.xtalks.find((q) => q.id === sel.value);
      upd({ xt: { ref: sel.value, len: Math.min(e.xt?.len ?? x?.len ?? e.len, e.len), dir: e.xt?.dir ?? 'fext' } }, true);
    });
    const open = el('a', { class: 'ch-open', href: './xtalk.html', title: tl('Dieses Profil im Crosstalk-Tool öffnen') }, [tl('öffnen ↗')]) as HTMLAnchorElement;
    const activate = () => {
      const ref = cur()?.xt?.ref;
      if (ref) updateProject((p) => (p.activeXtalk = ref));
    };
    open.addEventListener('click', activate);
    open.addEventListener('auxclick', activate);
    const dir = segmented<XtDir>(
      [
        { value: 'fext', label: tl('gleiche Richtung'), title: tl('Das Nachbarsignal läuft wie der Kanal: sein Fernübersprechen (FEXT) erreicht den Empfänger an Port 2') },
        { value: 'next', label: tl('Gegenrichtung'), title: tl('Das Nachbarsignal läuft dem Kanal entgegen: sein Nahübersprechen (NEXT) erreicht den Empfänger an Port 2') },
      ],
      () => cur()?.xt?.dir ?? 'fext',
      (v) => {
        const e = cur();
        if (e?.xt) upd({ xt: { ...e.xt, dir: v } }, true);
      },
      'full ch-xt-dir',
    );
    const has = () => !!cur()?.xt;
    const box = el('div', { class: 'ch-xt-box' }, [
      el('div', { class: 'ch-ref-row' }, [el('span', { class: 'ch-xt-lbl', title: sel.title }, ['Aggressor']), sel, open]),
      num({
        sym: 'ℓ_k', label: tl('Gekoppelte Länge'), kind: 'len', min: 0.5, max: 300, log: true, hardMin: 0, hardMax: 2000, visible: has,
        title: tl('Wie lange das Nachbarsignal neben der Leiterbahn herläuft (höchstens ihre Länge)'),
        get: () => cur()?.xt?.len ?? 0,
        set: (v) => {
          const e = cur();
          if (e?.xt) upd({ xt: { ...e.xt, len: Math.min(v, e.len) } });
        },
      }),
      dir.root,
    ]);
    body.push(box);
    syncers.push(() => {
      const e = cur();
      if (!e) return;
      const diff = s.params.diff;
      const list = this.cat.xtalks;
      const sig = JSON.stringify([list, diff, e.xt?.ref ?? '']);
      if (sel.dataset.sig !== sig) {
        sel.dataset.sig = sig;
        const ok = list.filter((x) => x.diff === diff), other = list.filter((x) => x.diff !== diff);
        const opt = (x: { id: string; name: string }) => el('option', { value: x.id }, [x.name]);
        sel.replaceChildren(el('option', { value: '' }, [list.length ? tl('keiner') : tl('keiner (kein Crosstalk-Profil im Projekt)')]), ...ok.map(opt));
        if (other.length) sel.append(el('optgroup', { label: diff ? tl('Opfer single-ended (passt nicht)') : tl('Opfer differenziell (passt nicht)') }, other.map(opt)));
        if (e.xt && !list.some((x) => x.id === e.xt!.ref)) sel.append(el('option', { value: e.xt.ref }, [tl('– Profil fehlt –')]));
        sel.value = e.xt?.ref ?? '';
      }
      box.classList.toggle('on', has());
      open.style.display = has() ? '' : 'none';
      dir.root.style.display = has() ? '' : 'none';
      dir.sync();
    });
  }

  private infoText(it: ElState): string {
    const parts: string[] = [];
    const e = it.el;
    if (e.kind === 'trace' || e.kind === 'via') parts.push(it.layerText);
    if (it.z !== null) parts.push(`Z ${fmt(it.z, 4)} Ω`);
    if (it.seg?.kind === 'line' && e.kind === 'trace') parts.push(`εeff ${fmt(it.seg.eeff, 3)}`);
    if (it.delay !== null) parts.push(`τ ${fmt(it.delay, 3)} ps`);
    if (e.kind === 'trace' && it.tand !== undefined) {
      // the line's effective tanδ: the dielectrics weighted with their share of the field energy (air is lossless)
      const eff = it.seg?.kind === 'line' ? it.seg.tand : undefined;
      const src = it.tandFrom === 'channel' ? tl(' (Kanal)') : '';
      parts.push(eff !== undefined && Math.abs(eff - it.tand) > 0.01 * it.tand ? tl`tan δ ${fmt(it.tand, 2)}${src} → wirksam ${fmt(eff, 2)}` : `tan δ ${fmt(it.tand, 2)}${src}`);
    }
    if (it.loss) parts.push(tl`IL ${fmt(it.loss.total, 2)} dB bei f_N`);
    const xp = this.ev?.an?.xt?.parts.find((q) => q.id === e.id);
    if (xp) parts.push(tl`Übersprechen: Spitze ${fmt(xp.peak * 100, 2)} %, ungünstigst ${fmt((xp.hi - xp.lo) * 100, 2)} %`);
    else if (it.xtPending) parts.push(tl('Aggressor rechnet …'));
    if (e.kind === 'part' && it.seg?.kind === 'part' && it.seg.l > 0 && it.seg.c > 0) {
      // L and C together act like a short line of this impedance
      parts.push(tl`wirkt wie ${fmt(Math.sqrt(it.seg.l / it.seg.c) * (this.store.params.diff ? 2 : 1), 3)} Ω`);
    }
    return parts.filter(Boolean).join(' · ');
  }
}
