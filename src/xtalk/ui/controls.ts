// Left panel of the crosstalk page: line type, aggressor, victim, arrangement,
// dielectrics (optionally linked to a stackup layer), etching, solder mask and
// the signal (length, rise time, terminations).

import type { XStore } from '../store';
import type { XParams, XTerm } from '../types';
import type { Params, Topology } from '../../core/types';
import { topologyDefaults, MATERIALS } from '../../app/defaults';
import { etchDelta } from '../../core/structure';
import { fmt, fmtLen, UNIT_LABEL, OZ_MM } from '../../app/units';
import { el, segmented, toggle } from '../../ui/dom';
import { openLayerPicker } from '../../ui/layerPicker';
import { LINK_KEYS, LINK_LABEL, linkLabel, linkSource, type LinkKey } from '../../suite/project';
import { NumRow, type NumSpec } from '../../via/ui/numrow';
import { victimOf } from '../geometry';
import { tl } from '../../i18n';

const FOLD_KEY = 'xtalk-folded';
const DEFAULT_FOLDED = new Set(['etch', 'mask']);

export const X_TOPO_LABEL: Record<Topology, string> = {
  microstrip: 'Microstrip',
  embedded: 'Embedded Microstrip',
  stripline: 'Stripline',
  broadside: tl('Nachbarlage'),
};

const ICONS: Record<Topology, string> = {
  microstrip: `<svg viewBox="0 0 64 40"><rect x="4" y="32" width="56" height="4" class="cu"/><rect x="4" y="18" width="56" height="14" class="die"/><path d="M13 18l1.5-4h9l1.5 4z" class="cu"/><path d="M39 18l1.5-4h9l1.5 4z" class="vic"/></svg>`,
  embedded: `<svg viewBox="0 0 64 40"><rect x="4" y="32" width="56" height="4" class="cu"/><rect x="4" y="10" width="56" height="22" class="die"/><path d="M13 23l1.5-4h9l1.5 4z" class="cu"/><path d="M39 23l1.5-4h9l1.5 4z" class="vic"/></svg>`,
  stripline: `<svg viewBox="0 0 64 40"><rect x="4" y="33" width="56" height="4" class="cu"/><rect x="4" y="3" width="56" height="4" class="cu"/><rect x="4" y="7" width="56" height="26" class="die"/><path d="M13 22l1.5-4h9l1.5 4z" class="cu"/><path d="M39 22l1.5-4h9l1.5 4z" class="vic"/></svg>`,
  broadside: `<svg viewBox="0 0 64 40"><rect x="4" y="33" width="56" height="4" class="cu"/><rect x="4" y="3" width="56" height="4" class="cu"/><rect x="4" y="7" width="56" height="26" class="die"/><path d="M18 27l1.5-3h11l1.5 3z" class="cu"/><path d="M30 13l1.5 3h11l1.5-3z" class="vic"/></svg>`,
};

export class XControls {
  readonly root: HTMLElement;
  private rows: NumRow[] = [];
  private syncers: (() => void)[] = [];
  private folds: Record<string, boolean> = {};
  onRelease: () => void = () => {};
  onHighlight: (dim: string | null) => void = () => {};

  constructor(private store: XStore) {
    this.root = el('div', { class: 'controls' });
    try {
      this.folds = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') ?? {};
    } catch {
      this.folds = {};
    }
    this.build();
    this.sync();
  }

  private expert = () => this.store.ui.level === 'expert';

