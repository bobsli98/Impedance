import { describe, test, expect } from 'vitest';
import { compute } from '../src/core/compute';
import { estimate } from '../src/core/analytic';
import { DEFAULT_PARAMS, topologyDefaults } from '../src/app/defaults';
import type { Params, Topology } from '../src/core/types';

const topos: Topology[] = ['microstrip', 'embedded', 'stripline', 'broadside'];

test('all topologies solve', () => {
  for (const topo of topos) for (const diff of [false, true]) for (const variant of ['plain', 'etch', 'upper', 'angle', 'nomask', 'asym', 'thin']) {
    if (topo === 'broadside' && !diff) continue;
    const p: Params = { ...DEFAULT_PARAMS, topology: topo, diff, ...topologyDefaults(topo, diff) };
    if (variant === 'plain') { p.etchMode = 'delta'; p.etchDelta = 0; }
    if (variant === 'upper') { p.traceOn = 'upper'; p.coreBetween = false; }
    if (variant === 'angle') { p.etchMode = 'angle'; p.etchAngle = 55; p.widthRef = 'mid'; }
    if (variant === 'nomask') p.mask = false;
    if (variant === 'asym') { p.symmetric = false; p.h2 = 0.35; p.er2 = 3.6; p.offset = 0.1; }
    if (variant === 'thin') { p.t = 0; }
    const r = compute(p, [2, 3], true);
    const z = r.best.nCond === 2 ? r.best.zdiff! : r.best.z0;
    const est = estimate(p);
    const ez = est[0] ? (r.best.nCond === 2 ? est[0].zdiff : est[0].z0) : undefined;
    console.log(`${topo.padEnd(10)} ${diff ? 'diff' : 'se  '} ${variant.padEnd(6)} Z=${z.toFixed(3)} (formula ${ez?.toFixed(2)}) eeff=${r.best.eeff.toFixed(3)} relErr=${(r.relErr * 100).toFixed(4)}% nodes=${r.fine.nodes} ${r.ms.toFixed(0)}ms`);
    expect(z).toBeGreaterThan(5);
    expect(z).toBeLessThan(400);
  }
}, 120000);

describe('invalid geometries say why', () => {
  test('a trace etched to a point, traces that touch', () => {
    const base = { ...DEFAULT_PARAMS, etchMode: 'delta' as const, widthRef: 'base' as const, t: 0.035 };
    expect(() => compute({ ...base, topology: 'stripline', diff: false, w: 0.02, etchDelta: 0.0098 }, [1, 2])).toThrow(/fast dreieckig/);
    // overlapping traces would mesh as one merged conductor: refuse them outright
    for (const s of [0, -0.01, -0.05])
      expect(() => compute({ ...base, topology: 'microstrip', diff: true, w: 0.2, s, etchDelta: 0 }, [1, 2])).toThrow(/überlappen/);
    // a hair's breadth apart is still a valid (if extreme) pair
    expect(compute({ ...base, topology: 'microstrip', diff: true, w: 0.2, s: 0.001, etchDelta: 0 }, [1, 2]).best.z0).toBeGreaterThan(0);
  });
});
