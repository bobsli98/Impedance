// Touchstone files (.sNp) for circuit simulators: S-parameters in real and
// imaginary parts over frequency, all ports at one reference impedance.
import { tl } from '../i18n';
import { DISCLAIMER_SHORT } from './disclaimer';
import { add, sub, mul, div, type Cx, type ABCD } from '../via/line';

/** S-matrix by rows: S[i][j] = S_ij (port numbers minus one) */
export type SMatrix = Cx[][];

/** S-parameters of a two-port from its chain matrix, both ports at z0 */
export function abcdToS([A, B, C, D]: ABCD, z0: number): SMatrix {
  const Bz = div(B, [z0, 0]), Cz = mul(C, [z0, 0]);
  const den = add(add(A, Bz), add(Cz, D));
  const det = sub(mul(A, D), mul(B, C));
  return [
    [div(sub(sub(add(A, Bz), Cz), D), den), div(mul([2, 0], det), den)],
    [div([2, 0], den), div(add(sub(Bz, A), sub(D, Cz)), den)],
  ];
}

/**
 * Single-ended four-port of a symmetric pair from its differential (sd) and
 * common-mode (sc) two-ports, for lines without mode conversion. Ports: 1 P
 * and 2 N at the first end, 3 P and 4 N at the second. With sd and sc taken at
 * Z per line (odd and even mode), every port is at Z.
 */
export function pairToSingle(sd: SMatrix, sc: SMatrix): SMatrix {
  const S: SMatrix = [];
  for (let a = 0; a < 4; a++) {
    const row: Cx[] = [];
    for (let b = 0; b < 4; b++) {
      const i = a >> 1, j = b >> 1, sgn = (a & 1) === (b & 1) ? 1 : -1;
      row.push([(sc[i][j][0] + sgn * sd[i][j][0]) / 2, (sc[i][j][1] + sgn * sd[i][j][1]) / 2]);
    }
    S.push(row);
  }
  return S;
}

/** comments stay ASCII: not every simulator reads anything else */
const ascii = (s: string) =>
  s
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss')
    .replace(/[–—]/g, '-').replace(/→/g, '->').replace(/Ω/g, 'Ohm').replace(/µ/g, 'u').replace(/[“”„]/g, '"')
    .replace(/[^\x20-\x7e]/g, '?');

/** an even frequency grid up to fMax (GHz), fine enough for the ripple of a delay τ (ps) */
export function freqGrid(fMaxGHz: number, delayPs = 0, minPoints = 1000): number[] {
  // at least 20 points per period 1/τ of |S| over frequency
  const per = delayPs > 0 ? 1000 / delayPs : Infinity;
  const n = Math.min(20000, Math.max(minPoints, Math.ceil((20 * fMaxGHz) / per)));
  return Array.from({ length: n }, (_, i) => (fMaxGHz * (i + 1)) / n);
}

export interface TouchstoneInput {
  /** what the file holds, one line */
  title: string;
  /** one description per port, "near end of the victim" */
  ports: string[];
  /** reference impedance of all ports (Ω) */
  r0: number;
  /** frequencies (GHz) */
  f: number[];
  S: (fGHz: number) => SMatrix;
  /** further comment lines */
  notes?: string[];
}

const num = (x: number) => (Object.is(x, -0) ? 0 : x).toExponential(9);

/** Touchstone 1.1 text: '# GHz S RI R r0', N×N data in rows of at most four values */
export function touchstone(o: TouchstoneInput): string {
  const n = o.ports.length;
  const out: string[] = [
    `! ${ascii(o.title)}`,
    `! Impedance Studio, ${new Date().toISOString().slice(0, 10)}`,
    ...o.ports.map((p, i) => `! ${ascii(tl`Port ${i + 1}: ${p}`)}`),
    ...(o.notes ?? []).map((s) => `! ${ascii(s)}`),
    `! ${ascii(DISCLAIMER_SHORT())}`,
    `# GHz S RI R ${o.r0}`,
  ];
  for (const f of o.f) {
    const S = o.S(f);
    const fs = f.toPrecision(10);
    if (n === 2) {
      // two-ports: S11 S21 S12 S22 on one line
      out.push([fs, ...[S[0][0], S[1][0], S[0][1], S[1][1]].flatMap((c) => [num(c[0]), num(c[1])])].join(' '));
      continue;
    }
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j += 4) {
        const vals = S[i].slice(j, j + 4).flatMap((c) => [num(c[0]), num(c[1])]);
        out.push((i === 0 && j === 0 ? fs + ' ' : '  ') + vals.join(' '));
      }
  }
  return out.join('\n') + '\n';
}
