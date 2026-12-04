import { test, expect } from 'vitest';
import { compute } from '../src/core/compute';
import { estimate } from '../src/core/analytic';
import { DEFAULT_PARAMS, topologyDefaults } from '../src/app/defaults';
import type { Params, Topology } from '../src/core/types';

const topos: Topology[] = ['microstrip', 'embedded', 'stripline', 'broadside'];

test('all topologies solve', () => {
  for (const topo of topos) for (const diff of [false, true]) for (const variant of ['plain', 'etch', 'invert', 'angle', 'nomask', 'asym', 'thin']) {
    if (topo === 'broadside' && !diff) continue;
    const p: Params = { ...DEFAULT_PARAMS, topology: topo, diff, ...topologyDefaults(topo, diff) };
    if (variant === 'plain') { p.etchMode = 'none'; }
    if (variant === 'invert') { p.invert = true; p.traceOn = 'upper'; p.coreBetween = false; }
    if (variant === 'angle') { p.etchMode = 'angle'; p.etchAngle = 55; p.widthRef = 'mid'; }
    if (variant === 'nomask') p.mask = false;
    if (variant === 'asym') { p.symmetric = false; p.h2 = 0.35; p.er2 = 3.6; p.equalWidths = false; p.w2 = p.w * 1.3; p.offset = 0.1; }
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
