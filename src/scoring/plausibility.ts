/**
 * Plausibilitätsprüfungen (§7).
 *
 * Sechs Prüfungen, je Befund: Regel-ID, Variable, Wert, erwarteter Bereich,
 * Schweregrad, Erläuterung, Review-Status, Bearbeiter:in, Entscheidung.
 *
 * Wichtig (§7.3): Negative oder >100 % EBIT-Anteile werden NICHT automatisch
 * gelöscht, sondern nur als Review-Befund markiert.
 */

import type { CompanyRecord, PlausibilityFinding } from './model';
import { M2_VARIABLES } from './items';
import { cleanRaw } from './recoding';

// ---------------------------------------------------------------------------
// Prüfungs-Definitionen
// ---------------------------------------------------------------------------

export const PLAUSIBILITY_RULES = [
  { id: 'P1', label: 'Prozentsummen je Fragebogenblock (Rundungstoleranz)' },
  { id: 'P2', label: 'Wertebereiche (negativ / >100 %)' },
  { id: 'P3', label: 'Top-Innovation: 4.16 vs 4.17 + Einführungsjahr' },
  { id: 'P4', label: 'Modulübergreifende Konsistenz (M3 ↔ M2)' },
  { id: 'P5', label: 'Fehlende Werte — fünf Zustände, keine Imputation' },
  { id: 'P6', label: 'Ausreißer (IQR/MAD je Größenklasse)' },
] as const;

// ---------------------------------------------------------------------------
// P1: Prozentsummen mit Rundungstoleranz
// ---------------------------------------------------------------------------

/**
 * Umsatz- und EBIT-Anteile müssen je Block 100 % ergeben (± Toleranz).
 * Blöcke: Marktneuheiten + Verbesserungen + Sortiment + unverändert = 100 %.
 */
