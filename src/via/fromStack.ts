// Via types of the shared stackup (layer stack tab) as parameters of the via tool.
import { tl } from '../i18n';
import type { Stackup, StackVia } from '../suite/stackup';
import type { ViaParams } from './types';

/** the via types of the build-up whose layers are there, with their span */
export function stackVias(s: Stackup): { v: StackVia; a: number; b: number; micro: boolean }[] {
  const ids = s.cu.map((c) => c.id);
  return (s.doc?.vias ?? []).flatMap((v) => {
    const i = ids.indexOf(v.from), j = ids.indexOf(v.to);
    if (i < 0 || j < 0 || i === j) return [];
    const a = Math.min(i, j), b = Math.max(i, j);
    // as in the layer stack tab: marked microvia, or one layer deep unless marked drilled
    const micro = v.kind === 'microvia' || (v.kind !== 'drilled' && b - a === 1);
    return [{ v, a, b, micro }];
  });
}

/**
 * Kind, span and drill of a via type; pad, antipad and the return vias keep
 * their ring and clearance, or start from usual values when the via changes
 * between drilled and laser-drilled. Entry and exit stay where they are; the
 * via tool moves them to the nearest signal layers inside the span.
 */
export function viaFromStack(s: Stackup, id: string, cur: ViaParams): Partial<ViaParams> | null {
  const x = stackVias(s).find((y) => y.v.id === id);
  if (!x) return null;
  const n = s.cu.length;
  const kind: ViaParams['kind'] = x.micro ? 'micro' : x.a === 0 && x.b === n - 1 ? 'through' : 'blind';
  const same = (cur.kind === 'micro') === x.micro;
  const drill = x.v.drill;
  const pad = drill + (same ? Math.max(0.05, cur.pad - cur.drill) : x.micro ? 0.15 : 0.25);
  const antipad = pad + (same ? Math.max(0.05, cur.antipad - cur.pad) : x.micro ? 0.25 : 0.3);
  return {
    kind,
    from: x.a,
    to: x.b,
    drill,
    pad,
    antipad,
    gndDrill: same ? cur.gndDrill : drill,
    bdTop: false,
    bdBot: false,
  };
}

/** "TH · L1–L4 · Ø 0.3 mm" for the list */
export function stackViaLabel(s: Stackup, x: ReturnType<typeof stackVias>[number], len: (mm: number) => string): string {
  const kind = x.micro ? 'Microvia' : x.a === 0 && x.b === s.cu.length - 1 ? tl('durchgehend') : 'Blind/Buried';
  return `${x.v.name || 'Via'} · ${s.cu[x.a].name}–${s.cu[x.b].name} · ${kind} · Ø ${len(x.v.drill)}`;
}
