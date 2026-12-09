// Texts of the public website around the tools: what search engines see of each
// tool page (title, description, a short static introduction) and the info
// pages (method, disclaimer, imprint, privacy), in English and German.
import { SITE } from '../src/site.config';

export type Lang = 'en' | 'de';
export const LANGS: Lang[] = ['en', 'de'];

interface Meta {
  title: string;
  desc: string;
  h1: string;
  intro: string;
}

export interface ToolPage {
  /** served file name (the German copy lies in de/) */
  file: string;
  /** the Vite page it is built from */
  src: string;
  /** starting point for a first visit: topology[:diff] of the trace tool */
  preset?: string;
  meta: Record<Lang, Meta>;
}

export const TOOL_PAGES: ToolPage[] = [
  {
    file: 'index.html',
    src: 'index.html',
    meta: {
      en: {
        title: 'PCB Trace Impedance Calculator – 2D Field Solver | Impedance Studio',
        desc: 'Free impedance calculator for microstrip, stripline and differential pairs with a 2D field solver: stackup, solder mask, etching, losses and target-width search. Runs in your browser.',
        h1: 'PCB trace impedance calculator',
        intro: 'Characteristic impedance of microstrip, embedded microstrip, stripline and broadside-coupled lines, single-ended and differential, from a finite-element field solver with live field plots.',
      },
      de: {
        title: 'Impedanzrechner für Leiterbahnen – 2D-Feldlöser | Impedance Studio',
        desc: 'Kostenloser Impedanzrechner für Microstrip, Stripline und differenzielle Paare mit 2D-Feldlöser: Lagenaufbau, Lötstopplack, Ätzflanken, Verluste und Suche nach der Zielbreite. Läuft im Browser.',
        h1: 'Impedanzrechner für Leiterbahnen',
        intro: 'Wellenwiderstand von Microstrip, Embedded Microstrip, Stripline und Broadside-gekoppelten Leitungen, single-ended und differenziell, aus einem Finite-Elemente-Feldlöser mit Live-Feldbild.',
      },
    },
  },
  {
    file: 'microstrip.html',
    src: 'index.html',
    preset: 'microstrip',
    meta: {
      en: {
        title: 'Microstrip Impedance Calculator – Field Solver | Impedance Studio',
        desc: 'Microstrip impedance from a 2D field solver with solder mask, trapezoidal etching and copper thickness, compared with Hammerstad-Jensen. Finds the trace width for 50 Ω.',
        h1: 'Microstrip impedance calculator',
        intro: 'Impedance, effective permittivity and delay of a microstrip line on the outer layer, with solder mask and trapezoidal cross-section, from a 2D field solver.',
      },
      de: {
        title: 'Microstrip-Impedanz berechnen – Feldlöser | Impedance Studio',
        desc: 'Microstrip-Impedanz aus einem 2D-Feldlöser mit Lötstopplack, trapezförmigen Ätzflanken und Kupferdicke, im Vergleich mit Hammerstad-Jensen. Findet die Leiterbreite für 50 Ω.',
        h1: 'Microstrip-Impedanz berechnen',
        intro: 'Impedanz, effektive Permittivität und Laufzeit einer Microstrip auf der Außenlage, mit Lötstopplack und trapezförmigem Querschnitt, aus einem 2D-Feldlöser.',
      },
    },
  },
  {
    file: 'stripline.html',
    src: 'index.html',
    preset: 'stripline',
    meta: {
      en: {
        title: 'Stripline Impedance Calculator – Symmetric and Asymmetric | Impedance Studio',
        desc: 'Stripline impedance between two reference planes, symmetric or offset, single-ended or differential, from a 2D field solver. Validated against Cohn and Wheeler.',
        h1: 'Stripline impedance calculator',
        intro: 'Impedance of a stripline on an inner layer between two planes, symmetric or asymmetric, from a 2D field solver that agrees with the exact solution to better than 0.03 %.',
      },
      de: {
        title: 'Stripline-Impedanz berechnen – symmetrisch und asymmetrisch | Impedance Studio',
        desc: 'Stripline-Impedanz zwischen zwei Bezugsebenen, symmetrisch oder versetzt, single-ended oder differenziell, aus einem 2D-Feldlöser. Validiert gegen Cohn und Wheeler.',
        h1: 'Stripline-Impedanz berechnen',
        intro: 'Impedanz einer Stripline auf einer Innenlage zwischen zwei Ebenen, symmetrisch oder asymmetrisch, aus einem 2D-Feldlöser, der die exakte Lösung auf besser als 0,03 % trifft.',
      },
    },
  },
  {
    file: 'differential-pair.html',
    src: 'index.html',
    preset: 'microstrip:diff',
    meta: {
      en: {
        title: 'Differential Pair Impedance Calculator – Zdiff, Zodd, Zeven | Impedance Studio',
        desc: 'Differential impedance of edge- and broadside-coupled pairs on microstrip and stripline: Zdiff, Zodd, Zeven and common mode from a 2D field solver, with spacing and width search.',
        h1: 'Differential pair impedance calculator',
        intro: 'Differential, odd-, even- and common-mode impedance of coupled pairs, edge- or broadside-coupled, from a 2D field solver with modal analysis.',
      },
      de: {
        title: 'Differenzielle Impedanz berechnen – Zdiff, Zodd, Zeven | Impedance Studio',
        desc: 'Differenzielle Impedanz von nebeneinander und übereinander gekoppelten Paaren auf Microstrip und Stripline: Zdiff, Zodd, Zeven und Gleichtakt aus einem 2D-Feldlöser, mit Suche nach Abstand und Breite.',
        h1: 'Differenzielle Impedanz berechnen',
        intro: 'Differenzielle, Odd-, Even- und Gleichtakt-Impedanz gekoppelter Paare, nebeneinander oder übereinander, aus einem 2D-Feldlöser mit Modalanalyse.',
      },
    },
  },
  {
    file: 'via.html',
    src: 'via.html',
    meta: {
      en: {
        title: 'Via Impedance Calculator – Field Solver, S-Parameters, TDR | Impedance Studio',
        desc: 'Via impedance, stub resonance, S-parameters and TDR for through, blind and micro vias with antipads, ground vias and back-drilling, from a field solver.',
        h1: 'Via impedance calculator',
        intro: 'Impedance, inductance, capacitance and frequency response of vias in the stackup, with antipads, ground vias, stubs and back-drilling.',
      },
      de: {
        title: 'Via-Impedanz berechnen – Feldlöser, S-Parameter, TDR | Impedance Studio',
        desc: 'Via-Impedanz, Stub-Resonanz, S-Parameter und TDR für Durchgangs-, Blind- und Microvias mit Antipads, Masse-Vias und Rückbohrung, aus einem Feldlöser.',
        h1: 'Via-Impedanz berechnen',
        intro: 'Impedanz, Induktivität, Kapazität und Frequenzgang von Vias im Lagenaufbau, mit Antipads, Masse-Vias, Stubs und Rückbohrung.',
      },
    },
  },
  {
    file: 'xtalk.html',
    src: 'xtalk.html',
    meta: {
      en: {
        title: 'PCB Crosstalk Calculator – NEXT and FEXT | Impedance Studio',
        desc: 'Near- and far-end crosstalk between PCB traces from a field solver and a multiconductor line model, with a limit check and a search for the spacing you need.',
        h1: 'PCB crosstalk calculator',
        intro: 'Near-end (NEXT) and far-end (FEXT) crosstalk between neighbouring traces in the time and frequency domain, with guard traces, neighbouring layers and spacing search.',
      },
      de: {
        title: 'Übersprechen (Crosstalk) berechnen – NEXT und FEXT | Impedance Studio',
        desc: 'Nah- und Fernübersprechen zwischen Leiterbahnen aus Feldlöser und Mehrleitermodell, mit Grenzwertprüfung und Suche nach dem nötigen Abstand.',
        h1: 'Übersprechen zwischen Leiterbahnen berechnen',
        intro: 'Nah- (NEXT) und Fernübersprechen (FEXT) zwischen benachbarten Leiterbahnen im Zeit- und Frequenzbereich, mit Schirmleitung, Nachbarlage und Abstandssuche.',
      },
    },
  },
  {
    file: 'channel.html',
    src: 'channel.html',
    meta: {
      en: {
        title: 'PCB Channel Simulator – S-Parameters, TDR and Eye Diagram | Impedance Studio',
        desc: 'Cascade traces, vias, connectors and components into a channel: insertion and return loss, TDR, step response and eye diagram, with dielectric and conductor losses.',
        h1: 'PCB channel simulator',
        intro: 'A whole signal path from traces, vias, lines and components: TDR along the path, S-parameters, step response and eye diagram.',
      },
      de: {
        title: 'Kanal-Simulation für Leiterplatten – S-Parameter, TDR, Augendiagramm | Impedance Studio',
        desc: 'Leiterbahnen, Vias, Steckverbinder und Bauteile zu einem Kanal verketten: Einfüge- und Rückflussdämpfung, TDR, Sprungantwort und Augendiagramm, mit dielektrischen und Leiterverlusten.',
        h1: 'Kanal-Simulation für Leiterplatten',
        intro: 'Ein ganzer Signalpfad aus Leiterbahnen, Vias, Leitungen und Bauteilen: TDR entlang des Pfads, S-Parameter, Sprungantwort und Augendiagramm.',
      },
    },
  },
  {
    file: 'stack.html',
    src: 'stack.html',
    meta: {
      en: {
        title: 'PCB Layer Stack-up Editor – Materials, Vias, Fabrication Drawing | Impedance Studio',
        desc: 'Document a PCB stack-up layer by layer: prepreg, core, polyimide, adhesive, solder mask and finish with Dk/Df from a material library, via types and press cycles, with a drawing for the fabricator, IPC-2581 export and a printable sheet. The trace, via, crosstalk and channel tools compute with it.',
        h1: 'PCB layer stack-up editor',
        intro: 'Builds the stack-up of a rigid or flex board sheet by sheet, as a fabricator documents it, and draws it with legend, vias, press cycles and remarks. Several sheets between two copper layers become one equivalent dielectric for the calculators.',
      },
      de: {
        title: 'Lagenaufbau der Leiterplatte – Materialien, Vias, Fertigungszeichnung | Impedance Studio',
        desc: 'Den Lagenaufbau Schicht für Schicht dokumentieren: Prepreg, Core, Polyimid, Kleber, Lötstopplack und Oberfläche mit Dk/Df aus einer Materialbibliothek, Via-Typen und Presszyklen, mit Zeichnung für den Hersteller, IPC-2581-Export und Fertigungsblatt. Leiterbahn, Via, Crosstalk und Kanal rechnen damit.',
        h1: 'Lagenaufbau der Leiterplatte',
        intro: 'Baut den Lagenaufbau einer starren oder flexiblen Leiterplatte Schicht für Schicht auf, wie ihn ein Hersteller dokumentiert, und zeichnet ihn mit Legende, Vias, Presszyklen und Bemerkungen. Mehrere Schichten zwischen zwei Kupferlagen werden für die Rechner zu einer Ersatzschicht.',
      },
    },
  },
  {
    file: 'board.html',
    src: 'board.html',
    meta: {
      en: {
        title: 'PCB Layout Impedance Check from IPC-2581 – Z0 and Return Paths | Impedance Studio',
        desc: 'Open an IPC-2581 file of your board: the impedance of every trace and pad from the copper above and below it, solved with a field solver, with missing references, crossed splits and gaps, neck-downs, split pairs, pads, via stubs and branches marked.',
        h1: 'PCB layout impedance check (IPC-2581)',
        intro: 'Reads an IPC-2581 export of a board in the browser, computes the impedance of every trace from its reference planes (formulas first, then every cross-section with the field solver) and shows where it breaks: no reference, crossed splits and slots, reference changes, impedance steps, pairs that part, pads, via stubs and branches.',
      },
      de: {
        title: 'Impedanz-Check des Layouts aus IPC-2581 – Z0 und Rückstromwege | Impedance Studio',
        desc: 'IPC-2581-Datei des Boards öffnen: die Impedanz jeder Leiterbahn und jedes Pads aus dem Kupfer darüber und darunter, mit dem Feldlöser gerechnet, mit fehlenden Referenzen, überquerten Splits und Lücken, Einschnürungen, getrennten Paaren, Pads, Via-Stubs und Abzweigen.',
        h1: 'Impedanz-Check des Layouts (IPC-2581)',
        intro: 'Liest den IPC-2581-Export eines Boards im Browser, rechnet die Impedanz jeder Leiterbahn aus ihren Referenzflächen (zuerst mit Formeln, dann jeden Querschnitt mit dem Feldlöser) und zeigt, wo sie bricht: fehlende Referenz, überquerte Splits und Schlitze, Referenzwechsel, Impedanzsprünge, getrennte Paare, Pads, Via-Stubs und Abzweige.',
      },
    },
  },
];

