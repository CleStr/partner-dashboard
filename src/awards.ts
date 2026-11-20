import { FUTURE_AGENDAS } from './constants';
import type { OverallCase, OverallResult } from './overall';

// ---------------------------------------------------------------------------
// Sonderpreisvergabe — Zukunftsagenda
//
// Die Zukunftsagenda fließt NICHT in die Gesamtbewertung ein (final_score =
// innovation_score). Stattdessen stiftet sie zwei Sonderpreise je Feld der
// sieben TOP100-Zukunftsagenden:
//
//   (A) Innovationsstärkstes Unternehmen im Feld:
//       höchster KI-Innovationsscore (1–5) unter allen Unternehmen, deren
//       PRIMÄRE Zukunftsagenda das Feld ist.
//
//   (B) Stärkster einzelner Innovationsbeitrag im Feld:
//       höchster Zukunftsagenda-Score (1–5) — d. h. der belegbar stärkste
//       Beitrag der Innovation zu genau diesem Thema.
//
// Datenbasis: OverallResult.all_cases (KI-Jury-Auswertung). Fälle ohne
// KI-Bewertung (innovation_score = null) bleiben unberücksichtigt.
// ---------------------------------------------------------------------------

export interface AwardEntry {
  rank: number;
  case_key: string;
  fall_id: string;
  company: string;
  size_class_label: string;
  /** KI-Innovationsscore 1–5 (Wirkung der Innovation) */
  innovation_score: number | null;
  innovation_score_float: number | null;
  /** Zukunftsagenda-Score 1–5 (Beitragsstärke zum Feld) */
  future_agenda_score: number | null;
  future_agenda_reason: string;
}

export interface AgendaFieldResult {
  /** Feld-Nummer der Zukunftsagenda (1–7) */
  field: number;
  label: string;
  /** Fälle mit diesem Feld als primärer Agenda (bewertet) */
  n_cases: number;
  /** (A) Top 5: innovationsstärkste Unternehmen im Feld */
  top_innovation: AwardEntry[];
  /** (B) Top 5: stärkste einzelne Innovationsbeiträge im Feld */
  top_contribution: AwardEntry[];
}

export interface AwardsResult {
  n_total_cases: number;
  /** Fälle mit abgeschlossener KI-Bewertung (innovation_score ≠ null) */
  n_evaluated: number;
  fields: AgendaFieldResult[];
  computed_at: string;
}

const TOP_N = 5;

function innovationValue(c: OverallCase): number {
  return c.innovation_score_float ?? c.innovation_score ?? -1;
}

function toEntry(c: OverallCase, rank: number): AwardEntry {
  return {
    rank,
    case_key: c.case_key,
    fall_id: c.fall_id,
    company: c.company || '–',
    size_class_label: c.size_class_label,
    innovation_score: c.innovation_score,
    innovation_score_float: c.innovation_score_float,
    future_agenda_score: c.future_agenda_score,
    future_agenda_reason: c.future_agenda_reason ?? '',
  };
}

/**
 * Berechnet die Sonderpreis-Ergebnisse aus der KI-Jury-Auswertung.
 * Sortierung (A): Innovationsscore absteigend, dann Zukunftsagenda-Score
 * absteigend, dann Firmenname aufsteigend (stabil, deterministisch).
 * Sortierung (B): Zukunftsagenda-Score absteigend, dann Innovationsscore
 * absteigend, dann Firmenname aufsteigend.
 */
export function computeAwards(result: OverallResult): AwardsResult {
  const evaluated = result.all_cases.filter(
    (c) => c.innovation_score != null && c.future_agenda_primary != null,
  );

  const fields: AgendaFieldResult[] = Object.entries(FUTURE_AGENDAS).map(
    ([key, label]) => {
      const field = Number(key);
      const inField = evaluated.filter((c) => c.future_agenda_primary === field);

      const topInnovation = [...inField]
        .sort(
          (a, b) =>
            innovationValue(b) - innovationValue(a) ||
            (b.future_agenda_score ?? -1) - (a.future_agenda_score ?? -1) ||
            (a.company || '').localeCompare(b.company || '', 'de'),
        )
        .slice(0, TOP_N)
        .map((c, i) => toEntry(c, i + 1));

      const topContribution = [...inField]
        .sort(
          (a, b) =>
            (b.future_agenda_score ?? -1) - (a.future_agenda_score ?? -1) ||
            innovationValue(b) - innovationValue(a) ||
            (a.company || '').localeCompare(b.company || '', 'de'),
        )
        .slice(0, TOP_N)
        .map((c, i) => toEntry(c, i + 1));

      return {
        field,
        label,
        n_cases: inField.length,
        top_innovation: topInnovation,
        top_contribution: topContribution,
      };
    },
  );

  return {
    n_total_cases: result.all_cases.length,
    n_evaluated: evaluated.length,
    fields,
    computed_at: new Date().toISOString(),
  };
}
