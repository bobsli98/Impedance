// One worker for the report's missing results, jobs run one after another.

import type { ReportJob } from './report.worker';
import type { TraceSummary, ViaSummary, XtalkSummary, ChannelSummary } from './project';
import { tl, workerName } from '../i18n';

type Reply = { id: number; ok: true; summary: TraceSummary | ViaSummary | XtalkSummary | ChannelSummary } | { id: number; ok: false; error: string };
type Job = ReportJob extends infer J ? (J extends { id: number } ? Omit<J, 'id'> : never) : never;

export class ReportRunner {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, (r: Reply) => void>();

  run(job: Job): Promise<Reply> {
    if (!this.worker) {
      this.worker = new Worker(new URL('./report.worker.ts', import.meta.url), { type: 'module', name: workerName() });
      this.worker.onmessage = (e: MessageEvent<Reply>) => {
        const f = this.pending.get(e.data.id);
        this.pending.delete(e.data.id);
        f?.(e.data);
      };
    }
    const id = ++this.seq;
    return new Promise((res) => {
      this.pending.set(id, res);
      this.worker!.postMessage({ ...job, id });
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const f of this.pending.values()) f({ id: 0, ok: false, error: tl('abgebrochen') });
    this.pending.clear();
  }
}
