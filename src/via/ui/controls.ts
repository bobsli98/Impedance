import type { ViaStore, StackMode } from '../store';
import type { ViaParams, ViaKind } from '../types';
import { STACK_PRESETS, presetStackup, layerZ, signalLayers, defaultRoles, quickMinH, quickDielH } from '../../suite/stackup';
import { canBackdrill, viaSpan } from '../geometry';
import { fmtLen, UNIT_LABEL, fmt } from '../../app/units';
import { el, segmented, toggle } from '../../ui/dom';
import { NumRow, type NumSpec } from './numrow';
import { tl } from '../../i18n';
import { toast } from '../../ui/dom';
import { stackVias, viaFromStack, stackViaLabel } from '../fromStack';

const FOLD_KEY = 'via-folded';
const DEFAULT_FOLDED = new Set(['port']);

export class ViaControls {
  readonly root: HTMLElement;
  private rows: NumRow[] = [];
  private syncers: (() => void)[] = [];
  private folds: Record<string, boolean> = {};
  onRelease: () => void = () => {};
  onEditStack: () => void = () => {};

  constructor(private store: ViaStore) {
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
    });
    this.rows.push(r);
    return r.root;
  }

  private len(key: keyof ViaParams, sym: string, label: string, min: number, max: number, extra: Partial<NumSpec> = {}): HTMLElement {
    const s = this.store;
    return this.row({
      sym, label, kind: 'len', min, max, log: true, hardMin: 0, hardMax: 20,
      get: () => s.params[key] as number,
      set: (v) => s.setParams({ [key]: v } as Partial<ViaParams>),
      ...extra,
    });
  }

  private layerSelect(get: () => number, set: (v: number) => void, options: () => number[], title: string): { root: HTMLSelectElement; sync: () => void } {
    const sel = el('select', { class: 'layer-select', title }) as HTMLSelectElement;
    sel.addEventListener('change', () => set(Number(sel.value)));
    const sync = () => {
      const st = this.store.stack;
      const opts = options();
      const sig = opts.map((i) => `${i}:${st.cu[i].name}:${st.cu[i].role}`).join('|');
      if (sel.dataset.sig !== sig) {
        sel.dataset.sig = sig;
        sel.replaceChildren(...opts.map((i) => el('option', { value: String(i) }, [`${st.cu[i].name}${st.cu[i].role === 'plane' ? tl(' (Ebene)') : ''}`])));
      }
      sel.value = String(get());
    };
    return { root: sel, sync };
  }

  private build(): void {
    const s = this.store;
    const P = () => s.params;
    const set = (patch: Partial<ViaParams>) => s.setParams(patch);
    const L = (mm: number) => `${fmtLen(mm, s.ui.unit)} ${UNIT_LABEL[s.ui.unit]}`;

    // ---------------------------------------------------------------- via type
    const modeSeg = segmented<'se' | 'diff'>(
      [
        { value: 'se', label: 'Single', title: tl('Ein Signal-Via mit Masse-Vias') },
        { value: 'diff', label: 'Diff', title: tl('Differenzielles Via-Paar') },
      ],
      () => (P().diff ? 'diff' : 'se'),
      (v) => {
        const diff = v === 'diff';
        if (diff === P().diff) return;
        // pairs usually sit between two return vias on the pair axis
        set(diff ? { diff, gnd: 2, gndDist: Math.max(P().gndDist, 0.8) } : { diff, gnd: 4 });
      },
      'small head-seg',
    );
    const kindSeg = segmented<ViaKind>(
      [
        { value: 'through', label: tl('Durchgehend'), title: tl('Durchkontaktierung durch die ganze Leiterplatte') },
        { value: 'blind', label: 'Blind/Buried', title: tl('Bohrung nur über einen Teil der Lagen') },
        { value: 'micro', label: 'Microvia', title: tl('Gestapelte lasergebohrte Microvias mit Pads auf jeder Lage') },
      ],
      () => P().kind,
      (k) => this.setKind(k),
      'full',
    );
    const st = () => s.stack;
    const allLayers = () => st().cu.map((_, i) => i);
    const fromSel = this.layerSelect(() => viaSpan(st(), P()).from, (v) => set({ from: v }), () => allLayers().slice(0, -1), tl('Erste Lage der Bohrung'));
    const toSel = this.layerSelect(() => viaSpan(st(), P()).to, (v) => set({ to: v }), () => allLayers().slice(1), tl('Letzte Lage der Bohrung'));
    const spanRow = el('div', { class: 'subrow' }, [el('span', {}, [tl('Bohrung')]), fromSel.root, el('span', { class: 'muted' }, [tl('bis')]), toSel.root]);
    // the via types of the layer stack tab
    const typeSel = el('select', { class: 'via-from-stack', title: tl('Art, Bohrspanne und Bohrung eines Via-Typs aus dem Reiter Lagenaufbau übernehmen; Pads und Antipad behalten ihren Ring und Abstand') }) as HTMLSelectElement;
    typeSel.addEventListener('change', () => {
      const id = typeSel.value;
      if (!id) return;
      const patch = viaFromStack(s.shared, id, P());
      if (!patch) return;
      s.setStack(s.shared, patch);
      const v = s.shared.doc?.vias?.find((x) => x.id === id);
      toast(tl`Via-Typ „${v?.name || 'Via'}“ aus dem Lagenaufbau übernommen`);
    });
    const typeRow = el('div', { class: 'subrow via-type-row' }, [typeSel]);
    const syncTypes = () => {
      const list = stackVias(s.shared);
      typeRow.style.display = list.length ? '' : 'none';
      if (!list.length) return;
      const p = P();
      const on = s.stackMode === 'shared' ? list.find((x) => {
        const q = viaFromStack(s.shared, x.v.id, p)!;
        return q.kind === p.kind && q.from === viaSpan(st(), p).from && q.to === viaSpan(st(), p).to && Math.abs(q.drill! - p.drill) < 1e-6;
      }) : undefined;
      typeSel.replaceChildren(
        el('option', { value: '' }, [tl('Via-Typ aus dem Lagenaufbau …')]),
        ...list.map((x) => el('option', { value: x.v.id }, [stackViaLabel(s.shared, x, L)])),
      );
      typeSel.value = on?.v.id ?? '';
      if (on) typeSel.options[0].hidden = true;
    };
    this.syncers.push(() => {
      syncTypes();
      modeSeg.sync();
      kindSeg.sync();
      fromSel.sync();
      toSel.sync();
      spanRow.style.display = P().kind === 'through' ? 'none' : '';
    });
    this.root.append(
      this.section('Via', [typeRow, kindSeg.root, spanRow], modeSeg.root, '', {
        id: 'type',
        summary: () => `${P().diff ? tl('Paar') : 'Single'} · ${{ through: tl('durchgehend'), blind: 'Blind/Buried', micro: 'Microvia' }[P().kind]}`,
      }),
    );
    this.root.append(this.boardCard());

    // ---------------------------------------------------------------- signal path
    const sigIn = () => {
      const { from, to } = viaSpan(st(), P());
      return signalLayers(st()).filter((i) => i >= from && i <= to);
    };
    const entrySel = this.layerSelect(() => P().entry, (v) => set(v === P().exit ? { entry: v, exit: P().entry } : { entry: v }), sigIn, tl('Lage, auf der die Leitung ankommt'));
    const exitSel = this.layerSelect(() => P().exit, (v) => set(v === P().entry ? { exit: v, entry: P().exit } : { exit: v }), sigIn, tl('Lage, auf der die Leitung weitergeht'));
    const pathRow = el('div', { class: 'subrow path-row' }, [el('span', {}, [tl('Von')]), entrySel.root, el('span', { class: 'arrow' }, ['→']), exitSel.root]);
    const stubInfo = el('div', { class: 'info-line' });
    const bdTop = toggle(tl('Stub oben rückbohren'), () => P().bdTop, (v) => set({ bdTop: v }), tl('Den ungenutzten Via-Teil oberhalb der oberen Signallage von außen aufbohren'));
    const bdBot = toggle(tl('Stub unten rückbohren'), () => P().bdBot, (v) => set({ bdBot: v }), tl('Den ungenutzten Via-Teil unterhalb der unteren Signallage von außen aufbohren'));
    const restRow = this.len('stubRest', 'S', tl('Reststub nach Rückbohrung'), 0.02, 0.5, {
      visible: () => (P().bdTop && canBackdrill(st(), P()).top) || (P().bdBot && canBackdrill(st(), P()).bot),
      hardMin: 0,
    });
    const bdRow = this.len('bdDia', 'Ø', tl('Rückbohrung'), 0.2, 1, {
      advanced: true,
      visible: () => (P().bdTop && canBackdrill(st(), P()).top) || (P().bdBot && canBackdrill(st(), P()).bot),
    });
    this.syncers.push(() => {
      entrySel.sync();
      exitSel.sync();
      const bd = canBackdrill(st(), P());
      bdTop.root.style.display = bd.top ? '' : 'none';
      bdBot.root.style.display = bd.bot ? '' : 'none';
      bdTop.sync();
      bdBot.sync();
      const z = layerZ(st());
      const { from, to } = viaSpan(st(), P());
      const up = Math.min(P().entry, P().exit), lo = Math.max(P().entry, P().exit);
      const top = (z.cuTop[up] + z.cuBot[up]) / 2 - z.cuTop[from];
      const bot = z.cuBot[to] - (z.cuTop[lo] + z.cuBot[lo]) / 2;
      const parts: string[] = [];
      if (top > 0.06) parts.push(tl`oben ${L(top)}${P().bdTop && bd.top ? tl(' (rückgebohrt)') : ''}`);
      if (bot > 0.06) parts.push(tl`unten ${L(bot)}${P().bdBot && bd.bot ? tl(' (rückgebohrt)') : ''}`);
      stubInfo.innerHTML = parts.length ? `<span>Stub</span> <b>${parts.join(' · ')}</b>` : tl('<span>Kein nennenswerter Stub</span>');
    });
    // the traces leading to the pads: only for the field picture (the numbers start at the pads)
    const traceRow = this.len('traceW', 'W', tl('Leiterbreite Anbindung'), 0.05, 0.6, {
      title: tl('Breite der Leiterbahnen an Eingang und Ausgang. Sie gehen ins Feldbild ein; die Kennwerte gelten von Pad zu Pad.'),
    });
    this.root.append(
      this.section(tl('Signalführung'), [pathRow, traceRow, stubInfo, bdTop.root, bdBot.root, restRow, bdRow], undefined, '', {
        id: 'path',
        summary: () => `${st().cu[P().entry]?.name} → ${st().cu[P().exit]?.name}`,
      }),
    );

    // ---------------------------------------------------------------- drill & pads
    const shapeSeg = segmented<'round' | 'oval'>(
      [
        { value: 'oval', label: tl('Oval (gemeinsam)'), title: tl('Ein gemeinsames Langloch-Antipad um beide Vias') },
        { value: 'round', label: tl('Rund je Via'), title: tl('Ein rundes Antipad um jedes Via') },
      ],
      () => P().antipadShape,
      (v) => set({ antipadShape: v }),
      'full small',
    );
    const shapeRow = el('div', { class: 'subrow' }, [el('span', {}, ['Antipad']), shapeSeg.root]);
    const nfp = toggle(tl('Nicht-funktionale Pads'), () => P().nfp, (v) => set({ nfp: v }), tl('Pads auch auf Lagen ohne Anschluss (sonst entfernt)'));
    nfp.root.classList.add('adv');
    this.syncers.push(() => {
      shapeSeg.sync();
      shapeRow.style.display = P().diff ? '' : 'none';
      nfp.sync();
      nfp.root.style.display = P().kind === 'micro' ? 'none' : '';
    });
    this.root.append(
      this.section(
        tl('Bohrung & Pads'),
        [
          this.len('drill', 'd', tl('Bohrung (Ø)'), 0.05, 1),
          this.len('pad', 'P', tl('Pad (Ø)'), 0.1, 1.5),
          this.len('antipad', 'A', tl('Antipad (Ø, Ebenen)'), 0.2, 3),
          this.len('pitch', 'p', tl('Pitch (Mitte–Mitte)'), 0.3, 3, { visible: () => P().diff }),
          shapeRow,
          nfp.root,
        ],
        undefined,
        '',
        {
          id: 'pads',
          summary: () => `d ${fmtLen(P().drill, s.ui.unit)} · P ${fmtLen(P().pad, s.ui.unit)} · A ${fmtLen(P().antipad, s.ui.unit)}${P().diff ? ` · p ${fmtLen(P().pitch, s.ui.unit)}` : ''} ${UNIT_LABEL[s.ui.unit]}`,
        },
      ),
    );

    // ---------------------------------------------------------------- return vias
    const chips = el('div', { class: 'chips gnd-chips' });
    const chipBtns = [0, 1, 2, 3, 4, 6, 8].map((n) => {
      const b = el('button', { type: 'button', class: 'chip', onclick: () => set({ gnd: n }) }, [String(n)]);
      chips.append(b);
      return { n, b };
    });
    const gndInfo = el('div', { class: 'info-line' });
    this.syncers.push(() => {
      for (const { n, b } of chipBtns) {
        b.classList.toggle('on', P().gnd === n);
        b.style.display = n === 0 && !P().diff ? 'none' : '';
      }
      const g = P().gnd;
      gndInfo.innerHTML =
        g === 0
          ? tl('<span>Ohne Masse-Vias: nur das Gegentaktsignal hat einen definierten Rückweg</span>')
          : tl`<span>${g} Via${g > 1 ? 's' : ''} ${P().diff ? tl('um das Paar') : tl('im Kreis')}, Abstand Mitte–Mitte</span>`;
    });
    this.root.append(
      this.section(
        tl('Masse-Vias'),
        [
          el('div', { class: 'subrow' }, [el('span', {}, [tl('Anzahl')]), chips]),
          gndInfo,
          this.len('gndDist', 'R', tl('Abstand zum Signal-Via'), 0.3, 3, { visible: () => P().gnd > 0 }),
          this.len('gndDrill', 'd', tl('Bohrung Masse-Vias'), 0.05, 1, { visible: () => P().gnd > 0, advanced: true }),
        ],
        undefined,
        '',
        { id: 'gnd', summary: () => (P().gnd ? tl`${P().gnd} × im Abstand ${L(P().gndDist)}` : tl('keine')) },
      ),
    );

    // ---------------------------------------------------------------- port & frequency (expert)
    const num = (sym: string, label: string, kind: NumSpec['kind'], key: keyof ViaParams, min: number, max: number, extra: Partial<NumSpec> = {}) =>
      this.row({
        sym, label, kind, min, max, hardMin: min / 10, hardMax: max * 4,
        get: () => P()[key] as number,
        set: (v) => set({ [key]: v } as Partial<ViaParams>),
        ...extra,
      });
    this.root.append(
      this.section(
        tl('Anschluss & Frequenz'),
        [
          num('Z', tl('Bezugsimpedanz der Ports'), 'ohm', 'zRef', 20, 120, { visible: () => !P().diff }),
          num('Z', tl('Bezugsimpedanz (differenziell)'), 'ohm', 'zRefDiff', 40, 200, { visible: () => P().diff }),
          num('f', tl('Bewertungsfrequenz'), 'freq', 'fEval', 0.5, 60, { log: true }),
          num('f', tl('Diagramm bis'), 'freq', 'fMax', 5, 120, { log: true }),
          num('t', tl('Anstiegszeit (TDR, 10–90 %)'), 'ps', 'rise', 5, 100, { log: true }),
        ],
        undefined,
        'adv',
        { id: 'port', summary: () => `${fmt(P().diff ? P().zRefDiff : P().zRef, 3)} Ω · ${fmt(P().fEval, 3)} GHz · ${fmt(P().rise, 3)} ps` },
      ),
    );
  }

  /**
   * The board: a quick one (layer count, thickness, εr, planes by click) that
   * lives with the via, or the suite's shared stackup.
   */
  private boardCard(): HTMLElement {
    const s = this.store;
    const Q = () => s.quick;
    const L = (mm: number) => `${fmtLen(mm, s.ui.unit)} ${UNIT_LABEL[s.ui.unit]}`;
    const quick = () => s.stackMode === 'quick';
    const modeSeg = segmented<StackMode>(
      [
        { value: 'quick', label: tl('Schnell'), title: tl('Leiterplatte mit Lagenzahl, Dicke und εr – gleichmäßige Lagenabstände, nur für diese Rechnung') },
        { value: 'shared', label: tl('Lagenaufbau'), title: tl('Der gemeinsame, detaillierte Lagenaufbau der Suite (auch im Leiterbahn-Tool)') },
      ],
      () => s.stackMode,
      (m) => s.setStackMode(m),
      'full small',
    );

    // quick board
    const qrow = (spec: Omit<NumSpec, 'visible'>) => this.row({ ...spec, visible: quick });
    const roleChips = el('div', { class: 'chips role-chips' });
    const roleRow = el('div', { class: 'subrow role-row' }, [el('span', {}, [tl('Ebenen')]), roleChips]);
    const quickInfo = el('div', { class: 'info-line' });
    const toDetail = el('button', { type: 'button', class: 'link-btn adv', title: tl('Diesen Aufbau im Editor verfeinern (wird damit zum gemeinsamen Lagenaufbau)'), onclick: () => this.onEditStack() }, [tl('Detailliert bearbeiten →')]);
    const quickBody = el('div', { class: 'quick-body' }, [
      qrow({ sym: 'n', label: tl('Lagen'), kind: 'int', min: 2, max: 16, hardMin: 2, hardMax: 24, get: () => Q().n, set: (v) => this.setLayers(v) }),
      qrow({ sym: 'H', label: tl('Leiterplattendicke'), kind: 'len', min: 0.2, max: 4, log: true, hardMin: 0.05, hardMax: 10, get: () => Q().H, set: (v) => s.setQuick({ H: v }) }),
      qrow({ sym: 'εr', label: tl('Dielektrikum'), kind: 'num', min: 2, max: 10, hardMin: 1, hardMax: 20, get: () => Q().er, set: (v) => s.setQuick({ er: v }) }),
      qrow({ sym: 'tan δ', label: tl('Verlustfaktor'), kind: 'num', min: 0.001, max: 0.05, log: true, hardMin: 0, hardMax: 0.2, get: () => Q().tand, set: (v) => s.setQuick({ tand: v }), advanced: true }),
      qrow({ sym: 'T', label: tl('Kupferdicke'), kind: 'len', min: 0.009, max: 0.105, log: true, hardMin: 0.005, hardMax: 0.2, get: () => Q().t, set: (v) => s.setQuick({ t: v }), advanced: true }),
      roleRow,
      el('div', { class: 'subrow quick-info' }, [quickInfo, toDetail]),
    ]);
    let chipSig = '';
    this.syncers.push(() => {
      const q = Q();
      const sig = q.roles.join(',');
      if (sig !== chipSig) {
        chipSig = sig;
        roleChips.replaceChildren(
          ...q.roles.map((r, i) => {
            const b = el('button', {
              type: 'button',
              class: 'chip role ' + r,
              title: tl`L${i + 1}: ${r === 'plane' ? tl('Ebene') : tl('Signallage')} – klicken für ${r === 'plane' ? tl('Signallage') : tl('Ebene')}`,
              onclick: () => {
                const roles = Q().roles.slice();
                roles[i] = roles[i] === 'plane' ? 'signal' : 'plane';
                s.setQuick({ roles });
              },
            }, [String(i + 1)]);
            return b;
          }),
        );
      }
      const planes = q.roles.filter((r) => r === 'plane').length;
      quickInfo.innerHTML = tl`<span>${planes} Ebenen · Abstand je</span> <b>${L(quickDielH(q))}</b>`;
    });

    // shared stackup
    const presetSel = el('select', { class: 'stack-preset', title: tl('Vorlage für den Lagenaufbau') }) as HTMLSelectElement;
    presetSel.append(el('option', { value: 'custom' }, [tl('Eigener Aufbau')]));
    for (const pr of STACK_PRESETS) presetSel.append(el('option', { value: pr.id }, [pr.label]));
    presetSel.addEventListener('change', () => {
      if (presetSel.value === 'custom') return;
      s.setStack(presetStackup(presetSel.value));
    });
    const stackInfo = el('div', { class: 'info-line' });
    const editBtn = el('button', { type: 'button', class: 'btn small', onclick: () => this.onEditStack() }, [tl('Bearbeiten …')]);
    const sharedBody = el('div', { class: 'shared-body' }, [
      el('div', { class: 'subrow' }, [presetSel, editBtn]),
      stackInfo,
      el('div', { class: 'hint-line' }, [tl('Gilt auch im Leiterbahn-Tool (Lage übernehmen).')]),
    ]);
    this.syncers.push(() => {
      modeSeg.sync();
      quickBody.style.display = quick() ? '' : 'none';
      sharedBody.style.display = quick() ? 'none' : '';
      const stk = s.shared;
      presetSel.value = STACK_PRESETS.some((p) => p.id === stk.preset) ? stk.preset : 'custom';
      const planes = stk.cu.filter((c) => c.role === 'plane').length;
      stackInfo.innerHTML = tl`<span>${stk.cu.length} Lagen, davon ${planes} Ebenen</span> <b>${L(layerZ(stk).H)}</b>`;
    });
    return this.section(tl('Leiterplatte'), [modeSeg.root, quickBody, sharedBody], undefined, 'stack-card', {
      id: 'stack',
      summary: () => {
        const st = s.stack;
        const H = L(layerZ(st).H);
        return quick() ? tl`${Q().n} Lagen · ${H} · εr ${fmt(Q().er, 3)}` : tl`Lagenaufbau · ${st.cu.length} Lagen · ${H}`;
      },
    });
  }

  /** a new layer count keeps the board thickness when it can and resets the planes */
  private setLayers(n: number): void {
    const s = this.store;
    const q = s.quick;
    n = Math.round(Math.min(24, Math.max(2, n)));
    if (n === q.n) return;
    s.setQuick({ n, roles: defaultRoles(n), H: Math.max(q.H, quickMinH(n, q.t)) });
  }

  /** switching the via kind brings sensible spans and sizes along */
  private setKind(k: ViaKind): void {
    const s = this.store;
    const p = s.params;
    if (k === p.kind) return;
    const up = Math.min(p.entry, p.exit), lo = Math.max(p.entry, p.exit);
    if (k === 'through') s.setParams({ kind: k, ...(p.kind === 'micro' ? { drill: 0.25, pad: 0.5, antipad: 0.8, gndDrill: 0.25 } : {}) });
    else if (k === 'blind') s.setParams({ kind: k, from: up, to: lo, bdTop: false, bdBot: false, ...(p.kind === 'micro' ? { drill: 0.25, pad: 0.5, antipad: 0.8, gndDrill: 0.25 } : {}) });
    else
      s.setParams({
        kind: k, from: up, to: lo, drill: 0.1, pad: 0.25, antipad: 0.5, gndDrill: 0.1, gndDist: Math.min(p.gndDist, 0.6), bdTop: false, bdBot: false,
        ...(p.diff ? { pitch: Math.min(p.pitch, 0.6) } : {}),
      });
  }

  sync(): void {
    for (const r of this.rows) r.sync();
    for (const f of this.syncers) f();
  }
}
