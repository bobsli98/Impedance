// The layer stack tab works on the build-up as one list of layers from top to
// bottom (solder mask, finish, copper, prepreg, core, polyimide, adhesive …),
// as a fabricator draws it. The shared stackup of the suite is made from that
// list: the copper layers, and between two of them one dielectric for all the
// sheets there (partsEquivalent), which is what the other tools compute with.

import {
  partsEquivalent, sanitizeStackup, presetStackup, STACK_PRESETS, MASK_COLORS, dielTypeOf, DOC_DEFAULTS, isPressable, fillOf,
  type Stackup, type StackPart, type PartType, type StackDoc, type StackVia, type PressCycle, type CopperLayer, type DielLayer, type StackZone, type ExtraPart,
} from '../suite/stackup';
import { tl, dec } from '../i18n';

export type RowType = 'signal' | 'plane' | PartType;
export const ROW_TYPES: RowType[] = ['signal', 'plane', 'prepreg', 'core', 'mask', 'finish', 'polyimide', 'adhesive'];

/** one layer of the list; lengths in mm */
export interface Row {
  id: string;
  type: RowType;
  /** copper layers only */
  name: string;
  h: number;
  er: number;
  tand: number;
  material: string;
  cloth: string;
  resin: string;
  /** copper: share of copper (0…1, not set: usual value) */
  fill?: number;
  /** copper: plated on the foil (h is the foil) */
  plating?: number;
  /** the library material it came from */
  matId?: string;
  /** rigid-flex: ids of the zones that do not have this layer */
  out?: string[];
}

/** a layer as built: copper with its plating, pressed sheets with their pressed thickness (hNom: before) */
export type EffRow = Row & { hNom?: number };

/** a zone of a rigid-flex board; which layers it has the rows say (Row.out) */
export type Zone = Omit<StackZone, 'out'>;

export type TabDoc = Omit<StackDoc, 'top' | 'bot' | 'zones' | 'extra'> & { zones?: Zone[] };

export interface TabState {
  preset: string;
  rows: Row[];
  doc: TabDoc;
}

export const isCopper = (t: RowType): t is 'signal' | 'plane' => t === 'signal' || t === 'plane';
/** keeps two copper layers apart (a finish is metal) */
export const isDielectric = (t: RowType): boolean => !isCopper(t) && t !== 'finish';
export const hasWeave = (t: RowType): boolean => t === 'prepreg' || t === 'core';

export function typeLabel(t: RowType): string {
  switch (t) {
    case 'signal': return 'Signal';
    case 'plane': return tl('Ebene');
    case 'prepreg': return 'Prepreg';
    case 'core': return 'Core';
    case 'mask': return tl('Lötstopplack');
    case 'finish': return tl('Oberfläche');
    case 'polyimide': return tl('Polyimid');
    case 'adhesive': return tl('Kleber');
  }
}

/** a free id among `used` (which it is added to) */
export function freshId(used: Set<string>, prefix: string): string {
  let id: string;
  do id = prefix + Math.random().toString(36).slice(2, 7);
  while (used.has(id));
  used.add(id);
  return id;
}

export const emptyDoc = (): TabDoc => ({ name: '', vias: [], press: [], remarks: '', symmetric: false, maskColor: MASK_COLORS[0], ...DOC_DEFAULTS });

const partRow = (p: StackPart, pressed: boolean): Row => {
  const r: Row = {
    id: p.id, type: p.type, name: '', h: pressed && p.hNom !== undefined ? p.hNom : p.h, er: p.er, tand: p.tand, material: p.material ?? '', cloth: p.cloth ?? '', resin: p.resin ?? '',
  };
  if (p.matId) r.matId = p.matId;
  return r;
};
const cuRow = (c: CopperLayer): Row => {
  const r: Row = { id: c.id, type: c.role, name: c.name, h: Math.round((c.t - (c.plating ?? 0)) * 1e6) / 1e6, er: 1, tand: 0, material: c.material ?? '', cloth: '', resin: '' };
  if (c.plating) r.plating = c.plating;
  if (c.fill !== undefined) r.fill = c.fill;
  return r;
};

/** the list of a stackup; a dielectric without sheets becomes one sheet */
export function flatten(s: Stackup): TabState {
  const used = new Set<string>([...s.cu.map((c) => c.id)]);
  for (const d of s.diel) for (const p of d.parts ?? []) used.add(p.id);
  for (const p of [...(s.doc?.top ?? []), ...(s.doc?.bot ?? [])]) used.add(p.id);
  const rows: Row[] = [];
  const pressed = s.doc?.pressed === true;
  for (const p of s.doc?.top ?? []) rows.push(partRow(p, pressed));
  s.cu.forEach((c, i) => {
    rows.push(cuRow(c));
    const d = s.diel[i];
    if (!d) return;
    const ps: StackPart[] = d.parts?.length ? d.parts : [{ id: freshId(used, 'd'), type: d.type, h: d.h, er: d.er, tand: d.tand }];
    for (const p of ps) rows.push(partRow(p, pressed));
  });
  for (const p of s.doc?.bot ?? []) rows.push(partRow(p, pressed));
  // rigid-flex: the sheets of the other zones below the layer they follow, and where each layer is missing
  const zones = s.doc?.zones && s.doc.zones.length >= 2 ? s.doc.zones : null;
  if (zones) {
    const extra = new Set<string>();
    for (const e of s.doc!.extra ?? []) {
      const k = e.after ? rows.findIndex((r) => r.id === e.after) : -1;
      if (e.after && k < 0) continue;
      const { after: _a, ...p } = e;
      rows.splice(k + 1, 0, partRow(p, pressed));
      extra.add(p.id);
    }
    for (const r of rows) {
      const out = zones.filter((z, k) => (k ? z.out.includes(r.id) : extra.has(r.id))).map((z) => z.id);
      if (out.length) r.out = out;
    }
  }
  let doc: TabDoc;
  if (s.doc) {
    const { top: _t, bot: _b, extra: _e, zones: _z, ...rest } = s.doc;
    doc = rest;
  } else doc = { ...emptyDoc(), symmetric: isSymmetric(rows) };
  if (zones) doc.zones = zones.map(({ id, name, flex }) => ({ id, name, flex }));
  return { preset: s.preset, rows, doc };
}

