/**
 * Berechnungs-Pipeline (§13 Punkte 3–5, „stabiler Kern zuerst").
 *
 * rows → records (Test-Ausschluss, Dubletten, Größenklasse, Vollständigkeit)
 *      → M1-A/B/C → M2 (Perzentile je Größenklasse) → M3 (vorläufig)
 *      → 3 Gesamtmodelle → Ränge je Größenklasse → Robustheit → Status
 *
 * Alle Berechnungen laufen im RAM (kein Server-Roundtrip).
 */

import type {
  CompanyRecord,
  CompanyStatus,
  GFScore,
  IndexResult,
  M1CStats,
  M1Result,
  M2IndicatorResult,
  M2Result,
  M3Result,
  Robustness,
  ScoredCompany,
  ScoringResult,
  StatusInfo,
} from './model';
import {
  GESTALTUNGSFELDER,
  KANN_VARS,
  M1_ITEMS,
  M2_VARIABLES,
  M3_CONTEXT_VARS,
  TEST_DATASET_PATTERNS,
} from './items';
import {
  cleanRaw,
  parseEmployeeCount,
  parsePercent,
  patentAverage,
  recodeM1,
  recodeM3,
} from './recoding';
import { percentileRanks } from './percentile';
import {
  DEFAULT_CONFIG,
  M2_INDICATORS,
  WEIGHT_MODELS,
  type ScoringConfig,
} from './config';
import { runPlausibilityChecks } from './plausibility';
import { rowValue as mappingRowValue } from '../mapping';

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

function rowValue(row: Record<string, string>, originalKey: string | null): string | null {
  if (!originalKey) return null;
  return mappingRowValue(row, originalKey) ?? null;
}

function mean(xs: number[]): number | null {
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function variance(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1);
}

function skewness(xs: number[]): number {
  if (xs.length < 3) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const s = Math.sqrt(xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / xs.length);
  if (s === 0) return 0;
  const m3 = xs.reduce((acc, x) => acc + (x - m) ** 3, 0) / xs.length;
  return m3 / s ** 3;
}

function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  if (dx === 0 || dy === 0) return null;
  return num / Math.sqrt(dx * dy);
}

// ---------------------------------------------------------------------------
// Schritt 1: Rohzeilen → CompanyRecords
// ---------------------------------------------------------------------------

export interface BuildRecordsDeps {
  /** new_name → originaler CSV-Spaltenname */
  original: (newName: string) => string | null;
}

