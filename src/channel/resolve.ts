// The elements of a channel resolved against the project: which trace and via
// profiles they use, with the parameters those are computed with (links
// applied), the layers they run on and what does not fit together.

import type { Params } from '../core/types';
import type { ViaParams, ModeLine } from '../via/types';
import type { Stackup } from '../suite/stackup';
import { traceEffective, viaEffective, xtalkEffective } from '../suite/effective';
import { traceIsDiff, traceName, viaAutoName, xtalkName, traceKey, viaKey, newId, type Project, type TraceSummary, type XtalkProfile } from '../suite/project';
import { geomKey, victimOf } from '../xtalk/geometry';
import type { XParams } from '../xtalk/types';
import { DEFAULT_CHANNEL, type ChannelParams, type ChElement, type XtDir } from './types';
import type { XtSol } from './xt';
import type { Seg } from './model';
import { MU0, type CondModel } from './loss';
import { effTand, type DielShares } from '../core/dielShare';
import { tl } from '../i18n';

// ---------------------------------------------------------------- repair
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');

/** stored or imported channel parameters, repaired */
export function sanitizeChannel(raw: unknown): ChannelParams {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_CHANNEL;
  const ids = new Set<string>();
  const id = (v: unknown) => {
    let s = typeof v === 'string' && v.length > 0 && v.length <= 40 ? v : newId();
    while (ids.has(s)) s = newId();
    ids.add(s);
    return s;
  };
  const elements: ChElement[] = [];
  for (const e of Array.isArray(r.elements) ? r.elements.slice(0, 40) : []) {
    if (!isObj(e)) continue;
    if (e.kind === 'trace' && typeof e.ref === 'string') {
      const x = isObj(e.xt) && typeof e.xt.ref === 'string' ? { ref: e.xt.ref, len: num(e.xt.len, 0, 2000, 25), dir: (e.xt.dir === 'next' ? 'next' : 'fext') as XtDir } : undefined;
      elements.push({ id: id(e.id), kind: 'trace', ref: e.ref, len: num(e.len, 0, 2000, 25), ...(x ? { xt: x } : {}) });
    }
    else if (e.kind === 'via' && typeof e.ref === 'string') elements.push({ id: id(e.id), kind: 'via', ref: e.ref });
    else if (e.kind === 'line')
      elements.push({ id: id(e.id), kind: 'line', name: str(e.name, 40), z: num(e.z, 1, 2000, 50), eeff: num(e.eeff, 1, 20, 3), len: num(e.len, 0, 2000, 10), tand: num(e.tand, 0, 0.2, 0), ac: num(e.ac, 0, 1000, 0), ...(e.stub === true ? { stub: true } : {}) });
    else if (e.kind === 'part') elements.push({ id: id(e.id), kind: 'part', name: str(e.name, 40), c: num(e.c, 0, 1000, 0.2), l: num(e.l, 0, 1000, 0), r: num(e.r, 0, 1e6, 0) });
  }
  return {
    diff: r.diff === true,
    zRef: num(r.zRef, 1, 1000, d.zRef),
    zRefDiff: num(r.zRefDiff, 2, 2000, d.zRefDiff),
    rise: num(r.rise, 5, 2000, d.rise),
    rate: num(r.rate, 0.1, 224, d.rate),
    fMax: num(r.fMax, 0.1, 200, d.fMax),
    tand: num(r.tand, 0, 0.2, d.tand),
    fRef: num(r.fRef, 0.01, 100, d.fRef),
    cond: r.cond !== false,
    sigma: num(r.sigma, 1, 100, d.sigma),
    rq: num(r.rq, 0, 10, d.rq),
    elements,
  };
}

// ---------------------------------------------------------------- resolve
/** what the model of an element needs */
export type ElInput =
  | { kind: 'trace'; key: string; params: Params; tand: number; tands: DielTands; len: number; xt?: XtInput }
  | { kind: 'via'; key: string; stack: Stackup; params: ViaParams }
  | { kind: 'line'; z: number; eeff: number; len: number; tand: number; ac: number; stub?: boolean }
  | { kind: 'part'; c: number; l: number; r: number };

/** what an aggressor along a trace needs: its cross-section (key: of the solution), the coupled length, its direction */
export interface XtInput {
  key: string;
  params: XParams;
  len: number;
  dir: XtDir;
}