// ------------------------------------------------------------------ zones (rigid-flex)
/** the zones of a list: none for one build-up, else two or more, the first with all copper */
export const zonesOf = (doc: { zones?: Zone[] }): Zone[] => (doc.zones && doc.zones.length >= 2 ? doc.zones : []);
export const inZone = (r: Row, zone: string): boolean => !r.out?.includes(zone);
/** the first zone, the one the tools compute with (null: one build-up) */
export const mainZone = (doc: { zones?: Zone[] }): Zone | null => zonesOf(doc)[0] ?? null;

/** the list of one zone as a list of its own (no zones) */
export function zoneState(st: TabState, zone: string): TabState {
  const rows = st.rows.filter((r) => inZone(r, zone)).map(({ out: _o, ...r }) => r);
  const { zones: _z, ...doc } = st.doc;
  return { ...st, rows, doc };
}

/** the build-up the tools compute with: the first zone, or the list itself */
export function mainState(st: TabState): TabState {
  const z = mainZone(st.doc);
  return z ? zoneState(st, z.id) : st;
}

/**
 * A new layer takes the zones of the layers around it: missing in a zone
 * where the nearest layers above and below (that are not new) are both
 * missing. Copper always belongs to the first zone.
 */
export function inheritZones(rows: Row[], ids: Set<string>, zones: Zone[]): Row[] {
  if (zones.length < 2) return rows;
  return rows.map((r, i) => {
    if (!ids.has(r.id)) return r;
    let a = i - 1, b = i + 1;
    while (a >= 0 && ids.has(rows[a].id)) a--;
    while (b < rows.length && ids.has(rows[b].id)) b++;
    const up = rows[a]?.out ?? (rows[a] ? [] : null), dn = rows[b]?.out ?? (rows[b] ? [] : null);
    let out = up && dn ? up.filter((z) => dn.includes(z)) : (up ?? dn ?? []);
    if (isCopper(r.type)) out = out.filter((z) => z !== zones[0].id);
    const n: Row = { ...r };
    if (out.length) n.out = out;
    else delete n.out;
    return n;
  });
}

/** put a layer into a zone or take it out (new list) */
export function setInZone(rows: Row[], i: number, zone: string, on: boolean, symmetric: boolean): Row[] {
  const out = (rows[i].out ?? []).filter((z) => z !== zone);
  if (!on) out.push(zone);
  const next = setField(rows, i, 'out', out.length ? out : undefined, symmetric);
  for (const r of next) if (!r.out?.length) delete r.out;
  return next;
}

const toPart = (r: EffRow): StackPart => {
  const p: StackPart = { id: r.id, type: r.type as PartType, h: r.h, er: r.er, tand: r.tand };
  if (r.material.trim()) p.material = r.material.trim();
  if (hasWeave(r.type) && r.cloth.trim()) p.cloth = r.cloth.trim();
  if (hasWeave(r.type) && r.resin.trim()) p.resin = r.resin.trim();
  if (r.hNom !== undefined && r.hNom > r.h) p.hNom = r.hNom;
  if (r.matId) p.matId = r.matId;
  return p;
};

// ------------------------------------------------------------------ pressing
/** usual share of copper of a layer when none is given */
export const rowFill = (r: Row): number => fillOf(r);
/** copper thickness as built: foil and plating */
export const cuT = (r: Row): number => r.h + (r.plating ?? 0);

/**
 * Which sheet the structures of copper layer j sink into when pressed: the
 * pressable sheet next to it on the side away from the core it was etched
 * on; with pressable sheets on both sides (sequential build-up), the one
 * towards the nearer surface. Outer copper is a foil etched after pressing.
 */
export function embedInto(rows: Row[], j: number): number | null {
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  const k = cuIdx.indexOf(j);
  if (k <= 0 || k === cuIdx.length - 1) return null;
  const up = rows[j - 1], dn = rows[j + 1];
  const pUp = !!up && isPressable(up.type as PartType), pDn = !!dn && isPressable(dn.type as PartType);
  if (pUp && pDn) return k < cuIdx.length / 2 ? j - 1 : j + 1;
  if (pUp) return j - 1;
  if (pDn) return j + 1;
  return null;
}

/** how much thinner each pressable sheet gets: (1 − copper share) · copper thickness of the layers sinking into it */
export function pressLoss(rows: Row[]): Map<number, number> {
  const loss = new Map<number, number>();
  rows.forEach((r, j) => {
    if (!isCopper(r.type)) return;
    const k = embedInto(rows, j);
    if (k !== null) loss.set(k, (loss.get(k) ?? 0) + (1 - rowFill(r)) * cuT(r));
  });
  return loss;
}

/**
 * The layers as built: copper with plating; when pressing counts, prepreg
 * and adhesive thinner (never below a fifth). Rigid-flex: each zone pressed
 * as it is built; a layer of several zones as in the first of them.
 */
export function effectiveRows(st: Pick<TabState, 'rows'> & { doc: Pick<TabDoc, 'pressed' | 'zones'> }): EffRow[] {
  const zones = zonesOf(st.doc);
  if (!zones.length) return effectiveList(st.rows, st.doc.pressed);
  const by = new Map<string, EffRow>();
  for (const z of zones) for (const e of effectiveList(st.rows.filter((r) => inZone(r, z.id)), st.doc.pressed)) if (!by.has(e.id)) by.set(e.id, e);
  return st.rows.map((r) => by.get(r.id) ?? { ...r });
}

function effectiveList(rows: Row[], pressed: boolean): EffRow[] {
  const st = { rows, doc: { pressed } };
  const loss = st.doc.pressed ? pressLoss(st.rows) : new Map<number, number>();
  return st.rows.map((r, i) => {
    if (isCopper(r.type)) return { ...r, h: Math.round(cuT(r) * 1e6) / 1e6 };
    const l = loss.get(i);
    if (st.doc.pressed && isPressable(r.type as PartType)) return { ...r, hNom: r.h, h: Math.round(Math.max(r.h * 0.2, r.h - (l ?? 0)) * 1e6) / 1e6 };
    return { ...r };
  });
}

/** copper names "L<n>" (also "L<n>_GND" and the like) follow the order of the copper layers */
export function renumberRows(rows: Row[]): void {
  let k = 0;
  for (const r of rows)
    if (isCopper(r.type)) {
      k++;
      if (!r.name.trim()) r.name = 'L' + k;
      else r.name = r.name.replace(/^L\d+(?=$|[_\-\s.])/, 'L' + k);
    }
}