export function buildRecords(
  rows: Record<string, string>[],
  deps: BuildRecordsDeps
): CompanyRecord[] {
  const { original } = deps;
  const records: CompanyRecord[] = [];

  // Hilfsdaten für die Dubletten-Erkennung (Pass 2, nach dem Loop)
  interface RowIdentity {
    normName: string;
    isTest: boolean;
    submittedAt: string | null;
  }
  const identities: RowIdentity[] = [];

  rows.forEach((row, rowIndex) => {
    const nameOrig = original('UNN_01');
    const name = cleanRaw(nameOrig ? rowValue(row, nameOrig) : null);

    // Quelldatei + Antwort-ID → eindeutiger Fall-Schlüssel. Antwort-IDs
    // (SYS_01) kollidieren zwischen altem und neuem Fragebogen; erst die
    // Kombination mit der Quelldatei ist eindeutig.
    const sourceFile = row['__source_file'] ?? 'Unbekannte Datei';
    const sys01Orig = original('SYS_01');
    const fallId = cleanRaw(sys01Orig ? rowValue(row, sys01Orig) : null);
    const caseKey = `${sourceFile}::${fallId ?? `row-${rowIndex}`}`;

    // Test-Datensatz-Erkennung (Nutzer-Entscheidung 5)
    let isTest = false;
    let isTestReason: string | null = null;
    const haystack = (name ?? '').toLowerCase();
    for (const p of TEST_DATASET_PATTERNS) {
      if (haystack.includes(p.pattern)) {
        isTest = true;
        isTestReason = `Name „${name}" entspricht Test-Muster „${p.pattern}"`;
        break;
      }
    }

    // UNN_06 konservatives Parsing
    const unn6Orig = original('UNN_06');
    const emp = parseEmployeeCount(rowValue(row, unn6Orig));

    // M1-Antworten
    const m1Answers = new Map<string, ReturnType<typeof recodeM1>>();
    let validCount = 0;
    let answeredCount = 0;
    for (const item of M1_ITEMS) {
      const state = recodeM1(rowValue(row, original(item.newName)), item.scale);
      m1Answers.set(item.newName, state);
      if (state.kind === 'valid') validCount++;
      // n.r. ist eine legitime Antwort und zählt als beantwortet (Nutzer-Entscheidung A)
      if (state.kind === 'valid' || state.kind === 'not_applicable') answeredCount++;
    }

    // M2-Werte
    const m2Values = new Map<string, number | null>();
    for (const v of M2_VARIABLES) {
      if (v.kind === 'percent') {
        m2Values.set(v.newName, parsePercent(rowValue(row, original(v.newName))));
      }
    }
    const wir13Orig = original('WIR_13');
    const wir13 = cleanRaw(rowValue(row, wir13Orig));
    const patents = patentAverage(
      rowValue(row, original('WIR_14_2023')),
      rowValue(row, original('WIR_15_2024')),
      rowValue(row, original('WIR_16_2025')),
      wir13
    );

    // M3
    const m3Answer = recodeM3(rowValue(row, original('STR_21')));

    // Kann-Felder + M3-Kontext (STR_17 Innovationsname, STR_22 Beschreibung 4.17)
    const kannValues = new Map<string, string | null>();
    for (const k of KANN_VARS) {
      kannValues.set(k, cleanRaw(rowValue(row, original(k))));
    }
    for (const k of M3_CONTEXT_VARS) {
      if (!kannValues.has(k)) {
        kannValues.set(k, cleanRaw(rowValue(row, original(k))));
      }
    }

    // Dublette? Wird erst in Pass 2 (nach diesem Loop) datengetrieben
    // entschieden — hier nur die Identitätsdaten sammeln.
    const normName = (name ?? `row-${rowIndex}`).toLowerCase().replace(/\s+/g, ' ').trim();
    const sys02Orig = original('SYS_02');
    const submittedAt = cleanRaw(sys02Orig ? rowValue(row, sys02Orig) : null);
    identities.push({ normName, isTest, submittedAt });

    records.push({
      id: `row-${rowIndex}`,
      rowIndex,
      sourceFile,
      fallId,
      caseKey,
      name,
      employeeCount: emp.value,
      sizeClass: emp.sizeClass,
      employeeCountCleaning: emp.cleaning,
      employeeCountReviewHint: emp.reviewHint,
      isTest,
      isTestReason,
      duplicateOf: null,
      submittedAt: submittedAt || null,
      m1Answers,
      m1ValidCount: validCount,
      m1AnsweredCount: answeredCount,
      m1Completeness: answeredCount / M1_ITEMS.length,
      m2Values,
      patentAverage: patents.average,
      patentState: patents.state,
      wir13,
      m3Answer,
      kannValues,
    });
  });

  // --- Pass 2: datengetriebene Dubletten-Erkennung --------------------------
  // Gruppenbildung nach normalisiertem Firmennamen (nur echte Firmen, keine
  // Test-Datensätze). Pro Gruppe gewinnt genau ein Datensatz; alle anderen
  // werden als Dublette markiert. Präferenz in dieser Reihenfolge:
  //   1. abgeschickt (Datum vorhanden) schlägt nicht abgeschickt
  //   2. mehr beantwortete M1-Items
  //   3. neueres Absende-Datum (ISO-Format YYYY-MM-DD HH:MM:SS, String-Vgl.)
  //   4. frühere Zeile im Upload (stabil, unabhängig von der Reihenfolge)
  const groups = new Map<string, number[]>();
  identities.forEach((ident, i) => {
    if (ident.isTest || !ident.normName || records[i].name === null) return;
    const list = groups.get(ident.normName);
    if (list) list.push(i);
    else groups.set(ident.normName, [i]);
  });
  for (const indices of groups.values()) {
    if (indices.length < 2) continue;
    const winner = indices.reduce((best, i) => {
      const a = identities[best];
      const b = identities[i];
      // 1. abgeschickt schlägt nicht abgeschickt
      if (!!a.submittedAt !== !!b.submittedAt) return b.submittedAt ? i : best;
      // 2. mehr beantwortete M1-Items gewinnt
      if (records[i].m1AnsweredCount !== records[best].m1AnsweredCount) {
        return records[i].m1AnsweredCount > records[best].m1AnsweredCount ? i : best;
      }
      // 3. neueres Absende-Datum gewinnt (beide vorhanden, ISO-Format)
      if (a.submittedAt && b.submittedAt && a.submittedAt !== b.submittedAt) {
        return b.submittedAt > a.submittedAt ? i : best;
      }
      // 4. frühere Zeile gewinnt
      return best;
    });
    for (const i of indices) {
      if (i !== winner) records[i].duplicateOf = records[winner].id;
    }
  }

  return records;
}

