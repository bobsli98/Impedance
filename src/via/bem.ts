// 2D boundary element solver for horizontal slices through a via field:
// round barrels, return vias and antipad outlines (circles or stadiums) in a
// homogeneous medium. Unknown is a piecewise-constant surface charge on curved
// panels; the potential is the single-layer potential
//   φ(x) = -1/(2π) ∫ σ(y) ln|x − y| ds + φ∞      (ε0 = 1)
// collocated at the panel midpoints. The total charge is zero (every field
// line ends on one of the conductors), which also fixes φ∞. The same form
// covers the open slice between the planes (exterior of all circles) and the
// slice through a plane (interior of the antipad holes).

export type Curve =
  | { kind: 'circle'; cx: number; cy: number; r: number }
  /** stadium: two semicircles of radius r around (cx ± hl, cy), joined by straight lines */
  | { kind: 'stadium'; cx: number; cy: number; hl: number; r: number };

export interface Body {
  curve: Curve;
  /** conductor index: 0 = ground, 1.. = signal */
  cond: number;
  /** number of panels */
  n: number;
}

interface Panel {
  /** arc: centre + radius + angles; line: endpoints */
  arc: boolean;
  cx: number;
  cy: number;
  r: number;
  t0: number;
  t1: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  len: number;
  /** collocation point */
  mx: number;
  my: number;
  cond: number;
}

function arcPanels(cx: number, cy: number, r: number, t0: number, t1: number, n: number, cond: number, out: Panel[]): void {
  for (let k = 0; k < n; k++) {
    const a = t0 + ((t1 - t0) * k) / n, b = t0 + ((t1 - t0) * (k + 1)) / n;
    const m = (a + b) / 2;
    out.push({
      arc: true, cx, cy, r, t0: a, t1: b,
      x0: cx + r * Math.cos(a), y0: cy + r * Math.sin(a), x1: cx + r * Math.cos(b), y1: cy + r * Math.sin(b),
      len: r * Math.abs(b - a), mx: cx + r * Math.cos(m), my: cy + r * Math.sin(m), cond,
    });
  }
}

function linePanels(x0: number, y0: number, x1: number, y1: number, n: number, cond: number, out: Panel[]): void {
  for (let k = 0; k < n; k++) {
    const a = k / n, b = (k + 1) / n;
    const ax = x0 + (x1 - x0) * a, ay = y0 + (y1 - y0) * a, bx = x0 + (x1 - x0) * b, by = y0 + (y1 - y0) * b;
    out.push({ arc: false, cx: 0, cy: 0, r: 0, t0: 0, t1: 0, x0: ax, y0: ay, x1: bx, y1: by, len: Math.hypot(bx - ax, by - ay), mx: (ax + bx) / 2, my: (ay + by) / 2, cond });
  }
}

function panelize(bodies: Body[]): Panel[] {
  const out: Panel[] = [];
  for (const b of bodies) {
    const c = b.curve;
    if (c.kind === 'circle') arcPanels(c.cx, c.cy, c.r, 0, 2 * Math.PI, b.n, b.cond, out);
    else {
      const P = 4 * c.hl + 2 * Math.PI * c.r;
      const nArc = Math.max(4, Math.round((b.n * Math.PI * c.r) / P));
      const nLin = Math.max(1, Math.round((b.n * 2 * c.hl) / P));
      arcPanels(c.cx + c.hl, c.cy, c.r, -Math.PI / 2, Math.PI / 2, nArc, b.cond, out);
      linePanels(c.cx + c.hl, c.cy + c.r, c.cx - c.hl, c.cy + c.r, nLin, b.cond, out);
      arcPanels(c.cx - c.hl, c.cy, c.r, Math.PI / 2, (3 * Math.PI) / 2, nArc, b.cond, out);
      linePanels(c.cx - c.hl, c.cy - c.r, c.cx + c.hl, c.cy - c.r, nLin, b.cond, out);
    }
  }
  return out;
}

// Gauss–Legendre nodes/weights on [0,1]
function gauss(n: number): { x: number[]; w: number[] } {
  const T: Record<number, [number[], number[]]> = {
    4: [
      [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526],
      [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538],
    ],
    8: [
      [-0.9602898564975363, -0.7966664774136267, -0.5255324099163290, -0.1834346424956498, 0.1834346424956498, 0.5255324099163290, 0.7966664774136267, 0.9602898564975363],
      [0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.3626837833783620, 0.3626837833783620, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763],
    ],
  };
  const [x, w] = T[n];
  return { x: x.map((v) => (v + 1) / 2), w: w.map((v) => v / 2) };
}
const G4 = gauss(4), G8 = gauss(8);

function pointAt(p: Panel, s: number): [number, number] {
  if (p.arc) {
    const t = p.t0 + (p.t1 - p.t0) * s;
    return [p.cx + p.r * Math.cos(t), p.cy + p.r * Math.sin(t)];
  }
  return [p.x0 + (p.x1 - p.x0) * s, p.y0 + (p.y1 - p.y0) * s];
}

