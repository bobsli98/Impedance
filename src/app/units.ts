export type LengthUnit = 'mm' | 'um' | 'mil';

export const UNIT_FACTORS: Record<LengthUnit, number> = { mm: 1, um: 1000, mil: 1 / 0.0254 };
export const UNIT_LABEL: Record<LengthUnit, string> = { mm: 'mm', um: 'µm', mil: 'mil' };

export function toUnit(mm: number, u: LengthUnit): number {
  return mm * UNIT_FACTORS[u];
}
export function fromUnit(v: number, u: LengthUnit): number {
  return v / UNIT_FACTORS[u];
}

/** Significant-digit formatting that never uses exponent notation for typical values. */
export function fmt(v: number, digits = 4, keepZeros = false): string {
  if (!isFinite(v)) return '–';
  if (v === 0) return '0';
  const a = Math.abs(v);
  const decimals = Math.max(0, Math.min(6, digits - 1 - Math.floor(Math.log10(a))));
  const s = v.toFixed(decimals);
  return keepZeros ? s : s.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

export function fmtLen(mm: number, u: LengthUnit, digits = 4): string {
  return fmt(toUnit(mm, u), digits);
}

/** Copper weight in oz/ft² for a given thickness in mm. */
export const OZ_MM = 0.0348;
