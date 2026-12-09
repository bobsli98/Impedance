import type { Params, Topology } from '../core/types';
import type { Store } from '../app/store';
import { NUM_DEFS, DEF_BY_KEY, type NumDef, type NumKey, TOPOLOGY_LABEL, isShown } from '../app/paramDefs';
import { MATERIALS, MASK_MATERIALS, topologyDefaults } from '../app/defaults';
import { toUnit, fromUnit, UNIT_LABEL, fmt, fmtLen, OZ_MM, type LengthUnit } from '../app/units';
import { isDiff, trapWidths, etchDelta, hasTopPlane, hatchedPlanes, hatchOn, hasCpw, buildStructure } from '../core/structure';
import { el, segmented, toggle } from './dom';
import { openLayerPicker } from './layerPicker';
import { LINK_KEYS, LINK_LABEL, linkLabel, linkSource, type LinkKey } from '../suite/project';
import { tl } from '../i18n';
import { numText } from './numText';

const TOPO_ICONS: Record<Topology, string> = {
  microstrip: `<svg viewBox="0 0 64 40"><rect x="4" y="32" width="56" height="4" class="cu"/><rect x="4" y="16" width="56" height="16" class="die"/><path d="M24 16l2-4h12l2 4z" class="cu"/></svg>`,
  embedded: `<svg viewBox="0 0 64 40"><rect x="4" y="32" width="56" height="4" class="cu"/><rect x="4" y="10" width="56" height="22" class="die"/><path d="M24 22l2-4h12l2 4z" class="cu"/></svg>`,
  stripline: `<svg viewBox="0 0 64 40"><rect x="4" y="33" width="56" height="4" class="cu"/><rect x="4" y="3" width="56" height="4" class="cu"/><rect x="4" y="7" width="56" height="26" class="die"/><path d="M24 22l2-4h12l2 4z" class="cu"/></svg>`,
  broadside: `<svg viewBox="0 0 64 40"><rect x="4" y="33" width="56" height="4" class="cu"/><rect x="4" y="3" width="56" height="4" class="cu"/><rect x="4" y="7" width="56" height="26" class="die"/><path d="M24 15l2 3h12l2-3z" class="cu"/><path d="M24 26l2-3h12l2 3z" class="cu"/></svg>`,
};

/** sections folded by default (rarely changed details) */
const DEFAULT_FOLDED = new Set(['etch', 'mask', 'hatch']);

/** copper share of a hatched plane (same as core/hatch, without loading the solver) */
const fillOf = (pitch: number, bar: number) => {
  const o = Math.max(0, pitch - bar) / pitch;
  return 1 - o * o;
};
const FOLD_KEY = 'impedance-folded';

function loadFolds(): Record<string, boolean> {
  try {
    const o = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}');
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}

interface Row {
  def: NumDef;
  root: HTMLElement;
  sym: HTMLElement;
  lbl: HTMLElement;
  input: HTMLInputElement;
  unit: HTMLElement;
  slider: HTMLInputElement;
  range: [number, number];
  /** the text syncRow() last put into the field */
  shown?: string;
  /** marker for values taken from or overriding the linked stackup layer */
  mark: HTMLButtonElement;
}

export class ControlsPanel {
  readonly root: HTMLElement;
  private rows = new Map<NumKey, Row>();
  private syncers: (() => void)[] = [];
  private folds = loadFolds();
  onHighlight: (dim: string | null) => void = () => {};
  onRelease: () => void = () => {};

  constructor(private store: Store) {
    this.root = el('div', { class: 'controls' });
    this.build();
    this.sync();
  }

