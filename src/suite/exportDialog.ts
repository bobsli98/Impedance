// "Profile & Export": all profiles of the project in a report preview; the
// missing results are computed first. Print or save as PDF, CSV table,
// project file save and load.

import type { LengthUnit } from '../app/units';
import { toUnit, UNIT_LABEL } from '../app/units';
import { el, icon, download, toast } from '../ui/dom';
import { PRECISION_LEVELS } from '../app/store';
import { VIA_LEVELS } from '../via/store';
import { X_LEVELS } from '../xtalk/store';
import { loadStackup, saveStackup } from './stackup';
import { startNewProject } from './newProject';
import { loadProject, updateProject, saveProject, projectFile, parseProjectFile, profilesCSV, traceName, viaAutoName, xtalkName } from './project';
import { reportModel, inReport, isUntouched, viaEffective, channelRow, type ReportModel } from './reportData';
import { chainText, channelAutoName, channelLength } from '../channel/resolve';
import { reportHTML } from './report';
import type { StackPicture } from './stackPicture';
import { ReportRunner } from './reportClient';
import './suite.css';
import { tl, dec } from '../i18n';

export interface ProjectDialogOptions {
  unit: LengthUnit;
  /** a project file was loaded: the page takes its profiles again */
  onImported: () => void;
  /** write the open page's profiles before reading the project */
  flush: () => void;
  /** the dialog stored results or the report selection: the page takes them over */
  onStored: () => void;
}

const fileName = (name: string, ext: string) => `${(name || tl('impedanzprofile')).replace(/[^\wäöüÄÖÜß.-]+/g, '_').slice(0, 60)}.${ext}`;