export interface ElInfo {
  el: ChElement;
  /** the profile's name, or the element's own */
  label: string;
  kindLabel: string;
  /** copper layers of the shared stackup where it starts and ends (null: not known) */
  layerIn: number | null;
  layerOut: number | null;
  /** "L3", "L1 → L6", "L1 → L6 (eigener Aufbau)" */
  layerText: string;
  /** the trace's loss tangent (of its dielectrics, thickness-weighted) and where it comes from */
  tand?: number;
  tandFrom?: 'stack' | 'channel';
  input?: ElInput;
  error?: string;
  warn?: string;
  /** the aggressor along a trace: its profile's name, where it lies */
  xt?: { label: string; layerText: string };
  /** why the aggressor is left out or may not fit */
  xtWarn?: string;
}

export const KIND_LABEL: Record<ChElement['kind'], string> = { trace: tl('Leiterbahn'), via: 'Via', line: tl('Leitung'), part: tl('Bauteil') };

/** thickness-weighted loss tangent of the dielectrics between a trace's reference planes */
export function layerTand(s: Stackup, a: number, b = a): number | null {
  const n = s.cu.length;
  const lo = Math.min(a, b), hi = Math.max(a, b);
  if (lo < 0 || hi >= n) return null;
  let up = -1, dn = n;
  for (let k = lo - 1; k >= 0; k--) if (s.cu[k].role === 'plane') { up = k; break; }
  for (let k = hi + 1; k < n; k++) if (s.cu[k].role === 'plane') { dn = k; break; }
  // one plane only: the dielectrics from it to the far surface carry the field
  const from = Math.max(up, 0), to = Math.min(dn, n - 1);
  let h = 0, ht = 0;
  for (let i = from; i < to; i++) {
    h += s.diel[i].h;
    ht += s.diel[i].h * s.diel[i].tand;
  }
  return h > 0 ? ht / h : null;
}

/** loss tangents of the dielectrics of a trace's cross-section (the regions of DielShares) */
export interface DielTands {
  lower: number;
  upper: number;
  between: number;
  mask: number;
}

export const uniformTands = (t: number): DielTands => ({ lower: t, upper: t, between: t, mask: t });

/** thickness-weighted tanδ from copper layer `layer` to the next plane (or the surface) in direction `dir` (+1: down, −1: up) */
function sideTand(s: Stackup, layer: number, dir: 1 | -1): number | null {
  const n = s.cu.length;
  let h = 0, ht = 0;
  for (let k = layer; k + dir >= 0 && k + dir < n; k += dir) {
    const d = s.diel[Math.min(k, k + dir)];
    h += d.h;
    ht += d.h * d.tand;
    if (s.cu[k + dir].role === 'plane') break;
  }
  return h > 0 ? ht / h : null;
}

const planeToward = (s: Stackup, layer: number, dir: 1 | -1): boolean => {
  for (let k = layer + dir; k >= 0 && k < s.cu.length; k += dir) if (s.cu[k].role === 'plane') return true;
  return false;
};

/**
 * The loss tangents of the regions of a linked trace's cross-section, as the
 * link maps them (suite/traceLink): H₁ on the side of the reference plane
 * (below for a stripline), H₂ on the other, Hₛ between the layers of a
 * broadside pair. The solder mask is taken like the substrate.
 */
export function traceTands(s: Stackup, topology: Params['topology'], idx: number, idx2: number | undefined, fallback: number): DielTands {
  const or = (v: number | null) => v ?? fallback;
  if (topology === 'broadside' && idx2 !== undefined) {
    const up = Math.min(idx, idx2), low = Math.max(idx, idx2);
    const bottom = or(sideTand(s, low, 1)), top = or(sideTand(s, up, -1));
    const [own, other] = idx === low ? [bottom, top] : [top, bottom];
    return { lower: own, upper: other, between: s.diel[up]?.tand ?? fallback, mask: own };
  }
  const dir: 1 | -1 = planeToward(s, idx, 1) || !planeToward(s, idx, -1) ? 1 : -1;
  const lower = or(sideTand(s, idx, dir));
  return { lower, upper: or(sideTand(s, idx, dir === 1 ? -1 : 1)), between: fallback, mask: lower };
}

export interface Resolved {
  items: ElInfo[];
  /** every element can be computed */
  ok: boolean;
}

