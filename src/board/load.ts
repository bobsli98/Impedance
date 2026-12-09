// From the text of an IPC-2581 file to what the page shows: the board read
// (ipc2581.ts), its copper layers painted into rasters (raster.ts), the nets of
// negative planes found from their vias, the pairs found by name and every
// trace followed along its references (analyze.ts). Runs in the worker; the
// tests call it directly.

import { readIpc2581 } from './ipc2581';
import { makeGrid, paintLayers, type Grid } from './raster';
import { analyze, findPairs, planeNets, planeNetsFromVias, type Runs } from './analyze';
import { findDiscontinuities, type Discontinuities } from './discont';
import type { Board, Bridge, Hole, Pin, Traces, FileStack } from './types';
import { tl } from '../i18n';

/** what the page gets: the board without its drawing list, the layers as rasters, the runs */
export interface BoardData {
  name: string;
  software: string;
  revision: string;
  units: string;
  layers: { name: string; fn: string; negative: boolean }[];
  nets: string[];
  /** nets that are planes or supplies (not analysed) */
  plane: Uint8Array;
  partner: Int32Array;
  traces: Traces;
  holes: Hole[];
  outline: Float64Array[];
  bbox: [number, number, number, number];
  stack: FileStack;
  notes: string[];
  grid: Grid;
  rasters: Uint16Array[];
  runs: Runs;
  /** pads with traces, vias with traces on several layers, branches */
  disc: Discontinuities;
  /** capacitors between two nets (by their names: C1, C_12 …), for the return current between planes */
  caps: Bridge[];
  /** the component pins of the analysed nets (empty where the file does not name them) */
  pins: Pin[];
}

/** the components named as capacitors (C followed by a digit or _) whose pins sit on exactly two nets */
export function capsOf(b: Board): Bridge[] {
  const by = new Map<string, { nets: Set<number>; x: number; y: number; n: number }>();
  for (const p of b.pins) {
    if (!/^C[\d_]/i.test(p.comp)) continue;
    let c = by.get(p.comp);
    if (!c) by.set(p.comp, (c = { nets: new Set(), x: 0, y: 0, n: 0 }));
    // (a pad drawn on several layers is one pin: the middle stays where it is)
    if (b.nets[p.net]) c.nets.add(p.net);
    c.x += p.x;
    c.y += p.y;
    c.n++;
  }
  const out: Bridge[] = [];
  for (const [name, c] of by) {
    if (c.nets.size !== 2) continue;
    const [a, n2] = [...c.nets];
    out.push({ name, x: c.x / c.n, y: c.y / c.n, a, b: n2 });
  }
  return out;
}

export function loadBoard(text: string, name: string, progress: (stage: string, f: number) => void = () => {}): BoardData {
  if (!/<IPC-2581[\s>]/.test(text.slice(0, 4000)) && !/<IPC-2581[\s>]/.test(text)) throw new Error(tl('Das ist keine IPC-2581-Datei (kein <IPC-2581>-Element gefunden).'));
  const b = readIpc2581(text, { progress: (f) => progress(tl('Datei lesen'), f) });
  if (!b.copper.length) throw new Error(tl('Die Datei enthält keine Kupferlagen.'));

  progress(tl('Kupfer rastern'), 0);
  const grid = makeGrid(b.bbox, b.copper.length);
  // a negative layer is a plane of a net the file need not name: a net of its own until its vias tell
  const synth = b.copper.map((l) => {
    if (!l.negative) return -1;
    b.nets.push(tl`${l.name} (Fläche)`);
    return b.nets.length - 1;
  });
  const rasters = paintLayers(b, grid, synth);
  const resolved = planeNetsFromVias(b, rasters, synth);

  const skip = planeNets(b);
  for (const s of synth) if (s >= 0) skip.add(resolved.get(s) ?? s);
  skip.add(0); // copper without a net
  const partner = findPairs(b.nets);
  for (const s of skip)
    if (partner[s] >= 0) {
      partner[partner[s]] = -1;
      partner[s] = -1;
    }

  progress(tl('Referenzen suchen'), 0);
  const runs = analyze(b, grid, rasters, partner, { skip, progress: (f) => progress(tl('Referenzen suchen'), f) });
  progress(tl('Pads, Vias und Abzweige'), 0);
  const disc = findDiscontinuities(b, { skip, partner, grid, rasters });

  const plane = new Uint8Array(b.nets.length);
  for (const s of skip) plane[s] = 1;
  return {
    name,
    software: b.software,
    revision: b.revision,
    units: b.units,
    layers: b.copper.map((l) => ({ name: l.name, fn: l.fn, negative: l.negative })),
    nets: b.nets,
    plane,
    partner,
    traces: b.traces,
    holes: b.holes,
    outline: b.outline,
    bbox: b.bbox,
    stack: b.stack,
    notes: b.notes,
    grid,
    rasters,
    runs,
    disc,
    caps: capsOf(b),
    pins: b.pins.filter((p) => !skip.has(p.net)),
  };
}