/** why a list is no build-up, or null (`minCu`: a zone of a rigid-flex board may have one copper layer) */
export function checkRows(rows: Row[], minCu = 2): string | null {
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  if (cuIdx.length < minCu) return minCu > 1 ? tl('Der Aufbau braucht mindestens zwei Kupferlagen') : tl('Die Zone braucht mindestens eine Kupferlage');
  if (cuIdx.length > 40) return tl('Höchstens 40 Kupferlagen');
  for (let k = 0; k + 1 < cuIdx.length; k++) {
    const between = rows.slice(cuIdx[k] + 1, cuIdx[k + 1]);
    const a = rows[cuIdx[k]].name, b = rows[cuIdx[k + 1]].name;
    if (between.some((r) => r.type === 'finish')) return tl`Eine Oberfläche gehört nach außen, nicht zwischen ${a} und ${b}`;
    if (!between.some((r) => isDielectric(r.type))) return tl`Zwischen ${a} und ${b} fehlt eine Isolationsschicht`;
  }
  return null;
}

/** why a list (with its zones) is no build-up, or null */
export function checkState(st: Pick<TabState, 'rows' | 'doc'>): string | null {
  const zones = zonesOf(st.doc);
  if (!zones.length) return checkRows(st.rows);
  const z0 = zones[0];
  for (const [i, r] of st.rows.entries()) {
    if (isCopper(r.type) && !inZone(r, z0.id)) return tl`${r.name}: jede Kupferlage gehört zur ersten Zone „${z0.name}“ (mit der die Werkzeuge rechnen)`;
    if (!zones.some((z) => inZone(r, z.id))) return tl`${rowName(r, i)} gehört zu keiner Zone`;
  }
  for (const [k, z] of zones.entries()) {
    const bad = checkRows(st.rows.filter((r) => inZone(r, z.id)), k ? 1 : 2);
    if (bad) return `${z.name}: ${bad}`;
  }
  return null;
}

/** the shared stackup of a list (call checkState first) */
export function unflatten(st: TabState): Stackup {
  const zones = zonesOf(st.doc);
  const all = effectiveRows(st);
  const rows = zones.length ? all.filter((r) => inZone(r, zones[0].id)) : all;
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  const cu: CopperLayer[] = cuIdx.map((i) => {
    const r = rows[i];
    const c: CopperLayer = { id: r.id, name: r.name.trim() || 'L', role: r.type as 'signal' | 'plane', t: r.h };
    if (r.material.trim()) c.material = r.material.trim();
    if (r.plating) c.plating = r.plating;
    if (r.fill !== undefined) c.fill = r.fill;
    return c;
  });
  const diel: DielLayer[] = [];
  for (let k = 0; k + 1 < cuIdx.length; k++) {
    const parts = rows.slice(cuIdx[k] + 1, cuIdx[k + 1]).map(toPart);
    diel.push({ ...partsEquivalent(parts), parts });
  }
  const { zones: _z, ...rest } = st.doc;
  const doc: StackDoc = {
    ...rest,
    top: rows.slice(0, cuIdx[0]).map(toPart),
    bot: rows.slice(cuIdx[cuIdx.length - 1] + 1).map(toPart),
  };
  if (zones.length) {
    doc.zones = zones.map((z, k) => ({ ...z, out: k ? all.filter((r) => !inZone(r, z.id)).map((r) => r.id) : [] }));
    // the sheets the first zone does not have, each below the layer before it in the list of all layers
    doc.extra = all.flatMap((r, i): ExtraPart[] => (inZone(r, zones[0].id) ? [] : [{ ...toPart(r), after: i ? all[i - 1].id : '' }]));
  }
  return sanitizeStackup({ preset: st.preset, cu, diel, doc });
}

// ------------------------------------------------------------------ defaults of a type
const UM = 0.001;

/** a layer of a type with the values the original tool gave it */
export function defaultsOf(type: RowType, keep?: Row): Omit<Row, 'id' | 'name'> {
  const h = keep?.h;
  switch (type) {
    case 'signal':
    case 'plane':
      return { type, h: h && h <= 0.105 ? h : 35 * UM, er: 1, tand: 0, material: '', cloth: '', resin: '' };
    case 'finish':
      return { type, h: 3 * UM, er: 1, tand: 0, material: 'ENIG', cloth: '', resin: '' };
    case 'polyimide':
      return { type, h: h ?? 50 * UM, er: 3.5, tand: 0.002, material: 'Polyimide', cloth: '', resin: '' };
    case 'adhesive':
      return { type, h: h ?? 25 * UM, er: 3.2, tand: 0.015, material: 'Adhesive', cloth: '', resin: '' };
    case 'mask':
      return { type, h: h ?? 20 * UM, er: 3.8, tand: 0.03, material: 'LPI', cloth: '', resin: '' };
    case 'prepreg':
    case 'core': {
      const m = keep && keep.material && hasWeave(keep.type) ? keep.material : 'FR-4';
      return { type, h: h ?? 75 * UM, er: 4.2, tand: 0.018, material: m, cloth: '1080', resin: '65%' };
    }
  }
}

// ------------------------------------------------------------------ symmetry
/** the layer at the mirrored place */
export const mirrorOf = (i: number, n: number): number => n - 1 - i;

/** top and bottom half match: types, and thicknesses within 5 µm (as the original tool judged it) */
export function isSymmetric(rows: Row[]): boolean {
  const n = rows.length;
  for (let i = 0; i < Math.floor(n / 2); i++) {
    const a = rows[i], b = rows[n - 1 - i];
    if (a.type !== b.type || Math.abs(a.h - b.h) > 0.005 || String(a.out ?? '') !== String(b.out ?? '')) return false;
  }
  return true;
}

const MIRRORED: (keyof Row)[] = ['type', 'h', 'er', 'tand', 'material', 'cloth', 'resin', 'plating', 'matId', 'out'];

/** copy the upper half onto the lower half (names and ids stay) */
export function forceSymmetry(rows: Row[]): Row[] {
  const out = rows.map((r) => ({ ...r }));
  const n = out.length;
  for (let i = 0; i < Math.floor(n / 2); i++) {
    const a = out[i], b = out[n - 1 - i];
    const wasCu = isCopper(b.type);
    for (const k of MIRRORED) (b as unknown as Record<string, unknown>)[k] = a[k];
    if (!b.out) delete b.out;
    if (!wasCu && isCopper(b.type)) b.name = '';
  }
  renumberRows(out);
  return out;
}

