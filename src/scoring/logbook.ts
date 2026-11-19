// ---------------------------------------------------------------------------
// Algorithmus-Logbuch (§9F): vollständige, prüfbare Dokumentation der
// Score-Berechnung. Wird auf Knopfdruck aus der Konfiguration erzeugt.
// ---------------------------------------------------------------------------

import {
  GESTALTUNGSFELDER,
  M1_ITEMS,
  M3_SCORE_BASIS,
  M3_CONTEXT_VARS,
  CONTEXT_VARS,
  KANN_VARS,
  TEST_DATASET_PATTERNS,
  STR_21_RECODE,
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

function recodeTable(rec: Record<string, number>): string[][] {
  return Object.entries(rec)
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([k, v]) => [`Antwortcode ${k}`, `${v}`]);
}

/** Erzeugt das Algorithmus-Logbuch aus der aktuellen Konfiguration. */
export function buildLogbook(config: ScoringConfig, result: ScoringResult | null): Logbook {
  const model = activeWeightModel(config);
  const sections: LogbookSection[] = [];
  const generatedAt = new Date();

  // --- 1. Zweck und Datenbasis ---------------------------------------------
  sections.push({
    id: 'zweck',
    title: '1. Zweck dieses Logbuchs',
    paragraphs: [
      'Dieses Logbuch dokumentiert vollständig und prüfbar, welche Variablen in die Berechnung der Modul-Scores und des Gesamtindex eingeflossen sind, wie sie rekodiert und aggregiert wurden, welche Variablen nicht verwendet wurden und welche Regelungen dabei gegolten haben.',
      'Ziel: Kolleginnen und Kollegen können nachvollziehen, ob die Berechnung in ihrem Sinne passiert, und erkennen, welche Parameter noch fachlich festzulegen oder anzupassen sind (Status „offen" oder „arbeitsvorschlag").',
    ],
  });

  const quality = result?.quality;
  sections.push({
    id: 'datenbasis',
    title: '2. Datenbasis',
    paragraphs: [
      'Datengrundlage sind die LimeSurvey-Exporte der Partner-Befragung. Es können mehrere CSV-Dateien gleichzeitig hochgeladen werden (alte und neue Fragebogenversion); sie werden per „UNION ALL BY NAME" zusammengeführt. Spalten, die nur in einer Version existieren, sind in der anderen NULL. Beide Formate werden über das Variablen-Mapping (normalizeKey + Substring-Fallbacks) auf dieselben new_name-Schlüssel abgebildet, sodass die Berechnung nach dem Zusammenführen unverändert funktioniert.',
      quality
        ? `Aktuelle Berechnung: ${quality.totalRows} Zeilen ingesamt, davon ${quality.testRows} Test-Datensätze, ${quality.duplicates} Dubletten, ${quality.incomplete} unvollständige und ${quality.complete} vollständige Fragebögen.`
        : 'Keine Berechnung geladen — dieses Logbuch beschreibt die Regelbasis (Konstanten), nicht eine konkrete Auswertung.',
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
      `Modul 1 umfasst ${M1_ITEMS.length} Items auf ${GESTALTUNGSFELDER.length} Gestaltungsfeldern. Alle Items sind score-relevant und gehen in den Modul-1-Score ein.`,
      'Skalentypen: likert5 (Standard: 5 = „in sehr hohem Maße" … 1 = „gar nicht"), likert5_entwicklung (Entwicklungsprozess: abweichende Rekodierung, s. Abschnitt 6), binary (Ja/Nein).',
    ],
    table: {
      head: ['Gestaltungsfeld', 'Anzahl Items', 'Variablen (new_name)'],
      rows: m1Rows,
    },
  });

  sections.push({
    id: 'm2-variablen',
    title: '4. Modul 2 — verwendete Variablen (Wirkungsindikatoren)',
    paragraphs: [
      'Modul 2 verwendet Prozentangaben zu Umsatz-/EBIT-Anteilen sowie Patentzahlen. Die Indikatoren werden je Größenklasse (A ≤ 50, B 51–200, C > 200 Mitarbeitende) in Perzentilränge umgerechnet (Midrank-Verfahren); fehlende Indikatoren werden ausgeschlossen, die Gewichte der verbleibenden Indikatoren werden normiert (coveredWeight).',
      'Inverse Indikatoren (Anteil unveränderter Produkte): niedriger Rohwert = besserer Perzentilrang.',
      'Patente: Durchschnitt der verfügbaren Jahreswerte 2023–2025 (WIR_14_2023, WIR_15_2024, WIR_16_2025); Fallback WIR_13 („A2"/„Nein" → 0 Patente).',
    ],
    table: {
      head: ['Indikator', 'Variable(n)', 'Art', 'Richtung', 'Gewicht (aktiv)'],
      rows: M2_INDICATORS.map((ind) => {
        const vars = ind.key === 'PATENTE'
          ? 'WIR_14_2023, WIR_15_2024, WIR_16_2025 (Ø), Fallback WIR_13'
          : ind.key;
        const kind = ind.key === 'PATENTE' ? 'Anzahl (Ø 2023–2025)' : 'Prozent (0–100)';
        return [ind.label, vars, kind, ind.inverse ? 'invers' : 'direkt', pct(ind.weight)];
      }),
    },
  });

  sections.push({
    id: 'm3-variablen',
    title: '5. Modul 3 — verwendete Variablen (provisorisch)',
    paragraphs: [
      `Modul 3 basiert auf einer einzigen Score-Variable: ${M3_SCORE_BASIS} („sichtbar gewordene Wirkung der Top-Innovation", 5 Wirkungsstufen). Der Score ist ausdrücklich provisorisch.`,
      `Kontextvariablen (nicht im Score, nur für Berichte/Jury): ${M3_CONTEXT_VARS.join(', ')}.`,
    ],
    table: {
      head: ['Antwort STR_21', 'Rekodierter Wert (0–100)'],
      rows: recodeTable(STR_21_RECODE),
    },
  });

  // --- 4. Rekodierungsregeln --------------------------------------------------
  sections.push({
    id: 'rekodierung',
    title: '6. Rekodierungsregeln',
    paragraphs: [
      'Alle Likert-Antworten werden auf eine 0–100-Skala rekodiert, bevor Mittelwerte gebildet werden. „n.r." („Ist nicht relevant") wird als beantwortet gewertet (zählt für die Vollständigkeit), fließt aber nicht in den Score ein.',
    ],
    table: {
      head: ['Skala', 'Antwortcode', 'Wert (0–100)'],
      rows: [
        ...Object.entries(LIKERT5_RECODE)
          .sort((a, b) => Number(b[0]) - Number(a[0]))
          .map(([k, v]) => ['likert5 (Standard)', `Code ${k}`, String(v)]),
        ...Object.entries(LIKERT5_ENTWICKLUNG_RECODE)
          .sort((a, b) => Number(b[0]) - Number(a[0]))
          .map(([k, v]) => ['likert5_entwicklung', `Code ${k}`, String(v)]),
      ],
    },
    bullets: [
      'likert5_entwicklung: Code 1 = „n.r." (kein Score-Wert); Code 3 („eher weniger") → 25 statt 50.',
      'binary: Ja → 100, Nein → 0.',
      'Mitarbeitendenzahl (UNN_06): Text wird bereinigt (Punkte, „ca.", „ca", „Mitarbeiter"-Suffixe, Bereichsangaben „X–Y" → Mittelwert, „über X" → X+1); Größenklasse A ≤ 50, B 51–200, C > 200.',
      'Prozentangaben: Komma → Punkt, „%"-Suffix entfernt; Werte außerhalb 0–100 werden NICHT automatisch gelöscht, sondern als Plausibilitätsbefund (P2) markiert.',
    ],
  });

  // --- 5. Aggregationsregeln --------------------------------------------------
  sections.push({
    id: 'aggregation-m1',
    title: '7. Aggregation Modul 1',
    bullets: [
      'Je Gestaltungsfeld: Mittelwert der gültigen Items (n.r. ausgeschlossen, Nenner = Anzahl gültiger Items).',
      `Score A (primär): Mittelwert der ${GESTALTUNGSFELDER.length} Gestaltungsfeld-Mittel — NUR wenn ALLE ${GESTALTUNGSFELDER.length} Gestaltungsfelder mindestens ein gültiges Item haben (Anker-Regel). Fehlt ein GF, ist Score A null.`,
      'Score B (explorativ): Mittelwert über alle gültigen Items (unabhängig von GF-Abdeckung).',
      'Score C (explorativ): Varianz, Schiefe, Item-Rest-Korrelationen, Cronbachs Alpha je GF — dient der Methodenprüfung, nicht dem Ranking.',
    ],
  });

  sections.push({
    id: 'aggregation-m2',
    title: '8. Aggregation Modul 2',
    bullets: [
      'Je Größenklasse werden für jeden der 9 Indikatoren Perzentilränge (Midrank) berechnet; der beste Wert erhält den höchsten Rang.',
      'Modul-2-Score = gewichtetes Mittel der Perzentilränge (Gewichte s. Abschnitt 4).',
      'Fehlende Indikatoren werden ausgeschlossen; die Gewichte der vorhandenen Indikatoren werden auf Summe 1 normiert (coveredWeight).',
      'Firmen ohne Größenklasse (Mitarbeitendenzahl fehlt/ungültig) erhalten keinen Modul-2-Score.',
      'Nur Anzeige, ohne Score-Einfluss: Das M2-Radar im PDF fasst die 9 Indikatoren zu 5 Kategorien zusammen (Marktneuheiten: WIR_01+WIR_02 · Innovative Verbesserungen: WIR_03+WIR_04 · Sortimentsneuheiten: WIR_05+WIR_06 · Unveränderte Produkte: WIR_07+WIR_08 · Patente: PATENTE). Kategorie-Wert = gewichteter Mittelwert der Indikator-Perzentile je Kategorie (Gewichte normiert auf die Kategorie-Summe).',
      'Nur Anzeige, ohne Score-Einfluss: Benchmarks (Ø Gesamtindex der Klasse als TOP-100-Proxy, Ø der 10 besten Firmen der Klasse als TOP-10-Ø je Modul) werden ausschließlich innerhalb der Größenklasse aus der bewerteten Menge berechnet und dienen im PDF/Bericht nur als Vergleichsgröße.',
    ],
  });

  sections.push({
    id: 'aggregation-index',
    title: '9. Gesamtindex und Rangbildung',
    paragraphs: [
      `Aktives Gesamtmodell: ${model.label} (M1 ${pct(model.weights.m1)} / M2 ${pct(model.weights.m2)} / M3 ${pct(model.weights.m3)}).`,
      'Gesamtindex = gewichtetes Mittel aus Modul 1, 2 und 3. Modul 1 (Score A) ist der Anker: Ohne Modul-1-Score wird KEIN Gesamtindex berechnet. Fehlen Modul 2 oder 3, wird deren Gewicht auf die vorhandenen Module umverteilt.',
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
      `Folgende Variablen gehen NICHT in die Scores ein: ${CONTEXT_VARS.length} Kontextfragen (bewusst außerhalb der 66 M1-Items) und ${KANN_VARS.length} Kann-Felder.`,
      'Zusätzlich können Spalten aus den CSV-Exporten unverändert bleiben, wenn sie keinem new_name im Mapping zugeordnet sind (z. B. System- und Metadaten von LimeSurvey). Diese werden vollständig ignoriert.',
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
      'P3: Einführungsjahr der Top-Innovation (STR_22) darf max. 1 Jahr in der Zukunft liegen.',
      'P4: Modulübergreifend: M3 = 100 bei Umsatzanteil Marktneuheiten < 5 % ist inkonsistent.',
      'P5: Fehlende Werte — fünf Zustände (valid, not_applicable, actual_zero, missing, invalid), keine Imputation.',
      'P6: Ausreißer je Größenklasse via IQR und MAD — nur Hinweis, kein Ausschluss.',
    ],
  });

  // --- 8. Status- und Robustheitsregeln ---------------------------------------
  sections.push({
    id: 'status',
    title: '12. Status-Zuordnung und Robustheit',
    bullets: [
      `data_incomplete: Vollständigkeit < ${pct(config.completenessThreshold)} der M1-Items (aktuell: alle ${M1_ITEMS.length} Items gültig) — oder Test-Datensatz oder Dublette.`,
      'review_required: Mitarbeitendenzahl fehlt/ungültig (keine Größenklasse) oder Bereinigung der Mitarbeitendenzahl hat stattgefunden.',
      'eligible: alle Kriterien erfüllt.',
      `Robustheit: maximale Rangdifferenz über alle Gewichtungsmodelle. robust ≤ ${config.robustness.robustMaxPlaces} Plätze, beobachten ≤ ${config.robustness.watchMaxPlaces}, sonst sensitiv.`,
    ],
  });

  // --- 9. Offene Entscheidungen -------------------------------------------------
  sections.push({
    id: 'offen',
    title: '13. Offene Entscheidungen und Arbeitsvorschläge',
    table: {
      head: ['Parameter', 'Aktueller Wert', 'Status', 'Anmerkung'],
      rows: [
        ['Aktives Gesamtmodell', model.label, model.meta.status, model.meta.note],
        ['minimum_total_score', config.minimumTotalScore === null ? 'offen' : String(config.minimumTotalScore), MINIMUM_REQUIREMENTS.minimumScoreMeta.status, MINIMUM_REQUIREMENTS.minimumScoreMeta.note],
        ['completeness_threshold', pct(config.completenessThreshold), MINIMUM_REQUIREMENTS.completenessMeta.status, MINIMUM_REQUIREMENTS.completenessMeta.note],
        ['kann_feld_bonus_cutoff', config.kannFeldCutoff === null ? 'offen' : String(config.kannFeldCutoff), KANN_FELD.meta.status, KANN_FELD.meta.note],
        ['robustheitsschwellen', `robust ≤ ${config.robustness.robustMaxPlaces}, beobachten ≤ ${config.robustness.watchMaxPlaces}`, config.robustness.meta.status, config.robustness.meta.note],
        ['M3-Score-Basis', `${M3_SCORE_BASIS} (provisorisch)`, 'arbeitsvorschlag', 'Ein-Item-Basis; endgültige M3-Konzeption offen.'],
      ],
    },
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
        `${n} Firmen ingesamt, davon ${nRanked} in der Bewertung (Rangbasis). Modul-1-Score (Anker): ${nM1} Firmen. Modul-2-Score: ${nM2}. Modul-3-Score (provisorisch): ${nM3}. Gesamtindex (${model.label}): ${nTotal} Firmen.`,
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