// ------------------------------------------------------------------ info pages
export type InfoName = 'method' | 'legal' | 'imprint' | 'privacy';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** a value from the site configuration, or a visible placeholder */
const val = (v: string, ph: string) => (v.trim() ? esc(v.trim()).replace(/\n/g, '<br>') : `<span class="ph">[${ph}]</span>`);

const operatorBlock = (l: Lang) => {
  const o = SITE.operator;
  return `<p>${val(o.name, l === 'en' ? 'Name' : 'Name')}<br>${val(o.address, l === 'en' ? 'Street, postcode, city, country' : 'Strasse, PLZ, Ort, Land')}<br>${
    l === 'en' ? 'E-mail' : 'E-Mail'
  }: ${o.email.trim() ? `<a href="mailto:${esc(o.email.trim())}">${esc(o.email.trim())}</a>` : `<span class="ph">[${l === 'en' ? 'e-mail address' : 'E-Mail-Adresse'}]</span>`}</p>`;
};

/** the imprint needs name, address and e-mail */
const unfilled = (l: Lang) =>
  !SITE.operator.name.trim() || !SITE.operator.address.trim() || !SITE.operator.email.trim()
    ? `<div class="todo">${
        l === 'en'
          ? 'Template: fill in <code>operator</code> in <code>src/site.config.ts</code> before publishing. Which details are required depends on your country and on whether the site is commercial (e.g. § 5 DDG in Germany, Art. 3 UWG in Switzerland, § 5 ECG in Austria). This text is not legal advice.'
          : 'Vorlage: vor der Veröffentlichung <code>operator</code> in <code>src/site.config.ts</code> ausfüllen. Welche Angaben nötig sind, hängt vom Land und davon ab, ob die Seite geschäftlich betrieben wird (z. B. § 5 DDG in Deutschland, Art. 3 UWG in der Schweiz, § 5 ECG in Österreich). Dieser Text ist keine Rechtsberatung.'
      }</div>`
    : '';