export function resolveChannel(p: ChannelParams, prj: Pick<Project, 'traces' | 'vias'> & { xtalks?: XtalkProfile[] }, shared: Stackup): Resolved {
  const name = (i: number) => shared.cu[i]?.name ?? `L${i + 1}`;
  const mode = (d: boolean) => (d ? tl('differenziell') : 'single-ended');
  let cur: number | null = null;
  const items = p.elements.map((el): ElInfo => {
    const info: ElInfo = { el, label: '', kindLabel: el.kind === 'line' && el.stub ? tl('Stich') : KIND_LABEL[el.kind], layerIn: null, layerOut: null, layerText: '' };
    if (el.kind === 'trace') {
      const t = prj.traces.find((x) => x.id === el.ref);
      if (!t) return { ...info, label: tl('Profil fehlt'), error: tl('Das Leiterbahn-Profil gibt es nicht mehr – ein anderes wählen') };
      const eff = traceEffective(t, shared);
      info.label = traceName(t, shared);
      const diff = traceIsDiff(eff.params);
      if (diff !== p.diff) info.error = tl`Das Profil ist ${mode(diff)}, der Kanal ${mode(p.diff)}`;
      if (eff.error) info.warn = tl`Verknüpfung: ${eff.error}`;
      if (eff.idx !== null) {
        info.layerIn = info.layerOut = eff.idx;
        info.layerText = eff.idx2 !== undefined ? `${name(Math.min(eff.idx, eff.idx2))}/${name(Math.max(eff.idx, eff.idx2))}` : name(eff.idx);
      }
      // losses from the build-up around the layer (rigid-flex: in the link's zone)
      const src = eff.src;
      const lt = src ? layerTand(src.stack, src.idx, src.idx2 ?? src.idx) : null;
      info.tand = lt ?? p.tand;
      info.tandFrom = lt !== null ? 'stack' : 'channel';
      const tands = src && lt !== null ? traceTands(src.stack, eff.params.topology, src.idx, src.idx2, lt) : uniformTands(info.tand);
      info.input = { kind: 'trace', key: traceKey(eff.params), params: eff.params, tand: info.tand, tands, len: el.len };
      if (el.xt) {
        const x = (prj.xtalks ?? []).find((q) => q.id === el.xt!.ref);
        if (!x) info.xtWarn = tl('Das Crosstalk-Profil des Aggressors gibt es nicht mehr – bleibt unberücksichtigt');
        else {
          const xe = xtalkEffective(x, shared);
          // the victim's layer: on neighbouring layers the second one
          const vl = xe.idx2 ?? xe.idx;
          info.xt = { label: xtalkName(x, shared), layerText: vl !== null ? name(vl) : '' };
          const vd = victimOf(xe.params).diff;
          if (vd !== p.diff) info.xtWarn = tl`Das Opfer im Crosstalk-Profil ist ${mode(vd)}, der Kanal ${mode(p.diff)} – bleibt unberücksichtigt`;
          else {
            if (vl !== null && eff.idx !== null && vl !== eff.idx && vl !== eff.idx2) info.xtWarn = tl`Das Opfer im Crosstalk-Profil liegt auf ${name(vl)}, die Leiterbahn auf ${name(eff.idx)}`;
            else if (xe.error) info.xtWarn = tl`Crosstalk-Profil, Verknüpfung: ${xe.error}`;
            info.input.xt = { key: 'xs:' + geomKey(xe.params), params: xe.params, len: Math.min(el.xt.len, el.len), dir: el.xt.dir };
          }
        }
      }
    } else if (el.kind === 'via') {
      const v = prj.vias.find((x) => x.id === el.ref);
      if (!v) return { ...info, label: tl('Profil fehlt'), error: tl('Das Via-Profil gibt es nicht mehr – ein anderes wählen') };
      const { stack, params } = viaEffective(v, shared);
      info.label = v.name || viaAutoName({ params }, stack);
      if (params.diff !== p.diff) info.error = tl`Das Profil ist ${mode(params.diff)}, der Kanal ${mode(p.diff)}`;
      const sn = (i: number) => stack.cu[i]?.name ?? `L${i + 1}`;
      if (v.mode === 'shared') {
        info.layerIn = params.entry;
        info.layerOut = params.exit;
        info.layerText = `${sn(params.entry)} → ${sn(params.exit)}`;
      } else info.layerText = tl`${sn(params.entry)} → ${sn(params.exit)} (eigener Aufbau)`;
      info.input = { kind: 'via', key: viaKey(stack, params), stack, params };
    } else if (el.kind === 'line') {
      info.label = el.name || tl('Leitung');
      info.tand = el.tand;
      info.input = { kind: 'line', z: p.diff ? el.z / 2 : el.z, eeff: el.eeff, len: el.len, tand: el.tand, ac: el.ac, ...(el.stub ? { stub: true } : {}) };
    } else {
      info.label = el.name || tl('Bauteil');
      info.input = { kind: 'part', c: el.c, l: el.l, r: el.r };
    }
    // the path has to continue on the layer where the previous element ended
    if (info.layerIn !== null && cur !== null && info.layerIn !== cur && !info.error)
      info.warn = tl`${el.kind === 'via' ? tl('Beginnt') : tl('Liegt')} auf ${name(info.layerIn)}, das Element davor endet auf ${name(cur)}`;
    if (info.layerOut !== null) cur = info.layerOut;
    else if (el.kind === 'via') cur = null;
    return info;
  });
  return { items, ok: items.every((i) => !i.error && i.input) };
}

