import type { Structure, SolveResult, FieldData } from './types';
import { buildMesh, type Mesh, type MeshOptions } from './mesh';
import { assemble, dirichletMatrix, factorIC, solvePotential, energyProduct, triNodes, matvec } from './fem';
import { tl } from '../i18n';

export const EPS0 = 8.8541878128e-12;
export const C0 = 299792458;

export interface SolveOutput {
  result: SolveResult;
  field?: FieldData;
}

/** sqrt of a 2x2 matrix with positive real eigenvalues (row-major). */
function sqrt2(M: number[]): number[] {
  const [a, b, c, d] = M;
  const det = a * d - b * c;
  const s = Math.sqrt(Math.max(det, 0));
  const tr = a + d;
  const t = Math.sqrt(tr + 2 * s);
  return [(a + s) / t, b / t, c / t, (d + s) / t];
}
function inv2(M: number[]): number[] {
  const [a, b, c, d] = M;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det];
}
function mul2(A: number[], B: number[]): number[] {
  return [A[0] * B[0] + A[1] * B[2], A[0] * B[1] + A[1] * B[3], A[2] * B[0] + A[3] * B[2], A[2] * B[1] + A[3] * B[3]];
}

/**
 * Modal effective permittivities: eigenvalues of c0^2 L C = Cv^-1 C. The mode
 * whose voltage eigenvector has opposite signs on the two lines is the odd
 * (differential-like) one. For symmetric pairs this reduces to the classic
 * odd/even capacitance ratios; for asymmetric pairs it is the exact c/pi-mode
 * value instead of an approximation.
 */
export function modalEeff(C: number[], Cv: number[]): { eOdd: number; eEven: number } {
  const M = mul2(inv2(Cv), C);
  const tr = M[0] + M[3];
  const det = M[0] * M[3] - M[1] * M[2];
  const disc = Math.max(0, (tr * tr) / 4 - det);
  const r = Math.sqrt(disc);
  const l1 = tr / 2 + r, l2 = tr / 2 - r;
  if (r < 1e-12 * tr) return { eOdd: tr / 2, eEven: tr / 2 };
  // eigenvector of l1: (M01, l1 - M00), or (l1 - M11, M10) if M01 vanishes
  const v = Math.abs(M[1]) > Math.abs(M[2]) ? [M[1], l1 - M[0]] : [l1 - M[3], M[2]];
  const l1IsOdd = v[0] * v[1] < 0;
  return l1IsOdd ? { eOdd: l1, eEven: l2 } : { eOdd: l2, eEven: l1 };
}

/** Derive line parameters from capacitance matrices (F/m). */
export function lineParams(nC: number, C: number[], Cv: number[]): Omit<SolveResult, 'nodes' | 'iterations' | 'ms'> {
  if (nC === 1) {
    const c = C[0], c0 = Cv[0];
    const L = 1 / (C0 * C0 * c0);
    return {
      nCond: 1,
      C,
      C0: Cv,
      L: [L],
      z0: 1 / (C0 * Math.sqrt(c * c0)),
      eeff: c / c0,
    };
  }
  const L = inv2(Cv).map((v) => v / (C0 * C0));
  // characteristic impedance matrix Zc = S^-1 L with S = sqrt(L C)
  const S = sqrt2(mul2(L, C));
  const Zc = mul2(inv2(S), L);
  const zdiff = Zc[0] + Zc[3] - Zc[1] - Zc[2];
  const zcomm = (Zc[0] + Zc[3] + Zc[1] + Zc[2]) / 4;
  const { eOdd, eEven } = modalEeff(C, Cv);
  // self term of the characteristic impedance matrix of line 1
  const z0 = Zc[0];
  return {
    nCond: 2,
    C,
    C0: Cv,
    L,
    z0,
    eeff: C[0] / Cv[0],
    zdiff,
    zcomm,
    zodd: zdiff / 2,
    zeven: zcomm * 2,
    eeffOdd: eOdd,
    eeffEven: eEven,
    Zc,
  };
}

