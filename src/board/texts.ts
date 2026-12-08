// Names and explanations of the findings.

import { tl } from '../i18n';
import { fmt, fmtLen, UNIT_LABEL, type LengthUnit } from '../app/units';
import type { Issue, IssueKind } from './evaluate';

export const KIND_LABEL: Record<IssueKind, string> = {
  noref: tl('Keine Referenz'),
  split: tl('Split überquert'),
  slot: tl('Lücke überquert'),
  netchg: tl('Referenz wechselt'),
  void: tl('Referenz fehlt'),
  zstep: tl('Z-Sprung'),
  unpaired: tl('Paar getrennt'),
  edge: tl('Flächenkante'),
  antipad: tl('Über Antipads'),
};

export const KIND_HELP: Record<IssueKind, string> = {
  noref: tl('Weder darüber noch darunter liegt Kupfer, das den Rückstrom führen kann. Die Impedanz ist dort nicht definiert, die Leitung strahlt und koppelt.'),
  split: tl('Die Referenzfläche ist unter der Leiterbahn zwischen zwei Netzen getrennt. Der Rückstrom muss einen Umweg über Kondensatoren oder Vias nehmen.'),
  slot: tl('Die Referenzfläche hat unter der Leiterbahn eine Lücke oder einen Schlitz. Der Rückstrom muss um die Lücke herum.'),
  netchg: tl('Die Leiterbahn wechselt auf derselben Lage auf eine Fläche eines anderen Netzes. Für den Rückstrom braucht es dort einen Kondensator zwischen den Netzen.'),
  void: tl('Die gewohnte Referenzfläche fehlt; der Rückstrom läuft über eine weiter entfernte Lage, die Impedanz steigt.'),
  zstep: tl('Die Impedanz weicht hier mehr als die Toleranz vom üblichen Wert des Netzes ab: andere Breite, Lage oder Referenz.'),
  unpaired: tl('Die beiden Leitungen des Paars laufen hier nicht nebeneinander. Die differenzielle Impedanz steigt auf das Doppelte der Einzelleitung.'),
  edge: tl('Die Leiterbahn läuft näher als zwei Dielektrikumsdicken an der Kante ihrer Referenzfläche. Die Impedanz steigt etwas, das Feld streut.'),
  antipad: tl('Die Leiterbahn läuft über Freistellungen von Vias, in denen die Fläche fehlt (üblich beim Ausfächern). Kurz und meist harmlos.'),
};

export interface Names {
  net: (n: number) => string;
  layer: (l: number) => string;
  unit: LengthUnit;
}

const ohm = (z: number) => (isFinite(z) ? `${fmt(z, 3)} Ω` : '–');

/** one line on what was found */
export function issueText(is: Issue, nm: Names): string {
  const len = `${fmtLen(is.len, nm.unit, 3)} ${UNIT_LABEL[nm.unit]}`;
  const layer = nm.layer(is.refLayer);
  const net = is.refNet >= 0 ? nm.net(is.refNet) : '';
  // the layer name, and the net of the copper there unless the layer is named after it
  const ref = is.refLayer >= 0 ? `${layer}${net && net !== layer ? ` (${net})` : ''}` : '';
  switch (is.kind) {
    case 'noref':
      return tl`Ohne Referenzfläche auf ${len}`;
    case 'split':
      return tl`Trennung in ${ref} überquert`;
    case 'slot':
      return tl`Lücke in ${ref} überquert (${len})`;
    case 'netchg':
      return tl`Auf ${nm.layer(is.refLayer)} von ${nm.net(is.fromNet)} auf ${nm.net(is.refNet)}, ${len}`;
    case 'void':
      return tl`${ref} fehlt auf ${len}: ${ohm(is.z)} statt ${ohm(is.zNet)}`;
    case 'zstep': {
      const why = is.cause === 'width' ? tl`Breite ${fmtLen(is.w, nm.unit, 3)} ${UNIT_LABEL[nm.unit]}` : is.cause === 'gap' ? tl('anderer Paarabstand') : tl('andere Lage oder Referenz');
      return tl`${ohm(is.z)} statt ${ohm(is.zNet)} auf ${len} (${why})`;
    }
    case 'unpaired':
      return tl`Getrennt auf ${len}: ${ohm(is.z)} statt ${ohm(is.zNet)}`;
    case 'edge':
      return tl`Nah an der Kante von ${ref}, ${len}`;
    case 'antipad':
      return tl`Über Antipads, ${len}`;
  }
}