// ---------------------------------------------------------------- models
/** a trace's line figures, with its conductors */
export type TraceModel = TraceSummary & { cond?: CondModel; diel?: DielShares };

export interface ElModels {
  trace: (key: string) => TraceModel | undefined;
  via: (key: string) => ModeLine | undefined;
  /** solved cross-sections of crosstalk profiles */
  xtalk?: (key: string) => XtSol | undefined;
}

/** the segment of an element, or null while its model is missing */
export function segOf(inp: ElInput, m: ElModels, p: Pick<ChannelParams, 'diff' | 'cond' | 'sigma' | 'rq'> & Partial<Pick<ChannelParams, 'fRef'>>): Seg | null {
  const sigma = p.sigma * 1e6;
  if (inp.kind === 'line') {
    const seg: Seg = { kind: 'line', z: inp.z, eeff: inp.eeff, len: inp.len, tand: inp.tand, fRef: p.fRef, ...(inp.stub ? { shunt: true } : {}) };
    // the given attenuation at 1 GHz: R = 2·Z·α, as from a surface with ∂L/∂n = R·μ0/Rs (smooth, so ∝ √f)
    if (p.cond && inp.ac > 0) seg.cond = { dLdn: (2 * inp.z * (inp.ac / (20 / Math.LN10)) * MU0) / Math.sqrt((Math.PI * 1e9 * MU0) / sigma), area: 0, sigma, rq: 0 };
    return seg;
  }
  if (inp.kind === 'part') return { kind: 'part', c: inp.c * 1e-12, l: inp.l * 1e-9, r: inp.r };
  if (inp.kind === 'via') {
    const line = m.via(inp.key);
    return line ? { kind: 'via', line } : null;
  }
  const s = m.trace(inp.key);
  if (!s) return null;
  const z = p.diff ? s.zodd : s.z0, eeff = p.diff ? s.eeffOdd : s.eeff;
  if (z === undefined || eeff === undefined) return null;
  // the dielectric loss weights each dielectric's tanδ with its share of the field energy; air has none
  const seg: Seg = { kind: 'line', z, eeff, len: inp.len, tand: s.diel ? effTand(s.diel, inp.tands) : inp.tand, fRef: p.fRef };
  const dLdn = p.diff ? s.cond?.dLdnOdd : s.cond?.dLdn;
  if (p.cond && s.cond && dLdn !== undefined) seg.cond = { dLdn, area: s.cond.area, sigma, rq: p.rq };
  return seg;
}

/** a short key for a channel result: its settings and everything its elements are computed from */
export function channelKey(p: ChannelParams, inputs: ElInput[]): string {
  const text = JSON.stringify([{ ...p, elements: p.elements.length }, inputs]);
  // FNV-1a, two lanes
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return `ch:${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

/** "L1 → Via → L6 · Diff" */
export function channelAutoName(p: ChannelParams, items: ElInfo[]): string {
  if (!items.length) return tl`Leerer Kanal · ${p.diff ? 'Diff' : 'SE'}`;
  const tok = items.map((i) => (i.el.kind === 'trace' ? i.layerText || tl('LB') : i.el.kind === 'via' ? 'Via' : i.label));
  const short = tok.length > 5 ? [...tok.slice(0, 2), '…', ...tok.slice(-2)] : tok;
  return `${short.join(' → ')} · ${p.diff ? 'Diff' : 'SE'}`;
}

const dec = (v: number, d = 3) => String(Number(v.toPrecision(d)));

/** the chain as text: "L1 30 mm → Via L1 → L6 → L6 25 mm" (lengths with the given formatter) */
export function chainText(items: ElInfo[], diff: boolean, L: (mm: number) => string): string {
  return items
    .map((i) => {
      const e = i.el;
      if (e.kind === 'trace') return `${i.layerText || i.label} ${L(e.len)}`;
      if (e.kind === 'via') return `Via ${i.layerText || i.label}`;
      if (e.kind === 'line') return `${e.stub ? tl('Stich') + ' ' : ''}${i.label} ${L(e.len)} (${dec(e.z, 4)} Ω${diff ? ' diff' : ''})`;
      const v = [e.c ? `${dec(e.c)} pF` : '', e.l ? `${dec(e.l)} nH` : '', e.r ? `${dec(e.r)} Ω` : ''].filter(Boolean).join(', ');
      return `${i.label}${v ? ` (${v})` : ''}`;
    })
    .join(' → ');
}

/** total length of the traces and lines (mm) */
export const channelLength = (p: ChannelParams): number => p.elements.reduce((a, e) => a + (e.kind === 'trace' || (e.kind === 'line' && !e.stub) ? e.len : 0), 0);

