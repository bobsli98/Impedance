// Files of the layer stack tab: the suite JSON of the original tool (read and
// written, so stacks move both ways) and the IPC-2581 stackup it exported.

import { tl } from '../i18n';
import { MASK_COLORS, type StackVia, type PressCycle } from '../suite/stackup';
import { checkRows, emptyDoc, freshId, isCopper, renumberRows, type Row, type RowType, type TabState } from './model';
import { parseLibrary, type Library, type Material } from './materials';
import { COL_IDS, type ColId, type DrawView } from './draw';

// ------------------------------------------------------------------ the original tool's suite JSON
type LegacyType = 'Signal' | 'Plane' | 'Prepreg' | 'Core' | 'SolderMask' | 'SurfaceFinish' | 'Polyimide' | 'Adhesive';
const FROM_LEGACY: Record<LegacyType, RowType> = {
  Signal: 'signal', Plane: 'plane', Prepreg: 'prepreg', Core: 'core', SolderMask: 'mask', SurfaceFinish: 'finish', Polyimide: 'polyimide', Adhesive: 'adhesive',
};
const TO_LEGACY: Record<RowType, LegacyType> = {
  signal: 'Signal', plane: 'Plane', prepreg: 'Prepreg', core: 'Core', mask: 'SolderMask', finish: 'SurfaceFinish', polyimide: 'Polyimide', adhesive: 'Adhesive',
};
const COL_FROM: Record<string, ColId> = { type: 'type', material: 'material', thickness: 'thickness', layer: 'layer', dk: 'dk', df: 'df', clothType: 'cloth', resin: 'resin' };
const COL_TO: Record<ColId, string> = { type: 'type', material: 'material', thickness: 'thickness', layer: 'layer', dk: 'dk', df: 'df', cloth: 'clothType', resin: 'resin' };

export interface Imported {
  state: TabState;
  view: Partial<DrawView>;
  library: Material[] | null;
  pinned: string[] | null;
}

const str = (v: unknown, max = 80) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[<>&"]/g, '').trim().slice(0, max) : '');
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN);

