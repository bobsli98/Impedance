// Lower panel of the channel page: TDR along the chain, S-parameters, the
// step at the output, the eye diagram and the method.

import type { ChStore, ChBottomTab } from '../store';
import type { ChEval } from '../evaluate';
import { zOfRho, chainABCD, segDelay } from '../model';
import { touchstone, abcdToS, freqGrid } from '../../suite/touchstone';
import { chainText } from '../resolve';
import { LineChart } from '../../ui/chart';
import { fmt } from '../../app/units';
import { el, segmented, download, icon } from '../../ui/dom';
import { tl } from '../../i18n';

const METHOD_HTML = tl`
<div class="method-grid">
  <div>
    <h4>Kette</h4>
    <p>Der Kanal ist eine Kette von Zweitoren zwischen zwei Ports mit der Port-Impedanz. Jedes
    Element steht als ABCD-Matrix; das Produkt ergibt S11 und S21 des ganzen Kanals.</p>
    <ul>
      <li><b>Leiterbahn:</b> Z und εeff aus dem 2D-Feldlöser des Leiterbahn-Profils (mit
      Verknüpfung zum Lagenaufbau), als Leitung der gewählten Länge. Die dielektrischen
      Verluste: C → C·(1 − j·tan δ<sub>eff</sub>) mit tan δ<sub>eff</sub> = Σ tan δ<sub>i</sub>·W<sub>i</sub>/W,
      jedes Dielektrikum (H₁, H₂, Hₛ, Lötstopplack) gewichtet mit seinem Anteil an der
      elektrischen Feldenergie aus dem Feldlöser. Luft ist verlustfrei – eine Microstrip hat
      deshalb weniger dielektrische Verluste als tan δ ihres Substrats. Der Lötstopplack
      bekommt tan δ des Substrats. εr und tan δ gelten bei der Bezugsfrequenz (Experte, Standard
      1 GHz); um sie herum folgt das Dielektrikum dem kausalen <b>Djordjevic-Sarkar-Modell</b>
      (Breitband-Debye, Pole von 10⁴ bis 10¹³ rad/s): tan δ bleibt fast gleich, εr sinkt um
      ≈ 1,47·tan δ je Dekade. Mit konstantem εr und tan δ käme am Ende einer langen Leitung
      schon vor der Laufzeit Signal an. Die Leiterverluste kommen aus dem Feld (siehe rechts).</li>
      <li><b>Via:</b> das Scheibenmodell des Via-Tools (axialsymmetrisch bzw. 3D-Feld) mit Pads,
      Antipads und Stubs, also auch die Resonanz eines Stubs.</li>
      <li><b>Leitung:</b> eine Leitung mit eigenen Werten, z. B. Kabel oder Steckverbinder;
      ihre Leiterdämpfung α<sub>c</sub> bei 1 GHz wächst mit √f.</li>
      <li><b>Bauteil:</b> konzentriert als T-Glied: Serien-R und -L je zur Hälfte, Querkapazität
      C nach Masse (Pads, Koppelkondensator, ESD-Schutz).</li>
    </ul>
    <p>Differenzielle Kanäle werden im Gegentakt gerechnet: jedes Element mit seiner
    Odd-Mode-Impedanz (Zdiff/2) und Laufzeit, die Ports mit Zdiff/2. Für symmetrische Paare
    ist das Sdd21 bzw. Sdd11; Modenkonversion durch Unsymmetrie ist nicht enthalten.</p>
  </div>
  <div>
    <h4>Zeitbereich</h4>
    <ul>
      <li><b>TDR:</b> Sprung mit Gauß-Flanke (eingestellte 10–90-%-Anstiegszeit) am Port 1, Port
      2 mit der Port-Impedanz abgeschlossen. Aus der Reflexion ρ(t) folgt
      Z(t) = Z_Port·(1 + ρ)/(1 − ρ). Die Zeitachse ist die Hin- und Rücklaufzeit: ein Element
      erscheint zwischen dem Doppelten seiner Anfangs- und Endzeit.</li>
      <li><b>Sprungantwort:</b> die Welle am Port 2 bezogen auf den einfallenden Sprung.</li>
      <li><b>Augendiagramm:</b> NRZ-Folge PRBS7 (127 Bit) mit der Datenrate, aus der
      Sprungantwort überlagert. Augenhöhe: kleinste „1“ minus größte „0“ im besten Abtastpunkt;
      Augenbreite: wie lange das Auge um diesen Punkt offen bleibt. Ohne Rauschen und Jitter
      der Quelle, ohne Entzerrung.</li>
    </ul>
    <h4>Leiterverluste</h4>
    <p>Skin-Effekt nach Wheelers Regel der inkrementellen Induktivität:
    R′ = R<sub>s</sub>/μ0 · ∂L′/∂n mit R<sub>s</sub> = √(π·f·μ0/σ). ∂L′/∂n ist die Änderung
    der Induktivität, wenn alle Leiteroberflächen – Leiterbahn und Bezugsebenen – um dn
    ins Metall zurückweichen; der 2D-Feldlöser rechnet sie als Differenz zweier so
    veränderter Querschnitte. So ist die Stromverdrängung an die Kanten und die Verteilung
    auf die Ebenen enthalten. Der innere Blindwiderstand ist so groß wie R′<sub>ac</sub>.</p>
    <p>Rauheit nach Groiss: R′<sub>ac</sub> wächst um
    K = 1 + exp(−(δ/(2·R<sub>q</sub>))<sup>1,6</sup>), δ = Skintiefe, R<sub>q</sub> =
    RMS-Rauheit; höchstens ×2. Bei tiefen Frequenzen geht R′ in den Gleichstromwiderstand
    des Leiterquerschnitts über: R′ = √(R′<sub>dc</sub>² + R′<sub>ac</sub>²).</p>
    <h4>Übersprechen</h4>
    <p>Ein Aggressor ist ein Nachbarsignal neben einer Leiterbahn, beschrieben durch ein
    Crosstalk-Profil (Querschnitt mit Aggressor und Opfer). Aus dessen Leitungsmatrizen
    (Feldlöser) folgt mit angepassten Enden für die Flanke des Kanals das Rauschen am Opfer
    s(t): am fernen Ende, wenn der Aggressor in dieselbe Richtung läuft (FEXT), am nahen,
    wenn er entgegenläuft (NEXT).</p>
    <p>Mit dem Einzelbit-Puls p(t) = s(t) − s(t − UI) liegt das Rauschen in einem Zeitpunkt
    zwischen Σ min(0, p(φ + k·UI)) und Σ max(0, p(φ + k·UI)); gezählt wird die ungünstigste
    Phase φ. Die „1“ sinkt um den negativen, die „0“ steigt um den positiven Teil, mehrere
    Aggressoren addieren sich. Aggressoren haben Datenrate, Anstiegszeit und Hub des Kanals;
    ihr Rauschen erreicht Port 2 ungedämpft (sicher abgeschätzt).</p>
    <h4>Grenzen</h4>
    <p>εr und tan δ folgen einem Modell, nicht einer Messung über die Frequenz; Glasgewebe-Effekte
    (Skew) sind nicht enthalten. Die Rauheit wirkt auf alle Oberflächen gleich; die
    Ebenen bekommen den Gleichstromanteil nicht. Kopplung zwischen den Elementen selbst ist
    nicht enthalten; Übersprechen nur von Aggressoren an Leiterbahnen.</p>
  </div>
</div>`;

