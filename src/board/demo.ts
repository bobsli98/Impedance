// A small example board, written as an IPC-2581 file so that it goes through
// the same reader as a real one. Four layers; on it, on purpose, the faults
// the check looks for: a slot in the ground plane under a clock line, a split
// supply plane under a bus line, a line that leaves its plane, a neck-down, a
// differential pair that parts, a line along the edge of the plane, a pair
// through the pads of its coupling capacitors, a test point on a branch and a
// piece of trace left over that ends open. The lines end on pins as narrow as
// they are.

const f = (v: number) => String(Math.round(v * 10000) / 10000);

function poly(tag: 'Polygon' | 'Cutout', pts: [number, number][]): string {
  const p = [...pts, pts[0]];
  return `<${tag}><PolyBegin x="${f(p[0][0])}" y="${f(p[0][1])}"/>${p
    .slice(1)
    .map(([x, y]) => `<PolyStepSegment x="${f(x)}" y="${f(y)}"/>`)
    .join('')}</${tag}>`;
}
const rect = (tag: 'Polygon' | 'Cutout', x0: number, y0: number, x1: number, y1: number) =>
  poly(tag, [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]);
/** a circle as a polygon (for antipads) */
const disc = (tag: 'Cutout', x: number, y: number, r: number) =>
  poly(
    tag,
    Array.from({ length: 16 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 8), y + r * Math.sin((i * Math.PI) / 8)] as [number, number]),
  );

function line(net: string, w: string, pts: [number, number][]): string {
  return `<Set net="${net}"><Features><Location x="0" y="0"/><Polyline><PolyBegin x="${f(pts[0][0])}" y="${f(pts[0][1])}"/>${pts
    .slice(1)
    .map(([x, y]) => `<PolyStepSegment x="${f(x)}" y="${f(y)}"/>`)
    .join('')}<LineDescRef id="${w}"/></Polyline></Features></Set>`;
}
const pad = (net: string, x: number, y: number) =>
  `<Set net="${net}" padUsage="VIA"><Pad><Location x="${f(x)}" y="${f(y)}"/><StandardPrimitiveRef id="VIAPAD"/></Pad></Set>`;
/** a component pad: a rectangle, or a circle when h is left out */
const smd = (net: string, x: number, y: number, w: number, h?: number) =>
  `<Set net="${net}"><Pad><Location x="${f(x)}" y="${f(y)}"/>${h === undefined ? `<Circle diameter="${f(w)}"/>` : `<RectCenter width="${f(w)}" height="${f(h)}"/>`}</Pad></Set>`;
/** a pin at the end of a horizontal line, hardly wider than the line */
const pin = (net: string, x: number, y: number, w: number) => smd(net, x, y, 0.6, w + 0.02);

