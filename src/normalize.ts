/**
 * Normalisierung des geparsten LLM-Ergebnisses.
 * Port von _normalize_llm_result (app.py).
 */

import { FUTURE_AGENDAS } from './constants';
import { computeInnovationScore, pythonRound2 } from './scores';
import { LLM_DEFAULTS } from './llm';

export interface NormalizedLlmResult {
  llm_model: string;
  llm_provider: string;
  innovation_type: string;
  innovation_novelty: string;
  innovation_novelty_reason: string;
  scope_level: number | null;
  scope_reason: string;
  future_orientation: string;
  future_reason: string;
  suggested_level: number | null;
  suggested_reason: string;
  verdict: 'ja' | 'vielleicht' | 'nein';
  verdict_reason: string;
  future_agenda_score: number | null;
  future_agenda_primary: number | null;
  future_agenda_primary_name: string;
  future_agenda_secondary: number[];
  future_agenda_reason: string;
  innovation_score: number | null;
  innovation_score_float: number | null;
  innovation_detail: Record<string, { label: string; value: number; weight: number }>;
  final_score: number | null;
}

/** LLM_PROVIDER wie im Original (app.py) – Partner-App läuft über FhGenie. */
export const LLM_PROVIDER = 'FhGenie';

/**
 * Python-int()-Semantik: int(3.7)=3, int("3")=3, int("3.7")→ValueError→None,
 * int(None)→TypeError→None, int(True)=1.
 */
function pyInt(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!/^[+-]?\d+$/.test(s)) return null;
    const n = Number.parseInt(s, 10);
    return Number.isNaN(n) ? null : n;
  }
  return null;
}

function clamp(v: unknown, lo = 1, hi = 5): number | null {
  const n = pyInt(v);
  if (n === null) return null;
  return Math.max(lo, Math.min(hi, n));
}

function clampAgenda(v: unknown): number | null {
  const n = pyInt(v);
  if (n === null) return null;
  return n >= 1 && n <= 7 ? n : null;
}

/**
 * Normalisiert das geparste LLM-Ergebnis in ein einheitliches Objekt.
 * Stellt sicher, dass alle Felder vorhanden sind und die Werte in den
 * erwarteten Bereichen liegen.
 */
export function normalizeLlmResult(
  parsed: Record<string, unknown>,
  str21Level: number | null,
): NormalizedLlmResult {
  const suggested = clamp(parsed['suggested_level']);
  const scope = clamp(parsed['scope_level']);
  const futureAgendaScore = clamp(parsed['future_agenda_score']);

  // Verdict konsistent aus Delta zwischen Selbst-Rating und Vorschlag ableiten.
  // So wird sichergestellt, dass das Urteil immer zum Vorschlags-Level passt,
  // auch wenn das LLM selbst ein inkonsistentes verdict liefert.
  const llmVerdict = String(parsed['verdict'] ?? '').trim().toLowerCase();
  let verdict: 'ja' | 'vielleicht' | 'nein';
  if (suggested !== null && str21Level !== null) {
    const diff = Math.abs(str21Level - suggested);
    verdict = diff <= 1 ? 'ja' : diff === 2 ? 'vielleicht' : 'nein';
  } else if (llmVerdict === 'ja' || llmVerdict === 'vielleicht' || llmVerdict === 'nein') {
    verdict = llmVerdict;
  } else {
    verdict = 'vielleicht';
  }

  // Zukunftsagenda: primäre/sekundäre Agenden validieren (1-7)
  let futureAgendaPrimary = clampAgenda(parsed['future_agenda_primary']);
  let futureAgendaPrimaryName: string | null = null;
  if (futureAgendaPrimary !== null) {
    futureAgendaPrimaryName = FUTURE_AGENDAS[futureAgendaPrimary] ?? '';
  } else if (parsed['future_agenda_primary_name']) {
    // Wenn das LLM nur den Namen liefert, versuche diesen zu matchen
    const name = String(parsed['future_agenda_primary_name'] ?? '').trim().toLowerCase();
    for (const [num, label] of Object.entries(FUTURE_AGENDAS)) {
      const labelLower = label.toLowerCase();
      if (labelLower.includes(name) || name.includes(labelLower)) {
        futureAgendaPrimary = Number(num);
        futureAgendaPrimaryName = label;
        break;
      }
    }
  }

  // Sekundäre Agenden als Liste
  let secondaryRaw: unknown = parsed['future_agenda_secondary'] ?? [];
  if (!Array.isArray(secondaryRaw)) {
    secondaryRaw = secondaryRaw ? [secondaryRaw] : [];
  }
  const futureAgendaSecondary: number[] = [];
  for (const s of secondaryRaw as unknown[]) {
    const n = clampAgenda(s);
    if (n !== null && n !== futureAgendaPrimary && !futureAgendaSecondary.includes(n)) {
      futureAgendaSecondary.push(n);
    }
  }

  // Innovationsscore aus den 3 Teilaspekten berechnen.
  // WICHTIG: Wenn das Urteil "ja" lautet (Selbst-Rating gerechtfertigt),
  // wird das Selbst-Rating (str21_level) als Scope verwendet – nicht der
  // LLM-eigene Scope-Vorschlag.
  let scopeForScore = scope;
  if (verdict === 'ja' && str21Level !== null) {
    scopeForScore = str21Level;
  }
  const inn = computeInnovationScore(
    String(parsed['innovation_novelty'] ?? '').trim().toLowerCase(),
    scopeForScore,
    String(parsed['future_orientation'] ?? '').trim().toLowerCase(),
  );

  // Endergebnis: Produkt aus Innovationsscore und Zukunftsagenda-Score (1-25).
  let finalScore: number | null = null;
  if (futureAgendaScore !== null) {
    finalScore = inn.scoreInt * futureAgendaScore;
  }

  return {
    llm_model: LLM_DEFAULTS.model,
    llm_provider: LLM_PROVIDER,
    innovation_type: String(parsed['innovation_type'] ?? ''),
    innovation_novelty: String(parsed['innovation_novelty'] ?? '').trim().toLowerCase(),
    innovation_novelty_reason: String(parsed['innovation_novelty_reason'] ?? ''),
    scope_level: scope,
    scope_reason: String(parsed['scope_reason'] ?? ''),
    future_orientation: String(parsed['future_orientation'] ?? '').trim().toLowerCase(),
    future_reason: String(parsed['future_reason'] ?? ''),
    suggested_level: suggested,
    suggested_reason: String(parsed['suggested_reason'] ?? ''),
    verdict,
    verdict_reason: String(parsed['verdict_reason'] ?? ''),
    future_agenda_score: futureAgendaScore,
    future_agenda_primary: futureAgendaPrimary,
    future_agenda_primary_name: futureAgendaPrimaryName ?? '',
    future_agenda_secondary: futureAgendaSecondary,
    future_agenda_reason: String(parsed['future_agenda_reason'] ?? ''),
    innovation_score: inn.scoreInt,
    innovation_score_float: pythonRound2(inn.scoreFloat),
    innovation_detail: inn.detail,
    final_score: finalScore,
  };
}
