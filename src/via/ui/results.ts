import type { ViaStore } from '../store';
import { VIA_LEVELS } from '../store';
import type { ViaResult, ViaParams } from '../types';
import type { ViaBatch, ViaStage } from '../client';
import { TARGET_KEYS, type ViaTargetKey } from '../batch';
import { sParams, dB, profile } from '../line';
import { fmt, fmtLen, UNIT_LABEL } from '../../app/units';
import { el, icon, toast } from '../../ui/dom';
import { tl } from '../../i18n';
import { parseNum } from '../../ui/numText';

const SIMPLE_ITEMS = new Set(['L', 'C', tl('Laufzeit'), 'Z_cm', 'S21', 'S11', tl('Stub-Resonanz'), 'Sdd21', 'Sdd11', tl('Z-Profil')]);

export class ViaResults {
  readonly root: HTMLElement;
  private hero: HTMLElement;
  private heroLabel = el('div', { class: 'hero-label' });
  private heroValue = el('div', { class: 'hero-value' });
  private heroSub = el('div', { class: 'hero-sub' });
  private status = el('span', { class: 'chip status' });
  private grid = el('div', { class: 'kv-grid' });
  private warn = el('div', { class: 'via-warn' });
  private info = el('div', { class: 'solver-info adv' });
  private targetInput: HTMLInputElement;
  private targetKey: HTMLSelectElement;
  private targetBtn: HTMLButtonElement;
  private targetDev = el('div', { class: 'target-dev' });
  private targetProgress = el('div', { class: 'target-progress' });
  private targetFixed = el('span', { class: 'target-fixed simple-only' }, [tl`Anpassen: ${'Antipad'}`]);
  private last: { r: ViaResult; key: string; stage: ViaStage } | null = null;
  private error: string | null = null;
  private busy: ViaStage | null = null;
  /** the parameter set the current inputs describe */
  currentKey: () => string = () => '';

  constructor(private store: ViaStore, private batch: ViaBatch) {
    this.hero = el('section', { class: 'card hero' }, [el('div', { class: 'hero-top' }, [this.heroLabel, this.status]), this.heroValue, this.heroSub]);
    this.targetInput = el('input', { type: 'text', inputmode: 'decimal', class: 'target-input' }) as HTMLInputElement;
    const commit = () => {
      const v = parseNum(this.targetInput.value);
      if (isFinite(v) && v > 0) store.setUI(store.params.diff ? { targetDiff: v } : { target: v });
      this.sync();
    };
    this.targetInput.addEventListener('change', commit);
    this.targetInput.addEventListener('keydown', (e) => e.key === 'Enter' && commit());
    this.targetKey = el('select', { class: 'target-key adv', title: tl('Parameter, der angepasst wird') }) as HTMLSelectElement;
    this.targetKey.addEventListener('change', () => store.setUI({ targetKey: this.targetKey.value as ViaTargetKey }));
    this.targetBtn = el('button', { type: 'button', class: 'btn primary' }, [icon('target'), tl('Anpassen')]) as HTMLButtonElement;
    this.targetBtn.addEventListener('click', () => this.runTarget());
    const target = el('section', { class: 'card target' }, [
      el('header', { class: 'card-head' }, [el('h3', {}, [tl('Zielimpedanz')])]),
      el('div', { class: 'target-row' }, [el('label', { class: 'target-label' }, [el('span', { class: 'tq' }), this.targetInput, el('span', { class: 'unit' }, ['Ω'])]), this.targetDev]),
      el('div', { class: 'target-row' }, [this.targetFixed, this.targetKey, this.targetBtn]),
      this.targetProgress,
    ]);
    this.root = el('div', { class: 'results' }, [
      this.hero,
      target,
      el('section', { class: 'card' }, [el('header', { class: 'card-head' }, [el('h3', {}, [tl('Kennwerte')])]), this.grid]),
      this.warn,
      this.info,
    ]);
  }

  setBusy(stage: ViaStage | null): void {
    this.busy = stage;
    this.syncStatus();
  }

  setResult(r: ViaResult, key: string, stage: ViaStage): void {
    this.last = { r, key, stage };
    this.error = null;
    this.sync();
  }

  setError(msg: string): void {
    this.error = msg;
    this.sync();
  }

  private syncStatus(): void {
    const current = !!this.last && this.last.key.startsWith(this.currentKey());
    const precise = current && this.last!.stage === 'final';
    const b = this.busy;
    this.status.className = 'chip status ' + (b ? (b === 'final' ? 'refining' : 'busy') : this.error ? 'error' : precise ? 'done' : 'live');
    this.status.textContent = b === 'final' ? tl('präzise …') : b ? 'live …' : this.error ? tl('Fehler') : precise ? tl('präzise') : 'live';
  }

  /** stop a running target search (another profile is shown now) */
  cancelTarget(): void {
    if (!this.batch.running) return;
    this.batch.cancel();
    this.targetBtn.classList.remove('busy');
    this.targetProgress.textContent = '';
  }