export function demoBoard(): string {
  // signal vias: SDA from the top to the bottom, the stitching vias of the ground plane
  const sdaVia: [number, number] = [10, 10];
  const gndVias: [number, number][] = [
    [4, 4], [56, 4], [4, 36], [56, 36], [30, 4], [30, 36], [20, 25], [44, 26],
  ];
  const antipads = (layerNet: string) => (layerNet === 'GND' ? [sdaVia] : [sdaVia, ...gndVias]);

  const top = [
    // over the slot in the ground plane
    line('CLK', 'W36', [[5, 30], [55, 30]]),
    // into the corner where the ground plane is cut back
    line('DATA0', 'W36', [[5, 6.5], [56, 6.5]]),
    // a neck-down between two pads, and a test point on a branch
    line('RST', 'W36', [[5, 14], [16, 14]]),
    line('RST', 'W15', [[16, 14], [22, 14]]),
    line('RST', 'W36', [[22, 14], [36, 14]]),
    line('RST', 'W36', [[30, 14], [30, 16.6]]),
    smd('RST', 30, 16.6, 1.0),
    // a pair through its coupling capacitors: it spreads to their pads and goes on as other nets
    line('TX_P', 'W25', [[31, 27], [38.5, 27], [39.1, 26.6], [40, 26.6]]),
    line('TX_N', 'W25', [[31, 27.45], [38.5, 27.45], [39.1, 27.85], [40, 27.85]]),
    // (0603: pads 0.9 mm long, 0.8 mm wide)
    smd('TX_P', 40, 26.6, 0.9, 0.8),
    smd('TX_N', 40, 27.85, 0.9, 0.8),
    smd('TXC_P', 41.6, 26.6, 0.9, 0.8),
    smd('TXC_N', 41.6, 27.85, 0.9, 0.8),
    line('TXC_P', 'W25', [[41.6, 26.6], [42.3, 26.6], [42.9, 27], [55, 27]]),
    line('TXC_N', 'W25', [[41.6, 27.85], [42.3, 27.85], [42.9, 27.45], [55, 27.45]]),
    // along the edge of the plane
    line('EN', 'W20', [[8, 37.7], [26, 37.7]]),
    // the differential pair: coupled, then the N line takes a way of its own
    line('USB_P', 'W25', [[5, 20], [55, 20]]),
    line('USB_N', 'W25', [[5, 20.45], [38, 20.45], [40.5, 17.5], [50, 17.5], [52.5, 20.45], [55, 20.45]]),
    // the top part of SDA, to its via
    line('SDA', 'W36', [[4, 10], sdaVia]),
    pad('SDA', ...sdaVia),
    ...gndVias.map((p) => pad('GND', ...p)),
    // the pins at the ends of the lines
    ...[[5, 30], [55, 30]].map(([x, y]) => pin('CLK', x, y, 0.36)),
    ...[[5, 6.5], [56, 6.5]].map(([x, y]) => pin('DATA0', x, y, 0.36)),
    ...[[5, 14], [36, 14]].map(([x, y]) => pin('RST', x, y, 0.36)),
    ...[[8, 37.7], [26, 37.7]].map(([x, y]) => pin('EN', x, y, 0.2)),
    ...[5, 55].flatMap((x) => [pin('USB_P', x, 20, 0.25), pin('USB_N', x, 20.45, 0.25)]),
    pin('TX_P', 31, 27, 0.25),
    pin('TX_N', 31, 27.45, 0.25),
    pin('TXC_P', 55, 27, 0.25),
    pin('TXC_N', 55, 27.45, 0.25),
    pin('SDA', 4, 10, 0.36),
  ];
  const bottom = [
    // across the split between +3V3 and +1V8; a piece left over from rerouting hangs open on it
    line('SDA', 'W36', [sdaVia, [52, 10]]),
    line('SDA', 'W36', [[40, 10], [40, 7.5]]),
    pad('SDA', ...sdaVia),
    pin('SDA', 52, 10, 0.36),
    ...gndVias.map((p) => pad('GND', ...p)),
  ];
  const plane = (net: string, x0: number, y0: number, x1: number, y1: number, cut: string) =>
    `<Set net="${net}"><Features><Location x="0" y="0"/><Contour>${rect('Polygon', x0, y0, x1, y1)}${cut}</Contour></Features></Set>`;
  const gnd = plane(
    'GND',
    2,
    2,
    58,
    38,
    // the slot, the cut-back corner, the antipad of the SDA via
    rect('Cutout', 28, 23, 28.8, 35) + rect('Cutout', 46, 2.5, 57.5, 11.5) + antipads('GND').map(([x, y]) => disc('Cutout', x, y, 0.55)).join(''),
  );
  const pwr =
    plane('+3V3', 2, 2, 30, 38, antipads('PWR').filter(([x]) => x < 30).map(([x, y]) => disc('Cutout', x, y, 0.55)).join('')) +
    plane('+1V8', 30.6, 2, 58, 38, antipads('PWR').filter(([x]) => x > 30.6).map(([x, y]) => disc('Cutout', x, y, 0.55)).join(''));
  const holes = [
    `<Set net="SDA"><Hole name="H1" diameter="0.3" platingStatus="VIA" plusTol="0" minusTol="0" x="${sdaVia[0]}" y="${sdaVia[1]}"/></Set>`,
    ...gndVias.map(([x, y], i) => `<Set net="GND"><Hole name="H${i + 2}" diameter="0.3" platingStatus="VIA" plusTol="0" minusTol="0" x="${x}" y="${y}"/></Set>`),
  ];
  const spec = (name: string, er: number) =>
    `<Spec name="${name}"><Dielectric type="DIELECTRIC_CONSTANT"><Property value="${er}"/></Dielectric><Dielectric type="LOSS_TANGENT"><Property value="0.02"/></Dielectric></Spec>`;
  const layer = (name: string, fn: string, side: string) => `<Layer name="${name}" layerFunction="${fn}" side="${side}" polarity="POSITIVE"/>`;
  const sl = (name: string, t: number, seq: number, specId?: string) =>
    `<StackupLayer layerOrGroupRef="${name}" thickness="${t}" sequence="${seq}">${specId ? `<SpecRef id="${specId}"/>` : ''}</StackupLayer>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<IPC-2581 revision="C" xmlns="http://webstds.ipc.org/2581">
<Content roleRef="Owner"><FunctionMode mode="USERDEF"/><StepRef name="demo"/>
<LayerRef name="TOP"/><LayerRef name="GND"/><LayerRef name="PWR"/><LayerRef name="BOTTOM"/>
<DictionaryLineDesc units="MILLIMETER">
<EntryLineDesc id="W36"><LineDesc lineEnd="ROUND" lineWidth="0.36"/></EntryLineDesc>
<EntryLineDesc id="W25"><LineDesc lineEnd="ROUND" lineWidth="0.25"/></EntryLineDesc>
<EntryLineDesc id="W20"><LineDesc lineEnd="ROUND" lineWidth="0.2"/></EntryLineDesc>
<EntryLineDesc id="W15"><LineDesc lineEnd="ROUND" lineWidth="0.15"/></EntryLineDesc>
</DictionaryLineDesc>
<DictionaryStandard units="MILLIMETER"><EntryStandard id="VIAPAD"><Circle diameter="0.6"/></EntryStandard></DictionaryStandard>
</Content>
<HistoryRecord number="1" origination="2026-01-01T00:00:00" software="Impedance Studio" lastChange="2026-01-01T00:00:00"><FileRevision fileRevisionId="1" comment="example"><SoftwarePackage name="Impedance Studio" vendor="" revision="1"/></FileRevision></HistoryRecord>
<Ecad name="demo">
<CadHeader units="MILLIMETER">${spec('PREPREG', 4.2)}${spec('CORE', 4.5)}${spec('MASK', 3.5)}</CadHeader>
<CadData>
${layer('SM_TOP', 'SOLDERMASK', 'TOP')}${layer('TOP', 'CONDUCTOR', 'TOP')}${layer('PP1', 'DIELPREG', 'INTERNAL')}${layer('GND', 'PLANE', 'INTERNAL')}${layer('CORE1', 'DIELCORE', 'INTERNAL')}${layer('PWR', 'PLANE', 'INTERNAL')}${layer('PP2', 'DIELPREG', 'INTERNAL')}${layer('BOTTOM', 'CONDUCTOR', 'BOTTOM')}${layer('SM_BOT', 'SOLDERMASK', 'BOTTOM')}
<Layer name="DRILL_1-4" layerFunction="DRILL" side="ALL" polarity="POSITIVE"><Span fromLayer="TOP" toLayer="BOTTOM"/></Layer>
<Stackup name="PRIMARY" overallThickness="1.58" whereMeasured="METAL"><StackupGroup name="ALL" thickness="1.58">
${sl('SM_TOP', 0.02, 0, 'MASK')}${sl('TOP', 0.035, 1)}${sl('PP1', 0.2, 2, 'PREPREG')}${sl('GND', 0.035, 3)}${sl('CORE1', 1.0, 4, 'CORE')}${sl('PWR', 0.035, 5)}${sl('PP2', 0.2, 6, 'PREPREG')}${sl('BOTTOM', 0.035, 7)}${sl('SM_BOT', 0.02, 8, 'MASK')}
</StackupGroup></Stackup>
<Step name="demo">
<Profile>${rect('Polygon', 0, 0, 60, 40)}</Profile>
<LayerFeature layerRef="TOP">${top.join('\n')}</LayerFeature>
<LayerFeature layerRef="GND">${gnd}${gndVias.map((p) => pad('GND', ...p)).join('')}</LayerFeature>
<LayerFeature layerRef="PWR">${pwr}</LayerFeature>
<LayerFeature layerRef="BOTTOM">${bottom.join('\n')}</LayerFeature>
<LayerFeature layerRef="DRILL_1-4">${holes.join('')}</LayerFeature>
</Step>
</CadData>
</Ecad>
</IPC-2581>
`;
}
