/**
 * Regelbasierte Plausibilitätsprüfung (Fallback-Pfad).
 * Port von evaluate_plausibility, evaluate_plausibility_extended,
 * _rulebased_future_agenda, _parse_employee_count, _get_employee_count,
 * _size_class (app.py).
 */

import {
  STR21_ORDER,
  EXCLUDED_EXT_VARS,
  SCOPE_KEYWORDS,
  IMPACT_KEYWORDS,
  IMPLEMENTATION_KEYWORDS,
  FUTURE_KEYWORDS,
  PLACEHOLDER_PATTERNS,
  FUTURE_AGENDAS,
  FUTURE_AGENDA_KEYWORDS,
  SIZE_CLASSES,
  checkKeywords,
  textLengthCategory,
  hasNumbers,
} from './constants';
import { pythonRound, pythonRound2, rulebasedToInnovationScore } from './scores';
import { rowValue, type MappingStore } from './mapping';

export type Verdict = 'ja' | 'vielleicht' | 'nein' | null;

export interface PlausibilityResult {
  str21_raw: string;
  str21_level: number | null;
  str22_text: string;
  str22_length: number;
  text_length_cat: string;
  detail_score: number;
  detail_matched: string[];
  scope_level: number;
  scope_matched: string[];
  impact_score: number;
  impact_matched: string[];
  implementation: boolean;
  impl_matched: string[];
  future_penalty: boolean;
  future_matched: string[];
  is_placeholder: boolean;
  suggested_level: number | null;
  verdict: Verdict;
  verdict_reason: string;
  innovation_score: number | null;
  innovation_score_float: number | null;
  innovation_detail: Record<string, { label: string; value: number; weight: number }>;
}

export interface ExtPlausibilityResult {
  ext_sources: { var: string; label: string; snippet: string; length: number }[];
  ext_combined_length: number;
  ext_text_length_cat: string;
  ext_detail_score: number;
  ext_detail_matched: string[];
  ext_scope_level: number;
  ext_scope_matched: string[];
  ext_scope_source: string;
  ext_impact_score: number;
  ext_impact_matched: string[];
  ext_impact_source: string;
  ext_implementation: boolean;
  ext_impl_matched: string[];
  ext_impl_source: string;
  ext_future_penalty: boolean;
  ext_future_matched: string[];
  ext_future_source: string;
  ext_suggested_level: number | null;
  ext_verdict: Verdict;
  ext_verdict_reason: string;
  ext_delta: number | null;
  ext_innovation_score: number | null;
  ext_innovation_score_float: number | null;
  ext_innovation_detail: Record<string, { label: string; value: number; weight: number }>;
}

export interface FutureAgendaResult {
  future_agenda_score: number;
  future_agenda_primary: number | null;
  future_agenda_primary_name: string;
  future_agenda_secondary: number[];
  future_agenda_reason: string;
}

/** Zeile aus DuckDB: alle Werte sind Strings (all_varchar=true). */
export type DataRow = Record<string, string>;

/** pd.isna(val) ≙ val ist null/undefined/leer. */
function isNa(val: string | null | undefined): boolean {
  return val === null || val === undefined || val === '';
}

/** _compute_scope_level: bestes Scope-Level (5→1) mit Treffer-Keywords. */
export function computeScopeLevel(textLower: string): [number, string[]] {
  let bestLevel = 3;
  let matched: string[] = [];
  for (const level of [5, 4, 3, 2, 1]) {
    const hits = checkKeywords(textLower, SCOPE_KEYWORDS[level]);
    if (hits.length > 0) {
      bestLevel = level;
      matched = hits;
      break;
    }
  }
  return [bestLevel, matched];
}