export function openProjectDialog(o: ProjectDialogOptions): void {
  o.flush();
  const runner = new ReportRunner();
  let model: ReportModel = reportModel(loadProject(), loadStackup());
  let busy = false;
  let closed = false;

  const frame = el('iframe', { class: 'report-frame', title: tl('Berichtsvorschau') }) as HTMLIFrameElement;
  // the preview is laid out as wide as the printed page and scaled to fit:
  // A4 landscape minus the 12 mm margins is 273 mm = 1032 px, plus the 18 px body margins on screen
  const PAGE_W = 1032 + 2 * 18;
  const sheet = el('div', { class: 'report-sheet' }, [frame]);
  const fit = () => {
    const k = Math.min(1, sheet.clientWidth / PAGE_W) || 1;
    frame.style.width = `${PAGE_W}px`;
    frame.style.height = `${sheet.clientHeight / k}px`;
    frame.style.transform = `scale(${k})`;
  };
  const ro = new ResizeObserver(fit);
  ro.observe(sheet);
  const status = el('span', { class: 'rep-status' });
  const nameIn = el('input', { type: 'text', class: 'rep-name', placeholder: tl('Projektname (für den Bericht)'), maxlength: '80', value: loadProject().name }) as HTMLInputElement;
  nameIn.addEventListener('change', () => {
    updateProject((p) => (p.name = nameIn.value.trim()));
    model.name = nameIn.value.trim();
    render();
  });

  const count = (n: number, what: string) => (!n ? '' : n === 1 ? tl`${n} ${what}-Profil` : tl`${n} ${what}-Profile`);
  // the drawing of the layer stack tab, made once the drawing code is loaded (and again for a loaded project)
  let pic: StackPicture | undefined;
  let picFor = '';
  const html = () => {
    const key = JSON.stringify(model.shared);
    if (model.sharedUsed && picFor !== key) {
      picFor = key;
      pic = undefined;
      void import('./stackPicture').then((m) => {
        if (picFor !== key) return;
        pic = m.stackPicture(model.shared, o.unit);
        render();
      });
    }
    return reportHTML(model, { unit: o.unit, date: new Date(), pending: busy, stack: pic });
  };
  function render(): void {
    frame.srcdoc = html();
    const n = model.traces.length + model.vias.length + model.xtalks.length + model.channels.length;
    const missing = [...model.traces, ...model.vias, ...model.xtalks, ...model.channels].filter((r) => !r.result && !r.error).length;
    const parts = [
      count(model.traces.length, tl('Leiterbahn')),
      count(model.vias.length, 'Via'),
      count(model.xtalks.length, 'Crosstalk'),
      count(model.channels.length, tl('Kanal')),
    ].filter(Boolean);
    status.textContent = busy
      ? tl`Berechne fehlende Ergebnisse … noch ${missing}`
      : n
        ? tl`Im Bericht: ${parts.length > 1 ? parts.slice(0, -1).join(', ') + tl(' und ') + parts[parts.length - 1] : parts[0]}`
        : tl('Kein Profil ausgewählt');
    for (const b of [printBtn, csvBtn, htmlBtn]) b.disabled = busy || !n;
  }

  // ------------------------------------------------------------ which profiles
  const list = el('div', { class: 'rep-list' });
  function renderList(): void {
    const p = loadProject();
    const shared = loadStackup();
    const row = (kind: 'traces' | 'vias' | 'xtalks' | 'channels', id: string, name: string, on: boolean, untouched: boolean) => {
      const box = el('input', { type: 'checkbox' }) as HTMLInputElement;
      box.checked = on;
      box.disabled = busy;
      box.addEventListener('change', () => select(kind, id, box.checked));
      return el('label', { class: 'rep-item' + (on ? '' : ' off') }, [
        box,
        el('span', { class: 'rep-item-name', title: name }, [name]),
        untouched ? el('span', { class: 'rep-item-note', title: tl('Noch die Standardwerte des Tools') }, ['Standard']) : '',
      ]);
    };
    // the same numbering as the profile tabs, so equal names stay apart
    const numbered = (names: string[]) => {
      const seen = new Map<string, number>();
      return names.map((n) => {
        const k = (seen.get(n) ?? 0) + 1;
        seen.set(n, k);
        return k > 1 ? `${n} (${k})` : n;
      });
    };
    const tNames = numbered(p.traces.map((t) => traceName(t, shared)));
    const vNames = numbered(
      p.vias.map((v) => {
        const e = viaEffective(v, shared);
        return v.name || viaAutoName(e, e.stack);
      }),
    );
    const xNames = numbered(p.xtalks.map((x) => xtalkName(x, shared)));
    const cNames = numbered(
      p.channels.map((c) => {
        if (c.name) return c.name;
        const r = channelRow(c, p, shared);
        return channelAutoName(r.params, r.items);
      }),
    );
    const group = (title: string, rows: HTMLElement[]) =>
      rows.length ? [el('div', { class: 'rep-group' }, [title]), ...rows] : [el('div', { class: 'rep-group' }, [title]), el('div', { class: 'rep-empty' }, [tl('keine')])];
    list.replaceChildren(
      el('div', { class: 'rep-list-head' }, [tl('Im Bericht')]),
      ...group(
        tl('Leiterbahnen'),
        p.traces.map((t, i) => row('traces', t.id, tNames[i], inReport('traces', t), isUntouched('traces', t))),
      ),
      ...group(
        'Vias',
        p.vias.map((v, i) => row('vias', v.id, vNames[i], inReport('vias', v), isUntouched('vias', v))),
      ),
      ...group(
        'Crosstalk',
        p.xtalks.map((x, i) => row('xtalks', x.id, xNames[i], inReport('xtalks', x), isUntouched('xtalks', x))),
      ),
      ...group(
        tl('Kanäle'),
        p.channels.map((c, i) => row('channels', c.id, cNames[i], inReport('channels', c), isUntouched('channels', c))),
      ),
    );
  }
  function select(kind: 'traces' | 'vias' | 'xtalks' | 'channels', id: string, on: boolean): void {
    updateProject((p) => {
      const x = (p[kind] as { id: string; report?: boolean }[]).find((y) => y.id === id);
      if (x) x.report = on;
    });
    o.onStored();
    model = reportModel(loadProject(), loadStackup());
    renderList();
    render();
    void computeMissing();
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
      ...model.xtalks.filter((r) => !r.result).map((r) => async () => {
        const rep = await runner.run({ kind: 'xtalk', key: r.key, params: r.params, levels: X_LEVELS.standard });
        if (rep.ok) r.result = rep.summary as typeof r.result;
        else r.error = rep.error;
      }),
      // channels last: they reuse what the trace and via profiles need anyway
      ...model.channels.filter((r) => !r.result && !r.error).map((r) => async () => {
        const rep = await runner.run({
          kind: 'channel',
          key: r.key,
          params: r.params,
          inputs: r.inputs,
          traceLevels: PRECISION_LEVELS.standard,
          viaLevels: VIA_LEVELS.standard,
          xtLevels: X_LEVELS.standard,
        });
        if (rep.ok) r.result = rep.summary as typeof r.result;
        else r.error = rep.error;
      }),
    ];
    if (!jobs.length) return;
    busy = true;
    renderList();
    render();
    for (const j of jobs) {
      if (closed) return;
      await j();
      if (closed) return;
      const missing = [...model.traces, ...model.vias, ...model.xtalks, ...model.channels].filter((r) => !r.result && !r.error).length;
      status.textContent = tl`Berechne fehlende Ergebnisse … noch ${missing}`;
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
      for (const r of model.xtalks) {
        const x = p.xtalks.find((y) => y.id === r.profile.id);
        if (x && r.result) x.result = r.result;
      }
      for (const r of model.channels) {
        const c = p.channels.find((y) => y.id === r.profile.id);
        if (c && r.result) c.result = r.result;
      }
    });
    o.onStored();
    renderList();
    render();
  }

  const printBtn = el('button', { type: 'button', class: 'btn primary', title: tl('Bericht drucken oder im Druckdialog als PDF speichern') }, [icon('download'), tl('Drucken / PDF')]) as HTMLButtonElement;
  printBtn.addEventListener('click', () => frame.contentWindow?.print());
  const csvBtn = el('button', { type: 'button', class: 'btn ghost', title: tl('Impedanztabelle für Tabellenkalkulation (Semikolon, Dezimalkomma)') }, ['CSV']) as HTMLButtonElement;
  csvBtn.addEventListener('click', () => {
    const csv = profilesCSV({
      stack: model.shared,
      traces: model.traces,
      vias: model.vias,
      xtalks: model.xtalks,
      channels: model.channels.map((r) => ({
        name: r.profile.name || channelAutoName(r.params, r.items),
        params: r.params,
        chain: chainText(r.items, r.params.diff, (mm) => `${dec(String(Number(toUnit(mm, o.unit).toPrecision(4))))} ${UNIT_LABEL[o.unit]}`),
        len: channelLength(r.params),
        result: r.result,
        error: r.error,
      })),
      unit: { label: UNIT_LABEL[o.unit], toUnit: (mm) => toUnit(mm, o.unit) },
    });
    download(fileName(model.name, 'csv'), csv, 'text/csv;charset=utf-8');
  });
  const htmlBtn = el('button', { type: 'button', class: 'btn ghost', title: tl('Bericht als HTML-Datei') }, ['HTML']) as HTMLButtonElement;
  htmlBtn.addEventListener('click', () => download(fileName(model.name, 'html'), html(), 'text/html;charset=utf-8'));
  const saveBtn = el('button', { type: 'button', class: 'btn ghost', title: tl('Lagenaufbau und alle Profile in einer Datei') }, [icon('download'), tl('Projekt speichern')]);
  saveBtn.addEventListener('click', () => {
    o.flush();
    download(fileName(model.name || tl('projekt'), 'json'), JSON.stringify(projectFile(loadProject(), loadStackup()), null, 1), 'application/json');
  });
  const loadBtn = el('button', { type: 'button', class: 'btn ghost', title: tl('Projektdatei laden: ersetzt Lagenaufbau und alle Profile') }, [icon('upload'), tl('Projekt laden …')]);
  loadBtn.addEventListener('click', () => {
    const inp = el('input', { type: 'file', accept: '.json,application/json' }) as HTMLInputElement;
    inp.addEventListener('change', async () => {
      const f = inp.files?.[0];
      if (!f) return;
      try {
        const { project, stackup } = parseProjectFile(await f.text());
        const cur = loadProject();
        const n = cur.traces.length + cur.vias.length + cur.xtalks.length + cur.channels.length;
        if (n && !confirm(tl`Das aktuelle Projekt (${n} Profile) und den Lagenaufbau durch „${project.name || f.name}“ ersetzen?`)) return;
        saveStackup(stackup);
        saveProject(project);
        o.onImported();
        nameIn.value = project.name;
        model = reportModel(loadProject(), loadStackup());
        renderList();
        render();
        toast(
          tl`Projekt geladen: ${project.traces.length} Leiterbahn-, ${project.vias.length} Via-, ${project.xtalks.length} Crosstalk-Profile, ${project.channels.length === 1 ? tl`${1} Kanal` : tl`${project.channels.length} Kanäle`}`,
        );
        void computeMissing();
      } catch (e) {
        toast(String((e as Error).message || tl('Datei konnte nicht gelesen werden')), 'err');
      }
    });
    inp.click();
  });

  const newBtn = el('button', { type: 'button', class: 'btn ghost', title: tl('Alle Profile und den Lagenaufbau verwerfen und neu beginnen') }, [icon('reset'), tl('Neues Projekt …')]);
  newBtn.addEventListener('click', () => {
    o.flush();
    startNewProject();
  });

  const close = () => {
    closed = true;
    ro.disconnect();
    runner.dispose();
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const closeBtn = el('button', { type: 'button', class: 'btn ghost' }, [tl('Schließen')]);
  closeBtn.addEventListener('click', close);
  const dialog = el('div', { class: 'modal rep-modal', role: 'dialog', 'aria-label': tl('Profile und Export') }, [
    el('header', { class: 'modal-head' }, [el('h3', {}, [tl('Profile & Export')]), nameIn]),
    el('p', { class: 'muted small' }, [
      tl('Die Profile aller Tools mit dem Lagenaufbau. Links wählst du, was in Bericht und CSV kommt. Fehlende oder veraltete Ergebnisse werden mit Standardpräzision nachgerechnet; verknüpfte Profile nehmen den aktuellen Lagenaufbau.'),
    ]),
    el('div', { class: 'rep-body' }, [list, sheet]),
    el('footer', { class: 'modal-foot' }, [newBtn, loadBtn, saveBtn, status, el('div', { class: 'tb-spacer' }), csvBtn, htmlBtn, printBtn, closeBtn]),
  ]);
  const overlay = el('div', { class: 'modal-overlay' }, [dialog]);
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  renderList();
  render();
  void computeMissing();
}
