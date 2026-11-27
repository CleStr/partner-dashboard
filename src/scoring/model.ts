/**
 * Datenmodell der Bewertung (§13 Punkt 4).
 *
 * Typen für den gesamten Berechnungspfad:
 * Rohzeile → CompanyRecord → ScoredCompany (M1/M2/M3, Gesamtindex, Rang, Status)
 * inkl. Plausibilitätsbefunde und Berechnungspfad-Fragmenten für §11-Drill-down.
 */

import type { AnswerState, Gestaltungsfeld, SizeClass } from './items';
import type { ScoringConfig } from './config';

// ---------------------------------------------------------------------------
// Unternehmens-Datensatz
// ---------------------------------------------------------------------------

export interface CompanyRecord {
  /** Zeilenindex der CSV (stabile ID) */
  id: string;
  /** Zeilenindex in der CSV (0-basiert) */
  rowIndex: number;
  /** Quelldatei der Zeile (aus __source_file; eindeutige Fall-IDs über beide Fragebögen) */
  sourceFile: string;
  /** Antwort-ID aus SYS_01 (LimeSurvey), kann über beide Fragebögen kollidieren */
  fallId: string | null;
  /** Eindeutiger Fall-Schlüssel: `${sourceFile}::${fallId}` bzw. `row-N` als Fallback */
  caseKey: string;
  name: string | null;
  /** UNN_06 konservativ geparst */
  employeeCount: number | null;
  sizeClass: SizeClass | null;
  /** Bereinigungsprotokoll für UNN_06 (§7.5) */
  employeeCountCleaning: string[];
  employeeCountReviewHint: boolean;
  /** true = als Test-Datensatz erkannt und ausgeschlossen */
  isTest: boolean;
  isTestReason: string | null;
  /** true = identische Firma (Dublette) */
  duplicateOf: string | null;
  /** SYS_02 Absende-Datum; null = Fragebogen nicht abgeschickt */
  submittedAt: string | null;

  // M1: Item-Antworten (new_name → Zustand)
  m1Answers: Map<string, AnswerState>;
  /** Anzahl gültiger M1-Items (0–66) */
  m1ValidCount: number;
  /** Anzahl beantworteter M1-Items: gültig + nicht relevant (0–66) */
  m1AnsweredCount: number;
  /** Anteil beantworteter Items (m1AnsweredCount / 66); n.r. zählt als beantwortet */
  m1Completeness: number;

  // M2: Rohwerte (new_name → Wert) und Patent-Durchschnitt
  m2Values: Map<string, number | null>;
  patentAverage: number | null;
  patentState: AnswerState | null;
  /** WIR_13 Rohwert ('A1'=Ja / 'A2'=Nein) */
  wir13: string | null;

  // M3
  m3Answer: AnswerState | null;

  // Kann-Felder (§5)
  kannValues: Map<string, string | null>;
}

// ---------------------------------------------------------------------------
// Modulwerte
// ---------------------------------------------------------------------------

export interface GFScore {
  gf: Gestaltungsfeld;
  /** Mittelwert der gültigen Items (0–100) oder null, wenn keine gültigen */
  mean: number | null;
  /** Anzahl Items, die in den Mittelwert eingehen (n.r. herausgerechnet) */
  validItems: number;
  /** Anzahl als n.r. markierter Items */
  notApplicableItems: number;
  /** Anzahl fehlender Items */
  missingItems: number;
}

export interface M1Result {
  /** M1-A: 8 Gestaltungsfelder gleichgewichtet (8 × 12,5 %) */
  gfScores: GFScore[];
  /** M1-A Gesamtwert 0–100 */
  scoreA: number | null;
  /** M1-B: Items gleichgewichtet (66er Mittelwert) */
  scoreB: number | null;
  /** M1-C: varianzbasierte Kennzahlen (Exploration, keine Gewichtsänderung) */
  scoreC: M1CStats | null;
}

export interface M1CStats {
  /** Varianz der GF-Mittelwerte */
  variance: number;
  /** Standardabweichung */
  sd: number;
  /** Schiefe der Itemwerte (Rohwerte 0–100) */
  skewness: number;
  /** Trennschärfen (Item-Rest-Korrelation) je Item */
  itemRestCorrelations: Map<string, number>;
  /** Cronbachs Alpha über alle gültigen Items */
  cronbachsAlpha: number | null;
}