// ---------------------------------------------------------------------------
// Schritt 2: M1 (A/B/C)
// ---------------------------------------------------------------------------

export function computeM1(rec: CompanyRecord): M1Result | null {
  if (rec.m1ValidCount === 0) return null;

  // GF-Mittelwerte (M1-A): n.r. herausgerechnet, Nenner = gültige Items
  const gfScores: GFScore[] = [];
  for (const gf of GESTALTUNGSFELDER) {
    const items = M1_ITEMS.filter((i) => i.gf === gf.key);
    const valid: number[] = [];
    let na = 0;
    let missing = 0;
    for (const item of items) {
      const st = rec.m1Answers.get(item.newName);
      if (!st) continue;
      if (st.kind === 'valid') valid.push(st.value);
      else if (st.kind === 'not_applicable') na++;
      else if (st.kind === 'missing') missing++;
    }
    gfScores.push({
      gf: gf.key,
      mean: mean(valid),
      validItems: valid.length,
      notApplicableItems: na,
      missingItems: missing,
    });
  }

  // M1-A: 8 GFs gleichgewichtet (8 × 12,5 %)
  const gfMeans = gfScores.map((g) => g.mean).filter((m): m is number => m !== null);
  const scoreA = gfMeans.length === GESTALTUNGSFELDER.length ? mean(gfMeans) : null;

  // M1-B: alle Items gleichgewichtet
  const allValid: number[] = [];
  for (const item of M1_ITEMS) {
    const st = rec.m1Answers.get(item.newName);
    if (st && st.kind === 'valid') allValid.push(st.value);
  }
  const scoreB = mean(allValid);

  // M1-C: varianzbasierte Kennzahlen (Exploration)
  const scoreC = computeM1C(rec, gfScores);

  return { gfScores, scoreA, scoreB, scoreC };
}

function computeM1C(rec: CompanyRecord, gfScores: GFScore[]): M1CStats | null {
  const gfMeans = gfScores.map((g) => g.mean).filter((m): m is number => m !== null);
  if (gfMeans.length < 2) return null;

  const itemValues: { name: string; value: number }[] = [];
  for (const item of M1_ITEMS) {
    const st = rec.m1Answers.get(item.newName);
    if (st && st.kind === 'valid') itemValues.push({ name: item.newName, value: st.value });
  }
  if (itemValues.length < 3) return null;

  // Item-Rest-Korrelationen
  const itemRest = new Map<string, number>();
  for (const item of itemValues) {
    const rest = itemValues.filter((x) => x.name !== item.name).map((x) => x.value);
    const r = pearson(
      itemValues.filter((x) => x.name === item.name).map((x) => x.value),
      rest
    );
    if (r !== null) itemRest.set(item.name, r);
  }

  // Cronbachs Alpha (über gültige Items, listwise)
  const k = itemValues.length;
  const itemVars: number[] = [];
  const totalVar = variance(itemValues.map((x) => x.value));
  for (const item of itemValues) {
    const v = variance(itemValues.filter((x) => x.name === item.name).map((x) => x.value));
    itemVars.push(v);
  }
  const sumItemVars = itemVars.reduce((a, b) => a + b, 0);
  const alpha = totalVar > 0 ? (k / (k - 1)) * (1 - sumItemVars / totalVar) : null;

  const v = variance(gfMeans);
  return {
    variance: v,
    sd: Math.sqrt(v),
    skewness: skewness(itemValues.map((x) => x.value)),
    itemRestCorrelations: itemRest,
    cronbachsAlpha: alpha,
  };
}

