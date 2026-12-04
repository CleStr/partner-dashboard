/**
 * Rekodierungsregeln (§4, §6 + Nutzer-Entscheidungen A, B, F).
 *
 * Wichtig: Die alte ORDER_MAP-Codierung aus mapping.ts (voll=1 … gar nicht=5,
 * n.r.=6) ist die LimeSurvey-Rohcodierung und wird hier NICHT wiederverwendet.
 * Neue Rekodierung: voll=100, eher=75, teils=50, eher weniger=25, gar nicht=0.
 *
 * entwicklungsprozess-Sonderfall (Nutzer-Entscheidung F):
 *   5=100, 4=75, 3=25 („eher weniger", NICHT 50), 2=0, 1=„Ist nicht relevant"
 *   → n.r. wird aus dem GF-Mittelwert herausgerechnet (Nenner nur gültige Items).
 */

import type { AnswerState, M1Scale } from './items';
import { STR_21_RECODE } from './items';

// ---------------------------------------------------------------------------
// Standard-Likert-Rekodierung (§4)
// ---------------------------------------------------------------------------

/** Standard: 5=voll(100), 4=eher(75), 3=teils(50), 2=eher weniger(25), 1=gar nicht(0). */
export const LIKERT5_RECODE: Record<string, number> = {
  '5': 100,
  '4': 75,
  '3': 50,
  '2': 25,
  '1': 0,
};

/** entwicklungsprozess: 3 = „eher weniger" → 25 (nicht 50); 1 = n.r. */
export const LIKERT5_ENTWICKLUNG_RECODE: Record<string, number> = {
  '5': 100,
  '4': 75,
  '3': 25,
  '2': 0,
};

/** Rohcodes, die „Ist nicht relevant" bedeuten (nur entwicklungsprozess). */
export const NOT_RELEVANT_CODES = new Set(['1']);

// ---------------------------------------------------------------------------
// Wertebereinigung
// ---------------------------------------------------------------------------

/** Trimmt und normalisiert Rohwerte (Zero-Width-Spaces, nbsp). */
export function cleanRaw(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw)
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\u00a0/g, ' ')
    .trim();
  return s.length === 0 ? null : s;
}

/**
 * Parst einen Prozentwert (0–100). Akzeptiert „12,5 %", "12.5", "12,5".
 * Rückgabe null bei leer/unlesbar.
 */
export function parsePercent(raw: string | null | undefined): number | null {
  const s = cleanRaw(raw);
  if (!s) return null;
  const m = /-?\d+(?:[.,]\d+)?/.exec(s);
  if (!m) return null;
  const n = parseFloat(m[0].replace(',', '.'));
  if (Number.isNaN(n)) return null;
  return n;
}

/**
 * Parst eine Anzahl (z. B. Patente). Rückgabe null bei leer/unlesbar.
 */
export function parseCount(raw: string | null | undefined): number | null {
  const s = cleanRaw(raw);
  if (!s) return null;
  const m = /\d+(?:[.,]\d+)?/.exec(s);
  if (!m) return null;
  const n = parseFloat(m[0].replace(',', '.'));
  return Number.isNaN(n) ? null : n;
}

// ---------------------------------------------------------------------------
// UNN_06 konservatives Parsing (Nutzer-Entscheidung 6)
// ---------------------------------------------------------------------------

export interface ParsedEmployeeCount {
  value: number | null;
  /** jede Bereinigung wird protokolliert (§7.5 Nachvollziehbarkeit) */
  cleaning: string[];
  /** 'A' | 'B' | 'C' | null */
  sizeClass: 'A' | 'B' | 'C' | null;
  reviewHint: boolean;
}

/**
 * Konservatives Parsing der Mitarbeiterzahl (UNN_06) mit Protokollierung.
 * Problemwerte: '<50'→50 (A), '2.000'→2000, '45-50'→47,5 (A), '83 im Stammhaus…'→83.
 */
