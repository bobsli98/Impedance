// Compact results stored with the profiles and used by the report.

import type { ComputeResult } from '../core/compute';
import type { ViaResult, ViaParams } from '../via/types';
import { sParams, dB } from '../via/line';
import type { TraceSummary, ViaSummary } from './project';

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
