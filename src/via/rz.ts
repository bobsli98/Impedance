// Axisymmetric (r–z) electrostatic field solver for a via.
//
// ∇·(ε∇φ) = 0 in cylindrical coordinates with ∂/∂φ = 0 has the weak form
// ∫ ε ∇u·∇v 2πr dr dz. For linear triangles ∇u·∇v is constant per element and
// ∫ r dA = r_centroid·A exactly, so the planar assembly with the permittivity
// scaled by 2π·r_centroid is the exact axisymmetric stiffness matrix. The axis
// needs no boundary condition (the weight vanishes there).
//
// All material and conductor boundaries are horizontal or vertical, so a
// graded tensor-product grid conforms to them exactly.

import { assemble, dirichletMatrix, factorIC, solvePotential, energyProduct, matvec, triNodes } from '../core/fem';
import { subdivide, mergeClose, levelScale, type Mesh, type Feat } from '../core/mesh';
import { EPS0 } from '../core/solve';
import { holeRadius, type ViaGeom } from './geometry';
import type { RZField } from './types';

export interface ModeRadii {
  /** radius of the coaxial return shell (equivalent of the return vias) */
  R: number;
  /** equivalent round antipad radius on the planes */
  rAp: number;
}

export interface RZSolution {
  /** z of each grid row and the charge (C at 1 V) on the signal conductor in that row */
  zRows: Float64Array;
  qRows: Float64Array;
  /** total capacitance (F), variational */
  C: number;
  nodes: number;
  iterations: number;
  field?: RZField;
}

const CELL_DIEL = 0, CELL_SIG = 1, CELL_GND = 2;

/** Cell classification at a point (cell centre). */
function classify(g: ViaGeom, m: ModeRadii, r: number, z: number): { kind: number; er: number } {
  if (z < 0 || z > g.H) return { kind: CELL_DIEL, er: 1 };
  // signal conductor: barrel and pads
  if (z >= g.z0 && z <= g.z1) {
    if (r < g.a) return { kind: CELL_SIG, er: 1 };
    if (r < g.rPad) for (const p of g.pads) if (z >= p.z0 && z <= p.z1) return { kind: CELL_SIG, er: 1 };
  }
  if (r > m.R) return { kind: CELL_GND, er: 1 };
  let band = g.bands[g.bands.length - 1];
  for (const b of g.bands)
    if (z >= b.z0 && z <= b.z1) {
      band = b;
      break;
    }
  if (band.plane) {
    const rh = band.drilled ? holeRadius(g, band, m.rAp) : 0;
    if (r > rh) return { kind: CELL_GND, er: 1 };
  }
  for (const h of g.holes) if (z >= h.z0 && z <= h.z1 && r < h.r) return { kind: CELL_DIEL, er: 1 };
  return { kind: CELL_DIEL, er: band.er };
}

function levelParams(level: number) {
  const s = levelScale(level);
  return { nRes: 4 * s, g: 1 + 0.35 / s, cf: 0.08 / s };
}

export interface RZMesh extends Mesh {
  r: Float64Array;
  z: Float64Array;
  cell: Uint8Array;
  erCell: Float32Array;
}

