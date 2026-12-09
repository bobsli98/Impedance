import type { Params, Topology } from '../core/types';
import { tl } from '../i18n';

export const DEFAULT_PARAMS: Params = {
  topology: 'microstrip',
  diff: false,
  w: 0.3,
  s: 0.2,
  t: 0.035,
  widthRef: 'base',
  etchMode: 'delta',
  etchDelta: 0.0125,
  etchAngle: 70,
  etchFactor: 2.8,
  h1: 0.18,
  er1: 4.2,
  h2: 0.2,
  er2: 4.2,
  hs: 0.2,
  ers: 4.2,
  offset: 0,
  symmetric: true,
  traceOn: 'lower',
  coreBetween: true,
  mask: true,
  maskEr: 3.5,
  c1: 0.02,
  c2: 0.015,
  c3: 0.02,
  hatch: 'off',
  hatchAngle: 45,
  hatchPitch: 0.6,
  hatchBar: 0.15,
  hatchOffset: 0,
  hatchBackH: 0.05,
  hatchBackEr: 3.4,
  hatchBackGnd: false,
  cpw: false,
  cpwG: 0.2,
  cpwLeft: 'same',
  cpwGL: 0.3,
  cpwW: 0.8,
};

/** Sensible starting geometry when switching topology (keeps materials). */
export function topologyDefaults(topo: Topology, diff: boolean): Partial<Params> {
  switch (topo) {
    case 'microstrip':
      return diff ? { w: 0.2, s: 0.18, h1: 0.18 } : { w: 0.33, h1: 0.18 };
    case 'embedded':
      return diff ? { w: 0.16, s: 0.18, h1: 0.18, h2: 0.1 } : { w: 0.26, h1: 0.18, h2: 0.1 };
    case 'stripline':
      return diff ? { w: 0.12, s: 0.16, h1: 0.2, h2: 0.2 } : { w: 0.18, h1: 0.2, h2: 0.2 };
    case 'broadside':
      return { w: 0.15, hs: 0.2, h1: 0.2, h2: 0.2, offset: 0 };
  }
}

export interface Preset {
  name: string;
  er: number;
  note?: string;
}

export const MATERIALS: Preset[] = [
  { name: 'FR-4 Standard', er: 4.3 },
  { name: 'FR-4 Prepreg 7628', er: 4.4 },
  { name: 'FR-4 Prepreg 2116', er: 4.2 },
  { name: 'FR-4 Prepreg 1080', er: 3.9 },
  { name: 'FR-4 High-Tg (typ.)', er: 4.1 },
  { name: 'Rogers RO4350B', er: 3.66, note: tl('Design-εr') },
  { name: 'Rogers RO4003C', er: 3.55, note: tl('Design-εr') },
  { name: 'Rogers RO3003', er: 3.0 },
  { name: 'PTFE (Teflon)', er: 2.1 },
  { name: tl('Polyimid'), er: 3.4 },
  { name: 'Megtron 6 (typ.)', er: 3.4 },
  { name: tl('Aluminiumoxid'), er: 9.8 },
  { name: tl('Luft'), er: 1.0 },
];

export const MASK_MATERIALS: Preset[] = [
  { name: tl('LPI Lötstopplack (typ.)'), er: 3.5 },
  { name: tl('LPI Lötstopplack hoch'), er: 4.0 },
  { name: tl('Coverlay Polyimid'), er: 3.4 },
];