/** a suite JSON of the original tool; an error text when the file is none or no build-up */
export function fromLegacy(raw: unknown): Imported | { error: string } {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { stackup?: unknown }).stackup)) return { error: tl('Keine Lagenaufbau-Datei des Suite-Tools') };
  const o = raw as Record<string, unknown>;
  const used = new Set<string>();
  const ids = new Map<string, string>();
  const rows: Row[] = [];
  for (const x of (o.stackup as unknown[]).slice(0, 200)) {
    if (!x || typeof x !== 'object') continue;
    const l = x as Record<string, unknown>;
    const type = FROM_LEGACY[l.type as LegacyType] ?? 'prepreg';
    const th = num(l.thickness);
    let id = str(l.id, 20).replace(/[^\w-]/g, '');
    id = id && !used.has('x' + id) ? 'x' + id : freshId(used, 'x');
    used.add(id);
    ids.set(String(l.id), id);
    const er = num(l.dk), tand = num(l.df);
    rows.push({
      id,
      type,
      name: isCopper(type) ? str(l.name, 24) : '',
      h: isFinite(th) && th > 0 ? th / 1000 : isCopper(type) ? 0.035 : 0.1,
      er: !isCopper(type) && type !== 'finish' && isFinite(er) && er >= 1 ? Math.min(20, er) : isCopper(type) || type === 'finish' ? 1 : 4.2,
      tand: !isCopper(type) && type !== 'finish' && isFinite(tand) && tand >= 0 ? Math.min(0.2, tand) : isCopper(type) || type === 'finish' ? 0 : 0.018,
      material: isCopper(type) && /^copper$/i.test(str(l.material)) ? '' : str(l.material, 40),
      cloth: str(l.clothType, 20),
      resin: str(l.resin, 20),
    });
  }
  renumberRows(rows);
  const bad = checkRows(rows);
  if (bad) return { error: bad };
  const ref = (v: unknown) => ids.get(String(v));
  const vias: StackVia[] = [];
  for (const x of Array.isArray(o.vias) ? (o.vias as Record<string, unknown>[]) : []) {
    const from = ref(x?.startLayer), to = ref(x?.endLayer);
    if (!from || !to) continue;
    const d = num(x.drill);
    const fill = String(x.fill ?? '').toLowerCase();
    vias.push({
      id: freshId(used, 'v'),
      name: str(x.name, 40) || `Via ${vias.length + 1}`,
      from,
      to,
      drill: isFinite(d) && d > 0 ? d / 1000 : 0.2,
      kind: x.viaType === 'drilled' || x.viaType === 'microvia' ? x.viaType : 'auto',
      fill: fill === 'epoxy' || fill === 'copper' ? fill : 'none',
      stacked: x.stacked === true,
      capped: x.capped === true,
    });
  }
  const press: PressCycle[] = [];
  for (const x of Array.isArray(o.pressCycles) ? (o.pressCycles as Record<string, unknown>[]) : []) {
    const from = ref(x?.startLayer), to = ref(x?.endLayer);
    if (from && to) press.push({ id: freshId(used, 'm'), name: str(x.name, 40) || `Press ${press.length + 1}`, from, to });
  }
  const view: Partial<DrawView> = {};
  if (o.visibleCols && typeof o.visibleCols === 'object') {
    const cols = { ...Object.fromEntries(COL_IDS.map((c) => [c, false])) } as Record<ColId, boolean>;
    for (const [k, v] of Object.entries(o.visibleCols as Record<string, unknown>)) if (COL_FROM[k]) cols[COL_FROM[k]] = v === true;
    view.cols = cols;
  }
  if (typeof o.isCompactCanvas === 'boolean') view.compact = o.isCompactCanvas;
  if (typeof o.fitCanvasWidth === 'boolean') view.fit = o.fitCanvasWidth;
  if (typeof o.showViaInfo === 'boolean') view.viaInfo = o.showViaInfo;
  if (o.remarksPlacement === 'side' || o.remarksPlacement === 'bottom') view.remarks = o.remarksPlacement;
  const library = o.materialLibrary ? parseLibrary(o.materialLibrary) : null;
  return {
    state: {
      preset: 'custom',
      rows,
      doc: {
        ...emptyDoc(),
        name: str(o.stackupName, 80),
        vias,
        press,
        remarks: typeof o.canvasRemarks === 'string' ? o.canvasRemarks.slice(0, 8000) : '',
        symmetric: o.isSymmetricMode === true,
      },
    },
    view,
    library,
    pinned: library && Array.isArray(o.activePaletteIds) ? (o.activePaletteIds as unknown[]).map(String).filter((id) => library.some((m) => m.id === id)) : null,
  };
}

/** the build-up as a suite JSON of the original tool (numeric ids, thickness in µm) */
export function toLegacy(st: TabState, view: DrawView, lib: Library): object {
  const num = new Map<string, number>();
  st.rows.forEach((r, i) => num.set(r.id, 101 + i));
  const um = (mm: number) => Math.round(mm * 1e6) / 1000;
  return {
    stackupName: st.doc.name,
    stackup: st.rows.map((r) => ({
      id: num.get(r.id),
      name: isCopper(r.type) ? r.name : r.type === 'finish' ? 'FINISH' : '',
      type: TO_LEGACY[r.type],
      thickness: um(r.h),
      dk: isCopper(r.type) || r.type === 'finish' ? 1.0 : r.er,
      df: isCopper(r.type) || r.type === 'finish' ? '' : r.tand,
      material: isCopper(r.type) ? r.material || 'Copper' : r.material,
      clothType: r.cloth,
      resin: r.resin,
    })),
    vias: st.doc.vias.map((v, i) => ({
      id: i + 1,
      name: v.name,
      startLayer: num.get(v.from),
      endLayer: num.get(v.to),
      drill: um(v.drill),
      fill: v.fill === 'epoxy' ? 'Epoxy' : v.fill === 'copper' ? 'Copper' : 'None',
      stacked: v.stacked,
      capped: v.capped,
      viaType: v.kind,
    })),
    pressCycles: st.doc.press.map((p, i) => ({ id: i + 1, name: p.name, startLayer: num.get(p.from), endLayer: num.get(p.to) })),
    isSymmetricMode: st.doc.symmetric,
    isCompactCanvas: view.compact,
    fitCanvasWidth: view.fit,
    showViaInfo: view.viaInfo,
    remarksPlacement: view.remarks,
    canvasRemarks: st.doc.remarks,
    visibleCols: Object.fromEntries(COL_IDS.map((c) => [COL_TO[c], view.cols[c]])),
    layerConfigs: {},
    activeLayerId: null,
    materialLibrary: lib.lib,
    activePaletteIds: lib.pinned,
  };
}

