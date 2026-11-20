import { describe, expect, it } from 'vitest';
import { computeAwards } from '../awards';
import type { OverallCase, OverallResult } from '../overall';
import type { EvaluateLlmResult } from '../evaluate';

function makeCase(partial: Partial<OverallCase> & { case_key: string; company: string }): OverallCase {
  const base: EvaluateLlmResult = {
    llm_used: true,
    llm_model: 'test',
    llm_provider: 'test',
    llm_cached: false,
    llm_error: '',
    innovation_type: '',
    innovation_novelty: '',
    innovation_novelty_reason: '',
    scope_level: null,
    scope_reason: '',
    future_orientation: '',
    future_reason: '',
    suggested_level: null,
    suggested_reason: '',
    verdict: 'ja',
    verdict_reason: '',
    future_agenda_score: null,
    future_agenda_primary: null,
    future_agenda_primary_name: '',
    future_agenda_secondary: [],
    future_agenda_reason: '',
    innovation_score: null,
    innovation_score_float: null,
    innovation_detail: {},
    final_score: null,
    sources: [],
    n_sources: 0,
    combined_length: 0,
    str21_raw: '',
    str21_level: null,
    str22_text: '',
    str22_preview: '',
    str22_length: 0,
    str17_text: '',
  };
  return {
    ...base,
    fall_id: partial.case_key,
    str21_label: '',
    scope_label: '',
    suggested_label: '',
    future_agenda_score_label: '',
    n_employees: null,
    size_class: 'A',
    size_class_label: 'Klasse A',
    ...partial,
  };
}

function makeResult(cases: OverallCase[]): OverallResult {
  return {
    summary: {
      n_total_cases: cases.length,
      n_evaluated: cases.filter((c) => c.innovation_score != null).length,
      n_max_scorers: 0,
      justification_mode: '',
      n_justified: 0,
      max_score: 5,
      elapsed: 0,
      llm_available: true,
      llm_model: 'test',
      llm_provider: 'test',
    },
    rankings: {},
    justifications: {},
    justified_cases: [],
    justified_by_class: {},
    all_cases: cases,
    verdict_counts: { ja: 0, vielleicht: 0, nein: 0, nicht_pruefbar: 0 },
  };
}

describe('computeAwards', () => {
  it('filtert Fälle ohne KI-Bewertung oder ohne primäre Agenda heraus', () => {
    const result = makeResult([
      makeCase({ case_key: 'a::1', company: 'A GmbH', innovation_score: 5, future_agenda_primary: 1 }),
      makeCase({ case_key: 'a::2', company: 'B GmbH', innovation_score: null, future_agenda_primary: 1 }),
      makeCase({ case_key: 'a::3', company: 'C GmbH', innovation_score: 4, future_agenda_primary: null }),
    ]);
    const awards = computeAwards(result);
    expect(awards.n_total_cases).toBe(3);
    expect(awards.n_evaluated).toBe(1);
    expect(awards.fields).toHaveLength(7);
    expect(awards.fields[0].n_cases).toBe(1);
    expect(awards.fields[0].top_innovation[0].company).toBe('A GmbH');
  });

  it('sortiert Preis A nach Innovationsscore absteigend mit Agenda-Score als Tie-Breaker', () => {
    const result = makeResult([
      makeCase({ case_key: 'a::1', company: 'Alpha GmbH', innovation_score: 4, innovation_score_float: 4.2, future_agenda_primary: 2, future_agenda_score: 3 }),
      makeCase({ case_key: 'a::2', company: 'Beta GmbH', innovation_score: 4, innovation_score_float: 4.8, future_agenda_primary: 2, future_agenda_score: 2 }),
      makeCase({ case_key: 'a::3', company: 'Gamma GmbH', innovation_score: 5, innovation_score_float: 4.9, future_agenda_primary: 2, future_agenda_score: 1 }),
    ]);
    const awards = computeAwards(result);
    const field2 = awards.fields.find((f) => f.field === 2)!;
    expect(field2.n_cases).toBe(3);
    expect(field2.top_innovation.map((e) => e.company)).toEqual([
      'Gamma GmbH',
      'Beta GmbH',
      'Alpha GmbH',
    ]);
    expect(field2.top_innovation.map((e) => e.rank)).toEqual([1, 2, 3]);
  });

  it('sortiert Preis B nach Agenda-Score absteigend mit Innovationsscore als Tie-Breaker', () => {
    const result = makeResult([
      makeCase({ case_key: 'a::1', company: 'Alpha GmbH', innovation_score: 5, future_agenda_primary: 3, future_agenda_score: 3 }),
      makeCase({ case_key: 'a::2', company: 'Beta GmbH', innovation_score: 3, future_agenda_primary: 3, future_agenda_score: 4 }),
      makeCase({ case_key: 'a::3', company: 'Gamma GmbH', innovation_score: 4, future_agenda_primary: 3, future_agenda_score: 3 }),
    ]);
    const awards = computeAwards(result);
    const field3 = awards.fields.find((f) => f.field === 3)!;
    expect(field3.top_contribution.map((e) => e.company)).toEqual([
      'Beta GmbH',
      'Alpha GmbH',
      'Gamma GmbH',
    ]);
  });

  it('bricht Gleichstände deterministisch über den Firmennamen', () => {
    const result = makeResult([
      makeCase({ case_key: 'a::1', company: 'Zeta GmbH', innovation_score: 4, future_agenda_primary: 4, future_agenda_score: 4 }),
      makeCase({ case_key: 'a::2', company: 'Aaa GmbH', innovation_score: 4, future_agenda_primary: 4, future_agenda_score: 4 }),
    ]);
    const awards = computeAwards(result);
    const field4 = awards.fields.find((f) => f.field === 4)!;
    expect(field4.top_innovation[0].company).toBe('Aaa GmbH');
    expect(field4.top_contribution[0].company).toBe('Aaa GmbH');
  });

  it('begrenzt die Top-Listen auf 5 Einträge je Feld', () => {
    const cases: OverallCase[] = Array.from({ length: 8 }, (_, i) =>
      makeCase({
        case_key: `a::${i + 1}`,
        company: `Firma ${i + 1}`,
        innovation_score: 5 - i * 0.5,
        innovation_score_float: 5 - i * 0.5,
        future_agenda_primary: 5,
        future_agenda_score: 5 - i * 0.5,
      }),
    );
    const awards = computeAwards(makeResult(cases));
    const field5 = awards.fields.find((f) => f.field === 5)!;
    expect(field5.n_cases).toBe(8);
    expect(field5.top_innovation).toHaveLength(5);
    expect(field5.top_contribution).toHaveLength(5);
    expect(field5.top_innovation[0].company).toBe('Firma 1');
  });

  it('liefert für leere Felder leere Listen und Null-Fallzahl', () => {
    const result = makeResult([
      makeCase({ case_key: 'a::1', company: 'A GmbH', innovation_score: 5, future_agenda_primary: 7 }),
    ]);
    const awards = computeAwards(result);
    const emptyField = awards.fields.find((f) => f.field === 1)!;
    expect(emptyField.n_cases).toBe(0);
    expect(emptyField.top_innovation).toEqual([]);
    expect(emptyField.top_contribution).toEqual([]);
    const field7 = awards.fields.find((f) => f.field === 7)!;
    expect(field7.n_cases).toBe(1);
  });
});