const ZC = '#5fd4ff', S21C = '#5fd4ff', S11C = '#fbbf24', V2C = '#5fd4ff', V1C = 'rgba(255,190,140,0.75)';

export class ChBottom {
  readonly root: HTMLElement;
  private tabSeg: { root: HTMLElement; sync: () => void };
  private pages: Record<ChBottomTab, HTMLElement>;
  private tdr = new LineChart();
  private sp = new LineChart();
  private step = new LineChart();
  private eye: HTMLCanvasElement;
  private eyeBox: HTMLElement;
  private tdrNote = el('span', { class: 'hint' });
  private spNote = el('span', { class: 'hint' });
  private stepNote = el('span', { class: 'hint' });
  private eyeNote = el('span', { class: 'hint' });
  private ev: ChEval | null = null;
  private hi: string | null = null;
  /** hovering the TDR: round-trip time, null when the pointer leaves */
  onTdrHover: (t: number | null) => void = () => {};

  constructor(private store: ChStore) {
    this.tabSeg = segmented<ChBottomTab>(
      [
        { value: 'tdr', label: 'TDR', title: tl('Impedanz entlang des Kanals (Reflexion eines Sprungs am Port 1)') },
        { value: 'sparam', label: tl('S-Parameter'), title: tl('Einfügedämpfung |S21| und Rückflussdämpfung |S11| über der Frequenz') },
        { value: 'step', label: tl('Sprungantwort'), title: tl('Was am Port 2 von einem Sprung ankommt') },
        { value: 'eye', label: tl('Augendiagramm'), title: tl('PRBS7 mit der eingestellten Datenrate') },
        { value: 'method', label: tl('Methode') },
      ],
      () => store.ui.bottomTab,
      (v) => store.setUI({ bottomTab: v }),
      'tabs',
    );
    const csv = (title: string, f: () => void) => el('button', { type: 'button', class: 'btn ghost', title, onclick: f }, [icon('download'), 'CSV']);
    this.eye = el('canvas', { class: 'chart-canvas' }) as HTMLCanvasElement;
    this.eyeBox = el('div', { class: 'chart ch-eye' }, [this.eye]);
    new ResizeObserver(() => this.drawEye()).observe(this.eyeBox);
    this.tdr.onHover = (x) => this.onTdrHover(x);
    const page = (note: HTMLElement, body: HTMLElement, ...tools: HTMLElement[]) =>
      el('div', { class: 'page' }, [el('div', { class: 'toolbar-row' }, [note, el('div', { class: 'tb-spacer' }), ...tools]), body]);
    this.pages = {
      tdr: page(this.tdrNote, this.tdr.root, csv(tl('TDR als CSV'), () => this.csvTdr())),
      sparam: page(
        this.spNote,
        this.sp.root,
        el('button', { type: 'button', class: 'btn ghost', title: tl('S-Parameter als Touchstone-Datei für Schaltungssimulatoren (.s2p)'), onclick: () => this.touchstoneS() }, [icon('download'), 'Touchstone']),
        csv(tl('S-Parameter als CSV'), () => this.csvS()),
      ),
      step: page(this.stepNote, this.step.root, csv(tl('Sprungantwort als CSV'), () => this.csvStep())),
      eye: page(this.eyeNote, this.eyeBox),
      method: el('div', { class: 'page method', html: METHOD_HTML }),
    };
    this.root = el('section', { class: 'bottom card' }, [
      el('header', { class: 'bottom-head' }, [this.tabSeg.root]),
      el('div', { class: 'bottom-body' }, Object.values(this.pages)),
    ]);
  }