/** ∫ over panel of ln|x − y| ds for a point x not on the panel. */
function logIntegral(p: Panel, x: number, y: number): number {
  const d = Math.hypot(p.mx - x, p.my - y);
  const near = d < 3 * p.len;
  const sub = near ? 6 : 1;
  const G = near ? G8 : G4;
  let s = 0;
  for (let k = 0; k < sub; k++) {
    for (let q = 0; q < G.x.length; q++) {
      const [px, py] = pointAt(p, (k + G.x[q]) / sub);
      s += G.w[q] * Math.log(Math.hypot(px - x, py - y));
    }
  }
  return (s * p.len) / sub;
}

/** Self term: the collocation point is the panel midpoint. ln s is integrated analytically. */
function selfIntegral(p: Panel): number {
  const h = p.len / 2;
  let s = 2 * h * (Math.log(h) - 1);
  if (p.arc) {
    // smooth remainder ln(|chord|/arc), the same on both halves
    let r = 0;
    for (let q = 0; q < G8.x.length; q++) {
      const arc = h * G8.x[q];
      r += G8.w[q] * Math.log((2 * p.r * Math.sin(arc / (2 * p.r))) / arc);
    }
    s += 2 * h * r;
  }
  return s;
}

/** Dense LU with partial pivoting; solves for several right-hand sides. */
function luSolve(A: Float64Array, n: number, rhs: Float64Array[]): Float64Array[] {
  const piv = new Int32Array(n);
  for (let k = 0; k < n; k++) {
    let p = k, mx = Math.abs(A[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(A[i * n + k]);
      if (v > mx) (mx = v), (p = i);
    }
    piv[k] = p;
    if (p !== k) {
      for (let j = 0; j < n; j++) {
        const t = A[k * n + j];
        A[k * n + j] = A[p * n + j];
        A[p * n + j] = t;
      }
    }
    const akk = A[k * n + k];
    if (akk === 0) throw new Error('Randelementsystem singulär');
    for (let i = k + 1; i < n; i++) {
      const f = (A[i * n + k] /= akk);
      if (f === 0) continue;
      const ri = i * n, rk = k * n;
      for (let j = k + 1; j < n; j++) A[ri + j] -= f * A[rk + j];
    }
  }
  return rhs.map((b0) => {
    const b = Float64Array.from(b0);
    // rows were swapped completely (multipliers included): permute first, then substitute
    for (let k = 0; k < n; k++) {
      const p = piv[k];
      if (p !== k) {
        const t = b[k];
        b[k] = b[p];
        b[p] = t;
      }
    }
    for (let k = 0; k < n; k++) {
      const bk = b[k];
      if (bk !== 0) for (let i = k + 1; i < n; i++) b[i] -= A[i * n + k] * bk;
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i];
      for (let j = i + 1; j < n; j++) s -= A[i * n + j] * b[j];
      b[i] = s / A[i * n + i];
    }
    return b;
  });
}

export interface BemSolution {
  panels: Panel[];
  /** per excitation: panel charge densities and φ∞ */
  sigma: Float64Array[];
  phiInf: number[];
  /** per excitation: total charge on each signal conductor (index cond-1), in units of ε0 */
  Q: number[][];
}

/**
 * Solve for the given excitations (volts[e][c-1] = potential of signal
 * conductor c; ground is 0 V).
 */
export function solveBem(bodies: Body[], volts: number[][]): BemSolution {
  const P = panelize(bodies);
  const N = P.length;
  const M = N + 1;
  const A = new Float64Array(M * M);
  const f = -1 / (2 * Math.PI);
  for (let i = 0; i < N; i++) {
    const pi = P[i];
    for (let j = 0; j < N; j++) A[i * M + j] = f * (i === j ? selfIntegral(P[j]) : logIntegral(P[j], pi.mx, pi.my));
    A[i * M + N] = 1;
  }
  for (let j = 0; j < N; j++) A[N * M + j] = P[j].len;
  const nSig = Math.max(0, ...bodies.map((b) => b.cond));
  const rhs = volts.map((v) => {
    const b = new Float64Array(M);
    for (let i = 0; i < N; i++) b[i] = P[i].cond > 0 ? v[P[i].cond - 1] ?? 0 : 0;
    return b;
  });
  const xs = luSolve(A, M, rhs);
  const sigma = xs.map((x) => x.subarray(0, N));
  const Q = sigma.map((s) => {
    const q = new Array(nSig).fill(0);
    for (let j = 0; j < N; j++) if (P[j].cond > 0) q[P[j].cond - 1] += s[j] * P[j].len;
    return q;
  });
  return { panels: P, sigma, phiInf: xs.map((x) => x[N]), Q };
}

/** Potential and |E| at a point (midpoint rule; fine away from the boundary). */
export function evalField(sol: BemSolution, e: number, x: number, y: number): { phi: number; ex: number; ey: number } {
  const s = sol.sigma[e];
  let phi = 0, ex = 0, ey = 0;
  const P = sol.panels;
  for (let j = 0; j < P.length; j++) {
    const p = P[j];
    const dx = x - p.mx, dy = y - p.my;
    const r2 = dx * dx + dy * dy + 1e-30;
    const q = s[j] * p.len;
    phi += q * Math.log(r2);
    ex += (q * dx) / r2;
    ey += (q * dy) / r2;
  }
  const k = 1 / (2 * Math.PI);
  return { phi: -0.5 * k * phi + sol.phiInf[e], ex: k * ex, ey: k * ey };
}
