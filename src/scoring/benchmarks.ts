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
  /** Ø je Gestaltungsfeld (8 Werte, Reihenfolge wie GESTALTUNGSFELDER) */
  gfMeans: (number | null)[];
  /** Ø je M1-Einzelitem in der Klasse (Schlüssel = item.newName; TOP-100-Proxy) */
  itemMeans: Record<string, number | null>;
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

    const top10 = totals.slice(0, Math.min(10, totals.length));

    // Ø je Einzelitem über alle Firmen der Klasse (Peers ohne die eigene Firma
    // gibt es hier nicht — der Klassen-Ø dient als TOP-100-Proxy je Item).
    const itemMeans: Record<string, number | null> = {};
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
      gfMeans,
      itemMeans,
    });
  }

  return benchmarks;
}
