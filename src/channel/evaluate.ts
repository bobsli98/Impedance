// The shown channel, evaluated: its elements resolved against the project,
// their models (as far as computed), and with all of them the analysis.

import type { Project, XtalkProfile } from '../suite/project';
import type { Stackup } from '../suite/stackup';
import { analyseChannel, channelZ0, type ChannelAnalysis } from '../suite/summaries';
import { chainSweep, lineLoss, segDelay, segZ, segWindows, withoutCond, type ChSweep, type Seg } from './model';
import { channelKey, resolveChannel, segOf, type ElInfo, type ElModels } from './resolve';
import type { ChannelParams } from './types';
import type { XtIn } from './xt';
import { tl } from '../i18n';

export interface ElState extends ElInfo {
  seg: Seg | null;
  /** the model is being computed */
  pending: boolean;
  /** impedance as shown (differential for pairs), null for parts */
  z: number | null;
  /** one-way delay (ps) */
  delay: number | null;
  /** reflection where it starts, against what is before it */
  gamma: number | null;
  /** attenuation at the Nyquist frequency (dB), lines only: all of it and that of the conductors */
  loss: { total: number; cond: number } | null;
  /** the aggressor's cross-section is being solved */
  xtPending: boolean;
  /** the aggressor counts (its cross-section is there) */
  xtUsed: boolean;
}

export interface ChEval {
  params: ChannelParams;
  items: ElState[];
  /** port impedance per line */
  z0: number;
  /** shown impedances are this many times the per-line ones */
  zk: number;
  /** the first error, "Via 2: …" */
  error?: string;
  /** everything computed */
  complete: boolean;
  key: string;
  an?: ChannelAnalysis;
  sweep?: ChSweep;
  /** the same without conductor losses, when there are any */
  sweep0?: ChSweep;
  /** one-way time windows of the elements (ps), when complete */
  windows?: { t0: number; t1: number }[];
}

export function evaluate(
  p: ChannelParams,
  prj: Pick<Project, 'traces' | 'vias'> & { xtalks?: XtalkProfile[] },
  shared: Stackup,
  models: ElModels & { isPending: (k: string) => boolean; error: (k: string) => string | undefined },
): ChEval {
  const r = resolveChannel(p, prj, shared);
  const z0 = channelZ0(p);
  const zk = p.diff ? 2 : 1;
  let prevZ: number | null = z0;
  const xts: XtIn[] = [];
  let xtWait = false;
  const items: ElState[] = r.items.map((info) => {
    const inp = info.input;
    // the aggressor: its solved cross-section, or why it is left out
    let xtPending = false, xtUsed = false;
    let xtWarn = info.xtWarn;
    if (inp?.kind === 'trace' && inp.xt && !info.error) {
      const sol = models.xtalk?.(inp.xt.key);
      const failed = models.error(inp.xt.key);
      if (sol) {
        xts.push({ id: info.el.id, key: inp.xt.key, sol, len: inp.xt.len, dir: inp.xt.dir });
        xtUsed = true;
      }
      else if (failed) xtWarn = tl`Der Querschnitt des Aggressors ließ sich nicht berechnen (${failed}) – bleibt unberücksichtigt`;
      else xtWait = xtPending = true;
    }
    const seg = inp && !info.error ? segOf(inp, models, p) : null;
    const key = inp && (inp.kind === 'trace' || inp.kind === 'via') ? inp.key : '';
    const failed = key ? models.error(key) : undefined;
    const error = info.error ?? (failed ? tl`Konnte nicht berechnet werden: ${failed}` : undefined);
    const zs = seg ? segZ(seg) : null;
    const gamma = zs !== null && prevZ !== null ? (zs - prevZ) / (zs + prevZ) : null;
    if (zs !== null) prevZ = zs;
    else if (!seg || seg.kind !== 'part') prevZ = null;
    return {
      ...info,
      error,
      xtWarn,
      seg,
      pending: (!!key && !seg && !error && models.isPending(key)) || xtPending,
      xtPending,
      xtUsed,
      z: zs !== null ? zs * zk : null,
      // a part without L and C has no delay to speak of
      delay: seg && !(seg.kind === 'part' && segDelay(seg) === 0) && !(seg.kind === 'line' && seg.shunt) ? segDelay(seg) : null,
      gamma,
      loss: seg?.kind === 'line' && !seg.shunt ? lineLoss(seg, p.rate / 2) : null,
    };
  });
  const bad = items.find((i) => i.error);
  const error = !p.elements.length ? tl('Der Kanal ist leer') : bad ? `${bad.kindLabel} ${items.indexOf(bad) + 1}: ${bad.error}` : undefined;
  const complete = !error && items.every((i) => i.seg) && !xtWait;
  const ev: ChEval = { params: p, items, z0, zk, error, complete, key: '' };
  if (!complete) return ev;
  const segs = items.map((i) => i.seg!);
  ev.key = channelKey(p, items.map((i) => i.input!));
  ev.an = analyseChannel(segs, p, ev.key, true, xts);
  ev.sweep = chainSweep(segs, p.fMax, z0);
  if (segs.some((x) => x.kind === 'line' && x.cond)) ev.sweep0 = chainSweep(withoutCond(segs), p.fMax, z0);
  ev.windows = segWindows(segs);
  return ev;
}