export function buildRZMesh(g: ViaGeom, m: ModeRadii, level: number, zExtra: number[] = []): RZMesh {
  const lp = levelParams(level);
  const R = m.R;
  const air = Math.max(0.5 * R, 0.4);
  const zA = -air, zB = g.H + air;
  // radii present in the model
  const rh = new Set<number>([m.rAp]);
  for (const b of g.bands) if (b.drilled) rh.add(holeRadius(g, b, m.rAp));
  const radii = [g.a, ...(g.pads.length ? [g.rPad] : []), ...rh, ...g.holes.map((h) => h.r)].filter((r) => r > 0 && r < R);
  // smallest gap in r and the thinnest layer drive the resolution
  const rs = mergeClose([0, ...radii, R].sort((x, y) => x - y), R * 1e-9);
  const gaps: number[] = [g.a];
  for (let i = 1; i < rs.length; i++) gaps.push(rs[i] - rs[i - 1]);
  for (const b of g.bands) gaps.push((b.z1 - b.z0) * (b.kind === 'cu' ? 2 : 1));
  const Lg = Math.min(...gaps.filter((x) => x > 1e-9));
  const hEdge = Lg / lp.nRes;
  const hCorner = hEdge * lp.cf * 4;
  const hmaxR = Math.max(R / 6, hEdge);
  const hmaxZ = Math.max(Math.min(R, g.H) / 5, hEdge);

  // ---- r grid: corners sit at the barrel, pad, antipad and back-drill radii
  const rFeats: Feat[] = [{ p: 0, h: Math.max(hEdge, g.a / 3) }, { p: R, h: hEdge * 3 }];
  for (const r of radii) rFeats.push({ p: r, h: hCorner });
  const rLines = rs;
  const rArr: number[] = [];
  for (let i = 0; i < rLines.length; i++) {
    rArr.push(rLines[i]);
    if (i + 1 < rLines.length) rArr.push(...subdivide(rLines[i], rLines[i + 1], rFeats, lp.g, hmaxR));
  }

  // ---- z grid: every interface; corners at plane faces, pad faces and barrel ends
  const zSet = new Set<number>([zA, zB, 0, g.H, g.z0, g.z1]);
  const zFeats: Feat[] = [];
  for (const b of g.bands) {
    zSet.add(b.z0);
    zSet.add(b.z1);
    const corner = b.plane || g.pads.some((p) => p.layer === b.idx && b.kind === 'cu');
    if (corner) zFeats.push({ p: b.z0, h: hCorner }, { p: b.z1, h: hCorner });
    else zFeats.push({ p: b.z0, h: hEdge * 2 }, { p: b.z1, h: hEdge * 2 });
  }
  for (const h of g.holes) {
    zSet.add(h.z0);
    zSet.add(h.z1);
  }
  // slice boundaries and ports are grid rows, so charges split cleanly between slices
  for (const z of zExtra) zSet.add(z);
  zFeats.push({ p: g.z0, h: hCorner }, { p: g.z1, h: hCorner }, { p: 0, h: hCorner }, { p: g.H, h: hCorner });
  const zLines = mergeClose([...zSet].sort((x, y) => x - y), g.H * 1e-9);
  const zArr: number[] = [];
  for (let i = 0; i < zLines.length; i++) {
    zArr.push(zLines[i]);
    if (i + 1 < zLines.length) zArr.push(...subdivide(zLines[i], zLines[i + 1], zFeats, lp.g, zLines[i] < 0 || zLines[i] >= g.H ? hmaxR : hmaxZ));
  }

  const nx = rArr.length, ny = zArr.length;
  const N = nx * ny;
  const x = new Float64Array(N), y = new Float64Array(N);
  for (let k = 0; k < ny; k++)
    for (let i = 0; i < nx; i++) {
      x[k * nx + i] = rArr[i];
      y[k * nx + i] = zArr[k];
    }
  const nq = (nx - 1) * (ny - 1);
  const diag = new Uint8Array(nq);
  const cell = new Uint8Array(nq);
  const erCell = new Float32Array(nq);
  const fixed = new Int32Array(N).fill(-1);
  const mark = (n: number, v: number) => {
    if (fixed[n] >= 0 && fixed[n] !== v) throw new Error('Signal und Masse berühren sich (Kurzschluss)');
    fixed[n] = v;
  };
  for (let k = 0; k < ny - 1; k++) {
    for (let i = 0; i < nx - 1; i++) {
      const q = k * (nx - 1) + i;
      // alternate diagonals: no preferred direction
      diag[q] = (i + k) & 1;
      const c = classify(g, m, (rArr[i] + rArr[i + 1]) / 2, (zArr[k] + zArr[k + 1]) / 2);
      cell[q] = c.kind;
      erCell[q] = c.er;
      if (c.kind !== CELL_DIEL) {
        const v = c.kind === CELL_SIG ? 1 : 0;
        const n0 = k * nx + i;
        mark(n0, v);
        mark(n0 + 1, v);
        mark(n0 + nx, v);
        mark(n0 + nx + 1, v);
      }
    }
  }
  // return shell: the outer boundary within the board
  for (let k = 0; k < ny; k++) if (zArr[k] >= -1e-12 && zArr[k] <= g.H + 1e-12) mark(k * nx + nx - 1, 0);

  // permittivity per triangle, weighted with 2π·r_centroid (axisymmetric measure)
  const er = new Float64Array(nq * 2);
  const mesh: RZMesh = {
    nx, ny, x, y, diag, er, fixed,
    bounds: { x0: 0, x1: R, y0: zA, y1: zB },
    r: Float64Array.from(rArr),
    z: Float64Array.from(zArr),
    cell,
    erCell,
  };
  for (let q = 0; q < nq; q++) {
    for (let w = 0; w < 2; w++) {
      const t = triNodes(mesh, q, w as 0 | 1);
      const rc = (x[t[0]] + x[t[1]] + x[t[2]]) / 3;
      er[2 * q + w] = erCell[q] * 2 * Math.PI * rc;
    }
  }
  return mesh;
}

export function solveRZ(g: ViaGeom, m: ModeRadii, level: number, wantField = false, zExtra: number[] = [], tol = 1e-9): RZSolution {
  const mesh = buildRZMesh(g, m, level, zExtra);
  const K = assemble(mesh, false);
  const A = dirichletMatrix(K, mesh);
  const P = factorIC(A, mesh.nx, mesh.ny);
  const sol = solvePotential(A, K, P, mesh, [0, 1], undefined, tol);
  const u = sol.x;
  const { nx, ny } = mesh;
  const N = nx * ny;
  const Ku = new Float64Array(N);
  matvec(K, nx, ny, u, Ku);
  // K is in mm (∫ r dr dz / length² → length), so C = ε0 · 1e-3 · uᵀKu
  const scale = EPS0 * 1e-3;
  const qRows = new Float64Array(ny);
  for (let k = 0; k < ny; k++) {
    let s = 0;
    for (let i = 0; i < nx; i++) {
      const n = k * nx + i;
      if (mesh.fixed[n] === 1) s += Ku[n];
    }
    qRows[k] = s * scale;
  }
  const C = energyProduct(K, mesh, u, u) * scale;
  const out: RZSolution = { zRows: mesh.z, qRows, C, nodes: N, iterations: sol.iterations };
  if (wantField) out.field = { r: mesh.r, z: mesh.z, u: Float32Array.from(u), cell: mesh.cell, er: mesh.erCell };
  return out;
}
