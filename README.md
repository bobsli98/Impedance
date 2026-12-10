# Impedance Studio

*English:* a suite of PCB impedance calculators in the browser – traces, vias,
crosstalk and whole channels – with real field solvers and live field plots.
The interface is in English and German (root pages English, German copies in
`de/`); this README is in German. All results are model calculations based on
the values entered and must be validated (PCB manufacturer, TDR coupons) before
production.

Eine Suite von Impedanzrechnern für Leiterplatten im Browser, mit echten
Feldlösern und Live-Darstellung der Felder. Die Navigation oben wechselt
zwischen den Werkzeugen. Jedes funktioniert für sich allein; wer möchte, legt
einen gemeinsamen Lagenaufbau an, den alle nutzen können.

- **Lagenaufbau** (`stack.html`): der Aufbau der Leiterplatte Schicht für
  Schicht – Prepreg, Core, Polyimid, Kleber, Lötstopplack, Oberfläche – mit
  Materialbibliothek, Via-Typen, Presszyklen und Bemerkungen, als Zeichnung und
  Fertigungsblatt für den Hersteller. Die anderen Werkzeuge rechnen mit diesem
  Aufbau.
- **Leiterbahn** (`index.html`): 2D-Feldlöser (quasi-TEM, Finite Elemente) für
  den Querschnitt von Leiterbahnen und Paaren.
- **Via** (`via.html`): Impedanz, L, C, Laufzeit, Z-Profil, S-Parameter und TDR
  von Vias, mit Antipads, Masse-Vias, Stubs und Rückbohrung – in einer schnell
  beschriebenen Leiterplatte oder im vollständigen Lagenaufbau.
- **Crosstalk** (`xtalk.html`): Übersprechen zwischen benachbarten Leitungen
  (NEXT, FEXT) aus demselben 2D-Feldlöser und einer exakten Mehrleiter-Simulation
  im Zeit- und Frequenzbereich, mit Grenzwert und automatischer Suche nach dem
  nötigen Abstand.
- **Kanal** (`channel.html`): ein ganzer Signalpfad aus den Leiterbahn- und
  Via-Profilen des Projekts, Leitungen mit eigenen Werten (Steckverbinder,
  Kabel) und Bauteilen (Pads, Koppelkondensator, ESD-Schutz), hintereinander
  geschaltet: TDR entlang des Pfads, S-Parameter, Sprungantwort und
  Augendiagramm.
- **Layout** (`board.html`): eine IPC-2581-Datei des Boards öffnen; für jede
  Leiterbahn sucht das Werkzeug die Kupferflächen darüber und darunter, rechnet
  die Impedanz und zeigt, wo sie bricht: fehlende oder falsche Referenzen,
  überquerte Splits und Lücken, Einschnürungen, getrennte Paare – und die
  Diskontinuitäten, die keine Leiterbahn sind: Pads, Via-Stubs, Abzweige und
  offene Enden.

