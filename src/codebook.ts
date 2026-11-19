// Codebuch-Modul: Portierung von _extract_label, _extract_scale_labels,
// _format_stats_for_codebook und build_codebook aus app.py auf TypeScript.

import { query } from './duckdb';
import { ident } from './stats';
import type { ColumnStats, OrdinalStats, OverviewEntry } from './stats';

export const TYPE_LABELS_DE: Record<string, string> = {
  metrisch: 'Metrisch',
  ordinal: 'Ordinal',
  nominal: 'Nominal',
  text: 'Text',
  datum: 'Datum',
  id: 'ID',
};

// app.py _extract_label: bei langen Spaltennamen den Fragetext nach
// "VAR123[...] " abtrennen.
export function extractLabel(columnName: string): string {
  const name = columnName.trim();
  if (name.length <= 50) return name;
  const m = /^([A-Za-z0-9_]+(?:\[[^\]]*\])?)\s+(.*)$/.exec(name);
  return m ? m[2].trim() : name;
}

// app.py get_display_name: Mapping-Name oder Originalname.
export function getDisplayName(entry: OverviewEntry): string {
  return entry.name || entry.full_name;
}

// app.py get_display_label: Mapping-Label oder _extract_label-Fallback.
export function getDisplayLabel(entry: OverviewEntry): string {
  return entry.label || extractLabel(entry.full_name);
}

// app.py _extract_scale_labels: ordinal/nominal -> Kategorien nach Häufigkeit,
// metrisch -> numerische Distinct-Werte (max. 15), sonst leer.
export async function extractScaleLabels(
  type: string,
  columnName: string,
  stats: ColumnStats
): Promise<string[]> {
  if (type === 'ordinal' || type === 'nominal') {
    if (stats.kind === 'ordinal' || stats.kind === 'nominal') {
      return stats.stats.categories.map((c) => c.value);
    }
    return [];
  }
  if (type === 'metrisch') {
    const c = ident(columnName);
    const rows = await query<{ v: number | null }>(
      `SELECT DISTINCT TRY_CAST(${c} AS DOUBLE) AS v
       FROM responses
       WHERE TRY_CAST(${c} AS DOUBLE) IS NOT NULL
       ORDER BY 1`
    );
    const values = rows.map((r) => Number(r.v));
    if (values.length > 15) return [];
    // JS String() gibt Ganzzahlen bereits ohne Nachkommastelle aus
    return values.map((v) => String(v));
  }
  return [];
}

// app.py _format_stats_for_codebook: exakte Formatstrings für den Word-Export.
export function formatStatsText(stats: ColumnStats): string {
  const lines: string[] = [];
  const fmt = (v: number | null | undefined): string =>
    v === null || v === undefined ? '-' : String(v);

  switch (stats.kind) {
    case 'metrisch': {
      const s = stats.stats;
      lines.push(`N = ${s.n}`);
      lines.push(`Fehlend = ${s.missing}`);
      lines.push(`Mittelwert = ${fmt(s.mean)}`);
      lines.push(`Median = ${fmt(s.median)}`);
      lines.push(`Std.abw. = ${fmt(s.std)}`);
      lines.push(`Min = ${fmt(s.min)}`);
      lines.push(`Max = ${fmt(s.max)}`);
      lines.push(`Q25 = ${fmt(s.q25)}`);
      lines.push(`Q75 = ${fmt(s.q75)}`);
      break;
    }
    case 'ordinal':
    case 'nominal': {
      const s = stats.stats;
      lines.push(`N = ${s.n}`);
      lines.push(`Fehlend = ${s.missing}`);
      lines.push(`Anzahl Kategorien = ${s.n_unique}`);
      if (stats.kind === 'ordinal') {
        const o = stats.stats as OrdinalStats;
        if (o.mean !== null && o.mean !== undefined) {
          lines.push(`Mittelwert = ${o.mean}`);
        }
        if (o.std !== null && o.std !== undefined) {
          lines.push(`Std.abw. = ${o.std}`);
        }
      }
      lines.push('Häufigkeiten:');
      for (const cat of s.categories) {
        lines.push(`  • ${cat.value}: ${cat.count} (${cat.percent}%)`);
      }
      break;
    }
    case 'text': {
      const s = stats.stats;
      lines.push(`N = ${s.n}`);
      lines.push(`Ausgefüllt = ${s.filled}`);
      lines.push(`Fehlend = ${s.missing}`);
      lines.push(`Eindeutige Werte = ${s.n_unique}`);
      lines.push(`Ø Zeichenlänge = ${s.avg_length}`);
      break;
    }
    case 'datum': {
      const s = stats.stats;
      lines.push(`N = ${s.n}`);
      lines.push(`Gültig = ${s.valid}`);
      lines.push(`Fehlend = ${s.missing}`);
      lines.push(`Frühestes = ${s.min}`);
      lines.push(`Spätestes = ${s.max}`);
      break;
    }
    case 'id': {
      const s = stats.stats;
      lines.push(`N = ${s.n}`);
      lines.push(`Eindeutig = ${s.n_unique}`);
      lines.push(`Fehlend = ${s.missing}`);
      break;
    }
    case 'error': {
      lines.push(stats.stats.error);
      break;
    }
  }
  return lines.join('\n');
}

export interface CodebookEntry {
  index: number;
  name: string;
  label: string;
  type: string;
  scale_labels: string[];
  stats: ColumnStats;
  stats_text: string;
}

// app.py build_codebook: baut aus den Overview-Einträgen die Codebuch-Einträge.
export async function buildCodebook(
  entries: OverviewEntry[]
): Promise<CodebookEntry[]> {
  const result: CodebookEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const name = getDisplayName(entry);
    const label = getDisplayLabel(entry);
    const type = entry.type;
    const scaleLabels = await extractScaleLabels(type, entry.full_name, entry.stats);
    result.push({
      index: i,
      name,
      label,
      type,
      scale_labels: scaleLabels,
      stats: entry.stats,
      stats_text: formatStatsText(entry.stats),
    });
  }
  return result;
}
