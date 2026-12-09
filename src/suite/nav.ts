// Navigation between the tools of the suite.
import { el } from '../ui/dom';
import './suite.css';
import { tl } from '../i18n';

export type SuitePage = 'stack' | 'trace' | 'via' | 'xtalk' | 'channel' | 'board';

const PAGES: { id: SuitePage; href: string; label: string; title: string }[] = [
  { id: 'stack', href: './stack.html', label: tl('Lagenaufbau'), title: tl('Lagenaufbau der Leiterplatte: Schichten, Materialien, Vias und Presszyklen, mit Zeichnung für den Hersteller. Die anderen Werkzeuge rechnen damit.') },
  { id: 'trace', href: './index.html', label: tl('Leiterbahn'), title: tl('Impedanz von Leiterbahnen (2D-Feldlöser im Querschnitt)') },
  { id: 'via', href: './via.html', label: 'Via', title: tl('Impedanz, L, C und Frequenzgang von Vias im Lagenaufbau') },
  { id: 'xtalk', href: './xtalk.html', label: 'Crosstalk', title: tl('Übersprechen zwischen Leitungen: NEXT, FEXT, Zeit- und Frequenzbereich') },
  { id: 'channel', href: './channel.html', label: tl('Kanal'), title: tl('Signalpfad aus Leiterbahnen, Vias und Bauteilen: TDR, S-Parameter, Augendiagramm') },
  { id: 'board', href: './board.html', label: 'Layout', title: tl('Z0 und Referenzflächen aller Leiterbahnen aus einer IPC-2581-Datei des Boards') },
];

export function suiteNav(current: SuitePage): HTMLElement {
  const nav = el(
    'nav',
    { class: 'suite-nav', 'aria-label': tl('Werkzeuge') },
    PAGES.map((p) =>
      p.id === current
        ? el('span', { class: 'suite-link on', 'aria-current': 'page', title: p.title }, [p.label])
        : el('a', { class: 'suite-link', href: p.href, title: p.title }, [p.label]),
    ),
  );
  // on a phone the tabs scroll sideways: show the current one
  requestAnimationFrame(() => {
    const on = nav.querySelector<HTMLElement>('.on');
    if (on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  });
  return nav;
}

/** address of the layer stack tab */
export const stackPageHref = (): string => './stack.html';