// ------------------------------------------------------------------ edits (new lists, the caller checks them)
export function setField<K extends keyof Row>(rows: Row[], i: number, key: K, value: Row[K], symmetric: boolean): Row[] {
  const out = rows.map((r) => ({ ...r }));
  out[i][key] = value;
  const m = mirrorOf(i, out.length);
  // the copper share depends on the layout of each layer: not mirrored
  if (symmetric && m !== i && key !== 'name' && key !== 'fill' && out[m].type === out[i].type) out[m][key] = value;
  return out;
}

export function setType(rows: Row[], i: number, type: RowType, symmetric: boolean): Row[] {
  const out = rows.map((r) => ({ ...r }));
  const apply = (k: number) => {
    const r = out[k];
    // signal ↔ plane: the same copper, only its role changes
    if (isCopper(r.type) && isCopper(type)) r.type = type;
    else {
      Object.assign(r, defaultsOf(type, r));
      r.name = '';
      delete r.plating;
      delete r.fill;
      delete r.matId;
    }
  };
  apply(i);
  const m = mirrorOf(i, out.length);
  if (symmetric && m !== i) apply(m);
  renumberRows(out);
  return out;
}

/**
 * Insert `block` before index p; mirrored (reversed, with new ids) before the
 * mirrored place too when symmetric.
 */
export function insertAt(rows: Row[], p: number, block: Row[], symmetric: boolean, used: Set<string>): Row[] {
  const out = rows.map((r) => ({ ...r }));
  const n = rows.length;
  if (!symmetric) {
    out.splice(p, 0, ...block);
  } else {
    const twin = block.map((r) => ({ ...r, id: freshId(used, r.id.slice(0, 1)), name: '' })).reverse();
    const q = n - p;
    if (p < q) {
      out.splice(q, 0, ...twin);
      out.splice(p, 0, ...block);
    } else if (p > q) {
      out.splice(p, 0, ...block);
      out.splice(q, 0, ...twin);
    } else out.splice(p, 0, ...block, ...twin);
  }
  renumberRows(out);
  return out;
}

export function removeAt(rows: Row[], i: number, symmetric: boolean): Row[] {
  const out = rows.map((r) => ({ ...r }));
  const m = mirrorOf(i, out.length);
  // the twin goes too when it really is one (same type)
  if (symmetric && m !== i && out[m].type === out[i].type) {
    out.splice(Math.max(i, m), 1);
    out.splice(Math.min(i, m), 1);
  } else out.splice(i, 1);
  renumberRows(out);
  return out;
}

/** remove several layers (with their twins when symmetric) */
export function removeRows(rows: Row[], ids: Set<string>, symmetric: boolean): Row[] {
  let out = rows;
  for (const id of ids) {
    const i = out.findIndex((r) => r.id === id);
    if (i >= 0) out = removeAt(out, i, symmetric);
  }
  return out;
}

/**
 * Copies of the layers `ids` (in list order) below the last of them; a copper
 * copy gets a copy of the dielectric next to it, so the list stays a build-up.
 * The copies are returned too (their ids).
 */