  set(ev: ChEval): void {
    this.ev = ev;
    this.sync();
  }

  /** an element hovered elsewhere: its band in the TDR */
  setHighlight(id: string | null): void {
    if (id === this.hi) return;
    this.hi = id;
    if (this.store.ui.bottomTab === 'tdr') this.drawTdr();
  }

  sync(): void {
    const tab = this.store.ui.bottomTab;
    this.tabSeg.sync();
    for (const [k, pg] of Object.entries(this.pages)) pg.classList.toggle('hidden', k !== tab);
    if (tab === 'tdr') this.drawTdr();
    else if (tab === 'sparam') this.drawS();
    else if (tab === 'step') this.drawStep();
    else if (tab === 'eye') this.drawEye();
  }

  private emptyText(): [string, string] {
    const ev = this.ev;
    if (!ev || !ev.params.elements.length) return [tl('Noch keine Elemente'), tl('Links Leiterbahnen, Vias, Leitungen oder Bauteile anfügen')];
    if (ev.error) return [tl('Der Kanal lässt sich nicht rechnen'), ev.error];
    return [tl('Rechnet …'), tl('Die Modelle der Leiterbahnen und Vias werden berechnet')];
  }

  /** the shown time range: the round trip and a little of what follows */
  private tEnd(): number {
    const ev = this.ev!;
    const w = ev.windows!;
    const rt = 2 * w[w.length - 1].t1;
    return rt + Math.max(4 * ev.params.rise, 0.15 * rt, 60);
  }

