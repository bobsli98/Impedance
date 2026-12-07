// Via geometry along z, derived from the shared stackup and the via settings.
// Everything is rotationally symmetric about the via axis here; the 2D slices
// (slices.ts) map pairs, oval antipads and discrete return vias onto the two
// radii of this model (return shell and plane antipad).

import { layerZ, gapDiel, type Stackup } from '../suite/stackup';
import type { ViaParams } from './types';
import { tl } from '../i18n';

export interface Band {
  z0: number;
  z1: number;
  /** background permittivity and loss tangent */
  er: number;
  tand: number;
  kind: 'cu' | 'diel';
  /** copper or dielectric index */
  idx: number;
  plane: boolean;
  /** a plane the via passes through (has an antipad) */
  drilled: boolean;
}

export interface ViaGeom {
  /** board thickness */
  H: number;
  /** barrel radius */
  a: number;
  rPad: number;
  bands: Band[];
  /** z-extent of the barrel (after back-drilling) */
  z0: number;
  z1: number;
  /** pads: copper layer index and z-extent */
  pads: { layer: number; z0: number; z1: number }[];
  /** back-drilled holes (air) */
  holes: { z0: number; z1: number; r: number }[];
  /** upper and lower port: layer and z (middle of the copper) */
  upper: { layer: number; z: number };
  lower: { layer: number; z: number };
  /** stub lengths above the upper and below the lower port (barrel only) */
  stubTop: number;
  stubBot: number;
  warnings: string[];
}

export class GeometryError extends Error {}

const LN = (s: Stackup, i: number) => s.cu[i]?.name ?? `L${i + 1}`;

/** Normalise the drill span for the via kind (through vias always span the board). */
export function viaSpan(s: Stackup, p: ViaParams): { from: number; to: number } {
  const n = s.cu.length;
  if (p.kind === 'through') return { from: 0, to: n - 1 };
  const from = Math.max(0, Math.min(n - 2, Math.round(p.from)));
  const to = Math.max(from + 1, Math.min(n - 1, Math.round(p.to)));
  return { from, to };
}

export function canBackdrill(s: Stackup, p: ViaParams): { top: boolean; bot: boolean } {
  const { from, to } = viaSpan(s, p);
  const up = Math.min(p.entry, p.exit), lo = Math.max(p.entry, p.exit);
  return { top: p.kind !== 'micro' && from === 0 && up > from, bot: p.kind !== 'micro' && to === s.cu.length - 1 && lo < to };
}