export function duplicateRows(rows: Row[], ids: Set<string>, symmetric: boolean, used: Set<string>): { rows: Row[]; copies: string[] } {
  const idx = rows.map((r, i) => (ids.has(r.id) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return { rows, copies: [] };
  const L = idx[idx.length - 1];
  const copy = (r: Row): Row => ({ ...r, id: freshId(used, isCopper(r.type) ? 'k' : 'p'), name: isCopper(r.type) && /^L\d+/.test(r.name) ? r.name : '' });
  const block = idx.map((i) => copy(rows[i]));
  const near = rows[L + 1] && isDielectric(rows[L + 1].type) ? rows[L + 1] : rows[L - 1] && isDielectric(rows[L - 1].type) ? rows[L - 1] : null;
  const diel = (): Row => (near ? copy(near) : { id: freshId(used, 'p'), name: '', ...defaultsOf('prepreg') });
  if (isCopper(block[0].type) && isCopper(rows[L].type)) block.unshift(diel());
  if (isCopper(block[block.length - 1].type) && rows[L + 1] && isCopper(rows[L + 1].type)) block.push(diel());
  return { rows: insertAt(rows, L + 1, block, symmetric, used), copies: block.map((r) => r.id) };
}

/**
 * Move layer `from` to the gap before index `to` (indices of the list before
 * the move). Symmetric: its twin moves to the mirrored gap, so a symmetric
 * build-up stays symmetric and no layer changes its kind. The middle layer
 * has no twin: it moves alone.
 */
export function moveRow(rows: Row[], from: number, to: number, symmetric: boolean): Row[] {
  if (to === from || to === from + 1) return rows;
  const n = rows.length;
  const twin = n - 1 - from;
  const r = { ...rows[from] };
  if (!symmetric || twin === from) {
    const out = rows.map((x) => ({ ...x }));
    out.splice(from, 1);
    out.splice(from < to ? to - 1 : to, 0, r);
    renumberRows(out);
    return out;
  }
  const t = { ...rows[twin] };
  const back = n - to; // the mirrored gap
  const out: Row[] = [];
  for (let g = 0; g <= n; g++) {
    const here: Row[] = [];
    if (g === to) here.push(r);
    if (g === back) here.push(t);
    // both in the middle gap: the upper one stays above
    if (here.length === 2 && from > twin) here.reverse();
    out.push(...here);
    if (g < n && g !== from && g !== twin) out.push({ ...rows[g] });
  }
  renumberRows(out);
  return out;
}

// ------------------------------------------------------------------ vias
/** index of a via's copper layers among the copper layers, or null */
export function viaSpan(v: StackVia, rows: Row[]): { a: number; b: number; min: number; max: number } | null {
  const cu = rows.filter((r) => isCopper(r.type));
  const a = cu.findIndex((c) => c.id === v.from), b = cu.findIndex((c) => c.id === v.to);
  return a < 0 || b < 0 ? null : { a, b, min: Math.min(a, b), max: Math.max(a, b) };
}

/** laser-drilled microvia: so marked, or one layer deep unless marked drilled */
export function isMicrovia(v: StackVia, rows: Row[]): boolean {
  const s = viaSpan(v, rows);
  return v.kind === 'microvia' || (v.kind !== 'drilled' && !!s && s.max - s.min === 1);
}

/** stacked vias whose spans touch or overlap belong to one stack (union–find) */
export function stackedGroups(vias: StackVia[], rows: Row[]): { root: (i: number) => number; groups: Map<number, number[]> } {
  const parent = vias.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < vias.length; i++) {
    const si = vias[i].stacked ? viaSpan(vias[i], rows) : null;
    if (!si) continue;
    for (let j = i + 1; j < vias.length; j++) {
      const sj = vias[j].stacked ? viaSpan(vias[j], rows) : null;
      if (sj && si.min <= sj.max && sj.min <= si.max) {
        const a = root(i), b = root(j);
        if (a !== b) parent[b] = a;
      }
    }
  }
  const groups = new Map<number, number[]>();
  vias.forEach((v, i) => {
    if (!v.stacked) return;
    const r = root(i);
    groups.set(r, [...(groups.get(r) ?? []), i]);
  });
  return { root, groups };
}

/** what an IPC-4761 protection type means for the fill and the cap of the drawing */
export function protectEffect(p: string, fill: StackVia['fill']): { fill: StackVia['fill']; capped: boolean } | null {
  const g = p.split('-')[0];
  if (g === 'I' || g === 'II') return { fill: 'none', capped: false };
  if (g === 'III' || g === 'IV') return { fill: 'epoxy', capped: false };
  if (g === 'V' || g === 'VI') return { fill: fill === 'copper' ? 'copper' : 'epoxy', capped: false };
  if (g === 'VII') return { fill: fill === 'copper' ? 'copper' : 'epoxy', capped: true };
  return null;
}

/** IPC-4761 types in words */
export function protectLabel(p: string): string {
  const side = p.endsWith('-a') ? tl('einseitig') : p.endsWith('-b') ? tl('beidseitig') : '';
  const g = p.split('-')[0];
  const what =
    g === 'I' ? tl('abgedeckt (Tenting)')
    : g === 'II' ? tl('abgedeckt und mit Lack überzogen')
    : g === 'III' ? tl('verschlossen (Plugging)')
    : g === 'IV' ? tl('verschlossen und mit Lack überzogen')
    : g === 'V' ? tl('gefüllt')
    : g === 'VI' ? tl('gefüllt und mit Lack überzogen')
    : g === 'VII' ? tl('gefüllt und überplattiert')
    : '';
  return side ? `${what}, ${side}` : what;
}

/** two or more microvias stacked on each other */
export function stackedMicroviaRisk(vias: StackVia[], rows: Row[]): boolean {
  return [...stackedGroups(vias, rows).groups.values()].some((m) => m.length > 1 && m.filter((i) => isMicrovia(vias[i], rows)).length > 1);
}

// ------------------------------------------------------------------ metrics and advice
export interface Metrics {
  /** as built (pressed, plated), with mask and finish */
  total: number;
  signals: number;
  planes: number;
  /** thickness-weighted εr of all dielectrics */
  erBoard: number | null;
  /** worst via: aspect ratio, its limit, pass */
  ar: { ar: number; limit: number; ok: boolean; via: string } | null;
  balanced: boolean;
  /** deviation from the target thickness (%), null without one */
  targetDev: number | null;
}

/** aspect ratio of each via: depth through the layers as built over the drill (rigid-flex: in the first zone) */
export function viaRatios(st0: TabState): { via: StackVia; ar: number; limit: number }[] {
  const st = mainState(st0);
  const eff = effectiveRows(st);
  const out: { via: StackVia; ar: number; limit: number }[] = [];
  for (const v of st.doc.vias) {
    const a = eff.findIndex((r) => r.id === v.from), b = eff.findIndex((r) => r.id === v.to);
    if (a < 0 || b < 0 || !(v.drill > 0)) continue;
    let span = 0;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) span += eff[i].h;
    // usual limits: laser microvia about 0.75 : 1, mechanical drill 8 : 1
    out.push({ via: v, ar: span / v.drill, limit: isMicrovia(v, st.rows) ? 0.75 : 8 });
  }
  return out;
}

/** key figures of the build-up the tools compute with (rigid-flex: the first zone) */
export function metrics(st0: TabState): Metrics {
  const st = mainState(st0);
  const eff = effectiveRows(st);
  let hd = 0, he = 0;
  for (const r of eff)
    if (isDielectric(r.type)) {
      hd += r.h;
      he += r.h * r.er;
    }
  let ar: Metrics['ar'] = null, worst = -Infinity;
  for (const x of viaRatios(st))
    if (x.ar / x.limit > worst) {
      worst = x.ar / x.limit;
      ar = { ar: x.ar, limit: x.limit, ok: x.ar <= x.limit, via: x.via.name };
    }
  const total = eff.reduce((a, r) => a + r.h, 0);
  return {
    total,
    signals: eff.filter((r) => r.type === 'signal').length,
    planes: eff.filter((r) => r.type === 'plane').length,
    erBoard: hd > 0 ? he / hd : null,
    ar,
    balanced: isSymmetric(st.rows),
    targetDev: st.doc.targetH > 0 ? ((total - st.doc.targetH) / st.doc.targetH) * 100 : null,
  };
}

const rowName = (r: Row, i: number) => `${isCopper(r.type) ? r.name : typeLabel(r.type)} [#${i + 1}]`;
const µm = (mm: number) => `${dec(String(Math.round(mm * 10000) / 10))} µm`;
const pct = (x: number) => `${dec(String(Math.round(x * 10) / 10))} %`;

/** glass styles with an open weave: the fibre bundles leave resin-rich gaps a trace can run along */
export const OPEN_WEAVE = ['106', '1080', '2113', '2116', '7628', '1506', '7629', '7635'];

export interface Advice {
  /** warn: the fabricator will ask; info: worth a look */
  level: 'warn' | 'info';
  text: string;
}

/** usual smallest static bend radius over the flex thickness by copper layers (IPC-2223 as fabricators quote it; values differ) */
export const bendFactor = (nCu: number): number => (nCu <= 1 ? 6 : nCu === 2 ? 12 : 24);

/** what a zone is like: its thickness as built, its copper, for a flex zone the bend radius as a guide */
export interface ZoneSummary {
  zone: Zone;
  total: number;
  copper: number;
  signals: number;
  planes: number;
  /** smallest static bend radius (mm), flex zones only */
  bend: number | null;
}