  // ---------------------------------------------------------------- TDR
  private drawTdr(): void {
    const ev = this.ev;
    if (!ev?.an || !ev.windows) {
      this.tdr.set([], { xLabel: 't (ps)', yLabel: 'Z (Ω)', xFormat: (v) => fmt(v, 4), yFormat: (v) => fmt(v, 4), empty: this.emptyText() });
      this.tdrNote.textContent = '';
      return;
    }
    const { time } = ev.an;
    const k = ev.zk, z0 = ev.z0;
    const end = this.tEnd();
    const pts: { x: number; y: number }[] = [];
    const n = time.t.length;
    let last = n - 1;
    while (last > 0 && time.t[last] > end) last--;
    const stride = Math.max(1, Math.floor(last / 1500));
    for (let i = 0; i <= last; i += stride) pts.push({ x: time.t[i], y: zOfRho(time.rho[i], z0) * k });
    // the impedances of the elements as entered, over their round-trip windows
    const ideal: { x: number; y: number }[] = [{ x: time.t[0], y: z0 * k }, { x: 0, y: z0 * k }];
    let zPrev = z0 * k;
    ev.items.forEach((it, i) => {
      const w = ev.windows![i];
      const z = it.z ?? zPrev;
      ideal.push({ x: 2 * w.t0, y: z }, { x: 2 * w.t1, y: z });
      zPrev = z;
    });
    const tEndIdeal = 2 * ev.windows[ev.windows.length - 1].t1;
    ideal.push({ x: tEndIdeal, y: z0 * k }, { x: Math.min(end, time.t[last]), y: z0 * k });
    const bands = ev.items.map((it, i) => {
      const w = ev.windows![i];
      const short = it.el.kind === 'trace' ? it.layerText || tl('LB') : it.el.kind === 'via' ? 'Via' : it.label;
      // a part takes no time: its trace in the TDR is as wide as the edge
      const r = it.el.kind === 'part' ? Math.max(ev.params.rise / 2, w.t1 - w.t0) : 0;
      return r ? { x0: w.t0 + w.t1 - r, x1: w.t0 + w.t1 + r, label: `${i + 1}`, hi: it.el.id === this.hi } : { x0: 2 * w.t0, x1: Math.max(2 * w.t1, 2 * w.t0 + 0.5), label: `${i + 1} ${short}`, hi: it.el.id === this.hi };
    });
    const zp = ev.params.diff ? ev.params.zRefDiff : ev.params.zRef;
    this.tdr.set(
      [
        { name: ev.params.diff ? 'Z diff (TDR)' : 'Z (TDR)', color: ZC, points: pts },
        { name: tl('Elemente ohne Flanke'), color: 'rgba(210,222,235,0.4)', dashed: true, points: ideal },
      ],
      {
        xLabel: tl('t (ps) Hin- und Rücklauf'),
        yLabel: ev.params.diff ? 'Z diff (Ω)' : 'Z (Ω)',
        xFormat: (v) => fmt(v, 4),
        yFormat: (v) => fmt(v, 4),
        hline: { y: zp, label: `Port ${fmt(zp, 4)} Ω` },
        crossings: false,
        bands,
      },
    );
    const s = ev.an.summary;
    this.tdrNote.textContent = tl`Z ${fmt(s.zmin, 4)} … ${fmt(s.zmax, 4)} Ω · Laufzeit ${fmt(s.delay, 4)} ps, Rundlauf ${fmt(2 * s.delay, 4)} ps · t_r ${fmt(ev.params.rise, 3)} ps`;
    this.tdrNote.title = tl('Zeitachse: Hin- und Rücklauf. Mit dem Zeiger über dem Diagramm zeigt die Ansicht oben, wo der Sprung gerade ist.');
  }