  private section(title: string, body: Node[], extra?: Node, cls = '', fold?: { id: string; summary: () => string }): HTMLElement {
    const h3 = el('h3', {}, [title]);
    const head = el('header', { class: 'card-head' });
    const sec = el('section', { class: 'card ' + cls }, [head, ...body]);
    if (!fold) {
      head.append(h3, extra ?? '');
      return sec;
    }
    const sum = el('div', { class: 'fold-sum', title: tl('Aufklappen') });
    const chev = el('span', { class: 'chev', html: '<svg viewBox="0 0 12 12"><path d="M3 4.5l3 3 3-3"/></svg>' });
    const btn = el('button', { type: 'button', class: 'fold-btn', title: tl('Ein-/ausklappen') }, [chev, h3]);
    head.append(btn, extra ?? '');
    head.after(sum);
    sec.classList.add('foldable');
    sum.addEventListener('click', () => btn.click());
    const folded = () => this.folds[fold.id] ?? DEFAULT_FOLDED.has(fold.id);
    btn.addEventListener('click', () => {
      this.folds[fold.id] = !folded();
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify(this.folds));
      } catch {
        /* ignore */
      }
      this.sync();
    });
    this.syncers.push(() => {
      const f = folded();
      sec.classList.toggle('folded', f);
      btn.setAttribute('aria-expanded', String(!f));
      sum.textContent = f ? fold.summary() : '';
    });
    return sec;
  }

  private row(spec: NumSpec): HTMLElement {
    const r = new NumRow(spec, {
      unit: () => this.store.ui.unit,
      expert: this.expert,
      setInteracting: (v) => (this.store.interacting = v),
      release: () => this.onRelease(),
      highlight: (d) => this.onHighlight(d),
    });
    this.rows.push(r);
    return r.root;
  }

  /** a length row of a parameter; linked keys show where their value comes from */
  private len(key: keyof XParams, sym: NumSpec['sym'], label: NumSpec['label'], min: number, max: number, extra: Partial<NumSpec> = {}): HTMLElement {
    const s = this.store;
    return this.row({
      sym, label, kind: 'len', min, max, log: true, hardMin: 0.001, hardMax: 50, dim: key,
      get: () => s.params[key] as number,
      set: (v) => s.setParams({ [key]: v } as Partial<XParams>),
      ...this.linkMark(key),
      ...extra,
    });
  }

  private er(key: keyof XParams, sym: NumSpec['sym'], label: NumSpec['label'], extra: Partial<NumSpec> = {}): HTMLElement {
    const s = this.store;
    const r = this.row({
      sym, label, kind: 'num', min: 1, max: 12, hardMin: 1, hardMax: 100, dim: key,
      get: () => s.params[key] as number,
      set: (v) => s.setParams({ [key]: Math.round(v * 1000) / 1000 } as Partial<XParams>),
      ...this.linkMark(key),
      ...extra,
    });
    // material presets
    const sel = el('select', { class: 'preset', title: tl('Material wählen') }) as HTMLSelectElement;
    sel.append(el('option', { value: '' }, ['▾']));
    MATERIALS.forEach((m, i) => sel.append(el('option', { value: String(i) }, [`${m.name} (${m.er})`])));
    sel.addEventListener('change', () => {
      const m = MATERIALS[Number(sel.value)];
      if (m) s.setParams({ [key]: m.er } as Partial<XParams>);
      sel.value = '';
    });
    r.querySelector('.prow-head')!.append(sel);
    return r;
  }

  private linkMark(key: keyof XParams): Partial<NumSpec> {
    if (!(LINK_KEYS as readonly string[]).includes(key)) return {};
    const s = this.store;
    return {
      mark: () => {
        const info = s.link ? s.linkInfo() : null;
        if (!info || 'error' in info) return null;
        const v = (info.values as Record<string, number>)[key];
        if (v === undefined) return null;
        const layer = linkSource(s.stack, info, key as LinkKey);
        const over = s.overrides.includes(key as LinkKey);
        const shown =
          key === 'coreBetween' ? (v ? tl('Kern') : 'Prepreg') : key !== 'er1' && key !== 'er2' && key !== 'ers' ? `${fmtLen(v, s.ui.unit)} ${UNIT_LABEL[s.ui.unit]}` : fmt(v, 4);
        return over
          ? { cls: 'over', text: '↺', title: tl`Lokal überschrieben – im Lagenaufbau ${layer}: ${shown}. Klicken: Wert aus dem Lagenaufbau übernehmen` }
          : { cls: 'from', text: layer, title: tl`Aus dem Lagenaufbau (${layer}). Eine Änderung hier gilt nur für dieses Profil.` };
      },
      onMark: () => {
        if (s.overrides.includes(key as LinkKey)) s.resetOverrides([key as LinkKey]);
      },
    };
  }

  private build(): void {
    const s = this.store;
    const P = () => s.params;
    const set = (patch: Partial<XParams>) => s.setParams(patch);
    const L = (mm: number) => `${fmtLen(mm, s.ui.unit)} ${UNIT_LABEL[s.ui.unit]}`;
    const stacked = () => P().topology === 'broadside';

    // ---------------------------------------------------------------- line type
    const topoGrid = el('div', { class: 'topo-grid' });
    const topos = Object.keys(ICONS) as Topology[];
    const topoBtns = topos.map((t) => {
      const b = el('button', {
        type: 'button',
        class: 'topo',
        title: t === 'broadside' ? tl('Victim auf der Nachbarlage (Dual-Stripline): Kopplung zwischen zwei Signallagen') : X_TOPO_LABEL[t],
      });
      b.innerHTML = ICONS[t] + `<span>${X_TOPO_LABEL[t].replace(' Microstrip', '<br>Microstrip')}</span>`;
      b.addEventListener('click', () => {
        if (P().topology === t) return;
        const defs = topologyDefaults(t, P().diff) as Partial<Params>;
        // linked layer values stay (the store unlinks if the layer does not fit)
        if (s.link) for (const k of LINK_KEYS) delete (defs as Record<string, unknown>)[k];
        // the offset only means something between two layers
        if (t !== 'broadside') delete defs.offset;
        set({ topology: t, ...defs } as Partial<XParams>);
      });
      topoGrid.append(b);
      return b;
    });
    this.syncers.push(() => topoBtns.forEach((b, i) => b.classList.toggle('on', topos[i] === P().topology)));
    this.root.append(this.section(tl('Leitungsart'), [topoGrid], undefined, 'topo-card xt-topo', { id: 'topo', summary: () => X_TOPO_LABEL[P().topology] }));

    // ---------------------------------------------------------------- aggressor
    const aggSeg = segmented<'se' | 'diff'>(
      [
        { value: 'se', label: 'Single', title: tl('Aggressor: eine Leitung gegen Masse') },
        { value: 'diff', label: 'Diff', title: tl('Aggressor: differenzielles Paar') },
      ],
      () => (P().diff ? 'diff' : 'se'),
      (v) => set({ diff: v === 'diff' }),
      'small head-seg',
    );
    this.syncers.push(() => aggSeg.sync());
    this.root.append(
      this.section(
        'Aggressor',
        [
          this.len('w', 'W', tl('Leiterbreite'), 0.02, 2, { title: tl('Breite des Aggressors (gemessen an der Bezugsseite)') }),
          this.len('s', 'S', tl('Abstand im Paar'), 0.02, 2, { visible: () => P().diff }),
        ],
        aggSeg.root,
        'xt-agg',
        { id: 'agg', summary: () => `${P().diff ? tl('Paar') : 'Single'} · W ${L(P().w)}${P().diff ? ` · S ${L(P().s)}` : ''}` },
      ),
    );

    // ---------------------------------------------------------------- victim
    const same = toggle(tl('wie Aggressor'), () => P().vicSame, (v) => set(v ? { vicSame: true } : { vicSame: false, vicDiff: P().diff, wv: P().w, sv: P().s }), tl('Victim mit derselben Geometrie wie der Aggressor'));
    same.root.classList.add('small');
    const vicSeg = segmented<'se' | 'diff'>(
      [
        { value: 'se', label: 'Single', title: tl('Victim: eine Leitung gegen Masse') },
        { value: 'diff', label: 'Diff', title: tl('Victim: differenzielles Paar') },
      ],
      () => (victimOf(P()).diff ? 'diff' : 'se'),
      (v) => set({ vicSame: false, vicDiff: v === 'diff', wv: victimOf(P()).w, sv: victimOf(P()).s }),
      'full',
    );
    const vicNote = el('div', { class: 'info-line' });
    this.syncers.push(() => {
      same.sync();
      vicSeg.sync();
      vicSeg.root.style.display = P().vicSame ? 'none' : '';
      const v = victimOf(P());
      vicNote.style.display = P().vicSame ? '' : 'none';
      vicNote.innerHTML = tl`<span>Wie der Aggressor:</span> <b>${v.diff ? tl('Paar') : 'Single'}, W ${L(v.w)}${v.diff ? `, S ${L(v.s)}` : ''}</b>`;
    });
    this.root.append(
      this.section(
        'Victim',
        [
          vicSeg.root,
          vicNote,
          this.len('wv', 'W', tl('Leiterbreite'), 0.02, 2, { visible: () => !P().vicSame }),
          this.len('sv', 'S', tl('Abstand im Paar'), 0.02, 2, { visible: () => !P().vicSame && P().vicDiff }),
        ],
        same.root,
        'xt-vic',
        {
          id: 'vic',
          summary: () => {
            const v = victimOf(P());
            return `${P().vicSame ? tl('wie Aggressor · ') : ''}${v.diff ? tl('Paar') : 'Single'} · W ${L(v.w)}`;
          },
        },
      ),
    );

    // ---------------------------------------------------------------- arrangement
    const both = toggle(tl('Aggressor auf beiden Seiten'), () => P().both, (v) => set({ both: v }), tl('Ein zweiter, gleicher Aggressor auf der anderen Seite des Victims, gleichzeitig geschaltet, mit der Polarität, bei der sich beide Beiträge addieren (ungünstigster Fall in einem Bus)'));
    const guard = toggle(tl('Guard-Leiterbahn (an Masse)'), () => P().guard, (v) => set({ guard: v }), tl('Eine Masseleiterbahn mittig im Abstand, ideal mit Vias an Masse angebunden'));
    // what fills the space between the two layers: a core (the traces are etched onto it) or prepreg
    const coreSeg = segmented<'core' | 'pp'>(
      [
        { value: 'core', label: tl('Kern'), title: tl('Ein Kern liegt zwischen den Lagen, beide Leiter sind auf ihn geätzt (breite Seite zum Kern)') },
        { value: 'pp', label: 'Prepreg', title: tl('Die Leiter liegen auf den äußeren Kernen, Prepreg füllt den Raum zwischen ihnen') },
      ],
      () => (P().coreBetween ? 'core' : 'pp'),
      (v) => set({ coreBetween: v === 'core' }),
      'small',
    );
    const coreMark = el('button', { type: 'button', class: 'link-mark' });
    coreMark.addEventListener('click', () => {
      if (s.overrides.includes('coreBetween')) s.resetOverrides(['coreBetween']);
    });
    const coreRow = el('div', { class: 'subrow' }, [el('span', {}, [tl('Dazwischen')]), coreMark, coreSeg.root]);
    this.syncers.push(() => {
      both.sync();
      guard.sync();
      coreSeg.sync();
      both.root.style.display = guard.root.style.display = stacked() ? 'none' : '';
      coreRow.style.display = stacked() ? '' : 'none';
      const mk = this.linkMark('coreBetween').mark?.() ?? null;
      coreMark.className = 'link-mark' + (mk ? ' ' + mk.cls : '');
      coreMark.textContent = mk ? mk.text : '';
      coreMark.title = mk ? mk.title : '';
    });
    this.root.append(
      this.section(
        tl('Anordnung'),
        [
          this.len('gap', 'D', tl('Abstand Aggressor–Victim'), 0.02, 5, {
            title: tl('Kante–Kante zwischen Aggressor und Victim (an der Bezugsseite)'),
            visible: () => !stacked(),
          }),
          this.len('hs', 'Hₛ', tl('Abstand der Lagen'), 0.02, 2, { visible: stacked, title: tl('Dielektrikum zwischen der Aggressor- und der Victimlage') }),
          this.er('ers', 'εrₛ', tl('Zwischen den Lagen'), { visible: stacked }),
          coreRow,
          this.row({
            sym: 'X', label: tl('Seitlicher Versatz'), kind: 'len', min: -3, max: 3, hardMin: -50, hardMax: 50, dim: 'offset',
            visible: stacked,
            title: tl('Versatz der Mitte des Victims gegen die Mitte des Aggressors'),
            get: () => P().offset,
            set: (v) => set({ offset: v }),
          }),
          both.root,
          guard.root,
          this.len('wg', 'W_G', tl('Breite Guard'), 0.02, 2, { visible: () => P().guard && !stacked() }),
        ],
        undefined,
        '',
        {
          id: 'arr',
          summary: () =>
            stacked()
              ? `Hₛ ${L(P().hs)} · X ${L(P().offset)}`
              : `D ${L(P().gap)}${P().both ? tl(' · beidseitig') : ''}${P().guard ? ' · Guard' : ''}`,
        },
      ),
    );

    // ---------------------------------------------------------------- dielectrics
    const sym = toggle(tl('Symmetrisch'), () => P().symmetric, (v) => set({ symmetric: v, h2: P().h1 }), tl('Leiter mittig zwischen den Ebenen (H₁ = H₂)'));
    sym.root.classList.add('small', 'hide-folded');
    this.syncers.push(() => {
      sym.sync();
      sym.root.style.display = P().topology === 'stripline' ? '' : 'none';
    });
    const ozChips = el('div', { class: 'chips' });
    for (const [lbl, oz] of [['½ oz', 0.5], ['1 oz', 1], ['2 oz', 2]] as [string, number][]) {
      const b = el('button', { type: 'button', class: 'chip', onclick: () => set({ t: +(oz * OZ_MM).toFixed(4) }) }, [lbl]);
      ozChips.append(b);
      this.syncers.push(() => b.classList.toggle('on', Math.abs(P().t - oz * OZ_MM) < 0.0006));
    }
    const h1Label = () => {
      switch (P().topology) {
        case 'microstrip': return tl('Substrathöhe');
        case 'embedded': return tl('Dielektrikum unter Leiter');
        case 'stripline': return P().symmetric ? tl('Abstand zu jeder Ebene') : tl('Leiter → untere Ebene');
        default: return tl('Aggressor → untere Ebene');
      }
    };
    this.root.append(
      this.section(
        tl('Lagen'),
        [
          this.linkBar(),
          this.len('t', 'T', tl('Kupferdicke'), 0.005, 0.14, { log: false, hardMin: 0 }),
          ozChips,
          this.len('h1', () => (P().topology === 'microstrip' ? 'H' : 'H₁'), h1Label, 0.02, 3),
          this.er('er1', () => (P().topology === 'microstrip' ? 'εr' : 'εr₁'), () => (P().topology === 'microstrip' || P().topology === 'embedded' ? tl('Substrat') : tl('Unten'))),
          this.len('h2', 'H₂', () => (P().topology === 'embedded' ? tl('Deckschicht über Leiter') : stacked() ? tl('Victim → obere Ebene') : tl('Leiter → obere Ebene')), 0.005, 3, {
            visible: () => P().topology === 'embedded' || stacked() || (P().topology === 'stripline' && !P().symmetric),
          }),
          this.er('er2', 'εr₂', () => (P().topology === 'embedded' ? tl('Deckschicht') : tl('Oben')), { visible: () => P().topology !== 'microstrip' }),
        ],
        sym.root,
        '',
        {
          id: 'diel',
          summary: () => {
            const li = s.linkInfo();
            const from = li && !('error' in li) && s.link ? `${linkLabel(s.stack, s.link)}${s.overrides.length ? '*' : ''} · ` : '';
            return `${from}T ${L(P().t)} · H ${L(P().h1)} · εr ${fmt(P().er1, 3)}`;
          },
        },
      ),
    );

    // ---------------------------------------------------------------- etching (expert)
    const etchSeg = segmented<Params['etchMode']>(
      [
        { value: 'delta', label: 'Δ', title: tl('Rückgang je Flanke') },
        { value: 'angle', label: 'θ', title: tl('Flankenwinkel') },
        { value: 'factor', label: 'EF', title: tl('Ätzfaktor T/Δ') },
      ],
      () => P().etchMode,
      (v) => set({ etchMode: v }),
      'small head-seg',
    );
    const refSel = el('select', { class: 'layer-select', title: tl('Seite, an der W und die Abstände gemessen werden') }) as HTMLSelectElement;
    for (const [v, l] of [['base', tl('breite Seite (Basis)')], ['mid', tl('Mitte')], ['narrow', tl('schmale Seite')]]) refSel.append(el('option', { value: v }, [l]));
    refSel.addEventListener('change', () => set({ widthRef: refSel.value as Params['widthRef'] }));
    const refRow = el('div', { class: 'subrow' }, [el('span', {}, [tl('W gemessen an')]), refSel]);
    const sideSel = el('select', { class: 'layer-select', title: tl('Auf welchem Dielektrikum die Leiter geätzt wurden (dort liegt die breite Seite)') }) as HTMLSelectElement;
    for (const [v, l] of [['lower', tl('unterem Dielektrikum')], ['upper', tl('oberem Dielektrikum')]]) sideSel.append(el('option', { value: v }, [l]));
    sideSel.addEventListener('change', () => set({ traceOn: sideSel.value as Params['traceOn'] }));
    const sideRow = el('div', { class: 'subrow' }, [el('span', {}, [tl('Geätzt auf')]), sideSel]);
    const etchSec = this.section(
      tl('Ätzung'),
      [
        this.len('etchDelta', 'Δ', tl('Ätzrückgang je Flanke'), 0.001, 0.06, { log: false, hardMin: 0, hardMax: 1, visible: () => P().etchMode === 'delta' && P().t > 0, dim: 'etch' }),
        this.row({
          sym: 'θ', label: tl('Flankenwinkel'), kind: 'num', min: 30, max: 90, hardMin: 10, hardMax: 90, dim: 'etch',
          visible: () => P().etchMode === 'angle' && P().t > 0,
          get: () => P().etchAngle,
          set: (v) => set({ etchAngle: Math.round(v * 10) / 10 }),
        }),
        this.row({
          sym: 'EF', label: tl('Ätzfaktor T/Δ'), kind: 'num', min: 0.5, max: 10, log: true, hardMin: 0.2, hardMax: 100, dim: 'etch',
          visible: () => P().etchMode === 'factor' && P().t > 0,
          get: () => P().etchFactor,
          set: (v) => set({ etchFactor: Math.round(v * 100) / 100 }),
        }),
        refRow,
        sideRow,
      ],
      etchSeg.root,
      'adv',
      {
        id: 'etch',
        summary: () => (etchDelta(P()) === 0 ? tl('rechteckig') : tl`Trapez, Δ ${L(etchDelta(P()))}`),
      },
    );
    this.syncers.push(() => {
      etchSeg.sync();
      refSel.value = P().widthRef;
      sideSel.value = P().traceOn;
      refRow.style.display = etchDelta(P()) > 0 ? '' : 'none';
      sideRow.style.display = P().topology === 'stripline' || P().topology === 'embedded' ? '' : 'none';
    });
    this.root.append(etchSec);

    // ---------------------------------------------------------------- solder mask
    const maskToggle = toggle('', () => P().mask, (v) => set({ mask: v }), tl('Lötstopplack ein/aus'));
    const maskSec = this.section(
      tl('Lötstopplack'),
      [
        this.row({
          sym: 'εr,L', label: tl('Lack'), kind: 'num', min: 1, max: 8, hardMin: 1, hardMax: 30, dim: 'mask',
          get: () => P().maskEr,
          set: (v) => set({ maskEr: Math.round(v * 1000) / 1000 }),
        }),
        this.len('c1', 'C₁', tl('Lack über Substrat'), 0.002, 0.08, { log: false, hardMin: 0, hardMax: 2, advanced: true }),
        this.len('c2', 'C₂', tl('Lack über Leiter'), 0.002, 0.08, { log: false, hardMin: 0, hardMax: 2, advanced: true }),
      ],
      maskToggle.root,
      'mask-card',
      { id: 'mask', summary: () => (P().mask ? tl`εr ${fmt(P().maskEr, 3)} · ${L(P().c2)} auf Leiter` : '') },
    );
    this.syncers.push(() => {
      maskToggle.sync();
      maskSec.style.display = P().topology === 'microstrip' ? '' : 'none';
      maskSec.classList.toggle('collapsed', !P().mask);
    });
    this.root.append(maskSec);

    // ---------------------------------------------------------------- signal
    const termSeg = segmented<XTerm>(
      [
        { value: 'matched', label: tl('Angepasst'), title: tl('Alle Leitungen an beiden Enden mit ihrer eigenen Impedanz abgeschlossen (Paare für Gegen- und Gleichtakt)') },
        { value: 'series', label: tl('Serie'), title: tl('Serienabschluss: Treiber mit Quellwiderstand = Z, Empfänger hochohmig (offen)') },
        { value: 'custom', label: tl('Eigene'), title: tl('Eigene Widerstände an den vier Enden') },
      ],
      () => P().term,
      (v) => set({ term: v }),
      'full',
    );
    const ohm = (key: 'rSrc' | 'rLoad' | 'rNear' | 'rFar', sym: string, label: string, title: string) =>
      this.row({
        sym, label, kind: 'ohm', min: 1, max: 10000, log: true, hardMin: 0.1, hardMax: 1e6, title,
        visible: () => P().term === 'custom',
        get: () => P()[key],
        set: (v) => set({ [key]: v } as Partial<XParams>),
      });
    const termNote = el('div', { class: 'hint-line' });
    this.syncers.push(() => {
      termSeg.sync();
      const pair = P().diff || victimOf(P()).diff;
      termNote.textContent =
        P().term === 'custom'
          ? tl`Gegen Masse${pair ? tl('; bei Paaren der differenzielle Wert, als zwei R/2 nach Masse') : ''}. 1 MΩ entspricht offen.`
          : P().term === 'series'
            ? tl('Quellen mit Z in Serie, Empfänger offen: das ferne Ende verdoppelt, das nahe Ende ist angepasst.')
            : '';
      termNote.style.display = termNote.textContent ? '' : 'none';
    });
    this.root.append(
      this.section(
        'Signal',
        [
          this.len('len', 'ℓ', tl('Gekoppelte Länge'), 1, 500, { hardMin: 0.1, hardMax: 5000, title: tl('Länge, auf der Aggressor und Victim parallel laufen') }),
          this.row({
            sym: 't_r', label: tl('Anstiegszeit (10–90 %)'), kind: 'ps', min: 5, max: 2000, log: true, hardMin: 1, hardMax: 10000,
            get: () => P().rise,
            set: (v) => set({ rise: v }),
          }),
          el('div', { class: 'subrow' }, [el('span', {}, [tl('Abschluss')]), termSeg.root]),
          termNote,
          ohm('rSrc', 'R_Q', tl('Quelle Aggressor'), tl('Innenwiderstand des Aggressor-Treibers')),
          ohm('rLoad', 'R_L', tl('Last Aggressor'), tl('Abschluss am fernen Ende des Aggressors')),
          ohm('rNear', 'R_NE', tl('Victim nahes Ende'), tl('Abschluss des Victims auf der Seite des Aggressor-Treibers')),
          ohm('rFar', 'R_FE', tl('Victim fernes Ende'), tl('Abschluss des Victims am fernen Ende')),
          this.row({
            sym: 'U', label: tl('Signalhub Aggressor'), kind: 'mv', min: 50, max: 5000, log: true, hardMin: 1, hardMax: 100000, advanced: true,
            title: tl('Sprunghöhe am Leitungseingang (bei Paaren differenziell); für die Angaben in mV'),
            get: () => P().swing,
            set: (v) => set({ swing: v }),
          }),
          this.row({
            sym: 'f_max', label: tl('Frequenzgang bis'), kind: 'freq', min: 1, max: 100, log: true, hardMin: 0.1, hardMax: 200, advanced: true,
            get: () => P().fMax,
            set: (v) => set({ fMax: v }),
          }),
        ],
        undefined,
        '',
        {
          id: 'sig',
          summary: () => `ℓ ${L(P().len)} · t_r ${fmt(P().rise, 3)} ps · ${{ matched: tl('angepasst'), series: tl('Serienabschluss'), custom: tl('eigene Abschlüsse') }[P().term]}`,
        },
      ),
    );
  }

  /** link to a signal layer of the shared stackup (as in the trace tool) */
  private linkBar(): HTMLElement {
    const s = this.store;
    const chain = '<svg viewBox="0 0 16 16" class="ic"><path d="M6.5 9.5l3-3M5 8.2 3.6 9.6a2.3 2.3 0 0 0 3.2 3.2L8.2 11.4M11 7.8l1.4-1.4a2.3 2.3 0 0 0-3.2-3.2L7.8 4.6"/></svg>';
    const open = () =>
      openLayerPicker(s, {
        tool: tl('Crosstalk-Tool'),
        pairs: 'ordered',
        pairLabel: tl('Nachbarlage'),
        pairNote: tl('Aggressor auf der einen, Victim auf der anderen Lage zwischen denselben Ebenen (Dual-Stripline).'),
      });
    const pick = el('button', { type: 'button', class: 'btn ghost small link-pick', title: tl('H, εr, T und Leitungsart aus einer Signallage (Nachbarlage: aus zwei benachbarten) des gemeinsamen Lagenaufbaus übernehmen und verknüpft halten'), onclick: open });
    const change = el('button', { type: 'button', class: 'link-btn', title: tl('Andere Lage wählen oder Lagenaufbau bearbeiten'), onclick: open }, [tl('Ändern')]);
    const release = el('button', { type: 'button', class: 'link-btn', title: tl('Verknüpfung lösen: die Werte bleiben, folgen aber dem Lagenaufbau nicht mehr'), onclick: () => s.unlink() }, [tl('Lösen')]);
    const head = el('div', { class: 'link-head' }, [pick, change, release]);
    const note = el('div', { class: 'link-note' });
    const bar = el('div', { class: 'link-bar' }, [head, note]);
    this.syncers.push(() => {
      const info = s.linkInfo();
      bar.classList.toggle('on', !!s.link);
      change.style.display = release.style.display = s.link ? '' : 'none';
      const label = (...parts: (string | Node)[]) => {
        pick.innerHTML = chain;
        pick.append(el('span', {}, parts));
      };
      if (!s.link || !info) {
        label(s.params.topology === 'broadside' ? tl('Mit Lagen verknüpfen …') : tl('Mit Lage verknüpfen …'));
        note.replaceChildren();
        return;
      }
      if ('error' in info) {
        label(tl`${linkLabel(s.stack, s.link)} nicht verwendbar`);
        note.className = 'link-note warn';
        note.textContent = info.error + tl('. Die Werte bleiben, bis eine andere Lage gewählt oder die Verknüpfung gelöst wird.');
        return;
      }
      label(tl('Verknüpft mit '), el('b', {}, [linkLabel(s.stack, s.link)]));
      note.className = 'link-note';
      // which line is where; the cross-section draws the aggressor below
      const where =
        info.idx2 !== undefined
          ? tl`Aggressor auf ${s.stack.cu[info.idx].name}, Victim auf ${s.stack.cu[info.idx2].name}${info.idx < info.idx2 ? tl(' (gespiegelt gezeichnet: Aggressor unten)') : ''}. `
          : '';
      const over = s.overrides;
      if (over.length) {
        const reset = el('button', { type: 'button', class: 'link-btn', onclick: () => s.resetOverrides() }, [tl('zurücksetzen')]);
        note.replaceChildren(tl`${where}Lokal überschrieben: ${over.map((k) => LINK_LABEL[k]).join(', ')} · `, reset);
      } else note.textContent = tl`${where}Werte folgen dem Lagenaufbau; Änderungen hier gelten nur für dieses Profil.`;
    });
    return bar;
  }

  sync(): void {
    for (const r of this.rows) r.sync();
    for (const f of this.syncers) f();
  }
}