// ---------------------------------------------------------------------------
// Schritt 3: M2 (Perzentilränge je Größenklasse)
// ---------------------------------------------------------------------------

export function computeM2(records: CompanyRecord[]): Map<string, M2Result> {
  const results = new Map<string, M2Result>();

  // Nur bewertbare Firmen je Größenklasse gruppieren
  const byClass = new Map<string, CompanyRecord[]>();
  for (const rec of records) {
    if (rec.isTest || rec.duplicateOf || !rec.submittedAt || !rec.sizeClass) continue;
    const list = byClass.get(rec.sizeClass) ?? [];
    list.push(rec);
    byClass.set(rec.sizeClass, list);
  }

  for (const [, recs] of byClass) {
    // Perzentilränge je Indikator (Midrank, §5); fehlende Werte bleiben ausgeschlossen
    const ranksByKey = new Map<string, Map<string, number>>();
    const nByKey = new Map<string, number>();

    for (const ind of M2_INDICATORS) {
      const entries = recs
        .map((r) => ({
          id: r.id,
          value: ind.key === 'PATENTE' ? r.patentAverage : r.m2Values.get(ind.key) ?? null,
        }))
        .filter((x): x is { id: string; value: number } => x.value !== null);
      const pr = percentileRanks(entries, ind.inverse);
      nByKey.set(ind.key, pr.n);
      ranksByKey.set(ind.key, pr.ranks);
    }

    // Pro Firma: Score aus gewichteten Perzentilrängen
    for (const rec of recs) {
      let weightedSum = 0;
      let weightSum = 0;
      const perCompany: M2IndicatorResult[] = [];

      for (const ind of M2_INDICATORS) {
        const p = ranksByKey.get(ind.key)?.get(rec.id) ?? null;
        const rawValue =
          ind.key === 'PATENTE' ? rec.patentAverage : rec.m2Values.get(ind.key) ?? null;

        let contribution: number | null = null;
        if (p !== null && rawValue !== null) {
          contribution = p * ind.weight;
          weightedSum += contribution;
          weightSum += ind.weight;
        }
        perCompany.push({
          key: ind.key,
          label: ind.label,
          rawValue,
          percentile: p,
          weight: ind.weight,
          inverse: ind.inverse,
          n: nByKey.get(ind.key) ?? 0,
          contribution,
        });
      }

      results.set(rec.id, {
        score: weightSum > 0 ? weightedSum / weightSum : null,
        indicators: perCompany,
        coveredWeight: weightSum,
      });
    }
  }

  return results;
}

// ---------------------------------------------------------------------------
// Schritt 4: M3 — KI-bewerteter Innovationsscore (LLM-Jury).
// Vor der KI-Auswertung ist M3 leer (null); der Gesamtindex wird dann über
// die implizite Gewichts-Umverteilung aus M1+M2 gebildet. Nach dem LLM-Lauf
// wird M3 aus dem Innovationsscore (1–5, ×20 → 0–100) befüllt.
// ---------------------------------------------------------------------------

export function computeM3(rec: CompanyRecord, llmInnovationScore?: number | null): M3Result | null {
  const raw = rec.m3Answer?.raw ?? null;
  if (llmInnovationScore == null) {
    // Noch keine KI-Bewertung für diesen Fall → M3 bleibt leer
    return raw != null ? { provisionalScore: null, rawAnswer: raw, source: 'none' } : null;
  }
  const score = Math.round(llmInnovationScore * 20); // 1–5 → 20–100
  return { provisionalScore: score, rawAnswer: raw, source: 'llm' };
}