Neben dem Ergebnis stehen die **nächsten Fragen**, die man sich nach einer
Impedanz stellt: „Wie viel koppelt in die Nachbarleitung?“, „Was macht das Via
beim Lagenwechsel?“, „Kommt das Signal sauber an?“, „Hält der Wert die
Fertigungstoleranzen?“. Ein Klick öffnet das passende Werkzeug mit der gezeigten
Leitung (siehe [Werkzeuge verbinden](#werkzeuge-verbinden)).

Alle Werkzeuge führen eine **Profilliste** (z. B. „L3 · 50 Ω SE“, „L6 · 90 Ω
Diff“, „Via L1→L3“, „L3 · SE→SE · D 0,3 mm“, „L1 → Via → L6 · SE“). „Profile & Export“ fasst alle
Profile mit dem Lagenaufbau zu einem Bericht zusammen: drucken oder als PDF
speichern, als CSV-Tabelle oder als Projektdatei.

```bash
npm install
npm run dev      # Entwicklungsserver auf http://localhost:5173
npm run build    # statischer Build nach dist/ (läuft ohne Server-Backend)
npm test         # Genauigkeits- und Funktionstests
```

## Leiterbahn-Tool

- **Einfach und Experte:** Der Modus **Einfach** zeigt nur das Wesentliche:
  Leitungstyp, Breite, Abstand, Kupferdicke, Dielektrikum, Lötstopplack ein/aus,
  das Ergebnis (immer präzise gerechnet), die Zielimpedanz und die wichtigsten
  Leitungsparameter. Was nur im Expertenmodus einstellbar ist (Ätzung, Lackdicken,
  Versatz, …), gilt trotzdem und steht unter „Weitere Annahmen“.
  Der Modus **Experte** zeigt alles: Präzisionsstufen, Darstellungsoptionen,
  Sweep, Toleranzanalyse und den Formelvergleich. Die Parameterkarten lassen
  sich per Klick auf den Titel einklappen und zeigen dann eine Zusammenfassung
  ihrer Werte; Ätzung und Lötstopplack sind anfangs eingeklappt.
- **Leitungstypen:** Microstrip, Embedded Microstrip, Stripline (symmetrisch und
  asymmetrisch, mit unterschiedlichen εr oben und unten) und Broadside-gekoppelte
  Stripline. Alle außer Broadside gibt es single-ended und differenziell
  (edge-coupled). Beide Leiter eines Paars sind gleich breit.
- **Leiterform:** Leiterbahnen sind immer trapezförmig. Die Ätzflanke wird als
  Rückgang je Flanke (Δ), Flankenwinkel oder Ätzfaktor angegeben; Δ = 0 bzw.
  θ = 90° ergibt den idealisierten Rechteckquerschnitt.
  Die Breite W kann sich auf die breite Basis, die Mitte oder die schmale Seite
  beziehen. Bei Embedded Microstrip und Stripline lässt sich wählen, auf welchem
  Dielektrikum der Leiter geätzt wurde. Das bestimmt, wo die breite Seite liegt
  und welches Material die Flanken umgibt. Außenlagen-Microstrip ist immer von
  oben geätzt.
- **Lötstopplack** mit eigenem εr und den Dicken C₁ (über dem Substrat),
  C₂ (über dem Leiter) und C₃ (zwischen den Leitern).
- **Koplanare Masse** (Karte „Koplanare Masse“): Massestreifen auf der Lage der
  Leiterbahn neben ihr bzw. neben dem Paar, rechts im Abstand G, links wie
  rechts, mit eigenem Abstand G_L oder ohne; im Expertenmodus die Breite der
  Streifen W_G. Der Feldlöser rechnet sie als Leiter auf Masse mit (bei
  Stripline zwischen beiden Ebenen, nicht bei Broadside); die Referenzfläche ist
  dann massiv. Im Querschnitt lassen sich G und W_G ziehen. Zum Vergleich steht
  die CPWG-Formel (Ghione/Wadell, Microstrip single-ended, beide Seiten gleich;
  ohne Kupferdicke, Masse unendlich breit, gültig für G ≤ H): sie liegt für
  breite Spalte zu hoch, wo der Feldlöser gegen die Microstrip ohne Masse
  läuft. Die Karte sagt, wenn G groß gegen H ist (die Masse ändert Z dann kaum)
  oder W_G schmal.
- **Gehachte Bezugsflächen** (Karte „Referenzfläche“): die Ebene als Gitter aus
  Stegen, wie bei flexiblen Leiterplatten. Einstellbar: welche Ebene (bei
  Stripline und Broadside unten, oben oder beide), 45° oder 90°, Raster P
  (Mitte–Mitte) und Stegbreite B; im Expertenmodus der Versatz des Gitters zum
  Leiter und was hinter der Fläche liegt (Dielektrikum Hₕ mit εr, dann Luft oder
  eine durchgehende Masse). Die Karte zeigt Kupferanteil und Öffnung und warnt,
  wenn das Raster groß gegen den Abstand zur Fläche ist. Der Querschnitt zeigt
  die Fläche als Schnitt durch die Stege, dazu eine Draufsicht auf Gitter und
  Leiter mit der Rasterzelle. Wo der Schnitt liegt, stellt der Schieber
  „Schnitt“ unter der Draufsicht ein (gelbe Linie). Das Feldbild ist dann ein
  Schnitt durch die 3D-Lösung der Zelle an dieser Stelle: Über einem Steg endet
  das Feld auf dem Kupfer, über einer Öffnung greift es hindurch bis hinter die
  Fläche. |E| enthält auch den Anteil entlang der Leitung. Die Ergebnisse nennen Z über massiven Flächen, die Änderung durch die
  Hatch, L′ und C′ gegen massiv und die Faktoren der Leiterverluste von Fläche
  und Leiter. Zielsuche, Sweep und Toleranzanalyse rechnen mit der Hatch, auch
  über P und B selbst.
- **Eingabe** per Slider (logarithmisch für Längen), per Textfeld mit Einheiten
  und Rechenausdrücken (`5mil`, `0.1+0.02`, `35um`, bei der Kupferdicke auch `1oz`),
  per Pfeiltasten oder Mausrad und per Ziehen direkt im Querschnitt (Kanten,
  Abstand, Höhen).
- **Visualisierung** mit WebGL: |E|, Potential und Energiedichte, jeweils mit
  Feldlinien (Dichte proportional zum Fluss, optional animiert), Äquipotentiallinien,
  Netzansicht und Bemaßung. Ein Tooltip zeigt beim Überfahren φ, |E| und εr am
  Cursor. Bei Paaren lassen sich Odd- und Even-Mode umschalten.
- **Ergebnisse:** Z₀, Z_diff, Z_cm, Z_odd und Z_even, εeff und Laufzeit je Mode,
  L- und C-Matrix, Kopplungsfaktor, Nah- und Fernnebensprechen (NEXT, FEXT)
  und Wellenlänge.
  Daneben steht der Vergleich mit Näherungsformeln samt Abweichung:
  Hammerstad-Jensen und IPC-2141 (Microstrip), Kirschning-Jansen (gekoppelte
  Microstrip), Cohn und Wheeler (Stripline), Kapazitätssumme für asymmetrische
  Stripline-Lagen und ein Odd-Mode-Wandmodell für Broadside.
- **Zielimpedanz:** Die App passt einen beliebigen Parameter (W, S, H, εr, …)
  automatisch an, bis die Zielimpedanz erreicht ist. Die Suche läuft erst grob,
  dann mit der gewählten Präzision, und hält sich von ungültigen Geometrien fern.
- **Ungültige Geometrien** werden mit einem Grund abgewiesen: ein fast
  dreieckiger Leiter (Ätzabtrag zu groß für die Breite), sich berührende oder
  überlappende Leiter. Ein Zufallstest über 400 Parametersätze im ganzen
  Schieberegler-Bereich findet sonst keine Rechnung ohne endliches, plausibles
  Ergebnis (1 ≤ εeff ≤ größtes εr).
- **Parameter-Sweep** als Diagramm, mit Formelkurve und CSV-Export, auch für die
  modalen εeff. Ein Klick ins Diagramm übernimmt den Wert.
- **Toleranzanalyse:** Empfindlichkeiten ∂Z/∂x per Feldlöser, daraus Worst Case
  und RSS gegen eine einstellbare Spezifikation. Sweep und Analyse zeigen an,
  wenn sich die Geometrie seitdem geändert hat.
- **Mit Lage verknüpfen:** Unter „Dielektrikum“ verknüpft „Mit Lage
  verknüpfen …“ das Profil mit einer Signallage des gemeinsamen Aufbaus. Die
  nächsten Ebenen darüber und darunter werden zu Bezugsebenen, die Schichten
  dazwischen zu H mit dickengewichtetem εr. Eine Lage zwischen zwei Ebenen wird
  zur (meist asymmetrischen) Stripline, eine Außenlage zur Microstrip, eine
  Innenlage mit nur einer Ebene zur Embedded Microstrip. Auf welchem Dielektrikum
  der Leiter geätzt ist, folgt aus der Lage des Cores. Ändert sich der
  Lagenaufbau, folgen die Werte. Die Verknüpfung hängt an der Lage selbst, nicht
  an ihrer Nummer: Werden Lagen eingefügt, entfernt oder umbenannt,
  bleibt sie bei derselben Lage.
- **Zwei Lagen (Broadside):** Liegen zwei Signallagen direkt übereinander
  zwischen denselben Ebenen (z. B. L3/L4 im 6-Lagen-Aufbau), bietet der Dialog
  sie unter „Zwei Lagen“ an. Das Profil wird zur Broadside-Stripline mit je
  einer Leiterbahn auf jeder Lage: H₁ und H₂ sind die Abstände zu den Ebenen,
  Hₛ, εrₛ und Kern/Prepreg kommen vom Dielektrikum zwischen den beiden Lagen.
  Die Marken zeigen, von welcher Lage ein Wert stammt (L4, L3 oder L3/L4).
- **Lokal überschreiben:** H, εr und T einer verknüpften Leiterbahn lassen sich
  einfach ändern. Die Änderung gilt nur für dieses Profil und wird nie in den
  Lagenaufbau geschrieben. Eine Marke neben dem Wert zeigt, woher er kommt (Name
  der Lage) oder dass er überschrieben ist (↺, ein Klick nimmt wieder den Wert
  des Aufbaus). Der Wechsel zwischen Single und Diff behält die Werte der Lage.
  Wechselt man die Leitungsart, nimmt die Verknüpfung die passenden Lagen: von
  der Stripline auf L3 zu Broadside wird daraus L3/L4, sofern L3 genau eine
  solche Nachbarlage hat, und zurück wieder L3 allein. Dabei gelten alle Werte
  des Aufbaus neu. Passt die neue Leitungsart nicht zur Lage (z. B. Microstrip
  auf einer Innenlage), wird die Verknüpfung gelöst. Eine Meldung sagt jeweils,
  was passiert ist; Strg+Z nimmt es zurück.
- **Profile:** Über dem Querschnitt liegen die Profile als Tabs, mit Impedanz
  und Abweichung vom Ziel (grün bis 2 %, gelb bis 10 %, sonst rot). „+“ legt eine
  Kopie an; Umbenennen per Doppelklick, Duplizieren und Löschen über „⋯“. Jedes
  Profil hat seinen eigenen Undo-Verlauf. Ein geteilter Link öffnet sich als
  neues Profil. Ein Tab, dessen Lage sich seit der letzten Rechnung geändert hat,
  zeigt „–“, bis er geöffnet oder im Bericht nachgerechnet wird.
- **Komfort:** Einheiten mm, µm und mil; Undo/Redo; der Zustand steckt in der URL
  (Teilen-Link). Dazu kommen JSON-Export und -Import der Parameter eines Profils
  („Parameter ins Profil laden“; ein ganzes Projekt lädt „Profile & Export“),
  PNG-Export und das Kopieren einer Zusammenfassung.

### Feldlöser und Genauigkeit

Für jede Geometrie entsteht ein randangepasstes, zu Ecken hin geometrisch
verfeinertes Dreiecksnetz. Die Netzlinien folgen den Trapezflanken exakt. Gelöst
wird ∇·(εr∇φ)=0 mit linearen finiten Elementen und einem IC(0)-vorkonditionierten
CG-Verfahren. Je Leiter gibt es eine Rechnung mit und eine ohne Dielektrikum.
Daraus ergeben sich die Maxwell-Kapazitätsmatrix **C**, die Induktivitätsmatrix
**L** = c⁻²·C₀⁻¹ und per Modalanalyse alle Leitungsparameter: die
Wellenwiderstandsmatrix Zc = (LC)^-½·L und die modalen εeff als Eigenwerte von
C₀⁻¹C. Das gilt auch für Paare in asymmetrischem Lagenaufbau.

Gerechnet wird immer auf zwei Netzstufen. Aus dem O(h²)-Fehlerverhalten
extrapoliert die App per Richardson und schätzt daraus die angezeigte Unsicherheit.
Gegen die exakte konforme Abbildung (Cohn, t=0) liegt die Abweichung bei
Standardpräzision unter 0.03 %, auf der Stufe „Maximal“ im Bereich von 0.001 %.
Die Tests in `tests/accuracy.test.ts` prüfen das.

Die Angabe „numerischer Fehler ±… Ω“ unter dem Ergebnis ist nur dieser
Diskretisierungsfehler, keine Aussage über die Genauigkeit gegenüber der realen
Leiterplatte. Was die Fertigungsstreuung (Breite, Dicke, Höhe, εr) ausmacht, zeigt die
**Toleranzanalyse** im unteren Bereich – sie ist in der Praxis viel größer.

### Validierung gegen Literatur und veröffentlichte Daten

Alle Vergleiche laufen als Tests (`tests/accuracy.test.ts`), Feldlöser auf
Standardpräzision (Netzstufen 3+4):

| Referenz | Fall | Abweichung des Feldlösers |
|---|---|---|
| Cohn, Stripline t = 0 (exakte konforme Abbildung) | w/b 0.2…2, εr 3.5…4.4 | < 0.03 % |
| Cohn, gekoppelte Stripline t = 0 (exakt) | Odd/Even, drei Geometrien | < 0.03 % |
| Cohn 1960, Broadside-gekoppelte Stripline t = 0 (exakt für w/b ≥ 0.35) | w/b 0.4…1.5 | < 0.01 % (Odd und Even) |
| Rogers Corp., Broadside-Beispiele RT/duroid 5880, 6002, 6006, TMM 10 | Z₀ und Koppelfaktor | auf alle publizierten Stellen (0.01 Ω, 0.01 dB) |
| Wheeler 1978, dicke Stripline (Formel ±0.5 %) | t = 18…70 µm | ≤ 0.5 % |
| Hammerstad-Jensen, Microstrip t = 0 und dick (Formel ±0.2 % ohne Dicke) | w/h 0.5…5 | ≤ 0.3 % (Z₀), ≤ 0.5 % (εeff) |
| Cohn/Wadell, dicke gekoppelte Stripline (Näherung) | Odd/Even | 1…2.5 % (Grenze der Formel) |

Die Broadside-Formel (Cohn 1960) steht in der Formeltabelle, wenn T = 0, der
Aufbau homogen und ohne Versatz ist. Für reale Kupferdicken gilt sie nicht: der
Feldlöser zeigt, dass schon 5 µm Kupfer Z_diff um 2–5 % und 35 µm um 10–25 %
senken (die Seitenflächen der Leiter koppeln mit). Quellen: S. B. Cohn, „Characteristic impedances of
broadside-coupled strip transmission lines“, IRE Trans. MTT-8 (1960); Rogers
Corp., *Design equations for broadside and edgewise stripline*; H. A. Wheeler,
„Transmission-line properties of a strip line between parallel planes“, IEEE
Trans. MTT-26 (1978); E. Hammerstad, Ø. Jensen, „Accurate models for microstrip
computer-aided design“, IEEE MTT-S (1980); B. C. Wadell, *Transmission Line
Design Handbook* (1991).

Die Rechnung läuft in mehreren Web Workern parallel. Live gerechnet wird auf
groben Netzen: Stufen 1+2 beim Ziehen, 2+3 nach dem Loslassen, typisch auf 0.05 %
genau. Die präzise Lösung startet über den Knopf **Präzise berechnen**
(Strg+Enter) oder auf Wunsch automatisch nach jeder Änderung. Bereits präzise
berechnete Parametersätze kommen aus einem Cache.

### Gehachte Bezugsflächen

Eine gitterförmige Fläche wiederholt sich entlang der Leitung. Die App rechnet
deshalb eine 3D-Gitterzelle zwischen zwei Spiegelebenen (Länge P/2 bei 90°,
P/√2 bei 45°) mit finiter Integration auf einem Rechteckgitter:

- **C und C₀** aus der Elektrostatik (Potential an den Knoten, MIC(0)-CG).
- **L** aus der Magnetostatik mit idealen Leitern (Vektorpotential auf den
  Kanten, Eichung über einen Gradient-Divergenz-Term). Das Magnetfeld greift
  stärker durch die Öffnungen als das elektrische, mit Hatch gilt daher nicht
  mehr L·C₀ = μ₀ε₀. Das Verhältnis K = Γ·(c²C₀)⁻¹ der Zelle konvergiert schon
  auf groben Gittern; daraus folgt L zum genauen C₀.
- **Übertrag:** Dieselbe Zelle ohne Öffnungen ist der Bezug. Ihr Verhältnis
  überträgt die Wirkung auf das genaue 2D-Ergebnis
  (C = C₂D · C₃D,hatch / C₃D,massiv, bei Paaren als Matrix), so heben sich die
  Netzfehler der Zelle weitgehend auf. Leiter gehen als Rechteck gleicher
  Fläche ein; eine Leiterkante dicht an einer Linie des Musters rückt auf
  diese, damit keine Splitterzellen entstehen.
- **45°:** Die Stege liegen als Treppe auf dem Gitter und könnten ihre Breite
  nur in Stufen ändern. Gerechnet wird daher mit den zwei nächsten darstellbaren
  Breiten, dazwischen interpoliert; die Werte gehen stetig mit B, P und W.
- **Leiterverluste:** Wheelers Regel auf dem Gitter: die Gitterlinien an den
  Oberflächen der Fläche werden um ±dn verschoben, getrennt für Fläche und
  Leiter. Die Kanten der 45°-Stege kommen aus einer 90°-Zelle mit denselben
  Stegen. Das Kanal-Tool übernimmt beide Faktoren.
- **Ablauf:** Die Zelle läuft in Teilen (Magnetostatik je Stegbreite,
  Kantenanteil, C, C₀) parallel zu den 2D-Aufgaben. Bis sie fertig ist, zeigt
  die App das 2D-Ergebnis mit der letzten Korrektur als Schätzung. Live mit
  grober Zelle (Microstrip etwa 1–2 s), präzise mit feinerer (Unterschied
  typisch unter 0,3 %). Die Unsicherheit enthält einen Anteil von 4 % (fein)
  bzw. 8 % (grob) der Änderung durch die Hatch.

Grenzen: quasi-statisch, also gültig, solange das Raster klein gegen die
Wellenlänge ist. Angezeigt wird der Mittelwert über die Zelle; ist das Raster
groß gegen den Abstand zur Fläche, schwankt die Impedanz entlang der Leitung.
Das Feldbild ist ein Schnitt durch die elektrische Lösung der Zelle (Potential
zwischen den Gitterebenen interpoliert, Ez auf den Spiegelebenen null). Es ist
so grob wie die Zelle: Leiter erscheinen als Rechteck, live gröber als nach
„Präzise berechnen“. Bis die Zelle fertig ist, bleibt das letzte Schnittbild als
veraltet stehen; beim ersten Einschalten zeigt die App solange das Feld der
massiven Fläche. Das Crosstalk-Tool rechnet mit massiven Flächen. Die Tests in `tests/hatch.test.ts` prüfen Richtung und Größe der
Wirkung, die Grenzfälle, die Stetigkeit und die Zielsuche.

Die Ansicht folgt der Geometrie mit einem animierten Auto-Zoom. Wer selbst zoomt
(Mausrad, auf Touch-Geräten zwei Finger) oder verschiebt, schaltet ihn ab; `F`
oder ein Doppelklick schaltet ihn wieder ein. Ein Antippen oder ein Zittern von
wenigen Pixeln gilt nicht als Verschieben. Schiebt eine Änderung alle Leiter aus
dem Bild oder schrumpfen sie auf wenige Pixel, rahmt die Ansicht sie von selbst
wieder ein. Verliert der Browser die WebGL-Fläche (GPU-Reset, Speicherdruck auf
Handys), baut die Ansicht sie neu auf. Feldlinien beginnen nur an Leitern,
die gerade im Bild liegen. Auf Handy und Tablet hängt beim Scrollen durch die
Eingaben unten ein kleiner Chip mit dem aktuellen Ergebnis; ein Tipp darauf
springt zurück nach oben. Bei Änderungen an Dicke, Ätzung oder Trapezform blendet sich eine
Detail-Lupe auf die Leiterflanke ein, mit T, Δ, Flankenwinkel und Lackdicke.

## Via-Tool

- **Leiterplatte:** Im Modus **Schnell** (Standard) genügen Lagenzahl,
  Leiterplattendicke und εr (als Experte auch tan δ und Kupferdicke); die Lagen
  liegen gleichmäßig verteilt, ein Klick auf eine Lage schaltet zwischen Signal
  und Ebene um. Dieser Aufbau gehört nur zur aktuellen Rechnung und steckt im
  Teilen-Link. Im Modus **Lagenaufbau** rechnet das Tool mit dem gemeinsamen,
  detaillierten Aufbau der Suite. „Detailliert bearbeiten“ übernimmt den
  Schnell-Aufbau in den Editor.
- **Via-Arten:** durchgehende Vias, Blind/Buried-Vias und Microvias (einzelne
  Bohrung über eine oder mehrere Lagen). Jeweils single-ended oder als
  differenzielles Paar mit gemeinsamem ovalem oder getrennten runden Antipads.
- **Signalführung:** Ein- und Ausstiegslage sind frei wählbare Signallagen. Was
  vom Via darüber oder darunter übrig bleibt, ist ein offener Stub. Stubs lassen
  sich von oben oder unten rückbohren (Reststub, Bohrdurchmesser). Die
  Leiterbahnen der Anbindung (Breite W) laufen auf der Eingangslage in die eine
  und auf der Ausgangslage in die andere Richtung, beim Paar parallel quer zur
  Paarachse. Die Masse-Vias werden so verteilt, dass sie dazwischen Platz lassen;
  liegt trotzdem eines auf einer Leiterbahn, gibt es eine Warnung.
- **Geometrie:** Bohrung, Pad, Antipad auf allen Ebenen, Pitch des Paars,
  nicht-funktionale Pads (Experte), Masse-Vias (1–8 Stück, beim Paar auch keine) mit Abstand und
  Bohrung. Unzulässige Geometrien (Pad kleiner als Bohrung, Masse-Via im Antipad,
  Kurzschluss …) werden mit einer Meldung abgewiesen.
- **Ergebnisse:** Z_via bzw. Z_diff und Z_cm, L, C und Laufzeit des
  Signalpfads, Z-Profil entlang der Bohrung, C des Stubs, Stub-Resonanz (der
  Einbruch von S21 im Leitungsmodell, genau gesucht; durch die Last von Pads
  und Antipads etwas unter der reinen λ/4-Abschätzung, die im Tooltip steht),
  S21/S11 (Paare: Sdd21/Sdd11, im Expertenmodus auch Scc21) bis zu einer
  einstellbaren Frequenz mit CSV- und Touchstone-Export (`.s2p`, Paare als
  `.s4p` mit vier single-ended Ports aus Odd- und Even-Mode), und das TDR mit
  einstellbarer Anstiegszeit.
- **Zielimpedanz:** Antipad (im Expertenmodus auch Pad, Masse-Via-Abstand,
  Bohrung oder Pitch) wird automatisch angepasst, bis Z_via bzw. Z_diff
  stimmt.
- **Ansichten:** Seitenansicht als Schnitt längs der Leiterbahnen mit
  Lagenaufbau, Feldbild |E| oder Potential und Z-Profil daneben. Draufsicht als
  Schnitt auf einer wählbaren Lage (Kupferlage oder Mitte eines Dielektrikums)
  mit Leiterbahnen, Pads, Masse-Vias und Antipads. Beide Feldbilder kommen aus
  einer 3D-Lösung mit der Anbindung (siehe Methode); ein Tooltip zeigt |E| und
  Potential.
- **Einfach und Experte** wie im Leiterbahn-Tool; Undo/Redo, Teilen-Link mit
  Parametern und Lagenaufbau, JSON-Export und -Import.
- **Profile** wie im Leiterbahn-Tool, je mit eigener Leiterplatte (Schnell oder
  Lagenaufbau), z. B. ein Via pro Lagenwechsel oder Antipad-Variante. Ein Via im
  Modus „Lagenaufbau“ bleibt bei seinen Lagen, wenn Lagen eingefügt werden;
  fällt eine weg, rückt es auf die nächste. Undo nimmt eine Änderung am
  gemeinsamen Lagenaufbau nur in dem Profil zurück, in dem sie gemacht wurde,
  und nur bis zum nächsten Profilwechsel. Was ein anderes Profil oder ein
  anderer Tab am Aufbau geändert hat, bleibt stehen.

### Methode (Via)

Das Via wird als kurze, entlang der Bohrung veränderliche Leitung beschrieben:
je Scheibe in z eine Kapazität C und eine Induktivität L.

- **Kapazität:** rotationssymmetrischer FEM-Feldlöser in der r–z-Ebene (lineare
  Dreiecke mit Gewicht 2πr, gestaffeltes Netz an allen Kanten, IC-PCG). Er
  erfasst Pads, Antipads, Ebenen, Rückbohrungen und jede Lage mit eigenem εr.
  Die Ladung je Scheibe ergibt C(z); zwei Netzstufen werden je Scheibe per
  Richardson extrapoliert.
- **Induktivität:** L(z) = μ₀/2π · ln(r_außen/r_innen) mit dem Rückleiter
  zwischen den Ebenen (Masse-Via-Ring) bzw. dem Antipad-Rand in einer Ebene.
- **Masse-Vias, Paare, ovale Antipads:** 2D-Randelement-Schnitte zwischen den
  Ebenen und durch eine Ebene liefern je Mode (single-ended, odd, even)
  Ersatzradien für Rückleiter und Antipad, die im r–z-Modell dieselbe
  Kapazität je Länge ergeben.
- **Frequenzgang:** Jede Scheibe ist ein verlustbehaftetes Leitungsstück mit dem
  tan δ ihrer Lage; die Stubs sind offene Leitungen an den Ports. Das TDR
  entsteht aus S11 per FFT mit Gauß-Flanke.
- **Feldbild:** Das rotationssymmetrische Modell kennt weder einzelne Masse-Vias
  noch die Leiterbahnen, sein Feld sähe aus wie ein Pad, das nach allen Seiten
  gleich absteht. Die Bilder kommen deshalb aus einer eigenen quasistatischen
  3D-Lösung: finite Integration auf einem gestuften, an alle Kanten angepassten
  Gitter (Leitwert jeder Gitterkante aus εr und Fläche der vier angrenzenden
  Zellen), runde Leiter als Treppe, natürliche Ränder an der Box, sodass eine
  Leiterbahn über den Rand hinaus als gleichförmige Leitung weiterläuft, gelöst
  mit MIC(0)-PCG in einem eigenen Worker (typisch 0,1–0,7 s). Die Kennwerte
  bleiben beim Leitungsmodell von Pad zu Pad.

Geprüft wird gegen exakte Lösungen (Koax im r–z-Löser, Koax, exzentrischer
Koax und Zweidraht-Leitung im Randelementlöser, angepasste Leitung und
λ/4-Stub im Leitungsmodell), siehe `tests/via.test.ts`. Der 3D-Löser trifft
den Plattenkondensator exakt und eine Stripline auf unter 1 % gegenüber dem
2D-Feldlöser; dazu kommen Prüfungen der Anbindung (Feld nur unter der
Leiterbahn, Gegentakt antisymmetrisch), siehe `tests/field3d.test.ts`.

**Grenzen:** Das Modell ist quasistatisch und gilt, solange die
Ebenenabstände klein gegen die Wellenlänge sind. Resonanzen zwischen
Ebenenpaaren und Abstrahlung bildet es nicht ab; die Leiterbahnanschlüsse
gehen nur ins Feldbild ein, nicht in die Kennwerte. Bei nur einem oder zwei Masse-Vias und bei Paaren ist die
Rotationssymmetrie ein Ersatzmodell; gestapelte Microvias werden als eine Hülse
mit Pads auf jeder Lage gerechnet.

## Crosstalk-Tool

Das Crosstalk-Tool rechnet, wie viel von einer schaltenden Leitung (Aggressor)
auf eine ruhende Nachbarleitung (Victim) überspricht, am nahen Ende (NEXT) und
am fernen Ende (FEXT). Bedienung, Querschnitt und Feldbild entsprechen dem
Leiterbahn-Tool.

- **Einfach und Experte** wie im Leiterbahn-Tool. **Einfach** zeigt Leitungsart,
  Aggressor, Victim, Abstand, Lagen, Länge, Anstiegszeit und Abschluss, dazu
  NEXT und FEXT, den Grenzwert und die wichtigsten Kennwerte. **Experte** ergänzt
  Ätzung, Signalhub, Frequenzbereich, Präzisionsstufen, Leitungsmatrizen L und C,
  Gleichtakt-Übersprechen eines Victim-Paars, K_f, die modalen εeff und das
  Potentialbild.
- **Leitungsarten:** Microstrip, Embedded Microstrip, Stripline (auch
  asymmetrisch) und **Nachbarlage**: Victim auf der benachbarten Signallage
  (Dual-Stripline) mit Lagenabstand Hₛ, eigenem εr und seitlichem Versatz X.
- **Aggressor und Victim** jeweils single-ended oder als differenzielles Paar.
  „Victim wie Aggressor“ hält beide gleich; ausgeschaltet bekommt das Victim
  eigene Breite und eigenen Paarabstand (z. B. Takt-Paar neben einer
  Einzelleitung).
- **Anordnung:** Abstand D von Kante zu Kante. Optional ein zweiter Aggressor
  auf der anderen Seite des Victims, gleichzeitig geschaltet mit der Polarität,
  bei der sich beide Beiträge addieren (der ungünstigste Fall; bei einem Paar
  neben einer Einzelleitung gegenphasig), und eine Guard-Leiterbahn an Masse
  mitten im Spalt, mit Breite W_G. Passt der Guard nicht in den Spalt, gibt es
  eine Meldung.
- **Lagen** wie im Leiterbahn-Tool: H, εr, Kupferdicke, Lötstopplack, Ätzung.
  „Mit Lage verknüpfen …“ übernimmt die Werte aus einer Signallage des
  gemeinsamen Lagenaufbaus und hält sie aktuell, lokale Änderungen bleiben im
  Profil (Marke ↺ wie im Leiterbahn-Tool). Für die **Nachbarlage** wählt man
  zwei benachbarte Signallagen, z. B. „L3 → L4“ (Aggressor auf L3, Victim auf
  L4) oder umgekehrt. Hₛ, εrₛ und „Dazwischen: Kern/Prepreg“ kommen dann vom
  Dielektrikum zwischen den Lagen, H₁/H₂ von den Ebenen außen. Liegt der
  Aggressor auf der oberen Lage, wird der Querschnitt gespiegelt gezeichnet
  (Aggressor unten); elektrisch ändert das nichts. Der Wechsel der Leitungsart
  passt die Verknüpfung an wie im Leiterbahn-Tool (L3 ↔ L3/L4).
- **Signal:** gekoppelte Länge ℓ, Anstiegszeit t_r (10–90 %) und der Abschluss:
  **Angepasst** (alle Enden mit ihrer Wellenimpedanz, Paare in Gegen- und
  Gleichtakt), **Serie** (Quelle mit Z, ferne Enden offen, typisch für
  Punkt-zu-Punkt-Treiber) oder **Eigene** (Widerstände für Quelle und Last des
  Aggressors und beide Victim-Enden). Der Signalhub (Experte, Standard 1 V)
  rechnet die Werte in mV um. Länge, Anstiegszeit und Abschluss rechnen ohne
  neuen Feldlöser-Lauf sofort nach.
- **Ergebnisse:** NEXT und FEXT als Spitzenwert in % des Aggressor-Sprungs und in
  mV, mit Vorzeichen (FEXT auf Microstrip ist negativ). Dazu Z von Aggressor und
  Victim in dieser Anordnung, Laufzeit t_d, Sättigungslänge L_sat (ab ihr wächst
  NEXT nicht mehr), Rückwärts-Kopplungsfaktor K_b, im Expertenmodus K_f,
  Cm/C, Lm/L und D/H. Kurze Hinweise erklären Besonderheiten, etwa warum FEXT
  in homogenem Dielektrikum (Stripline) fast verschwindet oder warum NEXT bei
  kurzen Leitungen unter K_b bleibt.
- **Grenzwert:** NEXT, FEXT oder beide ≤ x %. Die Hero-Werte und die
  Profil-Tabs werden grün, gelb (über 80 % des Grenzwerts) oder rot. **Abstand
  finden** sucht den kleinsten Abstand D, ab dem der Grenzwert eingehalten
  bleibt, erst grob, dann mit der gewählten Präzision, und rundet auf den
  nächsten Mikrometer auf. Bei Nachbarlage wählt ein Feld daneben, was gesucht
  wird: der **Lagenabstand Hₛ** (wie dick das Dielektrikum zwischen den beiden
  Signallagen sein muss; H₁ und H₂ zu den Bezugsflächen bleiben) oder der
  seitliche Versatz X. Ohne Masse zwischen den Lagen fällt das Übersprechen
  nur etwa mit 1/Hₛ: Beim Standardaufbau (W 0,15 mm, H₁ = H₂ = 0,2 mm,
  ℓ 50 mm, t_r 100 ps) braucht 3 % schon Hₛ ≈ 0,9 mm. Den Verlauf zeigt der
  Sweep über Hₛ.
- **Zeitbereich:** Victim-Spannung am nahen und fernen Ende über der Zeit, dazu
  der Aggressor am Ein- und Ausgang, wahlweise in % oder mV, im Expertenmodus
  auch der Gleichtakt eines Victim-Paars. **Frequenzgang:** |V_Victim/V_Aggressor|
  in dB bis f_max. **Sweep** über D, ℓ, t_r, H₁, W, Hₛ oder X mit
  Grenzwertlinie; ein Klick übernimmt den Wert. Alle drei Diagramme als CSV;
  der Frequenzgang zusätzlich als Touchstone-Datei der gekoppelten Leitungen
  (`.s4p` bis `.s12p`: jedes Leitungsende ein Port an 50 Ω, verlustfrei, aus der
  Kettenmatrix des Mehrleitermodells, damit auch bei Leitungsresonanzen endlich).
- **Feldbild:** |E| oder Potential mit Feldlinien, angeregt wahlweise vom
  Aggressor (Standard), vom Victim oder von einem einzelnen Leiter. Feldlinien,
  die auf dem Victim enden, sind hervorgehoben; ein Zähler oben links zeigt ihren
  Anteil. Das macht sichtbar, wie viel Feld ein Guard oder ein größerer Abstand
  abfängt.
- **Ziehen im Querschnitt:** Kanten ändern W, S und W_G; einen Leiter seitlich
  ziehen ändert D (bei Nachbarlage den Versatz X). Zoomen, Verschieben,
  Zwei-Finger-Zoom und das Wiedereinrahmen wie im Leiterbahn-Tool.
- **Profile, Undo, Teilen-Link, JSON, PNG, Zusammenfassung** wie in den anderen
  Werkzeugen. Die Profil-Tabs zeigen NEXT und FEXT.

### Methode (Crosstalk)

- **Querschnitt:** Der 2D-Feldlöser des Leiterbahn-Tools rechnet alle Leiter
  zusammen (Aggressor, Victim, zweiter Aggressor, Guard an Masse) und liefert die
  Maxwell-Kapazitätsmatrizen C und C₀ (ohne Dielektrikum), auf zwei Netzstufen
  Richardson-extrapoliert. Daraus folgt L = C₀⁻¹/c².
- **Mehrleitermodell:** Die Leitungen werden in ihre Moden zerlegt
  (C·x = εeff·C₀·x, symmetrisch-definit, also reelle Moden). In inhomogenem
  Dielektrikum laufen die Moden verschieden schnell, daraus entsteht FEXT. Die
  Abschlüsse sind Leitwertmatrizen an beiden Enden; „Angepasst“ nimmt für jede
  Leitung bzw. jedes Paar den passenden Block der Wellenimpedanzmatrix Zc.
- **Zeitbereich:** Charakteristikenverfahren für verlustfreie Mehrleiter:
  vor- und rücklaufende Wellen jeder Mode, an den Enden über die Abschlüsse
  gekoppelt, exakt bis auf die Abtastung der Laufzeiten. Angeregt wird mit
  einem Sprung mit Kosinusflanke der eingestellten 10–90-%-Zeit, bei Paaren
  gegenphasig. 100 % ist der Sprung am Leitungseingang. Bei fehlangepassten
  eigenen Abschlüssen läuft die Rechnung, bis die Reflexionen unter 2 %
  abgeklungen sind.
- **Frequenzgang:** dieselben Leitungen im eingeschwungenen Zustand: je
  Frequenz ein komplexes Gleichungssystem für die vor- und rücklaufenden Moden
  mit den Abschlüssen.
- **Kennzahlen:** K_b = (Lm/L + Cm/C)/4 (NEXT-Plateau langer Leitungen),
  K_f = (Cm/C − Lm/L)/2 · t_pd (FEXT ≈ K_f·ℓ/t_r), L_sat = t_r/(2·t_pd).

Geprüft wird in `tests/xtalk.test.ts`: Odd- und Even-Mode treffen das
Leiterbahn-Tool auf 0,2 %, NEXT einer langen Stripline trifft K_b, FEXT
verschwindet dort, eine Microstrip folgt K_f·ℓ/t_r, ein offenes fernes
Victim-Ende verdoppelt FEXT, und der Frequenzgang erreicht höchstens 2·K_b. Ein
zweiter Aggressor verdoppelt NEXT in allen vier Kombinationen aus Einzelleitung
und Paar. Dazu kommen die Trends für Abstand und Guard sowie die
Abstandssuche.

**Grenzen:** verlustfrei und quasi-TEM. Leiter- und dielektrische Verluste runden
die Flanken in der Praxis etwas ab und dämpfen hohe Frequenzen. Die Leitungen
laufen auf der Länge ℓ parallel und sind außerhalb ungekoppelt. Guard-Leiterbahnen
gelten als ideal an Masse angebunden (dicht gesetzte Vias); Vias, Stecker und
Gehäuse sind nicht enthalten.

## Kanal-Tool

Das Kanal-Tool setzt die Profile der anderen Werkzeuge zu einem Signalpfad
zusammen, von Port 1 bis Port 2, und zeigt, was davon am Ende ankommt.

- **Kette:** Elemente in beliebiger Reihenfolge, je mit ↑/↓ verschieben,
  duplizieren, entfernen (auch mit Entf), Strg+Z macht jeden Schritt rückgängig.
  Neue Elemente kommen ans Ende oder hinter das ausgewählte.
  - **Leiterbahn:** ein Leiterbahn-Profil des Projekts mit einer Länge. Z und
    εeff kommen aus dem 2D-Feldlöser (bei Paaren Odd-Mode), tan δ aus den
    Lagen zwischen den Bezugsebenen (ohne Verknüpfung mit dem Lagenaufbau der
    Wert des Kanals). Optional mit **Aggressor**: ein Crosstalk-Profil des
    Projekts als Nachbarsignal, mit gekoppelter Länge und Laufrichtung (gleiche
    Richtung: FEXT erreicht den Empfänger; Gegenrichtung: NEXT).
  - **Via:** ein Via-Profil des Projekts mit Pads, Antipads, Stub und
    Rückbohrung.
  - **Leitung:** eigene Werte Z, εeff, Länge, tan δ und Leiterdämpfung α_c bei
    1 GHz (wächst mit √f), mit Vorlagen für Steckverbinder, Koaxkabel und
    Gehäuse. Als **offener Stich** hängt sie am Pfad, statt in ihm zu liegen
    (ein Abzweig der Leiterbahn, das ungenutzte Ende eines Vias): eine
    Querimpedanz Z·coth(γl), ohne Laufzeit und Länge des Pfads, mit der
    Kerbe in |S21| bei λ/4. Die Seitenansicht zeigt sie als gestrichelten Ast.
  - **Bauteil:** Querkapazität nach Masse, Serien-L und -R, mit Vorlagen für
    Koppelkondensator, ESD-Schutz, Pad, Serienwiderstand und Bonddraht.
  „öffnen ↗“ zeigt das Profil im Leiterbahn- bzw. Via-Tool; Änderungen dort
  (auch in einem anderen Tab) übernimmt der Kanal sofort.
- **Verluste:** Leiterverluste ein/aus, Kupferfolie (glatt, HVLP, VLP, RTF,
  Standard) bzw. Rauheit R_q, im Expertenmodus Leitfähigkeit σ und tan δ für
  Leiterbahnen ohne Lagenaufbau.
- **Prüfungen:** Der Pfad muss auf der Lage weiterlaufen, auf der das Element
  davor endet (sonst ein Hinweis), Single-ended- und differenzielle Profile
  passen nicht in denselben Kanal, gelöschte Profile werden gemeldet.
- **Seitenansicht:** der Pfad durch den Lagenaufbau, Breite der Elemente nach
  ihrer Laufzeit, Vias mit ihrem ganzen Bohrloch (der Stub ist zu sehen),
  Paare als Doppellinie. Mit dem Zeiger über dem TDR läuft eine Marke mit, wo
  der Sprung gerade ist; Element, Karte, Tabellenzeile und TDR-Bereich heben
  sich gemeinsam hervor.
- **Ergebnisse:** Augenhöhe und -breite (mit Aggressoren auch die Höhe nach
  ihrem Übersprechen), |S21| und |S11| bei der
  Nyquist-Frequenz, kleinste und größte Impedanz im TDR, Laufzeit, Länge; im
  Expertenmodus Anstiegszeit am Ausgang, größte Reflexion und die Dämpfung bei
  f_N getrennt nach Leitern und Dielektrikum. Eine Tabelle zeigt je Element Z,
  Laufzeit, Dämpfung bei f_N und die Reflexion an seinem Anfang. Die
  S-Parameter zeigen |S21| auch ohne Leiterverluste (gestrichelt).
- **Unten:** TDR (Z entlang des Pfads mit den Bereichen der Elemente und den
  eingegebenen Impedanzen ohne Flanke), S-Parameter (Sdd bei Paaren),
  Sprungantwort an beiden Ports, Augendiagramm, Methode; jeweils als CSV, die
  S-Parameter auch als Touchstone-Datei (`.s2p`; Paare im Differenzmodus mit
  differenzieller Bezugsimpedanz).
- **Profile, Undo, JSON, SVG der Ansicht, Zusammenfassung** wie in den anderen
  Werkzeugen. Die Profil-Tabs zeigen Augenhöhe und |S21|. Beim ersten Öffnen
  entsteht ein Kanal aus dem, was das Projekt hat: Leiterbahn → Via →
  Leiterbahn auf der Lage, auf der das Via endet.

### Methode (Kanal)

- **Kette:** jedes Element als ABCD-Matrix, ihr Produkt ergibt S11 und S21
  zwischen den Ports. Leitungen mit dielektrischem Verlust
  (C → C·(1 − j·tan δ)) und Leiterverlust (Serien-R′ + jX′); Vias mit dem Scheibenmodell des Via-Tools; Bauteile
  als T-Glied (R/2 + L/2, C nach Masse, R/2 + L/2).
- **Dielektrischer Verlust einer Leiterbahn:** G′/(ωC′) = tan δ_eff =
  Σ tan δᵢ·Wᵢ/W. Jedes Dielektrikum des Querschnitts (H₁, H₂, Hₛ,
  Lötstopplack) wird mit seinem Anteil an der elektrischen Feldenergie
  gewichtet, die der Feldlöser aus der Lösung des Modes (Single-Ended bzw.
  Odd-Mode) integriert. tan δᵢ ist der dickengewichtete Wert der Lagen auf
  dieser Seite (Lagenaufbau), der Lötstopplack bekommt den des Substrats.
  Luft ist verlustfrei: eine 50-Ω-Microstrip auf FR-4 hat etwa 13 % ihrer
  Feldenergie in der Luft und entsprechend weniger dielektrische Dämpfung als
  tan δ des Substrats. Die Karte der Leiterbahn zeigt dann „tan δ … → wirksam …“.
- **Kausales Dielektrikum:** εr und tan δ gelten bei der Bezugsfrequenz
  (Experte, Standard 1 GHz, wie in den meisten Datenblättern). Um sie herum folgt
  das Dielektrikum dem Djordjevic-Sarkar-Modell (Breitband-Debye),
  ε(ω) = ε∞ + Δε·log₁₀((ω₂ + jω)/(ω₁ + jω))/(m₂ − m₁) mit ω₁ = 10⁴ und
  ω₂ = 10¹³ rad/s, an ε′ und tan δ bei der Bezugsfrequenz angepasst. tan δ bleibt
  im Band fast konstant, ε′ sinkt um ≈ 1,47·tan δ je Dekade, Real- und
  Imaginärteil gehören nach Kramers-Kronig zusammen. Das Modell ist linear in
  tan δ, daher nimmt eine Leitung ihr energiegewichtetes tan δ. Mit konstantem εr
  und tan δ (wie vorher) kämen am Ende von 500 mm FR-4 schon 150 ps vor der
  Laufzeit 7 % des Sprungs an; kausal ist dort nichts (Test).
- **Paare:** im Gegentakt gerechnet: jedes Element mit Zdiff/2 und der
  Odd-Mode-Laufzeit, die Ports mit Zdiff/2. Für symmetrische Paare ist das
  Sdd21 bzw. Sdd11.
- **Leiterverluste:** Wheelers Regel der inkrementellen Induktivität,
  R′ = R_s/μ0 · ∂L′/∂n mit R_s = √(π·f·μ0/σ). ∂L′/∂n rechnet der 2D-Feldlöser
  als zentrale Differenz: alle Leiteroberflächen (Leiterbahn und
  Bezugsebenen) weichen um ±dn ins Metall bzw. heraus, der Querschnitt im
  Vakuum. So stecken Stromverdrängung an die Kanten, die Verteilung auf die
  Ebenen und bei Paaren der Odd-Mode darin. Innerer Blindwiderstand
  X′ = R′_ac; Rauheit nach Groiss, K = 1 + exp(−(δ/(2·R_q))^1,6) (höchstens
  ×2); zu tiefen Frequenzen hin R′ = √(R′_dc² + R′_ac²) mit dem Querschnitt der
  Leiterbahn. Die Leitung: γ = jω√(L′C′)·√((1 + (R′ + jX′)/(jωL′))·(1 − j·tan δ)).
  Bei gehachten Bezugsflächen wird ∂L′/∂n in den Anteil der Ebenen und den der
  Leiterbahn geteilt und jeder mit dem Faktor der Gitterzelle gewichtet;
  Impedanz und Laufzeit kommen ebenfalls aus der Zelle.
- **Übersprechen:** Der Querschnitt des Crosstalk-Profils wird im Worker
  gelöst (Standardpräzision), die gekoppelten Leitungen mit angepassten Enden
  ergeben für die Flanke des Kanals das Rauschen s(t) am Opfer (FEXT am
  fernen, NEXT am nahen Ende). Schlimmster Fall nach Peak Distortion: mit dem
  Einzelbit-Puls p(t) = s(t) − s(t − UI) liegt das Rauschen zwischen
  Σ min(0, p(φ + k·UI)) und Σ max(0, p(φ + k·UI)) bei der ungünstigsten Phase
  φ; die „1“ sinkt um den negativen, die „0“ steigt um den positiven Teil.
  Aggressoren mit Datenrate, Anstiegszeit und Hub des Kanals, ihr Rauschen
  ungedämpft bis Port 2, mehrere addieren sich.
- **Zeitbereich:** S11 und S21 mit dem Spektrum einer Gauß-Flanke (eingestellte
  10–90-%-Zeit) multipliziert und per FFT zurück; das Zeitfenster reicht für
  den Hin- und Rücklauf und die Reflexionen danach. Z(t) = Z_P·(1 + ρ)/(1 − ρ).
- **Auge:** NRZ-Folge PRBS7 (x⁷ + x⁶ + 1, 127 Bit) als Überlagerung der
  Sprungantwort. Höhe: kleinste „1“ minus größte „0“ im besten Abtastpunkt,
  bezogen auf den einfallenden Sprung; Breite: wie lange das Auge um diesen
  Punkt offen bleibt.
- **Rechnen:** Die Modelle der Leiterbahnen (mit ∂L′/∂n), Vias und
  Aggressor-Querschnitte rechnet ein Worker in Standardpräzision (wie der Bericht) und hält sie im Browser vor.

Geprüft wird in `tests/channel.test.ts`: die Energieanteile stimmen mit
W_diel/W = ∂ln εeff/∂ln εr (aus zwei Feldlösungen) auf 10⁻³ überein; eine angepasste Leitung lässt alles
durch, ein 60-Ω-Stück zeigt im TDR 60 Ω über seinen Rundlauf, die Dämpfung
folgt α = π·f·√εeff·tan δ/c, ein Via in der Kette ist genau das Zweitor des
Via-Tools, Querkapazität und Serienwiderstand wie analytisch, und ein
Kanal mit Stoßstellen öffnet das Auge weniger. Für die Leiterverluste: eine
breite Leiterbahn hat den Widerstand der Parallelplattenleitung (2·R_s/w_eff,
w_eff aus der Impedanz des Feldlösers), eine 50-Ω-Microstrip liegt bei der
Faustregel R′ ≈ R_s/w, α ∝ √f, Groiss-Faktor 1 + 1/e bei δ = 2·R_q, der
Gleichstromwiderstand bei tiefen Frequenzen. Für das Übersprechen: die
Peak-Distortion-Summe gegen eine Brute-Force-Suche über alle Bitfolgen, ein
Aggressor im Kanal gibt das Rauschen des Crosstalk-Tools, FEXT wächst mit der
gekoppelten Länge.

**Grenzen:** εr und tan δ aus dem Djordjevic-Sarkar-Modell, nicht aus
Messdaten über die Frequenz, ohne Glasgewebe-Effekte; die Rauheit gleich auf allen
Oberflächen, der Gleichstromanteil nur aus der Leiterbahn (nicht den Ebenen);
Übersprechen nur von Aggressoren an Leiterbahnen und ohne Dämpfung bis Port 2;
keine Kopplung zwischen den Elementen selbst; Paare ohne Modenkonversion; das
Auge ohne Rauschen, Jitter und Entzerrung.

## Layout-Check (IPC-2581)

Der Layout-Check liest ein ganzes Board und sucht die Stellen, an denen eine
Leiterbahn ihre Impedanz oder ihren Rückstromweg verliert. Die Datei wird nur im
Browser gelesen (in einem Worker) und nirgends hochgeladen.

- **Datei:** IPC-2581 Rev. A, B oder C (`.xml`, `.cvg`, auch gzip- oder ZIP-gepackt),
  wie sie Allegro, OrCAD, PADS, Xpedition, Zuken, Altium, KiCad und andere
  schreiben. Gelesen werden Lagen und Lagenaufbau (Dicken, εr, tan δ aus
  `Spec`/`Dielectric` oder den Attributen der Lagen), Leiterbahnen (`Polyline`,
  `Line`, `Arc` mit ihrer Breite), Flächen (`Contour` mit Aussparungen), Pads
  und Padstacks samt Bohrungen mit ihrer Lagenspanne, die Kontur des Boards.
  Negative Lagen (Flächen, in denen das Gezeichnete fehlt) bekommen das Netz der
  Vias, die ohne Freistellung durch sie gehen. Fehlen Dicken oder εr, nimmt das
  Werkzeug einen gleichmäßigen Aufbau von 1,6 mm bzw. εr 4,2 an und sagt das.
- **Lagenaufbau:** „Lagen definieren …“ öffnet den Editor mit den Kupferlagen
  der Datei (Namen und Anzahl fest, Dicken, εr, tan δ frei). Die Änderung bleibt
  für diese Datei gespeichert; „Für die Suite übernehmen“ macht ihn zum
  gemeinsamen Lagenaufbau der anderen Werkzeuge. Darunter die Flankenätzung Δ
  je Seite (Start 12,5 µm wie im Leiterbahn-Tool, 0 = rechteckig): Die
  Leiterbahnen sind dann Trapeze, auf der Seite, auf der sie geätzt wurden
  (Kern bzw. Substrat), so breit wie in der Datei, gegenüber um 2·Δ schmaler.
  Und der Lötstopplack der Außenlagen: Dicke auf dem Substrat (auch zwischen
  den Leiterbahnen eines Paars) und auf der Leiterbahn, εr (Start 20 µm,
  15 µm, 3,5 wie im Leiterbahn-Tool; 0 = ohne). Nennt der Lagenaufbau der
  Datei eine `SOLDERMASK`-Lage, gilt ihre Dicke auf dem Substrat und ¾ davon
  auf der Leiterbahn, mit ihrem εr, falls angegeben.
- **Ziel:** Single-ended- und differenzielle Zielimpedanz, Toleranz, Mindestlänge
  eines Befunds, Anstiegszeit (Start 50 ps, 0 = aus): Kurze Diskontinuitäten
  (Pads, Stubs, Abzweige, kurze Z-Sprünge) zählen erst, wenn sie bei dieser
  Flanke mehr reflektieren als ein langer Sprung um die Toleranz. „Skew bis“
  (Start 5 ps, 0 = aus): der größte Laufzeitunterschied zwischen den beiden
  Leitungen eines Paars. Paare erkennt das Werkzeug an den Netznamen (`…_P/…_N`,
  `…P/…N`, `…+/…-`, `…DP/…DN/…DM`, `…_H/…_L`, auch mit Index). Flächen- und
  Versorgungsnetze (Netze mit großen Flächen, negative Lagen; große Pads wie
  Steckerkontakte zählen nicht als Fläche) werden nicht bewertet. „Mit dem Feldlöser nachrechnen“ (an, Standard) rechnet nach dem
  Laden jeden Querschnitt im Hintergrund mit dem Feldlöser nach; der Stand
  steht darunter („… von … Querschnitten“), Liste und Farben folgen, der
  Zeiger sagt bei jeder Zahl, ob sie vom Feldlöser oder aus der Formel kommt.
- **Ansicht:** das Board von oben, die Leiterbahnen der gewählten Lage (oder
  aller) und die Pads, in die sie laufen, gefärbt nach der Abweichung vom Ziel
  in Schritten der Toleranz, magenta ohne Referenz (Via-Pads grau). Dahinter das Kupfer der Referenzlagen (die Lagen, auf die sich
  die Leiterbahnen der Lage meist beziehen, nicht immer die direkt benachbarten),
  nach Netz gefärbt (Masse grau, Versorgungen in eigenen Farben), so dass Splits
  und Lücken zu sehen sind. Rad oder zwei Finger zoomen, Ziehen verschiebt, der Zeiger zeigt Netz, Breite, Z, Art der
  Leitung und beide Referenzen mit Abstand und Kantenabstand, über einem Pad
  dessen Größe, Z und Referenzen, über einem Via seine Lagen und den Stub mit
  seiner λ/4-Frequenz; ein Klick wählt das Netz (rechts seine Lagen, Breiten,
  Referenzen und Diskontinuitäten: Zahl und Z-Bereich der Pads, längster Stub,
  Abzweige). Von dort öffnet ein Knopf den Querschnitt des gewählten Befunds
  (eines Pads: so breit wie das Pad; sonst des längsten Abschnitts auf der
  Lage) als neues Profil im Leiterbahn-Tool, mit Breite, Paarabstand,
  Abständen und εr aus dem Lagenaufbau, mit derselben Flankenätzung und auf
  Außenlagen demselben Lötstopplack wie im Layout-Check.
- **Lagen** (Knopf neben der Lagenwahl): je Kupferlage ein Haken für
  *sichtbar* (Leiterbahnen, Pads und Befunde; die Befundliste und die Netze
  folgen), für *Kupfer* (das Kupfer der Lage nach Netz gefärbt hinter den
  Leiterbahnen, auch bei „Alle Lagen“) und für *Referenz*. Dazu Knöpfe für
  alle Lagen, nur die Signallagen und kein Kupfer.
- **Referenzlagen:** die Lagen, in denen Lücken, Splits, Wechsel des Netzes
  und Flächenkanten gesucht werden. Vorbelegt sind die Lagen, die die Datei
  als Plane führt, und Lagen, die zu mehr als 40 % aus Kupfer bestehen; im
  Lagen-Fenster lässt sich das je Lage umstellen (gespeichert mit dem
  Lagenaufbau des Boards). Kupferflächen auf Signallagen zählen weiter für die
  Impedanz, wo sie näher an der Leiterbahn liegen. Eine Lücke darin ist aber
  keine überquerte Referenz, solange dahinter eine Referenzlage liegt.
  Markiert der Aufbau keine Lage als Referenz, gilt jede Lage als Referenz.
- **TDR im Kanal-Tool:** Die Karte des gewählten Netzes nennt seinen Pfad
  (Länge, Vias, wie viel davon abseits in Abzweigen und Stubs liegt) und
  öffnet ihn als neuen Kanal im Kanal-Tool, von jedem der beiden Enden aus
  („ab U3“): jedes Stück Leiterbahn mit Z, εeff, tan δ und einer
  Schätzung der Leiterverluste aus diesem Check, Pads als kurze Stücke, Vias
  mit ihrer Laufzeit, Abzweige und ungenutzte Via-Enden als offene Stiche,
  die Ports mit den Zielimpedanzen und der Anstiegszeit des Checks. Dort gibt
  es TDR, S-Parameter (auch als Touchstone), Sprungantwort und Auge. Wie genau
  das ist, steht unter „Methode (Layout)“.
- **Befunde** (nach Schwere sortiert, je Art ein- und ausblendbar, ein Klick
  zoomt hin):
  - *Keine Referenz:* weder darüber noch darunter Kupfer, das den Rückstrom
    führen kann.
  - *Split überquert / Lücke überquert:* die Referenzfläche ist unter der
    Leiterbahn zwischen zwei Netzen getrennt bzw. hat dort eine Lücke.
  - *Referenz wechselt:* auf derselben Lage auf eine Fläche eines anderen Netzes.
  - *Referenz fehlt:* die übliche Referenz fehlt, der Rückstrom läuft über eine
    entferntere Lage (mit der Impedanz dort).
  - *Rückstrom am Via:* das Signal wechselt die Lage und sein Rückstrom die
    Fläche, und nahe beim Via fehlt der Weg hinüber: ein Via des Flächennetzes
    durch beide Flächen bzw. ein Kondensator zwischen zwei verschiedenen
    Netzen. Mit dem Abstand des nächsten und dem, der es sein sollte.
  - *Z-Sprung:* mehr als die Toleranz vom üblichen Wert des Netzes, mit Ursache
    (Breite, Paarabstand, Lage/Referenz).
  - *Paar getrennt:* die Partnerleitung läuft nicht nebenher.
  - *Skew:* eine Leitung des Paars kommt mehr als „Skew bis“ später an als die
    andere, mit dem Längenunterschied (Leiterbahnen und Via-Hülsen). Die
    Netzkarte zeigt Laufzeit und Skew jedes Netzes.
  - *Pad:* das Pad weicht mehr als die Toleranz vom üblichen Wert des Netzes ab
    (meist nach unten: ein kurzes, breites Stück Leitung); „ausgespart“, wenn
    die Fläche darunter fehlt und das Pad eine tiefere Lage sieht.
  - *Abzweig:* die Leiterbahn verzweigt sich (der kürzeste Ast ist eine
    Stichleitung) oder endet auf keinem Pad, Via oder Kupfer ihres Netzes
    (offenes Ende), mit Länge und λ/4-Frequenz; ab 0,3 mm bzw. zwei
    Leiterbreiten.
  - *Via-Stub:* der Teil der Via-Hülse über oder unter den Lagen, auf denen
    Leiterbahnen anschließen, mit Länge bis zur Endlage und λ/4-Frequenz; ab
    0,5 mm.
  - Pads, Z-Sprünge, Abzweige und Stubs nennen die Reflexion, die sie bei der
    eingestellten Anstiegszeit machen (negativ: Impedanz bricht ein), und
    werden danach sortiert.
  - Pads, Vias (Stubs, Rückstrom) und Abzweige gibt es an fast jedem Pin.
    Gelistet werden sie für Paare (und offene Enden für alle Netze); die von
    Einzelleitungen erscheinen, sobald nach dem Netz gefiltert wird – die
    Liste nennt ihre Zahl. Gefärbt sind alle Pads.
  - *Flächenkante:* näher als zwei Dielektrikumsdicken an der Kante der
    Referenzfläche.
  - *Über Antipads:* kurze Stücke über den Freistellungen von Vias (beim
    Ausfächern üblich, standardmäßig ausgeblendet).
  - Ist die Liste lang, zeigt sie von jeder Art die ersten; „nur diese Art
    zeigen“ blendet die übrigen aus.
- **Netze:** jedes Signalnetz mit Median, Bereich der Impedanz und Zahl der
  Befunde; die Farbe zeigt die Abweichung vom Ziel.
- **Export:** „CSV“ schreibt Ziel und Annahmen, alle Befunde (auch die der
  Einzelleitungen, mit Ort, Z, Reflexion, Skew, Bezug) und alle Netze (Z,
  Abweichung, Länge, Laufzeit, Skew) als Tabelle (Deutsch: Semikolon und
  Dezimalkomma). „Bericht“ druckt Ziel, Lagenaufbau, eine Übersicht je Art,
  die gelisteten Befunde und die Netze (je bis 400 Zeilen) auf A4 quer oder
  speichert sie im Druckdialog als PDF.

### Methode (Layout)

- **Raster:** jede Kupferlage wird in ein Raster gemalt (Netz je Zelle), Zellgröße
  nach Boardgröße und Lagenzahl (höchstens 24 Mio. Zellen, nicht feiner als
  20 µm). Entlang jeder Leiterbahn wird in Zellschritten nachgesehen.
- **Referenz:** über und unter der Leiterbahn die nächste Lage mit Kupfer an der
  Stelle, das nicht zum eigenen Netz (oder dem des Partners) gehört und quer wie
  längs breit genug ist (mindestens drei Leiterbreiten, bei breiten
  Leiterbahnen so weit, wie die Suche reicht; sonst ist es eine andere
  Leiterbahn). Gemessen werden auch die Abstände zur Kante dieser Fläche.
- **Impedanz:** geschlossene Formeln wie in den Formel-Vergleichen des
  Leiterbahn-Tools – Microstrip nach Hammerstad–Jensen (mit Kupferdicke) auf
  Außenlagen, überdeckte Microstrip auf Innenlagen mit nur einer Referenz
  (εeff wächst mit der Überdeckung gegen εr), unsymmetrische Stripline zwischen
  zwei Referenzen (nie über der überdeckten Microstrip zur näheren Fläche), bei
  Paaren gekoppelte Formeln mit dem gefundenen Abstand (Zdiff = 2·Zodd), ohne
  Kopplung 2·Z0. Masse-Kupfer auf der eigenen Lage geht als koplanare Masse in
  die Zahl ein (unten); der Einfluss naher Flächenkanten nicht, sie kommen als
  Befund.
- **Koplanare Masse:** Auf der Lage der Leiterbahn wird zu beiden Seiten bis
  1,5 mm nach Kupfer gesucht (bei Paaren außen am Partner vorbei). Es zählt
  Kupfer eines Flächen- oder Versorgungsnetzes, das längs mindestens
  2·max(1,5·w, 0,25 mm) mitläuft (ein Streifen oder eine Fläche, kein Pad).
  Das Raster findet es, der Abstand wird dann auf den gezeichneten Umrissen
  gemessen (Schnitt eines Strahls mit Polygon-, Kreis- und Bahnkanten, auf
  5 µm), die Breite bis 1 mm. Innerhalb von 3·h (h: Abstand zur näheren
  Fläche) gehen die beiden Seiten in die Zahl ein, bei Paaren jede Leitung mit
  ihrer Außenseite. Jeder Streifen fügt eine Kapazität im Vakuum ΔC0 und im
  Dielektrikum ΔC = a·ΔC0 hinzu. ΔC0 folgt der Schlitzkapazität
  K(k)/K(k′) mit k² = w/(w + g), gedämpft mit g/h, dazu ein Anteil der
  Kupferflanken. a ist zwischen zwei Flächen εeff; über einer Fläche fällt es
  mit dem Spalt (der Streifen nimmt Feld, das durchs Substrat ging) und mit
  den Flanken in Luft, Lötstopplack und Überdeckung füllen den Spalt. Die
  Konstanten sind am Feldlöser angepasst, über 3336 Werte aus 1668
  Querschnitten (Microstrip mit und ohne Lack, überdeckt, symmetrische und
  unsymmetrische Stripline, Paare; h 0,1–1,53 mm, g/h 0,05–3, w/h 0,08–3,
  T 18–70 µm, εr 3,5–4,4, Lack 10–35 µm): Z im Mittel auf 0,35 %, 38 Werte über
  2 %, höchstens 6,8 % (Leiterbahnen von 0,12 mm auf 1,5 mm Substrat mit Spalten
  unter 0,1·h), εeff bis 6,5 %. Auf einem unabhängigen Satz von 45
  Querschnitten (andere Höhen, εr, Abdeckungen, ungleiche Seiten) 0,5 % im
  Mittel, höchstens 1,8 %. Der Feldlöser rechnet den Querschnitt danach mit den
  Massestreifen nach (auch die Übergabe ins Leiterbahn-Tool nimmt sie mit). Die
  Detailansicht eines Stücks nennt Netz und Abstände („koplanar: GND, Abstand
  0,15 / 0,2 mm“). Ins Modell gehen die Abstände auf einem Raster von etwa
  4 %·(1 + g/h) ein (Z ändert sich dabei um deutlich unter 1 %), und
  aufeinanderfolgende Stücke mit Abständen innerhalb von 3 % (Breiten 5 %)
  bleiben eines: Eine Bahn an einer unruhigen Flächenkante wird so nicht bei
  jedem Knick ein neuer Querschnitt.
- **Lötstopplack:** Auf den Außenlagen hebt der Lack εeff (bei Paaren das
  εeff der Gegentaktwelle): Er nimmt einen Anteil g des Felds, das sonst in der
  Luft läge (das ist (εr − εeff)/(εr − 1) des Felds), und füllt ihn mit
  εr,Lack. g = 1 − e^(−x) ist am Feldlöser angepasst,
  x = 3,42·(c/(w + 2,16·h))^0,743 mit c dem Mittel der Dicken auf Substrat und
  Leiterbahn; ein Paar bekommt 13,9·(c1/(s + 0,18·w))^2,37 für den Lack im
  Spalt dazu. Über 1152 Querschnitte (εr 3,5/4,3, h 75–300 µm, w/h 0,5–3,
  T 18–50 µm, Lack 10–35 µm, εr,Lack 3,3/4) trifft das die Änderung, die der
  Lack macht (bis 11 % von Z, bei Paaren bis 19 % von Zdiff), im Mittel auf
  0,24 % bzw. 0,39 %, höchstens auf 1,6 % bzw. 2 % (Breiten und Abstände ab
  75 µm).
- **Feldlöser:** Danach rechnet der 2D-Feldlöser des Leiterbahn-Tools (FEM mit
  Richardson-Extrapolation, wie dort) jeden verschiedenen Querschnitt des Boards
  – Lage, Breite, Referenzen, bei Paaren Abstand und Partnerbreite, ebenso
  jedes Pad – im Hintergrund nach, in bis zu vier Workern, die längsten zuerst
  (auf den Beispielboards stecken 90 % der Leiterbahnlänge in den ersten 20
  Querschnitten). Sein Wert ersetzt den der Formel, bei Paaren Zdiff, sonst Z0.
  Mit koplanarer Masse ändert sich der Abstand entlang einer gezackten
  Flächenkante alle paar Zehntelmillimeter (auf einem kleinen KiCad-Board
  1500 Querschnitte, die meisten unter 0,1 mm lang). Von ihnen rechnet der
  Feldlöser nur die, die zusammen mindestens „Ab Länge“ (1 mm) lang sind, und
  je Leiterbahn den längsten. Die übrigen behalten die Formel, angeglichen an
  einen gerechneten Querschnitt derselben Bahn mit fast gleicher Masse (beide
  Abstände und die Streifenbreite zusammen innerhalb von 0,5 in
  u = ln(x/(1 + x)), x in Höhen); ohne einen solchen bleibt die reine Formel.
  Die Detailansicht sagt dann „Formel, am Feldlöser angeglichen“. Auf 60 nicht
  gerechneten Stücken dieses Boards liegt die reine Formel im Mittel 1,3 %
  (höchstens 2,5 %) neben dem Feldlöser; 26 davon werden angeglichen und liegen
  dann 0,18 % daneben (höchstens 0,7 %, vorher 1,4 % bzw. 2,5 %). Das Board
  braucht so 125 Querschnitte und im Browser 51 s statt 1481 und 447 s. Ein
  Board von 58 MB hat gut 700 Querschnitte ohne und gut 940 mit koplanarer
  Masse und braucht dafür im Browser etwa 70 s; die Ergebnisse bleiben je
  Lagenaufbau und Flankenätzung im Speicher. Auf den Beispielboards weichen die Formeln, über die Länge
  gewichtet, 0,7–1,1 % vom Feldlöser ab, Microstrip auf Außenlagen unter 0,5 %,
  Stripline um 1 % (bis 4 %), überdeckte Microstrip bis 6 %.
- **Trapez:** Die Formeln rechnen mit einem Ersatzrechteck der Breite w − k·Δ
  (Paarabstand + k·Δ, der Mittenabstand bleibt). k ist am Feldlöser des
  Leiterbahn-Tools angepasst: k = (0,65 + 0,6·s)·(1 − 0,35·Δ/T), s der Anteil
  des Felds auf der schmalen Seite (0: dort keine Fläche wie bei der
  Microstrip, ½: mittige Stripline, 1: nur die schmale Seite hat eine Fläche),
  T die Kupferdicke. Über 234 Querschnitte (Microstrip, überdeckt, Stripline,
  Paare; T 18–70 µm, Δ 12,5 und 25 µm) trifft das die Änderung, die das Trapez
  macht, im Mittel auf 0,3 % von Z, höchstens auf 1,7 %. Die mittlere Breite
  (k = 1) läge bis zu 9 % daneben, ein Rechteck bis zu 13 %.
- **Pads:** ein Pad mit einer Leiterbahn darin, quer zu ihr mindestens 15 %
  breiter als sie, ist ein kurzes Stück Leitung so breit wie das Pad (quer zur
  einlaufenden Leiterbahn gemessen). Seine Referenz ist die nächste Lage, deren
  Kupfer (eines anderen Netzes) mindestens die Hälfte der Padfläche deckt – eine
  Aussparung unter dem Pad wird so zur tieferen Referenz. Bei Paaren mit dem
  Pad des Partners daneben gekoppelt gerechnet. Pads mit einer Bohrung gehören
  zum Via. Die Zahl sagt, wie weit und wohin die Impedanz am Pad springt; wie
  stark das reflektiert, hängt von der Flankensteilheit ab (ein Pad von 1 mm
  ist rund 6 ps lang).
- **Anstiegszeit:** Ein Stück der Länge ℓ mit Z statt Z_n ist τ = ℓ·√εeff / c
  lang. Ist es kurz gegen die Anstiegszeit t_r, sieht die Flanke nur seine
  überschüssige Kapazität bzw. Induktivität, die Spitze im TDR ist etwa
  Γ ≈ τ/(2·t_r)·(Z/Z_n − Z_n/Z) (Kapazität C = τ/Z gegen τ/Z_n, Spitze
  Z_n·ΔC/(2·t_r); Induktivität ebenso), höchstens das volle
  Γ = (Z − Z_n)/(Z + Z_n). Ein offener Stub ist eine Kapazität τ/Z_n am Ende
  einer Leitung: Spitze −τ/(2·t_r), höchstens −⅓ (Abzweig auf zwei gleiche
  Leitungen). Bewertet wird gegen die Reflexion eines langen Sprungs um die
  Toleranz, Γ = tol/(2 + tol) (4,8 % bei ±10 %). Das ist eine Abschätzung für
  eine lineare Flanke (10–90 %), keine Simulation; Pads und Vias im Kanal-Tool
  rechnen genauer.
- **Laufzeit und Skew:** die Laufzeit eines Netzes ist die Summe über alle
  seine Leiterbahn-Stücke, ℓ·√εeff/c mit dem εeff des Querschnitts dort (der
  Formel, auch wenn der Feldlöser Z nachrechnet; auf Außenlagen mit
  Lötstopplack), dazu je Via die Hülse zwischen der obersten und untersten
  Lage, auf der Leiterbahnen anschließen, mit dem εr der durchlaufenen Lagen.
  Skew ist der Unterschied zum Partner. Gezählt wird die ganze geroutete
  Länge („total etch“), wie sie Layoutprogramme für den Längenabgleich
  zeigen: Abzweige und Testpunkt-Stiche zählen mit, Pads, Bauteile und die
  zusätzliche Kapazität der Vias nicht. Auf dem größten Beispielboard
  (Allegro, 17 Paare) haben 9 Paare über 5 ps Skew, bis 25 ps (3,6 mm).
- **Vias:** ein Via mit Leiterbahnen auf mindestens zwei Lagen; der Stub reicht
  von der äußersten angeschlossenen Lage bis zum Ende der Bohrung (die längere
  Seite), Länge aus dem Lagenaufbau, λ/4 = c / (4·L·√εr) mit dem εr der
  durchlaufenen Lagen. Backdrill steht nicht in der Datei: ein rückgebohrtes
  Via erscheint mit voller Länge.
- **Rückstrom am Via:** an jedem Via mit Leiterbahnen auf mehreren Lagen die
  Referenzflächen der Leiterbahn auf der obersten und der untersten dieser
  Lagen (gleich hinter dem Antipad, sonst die üblichen des Netzes; nur Flächen-
  und Versorgungsnetze). Jede Fläche, die der Rückstrom verlässt, braucht einen
  Weg zu einer, auf der er ankommt: dieselbe Fläche, ein durchkontaktiertes
  Loch ihres Netzes durch beide Lagen (Via oder Pin) im Abstand
  r = t_r·v/6 (der Umweg hin und zurück ein Drittel der Flankenlänge; 1,2 mm
  bei 50 ps und εr 4,3; ohne Anstiegszeit 1,27 mm), oder bei verschiedenen
  Netzen ein Kondensator zwischen ihnen im Abstand 3·r. Kondensatoren sind
  Bauteile, deren Name mit C und einer Ziffer beginnt und deren Pins auf genau
  zwei Netzen liegen (aus den `PinRef` der Pads; Dateien ohne sie haben keine).
  Die Kapazität zwischen zwei nahen Flächen selbst ist nicht gezählt.
- **Abzweige:** die Leiterbahnen jedes Netzes als Graph (Pads, Vias, Punkte, an
  denen Enden aufeinandertreffen, Enden mitten auf einer anderen Leiterbahn);
  an Knoten mit drei oder mehr Ästen ist der kürzeste die Stichleitung, ein Ende
  ohne Pad, Via oder Fläche seines Netzes ist offen. λ/4 mit dem εeff der Lage
  (Microstrip-Näherung außen, εr innen).
- **Befunde:** jedes Stück wird mit der üblichen Referenz seines Netzes auf
  dieser Lage verglichen (die über die Länge häufigste unter den
  Referenzlagen, sonst die häufigste überhaupt), Stücke derselben Art
  werden entlang der Leiterbahn zusammengefasst. Eine Lücke mit derselben
  Fläche auf beiden Seiten ist ein Schlitz, mit verschiedenen Netzen ein Split.
  Fehlende Fläche in der Nähe einer Bohrung, die durch diese Lage geht, gilt als
  Antipad.
- **Pfad eines Netzes (TDR):** die Leiterbahnen, Pads und Vias des Netzes als
  Graph (Punkte auf 5 µm gerundet, Enden mitten auf einer anderen Leiterbahn
  teilen sie). Die Enden sind die beiden Pins, zwischen denen der Weg am
  längsten ist, ohne Pins die äußersten Pads bzw. offenen Enden; der Weg
  zwischen ihnen ist der kürzeste im Graphen. Als erstes Ende steht ein IC
  (U…), dann ein Stecker (J…, P…, X…, CN…). Was abseits liegt, hängt als
  offener Stich an seinem Knoten: Abzweige mit ihrer Länge, Via-Hülsen
  jenseits der genutzten Lagen mit der Länge aus dem Lagenaufbau. Bei Paaren
  der Pfad einer der beiden Leitungen mit der differenziellen Impedanz. Über 36 Stücke fasst der Check zusammen:
  zuerst Stücke unter einem Zwanzigstel der Anstiegszeit in den Nachbarn mit
  der ähnlicheren Impedanz, dann Nachbarn mit dem kleinsten Unterschied
  (gewichtet mit der Laufzeit); dabei bleiben Induktivität L = Z·τ,
  Kapazität C = τ/Z und Laufzeit erhalten. Sind es zu viele Stiche, werden
  die kürzesten zur Kapazität der Leitung neben ihnen.
- **Wie genau das TDR ist:** Die Stufen der Kurve sind so genau wie die
  Impedanzen des Checks (Formeln 1–2 % neben dem Feldlöser, mit Feldlöser
  dessen Genauigkeit), Orte und Laufzeiten so genau wie εeff (auf Außenlagen
  mit Lötstopplack die Formel). Abschätzungen sind: Pads (Leitungsstück so
  breit wie das Pad, ohne Streufelder), Vias (nur ihre Laufzeit, Z aus den
  Nachbarn – das Via-Tool rechnet sie genauer), Stiche (ideale offene
  Leitung ohne Endkapazität) und Leiterverluste (Skin-Effekt aus der Breite,
  ohne Rauheit). Stücke ohne Referenz haben keine bestimmbare Impedanz; sie
  bekommen die der Nachbarn, und die Karte warnt, wenn das über 20 % des
  Pfads sind (auf zweilagigen Boards ohne Fläche häufig). Es fehlen Treiber,
  Gehäuse, Stecker und Empfänger; beide Enden sind mit der Zielimpedanz
  abgeschlossen, die Kurve zeigt die Leitung auf dem Board, nicht das ganze
  Signal. Die Fertigung streut die Impedanz meist um ±10 %. Ein gemessenes
  TDR derselben Platine sieht deshalb ähnlich aus (dieselben Stufen an
  denselben Orten), aber nicht gleich; als Vergleich zwischen Varianten und
  zum Finden der Stellen taugt es, als Abnahme nicht.
- **Grenzen:** Der Querschnitt ist idealisiert: Referenzflächen ohne Ende zu
  beiden Seiten, Lötstopplack gleichmäßig dick, Masse-Kupfer auf der eigenen
  Lage als gerade Streifen parallel zur Leiterbahn (Vias in der Masse daneben
  zählen nicht), keine Nachbarleitung außer dem Partner und kein Kupfer
  anderer Signalnetze daneben. Nahe Flächenkanten kommen als Befund, nicht in
  die Zahl. Pads sind Leitungsstücke so breit wie das Pad (ohne die
  Streufelder an ihren Enden).
  Der Rückstrom am Via ist eine Abstandsregel, keine Feldrechnung: wie viel
  ein fehlender Weg kostet, hängt von den Flächenabständen und Resonanzen des
  Boards ab.
- **Erprobt** mit den öffentlichen Beispieldateien des IPC-2581-Konsortiums
  (13 Boards aus Cadence Allegro und Zuken, Rev. A bis C, bis 58 MB und
  12 Lagen, auch Starrflex; sie liegen nicht im Repository). Eine Datei von
  58 MB mit 47 000 Leiterbahn-Stücken braucht im Browser etwa 2,5 s; auf ihr
  findet der Check 4 000 Pads mit Leiterbahnen, 3 400 Vias mit Leiterbahnen auf
  mehreren Lagen (2 000 mit Stub ab 0,5 mm) und knapp 1 000 Abzweige; gelistet
  werden davon 110 Pads, 43 Stubs und 31 Abzweige der 17 Paare und offene
  Enden. Dazu acht der Beispielprojekte von KiCad 9.0, mit `kicad-cli pcb
  export ipc2581` exportiert (2 bis 8 Lagen, bis 17 MB, je unter 2 s): Lagen,
  Lagenaufbau mit εr und tan δ, Lötstopplack, Kontur, Paare (USB) werden
  gelesen. KiCad nennt seine `Spec` anders, als es auf sie verweist
  (`SPEC_F.Cu` gegen `F.Cu_1`); beides wird zugeordnet.

## Werkzeuge verbinden

Die Karte „Nächste Fragen“ unter dem Ergebnis führt vom einen Werkzeug ins
nächste, mit den Werten des gezeigten Profils:

- **Leiterbahn → Crosstalk:** die Leiterbahn als Aggressor (Querschnitt und
  Verknüpfung mit dem Lagenaufbau übernommen), das Victim gleich gebaut, Abstand
  D = 2·W als Startwert; „Abstand finden“ sucht den kleinsten für den Grenzwert.
  Für ein Broadside-Paar fehlt diese Frage: Es liegt über zwei Lagen, und im
  Crosstalk-Werkzeug heißt „Broadside“ ein Victim auf der Nachbarlage.
- **Leiterbahn → Via:** Leiterbreite an den Pads, die Impedanz der Leiterbahn
  als Port-Impedanz und als Ziel. Eine mit einer Lage verknüpfte Leiterbahn
  startet das Via auf dieser Lage des Lagenaufbaus, sonst eine Schnell-Platine
  mit εr und Kupferdicke der Leiterbahn (Microstrip oben, Stripline innen).
- **Leiterbahn → Kanal:** die Leiterbahn, ein Via zu einer anderen Lage (wenn es
  eines gibt) und die Leiterbahn dort.
- **Via → Kanal:** das Via mit Leiterbahnen auf seiner Eingangs- und
  Ausgangslage.
- **Crosstalk → Kanal:** die Leiterbahn als Victim über die gekoppelte Länge, der
  Aggressor des Crosstalk-Profils daneben (gleiche Richtung, FEXT am Empfänger);
  das Augendiagramm zeigt, was das Übersprechen kostet.
- **Layout-Check → Kanal:** der Pfad eines Netzes als Kette eigener Leitungen
  (siehe Layout-Check, „TDR im Kanal-Tool“), über die Adresse
  (`channel.html#net=…`). Ein Kanal desselben Namens wird ersetzt.
- **Toleranzanalyse** (Leiterbahn): schaltet auf „Experte“ und startet die
  Analyse; oben steht die Antwort (Nominal, Worst Case, statistisch), darunter
  die Beiträge der Maße.

Ein Profil, das schon aus derselben Leiterbahn entstanden ist, wird wieder
genommen: Der Querschnitt (Crosstalk) bzw. Leiterbreite und Impedanz (Via)
folgen der Leiterbahn, die eigenen Einstellungen (Abstand, Länge, Bohrung, Pads)
bleiben. Steht das Werkzeug noch auf seinem unberührten Standardprofil, wird es
ersetzt statt ergänzt. Die Übergabe läuft über die Adresse
(`xtalk.html#from=trace:<id>`) und den gemeinsamen Projektspeicher im Browser.

Dasselbe geht auch rückwärts, wenn man die Reiter von links nach rechts
durchgeht: Via und Crosstalk haben neben „+ Profil“ den Knopf „Aus Leiterbahn …“
mit allen Leiterbahn-Profilen des Projekts; ein Klick macht daraus ein Profil
(oder öffnet das schon daraus gemachte). Der Kanal nimmt Leiterbahn-, Via- und
Crosstalk-Profile ohnehin direkt in seine Kette; im Via-Reiter übernimmt
„Via-Typ aus dem Lagenaufbau …“ die Via-Typen des Reiters Lagenaufbau.

## Profile & Export

Alle Werkzeuge speichern ihre Profile im selben Projekt im Browser. In
mehreren Tabs nebeneinander geöffnet, gleichen sie sich ab. „Profile & Export“
(über den Tabs oder im Export-Menü) zeigt den Bericht als Vorschau und rechnet fehlende
oder veraltete Ergebnisse mit Standardpräzision nach. Links wählst du, welche
Profile in Bericht und CSV kommen; Profile, die noch auf den Standardwerten des
Tools stehen (etwa das automatisch angelegte erste Via), sind als „Standard“
markiert und zunächst abgewählt.

- **Drucken / PDF:** A4 quer, mit dem Lagenaufbau (Zeichnung und Tabelle, mit
  den Profilen je Lage; ein Broadside- oder Nachbarlage-Profil steht bei beiden
  Lagen), wenn ein Profil ihn nutzt, und den Tabellen der
  Leiterbahnen, Vias, Crosstalk-Profile und Kanäle (mit Kette, Laufzeit,
  Z-Bereich aus dem TDR, |S21|/|S11| bei der Nyquist-Frequenz und Augenöffnung). Lokal überschriebene Werte sind mit
  * markiert, Abweichungen vom Ziel bzw. Überschreitungen des Grenzwerts farbig.
  Gehachte Bezugsflächen stehen mit Winkel, Raster und Stegbreite beim Bezug,
  daneben Z über massiven Flächen.
- **CSV:** dieselben Tabellen für die Tabellenkalkulation (deutsch: Semikolon
  und Dezimalkomma, englisch: Komma und Punkt; UTF-8), mit den Spalten
  Bezugsfläche, Raster P, Steg B und Z massiv. Die letzte Zeile trägt den
  Hinweis, dass alle Werte Modellrechnungen sind.
- **HTML:** der Bericht als Datei.
- **Projekt speichern / laden:** Lagenaufbau und alle Profile als JSON-Datei,
  z. B. zur Ablage beim Layout oder zur Weitergabe.
- **Neues Projekt:** verwirft nach einer Rückfrage alle Profile aller Werkzeuge
  und den Lagenaufbau; die Seite startet wie beim ersten Besuch. Einstellungen
  (Einheit, Sprache, eingeklappte Abschnitte) bleiben. Eine Minute lang holt
  „Rückgängig“ in der Meldung das alte Projekt zurück. Dasselbe steht im
  Export-Menü jedes Werkzeugs, unter einer Trennlinie zusammen mit „Profil
  zurücksetzen“ (nur das offene Profil, mit Strg+Z rückgängig).

## Gemeinsamer Lagenaufbau

Der detaillierte Lagenaufbau ist optional. Er gilt für die ganze Suite und wird
im Browser gespeichert; das Via-Tool nutzt ihn im Modus „Lagenaufbau“,
Leiterbahn- und Crosstalk-Tool verknüpfen auf Wunsch Profile mit seinen Lagen. Es
gibt Vorlagen (4, 6, 8 und 10 Lagen, HDI 1+6+1; im Reiter Lagenaufbau auch Flex und Starrflex); im Editor lassen sich Lagen
einfügen und entfernen, Kupferlagen als Signal oder Ebene markieren und für
jedes Dielektrikum Typ (Core/Prepreg), Dicke, εr und tan δ einstellen. Zwischen
den Strukturen einer Kupferlage liegt das Harz des angrenzenden Prepregs.

### Reiter „Lagenaufbau“

Der Reiter beschreibt denselben Aufbau so, wie ihn ein Hersteller dokumentiert:
als Liste aller Schichten von oben nach unten. Er übernimmt die Lagenaufbau-Teile
eines eigenständigen Stackup-Werkzeugs (Tabelle, Materialbibliothek, Zeichnung,
Vias, Presszyklen, Exporte); die Löser der Suite bleiben unverändert.

- **Schichten:** Kupfer (Signal, Ebene), Prepreg, Core, Polyimid, Kleber,
  Lötstopplack und Oberfläche, je mit Material, Dicke, εr (Dk), tan δ (Df),
  Glasgewebe und Harzgehalt. Zeilen werden am Griff gezogen oder mit Alt+↑/↓
  verschoben; Shift- oder Strg-Klick wählt mehrere, Entf löscht die gewählten,
  Strg+D fügt sie darunter noch einmal ein (eine Kupferlage mit einer
  Isolationsschicht, damit der Aufbau gültig bleibt). Enter springt in dieselbe
  Spalte der nächsten Zeile. Jede Änderung ist mit Strg+Z rückgängig zu machen.
  Ungültige Aufbauten (weniger als zwei Kupferlagen, eine Lücke ohne
  Isolationsschicht, Oberfläche zwischen Kupferlagen) werden mit einer Meldung
  abgelehnt. Auf dem Handy wird jede Zeile zu einer Karte.
- **Kupfer wie gefertigt:** Basiskupfer als Folie (⅓ bis 3 oz) plus Galvanik
  (Außenlagen, Lagen mit Microvias); die Werkzeuge rechnen mit der Summe. Dazu
  der Kupferanteil je Lage (Ebenen um 90 %, Signallagen um 50 %).
- **Prepreg gepresst:** Prepreg und Kleber werden beim Verpressen dünner, weil
  ihr Harz die Lücken der Kupferlage daneben füllt:
  h = h_nenn − (1 − Kupferanteil) · Kupferdicke je eingebetteter Lage, nie unter
  einem Fünftel. Eingebettet wird eine Innenlage in die pressbare Schicht auf der
  Seite, die nicht der Core ist, auf dem sie geätzt wurde; Außenlagen werden nach
  dem Pressen geätzt. In der Tabelle steht die Nenndicke, Zeichnung, Gesamtdicke,
  Fertigungsblatt und alle Werkzeuge nehmen die gepresste. Ein Hinweis warnt,
  wenn ein Prepreg mehr Lücken füllen muss, als sein Harz hergibt.
- **Mehrere Isolationsschichten zwischen zwei Kupferlagen** (Flex: Kleber +
  Polyimid + Kleber; starr: zwei Prepregs) sind erlaubt. Die anderen Werkzeuge
  rechnen dort mit einer Ersatzschicht: Summe der Dicken h = Σhᵢ, εr in Reihe
  (H / Σ hᵢ/εrᵢ, wie hintereinander geschaltete Kondensatoren für das Feld
  senkrecht zu den Lagen), tan δ nach Feldenergie gewichtet
  (Σ hᵢ·tan δᵢ/εrᵢ / Σ hᵢ/εrᵢ). Die Tabelle zeigt diese Werte in einer Zeile
  „↳ Ersatz“. Für die Seite, auf der eine Leiterbahn geätzt wurde, und für das
  Harz zwischen den Strukturen einer Lage zählt die Schicht, die das Kupfer
  berührt. Lötstopplack und Oberfläche sind Dokumentation; die Rechner nehmen
  den Lötstopplack weiter aus ihren eigenen Einstellungen. Liegt dagegen Coverlay
  (Polyimid, Kleber) über einer Außenlage, wird eine verknüpfte Leiterbahn dort
  zur Embedded Microstrip: die Coverlay-Schichten sind ihre Deckschicht
  (H₂ = Σhᵢ, εr₂ nach Dicke gewichtet).
- **Starrflex (Zonen):** „Starrflex-Zonen“ legt die Zonen „Starr“ und „Flex“ an
  (bis zu sechs, mit eigenem Namen, flexibel oder nicht). Die Spalte „Zonen“
  sagt je Schicht, in welchen Zonen es sie gibt; eine neue Schicht übernimmt die
  Zonen, die ihre Nachbarn gemeinsam haben, gewählte Schichten lassen sich auf
  einmal in eine Zone aufnehmen oder herausnehmen. Alle Kupferlagen gehören zur
  ersten Zone, mit ihr rechnen die Werkzeuge, sofern ein Profil nichts anderes
  sagt. Jede Zone wird für sich geprüft (Kupferlage, Isolation in jeder Lücke)
  und hat eigene Kennwerte (Dicke, Kupferlagen). Für flexible Zonen gibt es
  Hinweise auf glasverstärkte Schichten, offen liegendes Kupfer und einen
  Richtwert für den kleinsten statischen Biegeradius nach IPC-2223: 6 × Dicke
  bei einer Kupferlage, 12 × bei zwei, 24 × bei mehr (dynamisch deutlich mehr;
  den Wert mit dem Hersteller abstimmen). Zeichnung, Fertigungsblatt und CSV
  zeigen jede Zone mit ihren Schichten und ihrer Dicke; IPC-2581 für Allegro
  wird je Zone als eigene Datei exportiert, weil Allegro einen Aufbau je Datei
  liest. Im Verknüpfungsdialog von Leiterbahn und Crosstalk wählt man die Zone;
  H, εr und Bezugsebenen kommen dann aus deren Aufbau (z. B. die Lage im
  Flexkern unter Coverlay), Toleranzen, Verluste und der Bericht ebenso. Das
  Profil heißt dann etwa „L3_FLEX (Flex)“. Vorlage: „Starrflex 4 Lagen · Flexkern
  L2–L3“.
- **Symmetrisch bearbeiten:** Änderungen an einer Schicht gelten auch für ihr
  Spiegelbild, eingefügte Schichten erscheinen gespiegelt, beim Verschieben
  wandert das Spiegelbild mit. „Oben → unten spiegeln“ gleicht die untere Hälfte
  an die obere an.
- **Materialbibliothek:** Dk und Df bei einer Frequenz für den ganzen Aufbau
  (linear zwischen den angegebenen Frequenzen; unter „Angaben“), Suche, aktive
  Palette (☆ anheften). Ein Klick setzt das Material auf die gewählten
  Schichten, oder man zieht es darauf; ändert sich dabei der Typ (Prepreg ↔ Core),
  sagt es eine Meldung. Weicht eine Schicht später von ihrem Bibliotheksmaterial
  ab, zeigt ein „≠“ wo, und ein Klick setzt die Werte der Bibliothek wieder. Eigene Bibliotheken werden als JSON geladen und gespeichert (dasselbe
  Format wie im Stackup-Werkzeug: Liste mit `type`, `material`, `thickness` in
  µm, `clothType`, `resin`, `freqSpecs` aus `freqGHz`, `dk`, `df`).
- **Vias und Presszyklen:** Via-Typen mit Start- und Endlage, Bohrung, Art
  (gebohrt, Microvia), Via-Schutz nach IPC-4761 (I bis VII, ein- oder
  beidseitig; setzt Füllung und Deckel der Zeichnung), Füllung, gestapelt und
  Deckel, Aspektverhältnis je Via; Hinweis auf das Risiko gestapelter Microvias;
  Presszyklen für sequentielles Laminieren. Berechnet werden Vias weiter im
  Reiter Via: dort übernimmt „Via-Typ aus dem Lagenaufbau …“ Art (durchgehend,
  Blind/Buried, Microvia), Bohrspanne und Bohrung eines dieser Via-Typen; Pad
  und Antipad behalten ihren Ring und Abstand (beim Wechsel zwischen gebohrt
  und Laser übliche Startwerte), Ein- und Ausstiegslage rücken auf die nächsten
  Signallagen in der Spanne.
- **Impedanzen:** alle Leiterbahn-Profile, die mit einer Lage dieses Aufbaus
  verknüpft sind, mit Bezug, W, S, Ziel ± Toleranz und dem zuletzt im Reiter
  Leiterbahn berechneten Z („veraltet“, wenn sich der Aufbau seither geändert
  hat). Ein Klick öffnet das Profil. Die Tabelle steht auch auf dem
  Fertigungsblatt.
- **Angaben:** Schriftfeld (Revision, Bearbeiter, IPC-6012-Klasse), Zieldicke
  mit Toleranz, Dickentoleranzen von Core und Prepreg, Impedanztoleranz und die
  Frequenz der Materialwerte. Die Dickentoleranzen gehen in die
  Toleranzanalyse des Reiters Leiterbahn ein (H über die Schichten bis zur
  Bezugsebene, Kupfer ± 10 %; markiert mit „Aufbau“, eine eigene Eingabe geht
  vor), die Impedanztoleranz als Spezifikation. Der Reiter Kanal bietet die
  Frequenz als Bezugsfrequenz f_ref an (nur auf Klick).
- **Kennwerte und Hinweise:** Gesamtdicke (mit Abweichung vom Ziel), Signal- und
  Ebenenlagen, mittleres εr, Aspektverhältnis, Verzugsrisiko (symmetrisch oder
  nicht). Warnungen: zwei Cores aneinander, fehlender Lötstopplack, Via über dem
  Aspektverhältnis, zu wenig Harz, Gesamtdicke außerhalb der Toleranz.
  Hinweise: Außenlagen ohne Galvanik bei Durchkontaktierungen, Signallagen an
  offenem Glasgewebe, keine Ebene markiert, zwei Signallagen ohne Ebene
  dazwischen.
- **Zeichnung:** im Stil der Suite (dunkel, oder hell für Dokumente),
  maßstäblich oder kompakt, auf Wunsch auf die Breite verkleinert; Legende mit
  wählbaren Spalten, Lötstopplack-Farbe, Vias mit Füllung und Deckel,
  Presszyklen als Klammern, Gesamtdicke mit Ziel und Toleranz (sonst ± 10 %)
  und Bemerkungen in einfachem Markdown (seitlich oder unten, mit Vorlage für
  die Angaben an den Hersteller).
- **Exporte:** Fertigungsblatt drucken oder als PDF (Schriftfeld, Zeichnung,
  Schichttabelle mit Folie, Galvanik, Kupferanteil und Nenndicke vor dem
  Pressen, Impedanzen, Vias mit IPC-4761, Presszyklen, Bemerkungen), Zeichnung
  als PNG, Lagen und Vias als CSV (deutsch mit Semikolon und Dezimalkomma),
  Aufbau als IPC-2581 für Cadence Allegro (dieselbe Datei wie der Export des
  Stackup-Werkzeugs, ein Test vergleicht sie Byte für Byte; mit „Prepreg
  gepresst“ und Galvanik stehen die Dicken wie gefertigt darin), Suite-JSON des Stackup-Werkzeugs laden und
  speichern (mit gepressten Dicken für das alte Werkzeug und einer Kopie des
  vollständigen Aufbaus für dieses). Der Bericht unter „Profile & Export“
  zeigt die Zeichnung des Reiters (hell), die Schichten mit Material und die
  Bemerkungen.
- **Laden und vergleichen:** Ein Aufbau aus einer Suite-JSON- oder
  IPC-2581-Datei (z. B. vom Hersteller oder aus dem Layout) erscheint erst neben
  dem aktuellen: je Kupferlage und je Abstand Dicke, εr und tan δ mit
  Abweichung (über 2 % gelb), dazu die Gesamtdicke. „Übernehmen“ setzt ihn ein.
  Leiterbahnen aus den `layerConfigs` einer Suite-JSON werden auf Wunsch als
  verknüpfte Leiterbahn-Profile angelegt (W an der Basis, Unterätzung als
  Ätzfaktor 1/EF); „Aus Suite-JSON …“ im Reiter Impedanzen holt nur diese.
- **Layout-Check:** „Für die Suite übernehmen“ gibt den Kupferanteil jeder Lage
  aus der Datei mit, so dass die gepressten Dicken zum Layout passen.

Im Editor der anderen Werkzeuge erscheinen Lücken aus mehreren Schichten als
„N Schichten“ mit festen Ersatzwerten und einem Verweis auf den Reiter
Lagenaufbau. Material, Namen und Bemerkungen ändern keine Ergebnisse: berechnete
Vias bleiben gültig, solange sich die elektrischen Werte nicht ändern.

## Sprachen

Die Oberfläche gibt es auf Englisch und Deutsch. Im Quelltext ist Deutsch die
Ausgangssprache: jeder Text läuft durch `tl()` (`tl('Leiterbreite')` oder als
Template `` tl`Schritt ${n}: …` ``), `src/i18n/en.ts` hält die englischen
Fassungen, nach dem deutschen Text geschlüsselt (Platzhalter `{0}`, `{1}`, …).
`tests/i18n.test.ts` findet jeden `tl`-Aufruf im Quelltext und prüft, dass es
eine englische Fassung mit denselben Platzhaltern gibt und kein Eintrag übrig
ist. Die Sprache steht beim Laden fest (`<html lang>`, oder `?lang=de` in der
Adresse); Web Worker bekommen sie über ihren Namen. Der Umschalter DE/EN merkt
sich die Wahl, ebenso ein `?lang=` in der Adresse, damit das nächste Werkzeug
in derselben Sprache öffnet. Zahlen nehmen Komma und Punkt als Dezimalzeichen;
im englischen Interface wird eine Eingabe wie „1,000“ (tausend oder eins?)
mit einem Hinweis abgelehnt statt geraten.

## Veröffentlichen

`npm run build` legt in `dist/` eine statische Website an, die auf jedem
Webspace läuft (kein Server-Code). Das Plugin `site/plugin.ts` ergänzt beim
Build:

- **Sprachen:** die englischen Seiten im Wurzelverzeichnis, deutsche Kopien in
  `de/` (dieselben Programmdateien). Wer zum ersten Mal mit deutschem Browser
  kommt oder Deutsch gewählt hat, landet auf `de/`.
- **Suchmaschinen:** Titel, Beschreibung, Open Graph, eine Überschrift und ein
  Text ohne JavaScript je Seite; Themenseiten `microstrip.html`,
  `stripline.html` und `differential-pair.html`, die beim ersten Besuch in der
  passenden Leitungsart starten; mit Site-Adresse zusätzlich canonical- und
  hreflang-Links und `sitemap.xml`. Texte in `site/content.ts`.
- **Info-Seiten:** Methode & Validierung, Haftungsausschluss, Datenschutz und
  auf Wunsch ein Impressum (`method`, `legal`, `privacy`, `imprint`, je
  Sprache). Das Impressum ist mit `imprint: false` abgeschaltet: Eine
  kostenlose, nicht-kommerzielle Seite einer Privatperson in der Schweiz braucht
  in der Regel keines; in Deutschland und Österreich fast jede öffentliche Seite.
  Ohne Impressum sind alle `operator`-Angaben freiwillig: Die Datenschutzseite
  sagt dann, dass die Seite privat betrieben wird, und zeigt nur, was ausgefüllt
  ist (z. B. nur eine Kontaktadresse). Einzutragen bleibt der Hoster
  (`hosting`); bis dahin erscheint der Platzhalter rot. Die Datenschutzseite
  nennt das Schweizer DSG und, soweit anwendbar, die DSGVO. Die Texte sind keine
  Rechtsberatung.
- **Offline:** ein Service Worker (`sw.js`) hält Programmdateien und Seiten auf
  dem Gerät; mit `manifest.webmanifest` lässt sich die Suite als App
  installieren.
- **Vorschaubild für geteilte Links:** `public/og-en.jpg` und `public/og-de.jpg`
  (1200×630, Open Graph und Twitter-Karte; eingebunden, sobald die
  Site-Adresse bekannt ist). Sie zeigen ein Feldbild aus der App selbst und
  werden mit `node site/og-card.cjs` neu erzeugt (bei laufendem
  `vite preview`, braucht Playwright), wenn sich Aussehen oder Texte ändern.
- **Fehlerseite:** `404.html` (zweisprachig, `noindex`) für Adressen, die es
  nicht gibt. Ohne sie beantwortet Cloudflare Pages jede unbekannte Adresse mit
  der Startseite und Status 200.
- **Header:** `public/_headers` (Cloudflare Pages, Netlify): Programmdateien in
  `assets/` ein Jahr im Cache (ihr Name ändert sich mit dem Inhalt), dazu
  `nosniff`, `Referrer-Policy` und `Permissions-Policy`.

### Cloudflare Pages

Projekt mit dem Repository verbinden, Build-Befehl `npm run build`,
Ausgabeordner `dist`, Umgebungsvariable `SITE_URL` mit der öffentlichen
Adresse (z. B. `https://impedance-studio.pages.dev` oder die eigene Domain).
Cloudflare liefert `xtalk.html` als `/xtalk` aus und leitet dorthin um; der
Build erkennt Cloudflare (`CF_PAGES=1`) und nennt in canonical-Links und
Sitemap diese Adressen (`cleanUrls` in `src/site.config.ts`, für andere Hoster
von Hand). Mit `npx wrangler pages dev dist` lässt sich das Verhalten lokal
prüfen (saubere Adressen, 404, Header). Die Node-Version für den Build steht in
`.node-version`.

### GitHub Pages

Der Workflow `.github/workflows/pages.yml` baut die Seite bei jedem Push auf
den Standard-Branch und veröffentlicht sie (auch von Hand: Actions → GitHub
Pages → Run workflow). Einmalig in den Einstellungen des Repositorys:
Settings → Pages → Source „GitHub Actions“. Mit einem kostenlosen Konto geht
das nur für öffentliche Repositorys. Die Seite liegt dann unter
`https://<name>.github.io/<repository>/`; der Workflow übergibt diese Adresse
(bzw. die eigene Domain) als `SITE_URL` und nennt GitHub als Hoster
(`SITE_HOSTING`, Vorrang vor `hosting` in `src/site.config.ts`). Alle Verweise
der Seite sind relativ, sie läuft deshalb auch im Unterordner. GitHub liest
`_headers` nicht: Programmdateien bleiben 10 Minuten statt eines Jahrs im
Cache (der Service Worker hält sie ohnehin), Referrer- und Permissions-Policy
fehlen. Unter einem Unterordner lesen Suchmaschinen `robots.txt` nicht; die
Sitemap (`…/sitemap.xml`) lässt sich in der Search Console einreichen.
Wird das Repository wieder privat, nimmt GitHub die Seite ohne bezahlten Plan
vom Netz.

In `src/site.config.ts` stehen außerdem die Site-Adresse (`url`, oder beim
Build `SITE_URL=https://… npm run build`), ein Feedback-Link für die Fußzeile
und optional ein cookieloser Seitenzähler (z. B. Plausible), den die
Datenschutzseite dann nennt. Jede Seite zeigt in der Fußzeile den Hinweis, dass
alle Ergebnisse Modellrechnungen sind, und beim ersten Besuch den vollständigen
Haftungsausschluss.

## Struktur

```
src/stack/    Reiter Lagenaufbau: Schichtliste, Pressen und Prüfungen (model.ts), Materialbibliothek,
              Zeichnung (draw.ts), Fertigungsblatt und CSV (sheet.ts), IPC-2581 und Suite-JSON
              (exchange.ts), Impedanztabelle (impedance.ts), Profile aus layerConfigs (traces.ts), UI
src/suite/    gemeinsamer Lagenaufbau, Editor, Navigation, Lage → Querschnitt,
              Projekt und Profile, Verknüpfung, Übergabe zwischen den Werkzeugen
              (handoff.ts), Bericht, CSV, Touchstone, Export-Dialog, neues Projekt
              (newProject.ts), Seitenrahmen (Sprache, Fußzeile, Hinweis), Haftungsausschluss
src/i18n/     tl() und die englischen Texte
site/         Build-Plugin der Website: deutsche Kopien, Themen- und Info-Seiten, SEO, Offline
src/core/     Leiterbahn: Geometrie, Netz, FEM, Modalanalyse, Formeln, Sweep/Ziel/Toleranz,
              3D-Gitterzelle gehachter Flächen (hatch.ts, fit3d.ts), Feldschnitt (hatchField.ts)
src/worker/   Web-Worker-Protokoll und Solver-Worker (Leiterbahn)
src/app/      Zustand (Undo, URL, Persistenz), Parameterdefinitionen, Einheiten
src/ui/       Querschnittsansicht (WebGL + Canvas), Bedienfelder, Ergebnisse, Diagramm,
              „Nächste Fragen“ (nextSteps.ts)
src/via/      Via-Tool: r–z-FEM, Randelemente, Leitungsmodell, 3D-Feld, Worker, Zustand, UI
src/xtalk/    Crosstalk-Tool: Querschnitt mit allen Leitern, Mehrleitermodell (Moden,
              Abschlüsse, Zeit- und Frequenzbereich), Abstandssuche, Worker, Zustand, UI
src/channel/  Kanal-Tool: Kette aus ABCD-Zweitoren, TDR/Sprungantwort per FFT, Auge,
              Auflösung gegen die Profile, Modell-Worker mit Cache, Zustand, UI
src/board/    Layout-Check: IPC-2581-Leser, Raster der Kupferlagen, Referenzen entlang
              der Leiterbahnen, Pads, Vias und Abzweige, Impedanzmodell, Befunde,
              Pfad eines Netzes für das Kanal-Tool (netpath.ts), Ansicht,
              Beispiel-Board
tests/        Genauigkeit gegen analytische Lösungen, Funktions- und Topologietests
```