export function hasDielectricContrast(st: Structure): boolean {
  const ers = new Set<number>(st.layers.map((l) => l.er));
  if (st.mask) ers.add(st.mask.er);
  if (st.topGround === null) ers.add(1);
  // gaps between layers are air
  const sorted = [...st.layers].sort((x, y) => x.y0 - y.y0);
  for (let i = 0; i + 1 < sorted.length; i++) if (sorted[i + 1].y0 > sorted[i].y1 + 1e-12) ers.add(1);
  return ers.size > 1;
}

export interface FieldPart {
  xy: Float32Array;
  tri: Uint32Array;
  erTri: Float32Array;
  /** 1 for triangles inside a conductor */
  inside: Uint8Array;
  u: Float32Array;
  /** ∂φ/∂z per node (V/mm), for a cut through a 3D solution */
  uz?: Float32Array;
  bounds: FieldData['bounds'];
}

export interface TaskSpec {
  level: number;
  vacuum: boolean;
  cond: number;
  field: boolean;
}

export interface TaskResult {
  spec: TaskSpec;
  /** column `cond` of the Maxwell capacitance matrix (F/m) */
  col: number[];
  nodes: number;
  iterations: number;
  ms: number;
  field?: FieldPart;
}

interface CacheEntry {
  key: string;
  mesh: Mesh;
  K: Float64Array;
  A: Float64Array;
  P: ReturnType<typeof factorIC>;
}
const cache: CacheEntry[] = [];
const meshCache: { key: string; mesh: Mesh }[] = [];

function prepared(st: Structure, mo: MeshOptions, vacuum: boolean): CacheEntry {
  const mkey = JSON.stringify(st) + '|' + JSON.stringify(mo);
  const key = mkey + '|' + vacuum;
  const hit = cache.find((c) => c.key === key);
  if (hit) return hit;
  let mesh = meshCache.find((m) => m.key === mkey)?.mesh;
  if (!mesh) {
    mesh = buildMesh(st, mo);
    meshCache.unshift({ key: mkey, mesh });
    if (meshCache.length > 3) meshCache.pop();
  }
  const K = assemble(mesh, vacuum);
  const A = dirichletMatrix(K, mesh);
  const P = factorIC(A, mesh.nx, mesh.ny);
  const e = { key, mesh, K, A, P };
  cache.unshift(e);
  if (cache.length > 3) cache.pop();
  return e;
}

/** Solve one excitation (conductor `cond` at 1 V) on one mesh level and medium. */
export function runTask(st: Structure, spec: TaskSpec, mo: Omit<MeshOptions, 'level'> = {}, tol = 1e-9): TaskResult {
  const t0 = performance.now();
  const { mesh, K, A, P } = prepared(st, { ...mo, level: spec.level }, spec.vacuum);
  const nC = st.nCond;
  const volts = new Array(nC + 1).fill(0);
  volts[spec.cond] = 1;
  const r = solvePotential(A, K, P, mesh, volts, undefined, tol);
  // charges on the conductors: C[a][cond] = sum over nodes of conductor a of (K u)
  const N = mesh.nx * mesh.ny;
  const Ku = new Float64Array(N);
  matvec(K, mesh.nx, mesh.ny, r.x, Ku);
  const col = new Array(nC).fill(0);
  for (let n = 0; n < N; n++) {
    const f = mesh.fixed[n];
    if (f > 0) col[f - 1] += Ku[n];
  }
  // the self term is evaluated variationally (energy), the most accurate form
  col[spec.cond - 1] = energyProduct(K, mesh, r.x, r.x);
  for (let a = 0; a < nC; a++) col[a] *= EPS0;
  const out: TaskResult = { spec, col, nodes: N, iterations: r.iterations, ms: performance.now() - t0 };
  if (spec.field) out.field = fieldPart(mesh, r.x);
  return out;
}

export function planTasks(st: Structure, levels: number[], wantField: boolean): TaskSpec[] {
  const media = hasDielectricContrast(st) ? [false, true] : [false];
  const finest = Math.max(...levels);
  const tasks: TaskSpec[] = [];
  // largest first for better load balancing
  for (const level of [...levels].sort((a, b) => b - a))
    for (const vacuum of media)
      for (let c = 1; c <= st.nCond; c++) tasks.push({ level, vacuum, cond: c, field: wantField && level === finest && !vacuum });
  return tasks;
}

