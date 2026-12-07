// Compact results stored with the profiles and used by the report.

import type { ComputeResult } from '../core/compute';
import type { ViaResult, ViaParams } from '../via/types';
import { sParams, dB } from '../via/line';
import type { TraceSummary, ViaSummary, XtalkSummary, ChannelSummary } from './project';
import type { ChannelParams } from '../channel/types';
import { chainS, chainTime, eyeOf, segDelay, zOfRho, dB as dBc, type Seg, type ChTime, type Eye } from '../channel/model';
import type { XSolve } from '../xtalk/types';
import type { XFigures } from '../xtalk/mtl';
import { crosstalk, type XtIn, type XtResult } from '../channel/xt';

export function traceSummary(r: ComputeResult, key: string, precise: boolean): TraceSummary {
  const b = r.best;
  return {
    key,
    precise,
    diff: b.nCond === 2,
    z0: b.z0,
    eeff: b.eeff,
    zdiff: b.zdiff,
    zcomm: b.zcomm,
    zodd: b.zodd,
    zeven: b.zeven,
    eeffOdd: b.eeffOdd,
    eeffEven: b.eeffEven,
    relErr: r.relErr,
    ...(r.hatch ? { zSolid: r.hatch.solid.nCond === 2 ? r.hatch.solid.zdiff : r.hatch.solid.z0 } : {}),
  };
}

export function viaSummary(r: ViaResult, p: ViaParams, key: string, precise: boolean): ViaSummary {
  const sp = sParams(r.odd, p.fEval, r.diff ? p.zRefDiff / 2 : p.zRef);
  return {
    key,
    precise,
    diff: r.diff,
    zvia: r.zvia,
    zcm: r.zcm,
    L: r.L,
    C: r.C,
    delay: r.delay,
    fStub: isFinite(r.fStub) ? r.fStub : 0,
    stubLen: r.stubLen,
    s21: dB(sp.s21),
    s11: dB(sp.s11),
    fEval: p.fEval,
    relErr: r.relErr,
  };
}

export function xtalkSummary(sol: Pick<XSolve, 'layout' | 'relErr'>, f: XFigures, key: string, precise: boolean): XtalkSummary {
  return {
    key,
    precise,
    diff: sol.layout.aggDiff,
    vicDiff: sol.layout.vicDiff,
    next: f.next,
    fext: f.fext,
    zA: f.zA,
    zV: f.zV,
    kb: f.coupling.kb,
    td: f.td,
    relErr: sol.relErr,
  };
}

/** port impedance per line of a channel (half the differential one for pairs) */
export const channelZ0 = (p: Pick<ChannelParams, 'diff' | 'zRef' | 'zRefDiff'>): number => (p.diff ? p.zRefDiff / 2 : p.zRef);

export interface ChannelAnalysis {
  time: ChTime;
  eye: Eye;
  summary: ChannelSummary;
  /** the aggressors' noise at port 2, when there are any */
  xt?: XtResult;
}

/** time responses, eye and the figures of a channel (with the crosstalk of its aggressors) */
export function analyseChannel(segs: Seg[], p: ChannelParams, key: string, precise: boolean, xts: XtIn[] = []): ChannelAnalysis {
  const z0 = channelZ0(p);
  const k = p.diff ? 2 : 1;
  const fN = p.rate / 2;
  const s = chainS(segs, fN, z0);
  const time = chainTime(segs, z0, p.rise);
  const delay = segs.reduce((a, x) => a + segDelay(x), 0);
  // the impedance along the channel: the TDR over its round trip
  let zmin = Infinity, zmax = -Infinity;
  time.t.forEach((t, i) => {
    if (t < 0 || t > 2 * delay) return;
    const z = zOfRho(time.rho[i], z0) * k;
    zmin = Math.min(zmin, z);
    zmax = Math.max(zmax, z);
  });
  if (!isFinite(zmin)) zmin = zmax = z0 * k;
  const eye = eyeOf(time, 1000 / p.rate);
  const summary: ChannelSummary = { key, precise, diff: p.diff, il: dBc(s.s21), rl: dBc(s.s11), fN, zmin, zmax, delay, eyeH: eye.height, eyeW: eye.width, ui: eye.ui };
  if (!xts.length) return { time, eye, summary };
  const xt = crosstalk(xts, p.rise, eye.ui);
  summary.xt = xt.x;
  summary.eyeHX = eye.height > 0 ? Math.max(0, eye.height - xt.x) : 0;
  return { time, eye, summary, xt };
}