/** a file name from the build-up's name */
export const fileStem = (st: TabState): string => (st.doc.name.trim() || 'PCB_Layer_Stack').replace(/[^a-z0-9_.-]/gi, '_');

// ------------------------------------------------------------------ IPC-2581 stackup (as the original tool wrote it)
const allegroFunction = (t: RowType): string =>
  ({ signal: 'CONDUCTOR', plane: 'CONDUCTOR', finish: 'COATINGCOND', prepreg: 'DIELPREG', core: 'DIELCORE', adhesive: 'DIELADHV', polyimide: 'DIELBASE', mask: 'SOLDERMASK' })[t];
const specType = (t: RowType): string => (isCopper(t) ? 'CONDUCTOR' : t === 'mask' || t === 'finish' ? 'MASK' : 'DIELECTRIC');

export function ipc2581(st: TabState, now = new Date()): string {
  const design = (st.doc.name || 'Design').replace(/[^a-zA-Z0-9_]/g, '_');
  const nowISO = now.toISOString().split('.')[0];
  const rows = st.rows.filter((r) => r.type !== 'finish');
  const nCu = rows.filter((r) => isCopper(r.type)).length;
  let k = 0, dIdx = 2;
  const resolved = rows.map((r, i) => {
    let name = r.name.trim();
    const side = i === 0 ? 'TOP' : i === rows.length - 1 ? 'BOTTOM' : 'INTERNAL';
    if (isCopper(r.type)) {
      k++;
      if (k === 1) name = 'TOP';
      else if (k === nCu) name = 'BOTTOM';
      else if (!name || name === 'TOP' || name === 'BOTTOM') name = `L${k}_SIG`;
    } else if (i === 0 && r.type === 'mask') name = 'SOLDERMASK_TOP';
    else if (i === rows.length - 1 && r.type === 'mask') name = 'SOLDERMASK_BOTTOM';
    else name = `DIELECTRIC_INDEX_${dIdx++}`;
    return { r, side, cad: name.replace(/[^a-zA-Z0-9_]/g, '_').toUpperCase() };
  });
  const total = resolved.reduce((a, x) => a + x.r.h, 0);
  const f4 = (v: number) => v.toFixed(4);
  let x = `<?xml version = "1.0" encoding = "UTF-8"?>\n`;
  x += `<IPC-2581 revision="C" xmlns="http://webstds.ipc.org/2581" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n`;
  x += `  <Content roleRef="Owner">\n    <StepRef name="${design}"/>\n`;
  for (const l of resolved) x += `    <LayerRef name="${l.cad}"/>\n`;
  x += `    <DictionaryColor>\n      <EntryColor id="COLOR_TOP"><Color r="38" g="255" b="38"/></EntryColor>\n      <EntryColor id="COLOR_BOTTOM"><Color r="255" g="255" b="0"/></EntryColor>\n    </DictionaryColor>\n`;
  x += `    <DictionaryLineDesc units="MILLIMETER"><EntryLineDesc id="ROUND_0"><LineDesc lineEnd="ROUND" lineWidth="0.0"/></EntryLineDesc></DictionaryLineDesc>\n`;
  x += `    <DictionaryFillDesc units="MILLIMETER"><EntryFillDesc id="SOLID_FILL"><FillDesc fillProperty="FILL"/></EntryFillDesc><EntryFillDesc id="HOLLOW"><FillDesc fillProperty="HOLLOW"/></EntryFillDesc></DictionaryFillDesc>\n`;
  x += `    <DictionaryStandard units="MILLIMETER"></DictionaryStandard>\n    <DictionaryUser units="MILLIMETER"></DictionaryUser>\n  </Content>\n`;
  x += `  <LogisticHeader>\n    <Role id="Owner" roleFunction="SENDER"/>\n    <Enterprise id="UNKNOWN" code="UNKNOWN"/>\n    <Person name="engineer" enterpriseRef="UNKNOWN" roleRef="Owner"/>\n  </LogisticHeader>\n`;
  x += `  <HistoryRecord number="1" origination="${nowISO}" software="allegro_25.1S010(11/23/2025)" lastChange="${nowISO}">\n`;
  x += `    <FileRevision fileRevisionId="1" comment="">\n      <SoftwarePackage name="Allegro" revision="allegro_25.1S010(11/23/2025)" vendor="Cadence"><Certification certificationStatus="CERTIFIED"/></SoftwarePackage>\n    </FileRevision>\n  </HistoryRecord>\n`;
  x += `  <Ecad name="Design">\n    <CadHeader units="MILLIMETER">\n`;
  for (const { r, cad } of resolved) {
    const cu = isCopper(r.type);
    const mat = r.material.trim() ? r.material.replace(/[^a-zA-Z0-9_]/g, '_').toUpperCase() : cu ? 'COPPER' : 'FR-4';
    x += `      <Spec name="SPEC_LAYER_${cad}">\n`;
    x += `        <General type="MATERIAL"><Property text="${mat}"/></General>\n`;
    x += `        <General type="OTHER" comment="LAYER_TYPE"><Property text="${specType(r.type)}"/></General>\n`;
    x += `        <Conductor type="CONDUCTIVITY"><Property value="${cu ? '596000.0000' : '0.0'}" unit="MHO/CM"/></Conductor>\n`;
    x += `        <Dielectric type="DIELECTRIC_CONSTANT"><Property value="${f4(cu ? 1 : r.er)}"/></Dielectric>\n`;
    x += `        <Dielectric type="LOSS_TANGENT"><Property value="${f4(cu ? 0 : r.tand)}"/></Dielectric>\n`;
    if (cu) x += `        <Conductor type="ETCH_FACTOR"><Property value="90.0000"/></Conductor>\n        <General type="OTHER" comment="LAYER_EMBEDDED_STATUS"><Property text="NOT_EMBEDDED"/></General>\n`;
    x += `      </Spec>\n`;
  }
  x += `    </CadHeader>\n    <CadData>\n`;
  for (const { r, cad, side } of resolved) x += `      <Layer name="${cad}" layerFunction="${allegroFunction(r.type)}" side="${side}" polarity="POSITIVE"></Layer>\n`;
  x += `      <Stackup name="PRIMARY" overallThickness="${f4(total)}" tolPlus="0.0" tolMinus="0.0" whereMeasured="METAL">\n`;
  x += `        <StackupGroup name="GROUP_PRIMARY" thickness="${f4(total)}" tolPlus="0.0" tolMinus="0.0">\n`;
  resolved.forEach(({ r, cad }, i) => {
    x += `          <StackupLayer layerOrGroupRef="${cad}" thickness="${f4(r.h)}" tolPlus="0.0" tolMinus="0.0" sequence="${i + 1}">\n            <SpecRef id="SPEC_LAYER_${cad}"/>\n          </StackupLayer>\n`;
  });
  x += `        </StackupGroup>\n      </Stackup>\n      <Step name="${design}"></Step>\n    </CadData>\n  </Ecad>\n</IPC-2581>`;
  return x;
}

export { MASK_COLORS };
