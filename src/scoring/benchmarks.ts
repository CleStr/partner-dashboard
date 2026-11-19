/**
 * Benchmarks je Größenklasse (§9C, §10).
 *
 * TOP-100-Ø und TOP-10-Ø werden aus der bewerteten Menge (`ranked`) der
 * eigenen Klasse berechnet — NUR innerhalb der Größenklasse (§1), niemals
 * über Klassengrenzen hinweg. Grundlage ist das aktive Gesamtmodell.
 */

import type { ScoredCompany, ScoringResult } from './model';
import type { SizeClass } from './items';
import { activeWeightModel } from './config';
import { M1_ITEMS } from './items';
import { M2_INDICATORS } from './config';

/** M2-Radar-Kategorien: Indikator-Keys je Kategorie (Reihenfolge = Radar-Achsen). */
export const M2_CATEGORIES: { key: string; label: string; indicators: string[] }[] = [
  { key: 'marktneuheiten', label: 'Marktneuheiten', indicators: ['WIR_01', 'WIR_02'] },
  { key: 'verbesserungen', label: 'Innovative Verbesserungen', indicators: ['WIR_03', 'WIR_04'] },
  { key: 'sortiment', label: 'Sortimentsneuheiten', indicators: ['WIR_05', 'WIR_06'] },
  { key: 'unveraendert', label: 'Unveränderte Produkte', indicators: ['WIR_07', 'WIR_08'] },
  { key: 'patente', label: 'Patente', indicators: ['PATENTE'] },
];

/**
 * Kategorie-Wert einer Firma: gewichteter Mittelwert der Indikator-PERZENTILE
 * je Kategorie (Gewichte aus M2_INDICATORS, normiert auf die Kategorie-Summe).
 * Liefert null, wenn kein Indikator der Kategorie einen Perzentilwert hat.
 */
export function m2CategoryValue(company: ScoredCompany, categoryKey: string): number | null {
  const cat = M2_CATEGORIES.find((c) => c.key === categoryKey);
  if (!cat || !company.m2) return null;
  let sum = 0;
  let wSum = 0;
  for (const key of cat.indicators) {
    const ind = company.m2.indicators.find((i) => i.key === key);
    if (!ind || ind.percentile === null) continue;
    const w = M2_INDICATORS.find((i) => i.key === key)?.weight ?? 0;
    if (w <= 0) continue;
    sum += ind.percentile * w;
    wSum += w;
  }
  return wSum > 0 ? sum / wSum : null;
}

export interface ClassBenchmark {
  sizeClass: SizeClass;
  /** Anzahl bewerteter Firmen in dieser Klasse */
  n: number;
  /** Ø Gesamtindex aller bewerteten Firmen der Klasse (TOP-100-Ø) */
  top100Mean: number | null;
  /** Ø Gesamtindex der 10 besten Firmen der Klasse (TOP-10-Ø) */
  top10Mean: number | null;
  /** Ø M1-A der Klasse */
  m1Mean: number | null;
  /** Ø M2 der Klasse */
  m2Mean: number | null;
  /** Ø M3 (vorläufig) der Klasse */
  m3Mean: number | null;
  /** Ø M1-A der 10 besten Firmen der Klasse (TOP-10-Ø) */
  m1Top10: number | null;
  /** Ø M2 der 10 besten Firmen der Klasse (TOP-10-Ø) */
  m2Top10: number | null;
  /** Ø M3 (vorläufig) der 10 besten Firmen der Klasse (TOP-10-Ø) */
  m3Top10: number | null;
  /** Ø je Gestaltungsfeld (8 Werte, Reihenfolge wie GESTALTUNGSFELDER) */
  gfMeans: (number | null)[];
  /** Ø je Gestaltungsfeld der 10 besten Firmen der Klasse (TOP-10-Ø) */
  gfTop10: (number | null)[];
  /** Ø je M1-Einzelitem in der Klasse (Schlüssel = item.newName; TOP-100-Proxy) */
  itemMeans: Record<string, number | null>;
  /** Ø je M1-Einzelitem der 10 besten Firmen der Klasse (TOP-10-Proxy) */
  itemTop10s: Record<string, number | null>;
  /** Ø je M2-Radar-Kategorie in der Klasse (Perzentil-Skala 0–100) */
  m2CategoryMeans: Record<string, number | null>;
  /** Ø je M2-Radar-Kategorie der 10 besten Firmen der Klasse (TOP-10-Ø) */
  m2CategoryTop10s: Record<string, number | null>;
}

/** Gesamtindex einer Firma im aktiven Modell (null = nicht bewertet). */
export function activeTotal(c: ScoredCompany, modelKey: string): number | null {
  return c.indices.find((i) => i.modelKey === modelKey)?.total ?? null;
}

/**
 * Berechnet alle Benchmarks je Größenklasse aus dem ScoringResult.
 * `gfOrder`: Reihenfolge der Gestaltungsfelder (aus GESTALTUNGSFELDER).
 */
