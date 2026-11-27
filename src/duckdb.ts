// DuckDB-WASM: 100 % lokal im Browser, RAM-only.
// - Binaries werden aus dem eigenen Bundle geladen (kein CDN, CSP-freundlich)
// - Kein OPFS/IndexedDB-Persistenz-Handle => Daten bleiben nur im RAM
// - close() gibt alles frei; der "Daten löschen"-Button ruft genau das auf.

import * as duckdb from '@duckdb/duckdb-wasm';
import duckdb_wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvp_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import duckdb_wasm_eh from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import eh_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';

let db: duckdb.AsyncDuckDB | null = null;
let conn: duckdb.AsyncDuckDBConnection | null = null;
let initPromise: Promise<void> | null = null;

const MANUAL_BUNDLES: duckdb.DuckDBBundles = {
  mvp: {
    mainModule: duckdb_wasm,
    mainWorker: mvp_worker,
  },
  eh: {
    mainModule: duckdb_wasm_eh,
    mainWorker: eh_worker,
  },
};

async function init(): Promise<void> {
  const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
  const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
  const worker = new Worker(bundle.mainWorker!);
  db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  conn = await db.connect();
  // Kein persistenter Database-File-Handle => reines In-Memory.
}

export async function getConn(): Promise<duckdb.AsyncDuckDBConnection> {
  if (!initPromise) {
    initPromise = init().catch((e) => {
      initPromise = null;
      throw e;
    });
  }
  await initPromise;
  return conn!;
}

export async function query<T = Record<string, unknown>>(
  sql: string
): Promise<T[]> {
  const c = await getConn();
  const result = await c.query(sql);
  return result.toArray().map((row) => row.toJSON() as T);
}

/** Lädt CSV-Text als Tabelle `responses` (RAM-only). */
export async function loadCsv(
  csvText: string,
  delimiter: string,
  name?: string
): Promise<number> {
  return loadCsvs([{ text: csvText, delimiter, name }]);
}

/**
 * Lädt mehrere CSV-Texte als gemeinsame Tabelle `responses` (RAM-only).
 * union_by_name=true vereinigt Spalten beider Fragebogen-Formate;
 * fehlende Spalten bleiben NULL. Reihenfolge = Reihenfolge der Dateien.
 */
export async function loadCsvs(
  files: { text: string; delimiter: string; name?: string }[]
): Promise<number> {
  if (files.length === 0) return 0;
  const c = await getConn();
  // Alte Daten verwerfen (RAM freigeben)
  await c.query('DROP TABLE IF EXISTS responses');
  // Jede Datei im virtuellen FS registrieren (liegt im RAM, nicht auf Disk)
  const names: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const name = `upload${i}.csv`;
    await db!.registerFileText(name, files[i].text);
    names.push(name);
  }
  const list = names.map((n) => `'${n}'`).join(', ');
  // Delimiter je Datei getrennt angeben (read_csv erlaubt pro-Datei-Optionen
  // nur global — daher werden Dateien mit gleichem Delimiter gruppiert).
  const delims = [...new Set(files.map((f) => f.delimiter))];
  // filename=true hängt pro Zeile die virtuelle Quelldatei an; wir benennen
  // sie in __source_file um (interner Name, kollidiert nicht mit Fragebogen-
  // Spalten). Damit lassen sich Antwort-IDs aus zwei Fragebögen, die
  // numerisch kollidieren, eindeutig unterscheiden.
  if (delims.length === 1) {
    await c.query(
      `CREATE TABLE responses AS SELECT * EXCLUDE (filename), filename AS __source_file FROM read_csv([${list}], header = true, delim = '${delims[0]}', quote = '"', escape = '"', all_varchar = true, union_by_name = true, filename = true)`
    );
  } else {
    // Verschiedene Delimiter: je Delimiter eine Union-Teiltabelle, dann UNION ALL BY NAME
    const selects: string[] = [];
    for (const d of delims) {
      const groupNames = names.filter((_, i) => files[i].delimiter === d);
      const groupList = groupNames.map((n) => `'${n}'`).join(', ');
      selects.push(
        `SELECT * EXCLUDE (filename), filename AS __source_file FROM read_csv([${groupList}], header = true, delim = '${d}', quote = '"', escape = '"', all_varchar = true, union_by_name = true, filename = true)`
      );
    }
    await c.query(
      `CREATE TABLE responses AS ${selects.join(' UNION ALL BY NAME ')}`
    );
  }
  // Virtuelle Namen (upload0.csv …) auf echte Dateinamen abbilden
  if (files.some((f) => f.name)) {
    const caseClauses = files
      .map(
        (f, i) =>
          `WHEN 'upload${i}.csv' THEN '${(f.name ?? `upload${i}.csv`).replace(/'/g, "''")}'`
      )
      .join(' ');
    await c.query(
      `UPDATE responses SET __source_file = CASE __source_file ${caseClauses} ELSE __source_file END`
    );
  }
  return rowCount();
}

export async function rowCount(): Promise<number> {
  const rows = await query<{ n: number }>(
    'SELECT COUNT(*)::INT AS n FROM responses'
  );
  return rows[0]?.n ?? 0;
}

/** Zeilen mit gefüllter Spalte "Datum Abgeschickt" (vollständig abgeschickte Bögen). */
export async function submittedRowCount(): Promise<number> {
  const cols = await columnNames();
  if (!cols.includes('Datum Abgeschickt')) return 0;
  const rows = await query<{ n: number }>(
    `SELECT COUNT(*)::INT AS n FROM responses
     WHERE "Datum Abgeschickt" IS NOT NULL AND TRIM("Datum Abgeschickt") <> ''`
  );
  return rows[0]?.n ?? 0;
}

/** Gibt alle Daten frei und schließt die Verbindung. "Daten löschen"-Button. */
export async function purge(): Promise<void> {
  if (conn) {
    try {
      await conn.query('DROP TABLE IF EXISTS responses');
    } catch {
      /* Verbindung evtl. schon weg */
    }
    await conn.close();
    conn = null;
  }
  if (db) {
    await db.terminate();
    db = null;
  }
  initPromise = null;
}

/** Spaltennamen der geladenen Tabelle. */
export async function columnNames(): Promise<string[]> {
  const rows = await query<{ name: string }>(
    `SELECT name FROM pragma_table_info('responses') ORDER BY cid`
  );
  return rows.map((r) => r.name);
}
