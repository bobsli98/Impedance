// Via model: 2D slices → equivalent radii → axisymmetric field solution per
// mode on two mesh levels → transmission-line slices along z.

import type { Stackup } from '../suite/stackup';
import { buildViaGeom, holeRadius, padAt, type ViaGeom, type Band } from './geometry';
import { solveRZ, type ModeRadii, type RZSolution } from './rz';
import { solveBem } from './bem';
import { equivalentRadii, checkLayout, sampleSlice, sliceBodies, topExtent } from './slices';
import type { ViaParams, ViaResult, ModeLine, Slice, SliceField } from './types';

const MU0 = 4e-7 * Math.PI;

interface SliceDef {
  z0: number;
  z1: number;
  band: Band;
  part: Slice['part'];
}

/** Slices along the barrel: every band boundary, both ports and a few cuts per dielectric. */
export function sliceDefs(g: ViaGeom): SliceDef[] {
  const cuts = new Set<number>([g.z0, g.z1, g.upper.z, g.lower.z]);
  for (const b of g.bands) {
    for (const z of [b.z0, b.z1]) if (z > g.z0 && z < g.z1) cuts.add(z);
    if (b.kind === 'diel') {
      const lo = Math.max(b.z0, g.z0), hi = Math.min(b.z1, g.z1);
      if (hi > lo) {
        const n = Math.max(1, Math.min(8, Math.ceil((hi - lo) / 0.04)));
        for (let k = 1; k < n; k++) cuts.add(lo + ((hi - lo) * k) / n);
      }
    }
  }
  const zs = [...cuts].filter((z) => z >= g.z0 - 1e-12 && z <= g.z1 + 1e-12).sort((x, y) => x - y);
  const out: SliceDef[] = [];
  for (let i = 0; i + 1 < zs.length; i++) {
    const z0 = zs[i], z1 = zs[i + 1];
    if (z1 - z0 < 1e-9) continue;
    const zm = (z0 + z1) / 2;
    const band = g.bands.find((b) => zm >= b.z0 && zm <= b.z1) ?? g.bands[g.bands.length - 1];
    const part: Slice['part'] = z1 <= g.upper.z + 1e-12 ? 'top' : z0 >= g.lower.z - 1e-12 ? 'bot' : 'path';
    out.push({ z0, z1, band, part });
  }
  return out;
}

/** Distribute the row charges of a solution onto the slices. */
function sliceCharges(defs: SliceDef[], s: RZSolution): number[] {
  const C = new Array(defs.length).fill(0);
  const eps = 1e-10;
  for (let k = 0; k < s.zRows.length; k++) {
    const q = s.qRows[k];
    if (q === 0) continue;
    const z = s.zRows[k];
    const hit: number[] = [];
    for (let i = 0; i < defs.length; i++) if (z >= defs[i].z0 - eps && z <= defs[i].z1 + eps) hit.push(i);
    if (!hit.length) {
      // outside the barrel (cannot happen for a valid model): nearest slice
      let best = 0, bd = Infinity;
      defs.forEach((d, i) => {
        const dd = Math.min(Math.abs(z - d.z0), Math.abs(z - d.z1));
        if (dd < bd) (bd = dd), (best = i);
      });
      hit.push(best);
    }
    for (const i of hit) C[i] += q / hit.length;
  }
  return C;
}

/** Loop inductance of a slice: H = I/2πr from the inner conductor to the nearest return. */
function sliceL(g: ViaGeom, d: SliceDef, m: ModeRadii): number {
  const b = d.band;
  const rin = b.kind === 'cu' && padAt(g, b.idx) ? g.rPad : g.a;
  const rout = b.plane ? (b.drilled ? holeRadius(g, b, m.rAp) : rin) : m.R;
  return (MU0 / (2 * Math.PI)) * Math.log(Math.max(rout, rin) / rin) * (d.z1 - d.z0) * 1e-3;
}

function modeLine(g: ViaGeom, defs: SliceDef[], Cs: number[], m: ModeRadii, Ctotal: number): ModeLine {
  const slices: Slice[] = defs.map((d, i) => ({ z0: d.z0, z1: d.z1, C: Cs[i], L: sliceL(g, d, m), tand: d.band.tand, part: d.part }));
  let Lpath = 0, Cpath = 0, Lstub = 0, Cstub = 0, tpath = 0, tTop = 0, tBot = 0;
  for (const s of slices) {
    const t = Math.sqrt(Math.max(0, s.L * s.C));
    if (s.part === 'path') {
      Lpath += s.L;
      Cpath += s.C;
      tpath += t;
    } else {
      Lstub += s.L;
      Cstub += s.C;
      if (s.part === 'top') tTop += t;
      else tBot += t;
    }
  }
  return { slices, Lpath, Cpath, Lstub, Cstub, tpath, tstubTop: tTop, tstubBot: tBot, zpath: Math.sqrt(Lpath / Cpath), Ctotal, Rshell: m.R, rAp: m.rAp };
}