export function zoneSummaries(st: TabState): ZoneSummary[] {
  return zonesOf(st.doc).map((zone) => {
    const eff = effectiveRows(zoneState(st, zone.id));
    const total = eff.reduce((a, r) => a + r.h, 0);
    const copper = eff.filter((r) => isCopper(r.type)).length;
    return {
      zone, total, copper,
      signals: eff.filter((r) => r.type === 'signal').length,
      planes: eff.filter((r) => r.type === 'plane').length,
      bend: zone.flex ? bendFactor(copper) * total : null,
    };
  });
}

/** advice that never blocks an edit (rigid-flex: per zone, with its name in front) */
export function advice(st: TabState): Advice[] {
  const zones = zonesOf(st.doc);
  const pos = new Map(st.rows.map((r, i) => [r.id, i]));
  const name = (r: Row) => rowName(r, pos.get(r.id) ?? 0);
  const w: Advice[] = [...symmetryAdvice(st)];
  if (!zones.length) {
    const flex = !st.rows.some((r) => hasWeave(r.type));
    w.push(...buildAdvice(st.rows, flex, name), ...mainAdvice(st, name));
    if (flex) w.push(...bendAdvice(effectiveRows(st)));
    return w;
  }
  zones.forEach((z, k) => {
    const zs = zoneState(st, z.id);
    const list = [...buildAdvice(zs.rows, z.flex, name), ...(k ? [] : mainAdvice(zs, name)), ...(z.flex ? flexAdvice(zs.rows, name) : [])];
    if (z.flex) list.push(...bendAdvice(effectiveRows(zs)));
    w.push(...list.map((a) => ({ ...a, text: `${z.name}: ${a.text}` })));
  });
  return w;
}

/** symmetric editing on although the halves do not match */
function symmetryAdvice(st: TabState): Advice[] {
  const rows = st.rows, n = rows.length, w: Advice[] = [];
  if (st.doc.symmetric)
    for (let i = 0; i < Math.floor(n / 2); i++) {
      const a = rows[i], b = rows[n - 1 - i];
      if (a.type !== b.type) w.push({ level: 'warn', text: tl`Symmetrie ist an, aber ${rowName(a, i)} (${typeLabel(a.type)}) spiegelt nicht ${rowName(b, n - 1 - i)} (${typeLabel(b.type)})` });
    }
  return w;
}

/** the order of the sheets: cores next to each other, outer copper of a rigid build-up without solder mask */
function buildAdvice(rows: Row[], flex: boolean, name: (r: Row) => string): Advice[] {
  const w: Advice[] = [];
  const warn = (text: string) => w.push({ level: 'warn', text });
  for (let i = 0; i + 1 < rows.length; i++)
    if (rows[i].type === 'core' && rows[i + 1].type === 'core')
      warn(tl`Zwei Cores aneinander: ${name(rows[i])} und ${name(rows[i + 1])} (ungewöhnlich, Cores werden mit Prepreg verpresst)`);
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  if (!flex && rows.some((r) => hasWeave(r.type)) && cuIdx.length) {
    const first = cuIdx[0], last = cuIdx[cuIdx.length - 1];
    if (!rows.slice(0, first).some((r) => r.type === 'mask')) warn(tl`Die äußere Kupferlage ${name(rows[first])} hat keinen Lötstopplack darüber`);
    if (!rows.slice(last + 1).some((r) => r.type === 'mask')) warn(tl`Die äußere Kupferlage ${name(rows[last])} hat keinen Lötstopplack darunter`);
  }
  return w;
}

/** a flex zone: no glass, the outer copper covered */
function flexAdvice(rows: Row[], name: (r: Row) => string): Advice[] {
  const w: Advice[] = [];
  const glass = rows.filter((r) => hasWeave(r.type));
  if (glass.length) w.push({ level: 'warn', text: tl`Flexibel, aber mit glasverstärkten Lagen (${glass.map(name).join(', ')}): Prepreg und Core brechen beim Biegen – in der Flexzone nur Polyimid und Kleber` });
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  if (cuIdx.length) {
    const bare = [];
    if (!rows.slice(0, cuIdx[0]).some((r) => isDielectric(r.type))) bare.push(rows[cuIdx[0]]);
    const last = cuIdx[cuIdx.length - 1];
    if (!rows.slice(last + 1).some((r) => isDielectric(r.type))) bare.push(rows[last]);
    for (const r of new Set(bare)) w.push({ level: 'warn', text: tl`${name(r)} liegt offen: Coverlay (Polyimid mit Kleber) oder flexiblen Lötstopplack vorsehen` });
  }
  return w;
}

/** the bend radius a flex build-up needs, as a guide */
function bendAdvice(eff: EffRow[]): Advice[] {
  const n = eff.filter((r) => isCopper(r.type)).length;
  const t = eff.reduce((a, r) => a + r.h, 0);
  if (!n || !(t > 0)) return [];
  const k = bendFactor(n);
  return [{
    level: 'info',
    text: tl`Biegeradius statisch mindestens etwa ${k} × ${dec(t.toFixed(3))} mm = ${dec((k * t).toFixed(2))} mm (Richtwert für ${n} Kupferlagen nach IPC-2223; dynamisch deutlich mehr, Hersteller fragen)`,
  }];
}

