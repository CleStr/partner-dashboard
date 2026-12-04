// ---------------------------------------------------------------------------
// Algorithmus-Logbuch (§9F): vollständige, prüfbare Dokumentation der
// Score-Berechnung. Wird auf Knopfdruck aus der Konfiguration erzeugt.
// ---------------------------------------------------------------------------

import {
  GESTALTUNGSFELDER,
  M1_ITEMS,
  M3_CONTEXT_VARS,
  CONTEXT_VARS,
  KANN_VARS,
  TEST_DATASET_PATTERNS,
  m1ItemsByGf,
  type Gestaltungsfeld,
} from './items';
import {
  WEIGHT_MODELS,
  M2_INDICATORS,
  MINIMUM_REQUIREMENTS,
  KANN_FELD,
  activeWeightModel,
  type ScoringConfig,
} from './config';
import { LIKERT5_RECODE, LIKERT5_ENTWICKLUNG_RECODE } from './recoding';
import { PLAUSIBILITY_RULES } from './plausibility';
import type { ScoringResult } from './model';

export interface LogbookSection {
  id: string;
  title: string;
  /** Absätze mit Fließtext */
  paragraphs?: string[];
  /** Tabellen: Kopfzeile + Zeilen */
  table?: { head: string[]; rows: string[][] };
  /** Aufzählungen */
  bullets?: string[];
}

export interface Logbook {
  title: string;
  generatedAt: string;
  configVersion: number;
  sections: LogbookSection[];
}

function pct(n: number): string {
  return `${Math.round(n * 100)} %`;
}

/** Laienverständliche Begründung je M2-Indikator (Logbuch-Abschnitt 4). */
const M2_RATIONALE: Record<string, string> = {
  WIR_01: 'Stärkstes Innovationssignal: Umsatz mit echten Marktneuheiten; wird zudem zuverlässig berichtet — daher das höchste Gewicht.',
  WIR_02: 'Bestätigt Marktneuheiten auch im Gewinn (EBIT); Gewinnanteile schwanken stärker als Umsatzanteile — daher etwas geringer.',
  WIR_03: 'Verbesserungen bestehender Produkte sind weniger tiefgreifend als Marktneuheiten — geringeres Gewicht.',
  WIR_04: 'Gewinnwirksame Verbesserungen; wie in jedem Paar etwas geringer als der zugehörige Umsatzanteil.',
  WIR_05: 'Sortimentsneuheiten sind am Markt bereits bekannt — schwächeres Innovationssignal.',
  WIR_06: 'Gewinnwirksame Sortimentsneuheiten — geringstes Gewicht unter den direkt bewerteten Kennzahlen.',
  WIR_07: 'Invers: Ein hoher Anteil unveränderter Produkte schwächt den Score ab; dient der Absicherung, ist selbst aber kein Innovationszeichen.',
  WIR_08: 'Invers wie WIR_07, bezogen auf den Gewinnanteil.',
  PATENTE: 'Aussagekraft stark branchenabhängig (manche Branchen patentieren kaum); Ø 2023–2025 glättet Einzeljahre — daher kleines Gewicht.',
};