  private runTarget(): void {
    const s = this.store;
    if (this.batch.running) {
      this.batch.cancel();
      this.targetBtn.classList.remove('busy');
      this.targetProgress.textContent = tl('Abgebrochen');
      return;
    }
    const key: ViaTargetKey = s.ui.level === 'expert' ? s.ui.targetKey : 'antipad';
    const target = s.params.diff ? s.ui.targetDiff : s.ui.target;
    const label = TARGET_KEYS.find((k) => k.key === key)!.label;
    const u = s.ui.unit;
    this.targetBtn.classList.add('busy');
    this.targetProgress.textContent = tl('Suche …');
    let n = 0;
    this.batch
      .target(s.stack, s.params, key, target, VIA_LEVELS[s.ui.precision], (x, z) => {
        n++;
        this.targetProgress.textContent = tl`Schritt ${n}: ${label} ${fmtLen(x, u)} ${UNIT_LABEL[u]} → ${fmt(z, 4)} Ω`;
      })
      .then((r) => {
        this.targetBtn.classList.remove('busy');
        this.targetProgress.textContent = '';
        s.setParams({ [key]: r.value } as Partial<ViaParams>);
        const xv = `${fmtLen(r.value, u)} ${UNIT_LABEL[u]}`;
        if (r.ok) toast(`${label} = ${xv} → ${fmt(r.z, 4)} Ω`);
        else toast(`${r.message ?? tl('Ziel nicht exakt erreicht')}${isFinite(r.z) ? tl` – bestes Ergebnis ${label} ${xv}` : ''}`, 'err');
      })
      .catch((e: Error) => {
        this.targetBtn.classList.remove('busy');
        this.targetProgress.textContent = '';
        if (e.message) toast(tl('Fehler: ') + e.message, 'err');
      });
  }