// ---------------------------------------------------------------------------
// Schritt 5: Gesamtindex + Ränge + Robustheit + Status
// ---------------------------------------------------------------------------

function computeIndices(
  m1: M1Result | null,
  m2: M2Result | null,
  m3: M3Result | null
): IndexResult[] {
  const results: IndexResult[] = [];
  for (const model of WEIGHT_MODELS) {
    const w = model.weights;
    let total: number | null = null;
    if (m1 && m1.scoreA !== null) {
      const parts: number[] = [];
      const weights: number[] = [];
      parts.push(m1.scoreA); weights.push(w.m1);
      if (m2 && m2.score !== null) { parts.push(m2.score); weights.push(w.m2); }
      if (m3 && m3.provisionalScore !== null) { parts.push(m3.provisionalScore); weights.push(w.m3); }
      const wSum = weights.reduce((a, b) => a + b, 0);
      total = parts.reduce((acc, p, i) => acc + p * weights[i], 0) / wSum;
    }
    results.push({
      modelKey: model.key,
      label: model.label,
      weights: w,
      total,
      rank: null,
      rankBase: 0,
    });
  }
  return results;
}

function assignRanks(companies: ScoredCompany[]): void {
  // Ränge NUR innerhalb Größenklasse (§1), je Modell
  const byClass = new Map<string, ScoredCompany[]>();
  for (const c of companies) {
    if (!c.record.sizeClass) continue;
    const list = byClass.get(c.record.sizeClass) ?? [];
    list.push(c);
    byClass.set(c.record.sizeClass, list);
  }
  for (const [, list] of byClass) {
    for (let mi = 0; mi < WEIGHT_MODELS.length; mi++) {
      const modelKey = WEIGHT_MODELS[mi].key;
      const scored = list
        .map((c) => ({ c, total: c.indices[mi]?.total ?? null }))
        .filter((x) => x.total !== null) as { c: ScoredCompany; total: number }[];
      scored.sort((a, b) => b.total - a.total);
      scored.forEach((x, i) => {
        const idx = x.c.indices.findIndex((ix) => ix.modelKey === modelKey);
        if (idx >= 0) {
          x.c.indices[idx].rank = i + 1;
          x.c.indices[idx].rankBase = scored.length;
        }
      });
    }
  }
}

function computeRobustness(company: ScoredCompany, config: ScoringConfig): Robustness {
  const primary = company.indices.find((i) => i.modelKey === config.activeWeightModel);
  if (!primary || primary.rank === null) return 'nicht_bewertbar';
  let maxDelta = 0;
  for (const ix of company.indices) {
    if (ix.rank === null) continue;
    maxDelta = Math.max(maxDelta, Math.abs(ix.rank - primary.rank));
  }
  if (maxDelta <= config.robustness.robustMaxPlaces) return 'robust';
  if (maxDelta <= config.robustness.watchMaxPlaces) return 'beobachten';
  return 'sensitiv';
}

function computeStatus(rec: CompanyRecord, config: ScoringConfig): StatusInfo {
  const reasons: string[] = [];

  if (rec.isTest) {
    return { status: 'data_incomplete', reasons: [rec.isTestReason ?? 'Test-Datensatz'] };
  }
  if (rec.duplicateOf) {
    return { status: 'data_incomplete', reasons: [`Dublette von ${rec.duplicateOf}`] };
  }
  if (!rec.submittedAt) {
    return {
      status: 'data_incomplete',
      reasons: ['Fragebogen nicht abgeschickt (kein Absende-Datum in SYS_02) — nicht in der Wertung'],
    };
  }
  if (rec.m1Completeness < config.completenessThreshold) {
    return {
      status: 'data_incomplete',
      reasons: [
        `Nur ${rec.m1AnsweredCount}/${M1_ITEMS.length} M1-Items beantwortet (${(rec.m1Completeness * 100).toFixed(0)} %) — unter der Vollständigkeitsgrenze von ${(config.completenessThreshold * 100).toFixed(0)} %`,
      ],
    };
  }

  // Review-Hinweise sammeln
  if (!rec.sizeClass) {
    reasons.push('Keine Größenklasse zuordenbar (UNN_06 fehlt/unlesbar) — Rangbildung nicht möglich');
  }
  if (rec.employeeCountReviewHint) {
    reasons.push(`Mitarbeiterzahl bereinigt: ${rec.employeeCountCleaning.join('; ')}`);
  }

  // minimum_total_score noch offen → nicht als Ausschluss verwenden
  const status: CompanyStatus = reasons.length > 0 ? 'review_required' : 'eligible';
  return { status, reasons };
}