export interface ViaComputeOptions {
  wantField?: boolean;
}

export function computeVia(stack: Stackup, p: ViaParams, levels: number[], opts: ViaComputeOptions = {}): ViaResult {
  const t0 = performance.now();
  const g = buildViaGeom(stack, p);
  const warnings = [...g.warnings, ...checkLayout(p, g)];
  const eq = equivalentRadii(p, g, !!opts.wantField);
  const defs = sliceDefs(g);
  const cuts = [...new Set(defs.flatMap((d) => [d.z0, d.z1]))];
  const finest = Math.max(...levels);
  const modes: ModeRadii[] = eq.even ? [eq.odd, eq.even] : [eq.odd];
  let field: ViaResult['field'] | undefined;
  const lines: ModeLine[] = [];
  const zCoarseFine: number[][] = [];
  for (let mi = 0; mi < modes.length; mi++) {
    const m = modes[mi];
    const sols = levels.map((lev) => solveRZ(g, m, lev, !!opts.wantField && mi === 0 && lev === finest, cuts));
    const perLevel = sols.map((s) => sliceCharges(defs, s));
    let Cs: number[], Ct: number;
    if (levels.length === 2) {
      const ratio = Math.pow(2, Math.abs(levels[1] - levels[0]));
      const [c, f] = levels[0] < levels[1] ? [perLevel[0], perLevel[1]] : [perLevel[1], perLevel[0]];
      Cs = f.map((v, i) => v + (v - c[i]) / (ratio - 1));
      const [sc, sf] = levels[0] < levels[1] ? [sols[0], sols[1]] : [sols[1], sols[0]];
      Ct = sf.C + (sf.C - sc.C) / (ratio - 1);
      zCoarseFine.push([modeLine(g, defs, c, m, sc.C).zpath, modeLine(g, defs, f, m, sf.C).zpath]);
    } else {
      Cs = perLevel[0];
      Ct = sols[0].C;
    }
    lines.push(modeLine(g, defs, Cs, m, Ct));
    const fs = sols.find((s) => s.field);
    if (fs?.field) field = { rz: fs.field };
  }
  if (field && opts.wantField) {
    const bodies = sliceBodies(p, g);
    const top: SliceField[] = [];
    if (eq.gapSol) top.push(sampleSlice(eq.gapSol, 0, bodies.gap, false, 'Zwischen den Ebenen', topExtent(p)));
    if (eq.planeSol) top.push(sampleSlice(eq.planeSol, 0, bodies.plane, true, 'In einer Ebene (Antipad)', topExtent(p)));
    else {
      // single round via: the plane slice is a coax; sample it for the picture
      const ps = solveBem(bodies.plane, [[1]]);
      top.push(sampleSlice(ps, 0, bodies.plane, true, 'In einer Ebene (Antipad)', topExtent(p)));
    }
    field.top = top;
  }

  const odd = lines[0], even = lines[1];
  const diff = p.diff;
  const zvia = diff ? 2 * odd.zpath : odd.zpath;
  const tStub = Math.max(odd.tstubTop, odd.tstubBot);
  const stubLen = Math.max(g.stubTop, g.stubBot);
  let relErr = NaN;
  if (zCoarseFine.length) {
    const zf = zCoarseFine[0][1];
    relErr = Math.abs(odd.zpath - zf) / odd.zpath;
  }
  return {
    diff,
    odd,
    even,
    zvia,
    zcm: even ? even.zpath / 2 : undefined,
    L: diff ? 2 * odd.Lpath : odd.Lpath,
    C: diff ? odd.Cpath / 2 : odd.Cpath,
    delay: odd.tpath,
    fStub: tStub > 0 ? 1 / (4 * tStub) / 1e9 : Infinity,
    stubLen,
    relErr,
    levels,
    slices2d: { gapR: modes.map((m) => m.R), planeR: modes.map((m) => m.rAp) },
    field,
    warnings,
    ms: performance.now() - t0,
  };
}