/** what concerns the build-up the tools compute with: vias, resin, thickness, plating, glass weave, references */
function mainAdvice(st: TabState, name: (r: Row) => string): Advice[] {
  const rows = st.rows, w: Advice[] = [];
  const warn = (text: string) => w.push({ level: 'warn', text });
  const info = (text: string) => w.push({ level: 'info', text });
  const cuIdx = rows.map((r, i) => (isCopper(r.type) ? i : -1)).filter((i) => i >= 0);
  for (const v of st.doc.vias) if (v.from === v.to) warn(tl`Via „${v.name}“: Start- und Endlage sind gleich`);
  if (stackedMicroviaRisk(st.doc.vias, rows))
    warn(tl('Gestapelte Microvias: Risiko von Rissen an den Grenzflächen und schlechter Füllung – IPC-6012 und die Grenzen des Herstellers prüfen'));
  for (const x of viaRatios(st))
    if (x.ar > x.limit) warn(tl`Via „${x.via.name}“: Aspektverhältnis ${dec(String(Math.round(x.ar * 100) / 100))} : 1 über der üblichen Grenze ${dec(String(x.limit))} : 1`);
  // resin: the copper gaps a prepreg fills against the resin it brings
  for (const [k, l] of pressLoss(rows)) {
    const r = rows[k];
    const rc = parseFloat(r.resin) > 0 && parseFloat(r.resin) < 100 ? parseFloat(r.resin) / 100 : 0.6;
    if (l > 0.5 * rc * r.h)
      warn(tl`Wenig Harz: ${name(r)} füllt ${µm(l)} Kupferzwischenräume mit etwa ${µm(rc * r.h)} Harz – dickeres oder harzreicheres Prepreg wählen oder beim Hersteller nachfragen`);
  }
  const m = metrics(st);
  if (m.targetDev !== null && Math.abs(m.targetDev) > st.doc.targetTol)
    warn(tl`Gesamtdicke ${dec(String(Math.round(m.total * 1000) / 1000))} mm weicht ${pct(m.targetDev)} vom Ziel ${dec(String(st.doc.targetH))} mm ab (erlaubt ± ${pct(st.doc.targetTol)})`);
  // outer foil without plating although holes are plated through
  const through = st.doc.vias.some((v) => !isMicrovia(v, rows));
  if (through && cuIdx.length) {
    const bare = [cuIdx[0], cuIdx[cuIdx.length - 1]].filter((i) => !(rows[i].plating! > 0) && rows[i].h <= 0.02);
    if (bare.length)
      info(tl`Außenlagen ${bare.map((i) => rows[i].name).join(', ')} ohne Galvanik: durchkontaktierte Vias bringen meist 20–25 µm Kupfer dazu (Feld „Galvanik“ der Kupferlage)`);
  }
  // fibre weave under signal layers
  const open = new Set<string>();
  for (const j of cuIdx) {
    if (rows[j].type !== 'signal') continue;
    for (const k of [j - 1, j + 1]) {
      const r = rows[k];
      if (r && hasWeave(r.type) && OPEN_WEAVE.includes(r.cloth.trim())) open.add(rows[j].name);
    }
  }
  // references: no plane at all, or two signal layers facing each other
  if (cuIdx.length >= 2 && !cuIdx.some((i) => rows[i].type === 'plane'))
    info(tl('Keine Kupferlage ist als Ebene markiert: Leiterbahn-Profile brauchen eine Bezugsebene, um mit dem Lagenaufbau verknüpft zu werden'));
  else if (cuIdx.length >= 4)
    for (let k = 1; k + 2 < cuIdx.length; k++) {
      const a = cuIdx[k], b = cuIdx[k + 1];
      if (rows[a].type === 'signal' && rows[b].type === 'signal')
        info(tl`${name(rows[a])} und ${name(rows[b])} liegen ohne Ebene dazwischen nebeneinander: Leitungen auf beiden Lagen kreuzen statt parallel führen, sonst koppeln sie stark`);
    }
  if (open.size)
    info(tl`Signallagen an offenem Glasgewebe (${[...open].join(', ')}): bei schnellen differentiellen Paaren kann das Gewebe Laufzeitunterschiede machen – flaches Gewebe (z. B. 1067, 1078, 1086, 3313) oder schräge Leitungsführung erwägen`);
  return w;
}

// ------------------------------------------------------------------ presets
export interface TabPreset {
  id: string;
  label: string;
  make: () => TabState;
}

const used0 = () => new Set<string>();
const sheet = (used: Set<string>, type: RowType, h: number, extra: Partial<Row> = {}): Row => ({ id: freshId(used, 'p'), name: '', ...defaultsOf(type), h, ...extra });

/** an app preset with solder mask outside */
function withMask(id: string): TabState {
  const st = flatten(presetStackup(id));
  const used = new Set(st.rows.map((r) => r.id));
  for (const r of st.rows) if (hasWeave(r.type)) Object.assign(r, { material: 'FR-4', cloth: '', resin: '' });
  st.rows.unshift(sheet(used, 'mask', 0.02));
  st.rows.push(sheet(used, 'mask', 0.02));
  st.doc.symmetric = isSymmetric(st.rows);
  st.doc.vias = [{ id: 'v1', name: 'TH', from: st.rows[1].id, to: st.rows[st.rows.length - 2].id, drill: 0.3, kind: 'drilled', fill: 'none', stacked: false, capped: false }];
  return st;
}

function stateOf(preset: string, rows: Row[], doc: Partial<TabDoc> = {}): TabState {
  renumberRows(rows);
  return { preset, rows, doc: { ...emptyDoc(), symmetric: isSymmetric(rows), ...doc } };
}

/** a documented 4-layer example: materials, a via, a press cycle */
function fourLayerStd(): TabState {
  const u = used0();
  const cu = (name: string, type: 'signal' | 'plane', h: number): Row => ({ id: freshId(u, 'c'), name, ...defaultsOf(type), h, material: '' });
  const weave = (type: 'prepreg' | 'core', h: number, er: number, tand: number, cloth: string, resin: string) =>
    sheet(u, type, h, { er, tand, material: '370HR', cloth, resin });
  const rows: Row[] = [
    sheet(u, 'mask', 0.02, { material: 'PSR9000 FXT' }),
    cu('L1_TOP', 'signal', 0.035),
    weave('prepreg', 0.2, 4.2, 0.018, '1080', '65%'),
    cu('L2_GND', 'plane', 0.018),
    weave('core', 1.0, 4.5, 0.016, '7628', '45%'),
    cu('L3_PWR', 'plane', 0.018),
    weave('prepreg', 0.2, 4.2, 0.018, '1080', '65%'),
    cu('L4_BOT', 'signal', 0.035),
    sheet(u, 'mask', 0.02, { material: 'PSR9000 FXT' }),
  ];
  const st = stateOf('4l-std', rows, { name: '4-Layer Standard Stackup' });
  st.doc.vias = [{ id: 'v1', name: 'TH Via', from: rows[1].id, to: rows[7].id, drill: 0.3, kind: 'auto', fill: 'epoxy', stacked: false, capped: false }];
  st.doc.press = [{ id: 'm1', name: 'Lamination Cycle 1', from: rows[0].id, to: rows[8].id }];
  return st;
}

