/**
 * Item-Tabelle / maschinenlesbares Datenwörterbuch (§13 Punkt 2).
 *
 * Bildet die LimeSurvey-Struktur auf die Bewertungslogik ab:
 *  - 66 M1-Items mit Gestaltungsfeld-Zuordnung (Nutzer-Entscheidung 1)
 *  - 9 M2-Indikatoren (WIR_01–08 + Patent-Durchschnitt)
 *  - M3-Basis STR_21 (+ Kontext STR_17–22)
 *  - Kontextfragen (NICHT in M1, §4)
 *  - Kann-Felder (§5: kein Bonus im Primärmodell)
 *
 * Pflichtstatus (LimeSurvey) und Score-Relevanz sind getrennt ausgewiesen (§4).
 */

// ---------------------------------------------------------------------------
// Grundtypen
// ---------------------------------------------------------------------------

export type SizeClass = 'A' | 'B' | 'C';

/** Skalentyp eines M1-Items. */
export type M1Scale =
  | 'likert5'          // 5=voll … 1=gar nicht (Standard-Rekodierung)
  | 'likert5_entwicklung' // entwicklungsprozess: 3=„eher weniger"→25, 1=n.r.
  | 'binary';          // Ja/Nein

/** Antwortzustand eines Items (§7.5: fünf Zustände, keine Imputation). */
export type AnswerState =
  | { kind: 'valid'; raw: string; value: number }      // gültig, rekodiert
  | { kind: 'not_applicable'; raw: string }           // „Ist nicht relevant"
  | { kind: 'actual_zero'; raw: string }              // tatsächlicher Nullwert
  | { kind: 'missing'; raw: string | null }           // fehlend (leer/keine Antwort)
  | { kind: 'invalid'; raw: string };                 // unlesbar/inkonsistent

/** Die 8 Gestaltungsfelder (§4). */
export type Gestaltungsfeld =
  | 'kunden_markt'
  | 'strategie'
  | 'planung'
  | 'organisation'
  | 'kompetenz'
  | 'technologie'
  | 'kultur'
  | 'open_innovation';

export const GESTALTUNGSFELDER: { key: Gestaltungsfeld; label: string }[] = [
  { key: 'kunden_markt', label: 'Kunden & Markt' },
  { key: 'strategie', label: 'Strategie' },
  { key: 'planung', label: 'Planung' },
  { key: 'organisation', label: 'Organisation' },
  { key: 'kompetenz', label: 'Kompetenz' },
  { key: 'technologie', label: 'Technologie' },
  { key: 'kultur', label: 'Kultur & Arbeitsweise' },
  { key: 'open_innovation', label: 'Open Innovation' },
];

// ---------------------------------------------------------------------------
// M1-Items (66, Nutzer-Entscheidung 1)
// ---------------------------------------------------------------------------

export interface M1Item {
  /** new_name im Variablen-Mapping */
  newName: string;
  gf: Gestaltungsfeld;
  scale: M1Scale;
  /** Pflichtfrage in LimeSurvey (getrennt von Score-Relevanz, §4) */
  mandatory: boolean;
  /** true = Item geht in den GF-/Gesamt-Score ein */
  scoreRelevant: boolean;
  label: string;
}