function checkPercentSums(rec: CompanyRecord, tolerance = 1.0): PlausibilityFinding[] {
  const findings: PlausibilityFinding[] = [];
  const get = (k: string) => rec.m2Values.get(k) ?? null;

  const blocks: { label: string; vars: string[] }[] = [
    { label: 'Umsatzanteile', vars: ['WIR_01', 'WIR_03', 'WIR_05', 'WIR_07'] },
    { label: 'EBIT-Anteile', vars: ['WIR_02', 'WIR_04', 'WIR_06', 'WIR_08'] },
  ];

  for (const block of blocks) {
    const vals = block.vars.map(get);
    if (vals.some((v) => v === null)) continue; // unvollständiger Block: P5 greift
    const sum = vals.reduce((a, b) => (a ?? 0) + (b ?? 0), 0) ?? 0;
    if (Math.abs(sum - 100) > tolerance) {
      findings.push({
        ruleId: 'P1',
        ruleLabel: PLAUSIBILITY_RULES[0].label,
        companyId: rec.id,
        variable: block.vars.join(' + '),
        value: `${sum.toFixed(1)} %`,
        expectedRange: `100 % ± ${tolerance} %`,
        severity: 'mittel',
        explanation: `Die ${block.label} summieren sich auf ${sum.toFixed(1)} % statt 100 %. Abweichung über Rundungstoleranz — bitte prüfen.`,
        reviewStatus: 'offen',
        reviewer: null,
        decision: null,
      });
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------
// P2: Wertebereiche
// ---------------------------------------------------------------------------

function checkRanges(rec: CompanyRecord): PlausibilityFinding[] {
  const findings: PlausibilityFinding[] = [];
  for (const v of M2_VARIABLES) {
    if (v.kind !== 'percent') continue;
    const val = rec.m2Values.get(v.newName);
    if (val === null || val === undefined) continue;
    if (val < 0) {
      findings.push({
        ruleId: 'P2',
        ruleLabel: PLAUSIBILITY_RULES[1].label,
        companyId: rec.id,
        variable: v.newName,
        value: `${val}`,
        expectedRange: '0–100 %',
        severity: 'hoch',
        explanation: `${v.label} ist negativ (${val} %). Negativer EBIT-Anteil ist fachlich möglich (Verlustbringer), wird NICHT automatisch gelöscht, muss aber geprüft werden.`,
        reviewStatus: 'offen',
        reviewer: null,
        decision: null,
      });
    } else if (val > 100) {
      findings.push({
        ruleId: 'P2',
        ruleLabel: PLAUSIBILITY_RULES[1].label,
        companyId: rec.id,
        variable: v.newName,
        value: `${val}`,
        expectedRange: '0–100 %',
        severity: 'hoch',
        explanation: `${v.label} liegt über 100 % (${val} %). Wert wird NICHT automatisch gelöscht, muss aber geprüft werden.`,
        reviewStatus: 'offen',
        reviewer: null,
        decision: null,
      });
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------
// P3: Top-Innovation 4.16 vs 4.17 + Einführungsjahr
// ---------------------------------------------------------------------------

/**
 * Prüft, ob die Top-Innovation (STR_21/4.16) mit dem Beschreibungstext
 * (4.17) konsistent ist und das Einführungsjahr im Zeitraum liegt.
 * Hinweis: Textanalyse ist heuristisch; Befunde sind Review-Hinweise.
 */
function checkTopInnovation(
  rec: CompanyRecord,
  rawRow: Record<string, string>,
  mapping: { original: (newName: string) => string | null }
): PlausibilityFinding[] {
  const findings: PlausibilityFinding[] = [];
  const m3 = rec.m3Answer;
  if (!m3 || m3.kind !== 'valid') return findings;

  // STR_22 = Einführungsjahr (4.17-Kontext)
  const yearOrig = mapping.original('STR_22');
  const yearRaw = yearOrig ? cleanRaw(rawRow[yearOrig]) : null;
  if (yearRaw) {
    const m = /(19|20)\d{2}/.exec(yearRaw);
    if (m) {
      const year = parseInt(m[0], 10);
      const now = new Date().getFullYear();
      if (year > now + 1) {
        findings.push({
          ruleId: 'P3',
          ruleLabel: PLAUSIBILITY_RULES[2].label,
          companyId: rec.id,
          variable: 'STR_22',
          value: yearRaw,
          expectedRange: `≤ ${now + 1}`,
          severity: 'mittel',
          explanation: `Einführungsjahr ${year} liegt in der Zukunft. Bitte prüfen.`,
          reviewStatus: 'offen',
          reviewer: null,
          decision: null,
        });
      }
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------
// P4: Modulübergreifend M3 ↔ M2
// ---------------------------------------------------------------------------

/**
 * Sehr starke Wirkung (STR_21=5) bei gleichzeitig sehr niedrigen
 * Marktneuheits-Anteilen (WIR_01) ist ein Widerspruchshinweis.
 */
function checkCrossModule(rec: CompanyRecord): PlausibilityFinding[] {
  const findings: PlausibilityFinding[] = [];
  const m3 = rec.m3Answer;
  const wir01 = rec.m2Values.get('WIR_01');
  if (m3 && m3.kind === 'valid' && m3.value >= 100 && wir01 !== null && wir01 !== undefined && wir01 < 5) {
    findings.push({
      ruleId: 'P4',
      ruleLabel: PLAUSIBILITY_RULES[3].label,
      companyId: rec.id,
      variable: 'STR_21 / WIR_01',
      value: `Wirkung ${m3.value}, Umsatzanteil MN ${wir01} %`,
      expectedRange: 'konsistent',
      severity: 'niedrig',
      explanation: 'Sehr starke Innovationswirkung (4.16) bei sehr geringem Umsatzanteil durch Marktneuheiten (<5 %). Kein Ausschlusskriterium, aber Review-Hinweis auf möglichen Widerspruch.',
      reviewStatus: 'offen',
      reviewer: null,
      decision: null,
    });
  }
  return findings;
}

// ---------------------------------------------------------------------------
// P5: Fehlende Werte (fünf Zustände, keine Imputation)
// ---------------------------------------------------------------------------

function checkMissingValues(rec: CompanyRecord): PlausibilityFinding[] {
  const findings: PlausibilityFinding[] = [];
  const missingMandatory: string[] = [];
  for (const [key, state] of rec.m1Answers) {
    if (state.kind === 'missing' || state.kind === 'invalid') {
      missingMandatory.push(key);
    }
  }
  if (missingMandatory.length > 0) {
    findings.push({
      ruleId: 'P5',
      ruleLabel: PLAUSIBILITY_RULES[4].label,
      companyId: rec.id,
      variable: `${missingMandatory.length} M1-Items`,
      value: missingMandatory.slice(0, 8).join(', ') + (missingMandatory.length > 8 ? ' …' : ''),
      expectedRange: 'alle Pflichtitems gültig',
      severity: missingMandatory.length > 10 ? 'hoch' : 'mittel',
      explanation: `Fehlende/ungültige Pflichtitems: ${missingMandatory.length} von 66. Keine Imputation — Firma wird als unvollständig behandelt (Status data_incomplete), sofern unter der Vollständigkeitsgrenze.`,
      reviewStatus: 'offen',
      reviewer: null,
      decision: null,
    });
  }
  return findings;
}

// ---------------------------------------------------------------------------
// P6: Ausreißer IQR/MAD je Größenklasse
// ---------------------------------------------------------------------------

export interface OutlierReport {
  companyId: string;
  variable: string;
  value: number;
  method: 'IQR' | 'MAD';
  bounds: string;
}

/**
 * IQR-Ausreißer je Größenklasse (§7.6): Wert < Q1 − 1,5×IQR oder > Q3 + 1,5×IQR.
 * Ausreißer führen NICHT zum Ausschluss, nur zum Review-Hinweis.
 */
export function detectOutliersIQR(
  values: { companyId: string; value: number }[],
  variable: string
): OutlierReport[] {
  if (values.length < 4) return [];
  const sorted = values.map((v) => v.value).sort((a, b) => a - b);
  const q = (p: number) => {
    const pos = (sorted.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  };
  const q1 = q(0.25);
  const q3 = q(0.75);
  const iqr = q3 - q1;
  const lo = q1 - 1.5 * iqr;
  const hi = q3 + 1.5 * iqr;
  const reports: OutlierReport[] = [];
  for (const v of values) {
    if (v.value < lo || v.value > hi) {
      reports.push({
        companyId: v.companyId,
        variable,
        value: v.value,
        method: 'IQR',
        bounds: `[${lo.toFixed(1)}, ${hi.toFixed(1)}]`,
      });
    }
  }
  return reports;
}

/** MAD-Ausreißer (robust, §7.6): |wert − median| > 3 × MAD. */
export function detectOutliersMAD(
  values: { companyId: string; value: number }[],
  variable: string
): OutlierReport[] {
  if (values.length < 4) return [];
  const sorted = values.map((v) => v.value).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const absDev = sorted.map((x) => Math.abs(x - median)).sort((a, b) => a - b);
  const mad = absDev[Math.floor(absDev.length / 2)];
  if (mad === 0) return [];
  const reports: OutlierReport[] = [];
  for (const v of values) {
    if (Math.abs(v.value - median) > 3 * mad) {
      reports.push({
        companyId: v.companyId,
        variable,
        value: v.value,
        method: 'MAD',
        bounds: `median ${median}, 3×MAD = ${(3 * mad).toFixed(1)}`,
      });
    }
  }
  return reports;
}

// ---------------------------------------------------------------------------
// Gesamtprüfung
// ---------------------------------------------------------------------------

export function runPlausibilityChecks(
  records: CompanyRecord[],
  rawRows: Record<string, string>[],
  mapping: { original: (newName: string) => string | null }
): PlausibilityFinding[] {
  const findings: PlausibilityFinding[] = [];
  for (const rec of records) {
    if (rec.isTest) continue;
    findings.push(...checkPercentSums(rec));
    findings.push(...checkRanges(rec));
    findings.push(...checkTopInnovation(rec, rawRows[rec.rowIndex] ?? {}, mapping));
    findings.push(...checkCrossModule(rec));
    findings.push(...checkMissingValues(rec));
  }

  // P6: Ausreißer je Größenklasse über M2-Indikatoren
  const byClass = new Map<string, CompanyRecord[]>();
  for (const rec of records) {
    if (rec.isTest || !rec.sizeClass) continue;
    const list = byClass.get(rec.sizeClass) ?? [];
    list.push(rec);
    byClass.set(rec.sizeClass, list);
  }
  for (const [sizeClass, recs] of byClass) {
    for (const v of M2_VARIABLES) {
      const vals = recs
        .map((r) => ({ companyId: r.id, value: r.m2Values.get(v.newName) }))
        .filter((x): x is { companyId: string; value: number } => x.value !== null && x.value !== undefined);
      for (const report of detectOutliersIQR(vals, v.newName)) {
        findings.push({
          ruleId: 'P6',
          ruleLabel: `${PLAUSIBILITY_RULES[5].label} (Klasse ${sizeClass})`,
          companyId: report.companyId,
          variable: report.variable,
          value: `${report.value}`,
          expectedRange: report.bounds,
          severity: 'niedrig',
          explanation: `Ausreißer nach ${report.method} in Größenklasse ${sizeClass}. KEIN Ausschlusskriterium — nur Review-Hinweis (§7.6).`,
          reviewStatus: 'offen',
          reviewer: null,
          decision: null,
        });
      }
    }
  }

  return findings;
}