  sync(): void {
    const s = this.store;
    const p = s.params;
    const u = s.ui.unit;
    const expert = s.ui.level === 'expert';
    this.syncStatus();
    (this.root.querySelector('.tq') as HTMLElement).textContent = p.diff ? 'Z_diff' : 'Z_via';
    const tv = p.diff ? s.ui.targetDiff : s.ui.target;
    if (document.activeElement !== this.targetInput) this.targetInput.value = fmt(tv, 4);
    const keys = TARGET_KEYS.filter((k) => !k.diffOnly || p.diff);
    const sig = keys.map((k) => k.key).join();
    if (this.targetKey.dataset.sig !== sig) {
      this.targetKey.dataset.sig = sig;
      this.targetKey.replaceChildren(...keys.map((k) => el('option', { value: k.key }, [k.label])));
    }
    this.targetKey.value = keys.some((k) => k.key === s.ui.targetKey) ? s.ui.targetKey : 'antipad';
    this.heroLabel.textContent = p.diff ? tl('Differenzielle Via-Impedanz') : tl('Via-Impedanz');

    if (this.error) {
      this.heroValue.innerHTML = '<span class="err">—</span>';
      this.heroSub.textContent = this.error;
      this.hero.classList.remove('stale');
      this.grid.replaceChildren();
      this.warn.replaceChildren();
      this.targetDev.textContent = '';
      return;
    }
    if (!this.last) {
      this.heroValue.innerHTML = '<span class="muted">…</span>';
      return;
    }
    const { r } = this.last;
    const stale = !this.last.key.startsWith(this.currentKey()) || r.diff !== p.diff;
    this.hero.classList.toggle('stale', stale);
    this.heroValue.innerHTML = `${fmt(r.zvia, 4, true)}<span class="unit">Ω</span>`;
    const st = s.stack;
    this.heroSub.innerHTML = tl`Signalpfad ${st.cu[p.entry]?.name ?? ''} → ${st.cu[p.exit]?.name ?? ''} · √(L/C) <span class="muted">· Netz ±${fmt(Math.max(r.relErr, 1e-5) * 100, 1)} %</span>`;
    if (r.diff === p.diff) {
      const dev = r.zvia - tv, rel = dev / tv;
      this.targetDev.className = 'target-dev ' + (Math.abs(rel) < 0.02 ? 'good' : Math.abs(rel) < 0.08 ? 'warn' : 'bad');
      this.targetDev.innerHTML = Math.abs(rel) < 2e-4 ? tl('✓ <span>getroffen</span>') : `${dev >= 0 ? '+' : '−'}${fmt(Math.abs(dev), 3)} Ω <span>(${rel >= 0 ? '+' : '−'}${fmt(Math.abs(rel) * 100, 2)} %)</span>`;
    }

    const items: [string, string, string?, string?][] = [];
    const zref = r.diff ? p.zRefDiff : p.zRef;
    const z0 = r.diff ? zref / 2 : zref;
    const sp = sParams(r.odd, p.fEval, z0);
    const prof = profile(r.odd).filter((x) => x.part === 'path').map((x) => x.zl * (r.diff ? 2 : 1));
    const pre = r.diff ? 'Sdd' : 'S';
    items.push(['L', `${fmt(r.L * 1e12, 4, true)} pH`, r.diff ? tl('Differenzielle Schleifeninduktivität des Signalpfads') : tl('Schleifeninduktivität des Signalpfads (mit Rückstrom über die Masse-Vias)')]);
    items.push(['C', `${fmt(r.C * 1e15, 4, true)} fF`, r.diff ? tl('Differenzielle Kapazität des Signalpfads') : tl('Kapazität des Signalpfads zu den Ebenen und Masse-Vias, Pads eingeschlossen')]);
    items.push([tl('Laufzeit'), `${fmt(r.delay * 1e12, 3, true)} ps`, tl('Laufzeit zwischen den Anschlusslagen')]);
    if (prof.length) items.push([tl('Z-Profil'), `${fmt(Math.min(...prof), 3)}–${fmt(Math.max(...prof), 3)} Ω`, tl('Lokale Impedanz √(L/C) entlang des Signalpfads (Pads und Ebenen senken sie)')]);
    if (r.zcm !== undefined) items.push(['Z_cm', `${fmt(r.zcm, 4, true)} Ω`, tl('Gleichtaktimpedanz (Rückstrom über die Masse-Vias)')]);
    items.push([pre + '21', `${fmt(dB(sp.s21), 3, true)} dB`, tl`Transmission bei ${fmt(p.fEval, 3)} GHz (Ports ${fmt(zref, 3)} Ω${r.diff ? tl(' differenziell') : ''})`]);
    items.push([pre + '11', `${fmt(dB(sp.s11), 3, true)} dB`, tl`Reflexion bei ${fmt(p.fEval, 3)} GHz (Ports ${fmt(zref, 3)} Ω${r.diff ? tl(' differenziell') : ''})`]);
    if (r.stubLen > 0.02) {
      items.push([
        tl('Stub-Resonanz'),
        isFinite(r.fStub) ? `${fmt(r.fStub, 3, true)} GHz` : '–',
        tl`Einbruch der Transmission durch den längeren Stub (${fmtLen(r.stubLen, u, 3)} ${UNIT_LABEL[u]}), aus dem Leitungsmodell des Vias. ` +
          tl`Pads und Antipads belasten den Stub, deshalb liegt er unter der reinen λ/4-Abschätzung${isFinite(r.fStubQW) ? ` (${fmt(r.fStubQW, 3, true)} GHz)` : ''}.`,
      ]);
      items.push(['C Stub', `${fmt(r.odd.Cstub * 1e15 * (r.diff ? 0.5 : 1), 4, true)} fF`, tl('Kapazität des ungenutzten Via-Teils')]);
    }
    if (r.diff) items.push(['Z_odd', `${fmt(r.zvia / 2, 4, true)} Ω`, tl('Gegentaktimpedanz je Via (= Z_diff/2)')]);
    if (expert) {
      items.push([tl('C gesamt'), `${fmt(r.odd.Ctotal * 1e15 * (r.diff ? 0.5 : 1), 4, true)} fF`, tl('Gesamte Via-Kapazität einschließlich Stubs')]);
      const R = r.slices2d?.gapR ?? [], A = r.slices2d?.planeR ?? [];
      const L = (v: number) => (isFinite(v) ? fmtLen(v, u, 3) : '∞');
      items.push([tl('Ersatz R'), `${R.map(L).join(' / ')} ${UNIT_LABEL[u]}`, tl('Radius des koaxialen Ersatz-Rückleiters, aus dem 2D-Schnitt zwischen den Ebenen') + (r.diff ? ' (odd/even)' : ''), 'wide']);
      items.push([tl('Ersatz-Antipad'), `${A.map(L).join(' / ')} ${UNIT_LABEL[u]}`, tl('Radius des runden Ersatz-Antipads, aus dem 2D-Schnitt durch eine Ebene') + (r.diff ? ' (odd/even)' : ''), 'wide']);
    }
    const shown = expert ? items : items.filter(([k]) => SIMPLE_ITEMS.has(k));
    this.grid.replaceChildren(...shown.map(([k, v, t, c]) => el('div', { class: 'kv ' + (c ?? ''), title: t ?? '' }, [el('span', {}, [k]), el('b', {}, [v])])));

    const notes = [...r.warnings];
    if (!r.diff && p.gnd <= 2) notes.push(tl('Nur 1–2 Masse-Vias: das rotationssymmetrische Ersatzmodell ist hier grob.'));
    if (r.diff && p.gnd === 0) notes.push(tl('Ohne Masse-Vias hat der Gleichtakt keinen definierten Rückweg; Z_cm entfällt.'));
    this.warn.replaceChildren(...notes.map((n) => el('div', { class: 'warn-item' }, ['⚠ ', n])));
    this.info.innerHTML = tl`<span>Stufen ${r.levels.join('+')}</span><span>${fmt(r.ms, 3)} ms</span><span>${r.even ? tl('2 Moden') : tl('1 Mode')}</span><span>Richardson-extrapoliert</span>`;
  }
}