/** the hosting provider: SITE.hosting, or SITE_HOSTING from the environment of the build (a host's own build names itself) */
const HOSTING = (process.env.SITE_HOSTING || SITE.hosting).trim();

/** the privacy page needs the hosting provider */
const unfilledHost = (l: Lang) =>
  !HOSTING
    ? `<div class="todo">${
        l === 'en'
          ? 'Template: fill in <code>hosting</code> in <code>src/site.config.ts</code> before publishing.'
          : 'Vorlage: vor der Veröffentlichung <code>hosting</code> in <code>src/site.config.ts</code> eintragen.'
      }</div>`
    : '';

/** who runs the site, as far as given: a private operator may leave out name and address */
const responsible = (l: Lang) => {
  const o = SITE.operator;
  const name = o.name.trim(), addr = o.address.trim(), mail = o.email.trim();
  const who = name
    ? `${esc(name)}${addr ? '<br>' + esc(addr).replace(/\n/g, '<br>') : ''}`
    : l === 'en'
      ? 'This website is run by a private person, free of charge and without commercial purpose.'
      : 'Diese Website wird von einer Privatperson betrieben, kostenlos und ohne kommerzielle Absicht.';
  const contact = mail ? `<br>${l === 'en' ? 'Contact' : 'Kontakt'}: <a href="mailto:${esc(mail)}">${esc(mail)}</a>` : '';
  return `<p>${who}${contact}</p>`;
};