export function parseEmployeeCount(raw: string | null | undefined): ParsedEmployeeCount {
  const cleaning: string[] = [];
  const s = cleanRaw(raw);
  if (!s) return { value: null, cleaning, sizeClass: null, reviewHint: false };

  // Fall 1: „<50" → 50, Größenklasse A, Review-Hinweis
  if (/^<\s*\d+/.test(s)) {
    const n = parseInt(s.replace(/^<\s*/, ''), 10);
    cleaning.push(`„${s}" als Obergrenze ${n} interpretiert (konservativ: kleinste mögliche Klasse)`);
    return { value: n, cleaning, sizeClass: sizeClassFromCount(n), reviewHint: true };
  }

  // Fall 2: „45-50" / „45–50" → arithmetisches Mittel 47,5, Review-Hinweis
  const range = /^(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)$/.exec(s);
  if (range) {
    const lo = parseFloat(range[1].replace(',', '.'));
    const hi = parseFloat(range[2].replace(',', '.'));
    const mid = (lo + hi) / 2;
    cleaning.push(`Bereich „${s}" als Mittelwert ${mid} interpretiert`);
    return { value: mid, cleaning, sizeClass: sizeClassFromCount(mid), reviewHint: true };
  }

  // Fall 3: „2.000" (Tausenderpunkt) → 2000
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    const n = parseInt(s.split('.').join(''), 10);
    cleaning.push(`„${s}" als Tausenderpunkt-Zahl ${n} gelesen`);
    return { value: n, cleaning, sizeClass: sizeClassFromCount(n), reviewHint: false };
  }

  // Fall 4: führende Zahl mit Text („83 im Stammhaus…") → 83, Review-Hinweis
  const m = /^(\d+(?:[.,]\d+)?)/.exec(s);
  if (m && s.length > m[1].length) {
    const n = parseFloat(m[1].replace(',', '.'));
    cleaning.push(`„${s}" → führende Zahl ${n} verwendet, Resttext ignoriert`);
    return { value: n, cleaning, sizeClass: sizeClassFromCount(n), reviewHint: true };
  }

  // Fall 5: reine Zahl
  if (m) {
    const n = parseFloat(m[1].replace(',', '.'));
    return { value: n, cleaning, sizeClass: sizeClassFromCount(n), reviewHint: false };
  }

  cleaning.push(`„${s}" konnte nicht als Mitarbeiterzahl gelesen werden`);
  return { value: null, cleaning, sizeClass: null, reviewHint: true };
}

/** Größenklassen A ≤50, B 51–200, C >200 (§1, beschlossen). */
export function sizeClassFromCount(n: number): 'A' | 'B' | 'C' {
  if (n <= 50) return 'A';
  if (n <= 200) return 'B';
  return 'C';
}

// ---------------------------------------------------------------------------
// M1-Rekodierung
// ---------------------------------------------------------------------------

/**
 * Rekodiert ein M1-Item. Rückgabe: AnswerState (5 Zustände, §7.5).
 * CSV liefert wahlweise LimeSurvey-Rohcodes („1"–„5") oder die
 * Antwort-Labels („Trifft voll zu" …) — LimeSurvey-Exporte enthalten
 * standardmäßig die Labels, beide Formate werden akzeptiert.
 */
export function recodeM1(raw: string | null | undefined, scale: M1Scale): AnswerState {
  const s = cleanRaw(raw);
  if (!s) return { kind: 'missing', raw: null };

  if (scale === 'likert5_entwicklung') {
    // 4-Punkte-Skala + „Ist nicht relevant" (Code 1 bzw. Label)
    if (NOT_RELEVANT_CODES.has(s) || s === 'Ist nicht relevant') {
      return { kind: 'not_applicable', raw: s };
    }
    const code = LIKERT5_ENTWICKLUNG_LABEL_TO_CODE[s] ?? s;
    const v = LIKERT5_ENTWICKLUNG_RECODE[code];
    if (v !== undefined) return { kind: 'valid', raw: s, value: v };
    return { kind: 'invalid', raw: s };
  }

  // Standard-likert5
  const code = LIKERT5_LABEL_TO_CODE[s] ?? s;
  const v = LIKERT5_RECODE[code];
  if (v !== undefined) return { kind: 'valid', raw: s, value: v };
  // „n.r."-Code 6 kommt bei Standard-Fragen nicht vor; als invalid markieren
  return { kind: 'invalid', raw: s };
}

