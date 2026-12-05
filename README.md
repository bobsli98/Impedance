# Impedance Studio

Interaktiver Impedanzrechner für Leiterbahnen im Browser, mit einem echten
2D-Feldlöser (quasi-TEM, Finite Elemente) und Live-Darstellung der Feldverteilung
im Querschnitt.

```bash
npm install
npm run dev      # Entwicklungsserver auf http://localhost:5173
npm run build    # statischer Build nach dist/ (läuft ohne Server-Backend)
npm test         # Genauigkeits- und Funktionstests
```

## Funktionen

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
- **Parameter-Sweep** als Diagramm, mit Formelkurve und CSV-Export, auch für die
  modalen εeff. Ein Klick ins Diagramm übernimmt den Wert.
- **Toleranzanalyse:** Empfindlichkeiten ∂Z/∂x per Feldlöser, daraus Worst Case
  und RSS gegen eine einstellbare Spezifikation. Sweep und Analyse zeigen an,
  wenn sich die Geometrie seitdem geändert hat.
- **Komfort:** Einheiten mm, µm und mil; Undo/Redo; der Zustand steckt in der URL
  (Teilen-Link). Dazu kommen JSON-Export und -Import, PNG-Export und das Kopieren
  einer Zusammenfassung.

## Feldlöser und Genauigkeit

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

Die Rechnung läuft in mehreren Web Workern parallel. Live gerechnet wird auf
groben Netzen: Stufen 1+2 beim Ziehen, 2+3 nach dem Loslassen, typisch auf 0.05 %
genau. Die präzise Lösung startet über den Knopf **Präzise berechnen**
(Strg+Enter) oder auf Wunsch automatisch nach jeder Änderung. Bereits präzise
berechnete Parametersätze kommen aus einem Cache.

Die Ansicht folgt der Geometrie mit einem animierten Auto-Zoom. Wer selbst zoomt
oder verschiebt, schaltet ihn ab; `F` oder ein Doppelklick schaltet ihn wieder
ein. Bei Änderungen an Dicke, Ätzung oder Trapezform blendet sich eine
Detail-Lupe auf die Leiterflanke ein, mit T, Δ, Flankenwinkel und Lackdicke.

## Struktur

```
src/core/     Geometrie, Netz, FEM, Modalanalyse, Formeln, Sweep/Ziel/Toleranz
src/worker/   Web-Worker-Protokoll und Solver-Worker
src/app/      Zustand (Undo, URL, Persistenz), Parameterdefinitionen, Einheiten
src/ui/       Querschnittsansicht (WebGL + Canvas), Bedienfelder, Ergebnisse, Diagramm
tests/        Genauigkeit gegen analytische Lösungen, Funktions- und Topologietests
```
