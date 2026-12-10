// The look of the printable reports (light, A4 landscape), shared by the suite's report and the layout check's.

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const REPORT_CSS = `
@page { size: A4 landscape; margin: 11mm 12mm; }
* { box-sizing: border-box; }
body { font: 10.5px/1.35 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #1b2430; margin: 18px; background: #fff; }
header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0e7490; padding-bottom: 6px; margin-bottom: 10px; }
h1 { font-size: 19px; margin: 0 0 2px; }
h2 { font-size: 13px; margin: 16px 0 6px; color: #0e7490; break-after: avoid; }
.meta { color: #5b6878; font-size: 10px; }
.right { text-align: right; }
table.grid { border-collapse: collapse; width: 100%; break-inside: auto; }
table.grid th { text-align: left; font-weight: 600; font-size: 9.5px; color: #334155; background: #eef3f7; border-bottom: 1px solid #b8c4d0; padding: 4px 5px; vertical-align: bottom; }
table.grid td { border-bottom: 1px solid #e1e7ed; padding: 3px 5px; vertical-align: top; }
table.grid tr { break-inside: avoid; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.small { font-size: 9.5px; }
.note { color: #6b7785; font-size: 9px; }
.note.warn { color: #b45309; }
.note.bad { color: #b91c1c; }
.muted { color: #8391a0; }
td.ok { color: #15803d; }
td.warn { color: #b45309; }
td.bad { color: #b91c1c; font-weight: 600; }
td.err { color: #b91c1c; }
td.pending { color: #8391a0; }
sup { color: #b45309; }
.foot { color: #5b6878; font-size: 9.5px; margin: 4px 0 0; }
.method { color: #5b6878; font-size: 9.5px; margin-top: 16px; border-top: 1px solid #e1e7ed; padding-top: 6px; }
.disclaimer { border: 1px solid #e0b25c; background: #fdf6e7; color: #6b4b12; font-size: 10px; padding: 5px 8px; border-radius: 4px; margin: 0 0 12px; }
.disclaimer-full { color: #5b6878; font-size: 9px; margin-top: 6px; }
.stk-img { display: block; max-width: 100%; height: auto; margin: 4px 0 12px; break-inside: avoid; }
.stk-remarks { margin-top: 10px; font-size: 11px; break-inside: avoid; }
.stk-remarks h3 { font-size: 12px; margin: 0 0 4px; }
.stk-remarks ul { margin: 2px 0 6px 18px; padding: 0; }
.stk-remarks p { margin: 2px 0 6px; }
.stack { display: flex; gap: 22px; align-items: flex-start; break-inside: avoid; }
.stk-svg text { font-size: 9px; fill: #334155; }
.stk-svg text.b { font-weight: 700; fill: #0e7490; }
table.stk { width: auto; min-width: 420px; }
table.stk tr.cu td { background: #fbf3ea; }
table.stk tr.cu.plane td { background: #f4e2cf; }
table.stk tfoot td { border-top: 1px solid #b8c4d0; border-bottom: 0; padding-top: 4px; }
table.stk td { padding: 1.5px 6px; font-size: 10px; }
table.stk tr.part td, table.stk tr.outer td { color: #475569; }
table.stk tr.part td:nth-child(2) { padding-left: 14px; }
table.stk tr.eq td { font-style: italic; border-bottom: 1px solid #dbe3ea; }
td.mode { white-space: nowrap; }
td.chain { max-width: 340px; }
@media print { body { margin: 0; } }
`;
