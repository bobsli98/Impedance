import type { Params } from '../core/types';
import { isDiff } from '../core/structure';
import { DEFAULT_PARAMS } from './defaults';

export type NumKey =
  | 'w' | 'w2' | 's' | 't' | 'etchDelta' | 'etchAngle' | 'etchFactor'
  | 'h1' | 'er1' | 'h2' | 'er2' | 'hs' | 'ers' | 'offset' | 'maskEr' | 'c1' | 'c2' | 'c3';

export type ParamKind = 'len' | 'er' | 'angle' | 'factor';

export interface NumDef {
  key: NumKey;
  kind: ParamKind;
  symbol: (p: Params) => string;
  label: (p: Params) => string;
  /** slider range in internal units (mm for lengths) */
  min: number;
  max: number;
  log?: boolean;
  /** allowed hard limits for typed input */
  hardMin: number;
  hardMax: number;
  visible: (p: Params) => boolean;
  /** this parameter can be the free variable of the target solver/sweeps */
  sweepable?: boolean;
  /** dimension id highlighted in the drawing */
  dim?: string;
  /** only offered in expert mode (the value still applies in simple mode) */
  advanced?: boolean;
}

/** Is the parameter offered to the user at the current level? */
export function isShown(d: NumDef, p: Params, expert: boolean): boolean {
  return d.visible(p) && (expert || !d.advanced);
}

const edge = (p: Params) => isDiff(p) && p.topology !== 'broadside';

export const NUM_DEFS: NumDef[] = [
  {
    key: 'w', kind: 'len', min: 0.01, max: 3, log: true, hardMin: 0.001, hardMax: 50,
    symbol: (p) => (isDiff(p) && !p.equalWidths ? 'W₁' : 'W'),
    label: (p) => (isDiff(p) && !p.equalWidths ? 'Breite Leiter 1' : 'Leiterbreite'),
    visible: () => true, sweepable: true, dim: 'w',
  },
  {
    key: 'w2', advanced: true, kind: 'len', min: 0.01, max: 3, log: true, hardMin: 0.001, hardMax: 50,
    symbol: () => 'W₂', label: () => 'Breite Leiter 2',
    visible: (p) => isDiff(p) && !p.equalWidths, sweepable: true, dim: 'w2',
  },
  {
    key: 's', kind: 'len', min: 0.01, max: 3, log: true, hardMin: 0.001, hardMax: 50,
    symbol: () => 'S', label: () => 'Abstand (Kante–Kante)',
    visible: edge, sweepable: true, dim: 's',
  },
  {
    key: 'offset', advanced: true, kind: 'len', min: -2, max: 2, hardMin: -50, hardMax: 50,
    symbol: () => 'X', label: () => 'Seitlicher Versatz',
    visible: (p) => p.topology === 'broadside', sweepable: true, dim: 'offset',
  },
  {
    key: 't', kind: 'len', min: 0, max: 0.14, hardMin: 0, hardMax: 2,
    symbol: () => 'T', label: () => 'Kupferdicke',
    visible: () => true, sweepable: true, dim: 't',
  },
  {
    key: 'etchDelta', advanced: true, kind: 'len', min: 0, max: 0.06, hardMin: 0, hardMax: 1,
    symbol: () => 'Δ', label: () => 'Ätzrückgang je Flanke',
    visible: (p) => p.etchMode === 'delta', sweepable: true, dim: 'etch',
  },
  {
    key: 'etchAngle', advanced: true, kind: 'angle', min: 30, max: 90, hardMin: 10, hardMax: 90,
    symbol: () => 'θ', label: () => 'Flankenwinkel',
    visible: (p) => p.etchMode === 'angle', sweepable: true, dim: 'etch',
  },
  {
    key: 'etchFactor', advanced: true, kind: 'factor', min: 0.5, max: 10, log: true, hardMin: 0.2, hardMax: 100,
    symbol: () => 'EF', label: () => 'Ätzfaktor T/Δ',
    visible: (p) => p.etchMode === 'factor', sweepable: true, dim: 'etch',
  },
  {
    key: 'h1', kind: 'len', min: 0.02, max: 3, log: true, hardMin: 0.001, hardMax: 50,
    symbol: (p) => (p.topology === 'microstrip' ? 'H' : 'H₁'),
    label: (p) => {
      switch (p.topology) {
        case 'microstrip': return 'Substrathöhe';
        case 'embedded': return 'Dielektrikum unter Leiter';
        case 'stripline': return p.symmetric ? 'Abstand zu jeder Ebene' : 'Abstand Leiter → untere Ebene';
        case 'broadside': return 'Abstand Leiter 1 → untere Ebene';
      }
    },
    visible: () => true, sweepable: true, dim: 'h1',
  },
  {
    key: 'er1', kind: 'er', min: 1, max: 12, hardMin: 1, hardMax: 100,
    symbol: (p) => (p.topology === 'microstrip' ? 'εr' : 'εr₁'),
    label: (p) => (p.topology === 'microstrip' ? 'Substrat' : 'Dielektrikum unten'),
    visible: () => true, sweepable: true, dim: 'er1',
  },
  {
    key: 'hs', kind: 'len', min: 0.02, max: 3, log: true, hardMin: 0.001, hardMax: 50,
    symbol: () => 'Hₛ', label: () => 'Abstand zwischen den Leitern',
    visible: (p) => p.topology === 'broadside', sweepable: true, dim: 'hs',
  },
  {
    key: 'ers', kind: 'er', min: 1, max: 12, hardMin: 1, hardMax: 100,
    symbol: () => 'εrₛ', label: () => 'Zwischen den Leitern',
    visible: (p) => p.topology === 'broadside', sweepable: true, dim: 'ers',
  },
  {
    key: 'h2', kind: 'len', min: 0.005, max: 3, log: true, hardMin: 0.001, hardMax: 50,
    symbol: () => 'H₂',
    label: (p) => {
      switch (p.topology) {
        case 'embedded': return 'Deckschicht über Leiter';
        case 'stripline': return 'Abstand Leiter → obere Ebene';
        default: return 'Abstand Leiter 2 → obere Ebene';
      }
    },
    visible: (p) => p.topology === 'embedded' || p.topology === 'broadside' || (p.topology === 'stripline' && !p.symmetric),
    sweepable: true, dim: 'h2',
  },
  {
    key: 'er2', kind: 'er', min: 1, max: 12, hardMin: 1, hardMax: 100,
    symbol: () => 'εr₂', label: (p) => (p.topology === 'embedded' ? 'Deckschicht' : 'Dielektrikum oben'),
    visible: (p) => p.topology !== 'microstrip', sweepable: true, dim: 'er2',
  },
  {
    key: 'maskEr', advanced: true, kind: 'er', min: 1, max: 8, hardMin: 1, hardMax: 30,
    symbol: () => 'εr,L', label: () => 'Lack',
    visible: (p) => p.topology === 'microstrip' && p.mask, sweepable: true, dim: 'mask',
  },
  {
    key: 'c1', advanced: true, kind: 'len', min: 0, max: 0.08, hardMin: 0, hardMax: 2,
    symbol: () => 'C₁', label: () => 'Lack über Substrat',
    visible: (p) => p.topology === 'microstrip' && p.mask, sweepable: true, dim: 'c1',
  },
  {
    key: 'c2', advanced: true, kind: 'len', min: 0, max: 0.08, hardMin: 0, hardMax: 2,
    symbol: () => 'C₂', label: () => 'Lack über Leiter',
    visible: (p) => p.topology === 'microstrip' && p.mask, sweepable: true, dim: 'c2',
  },
  {
    key: 'c3', advanced: true, kind: 'len', min: 0, max: 0.08, hardMin: 0, hardMax: 2,
    symbol: () => 'C₃', label: () => 'Lack zwischen Leitern',
    visible: (p) => p.topology === 'microstrip' && p.mask && isDiff(p), sweepable: true, dim: 'c3',
  },
];

