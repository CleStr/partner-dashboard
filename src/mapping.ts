// Spalten-Mapping: LimeSurvey-Fragetext -> { new_name, label, group, type, index }
// Portiert aus app.py (resolve_column / get_column_types) mit Normalisierung,
// da die Original-Keys teils Zero-Width-Characters und Trailing-Whitespace haben.

export interface MappingEntry {
  new_name: string;
  label: string;
  group: string;
  type: VarType;
  index: number;
}

export type VarType =
  | 'metrisch'
  | 'ordinal'
  | 'nominal'
  | 'text'
  | 'datum'
  | 'id';

export type VariableMapping = Record<string, MappingEntry>;

// Zero-Width- und BOM-Characters entfernen, Whitespace kollabieren, trimmen.
// Ohne diese Normalisierung matchen 27 von 261 Spalten nicht (verifiziert).
export function normalizeKey(s: string): string {
  return s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Bekannte Abweichungen zwischen Mapping-Original (ältere Fragebogen-Version) und
 * aktuellem LimeSurvey-Export: eindeutige Substrings, die die CSV-Spalte
 * identifizieren, wenn der exakte Header-Match fehlschlägt. Verifiziert gegen
 * results-survey512459.csv (je genau 1 Treffer im Header).
 */
const HEADER_SUBSTRING_FALLBACKS: Array<{ substring: string; origKeyIncludes: string }> = [
  // STR_21: Fragetext im Export stark umgeschrieben (Tooltip eingebettet)
  { substring: 'sichtbar gewordene Wirkung', origKeyIncludes: 'sichtbar gewordene Wirkung' },
  // STR_07: „enthält Ziele zur proaktiven Anmeldung" vs. „enthält die Anmeldung"
  { substring: 'Anmeldung und Nutzung unserer Patente', origKeyIncludes: 'proaktiven Anmeldung' },
  // STR_17: „in den Jahren 2023 bis 2025" vs. „in den letzten 3 Jahren".
  // Achtung: Die Jahreszahl-Phrase steht auch in 8 WIR-Fragetexten — als
  // origKeyIncludes ist nur der eindeutige Nachsatz geeignet (verifiziert).
  { substring: 'in den letzten 3 Jahren am Markt', origKeyIncludes: 'die für Ihr Unternehmen die größte Bedeutung hatte' },
  // UNN_17: „Davon in Deutschland:" vs. „Standorte in Deutschland:"
  { substring: 'Standorte in Deutschland', origKeyIncludes: 'Davon in Deutschland' },
  // UNN_19: „Anzahl der Standorte:" vs. „Gesamtzahl der Standorte (weltweit):"
  { substring: 'Gesamtzahl der Standorte', origKeyIncludes: 'Anzahl der Standorte' },
  // SYS_05: „Zufallsgeneratorstartwert" vs. „Zufallsstartwert"
  { substring: 'Zufallsstartwert', origKeyIncludes: 'Zufallsgeneratorstartwert' },
  // PRA_07: „({UNname})" vs. „das genannte Unternehmen"
  { substring: 'unsere Antworten auf das genannte Unternehmen', origKeyIncludes: 'unsere Antworten auf das genannte Unternehmen' },
];

/**
 * Spaltenwert-Zugriff mit Header-Trim-Ausgleich: DuckDBs read_csv(header=true)
 * trimmt Whitespace (inkl. NBSP \xa0) an den Header-Rändern, originalByNewName()
 * liefert aber die rohen Mapping-Keys. Fallback-Kette: roher Key → getrimmter
 * Key → normalisierter Key → bekannter Substring-Fallback (bei abweichenden
 * Fragebogen-Versionen).
 *
 * Wichtig bei union_by_name-Imports (alter + neuer Fragebogen): Spalten, deren
 * Header sich zwischen den Versionen unterscheiden, existieren PAARWEISE in der
 * kombinierten Tabelle — für Zeilen der jeweils anderen Datei als NULL. Ein
 * NULL-Treffer ist daher kein Ergebnis, sondern ein Hinweis auf die
 * Schwester-Spalte: erst nicht-leere Werte gelten, sonst Substring-Fallback.
 */
export function rowValue(row: Record<string, string>, origKey: string): string | undefined {
  const hasValue = (v: string | null | undefined): v is string =>
    v !== undefined && v !== null && v !== '';

  const direct = row[origKey];
  if (hasValue(direct)) return direct;
  const trimmed = origKey.trim();
  if (trimmed !== origKey) {
    const v = row[trimmed];
    if (hasValue(v)) return v;
  }
  const normalized = normalizeKey(origKey);
  if (normalized !== origKey && normalized !== trimmed) {
    const v = row[normalized];
    if (hasValue(v)) return v;
  }
  // Substring-Fallback für bekannte Fragebogen-Version-Abweichungen.
  // NULL/leere Treffer überspringen: der Substring matcht bei union_by_name
  // sowohl die alte (NULL) als auch die neue Spalte — gesucht ist die
  // nicht-leere Schwester-Spalte.
  for (const fb of HEADER_SUBSTRING_FALLBACKS) {
    if (origKey.includes(fb.origKeyIncludes)) {
      for (const col of Object.keys(row)) {
        if (col.includes(fb.substring)) {
          const v = row[col];
          if (hasValue(v)) return v;
        }
      }
    }
  }
  return undefined;
}

export class MappingStore {
  private entries = new Map<string, MappingEntry>();
  private normalizedIndex = new Map<string, string>();
  private overrides = new Map<string, VarType>();

  load(mapping: VariableMapping, overrides: Record<string, string> = {}) {
    for (const [key, entry] of Object.entries(mapping)) {
      this.entries.set(key, entry);
      this.normalizedIndex.set(normalizeKey(key), key);
    }
    for (const [origName, type] of Object.entries(overrides)) {
      this.overrides.set(normalizeKey(origName), type as VarType);
    }
  }

  /** Löst einen (ggf. normalisierten) Spaltennamen auf. Gibt null zurück, wenn unbekannt. */
  resolve(column: string): MappingEntry | null {
    const original = this.normalizedIndex.get(normalizeKey(column));
    if (original === undefined) return null;
    return this.entries.get(original) ?? null;
  }

  /** Original-Mapping-Key für einen Spaltennamen (für Overrides). */
  originalKey(column: string): string | null {
    return this.normalizedIndex.get(normalizeKey(column)) ?? null;
  }

  /** Original-Mapping-Key über Substring-Fallback (HEADER_SUBSTRING_FALLBACKS),
   *  wenn kein exakter Treffer existiert — z. B. neue Fragebogen-Version. */
  originalKeyWithFallback(column: string): string | null {
    for (const fb of HEADER_SUBSTRING_FALLBACKS) {
      if (column.includes(fb.substring)) {
        for (const [orig] of this.entries) {
          if (orig.includes(fb.origKeyIncludes)) return orig;
        }
      }
    }
    return null;
  }

  /** Wie resolve(), aber mit Substring-Fallback für leicht abweichende
   *  Spaltennamen (neuer Fragebogen). */
  resolveWithFallback(column: string): MappingEntry | null {
    const direct = this.resolve(column);
    if (direct) return direct;
    const origKey = this.originalKeyWithFallback(column);
    return origKey !== null ? this.entries.get(origKey) ?? null : null;
  }

  /** Typ-Priorität wie app.py get_column_types:
   *  1. type_overrides.json (Key = Original-Spaltenname)
   *  2. Mapping-Typ
   *  3. Auto-Erkennung */
  typeOf(column: string, autoDetected: VarType): VarType {
    const origKey = this.originalKey(column) ?? this.originalKeyWithFallback(column);
    if (origKey !== null) {
      const override = this.overrides.get(normalizeKey(origKey));
      if (override) return override;
    }
    const entry = this.resolveWithFallback(column);
    if (entry) return entry.type;
    return autoDetected;
  }

  allEntries(): MappingEntry[] {
    return [...this.entries.values()].sort((a, b) => a.index - b.index);
  }

  /** Alle (Original-Spaltenname, MappingEntry)-Paare — für Quellen-Sammlung wie app.py. */
  allPairs(): Array<[string, MappingEntry]> {
    return [...this.entries.entries()];
  }

  /** Original-Mapping-Key für einen new_name (app.py: next((o for o, e in
   *  mapping.items() if e["new_name"] == new_name), None)). Mit dem echten
   *  Mapping sind die Keys Fragetexte, daher ist originalKey() hierfür
   *  unbrauchbar — diese Suche ist die einzige korrekte Übersetzung. */
  originalByNewName(newName: string): string | null {
    for (const [orig, entry] of this.entries) {
      if (entry.new_name === newName) return orig;
    }
    return null;
  }
}

// Likert- und Skalen-Codierung, portiert aus app.py describe_ordinal.
// Reihenfolge invertiert zum Scoring ('trifft voll zu' = 1 = höchste Zustimmung):
// konsistent innerhalb der Deskriptivstatistik (1:1-Port aus app.py).
export const ORDER_MAP: Record<string, number> = {
  'trifft voll zu': 1,
  'trifft eher zu': 2,
  'trifft teils zu': 3,
  'trifft eher weniger zu': 4,
  'trifft gar nicht zu': 5,
  'trifft nicht zu': 5,
  'ist nicht relevant': 6,
  'sehr stark': 1,
  stark: 2,
  mittel: 3,
  schwach: 4,
  'sehr schwach': 5,
  'sehr hoch': 1,
  hoch: 2,
  niedrig: 4,
  'sehr niedrig': 5,
  'sehr wichtig': 1,
  wichtig: 2,
  'weniger wichtig': 3,
  unwichtig: 4,
  'sehr unwichtig': 5,
  // Wirkung der Innovation (5-stufig)
  'erste wirkung in einem engen oder internen rahmen erkennbar': 1,
  'erkennbare wirkung in einem einzelnen, klar abgegrenzten einsatzbereich': 2,
  'klare wirkung in einem relevanten geschäfts- oder organisationsbereich': 3,
  'starke wirkung über mehrere bereiche, kundengruppen oder prozesse hinweg': 4,
  'sehr starke wirkung mit unternehmensweit oder strategisch hoher bedeutung': 5,
};

export function likertCode(value: string): number | undefined {
  return ORDER_MAP[value.trim().toLowerCase()];
}