  // ---------------------------------------------------------------- S-parameters
  private drawS(): void {
    const ev = this.ev;
    if (!ev?.sweep || !ev.an) {
      this.sp.set([], { xLabel: 'f (GHz)', yLabel: 'dB', xFormat: (v) => fmt(v, 3), yFormat: (v) => fmt(v, 3), empty: this.emptyText() });
      this.spNote.textContent = '';
      return;
    }
    const sw = ev.sweep;
    const dd = ev.params.diff ? 'dd' : '';
    const pts = (a: number[]) => sw.f.map((f, i) => ({ x: f, y: a[i] }));
    const s0 = ev.sweep0;
    this.sp.set(
      [
        ...(s0 ? [{ name: tl('ohne Leiterverluste'), color: 'rgba(95,212,255,0.45)', dashed: true, points: pts(s0.s21) }] : []),
        { name: tl`|S${dd}21| Einfügung`, color: S21C, points: pts(sw.s21) },
        { name: tl`|S${dd}11| Reflexion`, color: S11C, axis: 'right' as const, points: pts(sw.s11) },
      ],
      {
        xLabel: 'f (GHz)',
        yLabel: `|S${dd}21| (dB)`,
        y2Label: `|S${dd}11| (dB)`,
        xFormat: (v) => fmt(v, 3),
        yFormat: (v) => fmt(v, 3),
        marker: ev.an.summary.fN,
      },
    );
    const s = ev.an.summary;
    const p = ev.params;
    const lc = ev.items.reduce((a, it) => a + (it.loss?.cond ?? 0), 0);
    const condText = !p.cond ? tl('ohne Leiterverluste') : s0 ? tl`davon Leiter ${fmt(lc, 3)} dB` : tl('keine Leiterverluste angegeben');
    this.spNote.textContent = tl`Nyquist f_N = ${fmt(s.fN, 3)} GHz: |S${dd}21| ${fmt(s.il, 3)} dB, |S${dd}11| ${fmt(s.rl, 3)} dB · ${condText}`;
    this.spNote.title = p.cond
      ? tl`Gestrichelte senkrechte Linie: Nyquist-Frequenz (halbe Datenrate). Blass gestrichelt: |S${dd}21| nur mit dielektrischen Verlusten. „davon Leiter“: Leiterdämpfung der Leiterbahnen und Leitungen bei f_N (angepasst gerechnet).`
      : tl('Gestrichelte Linie: Nyquist-Frequenz (halbe Datenrate). Leiterverluste sind ausgeschaltet (links unter „Verluste“).');
  }

  // ---------------------------------------------------------------- step
  private drawStep(): void {
    const ev = this.ev;
    if (!ev?.an || !ev.windows) {
      this.step.set([], { xLabel: 't (ps)', yLabel: '%', xFormat: (v) => fmt(v, 4), yFormat: (v) => fmt(v, 3), empty: this.emptyText() });
      this.stepNote.textContent = '';
      return;
    }
    const { time, eye } = ev.an;
    const end = Math.max(this.tEnd(), eye.t50 + 4 * ev.params.rise);
    const v1: { x: number; y: number }[] = [], v2: { x: number; y: number }[] = [];
    let last = time.t.length - 1;
    while (last > 0 && time.t[last] > end) last--;
    const stride = Math.max(1, Math.floor(last / 1500));
    for (let i = 0; i <= last; i += stride) {
      v1.push({ x: time.t[i], y: (1 + time.rho[i]) * 100 });
      v2.push({ x: time.t[i], y: time.v2[i] * 100 });
    }
    this.step.set(
      [
        { name: tl('Port 2 (Ausgang)'), color: V2C, points: v2 },
        { name: tl('Port 1 (Eingang)'), color: V1C, dashed: true, points: v1 },
      ],
      { xLabel: 't (ps)', yLabel: tl('% des einfallenden Sprungs'), xFormat: (v) => fmt(v, 4), yFormat: (v) => fmt(v, 3), crossings: false },
    );
    const r = riseOf(time.t, time.v2, eye.level);
    this.stepNote.textContent = tl`Ankunft (50 %) nach ${fmt(eye.t50, 4)} ps · Anstiegszeit am Ausgang ${r !== null ? fmt(r, 3) + ' ps' : '–'} (Eingang ${fmt(ev.params.rise, 3)} ps) · Pegel am Ende ${fmt(eye.level * 100, 3)} %`;
    this.stepNote.title = tl('Bezogen auf den einfallenden Sprung. Ohne Widerstand in Serie läuft der Pegel auf 100 %; Verluste lassen ihn langsam ansteigen, der Gleichstromwiderstand der Leiter hält ihn etwas darunter.');
  }