/** evaluate_plausibility (app.py 2554–2722): STR_21 vs. STR_22. */
export function evaluatePlausibility(
  str21Value: string | null | undefined,
  str22Text: string | null | undefined,
): PlausibilityResult {
  const result: PlausibilityResult = {
    str21_raw: isNa(str21Value) ? '' : String(str21Value),
    str21_level: null,
    str22_text: '',
    str22_length: 0,
    text_length_cat: 'leer',
    detail_score: 0,
    detail_matched: [],
    scope_level: 3,
    scope_matched: [],
    impact_score: 0,
    impact_matched: [],
    implementation: false,
    impl_matched: [],
    future_penalty: false,
    future_matched: [],
    is_placeholder: false,
    suggested_level: null,
    verdict: null,
    verdict_reason: '',
    innovation_score: null,
    innovation_score_float: null,
    innovation_detail: {},
  };

  // --- STR_21 Level bestimmen ---
  if (isNa(str21Value) || !String(str21Value).trim()) {
    result.verdict = null;
    result.verdict_reason = 'Kein STR_21-Rating vorhanden – Prüfung nicht möglich.';
    return result;
  }
  const str21Lower = String(str21Value).trim().toLowerCase();
  result.str21_level = STR21_ORDER[str21Lower] ?? null;
  if (result.str21_level === null) {
    result.verdict = null;
    result.verdict_reason = 'STR_21-Wert nicht in der Skala erkannt.';
    return result;
  }

  // --- STR_22 Text vorbereiten ---
  if (isNa(str22Text) || !String(str22Text).trim()) {
    result.verdict_reason = 'Kein STR_22-Text vorhanden.';
    if (result.str21_level >= 4) {
      result.verdict = 'nein';
      result.suggested_level = 2;
      result.verdict_reason = 'Kein Freitext, aber hohes Wirkungs-Rating (≥4) – nicht belegt.';
    } else if (result.str21_level >= 2) {
      result.verdict = 'vielleicht';
      result.suggested_level = 2;
      result.verdict_reason = 'Kein Freitext – Rating nicht überprüfbar.';
    } else {
      result.verdict = 'ja';
      result.suggested_level = 1;
      result.verdict_reason = 'Kein Freitext, aber niedriges Rating – plausibel.';
    }
    return result;
  }

  const text = String(str22Text).trim();
  const textLower = text.toLowerCase();
  result.str22_text = text;
  result.str22_length = text.length;

  const [lengthCat, lengthScore] = textLengthCategory(text.length);
  result.text_length_cat = lengthCat;

  // --- Platzhalter erkennen (nur in kurzen Texten) ---
  let placeholderHits: string[] = [];
  if (text.length < 60) {
    placeholderHits = checkKeywords(textLower, PLACEHOLDER_PATTERNS);
  }
  if (placeholderHits.length > 0 || text.length < 10) {
    result.is_placeholder = true;
    result.verdict = 'nein';
    result.suggested_level = 1;
    result.verdict_reason = 'Text ist Platzhalter/leer – Rating nicht belegt.';
    return result;
  }

  // --- 1. Textlänge & Detailgrad ---
  const detailMatched: string[] = [];
  if (hasNumbers(text)) {
    detailMatched.push('Zahlen/Prozent im Text');
  }
  let detailScore = lengthScore + (detailMatched.length > 0 ? 1 : 0);
  detailScore = Math.min(detailScore, 3);
  result.detail_score = detailScore;
  result.detail_matched = detailMatched;

  // --- 2. Wirkungsbreite (Scope) ---
  const [scopeLevel, scopeMatched] = computeScopeLevel(textLower);
  result.scope_level = scopeLevel;
  result.scope_matched = scopeMatched;

  // --- 3. Konkrete Wirkungsbelege ---
  const impactMatched = checkKeywords(textLower, IMPACT_KEYWORDS);
  const impactScore = Math.min(impactMatched.length, 2);
  result.impact_score = impactScore;
  result.impact_matched = impactMatched;

  // --- 4. Umsetzungsbestätigung ---
  const implMatched = checkKeywords(textLower, IMPLEMENTATION_KEYWORDS);
  result.implementation = implMatched.length > 0;
  result.impl_matched = implMatched;

  // --- 5. Zukunftsorientierung (Abzug) ---
  const futureMatched = checkKeywords(textLower, FUTURE_KEYWORDS);
  const futurePenalty = futureMatched.length >= 2;
  result.future_penalty = futurePenalty;
  result.future_matched = futureMatched;

  // --- 6. Text-basiertes Vorschlags-Level ---
  let suggested = scopeLevel;
  if (impactScore > 0) {
    suggested += 0.5 * impactScore;
  }
  if (futurePenalty) {
    suggested -= 1;
  }
  if (detailScore === 0) {
    suggested = Math.min(suggested, 2);
  }
  suggested = Math.max(1, Math.min(5, pythonRound(suggested)));
  result.suggested_level = suggested;

  // --- 7. Vergleich → Urteil ---
  const diff = Math.abs(result.str21_level - suggested);
  if (diff <= 1) {
    result.verdict = 'ja';
    result.verdict_reason = `Selbst-Rating (${result.str21_level}) und Text-Vorschlag (${suggested}) stimmen weit überein (Δ=${diff}).`;
  } else if (diff === 2) {
    result.verdict = 'vielleicht';
    result.verdict_reason = `Selbst-Rating (${result.str21_level}) und Text-Vorschlag (${suggested}) weichen mäßig ab (Δ=${diff}).`;
  } else {
    result.verdict = 'nein';
    result.verdict_reason = `Selbst-Rating (${result.str21_level}) und Text-Vorschlag (${suggested}) weichen stark ab (Δ=${diff}).`;
  }

  // --- 8. Innovationsscore ---
  const inn = rulebasedToInnovationScore(scopeLevel, futurePenalty);
  result.innovation_score = inn.scoreInt;
  result.innovation_score_float = pythonRound2(inn.scoreFloat);
  result.innovation_detail = inn.detail;

  return result;
}

