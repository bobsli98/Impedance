// Navigation between the tools of the suite.
import { el } from '../ui/dom';
import './suite.css';

export type SuitePage = 'trace' | 'via' | 'xtalk' | 'channel';

const PAGES: { id: SuitePage; href: string; label: string; title: string }[] = [
  { id: 'trace', href: './index.html', label: 'Leiterbahn', title: 'Impedanz von Leiterbahnen (2D-Feldlöser im Querschnitt)' },
  { id: 'via', href: './via.html', label: 'Via', title: 'Impedanz, L, C und Frequenzgang von Vias im Lagenaufbau' },
  { id: 'xtalk', href: './xtalk.html', label: 'Crosstalk', title: 'Übersprechen zwischen Leitungen: NEXT, FEXT, Zeit- und Frequenzbereich' },
  { id: 'channel', href: './channel.html', label: 'Kanal', title: 'Signalpfad aus Leiterbahnen, Vias und Bauteilen: TDR, S-Parameter, Augendiagramm' },
];

export function suiteNav(current: SuitePage): HTMLElement {
  return el(
    'nav',
    { class: 'suite-nav', 'aria-label': 'Werkzeuge' },
    PAGES.map((p) =>
      p.id === current
        ? el('span', { class: 'suite-link on', 'aria-current': 'page', title: p.title }, [p.label])
        : el('a', { class: 'suite-link', href: p.href, title: p.title }, [p.label]),
    ),
  );
}
