import { chatCompletions, isLlmEnabled, LLM_DEFAULTS, type ChatMessage } from './llm';
import { evaluatePlausibilityLlm, type EvaluateLlmResult } from './evaluate';
import { isLlmRelevantRow } from './llm-filter';
import { LLM_PROVIDER } from './normalize';
import { getEmployeeCount, sizeClass, type DataRow } from './rulebased';
import { buildJuryUserPrompt, JURY_SYSTEM_PROMPT, type JuryCaseData } from './prompts';
import { rowValue, MappingStore } from './mapping';
import { cleanRaw } from './scoring/recoding';
import {
  FUTURE_AGENDA_SCORE_LABELS,
  SIZE_CLASSES,
  STR21_LEVEL_LABELS,
} from './constants';

// ---------------------------------------------------------------------------
// Typen (Parität zum JSON-Response von /api/gesamtergebnis/run)
// ---------------------------------------------------------------------------

export interface OverallProgress {
  running: boolean;
  phase: 'idle' | 'evaluating' | 'justifying' | 'done' | 'error';
  current: number;
  total: number;
  n_evaluated: number;
  n_max_scorers: number;
  n_justified: number;
  n_to_justify: number;
  current_fall_id: string;
  current_company: string;
  started_at: number;
  elapsed: number;
  error: string | null;
}

export interface OverallCase extends EvaluateLlmResult {
  fall_id: string;
  /** Eindeutiger Fall-Schlüssel (Quelldatei::Antwort-ID) — Antwort-IDs kollidieren zwischen Fragebögen */
  case_key: string;
  company: string;
  str21_label: string;
  scope_label: string;
  suggested_label: string;
  future_agenda_score_label: string;
  n_employees: number | null;
  size_class: string;
  size_class_label: string;
  jury_begründung?: string;
}

export interface OverallRanking {
  label: string;
  desc: string;
  n_total: number;
  ranking: OverallCase[];
}

export interface OverallSummary {
  n_total_cases: number;
  n_evaluated: number;
  n_max_scorers: number;
  justification_mode: string;
  n_justified: number;
  max_score: number;
  elapsed: number;
  llm_available: boolean;
  llm_model: string;
  llm_provider: string;
}

export interface OverallResult {
  summary: OverallSummary;
  rankings: Record<string, OverallRanking>;
  justifications: Record<string, string>;
  justified_cases: OverallCase[];
  justified_by_class: Record<string, { label: string; desc: string; n_total: number; cases: OverallCase[] }>;
  all_cases: OverallCase[];
  verdict_counts: { ja: number; vielleicht: number; nein: number; nicht_pruefbar: number };
}

// ---------------------------------------------------------------------------
// Jury-Begründung (Parität zu _build_jury_justification, app.py 3821–3892)
// ---------------------------------------------------------------------------

async function buildJuryJustification(
  c: OverallCase,
  row: DataRow,
  mapping: MappingStore,
): Promise<string> {
  const str22Orig = mapping.originalByNewName('STR_22');
  let str22Text = '';
  if (str22Orig) {
    const v = rowValue(row, str22Orig);
    if (v != null && String(v).trim() !== '') {
      str22Text = String(v).trim().slice(0, 1500);
    }
  }

  const data: JuryCaseData = {
    fallId: c.fall_id,
    company: c.company,
    innovationScore: c.innovation_score,
    innovationScoreFloat: c.innovation_score_float,
    innovationType: c.innovation_type ?? '',
    innovationNovelty: c.innovation_novelty ?? '',
    scopeLevel: c.scope_level,
    suggestedReason: c.suggested_reason ?? '',
    str22Text,
  };

  // Ohne LLM-Proxy keine Jury-Begründung möglich (chatCompletions würde
  // werfen). Klarer Hinweis statt technischem Fehler-Text.
  if (!isLlmEnabled()) {
    return 'Keine Begründung verfügbar — die Jury-Begründung erfordert die KI-Auswertung, die in dieser Konfiguration nicht aktiviert ist.';
  }

  try {
    const messages: ChatMessage[] = [
      { role: 'system', content: JURY_SYSTEM_PROMPT },
      { role: 'user', content: buildJuryUserPrompt(data) },
    ];
    return (await chatCompletions(messages)).trim();
  } catch (e) {
    return `[Begründung konnte nicht generiert werden: ${(e as Error).message ?? String(e)}]`;
  }
}

// ---------------------------------------------------------------------------
// Gesamtauswertung (Parität zu gesamtergebnis_run, app.py 3892–4168)
// ---------------------------------------------------------------------------

export function initialProgress(): OverallProgress {
  return {
    running: false,
    phase: 'idle',
    current: 0,
    total: 0,
    n_evaluated: 0,
    n_max_scorers: 0,
    n_justified: 0,
    n_to_justify: 0,
    current_fall_id: '',
    current_company: '',
    started_at: 0,
    elapsed: 0,
    error: null,
  };
}

