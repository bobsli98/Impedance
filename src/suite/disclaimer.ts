// What every result of the suite is: a model calculation that has to be validated.
import { tl } from '../i18n';

/** one line, for the footer of each tool and the head of the report */
export const DISCLAIMER_SHORT = (): string =>
  tl('Alle Ergebnisse sind Modellrechnungen auf Basis der eingegebenen Annahmen – vor der Fertigung mit dem Leiterplattenhersteller abstimmen und durch Messung validieren.');

/** the full text, for the first-visit notice, the report and the legal page */
export const DISCLAIMER = (): string =>
  tl(
    'Alle Ergebnisse sind Modellrechnungen. Sie beruhen auf den eingegebenen Annahmen zu Geometrie, Lagenaufbau und Materialdaten (εr, tan δ, Rauheit, Leitfähigkeit) und auf vereinfachten physikalischen Modellen; Fertigungstoleranzen, die Frequenzabhängigkeit der Materialien, Glasgewebe-Effekte und Einflüsse außerhalb des Modells sind nicht oder nur näherungsweise enthalten. Die Ergebnisse ersetzen weder die Freigabe durch den Leiterplattenhersteller noch eine Messung (z. B. TDR an Testcoupons) und müssen vor der Verwendung validiert werden. Es wird keine Gewähr für Richtigkeit, Vollständigkeit oder Eignung für einen bestimmten Zweck übernommen; die Nutzung erfolgt auf eigene Verantwortung.',
  );
