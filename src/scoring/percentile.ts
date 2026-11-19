/**
 * Perzentilränge für Modul 2 (§5).
 *
 * Algorithmus (dokumentiert, §11 Nachvollziehbarkeit):
 *  - Rang nur innerhalb der Größenklasse (§1)
 *  - Midrank bei Ties: Firmen mit gleichem Wert erhalten den mittleren Rang
 *  - Perzentilrang = (Midrank − 0,5) / N × 100  → Wertebereich (0, 100)
 *  - Fehlende Werte sind vom Perzentil AUSGESCHLOSSEN (Nutzer-Entscheidung C:
 *    fehlend ≠ 0); N = Anzahl Firmen mit gültigem Wert
 *  - Inverse Indikatoren: Rang wird gespiegelt (100 − p)
 */

export interface PercentileEntry {
  /** Firmen-ID (Zeilenindex) */
  id: string;
  value: number;
}

export interface PercentileResult {
  /** id → Perzentilrang 0–100 */
  ranks: Map<string, number>;
  /** N Firmen mit gültigem Wert (Basis des Rangs) */
  n: number;
  /** Dokumentation des Rechenschritts */
  formula: string;
}

/**
 * Berechnet Midrank-Perzentilränge für eine Gruppe von Firmen.
 * `values`: nur Firmen mit gültigem Wert (fehlende sind bereits aussortiert).
 */
export function percentileRanks(entries: PercentileEntry[], inverse = false): PercentileResult {
  const n = entries.length;
  const ranks = new Map<string, number>();
  if (n === 0) {
    return { ranks, n: 0, formula: 'keine gültigen Werte — kein Perzentilrang' };
  }

  // Aufsteigend sortieren (bei inverse: absteigend, da niedriger Wert besser)
  const sorted = [...entries].sort((a, b) =>
    inverse ? b.value - a.value : a.value - b.value
  );

  // Midrank bei Ties: gleiche Werte teilen sich den mittleren Rang
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && sorted[j + 1].value === sorted[i].value) j++;
    const midRank = (i + 1 + j + 1) / 2; // mittlerer Rang der Tie-Gruppe (1-basiert)
    const p = ((midRank - 0.5) / n) * 100;
    for (let k = i; k <= j; k++) {
      ranks.set(sorted[k].id, p);
    }
    i = j + 1;
  }

  const formula = inverse
    ? `Perzentilrang = (Midrank − 0,5) / N × 100, absteigend sortiert (inverser Indikator); N = ${n} Firmen mit gültigem Wert`
    : `Perzentilrang = (Midrank − 0,5) / N × 100, aufsteigend sortiert; N = ${n} Firmen mit gültigem Wert`;

  return { ranks, n, formula };
}

/** Perzentilrang einer einzelnen Firma (für Drill-down, §11). */
export function percentileOf(
  entry: PercentileEntry,
  allEntries: PercentileEntry[],
  inverse = false
): number | null {
  const res = percentileRanks(allEntries, inverse);
  return res.ranks.get(entry.id) ?? null;
}
