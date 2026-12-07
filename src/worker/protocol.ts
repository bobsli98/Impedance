import type { Params, Structure } from '../core/types';
import type { TaskSpec, TaskResult } from '../core/solve';
import type { Quantity } from '../core/compute';
import type { NumKey } from '../app/paramDefs';
import type { SweepPoint, TargetResult, Sensitivity } from '../core/batch';
import type { HatchPart, HatchPartResult, HatchLevel } from '../core/hatch';

export type WorkerRequest =
  | { type: 'task'; id: number; st: Structure; spec: TaskSpec }
  | { type: 'hatch'; id: number; params: Params; part: HatchPart; level: HatchLevel; field?: boolean }
  | { type: 'sweep'; id: number; params: Params; key: NumKey; values: number[]; indices: number[]; levels: [number, number]; quantity: Quantity }
  | { type: 'target'; id: number; params: Params; key: NumKey; quantity: Quantity; target: number; levels: [number, number] }
  | { type: 'sens'; id: number; params: Params; keys: NumKey[]; quantity: Quantity; levels: [number, number]; nominal?: boolean };

export type WorkerResponse =
  | { type: 'task'; id: number; result: TaskResult }
  | { type: 'hatch'; id: number; result: HatchPartResult }
  | { type: 'sweepPoint'; id: number; index: number; point: SweepPoint }
  | { type: 'targetStep'; id: number; x: number; z: number }
  | { type: 'target'; id: number; result: TargetResult }
  | { type: 'sens'; id: number; result: Sensitivity }
  | { type: 'nominal'; id: number; z: number }
  | { type: 'done'; id: number }
  | { type: 'error'; id: number; message: string };
