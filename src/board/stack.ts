// The stackup of the board as the suite's stackup model: copper layers in the
// file's order with their names, the dielectrics between them. Where the file
// has no thicknesses (some exporters leave them out) the board gets an even
// build-up of 1.6 mm to start from, to be filled in by the user.

import type { FileStack } from './types';
import { sanitizeStackup, type Stackup } from '../suite/stackup';

export const DEFAULT_ER = 4.2;
export const DEFAULT_TAND = 0.02;
const DEFAULT_T = 0.035;
const DEFAULT_H = 1.6;

export interface BoardStack {
  stack: Stackup;
  /** thicknesses were not in the file */
  guessed: boolean;
  /** εr was missing for some dielectric (DEFAULT_ER assumed) */
  erMissing: boolean;
}

/** layer names as the stackup editor accepts them */
const cleanName = (s: string, i: number) => s.replace(/[<>&"]/g, '').trim().slice(0, 24) || 'L' + (i + 1);

export function stackFromFile(layers: { name: string; fn: string }[], fs: FileStack, fill: number[] = []): BoardStack {
  const n = layers.length;
  const guessed = !fs.complete;
  const t = layers.map((_, i) => (fs.t[i] > 0 ? fs.t[i] : DEFAULT_T));
  const hEven = Math.max(0.05, (DEFAULT_H - t.reduce((a, b) => a + b, 0)) / Math.max(1, n - 1));
  let erMissing = false;
  const stack: Stackup = {
    preset: 'board',
    cu: layers.map((l, i) => ({
      id: 'b' + (i + 1),
      name: cleanName(l.name, i),
      // planes: what the file calls a plane, or a layer that is mostly copper
      role: l.fn === 'PLANE' || l.fn === 'POWER_GROUND' || (fill[i] ?? 0) > 0.4 ? 'plane' : 'signal',
      t: t[i],
    })),
    diel: Array.from({ length: Math.max(0, n - 1) }, (_, i) => {
      const d = fs.diel[i];
      if (!d?.er) erMissing = true;
      return {
        type: d?.core ? ('core' as const) : ('prepreg' as const),
        h: guessed || !(d?.h > 0) ? hEven : d.h,
        er: d?.er ?? DEFAULT_ER,
        tand: d?.tand ?? DEFAULT_TAND,
      };
    }),
  };
  return { stack: sanitizeStackup(stack), guessed, erMissing };
}

/** a stored stackup still fits the board: same number of copper layers */
export const fits = (s: Stackup | null, n: number): s is Stackup => !!s && s.cu.length === n;