/** Standard-likert5: Antwort-Labels → LimeSurvey-Codes (5=voll … 1=gar nicht). */
const LIKERT5_LABEL_TO_CODE: Record<string, string> = {
  'Trifft voll zu': '5',
  'Trifft eher zu': '4',
  'Trifft teils zu': '3',
  'Trifft eher weniger zu': '2',
  'Trifft gar nicht zu': '1',
};

/** entwicklungsprozess: 5=voll, 4=eher, 3=eher weniger, 2=gar nicht, 1=n.r. */
const LIKERT5_ENTWICKLUNG_LABEL_TO_CODE: Record<string, string> = {
  'Trifft voll zu': '5',
  'Trifft eher zu': '4',
  'Trifft eher weniger zu': '3',
  'Trifft gar nicht zu': '2',
};

// ---------------------------------------------------------------------------
// M3-Rekodierung (§6)
// ---------------------------------------------------------------------------

/** Rekodiert STR_21 (5 Wirkungsstufen). */
export function recodeM3(raw: string | null | undefined): AnswerState {
  const s = cleanRaw(raw);
  if (!s) return { kind: 'missing', raw: null };
  const code = STR_21_LABEL_TO_CODE[s] ?? s;
  const v = STR_21_RECODE[code];
  if (v !== undefined) return { kind: 'valid', raw: s, value: v };
  return { kind: 'invalid', raw: s };
}

/** STR_21: Antwort-Labels → LimeSurvey-Codes (aufsteigend: 1=erste Wirkung … 5=sehr stark). */
const STR_21_LABEL_TO_CODE: Record<string, string> = {
  'Sehr starke Wirkung mit unternehmensweit oder strategisch hoher Bedeutung': '5',
  'Starke Wirkung über mehrere Bereiche, Kundengruppen oder Prozesse hinweg': '4',
  'Klare Wirkung in einem relevanten Geschäfts- oder Organisationsbereich': '3',
  'Erkennbare Wirkung in einem einzelnen, klar abgegrenzten Einsatzbereich': '2',
  'Erste Wirkung in einem engen oder internen Rahmen erkennbar': '1',
};

// ---------------------------------------------------------------------------
// Patent-Aggregation (Nutzer-Entscheidung B)
// ---------------------------------------------------------------------------

/**
 * Patent-Indikator: DURCHSCHNITT 2023–2025 (nicht Summe).
 * WIR_13='Nein' (A2) → tatsächlicher Nullwert 0 Patente (nicht fehlend).
 * Fehlt WIR_13 → fehlend. Fehlen alle drei Jahreswerte → fehlend.
 */
export function patentAverage(
  patents2023: string | null | undefined,
  patents2024: string | null | undefined,
  patents2025: string | null | undefined,
  wir13: string | null | undefined
): { state: AnswerState; average: number | null } {
  const s13 = cleanRaw(patents2023);
  const s24 = cleanRaw(patents2024);
  const s25 = cleanRaw(patents2025);
  const sWir13 = cleanRaw(wir13);

  // WIR_13 = 'Nein' (Code A2) → 0 Patente, tatsächlicher Nullwert
  if (sWir13 === 'A2' || /^nein$/i.test(sWir13 ?? '')) {
    return { state: { kind: 'actual_zero', raw: sWir13 ?? '' }, average: 0 };
  }

  const vals: number[] = [];
  for (const [year, s] of [[2023, s13], [2024, s24], [2025, s25]] as const) {
    const n = parseCount(s);
    if (n !== null) vals.push(n);
    else if (s) return { state: { kind: 'invalid', raw: `${year}: ${s}` }, average: null };
  }

  if (vals.length === 0) {
    return { state: { kind: 'missing', raw: null }, average: null };
  }
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  return { state: { kind: 'valid', raw: `${vals.join('/')}`, value: avg }, average: avg };
}