/** Erzeugt das Algorithmus-Logbuch aus der aktuellen Konfiguration. */
export function buildLogbook(config: ScoringConfig, result: ScoringResult | null): Logbook {
  const model = activeWeightModel(config);
  const sections: LogbookSection[] = [];
  const generatedAt = new Date();

  // --- 1. Zweck und Datenbasis ---------------------------------------------
  sections.push({
    id: 'zweck',
    title: '1. Zweck dieses Logbuchs und Lesehilfe',
    paragraphs: [
      'Dieses Logbuch dokumentiert vollständig und prüfbar, welche Variablen in die Berechnung der Modul-Scores und des Gesamtindex eingeflossen sind, wie sie rekodiert und aggregiert wurden, welche Variablen nicht verwendet wurden und welche Regelungen dabei gegolten haben.',
      'Ziel: Kolleginnen und Kollegen können nachvollziehen, ob die Berechnung in ihrem Sinne passiert, und erkennen, welche Parameter noch fachlich festzulegen oder anzupassen sind (Status „offen" oder „arbeitsvorschlag").',
      'Das Wichtigste für Leserinnen und Leser ohne Vorkenntnisse: Das Dashboard bewertet Unternehmen anhand der Partner-Befragung in drei Bausteinen („Modulen"). Modul 1 misst die Innovationskultur mit 77 Fragen, von denen 66 score-relevant in die Wertung eingehen. Modul 2 misst den wirtschaftlich fassbaren Innovationserfolg mit neun Kennzahlen (z. B. Umsatzanteile aus neuen Produkten). Modul 3 bewertet die beschriebene Top-Innovation jedes Unternehmens per KI auf einer Notenskala. Jedes Modul liefert einen Wert von 0 bis 100; daraus wird ein gewichteter Gesamtindex und daraus die Rangfolge berechnet. Bewertet wird getrennt nach drei Größenklassen (A: bis 50, B: 51–200, C: mehr als 200 Mitarbeitende), damit kleine und große Unternehmen nicht direkt gegeneinander antreten.',
      'Die Abschnitte folgen dem Weg der Daten: Import und Bereinigung (2), verwendete Variablen je Modul (3–5), Umrechnung der Antworten (6), Bildung der Modul-Scores (7–8), Gesamtindex und Rangfolge (9), bewusst nicht verwendete Variablen (10), Qualitätskontrollen (11), Statuszuordnung und Robustheit (12), offene Entscheidungen (13), Sonderpreise (13b), Änderungshistorie (14) und — falls eine Auswertung geladen ist — die konkreten Zahlen (15). Fachbegriffe werden bei ihrem ersten Auftreten erklärt.',
    ],
  });

  const quality = result?.quality;
  sections.push({
    id: 'datenbasis',
    title: '2. Datenbasis',
    paragraphs: [
      'Einfach gesagt: Alle hochgeladenen CSV-Dateien werden zu einer gemeinsamen Tabelle verbunden; mehrfach vorhandene Firmen werden erkannt und nach den unten beschriebenen Regeln zu einem Datensatz zusammengeführt.',
      'Datengrundlage sind die Exportdateien (CSV) der Partner-Befragung aus dem Umfrage-Tool LimeSurvey. Es können mehrere CSV-Dateien gleichzeitig hochgeladen werden — etwa alte und neue Fragebogenversion. Das Dashboard legt sie übereinander zu einer gemeinsamen Tabelle: Jede Datei liefert Zeilen (Unternehmen) und Spalten (Fragen); Spalten, die es nur in einer Version gibt, bleiben bei den Zeilen der anderen Version leer. Damit Fragen aus beiden Versionen trotz leicht unterschiedlicher Namen erkannt werden, werden die Spaltennamen bereinigt (z. B. Groß-/Kleinschreibung und Sonderzeichen vereinheitlicht) und über eine Zuordnungstabelle auf einheitliche interne Namen abgebildet. Die Berechnung arbeitet danach immer mit denselben Namen — unabhängig davon, aus welcher Version ein Wert stammt.',
      quality
        ? `Aktuelle Berechnung: ${quality.totalRows} Zeilen ingesamt, davon ${quality.testRows} Test-Datensätze, ${quality.duplicates} Dubletten, ${quality.notSubmitted} nicht abgeschickte Bögen, ${quality.incomplete} unvollständige und ${quality.complete} vollständige Fragebögen.`
        : 'Keine Berechnung geladen — dieses Logbuch beschreibt die Regelbasis (Konstanten), nicht eine konkrete Auswertung.',
      'Wichtig für die Zahlenangaben im Tab „Übersicht": Dort werden nur abgeschickte Fragebögen echter Unternehmen gezählt. Ein Fragebogen gilt als abgeschickt, wenn in der Spalte „Datum Abgeschickt" ein Datum steht. Bögen, die nur begonnen und dann abgebrochen wurden, haben dort kein Datum — sie fließen in die Übersichts-Statistiken nicht mit ein. Das ist bewusst so: Abgebrochene Bögen enthalten oft nur wenige, teils unvollständige oder zufällig wirkende Angaben (z. B. ein Gründungsjahr „2029"), die die Kennzahlen verzerren würden. Zusätzlich werden Test-Datensätze ausgeschlossen — Bögen, die über den Firmennamen als Anmelde- oder Test-Eintrag erkennbar sind (Muster unten). Wer also im Tab „Übersicht" bei einer Frage „n = 213" liest, weiß: 213 echte Unternehmen haben den Bogen abgeschickt und diese Frage gültig beantwortet. Dasselbe gilt für die Bewertung selbst (Ranking, Scoring): Auch dort zählen ausschließlich abgeschickte Bögen echter Unternehmen. Ein Bogen ohne Absende-Datum wird als „unvollständig" markiert und erhält keinen Rang — selbst wenn alle Pflichtfragen beantwortet wurden. Damit ist sichergestellt, dass Statistik und Bewertung auf exakt derselben Datenbasis beruhen.',
      'Dieselbe Regel gilt auch für die KI-Auswertung (Reiter „Gesamtergebnis", „Plausibilität" und „Zukunft" sowie die Sonderpreise): Auch dort werden nur abgeschickte Fragebögen echter Unternehmen bewertet. Bögen ohne Absende-Datum und Test-Datensätze werden vorab aussortiert und gar nicht erst an die KI-Jury übergeben. Die KI-Bewertung, das regelbasierte Scoring und die Statistiken beruhen damit auf exakt derselben Datenbasis.',
    ],
    bullets: [
      'Test-Datensätze werden anhand des Firmennamens erkannt (Muster unten) und von der Bewertung ausgeschlossen.',
      'Dubletten: Firmen, die in mehreren Datensätzen/Dateien vorkommen (normalisierter Name, Groß/Klein- und Leerzeichen-Unterschiede werden ausgeglichen), werden datengetrieben aufgelöst. Pro Firma gewinnt genau ein Datensatz nach dieser Präferenz: (1) abgeschickter Fragebogen (Absende-Datum vorhanden) schlägt nicht abgeschickten Entwurf, (2) mehr beantwortete Modul-1-Items, (3) neueres Absende-Datum, (4) frühere Zeile im Upload. Beispiel: Eine nur begonnene, nicht abgeschickte Antwort in der neuen Befragung verliert gegen die vollständige abgeschickte Antwort derselben Firma aus der alten Befragung — unabhängig von der Upload-Reihenfolge.',
      'Keine Imputation: Fehlende Werte werden nicht ersetzt (§7.5).',
    ],
    table: {
      head: ['Test-Datensatz-Muster (Firmenname, case-insensitive)'],
      rows: TEST_DATASET_PATTERNS.map((p) => [p.pattern]),
    },
  });

  // --- 3. Variableninventur --------------------------------------------------
  const m1Rows = GESTALTUNGSFELDER.map((gf) => {
    const items = m1ItemsByGf(gf.key as Gestaltungsfeld);
    return [
      gf.label,
      String(items.length),
      items.map((i) => i.newName).join(', '),
    ];
  });
  sections.push({
    id: 'm1-variablen',
    title: '3. Modul 1 — verwendete Variablen (Gestaltungsfelder)',
    paragraphs: [
      `Modul 1 umfasst ${M1_ITEMS.length} Items auf ${GESTALTUNGSFELDER.length} Gestaltungsfeldern. „Items" sind die einzelnen Fragen des Fragebogens; „Gestaltungsfelder" sind die acht Themenbereiche, in denen ein Unternehmen Innovation gestalten kann. Alle Items sind score-relevant, d. h. jede Antwort geht in den Modul-1-Score ein.`,
      'Skalentypen: likert5 (Standard: 5 = „in sehr hohem Maße" … 1 = „gar nicht"), likert5_entwicklung (Entwicklungsprozess: abweichende Rekodierung, s. Abschnitt 6), binary (Ja/Nein).',
      'Die Tabelle zeigt je Gestaltungsfeld, wie viele Fragen dazugehören und unter welchen Variablennamen sie im Datensatz geführt werden.',
    ],
    table: {
      head: ['Gestaltungsfeld', 'Anzahl Items', 'Variablen'],
      rows: m1Rows,
    },
  });

  sections.push({
    id: 'm2-variablen',
    title: '4. Modul 2 — verwendete Variablen (Wirkungsindikatoren)',
    paragraphs: [
      'Modul 2 misst den wirtschaftlich fassbaren Innovationserfolg mit neun Kennzahlen: Anteile von Umsatz und Gewinn (EBIT), die auf neue bzw. unveränderte Produkte entfallen, sowie die Zahl der Patente. Umsatz- und Gewinnanteile werden direkt in Prozent abgefragt; die Patentzahl ist der Durchschnitt der verfügbaren Jahreswerte 2023–2025 (WIR_14_2023, WIR_15_2024, WIR_16_2025); fehlen diese, dient die ältere Angabe WIR_13 als Ersatz („A2"/„Nein" → 0 Patente).',
      'Warum diese Gewichte? Die Gewichte sind ein Arbeitsvorschlag aus der Projektspezifikation (§5) und fachlich noch nicht final bestätigt — Ausnahme: Das Patent-Gewicht (5 %) ist per Entscheidung 1a (Anne, 2026-12-02) beschlossen. Sie folgen einer klaren Logik in vier Schritten:',
      'Schritt 1 — Innovationstiefe: Je tiefer die Innovation, desto höher das Gewicht. Echte Marktneuheiten (Produkte, die es am Markt so noch nicht gab) zählen zusammen 40 % (22 % Umsatz + 18 % EBIT). Innovative Verbesserungen bestehender Produkte folgen mit 27 % (15 % + 12 %). Sortimentsneuheiten — Produkte, die am Markt bereits bekannt sind, aber für das Unternehmen neu — erhalten 18 % (10 % + 8 %). Der Anteil unveränderter Produkte wird mit zusammen 10 % invers bewertet: Er kann den Score abschwächen, aber nicht steigern. Patente erhalten 5 %.',
      'Schritt 2 — Umsatz vor Gewinn: Innerhalb jedes Paares wiegt der Umsatzanteil stets etwas höher als der zugehörige EBIT-Anteil (22/18, 15/12, 10/8). Grund: Umsatzanteile werden in Befragungen zuverlässiger berichtet als Gewinnanteile, die stärker schwanken.',
      'Schritt 3 — Absicherung statt Belohnung: Die unveränderten Produkte (WIR_07/WIR_08) sind invers geschaltet: Ein niedriger Rohwert ergibt einen besseren Rang. Ein hoher Anteil schwächt den Score ab — ein niedriger Anteil bringt aber keinen Bonus. So wird verhindert, dass Unternehmen mit einem ohnehin stabilen Alt-Sortiment künstlich besser dastehen.',
      'Schritt 4 — Patente klein gewichtet: Wie stark ein Unternehmen patentiert, ist branchenabhängig — ein Handwerksbetrieb patentiert kaum, ein Maschinenbauer viel. Damit keine Branche systematisch benachteiligt wird, erhalten Patente nur 5 %. Der Dreijahres-Durchschnitt glättet zudem Zufallsschwankungen einzelner Jahre.',
      'Wie aus den Werten der Score entsteht: Rohwerte sind zwischen Branchen und Firmengrößen nicht direkt vergleichbar. Daher wird jede Kennzahl in einen Perzentilrang umgerechnet — vereinfacht die Frage: „Auf welchem Platz liegt das Unternehmen mit diesem Wert innerhalb seiner Größenklasse (A ≤ 50, B 51–200, C > 200 Mitarbeitende)?" Der beste Wert erhält 100, der schlechteste 0; bei Gleichstand teilen sich Firmen den mittleren Platz (Midrank-Verfahren). Der Modul-2-Score ist dann das gewichtete Mittel dieser Ränge.',
      'Fehlt einer der neun Werte, wird er ausgeschlossen und die Gewichte der vorhandenen Werte werden anteilig hochgerechnet, sodass sie wieder in Summe 100 % ergeben (coveredWeight). Ein Unternehmen wird also nicht schlechter bewertet, nur weil es eine Kennzahl nicht angegeben hat.',
    ],
    table: {
      head: ['Indikator', 'Variable(n)', 'Art', 'Richtung', 'Gewicht (aktiv)', 'Warum dieses Gewicht?'],
      rows: M2_INDICATORS.map((ind) => {
        const vars = ind.key === 'PATENTE'
          ? 'WIR_14_2023, WIR_15_2024, WIR_16_2025 (Ø), Fallback WIR_13'
          : ind.key;
        const kind = ind.key === 'PATENTE' ? 'Anzahl (Ø 2023–2025)' : 'Prozent (0–100)';
        return [ind.label, vars, kind, ind.inverse ? 'invers' : 'direkt', pct(ind.weight), M2_RATIONALE[ind.key] ?? '—'];
      }),
    },
  });

  sections.push({
    id: 'm3-variablen',
    title: '5. Modul 3 — KI-bewerteter Innovationsscore (LLM-Jury)',
    paragraphs: [
      'Modul 3 basiert auf der KI-Jury-Auswertung der „Wirkung der Innovation" (Reiter Gesamtergebnis): Das LLM bewertet je Fall die beschriebene Top-Innovation auf einer 5-stufigen Skala (1 = schwach … 5 = herausragend). Der Modul-3-Score ist der auf 0–100 skalierte KI-Innovationsscore (Score × 20).',
      'Datenbasis der KI-Auswertung: ausschließlich abgeschickte Fragebögen echter Unternehmen. Vor der Bewertung wird jeder Fragebogen geprüft: Steht in der Spalte „Datum Abgeschickt" ein Datum? Und ist der Firmenname frei von Test-Mustern (siehe Abschnitt 2)? Nur wenn beides zutrifft, wird der Fall an die KI-Jury übergeben. Bögen ohne Absende-Datum (abgebrochene Entwürfe) und Test-Datensätze werden übersprungen — sie erhalten keine KI-Bewertung und tauchen in den Fallzahlen der Reiter „Gesamtergebnis", „Plausibilität" und „Zukunft" nicht auf. Das entspricht exakt der Datenbasis des regelbasierten Scorings (Abschnitt 2), sodass Modul 1, 2 und 3 auf denselben Unternehmen beruhen.',
      'Vor Auslösung der KI-Auswertung bleibt Modul 3 bewusst leer (kein Provisorium): Der Gesamtindex wird dann über die implizite Gewichts-Umverteilung allein aus Modul 1 und 2 gebildet. Nach Abschluss der KI-Auswertung wird Modul 3 automatisch befüllt und das Gesamt-Ranking neu berechnet.',
      `Kontextvariablen (nicht im Score, nur für Berichte/Jury): ${M3_CONTEXT_VARS.join(', ')}.`,
    ],
    table: {
      head: ['KI-Innovationsscore (1–5)', 'Modul-3-Score (0–100)'],
      rows: [
        ['1', '20'],
        ['2', '40'],
        ['3', '60'],
        ['4', '80'],
        ['5', '100'],
      ],
    },
    bullets: [
      'Die Skalierung ist linear (× 20), damit Modul 3 auf derselben 0–100-Basis wie Modul 1 und 2 liegt.',
      'Fälle ohne KI-Bewertung (z. B. abgebrochener LLM-Lauf) behalten einen leeren Modul-3-Score; ihr Gesamtindex beruht weiterhin auf Modul 1+2.',
    ],
  });

  // --- 4. Rekodierungsregeln --------------------------------------------------
  sections.push({
    id: 'rekodierung',
    title: '6. Rekodierungsregeln',
    paragraphs: [
      'Die Rekodierung gilt je Fragetyp — Likert-Skalen (likert5, likert5_entwicklung), Binärfragen (binary) und Prozentangaben. Alle Likert-Antworten werden auf eine 0–100-Skala rekodiert, bevor Mittelwerte gebildet werden; die Zuordnung ist in beide Richtungen lesbar: 100 = „5", 75 = „4", 50 = „3", 25 = „2", 0 = „1" (likert5_entwicklung entsprechend: 100 = „5", 75 = „4", 25 = „3", 0 = „2"; Code 1 = „n.r."). „n.r." („Ist nicht relevant") wird als beantwortet gewertet (zählt für die Vollständigkeit), fließt aber nicht in den Score ein. Fehlende Werte werden nirgends ersetzt: Bei der Aggregation gehen nur vorhandene Antworten ein, die Gewichte werden anteilig auf 100 % hochgerechnet (s. Abschnitte 7 und 8).',
    ],
    table: {
      head: ['Skala', 'Antwortcode', 'Wert (0–100)'],
      rows: [
        ...Object.entries(LIKERT5_RECODE)
          .sort((a, b) => Number(b[0]) - Number(a[0]))
          .map(([k, v]) => ['Likert — likert5 (Standard)', `Code ${k}`, String(v)]),
        ...Object.entries(LIKERT5_ENTWICKLUNG_RECODE)
          .sort((a, b) => Number(b[0]) - Number(a[0]))
          .map(([k, v]) => ['Likert — likert5_entwicklung', `Code ${k}`, String(v)]),
      ],
    },
    bullets: [
      'Likert — likert5_entwicklung: Code 1 = „n.r." (kein Score-Wert); Code 3 („eher weniger") → 25 statt 50.',
      'Binär — binary: Ja → 100, Nein → 0.',
      'Prozent — Prozentangaben: Komma → Punkt, „%"-Suffix entfernt; Werte außerhalb 0–100 werden NICHT automatisch gelöscht, sondern als Plausibilitätsbefund (P2) markiert.',
      'Sonderfall Mitarbeitendenzahl (UNN_06): Text wird bereinigt (Punkte, „ca.", „ca", „Mitarbeiter"-Suffixe, Bereichsangaben „X–Y" → Mittelwert, „über X" → X+1); Größenklasse A ≤ 50, B 51–200, C > 200.',
      'Fehlende Werte (alle Fragetypen): keine Imputation — es werden nur vorhandene Antworten gemittelt, die Gewichte werden anteilig auf 100 % hochgerechnet (s. Abschnitte 7 und 8).',
      'Status: arbeitsvorschlag — die Regeln sind im Dashboard aktiv; das Schema je Fragetyp wird mit den Kolleginnen weiter verfeinert, Rückmeldungen sind ausdrücklich erwünscht.',
    ],
  });

  // --- 5. Aggregationsregeln --------------------------------------------------
  sections.push({
    id: 'aggregation-m1',
    title: '7. Aggregation Modul 1',
    paragraphs: [
      '„Aggregation" bedeutet schlicht: Aus vielen Einzelwerten wird schrittweise ein Wert gebildet. Bei Modul 1 geschieht das in zwei Stufen — erst werden die Antworten je Themenfeld gemittelt, dann die Themenfelder zum Score.',
    ],
    bullets: [
      'Je Gestaltungsfeld: Mittelwert der gültigen Items (n.r. ausgeschlossen, Nenner = Anzahl gültiger Items). Einfach gesagt: Der Score eines Themenfelds ist der Durchschnitt der dort beantworteten Fragen.',
      `Score A (primär): Mittelwert der ${GESTALTUNGSFELDER.length} Gestaltungsfeld-Mittel — NUR wenn ALLE ${GESTALTUNGSFELDER.length} Gestaltungsfelder mindestens ein gültiges Item haben (Anker-Regel). Fehlt ein GF, ist Score A null. Grund: Ein Innovationskultur-Score, bei dem ein ganzes Themenfeld fehlt, wäre ein unvollständiges Gesamtbild — deshalb wird er gar nicht erst berechnet.`,
      `Entscheidung 3 (bestätigt von Anne, 2026-12-02): Der Modul-1-Score ist ausdrücklich der Mittelwert der ${GESTALTUNGSFELDER.length} Gestaltungsfeld-Mittel, die alle gleich zählen — nicht der Mittelwert aller Fragen. Folge: Eine einzelne Frage in einem fragenreichen Feld zählt weniger als eine Frage in einem fragenarmen Feld.`,
      'Score B (explorativ): Mittelwert über alle gültigen Items (unabhängig von GF-Abdeckung) — nur zum Vergleich, nicht für das Ranking.',
      'Score C (explorativ): statistische Kennzahlen je Gestaltungsfeld — wie stark die Antworten streuen (Varianz), ob sie einseitig verteilt sind (Schiefe), wie stark jede einzelne Frage mit den übrigen Fragen des Feldes zusammenhängt (Item-Rest-Korrelation) und ob die Fragen eines Feldes insgesamt ein konsistentes Thema messen (Cronbachs Alpha, eine gängige Prüfgröße für Fragebögen). Diese Werte dienen ausschließlich der Methodenprüfung („Messen unsere Fragen zuverlässig?"), nicht dem Ranking.',
    ],
  });

  sections.push({
    id: 'aggregation-m2',
    title: '8. Aggregation Modul 2',
    paragraphs: [
      'Modul 2 vergleicht nicht absolute Werte, sondern Platzierungen: Jede Kennzahl wird innerhalb der eigenen Größenklasse in einen Perzentilrang übersetzt (0–100; ausführliche Erklärung s. Abschnitt 4). Das funktioniert wie ein Turnier pro Größenklasse: Ein kleinerer Betrieb mit 30 % Umsatzanteil aus Marktneuheiten kann in seiner Klasse vorn liegen, während ein Großunternehmen mit denselben 30 % in seiner Klasse im Mittelfeld bleibt.',
    ],
    bullets: [
      'Je Größenklasse werden für jeden der 9 Indikatoren Perzentilränge berechnet; der beste Wert erhält den höchsten Rang. Bei Gleichstand teilen sich Unternehmen den mittleren Platz (Midrank-Verfahren) — niemand wird durch zufällige Reihenfolge bevorzugt.',
      'Modul-2-Score = gewichtetes Mittel der Perzentilränge. Beispiel: Liegt ein Unternehmen beim Umsatzanteil Marktneuheiten auf Rang 80 (Gewicht 22 %) und bei allen übrigen Kennzahlen auf Rang 50, liegt der Score näher an 50 als an 80 — die Gewichte bestimmen, wie stark jede Kennzahl zieht (Gewichte und ihre Begründung s. Abschnitt 4).',
      'Fehlende Indikatoren werden ausgeschlossen; die Gewichte der vorhandenen Indikatoren werden anteilig hochgerechnet, bis sie wieder 100 % ergeben (coveredWeight). Beispiel: Fehlt der EBIT-Anteil Marktneuheiten, verteilt sich sein Gewicht auf die übrigen Kennzahlen — das Unternehmen wird für die fehlende Angabe nicht bestraft.',
      'Firmen ohne Größenklasse (Mitarbeitendenzahl fehlt/ungültig) erhalten keinen Modul-2-Score — es gäbe keine faire Vergleichsgruppe.',
      'Entscheidung 2 (bestätigt von Anne, 2026-12-02): Jede Kennzahl wird als relativer Rang innerhalb der diesjährigen Teilnehmergruppe auf eine Skala von 0 bis 100 gebracht — unabhängig von der Teilnehmerzahl. Kennzahlen, bei denen niedrigere Werte besser sind (z. B. Anteil unveränderter Produkte), werden invertiert, sodass 100 immer „gut" bedeutet. Folge: Die Werte sind innerhalb eines Jahrgangs aussagekräftig, aber nicht über Jahre hinweg vergleichbar — ein Wert von 90 bedeutet nicht „90 Prozent eines Ziels", sondern „weit vorn im Feld".',
      'Nur Anzeige, ohne Score-Einfluss: Das M2-Radar im PDF fasst die 9 Indikatoren zu 5 Kategorien zusammen (Marktneuheiten: WIR_01+WIR_02 · Innovative Verbesserungen: WIR_03+WIR_04 · Sortimentsneuheiten: WIR_05+WIR_06 · Unveränderte Produkte: WIR_07+WIR_08 · Patente: PATENTE). Kategorie-Wert = gewichteter Mittelwert der Indikator-Perzentile je Kategorie (Gewichte normiert auf die Kategorie-Summe; Gewichte und ihre Begründung s. Abschnitt 4).',
      'Nur Anzeige, ohne Score-Einfluss: Benchmarks (Ø Gesamtindex der Klasse als TOP-100-Proxy, Ø der 10 besten Firmen der Klasse als TOP-10-Ø je Modul) werden ausschließlich innerhalb der Größenklasse aus der bewerteten Menge berechnet und dienen im PDF/Bericht nur als Vergleichsgröße.',
    ],
  });

  sections.push({
    id: 'aggregation-index',
    title: '9. Gesamtindex und Rangbildung',
    paragraphs: [
      `Aktives Gesamtmodell: ${model.label} (M1 ${pct(model.weights.m1)} / M2 ${pct(model.weights.m2)} / M3 ${pct(model.weights.m3)}).`,
      'Gesamtindex = gewichtetes Mittel aus Modul 1, 2 und 3. Modul 1 (Score A) ist der Anker: Ohne Modul-1-Score wird KEIN Gesamtindex berechnet. Warum? Modul 1 ist das Kernstück der Befragung — es misst die Innovationskultur direkt und liegt für jedes bewertbare Unternehmen vollständig vor; ohne dieses Fundament wäre ein Gesamturteil nicht belastbar. Fehlen Modul 2 oder 3, wird deren Gewicht auf die vorhandenen Module umverteilt (Summe der genutzten Gewichte = 1).',
      'Modul 3 ist erst nach der KI-Auswertung befüllt: Vor dem LLM-Lauf wird der Gesamtindex allein aus Modul 1+2 gebildet — die beiden Gewichte werden anteilig hochgerechnet, sodass sie wieder 100 % ergeben (im Primärmodell rechnen sich 70 % und 20 % auf rund 78 % und 22 % um). Danach fließt der KI-Innovationsscore (×20) ein und das Ranking wird automatisch neu berechnet.',
      'Ränge werden ausschließlich innerhalb der Größenklasse vergeben (getrennte Wettbewerbe A/B/C), sortiert nach Gesamtindex (absteigend).',
    ],
    table: {
      head: ['Modell', 'M1', 'M2', 'M3', 'Status'],
      rows: WEIGHT_MODELS.map((m) => [
        m.label,
        pct(m.weights.m1),
        pct(m.weights.m2),
        pct(m.weights.m3),
        m.meta.status,
      ]),
    },
  });

  // --- 6. Nicht verwendete Variablen ----------------------------------------
  const unusedRows: string[][] = [
    ...CONTEXT_VARS.map((v) => [v, 'Kontextfrage', 'Nicht im M1-Score; nur für Berichte/Jury-Kontext.']),
    ...KANN_VARS.map((v) => [v, 'Kann-Feld', 'Kein Bonus im Primärmodell (Cut-off offen).']),
  ];
  sections.push({
    id: 'unused',
    title: '10. Nicht verwendete Variablen',
    paragraphs: [
      `Folgende Variablen gehen NICHT in die Scores ein: ${CONTEXT_VARS.length} Kontextfragen (bewusst außerhalb der ${M1_ITEMS.length} score-relevanten M1-Items) und ${KANN_VARS.length} Kann-Felder.`,
      'Zusätzlich können Spalten aus den CSV-Exporten unverändert bleiben, wenn sie keinem new_name im Mapping zugeordnet sind (z. B. System- und Metadaten von LimeSurvey). Diese werden vollständig ignoriert.',
      'Hinweis zur Zählweise: Dieses Logbuch zählt Variablen (Spalten im Datensatz), nicht Fragen. Eine Fragebogen-Frage kann mehrere Variablen erzeugen (z. B. Matrixfragen mit Teilitems) — die Variablenzahl kann daher von den im Bericht genannten Fragenzahlen abweichen.',
    ],
    table: {
      head: ['Variable', 'Kategorie', 'Behandlung'],
      rows: unusedRows,
    },
  });

  // --- 7. Plausibilitätsregeln ------------------------------------------------
  sections.push({
    id: 'plausibilitaet',
    title: '11. Plausibilitätsregeln (nur Review-Hinweise, kein Ausschluss)',
    paragraphs: [
      'Plausibilitätsbefunde sind KEIN Ausschlusskriterium (§7.6). Sie werden als Review-Hinweise mit Schweregrad geführt und müssen manuell geprüft und entschieden werden (Status: offen/bestätigt/korrigiert).',
    ],
    table: {
      head: ['Regel', 'Beschreibung'],
      rows: PLAUSIBILITY_RULES.map((r) => [r.id, r.label]),
    },
    bullets: [
      'P1: Umsatz- und EBIT-Anteile müssen je Block 100 % ergeben (± 1 % Toleranz).',
      'P2: Negative oder > 100 %-Werte werden markiert, NICHT gelöscht.',
      'P2 erfüllt Entscheidung 4a (Anne, 2026-12-02): Unrealistische Werte werden bewusst nur markiert, nicht gekappt — die Rohdaten bleiben unverändert, die Entscheidung liegt im manuellen Review.',
      'P3: Einführungsjahr der Top-Innovation (STR_22) darf max. 1 Jahr in der Zukunft liegen.',
      'P4: Modulübergreifend: M3 = 100 bei Umsatzanteil Marktneuheiten < 5 % ist inkonsistent.',
      'P5: Fehlende Werte — fünf Zustände (valid, not_applicable, actual_zero, missing, invalid), keine Imputation.',
      'P6: Auffällige Ausreißer je Größenklasse werden über zwei statistische Faustregeln markiert (IQR = Abstand zwischen unterem und oberem Viertel der Werte; MAD = mittlere Entfernung aller Werte vom Median) — nur Hinweis, kein Ausschluss.',
    ],
  });

  // --- 8. Status- und Robustheitsregeln ---------------------------------------
  sections.push({
    id: 'status',
    title: '12. Status-Zuordnung und Robustheit',
    bullets: [
      `data_incomplete: Vollständigkeit < ${pct(config.completenessThreshold)} der M1-Items (aktuell: alle ${M1_ITEMS.length} Items gültig) — oder Test-Datensatz oder Dublette oder nicht abgeschickt (kein Absende-Datum).`,
      'review_required: Mitarbeitendenzahl fehlt/ungültig (keine Größenklasse) oder Bereinigung der Mitarbeitendenzahl hat stattgefunden.',
      'eligible: alle Kriterien erfüllt.',
      `Robustheit: Wie stabil ist ein Rang, wenn man die Gewichte leicht ändert? Dafür wird der Datensatz mit allen Gewichtungsmodellen (Primärmodell, S1, S2) durchgerechnet und die größte Platzdifferenz je Unternehmen verglichen. Verschiebt sich ein Unternehmen um höchstens ${config.robustness.robustMaxPlaces} Plätze, gilt es als „robust"; bis ${config.robustness.watchMaxPlaces} Plätze als „beobachten", darüber als „sensitiv" (das Ergebnis hängt dann stark von der Gewichtsfrage ab).`,
    ],
  });

  // --- 9. Offene Entscheidungen -------------------------------------------------
  sections.push({
    id: 'offen',
    title: '13. Offene Entscheidungen und Arbeitsvorschläge',
    paragraphs: [
      'So lesen Sie die Statusspalte: „offen" = noch nicht entschieden, das Dashboard rechnet ohne diesen Effekt oder mit einem Platzhalter. „arbeitsvorschlag" = es gilt ein Vorschlag aus der Projektspezifikation, der fachlich noch bestätigt oder geändert werden kann. „umgesetzt" = Entscheidung ist getroffen und im Code aktiv.',
    ],
    table: {
      head: ['Parameter', 'Aktueller Wert', 'Status', 'Anmerkung'],
      rows: [
        ['Aktives Gesamtmodell', model.label, model.meta.status, model.meta.note],
        ['minimum_total_score', config.minimumTotalScore === null ? 'offen' : String(config.minimumTotalScore), MINIMUM_REQUIREMENTS.minimumScoreMeta.status, MINIMUM_REQUIREMENTS.minimumScoreMeta.note],
        ['completeness_threshold', pct(config.completenessThreshold), MINIMUM_REQUIREMENTS.completenessMeta.status, MINIMUM_REQUIREMENTS.completenessMeta.note],
        ['kann_feld_bonus_cutoff', config.kannFeldCutoff === null ? 'offen' : String(config.kannFeldCutoff), KANN_FELD.meta.status, KANN_FELD.meta.note],
        ['robustheitsschwellen', `robust ≤ ${config.robustness.robustMaxPlaces}, beobachten ≤ ${config.robustness.watchMaxPlaces}`, config.robustness.meta.status, config.robustness.meta.note],
        ['M3-Score-Basis', 'KI-Innovationsscore (LLM-Jury, ×20 → 0–100)', 'umgesetzt', 'Modul 3 wird aus der KI-Bewertung der „Wirkung der Innovation" befüllt; vor dem LLM-Lauf bleibt es leer (Gewichts-Umverteilung über M1+M2).'],
        ['Patente-Gewicht (Modul 2)', '5 %', 'umgesetzt', 'Entscheidung 1a (Anne, 2026-12-02): Patente bleiben bei 5 %; Aussagekraft branchenabhängig, Aggregation Ø 2023–2025.'],
      ],
    },
  });

  // --- 9b. Sonderpreisvergabe Zukunftsagenda -----------------------------------
  sections.push({
    id: 'sonderpreise',
    title: '13b. Sonderpreisvergabe — Zukunftsagenda',
    paragraphs: [
      'Die Zukunftsagenda fließt NICHT in die Gesamtbewertung ein (final_score = KI-Innovationsscore). Stattdessen stiftet sie zwei Sonderpreise je Feld der sieben TOP100-Zukunftsagenden:',
      '(A) Innovationsstärkstes Unternehmen im Feld: höchster KI-Innovationsscore (1–5) unter allen bewerteten Unternehmen, deren PRIMÄRE Zukunftsagenda dieses Feld ist.',
      '(B) Stärkster einzelner Innovationsbeitrag im Feld: höchster Zukunftsagenda-Score (1–5) — d. h. der belegbar stärkste Beitrag der Innovation zu genau diesem Thema.',
    ],
    bullets: [
      'Datenbasis: KI-Jury-Auswertung (Reiter Gesamtergebnis); nur Fälle mit abgeschlossener KI-Bewertung (Innovationsscore ≠ null) und zugeordneter primärer Zukunftsagenda. Die KI-Auswertung umfasst ausschließlich abgeschickte Fragebögen echter Unternehmen (keine Test-Datensätze, keine Entwürfe ohne Absende-Datum) — siehe Abschnitt 5.',
      'Zuordnung: Die KI-Jury ordnet jeden Fall einer primären Agenda (1–7) und optional bis zu zwei sekundären Agenden zu. Für die Sonderpreise zählt ausschließlich die primäre Agenda.',
      'Ausgabe: Gesamtmatrix (7 Felder × Gewinner A/B + Fallzahl) sowie je Feld eine Top-5-Tabelle für Preis A (nach Innovationsscore) und Preis B (nach Zukunftsagenda-Score) — siehe Reiter Gesamtergebnis, Abschnitt „Sonderpreise Zukunftsagenda".',
      'Sortierung bei Gleichstand (Preis A): Innovationsscore absteigend, dann Zukunftsagenda-Score absteigend, dann Firmenname aufsteigend. (Preis B): Zukunftsagenda-Score absteigend, dann Innovationsscore absteigend, dann Firmenname aufsteigend.',
      'Die sieben Felder: 1 Klimaneutralität und Klimaanpassung · 2 Kreislaufwirtschaft und Ressourcensicherung · 3 Gesundheit und Lebensqualität · 4 Zukunftsfähige Arbeit und Fachkräftesicherung · 5 Digitale Souveränität, Sicherheit und verantwortungsvolle KI · 6 Resiliente Versorgung und Infrastrukturen · 7 Teilhabe und gesellschaftlicher Zusammenhalt.',
    ],
  });

  // --- 10. Änderungsprotokoll ---------------------------------------------------
  const changeRows = config.changes.length
    ? config.changes
        .slice()
        .reverse()
        .map((c) => [new Date(c.timestamp).toLocaleString('de-DE'), c.user, c.parameter, `${c.oldValue} → ${c.newValue}`, c.reason])
    : [['—', '—', '—', '—', 'Noch keine Änderungen protokolliert.']];
  sections.push({
    id: 'aenderungen',
    title: '14. Änderungsprotokoll der Konfiguration',
    table: {
      head: ['Zeitstempel', 'Nutzer', 'Parameter', 'Änderung', 'Begründung'],
      rows: changeRows,
    },
  });

  // --- 11. Konkrete Auswertung (falls geladen) ----------------------------------
  if (result) {
    const n = result.companies.length;
    const nRanked = result.ranked.length;
    const nM1 = result.ranked.filter((c) => c.m1?.scoreA != null).length;
    const nM2 = result.ranked.filter((c) => c.m2?.score != null).length;
    const nM3 = result.ranked.filter((c) => c.m3?.provisionalScore != null).length;
    const nTotal = result.ranked.filter(
      (c) => c.indices.find((i) => i.modelKey === model.key)?.total != null
    ).length;
    const nFindings = result.findings.length;
    sections.push({
      id: 'auswertung',
      title: '15. Konkrete Auswertung (aktuell geladener Datensatz)',
      paragraphs: [
        `Berechnet am ${new Date(result.computedAt).toLocaleString('de-DE')} mit Konfigurationsversion ${result.config.version}.`,
        `${n} Firmen ingesamt, davon ${nRanked} in der Bewertung (Rangbasis). Modul-1-Score (Anker): ${nM1} Firmen. Modul-2-Score: ${nM2}. Modul-3-Score (KI-Innovationsscore): ${nM3}. Gesamtindex (${model.label}): ${nTotal} Firmen.`,
        `${nFindings} offene Plausibilitätsbefunde (Review-Hinweise, kein Ausschluss).`,
      ],
    });
  }

  return {
    title: 'Algorithmus-Logbuch — TOP 100 Partner-Auswertung',
    generatedAt: generatedAt.toISOString(),
    configVersion: config.version,
    sections,
  };
}