  // ---------------------------------------------------------------- eye
  private drawEye(): void {
    const box = this.eyeBox;
    const r = box.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = r.width, H = r.height;
    const cv = this.eye;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.width = W + 'px';
    cv.style.height = H + 'px';
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const css = getComputedStyle(box);
    const text = css.getPropertyValue('--chart-text') || 'rgba(220,230,240,0.7)';
    const grid = css.getPropertyValue('--chart-grid') || 'rgba(255,255,255,0.07)';
    const ev = this.ev;
    const eye = ev?.an?.eye;
    if (!ev || !eye) {
      const [a, b] = this.emptyText();
      ctx.fillStyle = text;
      ctx.textAlign = 'center';
      ctx.font = '12px var(--font-ui, system-ui)';
      ctx.fillText(a, W / 2, H / 2 - 8);
      ctx.font = '11px var(--font-ui, system-ui)';
      ctx.globalAlpha = 0.6;
      ctx.fillText(b, W / 2, H / 2 + 12);
      ctx.globalAlpha = 1;
      this.eyeNote.textContent = '';
      return;
    }
    const pad = { l: 58, r: 20, t: 18, b: 34 };
    let lo = 0, hi = eye.level;
    for (const tr of eye.traces) for (const v of tr) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
    const m = (hi - lo) * 0.08 || 0.05;
    lo -= m;
    hi += m;
    const X = (t: number) => pad.l + ((t + eye.ui) / (2 * eye.ui)) * (W - pad.l - pad.r);
    const Y = (v: number) => H - pad.b - ((v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    ctx.font = '11px var(--font-ui, system-ui)';
    ctx.lineWidth = 1;
    // grid: every 25 % of the step, every quarter UI
    for (let v = Math.ceil(lo * 4) / 4; v <= hi; v += 0.25) {
      const y = Math.round(Y(v)) + 0.5;
      ctx.strokeStyle = grid;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(W - pad.r, y);
      ctx.stroke();
      ctx.fillStyle = text;
      ctx.textAlign = 'right';
      ctx.fillText(`${fmt(v * 100, 3)} %`, pad.l - 8, y + 4);
    }
    for (let q = -4; q <= 4; q++) {
      const x = Math.round(X((q * eye.ui) / 4)) + 0.5;
      ctx.strokeStyle = q % 2 ? grid : 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, H - pad.b);
      ctx.stroke();
      if (q % 2 === 0) {
        ctx.fillStyle = text;
        ctx.textAlign = 'center';
        ctx.fillText(`${fmt((q * eye.ui) / 4, 3)}`, x, H - pad.b + 16);
      }
    }
    ctx.fillStyle = text;
    ctx.textAlign = 'center';
    ctx.fillText(tl('t (ps) um die Bitmitte'), pad.l + (W - pad.l - pad.r) / 2, H - 6);
    // traces
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.l, pad.t, W - pad.l - pad.r, H - pad.t - pad.b);
    ctx.clip();
    ctx.strokeStyle = 'rgba(95,212,255,0.22)';
    ctx.lineWidth = 1.3;
    for (const tr of eye.traces) {
      ctx.beginPath();
      tr.forEach((v, j) => (j ? ctx.lineTo(X(eye.tau[j]), Y(v)) : ctx.moveTo(X(eye.tau[j]), Y(v))));
      ctx.stroke();
    }
    ctx.restore();
    // opening
    if (eye.height > 0) {
      const xa = X(eye.span[0]), xb = X(eye.span[1]), xm = X(eye.at);
      const yt = Y(eye.top), yb = Y(eye.bottom);
      // what the aggressors take away: the "1" lower by their most negative noise, the "0" higher by the most positive
      const xt = ev.an!.xt;
      if (xt) {
        const ytx = Y(eye.top + xt.lo), ybx = Y(eye.bottom + xt.hi);
        ctx.fillStyle = 'rgba(248,113,113,0.22)';
        ctx.fillRect(xa, yt, xb - xa, ytx - yt);
        ctx.fillRect(xa, ybx, xb - xa, yb - ybx);
        ctx.strokeStyle = 'rgba(248,113,113,0.85)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(xa, ytx);
        ctx.lineTo(xb, ytx);
        ctx.moveTo(xa, ybx);
        ctx.lineTo(xb, ybx);
        ctx.stroke();
        ctx.setLineDash([]);
        const hx = ev.an!.summary.eyeHX ?? 0;
        const lbl = hx > 0 ? tl`mit Übersprechen ${fmt(hx * 100, 3)} %` : tl('mit Übersprechen geschlossen');
        ctx.font = '600 11px var(--font-ui, system-ui)';
        const tw = ctx.measureText(lbl).width;
        const lx = Math.min(Math.max(xm + 8, pad.l + 4), W - pad.r - tw - 8);
        const ly = (yt + yb) / 2 + 22;
        ctx.fillStyle = 'rgba(10,14,20,0.85)';
        ctx.fillRect(lx - 4, ly - 11, tw + 8, 15);
        ctx.fillStyle = '#fca5a5';
        ctx.textAlign = 'left';
        ctx.fillText(lbl, lx, ly);
      }
      ctx.strokeStyle = 'rgba(74,222,128,0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(xm, yt);
      ctx.lineTo(xm, yb);
      ctx.moveTo(xm - 5, yt);
      ctx.lineTo(xm + 5, yt);
      ctx.moveTo(xm - 5, yb);
      ctx.lineTo(xm + 5, yb);
      const ym = (yt + yb) / 2;
      ctx.moveTo(xa, ym);
      ctx.lineTo(xb, ym);
      ctx.moveTo(xa, ym - 4);
      ctx.lineTo(xa, ym + 4);
      ctx.moveTo(xb, ym - 4);
      ctx.lineTo(xb, ym + 4);
      ctx.stroke();
      const lbl = `${fmt(eye.height * 100, 3)} % · ${fmt(eye.width, 3)} ps`;
      ctx.font = '600 11px var(--font-ui, system-ui)';
      const tw = ctx.measureText(lbl).width;
      const lx = Math.min(Math.max(xm + 8, pad.l + 4), W - pad.r - tw - 8);
      ctx.fillStyle = 'rgba(10,14,20,0.85)';
      ctx.fillRect(lx - 4, ym - 22, tw + 8, 15);
      ctx.fillStyle = 'rgba(140,235,160,1)';
      ctx.textAlign = 'left';
      ctx.fillText(lbl, lx, ym - 11);
    } else {
      ctx.fillStyle = '#f87171';
      ctx.textAlign = 'center';
      ctx.font = '600 13px var(--font-ui, system-ui)';
      ctx.fillText(tl('Auge geschlossen'), pad.l + (W - pad.l - pad.r) / 2, pad.t + 18);
    }
    const p = ev.params;
    const xt = ev.an!.xt;
    this.eyeNote.textContent =
      tl`PRBS7 · ${fmt(p.rate, 4)} Gbit/s, UI ${fmt(eye.ui, 4)} ps · Höhe ${fmt(eye.height * 100, 3)} % des Sprungs · Breite ${fmt(eye.width, 3)} ps (${fmt((eye.width / eye.ui) * 100, 3)} % UI)` +
      (xt ? tl` · Übersprechen −${fmt(xt.x * 100, 3)} %` : '');
    this.eyeNote.title = xt
      ? tl('Ohne Rauschen, Jitter und Entzerrung; Bezug 100 % = einfallender Sprung. Rot: was die Aggressoren im ungünstigsten Fall (Bitfolge, Phase) vom Auge nehmen.')
      : tl('Ohne Rauschen, Jitter und Entzerrung; Bezug 100 % = einfallender Sprung');
  }

