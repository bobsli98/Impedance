/// <reference lib="webworker" />
// Reads an IPC-2581 file and analyses it (load.ts) away from the page. The
// file never leaves the browser.

import { fileText } from './ipc2581';
import { loadBoard, type BoardData } from './load';
import { tl } from '../i18n';

export type { BoardData };
export type BoardRequest = { file: Blob; name: string };

export type BoardResponse =
  | { kind: 'progress'; stage: string; f: number }
  | { kind: 'done'; data: BoardData; ms: number }
  | { kind: 'error'; error: string };

const post = (m: BoardResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (ev: MessageEvent<BoardRequest>) => {
  const t0 = performance.now();
  try {
    const { file, name } = ev.data;
    post({ kind: 'progress', stage: tl('Datei lesen'), f: 0 });
    const text = await fileText(await file.arrayBuffer());
    const data = loadBoard(text, name, (stage, f) => post({ kind: 'progress', stage, f }));
    const { traces, runs, rasters } = data;
    const tr: Transferable[] = [
      ...rasters.map((r) => r.buffer),
      traces.layer.buffer, traces.net.buffer, traces.xy.buffer, traces.w.buffer, traces.path.buffer,
      ...Object.values(runs).filter((v): v is Float32Array => ArrayBuffer.isView(v)).map((v) => v.buffer),
    ];
    post({ kind: 'done', data, ms: performance.now() - t0 }, tr);
  } catch (e) {
    post({ kind: 'error', error: String((e as Error).message ?? e) });
  }
};
