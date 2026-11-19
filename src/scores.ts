/**
 * Innovationsscore-Berechnung.
 * Port von _compute_innovation_score / _rulebased_to_innovation_score (app.py).
 */

import { FUTURE_ORIENT_SCORES, INNOVATION_WEIGHTS, NOVELTY_SCORES } from './constants';

/**
 * Python-round()-Semantik (Banker's Rounding, round-half-to-even).
 * JS Math.round rundet .5 immer auf — Python zur geraden Zahl.
 * Nur für positive Werte benötigt (Scores, Level, Beschäftigtenzahlen).
 */
export function pythonRound(x: number): number {
  if (Math.abs(x % 1) === 0.5) {
    const f = Math.floor(x);
    return f % 2 === 0 ? f : f + 1;
  }
  return Math.round(x);
}

/** round(x, 2) wie in Python (Float-Arithmetik macht exakte .xx5 praktisch unmöglich). */
export function pythonRound2(x: number): number {
  return Math.round(x * 100) / 100;
}

export interface InnovationDetailEntry {
  label: string;
  value: number;
  weight: number;
}

export interface InnovationScoreResult {
  scoreFloat: number;
  scoreInt: number;
  detail: Record<string, InnovationDetailEntry>;
}

/**
 * Berechnet den Innovationsscore (1–5) aus 3 Teilaspekten:
 * Neuheit (0.40), Wirkungsbreite (0.40), Zukunftsorientierung (0.20).
 * Der zurückgegebene Float ist geclampt, NICHT gerundet —
 * Rundung erfolgt an den Aufrufstellen (round(x, 2)).
 */
export function computeInnovationScore(
  novelty: string,
  scopeLevel: number | null,
  futureOrient: string,
): InnovationScoreResult {
  const detail: Record<string, InnovationDetailEntry> = {};

  const nVal = NOVELTY_SCORES[novelty] ?? 2.0;
  detail['neuheit'] = { label: novelty || '–', value: nVal, weight: INNOVATION_WEIGHTS.novelty };

  let sVal = 3.0;
  if (scopeLevel !== null && scopeLevel !== undefined) {
    const parsed = Number(scopeLevel);
    if (!Number.isNaN(parsed)) sVal = parsed;
  }
  sVal = Math.min(5.0, Math.max(1.0, sVal));
  detail['scope'] = { label: scopeLevel !== null && scopeLevel !== undefined ? String(scopeLevel) : '–', value: sVal, weight: INNOVATION_WEIGHTS.scope };

  const fVal = FUTURE_ORIENT_SCORES[futureOrient] ?? 3.0;
  detail['zukunft'] = { label: futureOrient || '–', value: fVal, weight: INNOVATION_WEIGHTS.future };

  let score =
    INNOVATION_WEIGHTS.novelty * nVal +
    INNOVATION_WEIGHTS.scope * sVal +
    INNOVATION_WEIGHTS.future * fVal;
  score = Math.min(5.0, Math.max(1.0, score));

  const scoreInt = Math.max(1, Math.min(5, pythonRound(score)));

  return { scoreFloat: score, scoreInt, detail };
}

/**
 * Regelbasierter Innovationsscore (Fallback ohne LLM).
 * Port von _rulebased_to_innovation_score — has_text ist im Original ein No-Op
 * und wurde weggelassen.
 */
export function rulebasedToInnovationScore(
  scopeLevel: number | null,
  futurePenalty: boolean,
): InnovationScoreResult {
  const futureLabel = futurePenalty ? 'dominant' : 'keine';
  const noveltyLabel = 'nicht erkennbar';
  return computeInnovationScore(noveltyLabel, scopeLevel, futureLabel);
}