// ---------------------------------------------------------------------------
// Haupt-Pipeline
// ---------------------------------------------------------------------------

export function computeScoring(
  rows: Record<string, string>[],
  deps: BuildRecordsDeps,
  config: ScoringConfig = DEFAULT_CONFIG,
  llmInnovationScores?: Map<string, number>
): ScoringResult {
  const records = buildRecords(rows, deps);

  // M1 je Firma
  const m1s = new Map<string, M1Result>();
  for (const rec of records) {
    const m1 = computeM1(rec);
    if (m1) m1s.set(rec.id, m1);
  }

  // M2 je Größenklasse
  const m2s = computeM2(records);

  // M3 je Firma — aus KI-bewertetem Innovationsscore (caseKey → Score 1–5).
  // Ohne KI-Auswertung bleibt M3 leer; der Gesamtindex nutzt dann implizit
  // die Gewichts-Umverteilung über M1+M2.
  const m3s = new Map<string, M3Result>();
  for (const rec of records) {
    const llmScore = llmInnovationScores?.get(rec.caseKey) ?? null;
    const m3 = computeM3(rec, llmScore);
    if (m3) m3s.set(rec.id, m3);
  }

  // ScoredCompanies
  const companies: ScoredCompany[] = records.map((rec) => {
    const m1 = m1s.get(rec.id) ?? null;
    const m2 = m2s.get(rec.id) ?? null;
    const m3 = m3s.get(rec.id) ?? null;
    return {
      record: rec,
      m1,
      m2,
      m3,
      indices: computeIndices(m1, m2, m3),
      robustness: 'nicht_bewertbar',
      status: computeStatus(rec, config),
    };
  });

  // Bewertete (rankbare) Firmen — Rangbasis (§1): NUR bewertbare Firmen erhalten Ränge
  const ranked = companies.filter(
    (c) =>
      !c.record.isTest &&
      !c.record.duplicateOf &&
      c.status.status !== 'data_incomplete' &&
      c.record.sizeClass !== null
  );

  // Ränge + Robustheit
  assignRanks(ranked);
  for (const c of companies) {
    c.robustness = computeRobustness(c, config);
  }

  // Plausibilität
  const findings = runPlausibilityChecks(records, rows, { original: deps.original });

  // Datenqualität
  const quality = {
    totalRows: rows.length,
    testRows: records.filter((r) => r.isTest).length,
    duplicates: records.filter((r) => r.duplicateOf).length,
    notSubmitted: records.filter((r) => !r.submittedAt).length,
    incomplete: companies.filter((c) => c.status.status === 'data_incomplete').length,
    complete: companies.filter((c) => c.status.status !== 'data_incomplete').length,
    perCompany: companies.map((c) => ({
      id: c.record.id,
      name: c.record.name,
      validItems: c.record.m1ValidCount,
      answeredItems: c.record.m1AnsweredCount,
      missingItems: M1_ITEMS.length - c.record.m1AnsweredCount,
      notApplicableItems: [...c.record.m1Answers.values()].filter((s) => s.kind === 'not_applicable').length,
      completeness: c.record.m1Completeness,
      sizeClass: c.record.sizeClass,
      status: c.status.status,
    })),
  };

  return {
    config,
    companies,
    ranked,
    findings,
    quality,
    computedAt: new Date().toISOString(),
  };
}
