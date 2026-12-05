import type { Stackup } from '../suite/stackup';
import type { ViaParams, ViaResult } from './types';
import type { ViaTargetKey, ViaTargetResult } from './batch';

export type ViaRequest =
  | { type: 'solve'; id: number; stack: Stackup; params: ViaParams; levels: number[]; field: boolean }
  | { type: 'target'; id: number; stack: Stackup; params: ViaParams; key: ViaTargetKey; target: number; levels: number[] };

export type ViaResponse =
  | { type: 'result'; id: number; result: ViaResult }
  | { type: 'targetStep'; id: number; x: number; z: number }
  | { type: 'target'; id: number; result: ViaTargetResult }
  | { type: 'error'; id: number; message: string };
