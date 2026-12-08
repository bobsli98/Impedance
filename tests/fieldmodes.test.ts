import { describe, test, expect, afterEach } from 'vitest';
import { setLang } from '../src/i18n';
import { fieldModes } from '../src/core/solve';
import { modeVoltage, potentialRange } from '../src/ui/fieldTools';
import type { FieldData } from '../src/core/types';

afterEach(() => setLang('de'));

// the views tell the excitations apart by their voltages: the names are translated
const fieldOf = (): FieldData => {
  const modes = fieldModes(2);
  return { modeNames: modes.map((m) => m.name), modeW: modes.map((m) => m.w) } as unknown as FieldData;
};

describe('field modes in every language', () => {
  for (const l of ['de', 'en'] as const) {
    test(`${l}: differential is + and −, common mode +, one conductor 1 V and 0`, () => {
      setLang(l);
      const f = fieldOf();
      expect([modeVoltage(f, 0, 1), modeVoltage(f, 0, 2)]).toEqual([0.5, -0.5]);
      expect([modeVoltage(f, 1, 1), modeVoltage(f, 1, 2)]).toEqual([0.5, 0.5]);
      expect([modeVoltage(f, 2, 1), modeVoltage(f, 2, 2)]).toEqual([1, 0]);
      expect([0, 1, 2].map((m) => potentialRange(f, m))).toEqual([[-0.5, 0.5], [0, 0.5], [0, 1]]);
    });
  }
});
