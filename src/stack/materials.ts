// Material library of the layer stack tab, in the file format of the original
// tool (an array of materials, thickness in µm, Dk/Df at several
// frequencies), so its library files load as they are.

import type { RowType } from './model';

export type MatType = 'Prepreg' | 'Core' | 'SolderMask' | 'Polyimide' | 'Adhesive';
export const MAT_TYPES: MatType[] = ['Prepreg', 'Core', 'SolderMask', 'Polyimide', 'Adhesive'];

export interface FreqSpec {
  freqGHz: number;
  dk: number;
  df: number;
}

export interface Material {
  id: string;
  type: MatType;
  material: string;
  clothType?: string;
  resin?: string;
  /** µm */
  thickness: number;
  freqSpecs?: FreqSpec[];
  dk?: number;
  df?: number;
}

export interface Library {
  lib: Material[];
  /** ids in the active palette */
  pinned: string[];
}

export const rowTypeOf = (t: MatType): RowType =>
  t === 'Core' ? 'core' : t === 'SolderMask' ? 'mask' : t === 'Polyimide' ? 'polyimide' : t === 'Adhesive' ? 'adhesive' : 'prepreg';

/**
 * The example of the original tool, and generic sheets with the values the
 * original tool gives a new layer of the type (typical, not from a datasheet).
 */
export const DEFAULT_LIBRARY: Library = {
  lib: [
    {
      id: '370HR_1080',
      type: 'Prepreg',
      material: '370HR High-Performance Glass Weave Dielectric Core',
      clothType: '1080',
      resin: '65%',
      thickness: 75,
      freqSpecs: [
        { freqGHz: 1.0, dk: 4.24, df: 0.017 },
        { freqGHz: 2.5, dk: 4.18, df: 0.018 },
        { freqGHz: 5.0, dk: 4.1, df: 0.019 },
        { freqGHz: 10.0, dk: 4.02, df: 0.02 },
      ],
    },
    { id: 'gen_pp_1080', type: 'Prepreg', material: 'FR-4 (typ.)', clothType: '1080', resin: '65%', thickness: 75, dk: 4.2, df: 0.018 },
    { id: 'gen_pp_2116', type: 'Prepreg', material: 'FR-4 (typ.)', clothType: '2116', resin: '55%', thickness: 120, dk: 4.2, df: 0.018 },
    { id: 'gen_core_7628', type: 'Core', material: 'FR-4 (typ.)', clothType: '7628', resin: '45%', thickness: 200, dk: 4.5, df: 0.016 },
    { id: 'gen_pi_25', type: 'Polyimide', material: 'Polyimide (typ.)', thickness: 25, dk: 3.5, df: 0.002 },
    { id: 'gen_pi_50', type: 'Polyimide', material: 'Polyimide (typ.)', thickness: 50, dk: 3.5, df: 0.002 },
    { id: 'gen_adh_25', type: 'Adhesive', material: 'Adhesive (typ.)', thickness: 25, dk: 3.2, df: 0.015 },
    { id: 'gen_mask', type: 'SolderMask', material: 'LPI (typ.)', thickness: 20, dk: 3.8, df: 0.03 },
  ],
  pinned: ['370HR_1080', 'gen_pp_1080', 'gen_core_7628', 'gen_pi_50', 'gen_adh_25', 'gen_mask'],
};

const num = (v: unknown, lo: number, hi: number): number | null => {
  const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return isFinite(x) && x >= lo && x <= hi ? x : null;
};
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[<>&"]/g, '').trim().slice(0, max) : '');

/** materials from a library file; null when it is none */
export function parseLibrary(raw: unknown): Material[] | null {
  const arr = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { materialLibrary?: unknown }).materialLibrary) ? (raw as { materialLibrary: unknown[] }).materialLibrary : null;
  if (!arr) return null;
  const ids = new Set<string>();
  const out: Material[] = [];
  for (const x of arr.slice(0, 2000)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const type = MAT_TYPES.includes(o.type as MatType) ? (o.type as MatType) : null;
    const material = text(o.material, 80);
    if (!type || !material) continue;
    let id = text(o.id, 60) || `${material}_${o.clothType ?? ''}_${o.thickness ?? ''}`;
    while (ids.has(id)) id += '_';
    ids.add(id);
    const specs = Array.isArray(o.freqSpecs)
      ? (o.freqSpecs as Record<string, unknown>[])
          .map((s) => ({ freqGHz: num(s?.freqGHz, 0.001, 1000), dk: num(s?.dk, 1, 20), df: num(s?.df, 0, 0.5) }))
          .filter((s): s is FreqSpec => s.freqGHz !== null && s.dk !== null && s.df !== null)
      : [];
    const m: Material = { id, type, material, thickness: num(o.thickness, 0.1, 10000) ?? 75 };
    const cloth = text(o.clothType, 20), resin = text(o.resin, 20);
    if (cloth) m.clothType = cloth;
    if (resin) m.resin = resin;
    if (specs.length) m.freqSpecs = specs;
    const dk = num(o.dk, 1, 20), df = num(o.df, 0, 0.5);
    if (dk !== null) m.dk = dk;
    if (df !== null) m.df = df;
    out.push(m);
  }
  return out;
}

/** Dk and Df at a frequency: linear between the given frequencies, the end values outside */
export function dkDfAt(m: Material, fGHz: number): { dk: number; df: number } {
  const specs = [...(m.freqSpecs ?? [])].sort((a, b) => a.freqGHz - b.freqGHz);
  if (!specs.length) return { dk: m.dk ?? 4.2, df: m.df ?? 0.018 };
  if (fGHz <= specs[0].freqGHz) return { dk: specs[0].dk, df: specs[0].df };
  const last = specs[specs.length - 1];
  if (fGHz >= last.freqGHz) return { dk: last.dk, df: last.df };
  for (let i = 0; i + 1 < specs.length; i++) {
    const a = specs[i], b = specs[i + 1];
    if (fGHz >= a.freqGHz && fGHz <= b.freqGHz) {
      const k = (fGHz - a.freqGHz) / (b.freqGHz - a.freqGHz);
      return { dk: +(a.dk + k * (b.dk - a.dk)).toFixed(3), df: +(a.df + k * (b.df - a.df)).toFixed(4) };
    }
  }
  return { dk: specs[0].dk, df: specs[0].df };
}

/** search over name, glass style, type, thickness and resin; every word must occur */
export function matches(m: Material, query: string, type: MatType | 'All'): boolean {
  if (type !== 'All' && m.type !== type) return false;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${m.material} ${m.clothType ?? ''} ${m.type} ${m.thickness} ${m.resin ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

const LIB_KEY = 'stack-matlib';

export function loadLibrary(): Library {
  try {
    const raw = JSON.parse(localStorage.getItem(LIB_KEY) ?? 'null');
    const lib = raw ? parseLibrary(raw.lib) : null;
    if (lib) return { lib, pinned: Array.isArray(raw.pinned) ? raw.pinned.filter((x: unknown) => typeof x === 'string' && lib.some((m) => m.id === x)) : [] };
  } catch {
    /* fall back */
  }
  return structuredClone(DEFAULT_LIBRARY);
}

export function saveLibrary(l: Library): void {
  try {
    localStorage.setItem(LIB_KEY, JSON.stringify(l));
  } catch {
    /* private mode */
  }
}
