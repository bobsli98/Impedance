// Numbers as typed into a field. German writes 1,5 and many engineers 1.5, so
// a comma is a decimal mark in both interfaces. In English, though, "1,000"
// may be meant as a thousand: input that can be read either way is refused
// with a hint rather than taken as one or the other ("1,000.5" is clear).

import { lang, tl } from '../i18n';
import { toast } from './dom';

/** a number with comma thousands separators, English style: 1,000 or 12,500.25 */
const GROUPED = /^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/;

/** the text in the syntax of JS numbers (decimal point), or null if it is ambiguous */
export function numText(s: string): string | null {
  let ambiguous = false;
  const out = s.trim().replace(/[\d.,]+/g, (tok) => {
    if (!tok.includes(',')) return tok;
    if (lang === 'en' && GROUPED.test(tok)) {
      if (tok.includes('.')) return tok.replace(/,/g, '');
      ambiguous = true;
      return tok;
    }
    return tok.replace(/,/g, '.');
  });
  if (!ambiguous) return out;
  if (typeof document !== 'undefined')
    toast(tl`„${s.trim()}“ ist mehrdeutig: bitte den Punkt als Dezimalzeichen und keine Tausendertrennzeichen verwenden (z. B. 1000 oder 1.5).`, 'err', 5000);
  return null;
}

/** a typed number; NaN if the field is empty, holds no number or an ambiguous one */
export function parseNum(s: string): number {
  const t = numText(s);
  return t ? Number(t) : NaN;
}
