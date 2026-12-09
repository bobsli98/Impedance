// A net of the layout check handed to the channel tool: its path as a chain
// of lines (netpath.ts makes it) in the address, '#net=' and base64 JSON, the
// way the trace tool's shared links carry their parameters. The channel tool
// opens it as a channel of its own.

export interface ChainLine {
  name: string;
  z: number;
  eeff: number;
  len: number;
  tand: number;
  /** conductor attenuation at 1 GHz (dB/m) */
  ac: number;
  /** an open stub hanging off the path */
  stub: boolean;
}

export interface NetLink {
  name: string;
  diff: boolean;
  zRef: number;
  zRefDiff: number;
  rise: number;
  lines: ChainLine[];
}

/** the channel tool opened with the net's chain as a new channel */
export function channelHref(l: NetLink): string {
  const json = JSON.stringify({
    v: 1,
    n: l.name,
    d: l.diff ? 1 : 0,
    z: [l.zRef, l.zRefDiff],
    r: l.rise,
    e: l.lines.map((x) => [x.name, x.z, x.eeff, x.len, x.tand, x.ac, x.stub ? 1 : 0]),
  });
  const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `./channel.html#net=${b64}`;
}

/** read back what channelHref wrote (the values unchecked: the channel tool sanitizes them) */
export function readNetLink(hash: string): NetLink | null {
  const m = hash.match(/(?:#|&)net=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try {
    const b = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const o = JSON.parse(decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4)))));
    if (o?.v !== 1 || !Array.isArray(o.e)) return null;
    return {
      name: String(o.n ?? ''),
      diff: o.d === 1,
      zRef: Number(o.z?.[0]),
      zRefDiff: Number(o.z?.[1]),
      rise: Number(o.r),
      lines: (o.e as unknown[]).filter(Array.isArray).map((x) => {
        const a = x as unknown[];
        return { name: String(a[0] ?? ''), z: Number(a[1]), eeff: Number(a[2]), len: Number(a[3]), tand: Number(a[4]), ac: Number(a[5]), stub: a[6] === 1 };
      }),
    };
  } catch {
    return null;
  }
}