  // ---------------------------------------------------------------- CSV
  private csvTdr(): void {
    const ev = this.ev;
    if (!ev?.an) return;
    const { time } = ev.an;
    const end = this.tEnd();
    const lines = [`t_ps;rho;Z${ev.params.diff ? 'diff' : ''}_ohm`];
    const stride = Math.max(1, Math.floor(time.t.length / 4000));
    for (let i = 0; i < time.t.length && time.t[i] <= end; i += stride) lines.push(`${time.t[i].toFixed(3)};${time.rho[i].toFixed(6)};${(zOfRho(time.rho[i], ev.z0) * ev.zk).toFixed(4)}`);
    download(tl('kanal-tdr.csv'), lines.join('\n'), 'text/csv');
  }

  private csvS(): void {
    const sw = this.ev?.sweep;
    if (!sw) return;
    const dd = this.ev!.params.diff ? 'dd' : '';
    const s0 = this.ev!.sweep0;
    const lines = [`f_GHz;S${dd}21_dB;S${dd}11_dB${s0 ? tl`;S${dd}21_ohne_Leiterverluste_dB` : ''}`];
    sw.f.forEach((f, i) => lines.push(`${f.toFixed(5)};${sw.s21[i].toFixed(5)};${sw.s11[i].toFixed(5)}${s0 ? `;${s0.s21[i].toFixed(5)}` : ''}`));
    download(tl('kanal-s-parameter.csv'), lines.join('\n'), 'text/csv');
  }

