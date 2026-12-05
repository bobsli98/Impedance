// Maps one signal layer of the shared stackup onto the trace tool's
// cross-section: the nearest planes become the references, the dielectrics in
// between become H₁/H₂ with their thickness-weighted εr.

import type { Params, Topology } from '../core/types';
import { spanDiel, traceEnvironment, type Stackup } from './stackup';

export interface LayerMapping {
  topology: Topology;
  patch: Partial<Params>;
}

export type LayerMappingResult = LayerMapping | { error: string };

/**
 * Cross-section parameters for a trace on copper layer `layer`.
 * A layer with a plane on both sides is a stripline; with a plane on one side
 * only it is a microstrip (outer layer) or an embedded microstrip (inner layer,
 * covered up to the board surface). A layer whose reference plane lies above
 * is mirrored: the trace tool always draws the reference below.
 */
export function traceFromLayer(s: Stackup, layer: number, cur: Pick<Params, 'topology' | 'diff'>): LayerMappingResult {
  const n = s.cu.length;
  if (layer < 0 || layer >= n) return { error: 'Lage nicht vorhanden' };
  const env = traceEnvironment(s, layer);
  const t = s.cu[layer].t;
  // a pair keeps being a pair; broadside needs two layers and becomes edge-coupled
  const diff = cur.topology === 'broadside' ? true : cur.diff;
  // the side the trace was etched on: a core next to it (cores carry the copper)
  const coreBelow = layer < n - 1 && s.diel[layer].type === 'core';
  const coreAbove = layer > 0 && s.diel[layer - 1].type === 'core';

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
  if (h1 === null) return { error: 'keine Bezugsebene' };
  const er1 = refBelow ? env.erBelow : env.erAbove;
  const surface = refBelow ? layer === 0 : layer === n - 1;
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
