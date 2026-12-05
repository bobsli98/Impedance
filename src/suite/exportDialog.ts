// "Profile & Export": all profiles of the project in a report preview; the
// missing results are computed first. Print or save as PDF, CSV table,
// project file save and load.

import type { LengthUnit } from '../app/units';
import { toUnit, UNIT_LABEL } from '../app/units';
import { el, icon, download, toast } from '../ui/dom';
import { PRECISION_LEVELS } from '../app/store';
import { VIA_LEVELS } from '../via/store';
import { loadStackup, saveStackup } from './stackup';
import { loadProject, updateProject, saveProject, projectFile, parseProjectFile, profilesCSV } from './project';
import { reportModel, type ReportModel } from './reportData';
import { reportHTML } from './report';
import { ReportRunner } from './reportClient';
import './suite.css';

export interface ProjectDialogOptions {
  unit: LengthUnit;
  /** a project file was loaded: the page takes its profiles again */
  onImported: () => void;
  /** write the open page's profiles before reading the project */
  flush: () => void;
}

const fileName = (name: string, ext: string) => `${(name || 'impedanzprofile').replace(/[^\wäöüÄÖÜß.-]+/g, '_').slice(0, 60)}.${ext}`;

export function openProjectDialog(o: ProjectDialogOptions): void {
  o.flush();
  const runner = new ReportRunner();
  let model: ReportModel = reportModel(loadProject(), loadStackup());
  let busy = false;
  let closed = false;

  const frame = el('iframe', { class: 'report-frame', title: 'Berichtsvorschau' }) as HTMLIFrameElement;
  const status = el('span', { class: 'rep-status' });
  const nameIn = el('input', { type: 'text', class: 'rep-name', placeholder: 'Projektname (für den Bericht)', maxlength: '80', value: loadProject().name }) as HTMLInputElement;
  nameIn.addEventListener('change', () => {
    updateProject((p) => (p.name = nameIn.value.trim()));
    model.name = nameIn.value.trim();
    render();
  });

  const html = () => reportHTML(model, { unit: o.unit, date: new Date(), pending: busy });
  function render(): void {
    frame.srcdoc = html();
    const n = model.traces.length + model.vias.length;
    const missing = [...model.traces, ...model.vias].filter((r) => !r.result && !r.error).length;
    status.textContent = busy ? `Berechne fehlende Ergebnisse … noch ${missing}` : `${model.traces.length} Leiterbahn-, ${model.vias.length} Via-Profile` + (n ? '' : ' – noch nichts gespeichert');
    for (const b of [printBtn, csvBtn, htmlBtn]) b.disabled = busy || !n;
  }

  /** compute what is missing, one after another, and keep the results */
  async function computeMissing(): Promise<void> {
    const jobs = [
      ...model.traces.filter((r) => !r.result).map((r) => async () => {
        const rep = await runner.run({ kind: 'trace', key: r.key, params: r.params, levels: PRECISION_LEVELS.standard });
        if (rep.ok) r.result = rep.summary as typeof r.result;
        else r.error = rep.error;
      }),
      ...model.vias.filter((r) => !r.result).map((r) => async () => {
        const rep = await runner.run({ kind: 'via', key: r.key, stack: r.stack, params: r.params, levels: VIA_LEVELS.standard });
        if (rep.ok) r.result = rep.summary as typeof r.result;
        else r.error = rep.error;
      }),
    ];
    if (!jobs.length) return;
    busy = true;
    render();
    for (const j of jobs) {
      if (closed) return;
      await j();
      if (closed) return;
      const missing = [...model.traces, ...model.vias].filter((r) => !r.result && !r.error).length;
      status.textContent = `Berechne fehlende Ergebnisse … noch ${missing}`;
    }
    busy = false;
    // keep them with the profiles, so the next export is immediate
    updateProject((p) => {
      for (const r of model.traces) {
        const t = p.traces.find((x) => x.id === r.profile.id);
        if (t && r.result) t.result = r.result;
      }
      for (const r of model.vias) {
        const v = p.vias.find((x) => x.id === r.profile.id);
        if (v && r.result) v.result = r.result;
      }
    });
    render();
  }

  const printBtn = el('button', { type: 'button', class: 'btn primary', title: 'Bericht drucken oder im Druckdialog als PDF speichern' }, [icon('download'), 'Drucken / PDF']) as HTMLButtonElement;
  printBtn.addEventListener('click', () => frame.contentWindow?.print());
  const csvBtn = el('button', { type: 'button', class: 'btn ghost', title: 'Impedanztabelle für Tabellenkalkulation (Semikolon, Dezimalkomma)' }, ['CSV']) as HTMLButtonElement;
  csvBtn.addEventListener('click', () => {
    const csv = profilesCSV({
      stack: model.shared,
      traces: model.traces,
      vias: model.vias,
      unit: { label: UNIT_LABEL[o.unit], toUnit: (mm) => toUnit(mm, o.unit) },
    });
    download(fileName(model.name, 'csv'), csv, 'text/csv;charset=utf-8');
  });
  const htmlBtn = el('button', { type: 'button', class: 'btn ghost', title: 'Bericht als HTML-Datei' }, ['HTML']) as HTMLButtonElement;
  htmlBtn.addEventListener('click', () => download(fileName(model.name, 'html'), html(), 'text/html;charset=utf-8'));
  const saveBtn = el('button', { type: 'button', class: 'btn ghost', title: 'Lagenaufbau und alle Profile in einer Datei' }, [icon('download'), 'Projekt speichern']);
  saveBtn.addEventListener('click', () => {
    o.flush();
    download(fileName(model.name || 'projekt', 'json'), JSON.stringify(projectFile(loadProject(), loadStackup()), null, 1), 'application/json');
  });
  const loadBtn = el('button', { type: 'button', class: 'btn ghost', title: 'Projektdatei laden: ersetzt Lagenaufbau und alle Profile' }, [icon('upload'), 'Projekt laden …']);
  loadBtn.addEventListener('click', () => {
    const inp = el('input', { type: 'file', accept: '.json,application/json' }) as HTMLInputElement;
    inp.addEventListener('change', async () => {
      const f = inp.files?.[0];
      if (!f) return;
      try {
        const { project, stackup } = parseProjectFile(await f.text());
        const cur = loadProject();
        const n = cur.traces.length + cur.vias.length;
        if (n && !confirm(`Das aktuelle Projekt (${n} Profile) und den Lagenaufbau durch „${project.name || f.name}“ ersetzen?`)) return;
        saveStackup(stackup);
        saveProject(project);
        o.onImported();
        nameIn.value = project.name;
        model = reportModel(loadProject(), loadStackup());
        render();
        toast(`Projekt geladen: ${project.traces.length} Leiterbahn-, ${project.vias.length} Via-Profile`);
        void computeMissing();
      } catch (e) {
        toast(String((e as Error).message || 'Datei konnte nicht gelesen werden'), 'err');
      }
    });
    inp.click();
  });

  const close = () => {
    closed = true;
    runner.dispose();
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const closeBtn = el('button', { type: 'button', class: 'btn ghost' }, ['Schließen']);
  closeBtn.addEventListener('click', close);
  const dialog = el('div', { class: 'modal rep-modal', role: 'dialog', 'aria-label': 'Profile und Export' }, [
    el('header', { class: 'modal-head' }, [el('h3', {}, ['Profile & Export']), nameIn]),
    el('p', { class: 'muted small' }, [
      'Alle gespeicherten Profile beider Tools mit dem Lagenaufbau. Fehlende oder veraltete Ergebnisse werden mit Standardpräzision nachgerechnet. Verknüpfte Leiterbahnen nehmen den aktuellen Lagenaufbau.',
    ]),
    frame,
    el('footer', { class: 'modal-foot' }, [loadBtn, saveBtn, status, el('div', { class: 'tb-spacer' }), csvBtn, htmlBtn, printBtn, closeBtn]),
  ]);
  const overlay = el('div', { class: 'modal-overlay' }, [dialog]);
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  render();
  void computeMissing();
}
