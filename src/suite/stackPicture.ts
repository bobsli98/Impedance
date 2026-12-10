// The drawing of the layer stack tab (light, as for documents) and its remarks,
// for the report. Loaded on demand: the other pages do not carry the drawing.
import type { LengthUnit } from '../app/units';
import type { Stackup } from './stackup';
import { flatten } from '../stack/model';
import { drawStack, DEFAULT_VIEW, type DrawView } from '../stack/draw';
import { remarksHTML } from '../stack/sheet';

export interface StackPicture {
  /** PNG data address */
  src: string;
  /** css width (the picture is drawn at twice that) */
  width: number;
  /** the remarks as HTML ('' none) */
  remarks: string;
}

export function stackPicture(s: Stackup, unit: LengthUnit): StackPicture {
  const st = flatten(s);
  // the legend columns and options chosen in the tab
  let view: DrawView = DEFAULT_VIEW;
  try {
    const r = JSON.parse(localStorage.getItem('stack-ui') ?? 'null') as { view?: Partial<DrawView> } | null;
    if (r?.view) view = { ...DEFAULT_VIEW, ...r.view, cols: { ...DEFAULT_VIEW.cols, ...r.view.cols } };
  } catch {
    // defaults
  }
  const c = document.createElement('canvas');
  // the remarks go below as text (searchable in the PDF), not into the picture
  drawStack(c, { st: { ...st, doc: { ...st.doc, remarks: '' } }, view: { ...view, fit: false, light: true }, unit, hovered: null, width: 0 }, 2);
  return { src: c.toDataURL('image/png'), width: Math.round(c.width / 2), remarks: st.doc.remarks.trim() ? remarksHTML(st.doc.remarks) : '' };
}
