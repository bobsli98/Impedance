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
  retpath: tl('Rückstrom am Via'),
  zstep: tl('Z-Sprung'),
  unpaired: tl('Paar getrennt'),
  skew: tl('Skew'),
  pad: tl('Pad'),
  branch: tl('Abzweig'),
  edge: tl('Flächenkante'),
  stub: tl('Via-Stub'),
  antipad: tl('Über Antipads'),
};

export const KIND_HELP: Record<IssueKind, string> = {
  noref: tl('Weder darüber noch darunter liegt Kupfer, das den Rückstrom führen kann. Die Impedanz ist dort nicht definiert, die Leitung strahlt und koppelt.'),
  split: tl('Die Referenzfläche ist unter der Leiterbahn zwischen zwei Netzen getrennt. Der Rückstrom muss einen Umweg über Kondensatoren oder Vias nehmen.'),
  slot: tl('Die Referenzfläche hat unter der Leiterbahn eine Lücke oder einen Schlitz. Der Rückstrom muss um die Lücke herum.'),
  netchg: tl('Die Leiterbahn wechselt auf derselben Lage auf eine Fläche eines anderen Netzes. Für den Rückstrom braucht es dort einen Kondensator zwischen den Netzen.'),
  void: tl('Die gewohnte Referenzfläche fehlt; der Rückstrom läuft über eine weiter entfernte Lage, die Impedanz steigt.'),
  retpath: tl('Das Signal wechselt am Via die Lage, sein Rückstrom die Fläche. Liegt die neue Fläche auf demselben Netz, fließt er über das nächste Via dieses Netzes hinüber, sonst über den nächsten Kondensator zwischen den Netzen. Ist der weit weg, macht der Rückstrom einen Umweg: Induktivität, Übersprechen auf andere Vias, Abstrahlung. Abhilfe: ein Via dieses Netzes direkt neben das Signal-Via (höchstens so weit wie im Befund angegeben), ein Kondensator zwischen den Flächen, oder auf beiden Lagen dieselbe Referenz. Bei Einzelleitungen erst gelistet, wenn du nach dem Netz filterst.'),
  zstep: tl('Die Impedanz weicht hier mehr als die Toleranz vom üblichen Wert des Netzes ab: andere Breite, Lage oder Referenz. Kurze Sprünge zählen nach ihrer Reflexion bei der Anstiegszeit.'),
  unpaired: tl('Die beiden Leitungen des Paars laufen hier nicht nebeneinander. Die differenzielle Impedanz steigt auf das Doppelte der Einzelleitung.'),
  skew: tl('Die beiden Leitungen des Paars kommen zu verschiedenen Zeiten an: Leiterbahnen und Vias sind zusammen verschieden lang (die Laufzeit hängt auch von der Lage ab). Der Unterschied macht aus einem Teil des Gegentaktsignals Gleichtakt (Abstrahlung, Störfestigkeit) und schließt das Auge. Über das ganze Netz gerechnet, ohne Pads und Bauteile; gelistet ab dem Grenzwert unter Ziel.'),
  pad: tl('Ein Pad ist ein kurzes, breites Stück Leitung: die Impedanz fällt dort, oft auf die Hälfte. Für schnelle Signale spart man die Fläche unter dem Pad aus, dann sieht es eine tiefere Lage als Referenz. Gelistet, wenn es bei der Anstiegszeit so stark reflektiert wie eine lange Leitung am Rand der Toleranz; bei Einzelleitungen erst, wenn du nach dem Netz filterst.'),
  branch: tl('Die Leiterbahn verzweigt sich oder endet auf keinem Pad und keinem Via. Der Ast ist eine Stichleitung: Reflexionen, und bei einer Viertelwellenlänge schließt er das Signal kurz (Resonanz). Gelistet, wenn er bei der Anstiegszeit so stark reflektiert wie eine lange Leitung am Rand der Toleranz.'),
  edge: tl('Die Leiterbahn läuft näher als zwei Dielektrikumsdicken an der Kante ihrer Referenzfläche. Die Impedanz steigt etwas, das Feld streut.'),
  stub: tl('Der Teil der Via-Hülse über oder unter den Lagen, die das Signal benutzt, hängt offen an der Leitung. Bei einer Viertelwellenlänge resoniert er und schluckt das Signal. Abhilfe: Backdrill, Blind- oder Buried-Vias, die Leitung auf eine Lage am anderen Ende des Vias legen. Gelistet, wenn er bei der Anstiegszeit so stark reflektiert wie eine lange Leitung am Rand der Toleranz (ohne Anstiegszeit ab 0,5 mm).'),
  antipad: tl('Die Leiterbahn läuft über Freistellungen von Vias, in denen die Fläche fehlt (üblich beim Ausfächern). Kurz und meist harmlos.'),
};