const VALIDATION: Record<Lang, string> = {
  en: `<table>
<thead><tr><th>Reference</th><th>Case</th><th>Deviation of the field solver</th></tr></thead>
<tbody>
<tr><td>Cohn, stripline t = 0 (exact conformal mapping)</td><td>w/b 0.2…2, εr 3.5…4.4</td><td>&lt; 0.03 %</td></tr>
<tr><td>Cohn, coupled stripline t = 0 (exact)</td><td>odd/even, three geometries</td><td>&lt; 0.03 %</td></tr>
<tr><td>Cohn 1960, broadside-coupled stripline t = 0 (exact for w/b ≥ 0.35)</td><td>w/b 0.4…1.5</td><td>&lt; 0.01 % (odd and even)</td></tr>
<tr><td>Rogers Corp., broadside examples RT/duroid 5880, 6002, 6006, TMM 10</td><td>Z₀ and coupling</td><td>to all published digits (0.01 Ω, 0.01 dB)</td></tr>
<tr><td>Wheeler 1978, thick stripline (formula ±0.5 %)</td><td>t = 18…70 µm</td><td>≤ 0.5 %</td></tr>
<tr><td>Hammerstad-Jensen, microstrip, thin and thick (formula ±0.2 % without thickness)</td><td>w/h 0.5…5</td><td>≤ 0.3 % (Z₀), ≤ 0.5 % (εeff)</td></tr>
<tr><td>Cohn/Wadell, thick coupled stripline (approximation)</td><td>odd/even</td><td>1…2.5 % (limit of the formula)</td></tr>
</tbody></table>`,
  de: `<table>
<thead><tr><th>Referenz</th><th>Fall</th><th>Abweichung des Feldlösers</th></tr></thead>
<tbody>
<tr><td>Cohn, Stripline t = 0 (exakte konforme Abbildung)</td><td>w/b 0,2…2, εr 3,5…4,4</td><td>&lt; 0,03 %</td></tr>
<tr><td>Cohn, gekoppelte Stripline t = 0 (exakt)</td><td>Odd/Even, drei Geometrien</td><td>&lt; 0,03 %</td></tr>
<tr><td>Cohn 1960, Broadside-gekoppelte Stripline t = 0 (exakt für w/b ≥ 0,35)</td><td>w/b 0,4…1,5</td><td>&lt; 0,01 % (Odd und Even)</td></tr>
<tr><td>Rogers Corp., Broadside-Beispiele RT/duroid 5880, 6002, 6006, TMM 10</td><td>Z₀ und Koppelfaktor</td><td>auf alle publizierten Stellen (0,01 Ω, 0,01 dB)</td></tr>
<tr><td>Wheeler 1978, dicke Stripline (Formel ±0,5 %)</td><td>t = 18…70 µm</td><td>≤ 0,5 %</td></tr>
<tr><td>Hammerstad-Jensen, Microstrip dünn und dick (Formel ±0,2 % ohne Dicke)</td><td>w/h 0,5…5</td><td>≤ 0,3 % (Z₀), ≤ 0,5 % (εeff)</td></tr>
<tr><td>Cohn/Wadell, dicke gekoppelte Stripline (Näherung)</td><td>Odd/Even</td><td>1…2,5 % (Grenze der Formel)</td></tr>
</tbody></table>`,
};

