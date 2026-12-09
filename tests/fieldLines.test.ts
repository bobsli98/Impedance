import { describe, test, expect } from 'vitest';
import { compute } from '../src/core/compute';
import { buildStructure } from '../src/core/structure';
import { SampleGrid, fieldLines } from '../src/ui/fieldTools';
import { niceTicks } from '../src/ui/chart';
import { DEFAULT_PARAMS } from '../src/app/defaults';

describe('field lines in a zoomed view', () => {
  const p = { ...DEFAULT_PARAMS, diff: true };
  const st = buildStructure(p);
  const f = compute(p, [1], true).field!;
  const [a, b] = st.traces.filter((t) => !t.ground).sort((u, v) => u.cx - v.cx);
  const grid = (x0: number, x1: number, y0: number, y1: number) => new SampleGrid(f, st, 0, { x0, x1, y0, y1 }, (x1 - x0) / 600);

  test('one trace of the pair out of view: lines from the other, and the drawing ends', () => {
    // zoomed onto the outer edge of the right trace: the left one sends no flux into the view
    const x = b.cx + b.wb / 2;
    expect(a.cx + a.wb / 2).toBeLessThan(x - 0.05);
    const lines = fieldLines(grid(x - 0.05, x + 0.05, b.yb - 0.05, b.yb + 0.08), st, f, 0, 36);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThan(80);
    expect(lines.every((l) => l.sign === Math.sign(lines[0].sign))).toBe(true);
  });

  test('no trace in view: no lines', () => {
    expect(fieldLines(grid(b.cx + 2, b.cx + 2.1, 0.01, 0.05), st, f, 0, 36)).toEqual([]);
  });

  test('the whole pair in view: lines from both', () => {
    const lines = fieldLines(grid(-1, 1, -0.05, 0.6), st, f, 0, 36);
    expect(new Set(lines.map((l) => l.sign))).toEqual(new Set([1, -1]));
  });
});

test('axis ticks end for huge, tiny and infinite ranges', () => {
  expect(niceTicks(0, 10)).toEqual([0, 2, 4, 6, 8, 10]);
  // the step is lost in the rounding of the values: still a handful
  expect(niceTicks(1e17, 1e17 + 50).length).toBeLessThanOrEqual(60);
  expect(niceTicks(0, Infinity)).toEqual([0]);
  expect(niceTicks(5, 5)).toEqual([5]);
});
