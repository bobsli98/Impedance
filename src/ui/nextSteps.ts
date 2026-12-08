// "Next questions": what an engineer asks once a tool has answered, each one
// click away. Another tool opens with the profile shown (see suite/handoff);
// an analysis or the report runs right here.

import { el } from './dom';
import { tl } from '../i18n';

const SVG = 'http://www.w3.org/2000/svg';
const GLYPH = {
  // the trace tool: a trace over its plane
  trace: 'M3 18h18M7 10h10v4H7z',
  // two lines, noise coupled in between
  xtalk: 'M3 5h18M3 19h18M4 12c2-4 4-4 6 0s4 4 6 0 3-3 4-1.5',
  // a barrel through two planes, pads on top and bottom
  via: 'M3 6h5M16 6h5M3 18h5M16 18h5M8 4h8M8 20h8M10 4v16M14 4v16',
  // an eye diagram
  channel: 'M2 12c4-8 16-8 20 0-4 8-16 8-20 0ZM2 12c4 0 6-5 10-5s6 5 10 5M2 12c4 0 6 5 10 5s6-5 10-5',
  // a spread around the nominal value
  tol: 'M2 20h20M4 20c3 0 4.5-13 8-13s5 13 8 13M12 7v13',
  // a page with lines
  report: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7',
} as const;
export type Glyph = keyof typeof GLYPH;

function glyph(name: Glyph): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ns-glyph');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', GLYPH[name]);
  svg.append(p);
  return svg;
}

export interface Step {
  glyph: Glyph;
  /** the question, as the engineer would ask it (may follow the state, e.g. pair or single line) */
  q: () => string;
  /** the tool or function that answers it, and what it shows */
  tool: string;
  sub: string;
  /** another page: its address, taken again just before it is followed */
  href?: () => string;
  /** something on this page */
  run?: () => void;
  /** shown only while this holds (e.g. not for a line type the other tool cannot take) */
  when?: () => boolean;
}

export class NextSteps {
  readonly root: HTMLElement;
  private syncs: (() => void)[] = [];

  /** `beforeLeave` writes the profiles before another tool reads them */
  constructor(steps: Step[], lead: string, private beforeLeave: () => void) {
    this.root = el('section', { class: 'card next-steps' }, [
      el('header', { class: 'card-head' }, [el('h3', {}, [tl('Nächste Fragen')])]),
      el('p', { class: 'ns-lead' }, [lead]),
      el(
        'ul',
        { class: 'ns-list' },
        steps.map((s) => this.entry(s)),
      ),
    ]);
  }

  /** questions and addresses follow the profile shown */
  sync(): void {
    for (const f of this.syncs) f();
  }

  private entry(s: Step): HTMLElement {
    const li = el('li', {}, [this.item(s)]);
    const when = s.when;
    if (when) {
      const show = () => {
        li.hidden = !when();
      };
      show();
      this.syncs.push(show);
    }
    return li;
  }

  private item(s: Step): HTMLElement {
    const qEl = el('span', { class: 'ns-q' }, [s.q()]);
    const kids = [
      glyph(s.glyph),
      el('span', { class: 'ns-text' }, [qEl, el('span', { class: 'ns-sub' }, [el('b', {}, [s.tool]), ' · ', s.sub])]),
      el('span', { class: 'ns-go', 'aria-hidden': 'true' }, ['→']),
    ];
    const syncQ = () => {
      const t = s.q();
      if (qEl.textContent !== t) qEl.textContent = t;
    };
    if (!s.href) {
      this.syncs.push(syncQ);
      return el('button', { type: 'button', class: 'ns-item', onclick: () => s.run?.() }, kids);
    }
    const href = s.href;
    const a = el('a', { class: 'ns-item', href: href() }, kids) as HTMLAnchorElement;
    const fresh = () => {
      const h = href();
      if (a.getAttribute('href') !== h) a.setAttribute('href', h);
    };
    // also for a new tab (middle click, context menu)
    const leave = () => {
      fresh();
      this.beforeLeave();
    };
    a.addEventListener('click', leave);
    a.addEventListener('auxclick', leave);
    a.addEventListener('contextmenu', leave);
    a.addEventListener('focus', fresh);
    a.addEventListener('pointerenter', fresh);
    this.syncs.push(() => {
      syncQ();
      fresh();
    });
    return a;
  }
}