  private touchstoneS(): void {
    const ev = this.ev;
    if (!ev?.complete || !ev.sweep) return;
    const p = ev.params;
    const segs = ev.items.map((i) => i.seg!);
    const delay = segs.reduce((a, s) => a + segDelay(s), 0);
    const txt = touchstone({
      title: p.diff ? tl('Kanal, Differenzmodus (Sdd)') : tl('Kanal'),
      ports: [tl('Anfang der Kette'), tl('Ende der Kette')],
      r0: p.diff ? 2 * ev.z0 : ev.z0,
      f: freqGrid(p.fMax, delay),
      S: (f) => abcdToS(chainABCD(segs, 2 * Math.PI * Math.max(f, 1e-3) * 1e9), ev.z0),
      notes: [
        tl`Kette: ${chainText(ev.items, p.diff, (mm) => `${fmt(mm, 4)} mm`)}`,
        tl('Kettenschaltung der Elemente mit ihren Verlusten; ohne Übersprechen.'),
        ...(p.diff ? [tl('Nur der Differenzmodus ist modelliert: Bezugsimpedanz differenziell.')] : []),
      ],
    });
    download(tl('kanal.s2p'), txt, 'text/plain');
  }

  private csvStep(): void {
    const ev = this.ev;
    if (!ev?.an) return;
    const { time } = ev.an;
    const lines = ['t_ps;port1;port2'];
    const stride = Math.max(1, Math.floor(time.t.length / 4000));
    for (let i = 0; i < time.t.length; i += stride) lines.push(`${time.t[i].toFixed(3)};${(1 + time.rho[i]).toFixed(6)};${time.v2[i].toFixed(6)}`);
    download(tl('kanal-sprungantwort.csv'), lines.join('\n'), 'text/csv');
  }
}

/** 10–90 % rise time of a step that ends at `level` (ps) */
export function riseOf(t: number[], v: number[], level: number): number | null {
  if (!(Math.abs(level) > 1e-6)) return null;
  const cross = (f: number): number | null => {
    const y = f * level;
    for (let i = 1; i < v.length; i++) if ((v[i - 1] - y) * (v[i] - y) <= 0 && v[i] !== v[i - 1]) return t[i - 1] + ((y - v[i - 1]) / (v[i] - v[i - 1])) * (t[i] - t[i - 1]);
    return null;
  };
  const a = cross(0.1), b = cross(0.9);
  return a !== null && b !== null && b > a ? b - a : null;
}
