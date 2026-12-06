import type { Stackup } from '../suite/stackup';
import type { ViaParams, ViaResult } from './types';
import type { ViaTargetKey, ViaTargetResult } from './batch';
import type { Field3D } from './field3d';

export type ViaRequest =
  | { type: 'solve'; id: number; stack: Stackup; params: ViaParams; levels: number[] }
  | { type: 'target'; id: number; stack: Stackup; params: ViaParams; key: ViaTargetKey; target: number; levels: number[] }
  | { type: 'field3d'; id: number; stack: Stackup; params: ViaParams; precision: 'standard' | 'high' | 'max' };

export type ViaResponse =
  | { type: 'result'; id: number; result: ViaResult }
  | { type: 'targetStep'; id: number; x: number; z: number }
  | { type: 'target'; id: number; result: ViaTargetResult }
  | { type: 'field3d'; id: number; field: Field3D }
  | { type: 'error'; id: number; message: string };