/** Capacitance matrices of one level from task results. */
export function levelMatrices(st: Structure, level: number, results: TaskResult[]): { C: number[]; Cv: number[]; nodes: number; iterations: number } {
  const nC = st.nCond;
  const C = new Array(nC * nC).fill(0);
  const Cv = new Array(nC * nC).fill(0);
  let haveVac = false, nodes = 0, iterations = 0;
  for (const r of results) {
    if (r.spec.level !== level) continue;
    const M = r.spec.vacuum ? Cv : C;
    if (r.spec.vacuum) haveVac = true;
    for (let a = 0; a < nC; a++) M[a * nC + (r.spec.cond - 1)] = r.col[a];
    nodes = r.nodes;
    iterations += r.iterations;
  }
  if (!haveVac) {
    const er = st.layers[0]?.er ?? 1;
    for (let i = 0; i < C.length; i++) Cv[i] = C[i] / er;
  }
  // the matrices are symmetric; the two charge sums of a coupling term differ by the mesh error only
  for (let a = 0; a < nC; a++)
    for (let b = a + 1; b < nC; b++) {
      C[a * nC + b] = C[b * nC + a] = (C[a * nC + b] + C[b * nC + a]) / 2;
      Cv[a * nC + b] = Cv[b * nC + a] = (Cv[a * nC + b] + Cv[b * nC + a]) / 2;
    }
  return { C, Cv, nodes, iterations };
}

function fieldPart(mesh: Mesh, u: Float64Array): FieldPart {
  const { nx, ny } = mesh;
  const N = nx * ny;
  const xy = new Float32Array(N * 2);
  for (let n = 0; n < N; n++) {
    xy[2 * n] = mesh.x[n];
    xy[2 * n + 1] = mesh.y[n];
  }
  const nq = (nx - 1) * (ny - 1);
  const tri = new Uint32Array(nq * 6);
  const erTri = new Float32Array(nq * 2);
  const inside = new Uint8Array(nq * 2);
  for (let q = 0; q < nq; q++) {
    for (let w = 0; w < 2; w++) {
      const t = triNodes(mesh, q, w as 0 | 1);
      tri.set(t, q * 6 + w * 3);
      erTri[2 * q + w] = mesh.er[2 * q + w];
      const f = mesh.fixed;
      inside[2 * q + w] = f[t[0]] > 0 && f[t[0]] === f[t[1]] && f[t[1]] === f[t[2]] ? 1 : 0;
    }
  }
  return { xy, tri, erTri, inside, u: Float32Array.from(u), bounds: mesh.bounds };
}

/** Build display data (modes, |E|) from the per-conductor potentials of the finest level. */
export function buildFieldData(parts: FieldPart[], nC: number): FieldData {
  return buildFieldModes(parts, fieldModes(nC));
}

/** the excitations shown: the signal, or for a pair differential (+0.5 V / -0.5 V), common mode and one conductor */
export function fieldModes(nC: number): { name: string; w: number[] }[] {
  if (nC === 1) return [{ name: 'Signal', w: [1] }];
  return [
    { name: tl('Differenziell (odd)'), w: [0.5, -0.5] },
    { name: tl('Gleichtakt (even)'), w: [0.5, 0.5] },
    { name: tl('Nur Leiter 1'), w: [1, 0] },
  ];
}

/**
 * Display data for excitations given as conductor voltages: each mode is the
 * superposition Σ w_c·u_c of the per-conductor solutions (conductor c at 1 V,
 * all others at 0 V).
 */