export async function runGesamtergebnis(
  rows: DataRow[],
  mapping: MappingStore,
  onProgress?: (p: OverallProgress) => void,
): Promise<OverallResult> {
  if (rows.length === 0) {
    throw new Error('Kein Datensatz geladen.');
  }

  const sys01Orig = mapping.originalByNewName('SYS_01');
  const unn01Orig = mapping.originalByNewName('UNN_01');
  const str21Orig = mapping.originalByNewName('STR_21');
  const str22Orig = mapping.originalByNewName('STR_22');

  if (!sys01Orig || !str21Orig || !str22Orig) {
    throw new Error('Erforderliche Variablen nicht im Mapping gefunden.');
  }

  const t0 = Date.now();
  // Nutzer-Entscheidung: Die KI-Auswertung erfasst ausschließlich
  // abgeschickte Fragebögen echter Unternehmen (keine Test-Datensätze,
  // keine Entwürfe ohne Absende-Datum) — dieselbe Datenbasis wie das
  // regelbasierte Scoring.
  const relevantRows = rows.filter((r) => isLlmRelevantRow(r, mapping));
  if (relevantRows.length === 0) {
    throw new Error('Kein abgeschickter Fragebogen eines echten Unternehmens gefunden.');
  }
  const nTotal = relevantRows.length;

  const progress = initialProgress();
  progress.running = true;
  progress.phase = 'evaluating';
  progress.total = nTotal;
  progress.started_at = t0;
  const report = () => {
    progress.elapsed = Math.round(((Date.now() - t0) / 1000) * 10) / 10;
    onProgress?.({ ...progress });
  };
  report();

  // --- Alle Fälle bewerten ---
  const allCases: OverallCase[] = [];
  const caseRows: DataRow[] = [];
  // evalCount zählt nur relevante Zeilen (Fortschritt), während rowIndex über
  // das VOLLE rows-Array läuft — gleiche Index-Basis wie scoring/compute.ts,
  // damit row-N-Fallback-Schlüssel beider Seiten identisch bleiben.
  let evalCount = 0;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    if (!isLlmRelevantRow(row, mapping)) continue;
    const fallIdVal = sys01Orig ? rowValue(row, sys01Orig) : undefined;
    const companyVal = unn01Orig ? rowValue(row, unn01Orig) : undefined;
    const fallId = cleanRaw(fallIdVal) ?? '';
    const company = companyVal != null ? String(companyVal) : '';
    // Quelldatei + Antwort-ID = eindeutiger Fall-Schlüssel (IDs kollidieren
    // zwischen altem und neuem Fragebogen). Gleicher Aufbau wie in
    // scoring/compute.ts: cleanRaw-Normalisierung + Index im vollen Array.
    const sourceFile = String(row['__source_file'] ?? 'Unbekannte Datei');
    const caseKey = `${sourceFile}::${fallId || `row-${rowIndex}`}`;
    const str21Val = str21Orig ? rowValue(row, str21Orig) : undefined;
    const str22Val = str22Orig ? rowValue(row, str22Orig) : undefined;

    progress.current = evalCount;
    progress.current_fall_id = fallId;
    progress.current_company = company;
    report();

    const ev = await evaluatePlausibilityLlm(fallId, company, str21Val, str22Val, row, mapping);
    const nEmp = getEmployeeCount(row, mapping);
    const sc = sizeClass(nEmp);
    const scMeta = SIZE_CLASSES.find((s) => s.key === sc) ?? null;
    const scLabel = scMeta ? scMeta.label : (sc === 'unbekannt' ? 'Unbekannte Größenklasse' : sc);

    allCases.push({
      ...ev,
      fall_id: fallId,
      case_key: caseKey,
      company: company,
      str21_label: STR21_LEVEL_LABELS[ev.str21_level ?? -1] ?? '',
      scope_label: STR21_LEVEL_LABELS[ev.scope_level ?? -1] ?? '',
      suggested_label: STR21_LEVEL_LABELS[ev.suggested_level ?? -1] ?? '',
      future_agenda_score_label: FUTURE_AGENDA_SCORE_LABELS[ev.future_agenda_score ?? -1] ?? '',
      n_employees: nEmp,
      size_class: sc,
      size_class_label: scLabel,
    });
    caseRows.push(row);

    evalCount += 1;
    progress.n_evaluated = evalCount;
    report();
  }

  // Nur bewertete Fälle (mit Innovationsscore) für Ranking berücksichtigen.
  // Die Zukunftsagenda fließt nicht in die Bewertung ein.
  const evaluated = allCases.filter((c) => c.innovation_score !== null);

  // --- verdict_counts ---
  const verdictCounts = { ja: 0, vielleicht: 0, nein: 0, nicht_pruefbar: 0 };
  for (const c of allCases) {
    if (c.verdict === 'ja') verdictCounts.ja += 1;
    else if (c.verdict === 'nein') verdictCounts.nein += 1;
    else if (c.verdict === 'vielleicht') verdictCounts.vielleicht += 1;
    else verdictCounts.nicht_pruefbar += 1;
  }

  // --- Höchstpunktzahl-Check ---
  const maxScore = 5;
  const maxScorers = evaluated.filter((c) => c.innovation_score === maxScore);

  // --- Pro Größenklasse: Top3 + Ties ermitteln ---
  const justificationMode = 'top3_per_class';
  const justifiedByClass: Record<string, OverallCase[]> = {};
  const toJustify: OverallCase[] = [];

  for (const sc of SIZE_CLASSES) {
    const key = sc.key;
    const casesInClass = allCases
      .filter((c) => c.size_class === key && c.innovation_score !== null)
      .sort((a, b) => (b.innovation_score ?? 0) - (a.innovation_score ?? 0));
    if (casesInClass.length === 0) continue;
    const thresholdIdx = Math.min(2, casesInClass.length - 1);
    const thresholdScore = casesInClass[thresholdIdx].innovation_score ?? 0;
    const topWithTies = casesInClass.filter((c) => (c.innovation_score ?? 0) >= thresholdScore);
    justifiedByClass[key] = topWithTies;
    toJustify.push(...topWithTies);
  }

  // Fälle mit unbekannter Größenklasse analog behandeln (Top 3 + Ties),
  // sofern sie einen Innovationsscore haben.
  const unknownJustified = allCases
    .filter((c) => c.size_class === 'unbekannt' && c.innovation_score !== null)
    .sort((a, b) => (b.innovation_score ?? 0) - (a.innovation_score ?? 0));
  if (unknownJustified.length > 0) {
    const thresholdIdx = Math.min(2, unknownJustified.length - 1);
    const thresholdScore = unknownJustified[thresholdIdx].innovation_score ?? 0;
    const topWithTies = unknownJustified.filter((c) => (c.innovation_score ?? 0) >= thresholdScore);
    justifiedByClass['unbekannt'] = topWithTies;
    toJustify.push(...topWithTies);
  }

  // Fortschritt: Jury-Begründungs-Phase
  progress.phase = 'justifying';
  progress.n_max_scorers = maxScorers.length;
  progress.n_to_justify = toJustify.length;
  progress.n_justified = 0;
  report();

  // --- Jury-Begründungen generieren ---
  const justifications: Record<string, string> = {};
  for (const c of toJustify) {
    progress.current_fall_id = c.fall_id;
    progress.current_company = c.company;
    report();

    const row = caseRows[allCases.indexOf(c)];
    const just = await buildJuryJustification(c, row, mapping);
    justifications[c.case_key] = just;
    c.jury_begründung = just;
    progress.n_justified += 1;
    report();
  }

  // --- Nach Größenklasse gruppieren und ranken ---
  const rankings: Record<string, OverallRanking> = {};
  for (const sc of SIZE_CLASSES) {
    const key = sc.key;
    const casesInClass = evaluated
      .filter((c) => c.size_class === key)
      .sort((a, b) => (b.innovation_score ?? 0) - (a.innovation_score ?? 0));
    rankings[key] = {
      label: sc.label,
      desc: sc.desc,
      n_total: casesInClass.length,
      ranking: casesInClass,
    };
  }

  // Unbekannte Größenklasse (falls vorhanden)
  const unknown = evaluated
    .filter((c) => c.size_class === 'unbekannt')
    .sort((a, b) => (b.innovation_score ?? 0) - (a.innovation_score ?? 0));
  if (unknown.length > 0) {
    rankings['unbekannt'] = {
      label: 'Unbekannte Größenklasse',
      desc: 'Beschäftigtenzahl nicht ermittelbar',
      n_total: unknown.length,
      ranking: unknown,
    };
  }

  // --- justified_by_class für Frontend aufbereiten ---
  const justifiedClassData: Record<string, { label: string; desc: string; n_total: number; cases: OverallCase[] }> = {};
  for (const sc of SIZE_CLASSES) {
    const key = sc.key;
    const cases = justifiedByClass[key] ?? [];
    if (cases.length === 0) continue;
    justifiedClassData[key] = {
      label: sc.label,
      desc: sc.desc,
      n_total: cases.length,
      cases,
    };
  }

  // Unbekannte Größenklasse ergänzen — die Schleife oben iteriert nur SIZE_CLASSES.
  const unknownCases = justifiedByClass['unbekannt'] ?? [];
  if (unknownCases.length > 0) {
    justifiedClassData['unbekannt'] = {
      label: 'Unbekannte Größenklasse',
      desc: 'Beschäftigtenzahl nicht ermittelbar',
      n_total: unknownCases.length,
      cases: unknownCases,
    };
  }

  // --- Zusammenfassung ---
  const elapsed = Math.round(((Date.now() - t0) / 1000) * 10) / 10;
  const summary: OverallSummary = {
    n_total_cases: allCases.length,
    n_evaluated: evaluated.length,
    n_max_scorers: maxScorers.length,
    justification_mode: justificationMode,
    n_justified: toJustify.length,
    max_score: maxScore,
    elapsed,
    llm_available: isLlmEnabled(),
    llm_model: LLM_DEFAULTS.model,
    llm_provider: LLM_PROVIDER,
  };

  progress.running = false;
  progress.phase = 'done';
  progress.elapsed = elapsed;
  report();

  return {
    summary,
    rankings,
    justifications,
    justified_cases: toJustify,
    justified_by_class: justifiedClassData,
    all_cases: allCases,
    verdict_counts: verdictCounts,
  };
}
