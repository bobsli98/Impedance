// Computes the profiles for the report that have no current result.

import { compute } from '../core/compute';
import { computeVia } from '../via/compute';
import type { Params } from '../core/types';
import type { ViaParams } from '../via/types';
import type { Stackup } from './stackup';
import { traceSummary, viaSummary, xtalkSummary, analyseChannel } from './summaries';
import type { XParams } from '../xtalk/types';
import { solveX } from '../xtalk/solve';
import { analyse } from '../xtalk/mtl';
import type { ChannelParams } from '../channel/types';
import { segOf, type ElInput, type TraceModel } from '../channel/resolve';
import { condModel } from '../channel/loss';
import type { ModeLine } from '../via/types';

export type ReportJob =
  | { id: number; kind: 'trace'; key: string; params: Params; levels: [number, number] }
  | { id: number; kind: 'via'; key: string; stack: Stackup; params: ViaParams; levels: number[] }
  | { id: number; kind: 'xtalk'; key: string; params: XParams; levels: number[] }
  | { id: number; kind: 'channel'; key: string; params: ChannelParams; inputs: ElInput[]; traceLevels: [number, number]; viaLevels: number[] };

// models shared by the channels of one report
const traceModels = new Map<string, TraceModel>();
const viaModels = new Map<string, ModeLine>();

function channel(j: Extract<ReportJob, { kind: 'channel' }>) {
  for (const inp of j.inputs) {
    if (inp.kind === 'trace' && !traceModels.has(inp.key)) traceModels.set(inp.key, { ...traceSummary(compute(inp.params, j.traceLevels), inp.key, true), cond: condModel(inp.params, j.traceLevels) });
    if (inp.kind === 'via' && !viaModels.has(inp.key)) viaModels.set(inp.key, computeVia(inp.stack, inp.params, j.viaLevels).odd);
  }
  const m = { trace: (k: string) => traceModels.get(k), via: (k: string) => viaModels.get(k) };
  const segs = j.inputs.map((inp) => segOf(inp, m, j.params));
  if (segs.some((s) => !s)) throw new Error('Ein Element des Kanals ließ sich nicht berechnen');
  return analyseChannel(segs.map((s) => s!), j.params, j.key, true).summary;
}

function summarise(j: ReportJob) {
  if (j.kind === 'trace') return traceSummary(compute(j.params, j.levels), j.key, true);
  if (j.kind === 'via') return viaSummary(computeVia(j.stack, j.params, j.levels), j.params, j.key, true);
  if (j.kind === 'channel') return channel(j);
  const sol = solveX(j.params, j.levels);
  return xtalkSummary(sol, analyse(sol.C, sol.Cv, sol.layout, j.params).fig, j.key, true);
}

self.onmessage = (e: MessageEvent<ReportJob>) => {
  const j = e.data;
  try {
    const summary = summarise(j);
    (self as unknown as Worker).postMessage({ id: j.id, ok: true, summary });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: j.id, ok: false, error: String((err as Error).message ?? err) });
  }
};