/** 66 M1-Items je Gestaltungsfeld (Nutzer-Entscheidung 1). */
export const M1_ITEMS: M1Item[] = [
  // --- kunden_markt (6) ---
  { newName: 'KMW_01', gf: 'kunden_markt', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Kundensignale systematisch erfassen' },
  { newName: 'KMW_02', gf: 'kunden_markt', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Kundenbedürfnisse in Entwicklung einfließen lassen' },
  { newName: 'KMW_03', gf: 'kunden_markt', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Marktbeobachtung' },
  { newName: 'KMW_04', gf: 'kunden_markt', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Wettbewerbsbeobachtung' },
  { newName: 'KMW_05', gf: 'kunden_markt', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Kundennähe' },
  { newName: 'KMW_06', gf: 'kunden_markt', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Markterschließung' },

  // --- strategie (11) ---
  { newName: 'STR_01', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Innovation als strategischer Kern' },
  { newName: 'STR_02', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Langfristige Innovationsziele' },
  { newName: 'STR_03', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Ressourcensicherung' },
  { newName: 'STR_04', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Strategische Priorisierung' },
  { newName: 'STR_05_UNS', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Unsicherheit einkalkulieren' },
  { newName: 'STR_06', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Geschäftsmodell-Entwicklung' },
  { newName: 'STR_07', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Zielkonflikte ausräumen' },
  { newName: 'STR_08', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Innovationsfreiräume' },
  { newName: 'STR_09', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Risikobereitschaft' },
  { newName: 'STR_10', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Scheitern als Lernquelle' },
  { newName: 'STR_11', gf: 'strategie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Strategiekommunikation' },

  // --- planung (8) ---
  { newName: 'PLA_01', gf: 'planung', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Innovationsplanung' },
  { newName: 'PLA_02', gf: 'planung', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Meilensteine' },
  { newName: 'PLA_03', gf: 'planung', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Ressourcenplanung' },
  { newName: 'PLA_04', gf: 'planung', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Kapazitätspuffer' },
  { newName: 'PLA_05', gf: 'planung', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Priorisierung von Projekten' },
  { newName: 'PLA_06', gf: 'planung', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Planungsanpassung' },
  { newName: 'PLA_07', gf: 'planung', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Erfolgskontrolle' },
  { newName: 'PLA_08', gf: 'planung', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Verbindlichkeit der Planung' },

  // --- organisation (9) ---
  { newName: 'ORG_01', gf: 'organisation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Strukturen für Innovation' },
  { newName: 'ORG_02', gf: 'organisation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Eigenverantwortung' },
  { newName: 'ORG_03', gf: 'organisation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Entscheidungswege' },
  { newName: 'ORG_04', gf: 'organisation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Ressourcenverfügbarkeit' },
  { newName: 'ORG_05', gf: 'organisation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Budgetverantwortung' },
  { newName: 'ORG_06', gf: 'organisation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Anreizsysteme' },
  { newName: 'ORG_07', gf: 'organisation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Fehlerkultur' },
  { newName: 'ORG_08', gf: 'organisation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Zusammenarbeit über Abteilungen' },
  { newName: 'ORG_09', gf: 'organisation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Innovationstreiber im Unternehmen' },

  // --- kompetenz (6) ---
  { newName: 'KOM_01_WIR', gf: 'kompetenz', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Wirtschaftskompetenz' },
  { newName: 'KOM_02_DIE', gf: 'kompetenz', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Dienstleistungskompetenz' },
  { newName: 'KOM_03_DIE', gf: 'kompetenz', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Prozesskompetenz' },
  { newName: 'KOM_04_WIR', gf: 'kompetenz', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Technologiekompetenz' },
  { newName: 'KOM_05_DIE', gf: 'kompetenz', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Netzwerkkompetenz' },
  { newName: 'KOM_06_DIE', gf: 'kompetenz', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Umsetzungskompetenz' },

  // --- technologie (5) ---
  { newName: 'TEC_01', gf: 'technologie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Technologiebeobachtung' },
  { newName: 'TEC_02', gf: 'technologie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Technologiefrüherkennung' },
  { newName: 'TEC_03', gf: 'technologie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Technologiebewertung' },
  { newName: 'TEC_04', gf: 'technologie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Technologie-Infrastruktur' },
  { newName: 'TEC_05', gf: 'technologie', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'IT-Unterstützung' },

  // --- kultur (12) ---
  { newName: 'TEC_16', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Ideenmanagement' },
  { newName: 'TEC_17', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Ideenumsetzung' },
  { newName: 'TEC_18_DIE', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Kreativitätstechniken' },
  { newName: 'TEC_19_INN', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Innovationsmethoden' },
  { newName: 'TEC_20_BEI', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Beitragskultur' },
  { newName: 'TEC_21', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Wissensverfügbarkeit' },
  { newName: 'TEC_22', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Wissensaustausch' },
  { newName: 'TEC_23', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Lernkultur' },
  { newName: 'TEC_24', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Veränderungsbereitschaft' },
  { newName: 'TEC_25', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Motivation' },
  { newName: 'TEC_26', gf: 'kultur', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Fehlertoleranz' },
  { newName: 'TEC_27', gf: 'kultur', scale: 'likert5', mandatory: true, label: 'Zeit für Innovation', scoreRelevant: true },

  // --- open_innovation (9) ---
  { newName: 'KUL_02', gf: 'open_innovation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Externe Impulse nutzen' },
  { newName: 'KUL_03', gf: 'open_innovation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Kooperationen mit Externen' },
  { newName: 'KUL_04', gf: 'open_innovation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Netzwerkpflege' },
  { newName: 'KUL_05', gf: 'open_innovation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Lieferantenbeziehungen' },
  { newName: 'KUL_06', gf: 'open_innovation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Forschungspartnerschaften' },
  { newName: 'KUL_07', gf: 'open_innovation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Nutzerintegration' },
  { newName: 'OPI_01', gf: 'open_innovation', scale: 'likert5', mandatory: true, scoreRelevant: true, label: 'Open-Innovation-Grad' },
  { newName: 'OPI_02', gf: 'open_innovation', scale: 'likert5_entwicklung', mandatory: true, scoreRelevant: true, label: 'Entwicklungsprozess: externe Partner' },
  { newName: 'OPI_03', gf: 'open_innovation', scale: 'likert5_entwicklung', mandatory: true, scoreRelevant: true, label: 'Entwicklungsprozess: interne Öffnung' },
];

/** Anzahl der M1-Items je Gestaltungsfeld (Kontrolle: Summe = 66). */
export const GF_ITEM_COUNTS: Record<Gestaltungsfeld, number> = M1_ITEMS.reduce(
  (acc, item) => {
    acc[item.gf] = (acc[item.gf] ?? 0) + 1;
    return acc;
  },
  {} as Record<Gestaltungsfeld, number>
);

// ---------------------------------------------------------------------------
// M2-Indikatoren (§5)
// ---------------------------------------------------------------------------

export interface M2Variable {
  newName: string;
  label: string;
  /** 'percent' = 0–100-Anteil | 'count' = Anzahl (Patente) */
  kind: 'percent' | 'count';
  inverse: boolean;
  /** true = Kann-Feld (WIR_09 ff.): kein Pflichtfeld */
  optional: boolean;
}

export const M2_VARIABLES: M2Variable[] = [
  { newName: 'WIR_01', label: 'Umsatzanteil Marktneuheiten', kind: 'percent', inverse: false, optional: false },
  { newName: 'WIR_02', label: 'EBIT-Anteil Marktneuheiten', kind: 'percent', inverse: false, optional: false },
  { newName: 'WIR_03', label: 'Umsatzanteil innovative Verbesserungen', kind: 'percent', inverse: false, optional: false },
  { newName: 'WIR_04', label: 'EBIT-Anteil innovative Verbesserungen', kind: 'percent', inverse: false, optional: false },
  { newName: 'WIR_05', label: 'Umsatzanteil Sortimentsneuheiten', kind: 'percent', inverse: false, optional: false },
  { newName: 'WIR_06', label: 'EBIT-Anteil Sortimentsneuheiten', kind: 'percent', inverse: false, optional: false },
  { newName: 'WIR_07', label: 'Umsatzanteil unveränderte Produkte', kind: 'percent', inverse: true, optional: false },
  { newName: 'WIR_08', label: 'EBIT-Anteil unveränderte Produkte', kind: 'percent', inverse: true, optional: false },
  { newName: 'WIR_14_2023', label: 'Patente 2023', kind: 'count', inverse: false, optional: true },
  { newName: 'WIR_15_2024', label: 'Patente 2024', kind: 'count', inverse: false, optional: true },
  { newName: 'WIR_16_2025', label: 'Patente 2025', kind: 'count', inverse: false, optional: true },
];

// ---------------------------------------------------------------------------
// M3: KI-Innovationsscore (LLM-Jury „Wirkung der Innovation", ×20 → 0–100),
// Kontext STR_17–22. STR_21 dient der LLM-Plausibilitätsprüfung als Selbst-Rating.
// ---------------------------------------------------------------------------

export const M3_SCORE_BASIS = 'STR_21';
export const M3_CONTEXT_VARS = ['STR_17', 'STR_18', 'STR_19_SO', 'STR_20', 'STR_22'] as const;

/** Rekodierung STR_21 (5 Wirkungsstufen) — Selbst-Rating für die LLM-Plausibilitätsprüfung. */
export const STR_21_RECODE: Record<string, number> = {
  '5': 100, // sehr starke Wirkung
  '4': 75,  // starke Wirkung
  '3': 50,  // klare Wirkung
  '2': 25,  // erkennbare Wirkung (einzelner Einsatzbereich)
  '1': 0,   // erste Wirkung (eng/intern)
};

// ---------------------------------------------------------------------------
// Kontextfragen (§4: NICHT in M1)
// ---------------------------------------------------------------------------

export const CONTEXT_VARS = [
  'STR_12', 'STR_13', 'STR_14', // 4.12
  'PLA_09',                    // 5.9
  'ORG_10', 'ORG_11',          // 6.10
  'KOM_07',                    // 7.7
  'TEC_06', 'TEC_07', 'TEC_08', 'TEC_09', 'TEC_10', 'TEC_11', // 8.6
  'TEC_12', 'TEC_13',          // 8.7
  'TEC_14', 'TEC_15',          // 8.8
  'KUL_01',                    // 9.13
  'OPI_04',                    // 10.10
] as const;

// ---------------------------------------------------------------------------
// Kann-Felder (§5: kein Bonus im Primärmodell)
// ---------------------------------------------------------------------------

export const KANN_VARS = ['WIR_09', 'WIR_10', 'WIR_11', 'WIR_12', 'WIR_13', 'WIR_14_2023', 'WIR_15_2024', 'WIR_16_2025'] as const;

// ---------------------------------------------------------------------------
// Test-Datensatz-Erkennung (Nutzer-Entscheidung 5)
// ---------------------------------------------------------------------------

export const TEST_DATASET_PATTERNS: { pattern: string; flags?: string }[] = [
  { pattern: 'compamedia' },
  { pattern: 'balluff' },
  { pattern: 'nocheintest' },
  { pattern: 'testanmeldung' },
  { pattern: 'bernhards testing' },
  { pattern: 'b-test' },
  { pattern: 'avsar' },
  // Ergänzt nach E2E-Validierung mit realem Datensatz (results-survey512459.csv):
  // Diese Namen tauchten unter den bewerteten Firmen auf, sind aber Anmelde-/Test-Datensätze.
  { pattern: 'testfirma' },
  { pattern: 'testfirmchen' },
  { pattern: 'test bg' },
  { pattern: 'test bernie' },
  { pattern: 'test jannick' },
  { pattern: 'bernhard testet' },
  { pattern: 'unternehmens-testgruppe' },
  // „Test Abgabefrist GmbH": abgeschickt, offensichtliche Test-Eingaben
  // (z. B. STR_19_SO „dfggdfs"), matchte keine der bisherigen Patterns.
  { pattern: 'abgabefrist' },
];

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

export function m1ItemsByGf(gf: Gestaltungsfeld): M1Item[] {
  return M1_ITEMS.filter((i) => i.gf === gf);
}

export function findM1Item(newName: string): M1Item | undefined {
  return M1_ITEMS.find((i) => i.newName === newName);
}