export function buildViaGeom(s: Stackup, p: ViaParams): ViaGeom {
  const n = s.cu.length;
  const Z = layerZ(s);
  const warnings: string[] = [];
  const { from, to } = viaSpan(s, p);
  if (p.entry === p.exit) throw new GeometryError(tl('Ein- und Ausstiegslage müssen verschieden sein'));
  for (const [what, l] of [[tl('Einstiegslage'), p.entry], [tl('Ausstiegslage'), p.exit]] as [string, number][]) {
    if (!(l >= 0 && l < n)) throw new GeometryError(tl`${what} existiert im Lagenaufbau nicht`);
    if (s.cu[l].role !== 'signal') throw new GeometryError(tl`${what} ${LN(s, l)} ist eine Ebene, keine Signallage`);
    if (l < from || l > to) throw new GeometryError(tl`${what} ${LN(s, l)} liegt außerhalb der Bohrung ${LN(s, from)}–${LN(s, to)}`);
  }
  const a = p.drill / 2;
  if (!(a > 0)) throw new GeometryError(tl('Bohrdurchmesser muss positiv sein'));
  if (!(p.pad > p.drill)) throw new GeometryError(tl('Pad muss größer als die Bohrung sein'));
  const rPad = p.pad / 2;
  const rAp = p.antipad / 2;
  if (!(rAp > a * 1.02)) throw new GeometryError(tl('Antipad muss größer als die Bohrung sein'));

  const up = Math.min(p.entry, p.exit), lo = Math.max(p.entry, p.exit);
  const bd = canBackdrill(s, p);
  let z0 = Z.cuTop[from], z1 = Z.cuBot[to];
  const holes: ViaGeom['holes'] = [];
  const bdR = Math.max(p.bdDia / 2, a);
  const rest = Math.max(0, p.stubRest);
  if (p.bdTop && bd.top) {
    const cut = Math.max(z0, Z.cuTop[up] - rest);
    if (cut > z0) {
      holes.push({ z0: 0, z1: cut, r: bdR });
      z0 = cut;
    } else warnings.push(tl('Reststub oben ist länger als der Stub – Rückbohrung ohne Wirkung'));
  }
  if (p.bdBot && bd.bot) {
    const cut = Math.min(z1, Z.cuBot[lo] + rest);
    if (cut < z1) {
      holes.push({ z0: cut, z1: Z.H, r: bdR });
      z1 = cut;
    } else warnings.push(tl('Reststub unten ist länger als der Stub – Rückbohrung ohne Wirkung'));
  }
  if (holes.length && !(p.bdDia > p.drill)) throw new GeometryError(tl('Rückbohrung muss größer als die Bohrung sein'));
  if (holes.length && bdR > rAp) warnings.push(tl('Rückbohrung ist größer als das Antipad – Ebenen werden entsprechend freigestellt'));

  const bands: Band[] = [];
  for (let i = 0; i < n; i++) {
    const g = gapDiel(s, i);
    const plane = s.cu[i].role === 'plane';
    bands.push({ z0: Z.cuTop[i], z1: Z.cuBot[i], er: g.er, tand: g.tand, kind: 'cu', idx: i, plane, drilled: plane && i >= from && i <= to });
    if (i < n - 1) {
      const d = s.diel[i];
      bands.push({ z0: Z.cuBot[i], z1: Z.cuTop[i + 1], er: d.er, tand: d.tand, kind: 'diel', idx: i, plane: false, drilled: false });
    }
  }
  // planes cut by the back-drill also get a hole
  for (const b of bands) if (b.plane && holes.some((h) => b.z1 > h.z0 && b.z0 < h.z1)) b.drilled = true;

  const pads: ViaGeom['pads'] = [];
  for (let i = from; i <= to; i++) {
    if (Z.cuTop[i] < z0 - 1e-9 || Z.cuBot[i] > z1 + 1e-9) continue;
    const sig = s.cu[i].role === 'signal';
    const functional = i === p.entry || i === p.exit;
    const end = sig && (i === from || i === to);
    const keep = functional || end || p.nfp || p.kind === 'micro';
    if (keep) pads.push({ layer: i, z0: Z.cuTop[i], z1: Z.cuBot[i] });
  }
  if (pads.some((pd) => s.cu[pd.layer].role === 'plane') && !(rAp > rPad * 1.02))
    throw new GeometryError(tl('Antipad muss größer als die nicht-funktionalen Pads auf den Ebenen sein'));

  const mid = (i: number) => (Z.cuTop[i] + Z.cuBot[i]) / 2;
  const geom: ViaGeom = {
    H: Z.H,
    a,
    rPad,
    bands,
    z0,
    z1,
    pads,
    holes,
    upper: { layer: up, z: mid(up) },
    lower: { layer: lo, z: mid(lo) },
    stubTop: Math.max(0, mid(up) - z0),
    stubBot: Math.max(0, z1 - mid(lo)),
    warnings,
  };
  if (!bands.some((b) => b.plane)) warnings.push(tl('Keine Ebene im Lagenaufbau – der Rückstrom fließt nur über die Masse-Vias'));
  return geom;
}

/** Radius of the hole in a drilled plane (antipad, or the back-drill if larger). */
export function holeRadius(g: ViaGeom, b: Band, rAp: number): number {
  let r = rAp;
  for (const h of g.holes) if (b.z1 > h.z0 && b.z0 < h.z1) r = Math.max(r, h.r);
  return r;
}

/** Is the copper layer with index i carrying a pad? */
export function padAt(g: ViaGeom, i: number): boolean {
  return g.pads.some((p) => p.layer === i);
}