  /**
   * A card. With `fold`, a click on the title folds it; a folded card shows a
   * one-line summary of its values instead of the controls.
   */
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
    btn.addEventListener('click', () => {
      this.folds[fold.id] = !this.isFolded(fold.id);
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify(this.folds));
      } catch {
        /* ignore */
      }
      this.sync();
    });
    this.syncers.push(() => {
      const f = this.isFolded(fold.id);
      sec.classList.toggle('folded', f);
      btn.setAttribute('aria-expanded', String(!f));
      sum.textContent = f ? fold.summary() : '';
      sum.title = sum.textContent ? tl`${sum.textContent} – aufklappen` : '';
    });
    return sec;
  }

  private isFolded(id: string): boolean {
    return this.folds[id] ?? DEFAULT_FOLDED.has(id);
  }

  /** compact "W 0.2 · S 0.18 mm · εr 4.2" summary of the shown parameters */
  private summary(keys: NumKey[]): string {
    const s = this.store;
    const p = s.params;
    const u = s.ui.unit;
    const defs = keys.map((k) => DEF_BY_KEY[k]).filter((d) => isShown(d, p, s.ui.level === 'expert'));
    const lens = defs.filter((d) => d.kind === 'len').map((d) => `${d.symbol(p)} ${fmtLen(p[d.key], u)}`);
    const ers = defs.filter((d) => d.kind === 'er').map((d) => fmt(p[d.key], 3));
    const parts: string[] = [];
    if (lens.length) parts.push(`${lens.join(' · ')} ${UNIT_LABEL[u]}`);
    if (ers.length) parts.push(`εr ${ers.join(' / ')}`);
    return parts.join(' · ');
  }

  private build(): void {
    const s = this.store;
    const setP = (patch: Partial<Params>) => s.setParams(patch);

    // --- topology
    const topoGrid = el('div', { class: 'topo-grid' });
    const topoBtns = (Object.keys(TOPO_ICONS) as Topology[]).map((t) => {
      const b = el('button', { type: 'button', class: 'topo', title: TOPOLOGY_LABEL[t] }, []);
      b.innerHTML = TOPO_ICONS[t] + `<span>${TOPOLOGY_LABEL[t].replace(/[- ](microstrip|stripline)$/i, '<br>$1')}</span>`;
      b.addEventListener('click', () => {
        if (s.params.topology === t) return;
        const diff = t === 'broadside' ? true : s.params.diff;
        setP({ topology: t, diff, ...topologyDefaults(t, diff) });
      });
      topoGrid.append(b);
      return b;
    });
    this.syncers.push(() => topoBtns.forEach((b, i) => b.classList.toggle('on', (Object.keys(TOPO_ICONS) as Topology[])[i] === s.params.topology)));
    const modeSeg = segmented<'se' | 'diff'>(
      [
        { value: 'se', label: 'Single', title: tl('Single-ended: eine Leitung gegen Masse') },
        { value: 'diff', label: 'Diff', title: tl('Differenzielles Paar') },
      ],
      () => (isDiff(s.params) ? 'diff' : 'se'),
      (v) => {
        if (s.params.topology === 'broadside') return;
        const diff = v === 'diff';
        if (diff === s.params.diff) return;
        const defs = topologyDefaults(s.params.topology, diff);
        // a linked trace keeps the heights of its layer; only W and S change
        if (s.link) for (const k of LINK_KEYS) delete (defs as Record<string, unknown>)[k];
        setP({ diff, ...defs });
      },
      'small head-seg',
    );
    this.syncers.push(() => {
      modeSeg.sync();
      modeSeg.root.classList.toggle('disabled', s.params.topology === 'broadside');
    });
    this.root.append(
      this.section(tl('Leitungstyp'), [topoGrid], modeSeg.root, 'topo-card', {
        id: 'topo',
        summary: () => TOPOLOGY_LABEL[s.params.topology],
      }),
    );

    // --- conductor
    const ozChips = el('div', { class: 'chips' });
    for (const [lbl, oz] of [['½ oz', 0.5], ['1 oz', 1], ['2 oz', 2], ['3 oz', 3]] as [string, number][]) {
      const b = el('button', { type: 'button', class: 'chip', onclick: () => setP({ t: +(oz * OZ_MM).toFixed(4) }) }, [lbl]);
      ozChips.append(b);
      this.syncers.push(() => b.classList.toggle('on', Math.abs(s.params.t - oz * OZ_MM) < 0.0006));
    }
    this.root.append(
      this.section(
        tl('Leiter'),
        [this.row('w'), this.row('s'), this.row('offset'), this.row('t'), ozChips],
        undefined,
        '',
        { id: 'cond', summary: () => this.summary(['w', 's', 'offset', 't']) },
      ),
    );

    // --- trapezoid / etch
    const etchSeg = segmented<Params['etchMode']>(
      [
        { value: 'delta', label: tl('Rückgang Δ'), title: tl('Ätzrückgang je Flanke (Δ = 0: rechteckig)') },
        { value: 'angle', label: tl('Winkel θ'), title: tl('Flankenwinkel zur Horizontalen (90°: rechteckig)') },
        { value: 'factor', label: tl('Ätzfaktor'), title: tl('Ätzfaktor T/Δ') },
      ],
      () => s.params.etchMode,
      (v) => setP({ etchMode: v }),
      'full',
    );
    const refSeg = segmented<Params['widthRef']>(
      [
        { value: 'base', label: tl('Basis'), title: tl('W ist die Breite der breiten Seite (Basis)') },
        { value: 'mid', label: tl('Mitte'), title: tl('W ist die Breite auf halber Höhe') },
        { value: 'narrow', label: tl('Schmal'), title: tl('W ist die Breite der schmalen Seite') },
      ],
      () => s.params.widthRef,
      (v) => setP({ widthRef: v }),
      'full small',
    );
    const traceOnSeg = segmented<'lower' | 'upper'>(
      [
        { value: 'lower', label: tl('unten'), title: tl('Leiter auf dem unteren Dielektrikum geätzt (Basis unten), seitlich vom oberen umgeben') },
        { value: 'upper', label: tl('oben'), title: tl('Leiter auf dem oberen Dielektrikum geätzt (Basis oben), seitlich vom unteren umgeben') },
      ],
      () => s.params.traceOn,
      (v) => setP({ traceOn: v }),
      'full small',
    );
    const coreSeg = segmented<'core' | 'pp'>(
      [
        { value: 'core', label: tl('Kern'), title: tl('Beide Leiter sind auf den Kern zwischen ihnen geätzt (Basis zum Kern)') },
        { value: 'pp', label: 'Prepreg', title: tl('Die Leiter liegen auf den äußeren Kernen, Prepreg füllt den Raum zwischen ihnen') },
      ],
      () => (s.params.coreBetween ? 'core' : 'pp'),
      (v) => setP({ coreBetween: v === 'core' }),
      'full small',
    );
    const etchInfo = el('div', { class: 'info-line' });
    const orientLabel = el('span', {});
    const orientWrap = el('div', { class: 'subrow' }, [orientLabel, traceOnSeg.root, coreSeg.root]);
    this.syncers.push(() => {
      etchSeg.sync();
      refSeg.sync();
      traceOnSeg.sync();
      coreSeg.sync();
      const p = s.params;
      // outer-layer microstrip is always etched from above: nothing to choose;
      // a conductor without thickness has neither shape nor orientation
      const flat = p.t === 0;
      orientWrap.style.display = p.topology === 'microstrip' || flat ? 'none' : '';
      etchSeg.root.style.display = flat ? 'none' : '';
      traceOnSeg.root.style.display = p.topology === 'stripline' || p.topology === 'embedded' ? '' : 'none';
      coreSeg.root.style.display = p.topology === 'broadside' ? '' : 'none';
      orientLabel.textContent = p.topology === 'broadside' ? tl('Dazwischen') : tl('Geätzt auf');
      // the width reference only matters for a real trapezoid
      refWrap.style.display = flat || etchDelta(p) === 0 ? 'none' : '';
      const tw = trapWidths(p, p.w);
      const d = etchDelta(p);
      const ang = p.t > 0 ? (d > 0 ? (Math.atan2(p.t, d) * 180) / Math.PI : 90) : 90;
      const u = s.ui.unit;
      const clipped = p.t > 0 && tw.narrow <= tw.base * 0.0201;
      etchInfo.innerHTML = flat
        ? tl('Leiter ohne Dicke (T = 0): Trapezform und Ausrichtung haben keine Wirkung.')
        : d === 0
          ? tl('Rechteckiger Querschnitt (keine Ätzflanke)')
          : tl`<span>Basis <b>${fmtLen(tw.base, u)}</b></span> · <span>Schmal <b>${fmtLen(tw.narrow, u)}</b> ${UNIT_LABEL[u]}</span> · <span>θ <b>${fmt(ang, 3)}°</b></span> · <span>Δ <b>${fmtLen(d, u, 3)}</b></span>` +
            (clipped ? tl`<div class="warn">Ätzung größer als die Leiterbreite zulässt: schmale Seite auf 2 % der Basis begrenzt (Dreieck).</div>` : '');
    });
    const refWrap = el('div', { class: 'subrow' }, [el('span', {}, [tl('Bezug W')]), refSeg.root]);
    this.root.append(
      this.section(tl('Trapezform & Ätzung'), [etchSeg.root, this.row('etchDelta'), this.row('etchAngle'), this.row('etchFactor'), refWrap, orientWrap, etchInfo], undefined, 'adv', {
        id: 'etch',
        summary: () => {
          const p = s.params;
          if (p.t === 0) return tl('ohne Wirkung bei T = 0');
          if (etchDelta(p) === 0) return tl('rechteckig (Δ = 0)');
          const how = p.etchMode === 'angle' ? `θ ${fmt(p.etchAngle, 3)}°` : p.etchMode === 'factor' ? tl`Ätzfaktor ${fmt(p.etchFactor, 3)}` : `Δ ${fmtLen(p.etchDelta, s.ui.unit)} ${UNIT_LABEL[s.ui.unit]}`;
          return `${how} · ${{ base: tl('W an der Basis'), mid: tl('W in der Mitte'), narrow: tl('W an der schmalen Seite') }[p.widthRef]}`;
        },
      }),
    );

    // --- dielectric
    const symToggle = toggle(tl('Symmetrisch'), () => s.params.symmetric, (v) => setP({ symmetric: v, h2: s.params.h1 }), tl('Leiter mittig zwischen den Ebenen (H₁ = H₂)'));
    symToggle.root.classList.add('small', 'hide-folded');
    this.syncers.push(() => {
      symToggle.sync();
      symToggle.root.style.display = s.params.topology === 'stripline' ? '' : 'none';
    });
    this.root.append(
      this.section(
        tl('Dielektrikum'),
        [this.linkBar(), this.row('h1'), this.row('er1', MATERIALS), this.row('hs'), this.row('ers', MATERIALS), this.row('h2'), this.row('er2', MATERIALS)],
        symToggle.root,
        '',
        {
          id: 'diel',
          summary: () => {
            const li = s.linkInfo();
            const from = li && !('error' in li) && s.link ? `${linkLabel(s.stack, s.link)}${s.overrides.length ? '*' : ''} · ` : '';
            return from + this.summary(['h1', 'hs', 'h2', 'er1', 'ers', 'er2']);
          },
        },
      ),
    );

    // --- solder mask
    const maskToggle = toggle('', () => s.params.mask, (v) => setP({ mask: v }), tl('Lötstopplack ein/aus'));
    const maskSec = this.section(tl('Lötstopplack'), [this.row('maskEr', MASK_MATERIALS), this.row('c1'), this.row('c2'), this.row('c3')], maskToggle.root, 'mask-card', {
      id: 'mask',
      summary: () => (s.params.mask ? this.summary(['c1', 'c2', 'c3', 'maskEr']) : ''),
    });
    this.syncers.push(() => {
      maskToggle.sync();
      maskSec.style.display = s.params.topology === 'microstrip' ? '' : 'none';
      maskSec.classList.toggle('collapsed', !s.params.mask);
    });
    this.root.append(maskSec);

    // --- coplanar ground: ground strips on the trace layer
    const cpwToggle = toggle('', () => s.params.cpw, (v) => setP({ cpw: v }), tl('Massestreifen links und rechts auf der Leiterlage ein/aus'));
    const cpwInfo = el('div', { class: 'info-line' });
    const leftSeg = segmented<Params['cpwLeft']>(
      [
        { value: 'same', label: tl('wie rechts'), title: tl('Masse auf beiden Seiten im Abstand G') },
        { value: 'other', label: tl('eigenes G'), title: tl('Links ein anderer Abstand zur Masse') },
        { value: 'none', label: tl('keine'), title: tl('Masse nur auf einer Seite (z. B. Leiterbahn entlang einer Massefläche)') },
      ],
      () => s.params.cpwLeft,
      (v) => setP({ cpwLeft: v }),
      'full small',
    );
    const leftWrap = el('div', { class: 'subrow adv' }, [el('span', {}, [tl('Links')]), leftSeg.root]);
    const cpwSec = this.section(tl('Koplanare Masse'), [this.row('cpwG'), leftWrap, this.row('cpwGL'), this.row('cpwW'), cpwInfo], cpwToggle.root, 'cpw-card', {
      id: 'cpw',
      summary: () => {
        const p = s.params;
        if (!hasCpw(p)) return '';
        return this.summary(['cpwG', 'cpwGL', 'cpwW']) + (p.cpwLeft === 'none' ? tl(' · nur rechts') : '');
      },
    });
    this.syncers.push(() => {
      const p = s.params;
      cpwToggle.sync();
      leftSeg.sync();
      cpwSec.style.display = p.topology === 'broadside' ? 'none' : '';
      cpwSec.classList.toggle('collapsed', !p.cpw);
      if (!hasCpw(p)) return cpwInfo.replaceChildren();
      const u = s.ui.unit;
      const L = (v: number) => `${fmtLen(v, u)} ${UNIT_LABEL[u]}`;
      // the nearest plane: below, or above in a stripline
      const hNear = p.topology === 'stripline' ? Math.min(p.h1, p.symmetric ? p.h1 : p.h2) : p.h1;
      cpwInfo.innerHTML =
        tl`<div class="note">Massestreifen auf Massepotential (mit Vias angebunden), G an der breiten Seite gemessen wie S. Ab W_G ≈ 2·H wirkt ein Streifen wie eine durchgehende Massefläche.</div>` +
        (p.cpwG > 2 * hNear
          ? tl`<div class="note">G ist groß gegen den Abstand zur Ebene (${L(hNear)}): die koplanare Masse ändert Z nur noch wenig.</div>`
          : '') +
        (p.cpwW < hNear ? tl`<div class="warn">Massestreifen schmaler als der Abstand zur Ebene: Z hängt von W_G ab – die tatsächliche Kupferbreite eintragen.</div>` : '');
    });
    this.root.append(cpwSec);

    // --- hatched reference planes
    this.root.append(this.hatchCard());

    // --- simple mode: what the hidden expert settings currently assume
    const assume = el('div', { class: 'assume-list' });
    const toExpert = el('button', { type: 'button', class: 'link-btn hide-folded', title: tl('Im Expertenmodus anpassen'), onclick: () => s.setUI({ level: 'expert' }) }, [tl('Anpassen →')]);
    this.syncers.push(() => {
      const p = s.params;
      const u = s.ui.unit;
      const L = (v: number) => `${fmtLen(v, u)} ${UNIT_LABEL[u]}`;
      const items: [string, string][] = [];
      if (etchDelta(p) === 0) items.push([tl('Querschnitt'), p.t === 0 ? tl('ohne Dicke') : tl('rechteckig (Δ = 0)')]);
      else {
        const how =
          p.etchMode === 'angle' ? tl`Flanke ${fmt(p.etchAngle, 3)}°` : p.etchMode === 'factor' ? tl`Ätzfaktor ${fmt(p.etchFactor, 3)}` : tl`Δ ${L(etchDelta(p))} je Flanke`;
        items.push([tl('Querschnitt'), tl`Trapez, ${how}`]);
        items.push([tl('W gemessen an'), { base: tl('breiter Seite'), mid: tl('Mitte'), narrow: tl('schmaler Seite') }[p.widthRef]]);
      }
      if (p.topology === 'broadside' && p.offset !== 0) items.push([tl('Seitlicher Versatz'), L(p.offset)]);
      if (p.topology === 'microstrip' && p.mask) items.push([tl('Lötstopplack'), tl`εr ${fmt(p.maskEr, 3)}, ${L(p.c2)} auf Leiter`]);
      if ((p.topology === 'stripline' || p.topology === 'embedded') && p.traceOn === 'upper') items.push([tl('Geätzt auf'), tl('oberem Dielektrikum')]);
      if (p.topology === 'broadside' && !p.coreBetween) items.push([tl('Aufbau'), tl('Prepreg zwischen den Leitern')]);
      if (hasCpw(p)) items.push([tl('Massestreifen'), tl`${L(p.cpwW)} breit` + (p.cpwLeft === 'other' ? tl`, links G ${L(p.cpwGL)}` : p.cpwLeft === 'none' ? tl(', nur rechts') : '')]);
      if (hatchOn(p)) {
        items.push([tl('Hinter der Hatch'), p.hatchBackH > 0 ? tl`${L(p.hatchBackH)}, εr ${fmt(p.hatchBackEr, 3)}, dann ${p.hatchBackGnd ? tl('Masse') : tl('Luft')}` : p.hatchBackGnd ? tl('Masse') : tl('Luft')]);
        if (p.hatchOffset !== 0) items.push([tl('Hatch-Versatz'), L(p.hatchOffset)]);
      }
      assume.replaceChildren(...items.map(([k, v]) => el('div', { class: 'assume-item' }, [el('span', {}, [k]), el('b', {}, [v])])));
    });
    this.root.append(
      this.section(tl('Weitere Annahmen'), [assume], toExpert, 'simple-only assume', {
        id: 'assume',
        summary: () => [...assume.querySelectorAll('b')].map((b) => b.textContent).join(' · '),
      }),
    );
  }

  /** solid or hatched reference planes */
  private hatchCard(): HTMLElement {
    const s = this.store;
    const setP = (patch: Partial<Params>) => s.setParams(patch);
    type H = Params['hatch'];
    const one = segmented<H>(
      [
        { value: 'off', label: tl('Massiv'), title: tl('Durchgehende Referenzfläche') },
        { value: 'bottom', label: tl('Gehacht'), title: tl('Referenzfläche als Gitter aus Stegen (Hatch), z. B. bei flexiblen Leiterplatten') },
      ],
      () => (s.params.hatch === 'off' ? 'off' : 'bottom'),
      (v) => setP({ hatch: v }),
      'full',
    );
    const two = segmented<H>(
      [
        { value: 'off', label: tl('Massiv'), title: tl('Beide Referenzflächen durchgehend') },
        { value: 'bottom', label: tl('Unten'), title: tl('Untere Referenzfläche gehacht') },
        { value: 'top', label: tl('Oben'), title: tl('Obere Referenzfläche gehacht') },
        { value: 'both', label: tl('Beide'), title: tl('Beide Referenzflächen gehacht') },
      ],
      () => s.params.hatch,
      (v) => setP({ hatch: v }),
      'full',
    );
    const angle = segmented<'45' | '90'>(
      [
        { value: '45', label: '45°', title: tl('Stege diagonal zur Leitung (üblich: die Leitung sieht im Mittel überall dasselbe Gitter)') },
        { value: '90', label: '90°', title: tl('Stege längs und quer zur Leitung') },
      ],
      () => (s.params.hatchAngle === 90 ? '90' : '45'),
      (v) => setP({ hatchAngle: Number(v) }),
      'full small',
    );
    const angleWrap = el('div', { class: 'subrow' }, [el('span', {}, [tl('Winkel')]), angle.root]);
    const backGnd = toggle(
      tl('Masse hinter der Hatch'),
      () => s.params.hatchBackGnd,
      (v) => setP({ hatchBackGnd: v }),
      tl('Hinter dem Dielektrikum Hₕ liegt eine durchgehende Massefläche; sonst Luft (z. B. Außenlage einer Flex-Leiterplatte)'),
    );
    backGnd.root.classList.add('small', 'adv');
    const info = el('div', { class: 'info-line' });
    const cpwNote = el('div', { class: 'info-line' }, [el('div', { class: 'note' }, [tl('Mit koplanarer Masse wird die Referenzfläche massiv gerechnet.')])]);
    const body = el('div', { class: 'hatch-body' }, [angleWrap, this.row('hatchPitch'), this.row('hatchBar'), this.row('hatchOffset'), this.row('hatchBackH'), this.row('hatchBackEr'), backGnd.root, info]);
    const sec = this.section(tl('Referenzfläche'), [one.root, two.root, cpwNote, body], undefined, 'hatch-card', {
      id: 'hatch',
      summary: () => {
        const p = s.params;
        if (!hatchOn(p)) return tl('massiv');
        const u = s.ui.unit;
        const hp = hatchedPlanes(p);
        const which = hasTopPlane(p) ? (hp.top && hp.bottom ? tl('beide ') : hp.top ? tl('oben ') : tl('unten ')) : '';
        return tl`${which}gehacht ${p.hatchAngle === 90 ? 90 : 45}° · P ${fmtLen(p.hatchPitch, u)} / B ${fmtLen(p.hatchBar, u)} ${UNIT_LABEL[u]} · ${fmt(fillOf(p.hatchPitch, p.hatchBar) * 100, 2)} % Cu`;
      },
    });
    this.syncers.push(() => {
      const p = s.params;
      const top = hasTopPlane(p);
      one.sync();
      two.sync();
      angle.sync();
      backGnd.sync();
      const cp = hasCpw(p);
      one.root.style.display = top || cp ? 'none' : '';
      two.root.style.display = top && !cp ? '' : 'none';
      cpwNote.style.display = cp ? '' : 'none';
      const on = hatchOn(p);
      body.style.display = on ? '' : 'none';
      if (!on) return info.replaceChildren();
      const u = s.ui.unit;
      const L = (v: number) => `${fmtLen(v, u)} ${UNIT_LABEL[u]}`;
      if (!(p.hatchBar < p.hatchPitch)) {
        info.innerHTML = tl('<div class="warn">Steg ≥ Raster: keine Öffnungen, die Fläche ist massiv.</div>');
        return;
      }
      // the line sees the hatch as an average only when the cell is small against its height
      let hMin = Infinity;
      try {
        const st = buildStructure(p);
        const hp = hatchedPlanes(p);
        for (const tr of st.traces) {
          if (hp.bottom) hMin = Math.min(hMin, tr.yb);
          if (hp.top && st.topGround !== null) hMin = Math.min(hMin, st.topGround - tr.yb - tr.t);
        }
      } catch {
        /* invalid geometry: no hint */
      }
      const coarse = isFinite(hMin) && p.hatchPitch > (p.hatchAngle === 90 ? 3 : 4) * hMin;
      info.innerHTML =
        tl`<span>Kupfer <b>${fmt(fillOf(p.hatchPitch, p.hatchBar) * 100, 3)} %</b></span> · <span>Öffnung <b>${L(p.hatchPitch - p.hatchBar)}</b></span>` +
        tl`<div class="note">3D-Rechnung einer Gitterzelle: Z, εeff, L, C und Leiterverluste mit Hatch (Mittel über die Zelle).</div>` +
        (coarse
          ? tl`<div class="warn">Raster groß gegen den Abstand zur Fläche (${L(hMin)}): die Impedanz schwankt entlang der Leitung um diesen Mittelwert.</div>`
          : '');
    });
    return sec;
  }

  private row(key: NumKey, presets?: { name: string; er: number; note?: string }[]): HTMLElement {
    const def = NUM_DEFS.find((d) => d.key === key)!;
    const s = this.store;
    const sym = el('span', { class: 'sym' });
    const lbl = el('span', { class: 'lbl' });
    const input = el('input', { type: 'text', inputmode: 'decimal', spellcheck: 'false', 'aria-label': key }) as HTMLInputElement;
    const unit = el('span', { class: 'unit' });
    const slider = el('input', { type: 'range', min: '0', max: '1000', step: '1', class: 'slider', 'aria-label': key }) as HTMLInputElement;
    const num = el('div', { class: 'num' }, [input, unit]);
    const mark = el('button', { type: 'button', class: 'link-mark', tabindex: '-1' }) as HTMLButtonElement;
    mark.addEventListener('click', () => {
      if (mark.classList.contains('over')) s.resetOverrides([key as LinkKey]);
    });
    const head = el('div', { class: 'prow-head' }, [sym, lbl, mark, num]);
    if (presets) {
      const sel = el('select', { class: 'preset', title: tl('Material wählen') }) as HTMLSelectElement;
      sel.append(el('option', { value: '' }, ['▾']));
      presets.forEach((m, i) => sel.append(el('option', { value: String(i) }, [`${m.name} (${m.er})`])));
      sel.addEventListener('change', () => {
        const m = presets[Number(sel.value)];
        if (m) s.setParams({ [key]: m.er } as Partial<Params>);
        sel.value = '';
      });
      head.append(sel);
    }
    const root = el('div', { class: 'prow', 'data-key': key }, [head, slider]);
    const row: Row = { def, root, sym, lbl, input, unit, slider, range: [def.min, def.max], mark };
    this.rows.set(key, row);

    root.addEventListener('mouseenter', () => this.onHighlight(def.dim ?? null));
    root.addEventListener('mouseleave', () => this.onHighlight(null));
    input.addEventListener('focus', () => {
      this.onHighlight(def.dim ?? null);
      input.select();
    });
    input.addEventListener('blur', () => {
      this.commitInput(row);
      this.onHighlight(null);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.commitInput(row);
        input.select();
      } else if (e.key === 'Escape') {
        this.syncRow(row, true);
        input.blur();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        this.nudge(row, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
      }
    });
    input.addEventListener('wheel', (e) => {
      if (document.activeElement !== input) return;
      e.preventDefault();
      this.nudge(row, e.deltaY < 0 ? 1 : -1, e.shiftKey ? 10 : 1);
    }, { passive: false });
    slider.addEventListener('input', () => {
      s.interacting = true;
      const v = this.fromSlider(row, Number(slider.value));
      s.setParams({ [key]: this.round(def, v) } as Partial<Params>);
    });
    slider.addEventListener('change', () => {
      s.interacting = false;
      this.onRelease();
    });
    slider.addEventListener('pointerup', () => {
      s.interacting = false;
    });
    return root;
  }

  private round(def: NumDef, v: number): number {
    if (def.kind === 'er') return Math.round(v * 1000) / 1000;
    if (def.kind === 'angle') return Math.round(v * 10) / 10;
    if (def.kind === 'factor') return Math.round(v * 100) / 100;
    // lengths: round to 4 significant digits in the display unit
    const u = this.store.ui.unit;
    const dv = toUnit(v, u);
    if (dv === 0) return 0;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(dv))) - 3);
    return fromUnit(Math.round(dv / mag) * mag, u);
  }

  private nudge(row: Row, dir: number, mult: number): void {
    const def = row.def;
    const p = this.store.params;
    const v = p[def.key];
    let step: number;
    if (def.kind === 'er') step = 0.01 * mult;
    else if (def.kind === 'angle') step = 0.5 * mult;
    else if (def.kind === 'factor') step = 0.05 * mult;
    else {
      const u = this.store.ui.unit;
      const base = u === 'mm' ? 0.001 : u === 'um' ? 0.001 : 0.0254 * 0.1;
      step = base * mult * (Math.abs(v) > 1 ? 10 : 1);
    }
    const nv = Math.min(def.hardMax, Math.max(def.hardMin, v + dir * step));
    this.store.setParams({ [def.key]: this.round(def, nv) } as Partial<Params>);
  }

  private commitInput(row: Row): void {
    // leaving an untouched field must not write back its rounded display value
    if (row.input.value === row.shown) return;
    // empty, or ambiguous like 1,000 in English: the value stays
    const txt = numText(row.input.value);
    if (!txt) return this.syncRow(row, true);
    let v: number;
    try {
      // allow simple arithmetic like 0.2+0.05 or 5mil
      // (copper thickness also accepts ounces: "1oz", "0.5 oz")
      const m = txt.match(/^([-+*/().\d\seE]+)\s*(mm|um|µm|mil|oz)?$/i);
      if (!m) throw new Error();
      const unit = m[2]?.toLowerCase();
      if (unit && row.def.kind !== 'len') throw new Error();
      if (unit === 'oz' && row.def.key !== 't') throw new Error();
      // eslint-disable-next-line no-new-func
      v = Function(`"use strict";return (${m[1]})`)();
      if (unit === 'oz') v *= OZ_MM;
      else if (row.def.kind === 'len') v = fromUnit(v, unit ? (unit === 'µm' ? 'um' : (unit as LengthUnit)) : this.store.ui.unit);
    } catch {
      row.input.classList.add('invalid');
      setTimeout(() => row.input.classList.remove('invalid'), 800);
      return this.syncRow(row, true);
    }
    if (!isFinite(v)) return this.syncRow(row, true);
    v = Math.min(row.def.hardMax, Math.max(row.def.hardMin, v));
    this.store.setParams({ [row.def.key]: v } as Partial<Params>);
    this.syncRow(row, true);
    this.onRelease();
  }

  private toSlider(row: Row, v: number): number {
    const [a, b] = row.range;
    if (row.def.log && a > 0) return (1000 * Math.log(Math.max(v, a) / a)) / Math.log(b / a);
    return (1000 * (v - a)) / (b - a);
  }

  private fromSlider(row: Row, s: number): number {
    const [a, b] = row.range;
    if (row.def.log && a > 0) return a * Math.pow(b / a, s / 1000);
    return a + ((b - a) * s) / 1000;
  }

  private syncRow(row: Row, force = false): void {
    const p = this.store.params;
    const def = row.def;
    const v = p[def.key];
    const u = this.store.ui.unit;
    row.sym.textContent = def.symbol(p);
    row.lbl.textContent = def.label(p);
    row.lbl.title = def.label(p);
    this.syncMark(row);
    row.unit.textContent = def.kind === 'len' ? UNIT_LABEL[u] : def.kind === 'angle' ? '°' : '';
    // extend the slider range when the value leaves it
    let [a, b] = [def.min, def.max];
    if (v > b) b = v * 1.5;
    if (v < a) a = def.log ? v / 1.5 : v;
    row.range = [a, b];
    if (force || document.activeElement !== row.input) {
      row.input.value = def.kind === 'len' ? fmt(toUnit(v, u), 4) : fmt(v, 4);
      row.shown = row.input.value;
    }
    if (!this.store.interacting || document.activeElement !== row.slider) row.slider.value = String(Math.round(this.toSlider(row, v)));
    const pct = this.toSlider(row, v) / 10;
    row.slider.style.setProperty('--pct', `${Math.max(0, Math.min(100, pct))}%`);
    row.root.style.display = isShown(def, p, this.store.ui.level === 'expert') ? '' : 'none';
  }

  sync(): void {
    for (const row of this.rows.values()) this.syncRow(row);
    for (const f of this.syncers) f();
  }

  /** show whether a row's value comes from the linked layer or overrides it */
  private syncMark(row: Row): void {
    const s = this.store;
    const key = row.def.key as string;
    const info = s.link && (LINK_KEYS as readonly string[]).includes(key) ? s.linkInfo() : null;
    const m = row.mark;
    if (!info || 'error' in info || (info.values as Record<string, unknown>)[key] === undefined) {
      m.className = 'link-mark';
      m.textContent = '';
      m.title = '';
      row.root.classList.remove('linked', 'overridden');
      return;
    }
    const layer = linkSource(s.stack, info, key as LinkKey);
    const over = s.overrides.includes(key as LinkKey);
    const v = (info.values as Record<string, number>)[key];
    const shown = row.def.kind === 'len' ? `${fmtLen(v, s.ui.unit)} ${UNIT_LABEL[s.ui.unit]}` : fmt(v, 4);
    m.className = 'link-mark ' + (over ? 'over' : 'from');
    m.textContent = over ? '↺' : layer;
    m.title = over ? tl`Lokal überschrieben – im Lagenaufbau ${layer}: ${shown}. Klicken: Wert aus dem Lagenaufbau übernehmen` : tl`Aus dem Lagenaufbau (${layer}). Eine Änderung hier gilt nur für dieses Profil.`;
    row.root.classList.toggle('linked', !over);
    row.root.classList.toggle('overridden', over);
  }

  /** link to a signal layer of the shared stackup */
  private linkBar(): HTMLElement {
    const s = this.store;
    const chain = '<svg viewBox="0 0 16 16" class="ic"><path d="M6.5 9.5l3-3M5 8.2 3.6 9.6a2.3 2.3 0 0 0 3.2 3.2L8.2 11.4M11 7.8l1.4-1.4a2.3 2.3 0 0 0-3.2-3.2L7.8 4.6"/></svg>';
    const pick = el('button', { type: 'button', class: 'btn ghost small link-pick', title: tl('H, εr, T und Leitungsart aus einer Signallage (Broadside: aus zwei benachbarten) des gemeinsamen Lagenaufbaus übernehmen und verknüpft halten'), onclick: () => openLayerPicker(s) });
    const change = el('button', { type: 'button', class: 'link-btn', title: tl('Andere Lage wählen oder Lagenaufbau bearbeiten'), onclick: () => openLayerPicker(s) }, [tl('Ändern')]);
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
      const over = s.overrides;
      if (over.length) {
        const reset = el('button', { type: 'button', class: 'link-btn', onclick: () => s.resetOverrides() }, [tl('zurücksetzen')]);
        note.replaceChildren(tl`Lokal überschrieben: ${over.map((k) => LINK_LABEL[k]).join(', ')} · `, reset);
      } else
        note.textContent =
          info.idx2 !== undefined
            ? tl`Leiterbahn 1 auf ${s.stack.cu[info.idx].name}, Leiterbahn 2 auf ${s.stack.cu[info.idx2].name}. Werte folgen dem Lagenaufbau; Änderungen hier gelten nur für dieses Profil.`
            : tl('Werte folgen dem Lagenaufbau; Änderungen hier gelten nur für dieses Profil.');
    });
    return bar;
  }
}
