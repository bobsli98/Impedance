// The frame every tool page shares: language, title, the language switch, the
// footer with the disclaimer and the links to the info pages, and a notice on
// the first visit.
import { el } from '../ui/dom';
import { lang, tl, type Lang } from '../i18n';
import { DISCLAIMER, DISCLAIMER_SHORT } from './disclaimer';
import { SITE } from '../site.config';
import { offerProjectUndo } from './newProject';

const ACK_KEY = 'disclaimer-ack';
const ACK_VERSION = '1';

/** true when this page is the German copy in the de/ folder of the built site */
const inDeFolder = (): boolean => /\/de\/[^/]*$/.test(location.pathname);

/** URL of the same page in the other language (German copies lie in de/, on the dev server too) */
export function pageIn(l: Lang): string {
  const u = new URL(location.href);
  u.searchParams.delete('lang');
  const file = u.pathname.split('/').pop() || 'index.html';
  if (l === 'de' && !inDeFolder()) u.pathname = u.pathname.replace(/[^/]*$/, 'de/' + file);
  if (l === 'en' && inDeFolder()) u.pathname = u.pathname.replace(/de\/[^/]*$/, file);
  return u.toString();
}

/** link to one of the static info pages, in the page's language */
export function infoHref(name: 'method' | 'legal' | 'imprint' | 'privacy'): string {
  if (lang === 'de') return (inDeFolder() ? '' : 'de/') + name + '.html';
  return (inDeFolder() ? '../' : '') + name + '.html';
}

function langSwitch(): HTMLElement {
  const box = el('div', { class: 'seg lang-seg', role: 'group', 'aria-label': tl('Sprache') });
  for (const l of ['de', 'en'] as Lang[]) {
    const b = el('button', { type: 'button', class: l === lang ? 'on' : '', title: l === 'de' ? 'Deutsch' : 'English', lang: l }, [l.toUpperCase()]);
    b.addEventListener('click', () => {
      if (l === lang) return;
      try {
        localStorage.setItem('lang', l);
      } catch {
        /* private mode */
      }
      location.href = pageIn(l);
    });
    box.append(b);
  }
  return box;
}

function footer(): HTMLElement {
  const link = (name: Parameters<typeof infoHref>[0], label: string) => el('a', { href: infoHref(name) }, [label]);
  const links: (HTMLElement | string)[] = [
    link('method', tl('Methode & Validierung')),
    link('legal', tl('Haftungsausschluss')),
    ...(SITE.imprint ? [link('imprint', tl('Impressum'))] : []),
    link('privacy', tl('Datenschutz')),
  ];
  if (SITE.feedbackUrl) links.push(el('a', { href: SITE.feedbackUrl, target: '_blank', rel: 'noopener' }, [tl('Feedback')]));
  return el('footer', { class: 'site-foot' }, [
    el('span', { class: 'sf-warn', title: DISCLAIMER() }, ['⚠ ', DISCLAIMER_SHORT()]),
    el('nav', { class: 'sf-links' }, links.flatMap((a, i) => (i ? [el('span', { class: 'sf-dot' }, ['·']), a] : [a]))),
  ]);
}

function firstVisitNotice(): void {
  try {
    if (localStorage.getItem(ACK_KEY) === ACK_VERSION) return;
  } catch {
    return;
  }
  const ok = el('button', { type: 'button', class: 'btn primary' }, [tl('Verstanden')]);
  const overlay = el('div', { class: 'modal-overlay notice-overlay' }, [
    el('div', { class: 'modal notice', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'notice-h' }, [
      el('div', { class: 'modal-head' }, [el('h3', { id: 'notice-h' }, [tl('Bevor du rechnest')])]),
      el('p', {}, [DISCLAIMER()]),
      el('p', { class: 'muted' }, [tl('Die Rechnungen laufen vollständig in deinem Browser; Eingaben und Projekte werden nur lokal gespeichert.'), ' ', el('a', { href: infoHref('method') }, [tl('Methode & Validierung')])]),
      el('div', { class: 'modal-foot' }, [el('div', { class: 'tb-spacer' }), ok]),
    ]),
  ]);
  ok.addEventListener('click', () => {
    try {
      localStorage.setItem(ACK_KEY, ACK_VERSION);
    } catch {
      /* private mode: ask again next time */
    }
    overlay.remove();
  });
  document.body.append(overlay);
  ok.focus();
}

function analytics(): void {
  const a = SITE.analytics;
  if (!a || import.meta.env.DEV) return;
  const s = document.createElement('script');
  s.defer = true;
  s.src = a.src;
  for (const [k, v] of Object.entries(a.attrs ?? {})) s.setAttribute(k, v);
  document.head.append(s);
}

/** offline use: the service worker the build writes next to the pages */
function offline(): void {
  if (import.meta.env.DEV || !('serviceWorker' in navigator) || location.protocol === 'file:') return;
  addEventListener('load', () => {
    navigator.serviceWorker.register((inDeFolder() ? '../' : './') + 'sw.js').catch(() => {
      /* not offline then */
    });
  });
}

/** set up the shared frame around a tool's app element */
export function sitePage(app: HTMLElement, title: string): void {
  // the built pages bring a title for search engines; ?lang=… overrides the page's language
  if (!document.querySelector('title') || document.documentElement.lang !== lang) document.title = title;
  document.documentElement.lang = lang;
  app.querySelector('.header-tools')?.append(langSwitch());
  app.append(footer());
  firstVisitNotice();
  analytics();
  offline();
  offerProjectUndo();
}