export function computeBenchmarks(
  result: ScoringResult,
  gfOrder: { key: string }[]
): Map<SizeClass, ClassBenchmark> {
  const modelKey = activeWeightModel(result.config).key;
  const byClass = new Map<SizeClass, ScoredCompany[]>();

  for (const c of result.ranked) {
    if (!c.record.sizeClass) continue;
    const list = byClass.get(c.record.sizeClass) ?? [];
    list.push(c);
    byClass.set(c.record.sizeClass, list);
  }

  const benchmarks = new Map<SizeClass, ClassBenchmark>();
  for (const [sizeClass, companies] of byClass) {
    const totals = companies
      .map((c) => activeTotal(c, modelKey))
      .filter((t): t is number => t !== null)
      .sort((a, b) => b - a);

    const m1s = companies
      .map((c) => c.m1?.scoreA ?? null)
      .filter((v): v is number => v !== null);
    const m2s = companies
      .map((c) => c.m2?.score ?? null)
      .filter((v): v is number => v !== null);
    const m3s = companies
      .map((c) => c.m3?.provisionalScore ?? null)
      .filter((v): v is number => v !== null);

    const gfMeans = gfOrder.map((gf) => {
      const vals = companies
        .map((c) => c.m1?.gfScores.find((g) => g.gf === gf.key)?.mean ?? null)
        .filter((v): v is number => v !== null);
      return vals.length > 0
        ? vals.reduce((a, b) => a + b, 0) / vals.length
        : null;
    });

    // TOP-10-Ø je Modul: die 10 Firmen mit den höchsten Werten im jeweiligen
    // Modul (unabhängig vom Gesamtindex), Ø daraus.
    const top10Of = (vals: number[]): number[] =>
      vals.sort((a, b) => b - a).slice(0, Math.min(10, vals.length));
    const m1Top10Vals = top10Of(m1s);
    const m2Top10Vals = top10Of(m2s);
    const m3Top10Vals = top10Of(m3s);

    // TOP-10-Ø je Gestaltungsfeld: die 10 höchsten GF-Werte der Klasse.
    const gfTop10 = gfOrder.map((gf) => {
      const vals = companies
        .map((c) => c.m1?.gfScores.find((g) => g.gf === gf.key)?.mean ?? null)
        .filter((v): v is number => v !== null)
        .sort((a, b) => b - a);
      const top = vals.slice(0, Math.min(10, vals.length));
      return top.length > 0 ? top.reduce((a, b) => a + b, 0) / top.length : null;
    });

    const top10 = totals.slice(0, Math.min(10, totals.length));

    // Ø je Einzelitem über alle Firmen der Klasse (Peers ohne die eigene Firma
    // gibt es hier nicht — der Klassen-Ø dient als TOP-100-Proxy je Item).
    const itemMeans: Record<string, number | null> = {};
    const itemTop10s: Record<string, number | null> = {};
    for (const item of M1_ITEMS) {
      const vals = companies
        .map((c) => {
          const st = c.record.m1Answers.get(item.newName);
          return st && st.kind === 'valid' ? st.value : null;
        })
        .filter((v): v is number => v !== null);
      itemMeans[item.newName] = vals.length > 0
        ? vals.reduce((a, b) => a + b, 0) / vals.length
        : null;
      const topVals = top10Of([...vals]);
      itemTop10s[item.newName] = topVals.length > 0
        ? topVals.reduce((a, b) => a + b, 0) / topVals.length
        : null;
    }

    // M2-Radar-Kategorien: Ø und TOP-10-Ø der Perzentil-basierten Kategorie-Werte.
    const m2CategoryMeans: Record<string, number | null> = {};
    const m2CategoryTop10s: Record<string, number | null> = {};
    for (const cat of M2_CATEGORIES) {
      const vals = companies
        .map((c) => m2CategoryValue(c, cat.key))
        .filter((v): v is number => v !== null);
      m2CategoryMeans[cat.key] = vals.length > 0
        ? vals.reduce((a, b) => a + b, 0) / vals.length
        : null;
      const topVals = top10Of([...vals]);
      m2CategoryTop10s[cat.key] = topVals.length > 0
        ? topVals.reduce((a, b) => a + b, 0) / topVals.length
        : null;
    }

    benchmarks.set(sizeClass, {
      sizeClass,
      n: companies.length,
      top100Mean: totals.length > 0
        ? totals.reduce((a, b) => a + b, 0) / totals.length
        : null,
      top10Mean: top10.length > 0
        ? top10.reduce((a, b) => a + b, 0) / top10.length
        : null,
      m1Mean: m1s.length > 0 ? m1s.reduce((a, b) => a + b, 0) / m1s.length : null,
      m2Mean: m2s.length > 0 ? m2s.reduce((a, b) => a + b, 0) / m2s.length : null,
      m3Mean: m3s.length > 0 ? m3s.reduce((a, b) => a + b, 0) / m3s.length : null,
      m1Top10: m1Top10Vals.length > 0
        ? m1Top10Vals.reduce((a, b) => a + b, 0) / m1Top10Vals.length
        : null,
      m2Top10: m2Top10Vals.length > 0
        ? m2Top10Vals.reduce((a, b) => a + b, 0) / m2Top10Vals.length
        : null,
      m3Top10: m3Top10Vals.length > 0
        ? m3Top10Vals.reduce((a, b) => a + b, 0) / m3Top10Vals.length
        : null,
      gfMeans,
      gfTop10,
      itemMeans,
      itemTop10s,
      m2CategoryMeans,
      m2CategoryTop10s,
    });
  }

  return benchmarks;
}
