/// <reference lib="webworker" />
// Solves whole cross-sections (sweep points, spacing search, report).
import { solveX } from './solve';
import type { XParams, XLayout } from './types';

export type XWorkerRequest = { id: number; params: XParams; levels: number[] };
export type XWorkerResponse =
  | { id: number; ok: true; C: number[]; Cv: number[]; relErr: number; layout: XLayout }
  | { id: number; ok: false; error: string };

self.onmessage = (ev: MessageEvent<XWorkerRequest>) => {
  const { id, params, levels } = ev.data;
  let msg: XWorkerResponse;
  try {
    const r = solveX(params, levels);
    msg = { id, ok: true, C: r.C, Cv: r.Cv, relErr: r.relErr, layout: r.layout };
  } catch (e) {
    msg = { id, ok: false, error: String((e as Error).message ?? e) };
  }
  (self as unknown as Worker).postMessage(msg);
};