export interface Names {
  net: (n: number) => string;
  layer: (l: number) => string;
  unit: LengthUnit;
}

const ohm = (z: number) => (isFinite(z) ? `${fmt(z, 3)} Ω` : '–');
/** the estimated reflection, signed (capacitive: negative) */
const refl = (is: Issue) => (is.refl !== undefined && isFinite(is.refl) ? tl` · Reflexion ${`${is.refl < 0 ? '−' : '+'}${fmt(Math.abs(is.refl) * 100, 2)} %`}` : '');
const ghz = (f: number | undefined) => (f !== undefined && isFinite(f) ? `${fmt(f, f < 10 ? 2 : 3)} GHz` : '–');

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
    case 'retpath': {
      const plane = (l: number, n: number) => {
        const ln = nm.layer(l), nn = n >= 0 ? nm.net(n) : '';
        return `${ln}${nn && nn !== ln ? ` (${nn})` : ''}`;
      };
      const from = plane(is.fromLayer ?? -1, is.fromNet), to = plane(is.refLayer, is.refNet);
      const reach = `${fmtLen(is.reach ?? NaN, nm.unit, 2)} ${UNIT_LABEL[nm.unit]}`;
      const far = `${fmtLen(4 * (is.reach ?? NaN), nm.unit, 2)} ${UNIT_LABEL[nm.unit]}`;
      if (is.fromNet === is.refNet)
        return isFinite(is.len) ? tl`${from} → ${to}: nächstes Via von ${nm.net(is.refNet)} ${len} entfernt (bis ${reach})` : tl`${from} → ${to}: kein Via von ${nm.net(is.refNet)} in ${far}`;
      return isFinite(is.len) ? tl`${from} → ${to}: nächster Kondensator ${len} entfernt (bis ${reach})` : tl`${from} → ${to}: kein Kondensator zwischen ${nm.net(is.fromNet)} und ${nm.net(is.refNet)} in ${far}`;
    }
    case 'zstep': {
      const why = is.cause === 'width' ? tl`Breite ${fmtLen(is.w, nm.unit, 3)} ${UNIT_LABEL[nm.unit]}` : is.cause === 'gap' ? tl('anderer Paarabstand') : tl('andere Lage oder Referenz');
      return tl`${ohm(is.z)} statt ${ohm(is.zNet)} auf ${len} (${why})` + refl(is);
    }
    case 'unpaired':
      return tl`Getrennt auf ${len}: ${ohm(is.z)} statt ${ohm(is.zNet)}`;
    case 'skew': {
      const d = is.len;
      return tl`${fmt(is.dt ?? NaN, 2)} ps später als ${nm.net(is.refNet)} (Leitung ${d < 0 ? '−' : '+'}${fmtLen(Math.abs(d), nm.unit, 3)} ${UNIT_LABEL[nm.unit]})`;
    }
    case 'pad': {
      const size = `${fmtLen(is.w, nm.unit, 3)} × ${fmtLen(is.len, nm.unit, 3)} ${UNIT_LABEL[nm.unit]}`;
      return (is.cause === 'cutout' ? tl`Pad ${size}, ausgespart: ${ohm(is.z)} statt ${ohm(is.zNet)}` : tl`Pad ${size}: ${ohm(is.z)} statt ${ohm(is.zNet)}`) + refl(is);
    }
    case 'branch':
      return (is.open ? tl`Offenes Ende, ${len} lang: λ/4 bei ${ghz(is.f)}` : tl`Abzweig, ${len} lang: λ/4 bei ${ghz(is.f)}`) + refl(is);
    case 'stub':
      return tl`${len} bis ${nm.layer(is.end ?? -1)}: λ/4 bei ${ghz(is.f)}` + refl(is);
    case 'edge':
      return tl`Nah an der Kante von ${ref}, ${len}`;
    case 'antipad':
      return tl`Über Antipads, ${len}`;
  }
}
