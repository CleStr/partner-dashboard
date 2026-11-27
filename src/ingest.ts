// CSV-Ingest: Drag & Drop, Delimiter-Erkennung, Auto-Mapping gegen das
// entschlüsselte Variablen-Mapping, DuckDB-Load (RAM-only).

import Papa from 'papaparse';
import { loadCsv, loadCsvs, columnNames, rowCount, query, submittedRowCount } from './duckdb';
import { MappingStore, normalizeKey } from './mapping';

export interface IngestResult {
  rows: number;
  columns: string[];
  matched: number;
  unmatchedColumns: string[];
}

/** Erkennt Komma vs. Semikolon (LimeSurvey-Export kann beides sein). */
function detectDelimiter(sample: string): string {
  const firstLine = sample.split(/\r?\n/)[0] ?? '';
  const commas = (firstLine.match(/,/g) ?? []).length;
  const semis = (firstLine.match(/;/g) ?? []).length;
  return semis > commas ? ';' : ',';
}

/** Liest nur die Header-Zeile per Papa.parse (Header-only). */
function parseHeaders(csvText: string, delimiter: string): string[] {
  const result = Papa.parse<string[]>(csvText, {
    delimiter,
    preview: 1,
    skipEmptyLines: false,
  });
  return (result.data[0] as string[]) ?? [];
}

export async function ingestCsv(
  file: File,
  store: MappingStore
): Promise<IngestResult> {
  const csvText = await file.text();
  const delimiter = detectDelimiter(csvText);
  const headers = parseHeaders(csvText, delimiter);

  // Auto-Mapping: jede CSV-Spalte gegen das Mapping prüfen (normalisiert,
  // mit Substring-Fallback für den neuen Fragebogen)
  const unmatchedColumns: string[] = [];
  for (const h of headers) {
    if (store.resolveWithFallback(h) === null) unmatchedColumns.push(h);
  }

  const rows = await loadCsv(csvText, delimiter, file.name);
  const columns = (await columnNames()).filter((c) => c !== '__source_file');

  return {
    rows,
    columns,
    matched: headers.length - unmatchedColumns.length,
    unmatchedColumns,
  };
}

export interface FileIngestInfo {
  fileName: string;
  rows: number;
  columns: number;
  matched: number;
  unmatchedColumns: string[];
}

export interface MultiIngestResult {
  rows: number;
  submittedRows: number;
  columns: string[];
  matched: number;
  unmatchedColumns: string[];
  files: FileIngestInfo[];
}

/**
 * Lädt mehrere CSV-Dateien (alter + neuer Fragebogen) gemeinsam in eine
 * Tabelle `responses`. Spalten werden per union_by_name vereinigt; das
 * Auto-Mapping prüft jede Datei einzeln, damit pro Format sichtbar bleibt,
 * welche Spalten nicht zugeordnet werden konnten.
 */
export async function ingestCsvs(
  files: File[],
  store: MappingStore
): Promise<MultiIngestResult> {
  if (files.length === 0) throw new Error('Keine Dateien übergeben.');

  const parsed: { text: string; delimiter: string; headers: string[]; name: string }[] = [];
  for (const file of files) {
    const text = await file.text();
    const delimiter = detectDelimiter(text);
    const headers = parseHeaders(text, delimiter);
    parsed.push({ text, delimiter, headers, name: file.name });
  }

  const fileInfos: FileIngestInfo[] = parsed.map((p) => {
    const unmatched = p.headers.filter((h) => store.resolveWithFallback(h) === null);
    return {
      fileName: p.name,
      rows: 0, // wird nach dem Laden gesetzt
      columns: p.headers.length,
      matched: p.headers.length - unmatched.length,
      unmatchedColumns: unmatched,
    };
  });

  const rows = await loadCsvs(
    parsed.map((p) => ({ text: p.text, delimiter: p.delimiter, name: p.name }))
  );
  // __source_file ist eine interne Spalte (Quelldatei je Zeile) und wird in
  // der Spaltenliste der UI nicht angezeigt.
  const columns = (await columnNames()).filter((c) => c !== '__source_file');

  // Zeilenzahl je Datei: jede Datei einzeln zählen (Papa.parse, ohne DuckDB)
  for (let i = 0; i < parsed.length; i++) {
    const result = Papa.parse<string[]>(parsed[i].text, {
      delimiter: parsed[i].delimiter,
      skipEmptyLines: 'greedy',
    });
    fileInfos[i].rows = Math.max(0, result.data.length - 1); // Header abziehen
  }

  const unmatchedColumns = [...new Set(parsed.flatMap((p) => p.headers).filter((h) => store.resolveWithFallback(h) === null))];

  const submittedRows = await submittedRowCount();

  return {
    rows,
    submittedRows,
    columns,
    matched: columns.length - unmatchedColumns.length,
    unmatchedColumns,
    files: fileInfos,
  };
}

/** Vorschau der ersten n Zeilen für die UI. */
export async function previewRows(n = 10): Promise<Record<string, string>[]> {
  const cols = (await columnNames()).filter((c) => c !== '__source_file');
  const quoted = cols.map((c) => `"${c}"`).join(', ');
  return query<Record<string, string>>(
    `SELECT ${quoted} FROM responses LIMIT ${n}`
  );
}

export { rowCount, normalizeKey };