/** evaluate_plausibility_extended (app.py 2722–2962): alle Text-Quellen.
 *  Hinweis: STR_17 (kurzer Innovationsname) wird hier nicht geprüft. */
export function evaluatePlausibilityExtended(
  str21Value: string | null | undefined,
  _str22Text: string | null | undefined,
  row: DataRow,
  mapping: MappingStore,
): ExtPlausibilityResult {
  const result: ExtPlausibilityResult = {
    ext_sources: [],
    ext_combined_length: 0,
    ext_text_length_cat: 'leer',
    ext_detail_score: 0,
    ext_detail_matched: [],
    ext_scope_level: 3,
    ext_scope_matched: [],
    ext_scope_source: '',
    ext_impact_score: 0,
    ext_impact_matched: [],
    ext_impact_source: '',
    ext_implementation: false,
    ext_impl_matched: [],
    ext_impl_source: '',
    ext_future_penalty: false,
    ext_future_matched: [],
    ext_future_source: '',
    ext_suggested_level: null,
    ext_verdict: null,
    ext_verdict_reason: '',
    ext_delta: null,
    ext_innovation_score: null,
    ext_innovation_score_float: null,
    ext_innovation_detail: {},
  };

  // --- STR_21 Level bestimmen ---
  if (isNa(str21Value) || !String(str21Value).trim()) {
    result.ext_verdict = null;
    result.ext_verdict_reason = 'Kein STR_21-Rating – erweiterte Prüfung nicht möglich.';
    return result;
  }
  const str21Lower = String(str21Value).trim().toLowerCase();
  const str21Level = STR21_ORDER[str21Lower] ?? null;
  if (str21Level === null) {
    result.ext_verdict = null;
    result.ext_verdict_reason = 'STR_21-Wert nicht in der Skala erkannt.';
    return result;
  }

  // --- Alle relevanten Text-Felder des Falls sammeln ---
  const textFields: [string, string, string][] = [];
  for (const [origName, entry] of mapping.allPairs()) {
    const newName = entry.new_name || origName;
    if (EXCLUDED_EXT_VARS.has(newName)) continue;
    if (newName === 'STR_21') continue;
    const vtype = entry.type ?? '';
    const label = entry.label ?? newName;
    const val = rowValue(row, origName);
    if (isNa(val)) continue;
    const valStr = String(val).trim();
    if (!valStr) continue;
    if (vtype === 'text') {
      textFields.push([newName, label, valStr]);
      continue;
    }
    if (newName === 'STR_22') {
      textFields.push([newName, label, valStr]);
      continue;
    }
    if (valStr.length >= 30 && vtype !== 'metrisch' && vtype !== 'datum' && vtype !== 'id') {
      textFields.push([newName, label, valStr]);
    }
  }

  // Duplikate entfernen (gleicher Text in mehreren Feldern)
  const seenTexts = new Set<string>();
  const uniqueFields: [string, string, string][] = [];
  for (const [newName, label, txt] of textFields) {
    const key = txt.toLowerCase();
    if (seenTexts.has(key)) continue;
    seenTexts.add(key);
    uniqueFields.push([newName, label, txt]);
  }

  const combined = uniqueFields.map(([, , txt]) => txt).join(' ');
  const combinedLower = combined.toLowerCase();
  result.ext_combined_length = combined.length;

  const [lengthCat, lengthScore] = textLengthCategory(combined.length);
  result.ext_text_length_cat = lengthCat;

  for (const [newName, label, txt] of uniqueFields) {
    const snippet = txt.length <= 120 ? txt : txt.slice(0, 120) + '…';
    result.ext_sources.push({ var: newName, label, snippet, length: txt.length });
  }

  // Wenn gar keine Text-Quellen vorhanden sind
  if (uniqueFields.length === 0) {
    result.ext_verdict_reason = 'Keine weiteren Text-Quellen im Fall gefunden.';
    if (str21Level >= 4) {
      result.ext_verdict = 'nein';
      result.ext_suggested_level = 2;
      result.ext_verdict_reason = 'Keine Text-Quellen im Fall, aber hohes Wirkungs-Rating (≥4) – nicht belegt.';
    } else if (str21Level >= 2) {
      result.ext_verdict = 'vielleicht';
      result.ext_suggested_level = 2;
      result.ext_verdict_reason = 'Keine Text-Quellen – Rating nicht überprüfbar.';
    } else {
      result.ext_verdict = 'ja';
      result.ext_suggested_level = 1;
      result.ext_verdict_reason = 'Keine Text-Quellen, aber niedriges Rating – plausibel.';
    }
    result.ext_delta = Math.abs(str21Level - (result.ext_suggested_level ?? 3));
    return result;
  }

  // --- 1. Detailgrad ---
  const extDetailMatched: string[] = [];
  if (hasNumbers(combined)) {
    extDetailMatched.push('Zahlen/Prozent in Text-Quellen');
  }
  let extDetailScore = lengthScore + (extDetailMatched.length > 0 ? 1 : 0);
  extDetailScore = Math.min(extDetailScore, 3);
  result.ext_detail_score = extDetailScore;
  result.ext_detail_matched = extDetailMatched;

  // --- 2. Scope über alle Felder ---
  const [extScopeLevel, extScopeMatched] = computeScopeLevel(combinedLower);
  result.ext_scope_level = extScopeLevel;
  result.ext_scope_matched = extScopeMatched;
  if (extScopeMatched.length > 0) {
    outer: for (const kw of extScopeMatched) {
      for (const [newName, , txt] of uniqueFields) {
        if (txt.toLowerCase().includes(kw)) {
          result.ext_scope_source = newName;
          break outer;
        }
      }
    }
  }

  // --- 3. Wirkungsbelege ---
  const extImpactMatched = checkKeywords(combinedLower, IMPACT_KEYWORDS);
  const extImpactScore = Math.min(extImpactMatched.length, 2);
  result.ext_impact_score = extImpactScore;
  result.ext_impact_matched = extImpactMatched;
  if (extImpactMatched.length > 0) {
    outer: for (const kw of extImpactMatched) {
      for (const [newName, , txt] of uniqueFields) {
        if (txt.toLowerCase().includes(kw)) {
          result.ext_impact_source = newName;
          break outer;
        }
      }
    }
  }

  // --- 4. Umsetzungsbestätigung ---
  const extImplMatched = checkKeywords(combinedLower, IMPLEMENTATION_KEYWORDS);
  result.ext_implementation = extImplMatched.length > 0;
  result.ext_impl_matched = extImplMatched;
  if (extImplMatched.length > 0) {
    outer: for (const kw of extImplMatched) {
      for (const [newName, , txt] of uniqueFields) {
        if (txt.toLowerCase().includes(kw)) {
          result.ext_impl_source = newName;
          break outer;
        }
      }
    }
  }

  // --- 5. Zukunftsorientierung ---
  const extFutureMatched = checkKeywords(combinedLower, FUTURE_KEYWORDS);
  const extFuturePenalty = extFutureMatched.length >= 2;
  result.ext_future_penalty = extFuturePenalty;
  result.ext_future_matched = extFutureMatched;
  if (extFutureMatched.length > 0) {
    outer: for (const kw of extFutureMatched) {
      for (const [newName, , txt] of uniqueFields) {
        if (txt.toLowerCase().includes(kw)) {
          result.ext_future_source = newName;
          break outer;
        }
      }
    }
  }

  // --- 6. Vorschlags-Level ---
  let suggested = extScopeLevel;
  if (extImpactScore > 0) {
    suggested += 0.5 * extImpactScore;
  }
  if (extFuturePenalty) {
    suggested -= 1;
  }
  if (extDetailScore === 0) {
    suggested = Math.min(suggested, 2);
  }
  suggested = Math.max(1, Math.min(5, pythonRound(suggested)));
  result.ext_suggested_level = suggested;

  // --- 7. Urteil ---
  const diff = Math.abs(str21Level - suggested);
  result.ext_delta = diff;
  const nSources = uniqueFields.length;
  if (diff <= 1) {
    result.ext_verdict = 'ja';
    result.ext_verdict_reason = `Erweiterte Prüfung über ${nSources} Text-Quelle(n): Selbst-Rating (${str21Level}) und Vorschlag (${suggested}) stimmen weit überein (Δ=${diff}).`;
  } else if (diff === 2) {
    result.ext_verdict = 'vielleicht';
    result.ext_verdict_reason = `Erweiterte Prüfung über ${nSources} Text-Quelle(n): Selbst-Rating (${str21Level}) und Vorschlag (${suggested}) weichen mäßig ab (Δ=${diff}).`;
  } else {
    result.ext_verdict = 'nein';
    result.ext_verdict_reason = `Erweiterte Prüfung über ${nSources} Text-Quelle(n): Selbst-Rating (${str21Level}) und Vorschlag (${suggested}) weichen stark ab (Δ=${diff}).`;
  }

  // --- 8. Innovationsscore ---
  const inn = rulebasedToInnovationScore(extScopeLevel, extFuturePenalty);
  result.ext_innovation_score = inn.scoreInt;
  result.ext_innovation_score_float = pythonRound2(inn.scoreFloat);
  result.ext_innovation_detail = inn.detail;

  return result;
}