// ---------------------------------------------------------------------------
// HTML-Export (druckbar / als PDF speicherbar über Browser-Druck)
// ---------------------------------------------------------------------------

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function logbookToHtml(logbook: Logbook): string {
  const parts: string[] = [];
  parts.push('<!DOCTYPE html>');
  parts.push('<html lang="de">');
  parts.push('<head>');
  parts.push('<meta charset="UTF-8">');
  parts.push('<title>Algorithmus-Logbuch — TOP 100 Partner-Auswertung</title>');
  parts.push('<style>');
  parts.push(`
    @page { size: A4; margin: 22mm 18mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Source Sans 3', 'Segoe UI', Arial, sans-serif; color: #1a1a1a; line-height: 1.55; margin: 0; }
    .cover { border-bottom: 3px solid #c9a227; padding-bottom: 18px; margin-bottom: 26px; }
    .kicker { font-size: 11px; letter-spacing: 2.2px; text-transform: uppercase; color: #c9a227; font-weight: 700; margin: 0 0 8px; }
    h1 { font-family: 'Source Serif 4', Georgia, serif; font-size: 26px; margin: 0 0 6px; }
    .meta { font-size: 12px; color: #666; }
    h2 { font-family: 'Source Serif 4', Georgia, serif; font-size: 17px; margin: 30px 0 10px; padding-top: 10px; border-top: 1px solid #e4e0d8; }
    h2:first-of-type { border-top: none; }
    p { margin: 0 0 10px; font-size: 13px; }
    ul { margin: 0 0 12px; padding-left: 20px; }
    li { font-size: 13px; margin-bottom: 5px; }
    table { border-collapse: collapse; width: 100%; margin: 10px 0 16px; font-size: 12px; }
    th { background: #1a1a1a; color: #fff; text-align: left; padding: 7px 9px; font-weight: 600; }
    td { border-bottom: 1px solid #e4e0d8; padding: 6px 9px; vertical-align: top; }
    tr:nth-child(even) td { background: #faf9f6; }
    .footer-note { margin-top: 30px; padding-top: 12px; border-top: 1px solid #e4e0d8; font-size: 11px; color: #888; }
    @media print { h2 { break-after: avoid; } table { break-inside: auto; } tr { break-inside: avoid; } }
  `);
  parts.push('</style>');
  parts.push('</head>');
  parts.push('<body>');
  parts.push('<div class="cover">');
  parts.push('<p class="kicker">Fraunhofer IAO · TOP 100 Partner-Auswertung</p>');
  parts.push(`<h1>${esc(logbook.title)}</h1>`);
  parts.push(
    `<p class="meta">Erstellt am ${new Date(logbook.generatedAt).toLocaleString('de-DE')} · Konfigurationsversion ${logbook.configVersion}</p>`
  );
  parts.push('</div>');

  for (const section of logbook.sections) {
    parts.push(`<h2>${esc(section.title)}</h2>`);
    for (const p of section.paragraphs ?? []) parts.push(`<p>${esc(p)}</p>`);
    if (section.bullets?.length) {
      parts.push('<ul>');
      for (const b of section.bullets) parts.push(`<li>${esc(b)}</li>`);
      parts.push('</ul>');
    }
    if (section.table) {
      parts.push('<table>');
      parts.push('<thead><tr>');
      for (const h of section.table.head) parts.push(`<th>${esc(h)}</th>`);
      parts.push('</tr></thead>');
      parts.push('<tbody>');
      for (const row of section.table.rows) {
        parts.push('<tr>');
        for (const cell of row) parts.push(`<td>${esc(cell)}</td>`);
        parts.push('</tr>');
      }
      parts.push('</tbody>');
      parts.push('</table>');
    }
  }

  parts.push(
    '<p class="footer-note">Dieses Logbuch wurde automatisch aus der Scoring-Konfiguration erzeugt. Es dokumentiert den Stand der implementierten Regeln; fachliche Anpassungen erfolgen über die Konfiguration (Versionierung mit Zeitstempel, Nutzer und Begründung).</p>'
  );
  parts.push('</body>');
  parts.push('</html>');
  return parts.join('\n');
}

/** Löst den Download des Logbuchs als druckbare HTML-Datei aus. */
export function downloadLogbook(logbook: Logbook): void {
  const html = logbookToHtml(logbook);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `Algorithmus-Logbuch_${stamp}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
