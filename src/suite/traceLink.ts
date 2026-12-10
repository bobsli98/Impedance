// Maps one signal layer of the shared stackup onto the trace tool's
// cross-section: the nearest planes become the references, the dielectrics in
// between become H₁/H₂ with their thickness-weighted εr.

import type { Params, Topology } from '../core/types';
import { spanDiel, spanTol, traceEnvironment, touching, type Stackup, type StackPart } from './stackup';
import { tl } from '../i18n';

export interface LayerMapping {
  topology: Topology;
  patch: Partial<Params>;
}

export type LayerMappingResult = LayerMapping | { error: string };

/**
 * The coverlay over an outer copper layer: polyimide and adhesive sheets next
 * to it on the outside (a flex build-up), up to a solder mask or finish. The
 * adhesive flows around the traces, so the layer is embedded under it. Null
 * without such sheets (a solder mask stays a setting of the trace tool).
 */
export function coverlayOf(s: Stackup, layer: number): { h: number; er: number } | null {
  const n = s.cu.length;
  const outside: StackPart[] = layer === 0 ? [...(s.doc?.top ?? [])].reverse() : layer === n - 1 ? (s.doc?.bot ?? []) : [];
  let h = 0, he = 0;
  for (const p of outside) {
    if (p.type !== 'polyimide' && p.type !== 'adhesive') break;
    h += p.h;
    he += p.h * p.er;
  }
  return h > 0 ? { h, er: he / h } : null;
}

/**
 * Cross-section parameters for a trace on copper layer `layer`.
 * A layer with a plane on both sides is a stripline; with a plane on one side
 * only it is a microstrip (outer layer) or an embedded microstrip (inner layer,
 * covered up to the board surface). A layer whose reference plane lies above
 * is mirrored: the trace tool always draws the reference below.
 */
export function traceFromLayer(s: Stackup, layer: number, cur: Pick<Params, 'topology' | 'diff'>): LayerMappingResult {
  const n = s.cu.length;
  if (layer < 0 || layer >= n) return { error: tl('Lage nicht vorhanden') };
  const env = traceEnvironment(s, layer);
  const t = s.cu[layer].t;
  // a pair keeps being a pair; broadside needs two layers and becomes edge-coupled
  const diff = cur.topology === 'broadside' ? true : cur.diff;
  // the side the trace was etched on: a core next to it (cores carry the copper;
  // of a dielectric made of several sheets, the sheet the layer touches)
  const coreBelow = layer < n - 1 && touching(s.diel[layer], 'top').type === 'core';
  const coreAbove = layer > 0 && touching(s.diel[layer - 1], 'bottom').type === 'core';

  if (env.hBelow !== null && env.hAbove !== null) {
    const h1 = env.hBelow, h2 = env.hAbove;
    return {
      topology: 'stripline',
      patch: {
        topology: 'stripline',
        diff,
        t,
        h1,
        er1: env.erBelow,
        h2,
        er2: env.erAbove,
        symmetric: Math.abs(h1 - h2) < 1e-6 && Math.abs(env.erBelow - env.erAbove) < 1e-9,
        traceOn: coreBelow || !coreAbove ? 'lower' : 'upper',
      },
    };
  }
  // one reference only: mirror so that it lies below
  const refBelow = env.hBelow !== null;
  const h1 = refBelow ? env.hBelow : env.hAbove;
  if (h1 === null) return { error: tl('keine Bezugsebene') };
  const er1 = refBelow ? env.erBelow : env.erAbove;
  const surface = refBelow ? layer === 0 : layer === n - 1;
  // an outer layer under coverlay (flex): embedded in it
  const cov = surface ? coverlayOf(s, layer) : null;
  if (surface && cov) {
    return {
      topology: 'embedded',
      patch: { topology: 'embedded', diff, t, h1, er1, h2: cov.h, er2: cov.er, traceOn: 'lower' },
    };
  }
  if (surface) {
    return { topology: 'microstrip', patch: { topology: 'microstrip', diff, t, h1, er1 } };
  }
  // inner layer without a second plane: covered by the dielectrics up to the surface
  const cover = refBelow ? spanDiel(s, 0, layer) : spanDiel(s, layer, n - 1);
  const onRef = refBelow ? coreBelow : coreAbove;
  const onCover = refBelow ? coreAbove : coreBelow;
  return {
    topology: 'embedded',
    patch: {
      topology: 'embedded',
      diff,
      t,
      h1,
      er1,
      h2: cover.h,
      er2: cover.er,
      traceOn: onRef || !onCover ? 'lower' : 'upper',
    },
  };
}