export const DEF_BY_KEY = Object.fromEntries(NUM_DEFS.map((d) => [d.key, d])) as Record<NumKey, NumDef>;

export const TOPOLOGY_LABEL: Record<Params['topology'], string> = {
  microstrip: 'Microstrip',
  embedded: 'Embedded Microstrip',
  stripline: 'Stripline',
  broadside: 'Broadside-Stripline',
};

/** Validate and repair parameters in place (shared links and imported files are untrusted). */
export function sanitize(p: Params): void {
  for (const d of NUM_DEFS) {
    const v = Number(p[d.key]);
    p[d.key] = isFinite(v) ? v : d.min;
    p[d.key] = Math.min(d.hardMax, Math.max(d.hardMin, p[d.key]));
  }
  // unknown keys (old versions, foreign files) are dropped
  for (const k of Object.keys(p)) if (!(k in DEFAULT_PARAMS)) delete (p as unknown as Record<string, unknown>)[k];
  // enumerations and flags (imported files and shared links are untrusted)
  const oneOf = <K extends keyof Params>(k: K, allowed: readonly Params[K][], dflt: Params[K]) => {
    if (!allowed.includes(p[k])) p[k] = dflt;
  };
  oneOf('topology', ['microstrip', 'embedded', 'stripline', 'broadside'], 'microstrip');
  oneOf('etchMode', ['none', 'delta', 'angle', 'factor'], 'delta');
  oneOf('widthRef', ['base', 'mid', 'narrow'], 'base');
  oneOf('traceOn', ['lower', 'upper'], 'lower');
  for (const k of ['diff', 'equalWidths', 'invert', 'symmetric', 'coreBetween', 'mask'] as const) p[k] = !!p[k];
  if (p.topology === 'broadside') p.diff = true;
}
