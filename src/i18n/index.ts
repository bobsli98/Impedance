// Interface language. German is the source language: every text in the code is
// German and goes through tl(), which looks up the English version in en.ts.
//
//   tl('Leiterbreite')                → 'Trace width'
//   tl`Schritt ${n}: ${sym} = ${x}`   → key 'Schritt {0}: {1} = {2}' → 'Step {0}: {1} = {2}'
//
// The language is fixed for the life of a page (switching reloads it), so
// module-level constants may call tl() as well.
import { EN } from './en';

export type Lang = 'de' | 'en';
export const LANGS: Lang[] = ['de', 'en'];
const isLang = (v: unknown): v is Lang => v === 'de' || v === 'en';

function detect(): Lang {
  try {
    const g = globalThis as { document?: Document; location?: Location; name?: string };
    // workers carry the page's language in their name ("lang:en")
    if (!g.document) {
      const m = /^lang:(de|en)\b/.exec(g.name ?? '');
      if (m) return m[1] as Lang;
    }
    const q = g.location ? new URLSearchParams(g.location.search).get('lang') : null;
    if (isLang(q)) return q;
    const h = g.document?.documentElement.lang;
    if (isLang(h)) return h;
  } catch {
    /* no DOM, no location */
  }
  return 'en';
}

export let lang: Lang = detect();
/** for tests and tools; a page switches language by reloading */
export function setLang(l: Lang): void {
  lang = l;
}

/** the name to give a worker so it speaks the page's language */
export const workerName = (): string => `lang:${lang}`;

function fill(tpl: string, v: unknown[]): string {
  return tpl.replace(/\{(\d+)\}/g, (_, i) => String(v[+i]));
}

/** translate a German text (plain call or tagged template with {0}, {1}, … placeholders) */
export function tl(s: TemplateStringsArray | string, ...v: unknown[]): string {
  if (typeof s === 'string') return lang === 'de' ? s : EN[s] ?? s;
  if (lang === 'de') {
    let o = s[0];
    for (let i = 0; i < v.length; i++) o += String(v[i]) + s[i + 1];
    return o;
  }
  let k = s[0];
  for (let i = 1; i < s.length; i++) k += `{${i - 1}}` + s[i];
  const en = EN[k];
  return en === undefined ? fill(k, v) : fill(en, v);
}

/** decimal separator of the language: 1,5 in German, 1.5 in English */
export const dec = (s: string): string => (lang === 'de' ? s.replace('.', ',') : s);
/** spreadsheet CSV: German Excel wants ';' (and decimal commas), English ',' */
export const csvSep = (): string => (lang === 'de' ? ';' : ',');
/** locale for dates and numbers */
export const locale = (): string => (lang === 'de' ? 'de-DE' : 'en-GB');