/**
 * Cross-section of two neighbouring signal layers between the same two planes
 * (dual stripline, the trace tool's broadside topology): trace 1 on layer
 * `a`, trace 2 on layer `b`. The cross-section always draws trace 1 below;
 * when `a` lies above `b` in the stackup it is mirrored, which changes
 * nothing electrically.
 */
export function dualFromLayers(s: Stackup, a: number, b: number): LayerMappingResult {
  const n = s.cu.length;
  if (a < 0 || b < 0 || a >= n || b >= n) return { error: tl('Lage nicht vorhanden') };
  if (Math.abs(a - b) !== 1) return { error: tl`${s.cu[a].name} und ${s.cu[b].name} sind keine benachbarten Lagen` };
  if (s.cu[a].role !== 'signal' || s.cu[b].role !== 'signal') return { error: tl('beide Lagen müssen Signallagen sein') };
  const up = Math.min(a, b), low = Math.max(a, b);
  const envUp = traceEnvironment(s, up), envLow = traceEnvironment(s, low);
  if (envUp.hAbove === null) return { error: tl`keine Ebene über ${s.cu[up].name}` };
  if (envLow.hBelow === null) return { error: tl`keine Ebene unter ${s.cu[low].name}` };
  const top = { h: envUp.hAbove, er: envUp.erAbove };
  const bottom = { h: envLow.hBelow, er: envLow.erBelow };
  // trace 1 is drawn below: its own plane is the one on its side of the pair
  const [own, other] = a === low ? [bottom, top] : [top, bottom];
  const between = s.diel[up];
  return {
    topology: 'broadside',
    patch: {
      topology: 'broadside',
      t: s.cu[a].t,
      h1: own.h,
      er1: own.er,
      hs: between.h,
      ers: between.er,
      h2: other.h,
      er2: other.er,
      coreBetween: between.type === 'core',
    },
  };
}

/** neighbouring signal layer pairs between two planes [upper, lower] (each pair once) */
export function dualPairs(s: Stackup): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < s.cu.length; i++) if (!('error' in dualFromLayers(s, i, i + 1))) out.push([i, i + 1]);
  return out;
}

/**
 * Thickness tolerances (± %) of the heights a link takes from the stackup,
 * from the core and prepreg tolerances of the layer stack tab: the same
 * spans traceFromLayer and dualFromLayers measure. Empty without the tab's
 * documentation.
 */
export function linkedTolerances(s: Stackup, idx: number, idx2?: number): Partial<Record<'h1' | 'h2' | 'hs', number>> {
  const out: Partial<Record<'h1' | 'h2' | 'hs', number>> = {};
  const n = s.cu.length;
  if (!s.doc || idx < 0 || idx >= n) return out;
  const put = (k: 'h1' | 'h2' | 'hs', a: number | null, b: number) => {
    if (a === null) return;
    const v = spanTol(s, Math.min(a, b), Math.max(a, b));
    if (v !== null) out[k] = v;
  };
  const planeBelow = (l: number) => {
    for (let k = l + 1; k < n; k++) if (s.cu[k].role === 'plane') return k;
    return null;
  };
  const planeAbove = (l: number) => {
    for (let k = l - 1; k >= 0; k--) if (s.cu[k].role === 'plane') return k;
    return null;
  };
  if (idx2 !== undefined) {
    if (idx2 < 0 || idx2 >= n) return out;
    const up = Math.min(idx, idx2), low = Math.max(idx, idx2);
    const above = planeAbove(up), below = planeBelow(low);
    // trace 1 is drawn below: H1 is the span to its own plane
    if (idx === low) {
      put('h1', below, low);
      put('h2', above, up);
    } else {
      put('h1', above, up);
      put('h2', below, low);
    }
    put('hs', up, low);
    return out;
  }
  const below = planeBelow(idx), above = planeAbove(idx);
  if (below !== null && above !== null) {
    put('h1', below, idx);
    put('h2', above, idx);
  } else if (below !== null) {
    put('h1', below, idx);
    if (idx > 0) put('h2', 0, idx);
  } else if (above !== null) {
    put('h1', above, idx);
    if (idx < n - 1) put('h2', n - 1, idx);
  }
  return out;
}
