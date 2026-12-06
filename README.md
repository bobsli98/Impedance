# Impedance Studio

Eine Suite von Impedanzrechnern für Leiterplatten im Browser, mit echten
Feldlösern und Live-Darstellung der Felder. Die Navigation oben wechselt
zwischen den Werkzeugen. Jedes funktioniert für sich allein; wer möchte, legt
einen gemeinsamen Lagenaufbau an, den beide nutzen können.

- **Leiterbahn** (`index.html`): 2D-Feldlöser (quasi-TEM, Finite Elemente) für
  den Querschnitt von Leiterbahnen und Paaren.
- **Via** (`via.html`): Impedanz, L, C, Laufzeit, Z-Profil, S-Parameter und TDR
  von Vias, mit Antipads, Masse-Vias, Stubs und Rückbohrung – in einer schnell
  beschriebenen Leiterplatte oder im vollständigen Lagenaufbau.

Beide Werkzeuge führen eine **Profilliste** (z. B. „L3 · 50 Ω SE“, „L6 · 90 Ω
Diff“, „Via L1→L3“). „Profile & Export“ fasst alle Profile beider Werkzeuge mit
dem Lagenaufbau zu einem Bericht zusammen: drucken oder als PDF speichern, als
CSV-Tabelle oder als Projektdatei.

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
- **Lokal überschreiben:** H, εr und T einer verknüpften Leiterbahn lassen sich
  einfach ändern. Die Änderung gilt nur für dieses Profil und wird nie in den
  Lagenaufbau geschrieben. Eine Marke neben dem Wert zeigt, woher er kommt (Name
  der Lage) oder dass er überschrieben ist (↺, ein Klick nimmt wieder den Wert
  des Aufbaus). Der Wechsel zwischen Single und Diff behält die Werte der Lage;
  wer die Leitungsart von Hand wechselt, löst die Verknüpfung.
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

Die Rechnung läuft in mehreren Web Workern parallel. Live gerechnet wird auf
groben Netzen: Stufen 1+2 beim Ziehen, 2+3 nach dem Loslassen, typisch auf 0.05 %
genau. Die präzise Lösung startet über den Knopf **Präzise berechnen**
(Strg+Enter) oder auf Wunsch automatisch nach jeder Änderung. Bereits präzise
berechnete Parametersätze kommen aus einem Cache.

Die Ansicht folgt der Geometrie mit einem animierten Auto-Zoom. Wer selbst zoomt
oder verschiebt, schaltet ihn ab; `F` oder ein Doppelklick schaltet ihn wieder
ein. Bei Änderungen an Dicke, Ätzung oder Trapezform blendet sich eine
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
  Signalpfads, Z-Profil entlang der Bohrung, C des Stubs, Stub-Resonanz,
  S21/S11 (Paare: Sdd21/Sdd11, im Expertenmodus auch Scc21) bis zu einer
  einstellbaren Frequenz mit CSV-Export, und das TDR mit einstellbarer
  Anstiegszeit.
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

### Profile & Export

Beide Werkzeuge speichern ihre Profile im selben Projekt im Browser. In zwei
Tabs nebeneinander geöffnet, gleichen sie sich ab. „Profile & Export“ (über den
Tabs oder im Export-Menü) zeigt den Bericht als Vorschau und rechnet fehlende
oder veraltete Ergebnisse mit Standardpräzision nach. Links wählst du, welche
Profile in Bericht und CSV kommen; Profile, die noch auf den Standardwerten des
Tools stehen (etwa das automatisch angelegte erste Via), sind als „Standard“
markiert und zunächst abgewählt.

- **Drucken / PDF:** A4 quer, mit dem Lagenaufbau (Zeichnung und Tabelle, mit
  den Profilen je Lage), wenn ein Profil ihn nutzt, und den Tabellen der
  Leiterbahnen und Vias. Lokal überschriebene Werte sind mit * markiert,
  Abweichungen vom Ziel farbig.
- **CSV:** dieselben Tabellen für die Tabellenkalkulation (Semikolon,
  Dezimalkomma, UTF-8).
- **HTML:** der Bericht als Datei.
- **Projekt speichern / laden:** Lagenaufbau und alle Profile als JSON-Datei,
  z. B. zur Ablage beim Layout oder zur Weitergabe.

### Gemeinsamer Lagenaufbau

Der detaillierte Lagenaufbau ist optional. Er gilt für die ganze Suite und wird
im Browser gespeichert; das Via-Tool nutzt ihn im Modus „Lagenaufbau“, das
Leiterbahn-Tool verknüpft auf Wunsch Profile mit seinen Lagen. Es
gibt Vorlagen (4, 6, 8 und 10 Lagen, HDI 1+6+1); im Editor lassen sich Lagen
einfügen und entfernen, Kupferlagen als Signal oder Ebene markieren und für
jedes Dielektrikum Typ (Core/Prepreg), Dicke, εr und tan δ einstellen. Zwischen
den Strukturen einer Kupferlage liegt das Harz des angrenzenden Prepregs.

### Methode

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

## Struktur

```
src/suite/    gemeinsamer Lagenaufbau, Editor, Navigation, Lage → Querschnitt,
              Projekt und Profile, Verknüpfung, Bericht, CSV, Export-Dialog
src/core/     Leiterbahn: Geometrie, Netz, FEM, Modalanalyse, Formeln, Sweep/Ziel/Toleranz
src/worker/   Web-Worker-Protokoll und Solver-Worker (Leiterbahn)
src/app/      Zustand (Undo, URL, Persistenz), Parameterdefinitionen, Einheiten
src/ui/       Querschnittsansicht (WebGL + Canvas), Bedienfelder, Ergebnisse, Diagramm
src/via/      Via-Tool: r–z-FEM, Randelemente, Leitungsmodell, 3D-Feld, Worker, Zustand, UI
tests/        Genauigkeit gegen analytische Lösungen, Funktions- und Topologietests
```
