import type { FieldData } from './types';
import { buildFieldModes, fieldModes, type FieldPart } from './solve';
import type { HatchCellField } from './hatch';

/** Length of the cell along the line (mm). */
export const cellSpan = (f: HatchCellField): number => f.z[f.z.length - 1];

/**
 * The field picture of a hatched plane: a cut across the line through the
 * electric solution of the 3D unit cell at z (0 … Lc). The potential is
 * interpolated between the grid planes; the field along the line (Ez) is
 * interpolated between the cell layers and is zero on the mirror planes at
 * both ends of the cell. The materials are those of the cell layer the cut
 * lies in.
 */
export function hatchCut(f: HatchCellField, z: number): FieldData {
  const nx = f.x.length, ny = f.y.length, nz = f.z.length;
  const nxy = nx * ny;
  const Lc = cellSpan(f);
  z = Math.min(Lc, Math.max(0, z));
  let k = 0;
  while (k < nz - 2 && f.z[k + 1] <= z) k++;
  const dz = f.z[k + 1] - f.z[k];
  const t = Math.min(1, Math.max(0, (z - f.z[k]) / dz));
  // Ez between the centres of the cell layers, 0 on the mirror planes
  const zc = (m: number) => (f.z[m] + f.z[m + 1]) / 2;
  const zmid = zc(k);
  let ka: number, kb: number, s: number; // layer indices (-1, nz-1: the mirror planes) and the weight of kb
  if (z <= zmid) {
    ka = k - 1;
    kb = k;
    const za = k > 0 ? zc(k - 1) : 0;
    s = zmid > za ? (z - za) / (zmid - za) : 1;
  } else {
    ka = k;
    kb = k + 1;
    const zb = k + 1 < nz - 1 ? zc(k + 1) : Lc;
    s = zb > zmid ? (z - zmid) / (zb - zmid) : 0;
  }
  const xy = new Float32Array(nxy * 2);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      xy[2 * (j * nx + i)] = f.x[i];
      xy[2 * (j * nx + i) + 1] = f.y[j];
    }
  const cx = nx - 1, cy = ny - 1;
  const nt = cx * cy * 2;
  const tri = new Uint32Array(nt * 3), erTri = new Float32Array(nt), inside = new Uint8Array(nt), solidTri = new Uint8Array(nt);
  for (let j = 0; j < cy; j++)
    for (let i = 0; i < cx; i++) {
      const q = j * cx + i;
      const cell = (k * cy + j) * cx + i;
      const a = j * nx + i, b = a + 1, c = a + nx + 1, d = a + nx;
      tri.set([a, b, c, a, c, d], q * 6);
      const kd = f.kind[cell];
      for (const w of [0, 1]) {
        erTri[2 * q + w] = f.er[cell];
        inside[2 * q + w] = kd ? 1 : 0;
        solidTri[2 * q + w] = kd === 0 ? 0 : kd === 1 ? 255 : kd - 1;
      }
    }
  const bounds = { x0: f.x[0], x1: f.x[nx - 1], y0: f.y[0], y1: f.y[ny - 1] };
  const ezLayer = (uc: Float32Array, m: number, n: number) => (m < 0 || m >= nz - 1 ? 0 : (uc[(m + 1) * nxy + n] - uc[m * nxy + n]) / (f.z[m + 1] - f.z[m]));
  const parts: FieldPart[] = f.u.map((uc) => {
    const u = new Float32Array(nxy), uz = new Float32Array(nxy);
    for (let n = 0; n < nxy; n++) {
      u[n] = (1 - t) * uc[k * nxy + n] + t * uc[(k + 1) * nxy + n];
      uz[n] = (1 - s) * ezLayer(uc, ka, n) + s * ezLayer(uc, kb, n);
    }
    return { xy, tri, erTri, inside, u, uz, bounds };
  });
  const fd = buildFieldModes(parts, fieldModes(f.u.length));
  fd.solidTri = solidTri;
  fd.cutZ = z;
  return fd;
}