export function buildFieldModes(parts: FieldPart[], spec: { name: string; w: number[] }[]): FieldData {
  const base = parts[0];
  const { xy, tri, inside } = base;
  const N = xy.length / 2;
  const nt = tri.length / 3;
  const sum = (key: 'u' | 'uz', w: number[]): Float32Array => {
    const u = new Float32Array(N);
    w.forEach((wc, c) => {
      if (!wc) return;
      const uc = parts[c][key]!;
      for (let n = 0; n < N; n++) u[n] += wc * uc[n];
    });
    return u;
  };
  const hasZ = !!base.uz;
  const modes: { name: string; u: Float32Array; uz?: Float32Array }[] = spec.map((m) => {
    if (m.w.length === 1 || m.w.every((w, c) => w === (c === 0 ? 1 : 0))) return { name: m.name, u: parts[0].u, uz: parts[0].uz };
    return { name: m.name, u: sum('u', m.w), uz: hasZ ? sum('uz', m.w) : undefined };
  });
  const ranges = spec.map((m): [number, number] => [Math.min(0, ...m.w), Math.max(0, ...m.w)]);
  // geometry factors per triangle
  const gb = new Float32Array(nt * 6);
  const ar = new Float32Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
    const x0 = xy[2 * a], y0 = xy[2 * a + 1], x1 = xy[2 * b], y1 = xy[2 * b + 1], x2 = xy[2 * c], y2 = xy[2 * c + 1];
    const b0 = y1 - y2, b1 = y2 - y0, b2 = y0 - y1;
    const c0 = x2 - x1, c1 = x0 - x2, c2 = x1 - x0;
    const A2 = x0 * b0 + x1 * b1 + x2 * b2;
    ar[t] = Math.abs(A2);
    const inv = A2 !== 0 ? 1 / A2 : 0;
    gb.set([b0 * inv, b1 * inv, b2 * inv, c0 * inv, c1 * inv, c2 * inv], t * 6);
  }
  const phi: Float32Array[] = [], emag: Float32Array[] = [], eTri: Float32Array[] = [], ezTri: Float32Array[] = [];
  for (const md of modes) {
    const u = md.u, uz = md.uz;
    const et = new Float32Array(nt * 2);
    const ez = uz ? new Float32Array(nt) : null;
    const en = new Float64Array(N), wsum = new Float64Array(N);
    for (let t = 0; t < nt; t++) {
      const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
      const o = t * 6;
      const gx = u[a] * gb[o] + u[b] * gb[o + 1] + u[c] * gb[o + 2];
      const gy = u[a] * gb[o + 3] + u[b] * gb[o + 4] + u[c] * gb[o + 5];
      et[2 * t] = -gx;
      et[2 * t + 1] = -gy;
      const gz = uz && !inside[t] ? (uz[a] + uz[b] + uz[c]) / 3 : 0;
      if (ez) ez[t] = -gz;
      if (inside[t]) continue;
      const m = Math.hypot(gx, gy, gz) * ar[t];
      en[a] += m; wsum[a] += ar[t];
      en[b] += m; wsum[b] += ar[t];
      en[c] += m; wsum[c] += ar[t];
    }
    const em = new Float32Array(N);
    for (let n = 0; n < N; n++) em[n] = wsum[n] > 0 ? en[n] / wsum[n] : 0;
    phi.push(u);
    emag.push(em);
    eTri.push(et);
    if (ez) ezTri.push(ez);
  }
  const f: FieldData = { xy, tri, phi, emag, eTri, erTri: base.erTri, modeNames: modes.map((m) => m.name), modeW: spec.map((m) => [...m.w]), ranges, bounds: base.bounds };
  if (hasZ) f.ezTri = ezTri;
  return f;
}

export interface SolveOptions extends MeshOptions {
  wantField?: boolean;
  tol?: number;
}

/** Sequential single-level solve (used by tests). */
export function solveStructure(st: Structure, opts: SolveOptions): SolveOutput {
  const t0 = performance.now();
  const { wantField, tol, level, ...mo } = opts;
  const tasks = planTasks(st, [level], !!wantField);
  const results = tasks.map((t) => runTask(st, t, mo, tol));
  const m = levelMatrices(st, level, results);
  const result: SolveResult = { ...lineParams(st.nCond, m.C, m.Cv), nodes: m.nodes, iterations: m.iterations, ms: performance.now() - t0 };
  const parts = results.filter((r) => r.field).sort((a, b) => a.spec.cond - b.spec.cond).map((r) => r.field!);
  return { result, field: parts.length ? buildFieldData(parts, st.nCond) : undefined };
}