/** a 4-layer flex: two polyimide cores bonded with adhesive, coverlay outside */
function flex4(): TabState {
  const u = used0();
  const cu = (type: 'signal' | 'plane'): Row => ({ id: freshId(u, 'c'), name: '', ...defaultsOf(type), h: 0.018, material: '' });
  const rows: Row[] = [
    sheet(u, 'polyimide', 0.0125, { material: 'Coverlay PI' }),
    sheet(u, 'adhesive', 0.025, { material: 'Coverlay adhesive' }),
    cu('signal'),
    sheet(u, 'polyimide', 0.05),
    cu('plane'),
    sheet(u, 'adhesive', 0.025),
    sheet(u, 'polyimide', 0.025, { material: 'Bondply PI' }),
    sheet(u, 'adhesive', 0.025),
    cu('plane'),
    sheet(u, 'polyimide', 0.05),
    cu('signal'),
    sheet(u, 'adhesive', 0.025, { material: 'Coverlay adhesive' }),
    sheet(u, 'polyimide', 0.0125, { material: 'Coverlay PI' }),
  ];
  return stateOf('flex4', rows);
}

/**
 * A 4-layer rigid-flex: a two-layer polyimide core (L2, L3) runs through
 * both zones; the rigid zone adds an FR-4 core and no-flow prepreg with the
 * outer layers on each side, the flex zone has coverlay on its core.
 */
function rigidFlex4(): TabState {
  const u = used0();
  const zr: Zone = { id: 'z1', name: tl('Starr'), flex: false }, zf: Zone = { id: 'z2', name: 'Flex', flex: true };
  const R = [zf.id], F = [zr.id];
  const cu = (name: string, type: 'signal' | 'plane', h: number, extra: Partial<Row> = {}): Row => ({ id: freshId(u, 'c'), name, ...defaultsOf(type), h, material: '', ...extra });
  const rows: Row[] = [
    sheet(u, 'mask', 0.02, { out: R }),
    cu('L1_TOP', 'signal', 0.018, { plating: 0.02, out: R }),
    sheet(u, 'core', 0.5, { er: 4.4, tand: 0.018, material: 'FR-4', cloth: '7628', resin: '43%', out: R }),
    sheet(u, 'prepreg', 0.1, { er: 4.0, tand: 0.02, material: 'No-Flow Prepreg', cloth: '1080', resin: '', out: R }),
    sheet(u, 'polyimide', 0.025, { material: 'Coverlay PI', out: F }),
    sheet(u, 'adhesive', 0.025, { material: 'Coverlay adhesive', out: F }),
    cu('L2_GND', 'plane', 0.018),
    sheet(u, 'polyimide', 0.05, { er: 3.4, tand: 0.004, material: 'Polyimide (adhesiveless)' }),
    cu('L3_FLEX', 'signal', 0.018),
    sheet(u, 'adhesive', 0.025, { material: 'Coverlay adhesive', out: F }),
    sheet(u, 'polyimide', 0.025, { material: 'Coverlay PI', out: F }),
    sheet(u, 'prepreg', 0.1, { er: 4.0, tand: 0.02, material: 'No-Flow Prepreg', cloth: '1080', resin: '', out: R }),
    sheet(u, 'core', 0.5, { er: 4.4, tand: 0.018, material: 'FR-4', cloth: '7628', resin: '43%', out: R }),
    cu('L4_BOT', 'signal', 0.018, { plating: 0.02, out: R }),
    sheet(u, 'mask', 0.02, { out: R }),
  ];
  const st = stateOf('rigid-flex4', rows, { name: 'Rigid-Flex 4-Layer', zones: [zr, zf] });
  st.doc.vias = [{ id: 'v1', name: 'TH', from: rows[1].id, to: rows[13].id, drill: 0.3, kind: 'drilled', fill: 'none', stacked: false, capped: false }];
  return st;
}

export const TAB_PRESETS: TabPreset[] = [
  ...STACK_PRESETS.map((p) => ({ id: p.id, label: p.label, make: () => withMask(p.id) })),
  { id: '4l-std', label: tl('4 Lagen 370HR · mit Via und Presszyklus (Beispiel)'), make: fourLayerStd },
  { id: 'flex4', label: tl('Flex 4 Lagen · Polyimid mit Kleber'), make: flex4 },
  { id: 'rigid-flex4', label: tl('Starrflex 4 Lagen · Flexkern L2–L3'), make: rigidFlex4 },
];

/** what one dielectric between two copper layers gives the other tools (rows as built: effectiveRows) */
export function gapSummary(rows: EffRow[], from: number, to: number): { h: number; er: number; tand: number; n: number; type: string } {
  const parts = rows.slice(from + 1, to).filter((r) => isDielectric(r.type)).map(toPart);
  const e = partsEquivalent(parts);
  return { ...e, n: parts.length, type: e.type };
}

export { dielTypeOf };
export type { StackVia, PressCycle };

// ------------------------------------------------------------------ two build-ups side by side
export interface StackCompare {
  /** copper layers of the current and of the loaded build-up */
  cuA: number;
  cuB: number;
  /** total thickness as built */
  totalA: number;
  totalB: number;
  /** per copper layer (same count only): name, thickness as built */
  copper: { a: string; b: string; ta: number; tb: number }[];
  /** per gap between copper layers (same count only): what the tools compute with */
  gaps: { a: string; b: string; ha: number; hb: number; era: number; erb: number; tanda: number; tandb: number }[];
}

/** what the tools would compute with in `a` (current) and in `b` (loaded) */
export function compareStates(a: TabState, b: TabState): StackCompare {
  const sa = unflatten(a), sb = unflatten(b);
  const out: StackCompare = { cuA: sa.cu.length, cuB: sb.cu.length, totalA: metrics(a).total, totalB: metrics(b).total, copper: [], gaps: [] };
  if (sa.cu.length !== sb.cu.length) return out;
  sa.cu.forEach((c, k) => {
    out.copper.push({ a: c.name, b: sb.cu[k].name, ta: c.t, tb: sb.cu[k].t });
    const da = sa.diel[k], db = sb.diel[k];
    if (da && db)
      out.gaps.push({ a: `${c.name}–${sa.cu[k + 1].name}`, b: `${sb.cu[k].name}–${sb.cu[k + 1].name}`, ha: da.h, hb: db.h, era: da.er, erb: db.er, tanda: da.tand, tandb: db.tand });
  });
  return out;
}