/** _rulebased_future_agenda (app.py 3048–3137). */
export function rulebasedFutureAgenda(
  combinedText: string,
  extResult: ExtPlausibilityResult,
): FutureAgendaResult {
  const textLower = combinedText ? combinedText.toLowerCase() : '';

  const agendaHits: Record<number, string[]> = {};
  for (const [agendaNumStr, keywords] of Object.entries(FUTURE_AGENDA_KEYWORDS)) {
    const hits = keywords.filter((kw) => textLower.includes(kw));
    if (hits.length > 0) {
      agendaHits[Number(agendaNumStr)] = hits;
    }
  }

  let futureAgendaPrimary: number | null = null;
  let futureAgendaPrimaryName = '';
  let futureAgendaSecondary: number[] = [];

  if (Object.keys(agendaHits).length > 0) {
    const sortedAgendas = Object.entries(agendaHits).sort(
      (a, b) => b[1].length - a[1].length,
    );
    futureAgendaPrimary = Number(sortedAgendas[0][0]);
    futureAgendaPrimaryName = FUTURE_AGENDAS[futureAgendaPrimary] ?? '';
    for (const [numStr] of sortedAgendas.slice(1, 3)) {
      const agendaNum = Number(numStr);
      if (agendaNum !== futureAgendaPrimary) {
        futureAgendaSecondary.push(agendaNum);
      }
    }
  }

  const nAgendasHit = Object.keys(agendaHits).length;
  const detailScore = extResult.ext_detail_score;
  const impactScore = extResult.ext_impact_score;
  const nSources = extResult.ext_sources.length;

  let faScore: number;
  let faReason: string;
  if (nAgendasHit === 0) {
    faScore = 1;
    faReason = 'Regelbasiert: Kein erkennbarer Bezug zu einer der TOP100-Zukunftsagenden im Text.';
  } else if (nAgendasHit === 1 && agendaHits[futureAgendaPrimary!].length <= 1) {
    faScore = 2;
    faReason = `Regelbasiert: Marginaler Bezug zur Agenda '${futureAgendaPrimaryName}' (nur einzelne Nennung).`;
  } else if (nAgendasHit === 1) {
    if (impactScore > 0 && detailScore >= 2) {
      faScore = 4;
      faReason = `Regelbasiert: Starker Beitrag zur Agenda '${futureAgendaPrimaryName}' (mehrere Belege, messbare Wirkungen).`;
    } else {
      faScore = 3;
      faReason = `Regelbasiert: Erkennbarer Beitrag zur Agenda '${futureAgendaPrimaryName}' (mehrfache Nennungen).`;
    }
  } else {
    if (impactScore > 0 && detailScore >= 2 && nSources >= 3) {
      faScore = 5;
      faReason = `Regelbasiert: Herausragender Beitrag – mehrere Agenden (primär: '${futureAgendaPrimaryName}') mit belegten Wirkungen.`;
    } else {
      faScore = 4;
      faReason = `Regelbasiert: Starker Beitrag zu mehreren Agenden (primär: '${futureAgendaPrimaryName}').`;
    }
  }

  return {
    future_agenda_score: faScore,
    future_agenda_primary: futureAgendaPrimary,
    future_agenda_primary_name: futureAgendaPrimaryName,
    future_agenda_secondary: futureAgendaSecondary,
    future_agenda_reason: faReason,
  };
}