export interface M2IndicatorResult {
  key: string;
  label: string;
  /** Rohwert der Firma */
  rawValue: number | null;
  /** Perzentilrang in der Größenklasse (0–100) */
  percentile: number | null;
  /** Gewicht (Arbeitsvorschlag) */
  weight: number;
  inverse: boolean;
  /** N Firmen mit gültigem Wert in dieser Größenklasse */
  n: number;
  /** Beitrag zum M2-Score (percentile × weight), 0 wenn fehlend */
  contribution: number | null;
}

export interface M2Result {
  /** gewichteter Perzentilränge-Score 0–100 */
  score: number | null;
  indicators: M2IndicatorResult[];
  /** Summe der Gewichte der Indikatoren mit gültigem Wert */
  coveredWeight: number;
}

export interface M3Result {
  /** Modul-3-Score 0–100: KI-bewerteter Innovationsscore (1–5) × 20; null vor dem KI-Lauf */
  provisionalScore: number | null;
  /** Rohantwort STR_21 (Dokumentation) */
  rawAnswer: string | null;
  /** Quelle des Scores: 'llm' = KI-Jury-Innovationsscore, 'none' = noch nicht bewertet */
  source: 'llm' | 'none';
}

// ---------------------------------------------------------------------------
// Gesamtindex, Rang, Robustheit, Status
// ---------------------------------------------------------------------------

export interface IndexResult {
  modelKey: string;
  label: string;
  weights: { m1: number; m2: number; m3: number };
  /** Gesamtindex 0–100 (nur wenn M1 vorhanden) */
  total: number | null;
  /** Rang innerhalb der Größenklasse (1 = bester) */
  rank: number | null;
  /** Anzahl Firmen in der Rangbasis */
  rankBase: number;
}

export type Robustness = 'robust' | 'beobachten' | 'sensitiv' | 'nicht_bewertbar';

export type CompanyStatus =
  | 'eligible'
  | 'review_required'
  | 'not_eligible'
  | 'data_incomplete';

export interface StatusInfo {
  status: CompanyStatus;
  reasons: string[];
}

export interface ScoredCompany {
  record: CompanyRecord;
  m1: M1Result | null;
  m2: M2Result | null;
  m3: M3Result | null;
  indices: IndexResult[];
  robustness: Robustness;
  status: StatusInfo;
}

// ---------------------------------------------------------------------------
// Plausibilität (§7)
// ---------------------------------------------------------------------------

export type Severity = 'hoch' | 'mittel' | 'niedrig';

export interface PlausibilityFinding {
  /** Regel-ID, z. B. P1-Prozentsummen */
  ruleId: string;
  ruleLabel: string;
  companyId: string;
  variable: string;
  value: string;
  expectedRange: string;
  severity: Severity;
  explanation: string;
  /** Review-Workflow (§7) */
  reviewStatus: 'offen' | 'bestätigt' | 'korrigiert';
  reviewer: string | null;
  decision: string | null;
}

// ---------------------------------------------------------------------------
// Gesamtergebnis
// ---------------------------------------------------------------------------

export interface ScoringResult {
  config: ScoringConfig;
  companies: ScoredCompany[];
  /** nur bewertete Firmen (vollständig, keine Tests, keine Dubletten) */
  ranked: ScoredCompany[];
  findings: PlausibilityFinding[];
  /** Datenqualität: Übersicht je Firma */
  quality: QualitySummary;
  /** Zeitstempel der Berechnung */
  computedAt: string;
}

export interface QualitySummary {
  totalRows: number;
  testRows: number;
  duplicates: number;
  /** Zeilen ohne Absende-Datum (SYS_02) — nicht in der Wertung */
  notSubmitted: number;
  incomplete: number;
  complete: number;
  perCompany: {
    id: string;
    name: string | null;
    validItems: number;
    answeredItems: number;
    missingItems: number;
    notApplicableItems: number;
    completeness: number;
    sizeClass: SizeClass | null;
    status: CompanyStatus;
  }[];
}