const REFERENCES = `<ul class="refs">
<li>S. B. Cohn, “Characteristic impedances of broadside-coupled strip transmission lines”, IRE Trans. MTT-8 (1960)</li>
<li>H. A. Wheeler, “Transmission-line properties of a strip line between parallel planes”, IEEE Trans. MTT-26 (1978)</li>
<li>E. Hammerstad, Ø. Jensen, “Accurate models for microstrip computer-aided design”, IEEE MTT-S (1980)</li>
<li>B. C. Wadell, <i>Transmission Line Design Handbook</i>, Artech House (1991)</li>
<li>A. R. Djordjevic, R. M. Biljic, V. D. Likar-Smiljanic, T. K. Sarkar, “Wideband frequency-domain characterization of FR-4 and time-domain causality”, IEEE Trans. EMC 43 (2001)</li>
<li>Rogers Corp., <i>Design equations for broadside and edgewise stripline</i></li>
</ul>`;

export interface InfoPage {
  name: InfoName;
  title: Record<Lang, string>;
  body: (l: Lang, disclaimer: string) => string;
}

const ALL_INFO_PAGES: InfoPage[] = [
  {
    name: 'method',
    title: { en: 'Method & validation', de: 'Methode & Validierung' },
    body: (l, disclaimer) =>
      l === 'en'
        ? `<p class="lead">Impedance Studio computes with field solvers rather than closed-form formulas alone. Every calculation runs in your browser; no input leaves your device.</p>
<div class="warn">${esc(disclaimer)}</div>
<h2>What is computed</h2>
<ul>
<li><b>Traces:</b> quasi-static (quasi-TEM) 2D field solver with linear finite elements on a mesh refined towards the corners, solved on two mesh levels and Richardson-extrapolated. It yields the capacitance and inductance matrices and from them, by modal analysis, Z₀, Z<sub>diff</sub>, Z<sub>odd</sub>, Z<sub>even</sub>, ε<sub>eff</sub> and delay, also for asymmetric stackups. Hatched reference planes are computed as a 3D unit cell.</li>
<li><b>Vias:</b> axisymmetric field solver with 2D boundary-element cuts through the planes and a 3D field for the trace connection; a line model gives S-parameters and TDR. Quasi-static, valid well below the frequencies at which the via radiates or the return path changes.</li>
<li><b>Crosstalk:</b> the same 2D field solver for all conductors and a lossless multiconductor line model (modal decomposition), in the time and frequency domain.</li>
<li><b>Channel:</b> a cascade of two-ports (ABCD matrices) with a causal wideband dielectric model (Djordjevic-Sarkar), skin effect and surface roughness; time-domain responses by FFT.</li>
<li><b>Layout:</b> the references of every trace and pad found in rasters of the copper layers; the impedance from closed-form formulas at once, then every distinct cross-section of the board with the 2D field solver of the trace tool in the background. Via stubs and branches with their quarter-wave frequency.</li>
</ul>
<p>The <i>Method</i> tab of each tool describes the model in detail, including its limits.</p>
<h2>Numerical error is not accuracy</h2>
<p>The “numerical error” shown with a result is only the discretisation error of the field solver, estimated from two mesh levels. It says how well the equations of the model are solved – not how well the model matches your board. In practice the difference between calculation and measurement is dominated by other things:</p>
<ul>
<li><b>Manufacturing tolerances:</b> trace width and etching, copper and dielectric thickness, plating, solder-mask thickness. Typical impedance tolerances of PCB manufacturers are ±10 % (±5 % on request).</li>
<li><b>Material data:</b> εr and tan δ depend on frequency, resin content and glass style; datasheets often quote one frequency and one construction. The glass-weave effect is not modelled.</li>
<li><b>Model limits:</b> quasi-TEM cross-sections, no radiation, idealised geometry (e.g. round antipads, infinite planes), lossless crosstalk model.</li>
</ul>
<p>The <i>tolerance analysis</i> in expert mode shows how much the manufacturing spread moves the impedance.</p>
<h2>Validation against literature</h2>
<p>The field solver is checked against exact solutions and published data in automated tests (standard precision):</p>
${VALIDATION.en}
${REFERENCES}
<h2>How to validate your design</h2>
<ol>
<li>Give your PCB manufacturer the stackup and the target impedances, not just trace widths. They adjust the widths with their own field solver and process data.</li>
<li>Order impedance test coupons and have them measured by TDR.</li>
<li>For critical high-speed channels, compare with a 3D full-wave simulation and with VNA measurements of a prototype.</li>
</ol>`
        : `<p class="lead">Impedance Studio rechnet mit Feldlösern statt nur mit Näherungsformeln. Alle Rechnungen laufen in deinem Browser; keine Eingabe verlässt dein Gerät.</p>
<div class="warn">${esc(disclaimer)}</div>
<h2>Was gerechnet wird</h2>
<ul>
<li><b>Leiterbahnen:</b> quasistatischer (quasi-TEM) 2D-Feldlöser mit linearen finiten Elementen auf einem zu den Ecken hin verfeinerten Netz, auf zwei Netzstufen gelöst und per Richardson extrapoliert. Er liefert die Kapazitäts- und Induktivitätsmatrix und daraus per Modalanalyse Z₀, Z<sub>diff</sub>, Z<sub>odd</sub>, Z<sub>even</sub>, ε<sub>eff</sub> und Laufzeit, auch in asymmetrischen Lagenaufbauten. Gehachte Bezugsflächen werden als 3D-Gitterzelle gerechnet.</li>
<li><b>Vias:</b> rotationssymmetrischer Feldlöser mit 2D-Randelement-Schnitten durch die Ebenen und einem 3D-Feld für den Leiterbahnanschluss; ein Leitungsmodell liefert S-Parameter und TDR. Quasistatisch, gültig deutlich unterhalb der Frequenzen, bei denen das Via abstrahlt oder sich der Rückstrompfad ändert.</li>
<li><b>Crosstalk:</b> derselbe 2D-Feldlöser für alle Leiter und ein verlustfreies Mehrleitermodell (Modalzerlegung), im Zeit- und Frequenzbereich.</li>
<li><b>Kanal:</b> Kettenschaltung von Zweitoren (ABCD-Matrizen) mit kausalem Breitband-Dielektrikum (Djordjevic-Sarkar), Skin-Effekt und Oberflächenrauheit; Zeitbereich per FFT.</li>
<li><b>Layout:</b> die Referenzen jeder Leiterbahn und jedes Pads aus Rastern der Kupferlagen; die Impedanz sofort aus geschlossenen Formeln, dann jeder verschiedene Querschnitt des Boards im Hintergrund mit dem 2D-Feldlöser des Leiterbahn-Tools. Via-Stubs und Abzweige mit ihrer λ/4-Frequenz.</li>
</ul>
<p>Der Reiter <i>Methode</i> in jedem Tool beschreibt das Modell im Einzelnen, samt seinen Grenzen.</p>
<h2>Numerischer Fehler ist nicht Genauigkeit</h2>
<p>Der „numerische Fehler“ neben einem Ergebnis ist nur der Diskretisierungsfehler des Feldlösers, geschätzt aus zwei Netzstufen. Er sagt, wie gut die Gleichungen des Modells gelöst sind – nicht, wie gut das Modell zu deiner Leiterplatte passt. In der Praxis bestimmen andere Dinge den Unterschied zwischen Rechnung und Messung:</p>
<ul>
<li><b>Fertigungstoleranzen:</b> Leiterbreite und Ätzung, Kupfer- und Dielektrikumsdicke, Galvanik, Lötstopplackdicke. Übliche Impedanztoleranzen der Leiterplattenhersteller sind ±10 % (±5 % auf Anfrage).</li>
<li><b>Materialdaten:</b> εr und tan δ hängen von Frequenz, Harzanteil und Glasgewebe ab; Datenblätter nennen oft nur eine Frequenz und einen Aufbau. Der Glasgewebe-Effekt ist nicht modelliert.</li>
<li><b>Grenzen des Modells:</b> quasi-TEM-Querschnitte, keine Abstrahlung, idealisierte Geometrie (z. B. runde Antipads, unendliche Ebenen), verlustfreies Crosstalk-Modell.</li>
</ul>
<p>Die <i>Toleranzanalyse</i> im Expertenmodus zeigt, wie stark die Fertigungsstreuung die Impedanz verschiebt.</p>
<h2>Validierung gegen Literatur</h2>
<p>Der Feldlöser wird in automatischen Tests gegen exakte Lösungen und veröffentlichte Daten geprüft (Standardpräzision):</p>
${VALIDATION.de}
${REFERENCES}
<h2>So validierst du dein Design</h2>
<ol>
<li>Gib dem Leiterplattenhersteller den Lagenaufbau und die Zielimpedanzen, nicht nur Leiterbreiten. Er passt die Breiten mit seinem eigenen Feldlöser und seinen Prozessdaten an.</li>
<li>Bestelle Impedanz-Testcoupons und lass sie per TDR messen.</li>
<li>Vergleiche kritische Hochgeschwindigkeitskanäle mit einer 3D-Vollwellensimulation und mit VNA-Messungen am Prototyp.</li>
</ol>`,
  },
  {
    name: 'legal',
    title: { en: 'Disclaimer', de: 'Haftungsausschluss' },
    body: (l, disclaimer) =>
      l === 'en'
        ? `<div class="warn">${esc(disclaimer)}</div>
<h2>Model calculations, not guaranteed values</h2>
<p>Impedance Studio is a calculation aid. Its results depend entirely on the values entered and on the simplifications of the models described under <a href="method.html">Method &amp; validation</a>. They are estimates that must be checked against the data of your PCB manufacturer and validated by measurement before they are used for production, purchasing or safety-relevant decisions.</p>
<h2>No warranty</h2>
<p>The tool is provided free of charge and “as is”. No warranty is given that the results are correct, complete or suitable for a particular purpose, nor that the service is available without interruption.</p>
<h2>Limitation of liability</h2>
<p>The operator is not liable for damage resulting from the use of the tool or its results, as far as the law permits. Liability for intent and gross negligence and for injury to life, body or health remains unaffected.</p>
<h2>External links</h2>
<p>Links to third-party websites are outside our responsibility; their operators are responsible for their content.</p>`
        : `<div class="warn">${esc(disclaimer)}</div>
<h2>Modellrechnungen, keine zugesicherten Werte</h2>
<p>Impedance Studio ist eine Rechenhilfe. Die Ergebnisse hängen vollständig von den eingegebenen Werten und von den Vereinfachungen der Modelle ab, die unter <a href="method.html">Methode &amp; Validierung</a> beschrieben sind. Sie sind Abschätzungen, die vor einer Verwendung für Fertigung, Einkauf oder sicherheitsrelevante Entscheidungen mit den Daten des Leiterplattenherstellers abgeglichen und durch Messung validiert werden müssen.</p>
<h2>Keine Gewährleistung</h2>
<p>Das Werkzeug wird kostenlos und „wie besehen“ bereitgestellt. Es wird keine Gewähr dafür übernommen, dass die Ergebnisse richtig, vollständig oder für einen bestimmten Zweck geeignet sind, noch dass der Dienst ohne Unterbrechung verfügbar ist.</p>
<h2>Haftungsbeschränkung</h2>
<p>Der Betreiber haftet nicht für Schäden, die aus der Nutzung des Werkzeugs oder seiner Ergebnisse entstehen, soweit das Gesetz dies zulässt. Die Haftung für Vorsatz und grobe Fahrlässigkeit sowie für Schäden aus der Verletzung von Leben, Körper oder Gesundheit bleibt unberührt.</p>
<h2>Externe Links</h2>
<p>Für die Inhalte verlinkter Seiten Dritter sind ausschließlich deren Betreiber verantwortlich.</p>`,
  },
  {
    name: 'imprint',
    title: { en: 'Imprint', de: 'Impressum' },
    body: (l) =>
      `${unfilled(l)}<h2>${l === 'en' ? 'Responsible for this website' : 'Verantwortlich für diese Website'}</h2>${operatorBlock(l)}${
        SITE.operator.extra.trim() ? `<p>${esc(SITE.operator.extra.trim()).replace(/\n/g, '<br>')}</p>` : ''
      }<p>${
        l === 'en'
          ? 'See also the <a href="legal.html">disclaimer</a> and the <a href="privacy.html">privacy policy</a>.'
          : 'Siehe auch den <a href="legal.html">Haftungsausschluss</a> und die <a href="privacy.html">Datenschutzerklärung</a>.'
      }</p>`,
  },
  {
    name: 'privacy',
    title: { en: 'Privacy policy', de: 'Datenschutzerklärung' },
    body: (l) => {
      const a = SITE.analytics;
      const host = HOSTING;
      return l === 'en'
        ? `${unfilledHost(l)}<h2>Who is responsible</h2>${responsible(l)}
<h2>In your browser</h2>
<p>All calculations run on your device. Inputs, profiles, projects and settings are stored in your browser's local storage (<code>localStorage</code>) so that they are there on your next visit; they are not sent to us or to anyone else. This includes your language choice and whether you have acknowledged the notice on the first visit. You can delete these data at any time through your browser's settings for this site. Project files and exports are created on your device and saved only where you save them.</p>
<p>Shared links carry the parameters after the <code>#</code> of the address. Browsers do not send this part to the server.</p>
<p>To work offline, the site installs a service worker that keeps a copy of the program files on your device.</p>
<h2>No cookies${a ? '' : ', no tracking'}</h2>
<p>This website sets no cookies${a ? '' : ' and uses no analytics or tracking services'}. No fonts, scripts or other resources are loaded from third parties${a ? ' except the page-view counter below' : ''}.</p>
${
  a
    ? `<h2>Page-view statistics</h2><p>We count page views with ${val(a.name, 'name and address of the service')}. The service sets no cookies, stores no IP addresses and builds no user profiles; it records the page visited, the referring site, browser type, operating system and country, aggregated. The basis is our legitimate interest in knowing how the site is used (Art. 31 Swiss FADP; where the GDPR applies, Art. 6(1)(f) GDPR).</p>`
    : ''
}
<h2>Hosting and server logs</h2>
<p>The website is hosted by ${val(host, 'name and address of the hosting provider')}. When you open a page, the server processes the data your browser sends with every request – IP address, date and time, the page requested, the referring page and the browser identification – in order to deliver the page and to keep the service secure. ${
            SITE.logDays.trim()
              ? `These logs are deleted after ${esc(SITE.logDays.trim())} days at the latest.`
              : 'How long the hosting provider keeps them is set out in its own privacy policy.'
          } We do not see these logs ourselves and do not combine them with other data. The basis is our legitimate interest in a secure and working website (Art. 31 Swiss FADP; where the GDPR applies, Art. 6(1)(f) GDPR).</p>
<h2>Your rights</h2>
<p>You have the right to information about the personal data processed about you, to rectification and erasure, to object to processing and to receive your data, and the right to lodge a complaint with the supervisory authority (in Switzerland the Federal Data Protection and Information Commissioner, FDPIC). ${
            SITE.operator.email.trim() ? 'Contact us at the address above.' : 'We store no data about you ourselves; for the server logs, contact the hosting provider.'
          }</p>`
        : `${unfilledHost(l)}<h2>Verantwortlich</h2>${responsible(l)}
<h2>In deinem Browser</h2>
<p>Alle Rechnungen laufen auf deinem Gerät. Eingaben, Profile, Projekte und Einstellungen werden im lokalen Speicher deines Browsers (<code>localStorage</code>) abgelegt, damit sie beim nächsten Besuch wieder da sind; sie werden weder an uns noch an Dritte übertragen. Dazu gehören auch die gewählte Sprache und ob du den Hinweis beim ersten Besuch bestätigt hast. Du kannst diese Daten jederzeit über die Website-Einstellungen deines Browsers löschen. Projektdateien und Exporte entstehen auf deinem Gerät und werden nur dort gespeichert, wo du sie speicherst.</p>
<p>Geteilte Links tragen die Parameter hinter dem <code>#</code> der Adresse. Diesen Teil senden Browser nicht an den Server.</p>
<p>Für die Offline-Nutzung installiert die Seite einen Service Worker, der eine Kopie der Programmdateien auf deinem Gerät hält.</p>
<h2>Keine Cookies${a ? '' : ', kein Tracking'}</h2>
<p>Diese Website setzt keine Cookies${a ? '' : ' und nutzt keine Analyse- oder Tracking-Dienste'}. Schriften, Skripte und andere Ressourcen werden nicht von Dritten geladen${a ? ', abgesehen vom unten genannten Seitenzähler' : ''}.</p>
${
  a
    ? `<h2>Seitenaufrufstatistik</h2><p>Wir zählen Seitenaufrufe mit ${val(a.name, 'Name und Anschrift des Dienstes')}. Der Dienst setzt keine Cookies, speichert keine IP-Adressen und bildet keine Nutzerprofile; erfasst werden zusammengefasst die aufgerufene Seite, die verweisende Seite, Browsertyp, Betriebssystem und Land. Grundlage ist unser berechtigtes Interesse zu wissen, wie die Seite genutzt wird (Art. 31 DSG; soweit die DSGVO anwendbar ist, Art. 6 Abs. 1 lit. f DSGVO).</p>`
    : ''
}
<h2>Hosting und Server-Logs</h2>
<p>Die Website wird bei ${val(host, 'Name und Anschrift des Hosters')} betrieben. Beim Aufruf einer Seite verarbeitet der Server die Daten, die dein Browser mit jeder Anfrage sendet – IP-Adresse, Datum und Uhrzeit, die aufgerufene Seite, die verweisende Seite und die Browserkennung –, um die Seite auszuliefern und den Dienst sicher zu betreiben. ${
            SITE.logDays.trim()
              ? `Diese Logs werden spätestens nach ${esc(SITE.logDays.trim())} Tagen gelöscht.`
              : 'Wie lange der Hoster sie aufbewahrt, regelt seine eigene Datenschutzerklärung.'
          } Wir sehen diese Logs selbst nicht ein und führen sie nicht mit anderen Daten zusammen. Grundlage ist unser berechtigtes Interesse an einer sicheren und funktionierenden Website (Art. 31 DSG; soweit die DSGVO anwendbar ist, Art. 6 Abs. 1 lit. f DSGVO).</p>
<h2>Deine Rechte</h2>
<p>Du hast das Recht auf Auskunft über die zu dir bearbeiteten Personendaten, auf Berichtigung und Löschung, auf Widerspruch gegen die Bearbeitung und auf Herausgabe deiner Daten sowie das Recht, dich bei der Aufsichtsbehörde zu beschweren (in der Schweiz beim Eidgenössischen Datenschutz- und Öffentlichkeitsbeauftragten, EDÖB). ${
            SITE.operator.email.trim() ? 'Kontakt über die oben genannte Adresse.' : 'Wir selbst speichern keine Daten über dich; für die Server-Logs wende dich an den Hoster.'
          }</p>`;
    },
  },
];

/** the info pages published: the imprint only when switched on */
export const INFO_PAGES: InfoPage[] = ALL_INFO_PAGES.filter((p) => p.name !== 'imprint' || SITE.imprint);