/** _parse_employee_count (app.py 3739–3794). */
export function parseEmployeeCount(val: string | null | undefined): number | null {
  if (isNa(val)) return null;
  const s = String(val).trim();
  if (!s) return null;

  // "<50" oder "≤50" → Obergrenze nehmen
  let m = /^[<≤]\s*(\d+)/.exec(s);
  if (m) return parseInt(m[1], 10);

  // Bereich "45-50" oder "45 – 50" → Mittelpunkt
  m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(s);
  if (m) {
    const lo = parseInt(m[1], 10);
    const hi = parseInt(m[2], 10);
    return pythonRound((lo + hi) / 2);
  }

  // Deutsche Tausender-Schreibweise "2.000" → 2000
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    return parseInt(s.split('.').join(''), 10);
  }

  // Punkt-Dezimal als String "136.0" → 136 (kein Tausender-Muster);
  // Spiegel des app.py-Fixes, damit beide Parser semantisch identisch sind.
  if (/^\d+\.\d+$/.test(s)) {
    return pythonRound(parseFloat(s));
  }

  // Komma-Dezimal "130,5" → 131
  if (/^\d+,\d+$/.test(s)) {
    return pythonRound(parseFloat(s.replace(',', '.')));
  }

  // Reine Zahl
  if (/^\d+$/.test(s)) {
    return parseInt(s, 10);
  }

  // Text: erste Zahl extrahieren
  m = /\d[\d.]*/.exec(s);
  if (m) {
    const numStr = m[0];
    if (/^\d{1,3}(\.\d{3})+$/.test(numStr)) {
      return parseInt(numStr.split('.').join(''), 10);
    }
    const cleaned = numStr.split('.').join('').split(',').join('');
    const n = parseInt(cleaned, 10);
    if (!Number.isNaN(n)) return n;
  }
  return null;
}

/** _get_employee_count (app.py 3794–3811). */
export function getEmployeeCount(row: DataRow, mapping: MappingStore): number | null {
  for (const newName of ['UNN_07_DE2025', 'UNN_08_DE2024', 'UNN_09_DE2023', 'UNN_06']) {
    const orig = mapping.originalByNewName(newName);
    if (!orig) continue;
    const n = parseEmployeeCount(rowValue(row, orig));
    if (n !== null && n > 0) return n;
  }
  return null;
}

/**
 * _size_class (app.py 3811–3821) — bewusste Abweichung vom app.py-Port:
 * Klassen A/B/C (A ≤ 50, B 51–200, C > 200 Beschäftigte) analog
 * sizeClassFromCount (recoding.ts) statt der dortigen Schwellen.
 */
export function sizeClass(n: number | null): string {
  if (n === null) return 'unbekannt';
  for (const sc of SIZE_CLASSES) {
    if (sc.min <= n && n <= sc.max) return sc.key;
  }
  return 'unbekannt';
}
