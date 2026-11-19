import { useEffect, useMemo, useState } from 'react';
import { query } from '../duckdb';
import type { MappingStore } from '../mapping';

interface Props {
  columns: string[];
  store: MappingStore;
}

const PAGE_SIZES = [25, 50, 100, 200];

type Row = Record<string, string | null>;

export default function DataBrowserView({ columns, store }: Props) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [search, setSearch] = useState('');
  const [pageSize, setPageSize] = useState(50);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');

  // Alle Zeilen einmalig laden (RAM-only, 128 x 261 Strings unkritisch)
  useEffect(() => {
    let cancelled = false;
    query<Row>('SELECT * FROM responses')
      .then((result) => {
        if (!cancelled) setRows(result);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Suche case-insensitive über alle Spalten (app.js loadDataBrowser)
  const filtered = useMemo(() => {
    if (!rows) return [];
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      columns.some((col) => {
        const v = row[col];
        return v !== null && v !== undefined && v.toLowerCase().includes(q);
      })
    );
  }, [rows, search, columns]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  if (error) {
    return <p className="error">{error}</p>;
  }

  return (
    <div className="data-browser">
      <div className="data-browser-actions">
        <input
          type="search"
          className="filter-input"
          placeholder="In allen Zellen suchen …"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <select
          className="filter-select"
          value={pageSize}
          onChange={(e) => {
            setPageSize(Number(e.target.value));
            setPage(1);
          }}
        >
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </div>
      <div className="data-browser-info">
        {search.trim()
          ? `${filtered.length} Treffer (von ${rows?.length ?? 0} Fällen) · ${columns.length} Variablen`
          : `${rows?.length ?? 0} Fälle · ${columns.length} Variablen`}
      </div>
      {!rows && <div className="data-loading-cell">Daten werden geladen …</div>}
      {rows && (
        <div className="data-browser-wrap">
          <table className="data-browser-table">
            <thead>
              <tr>
                <th className="data-row-idx">#</th>
                {columns.map((col) => {
                  const entry = store.resolveWithFallback(col);
                  const name = entry?.new_name ?? col;
                  const label = entry?.label ?? col;
                  const type = store.typeOf(col, 'text');
                  return (
                    <th
                      key={col}
                      className={`data-col-${type}`}
                      title={label || name}
                    >
                      {name}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 && (
                <tr>
                  <td className="data-empty" colSpan={columns.length + 1}>
                    Keine Daten gefunden.
                  </td>
                </tr>
              )}
              {pageRows.map((row, ri) => {
                const rowIdx = (safePage - 1) * pageSize + ri + 1;
                return (
                  <tr key={rowIdx}>
                    <td className="data-row-idx">{rowIdx}</td>
                    {columns.map((col) => (
                      <td key={col}>{row[col] ?? ''}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="data-browser-pager">
        <button
          className="btn btn-secondary"
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          disabled={safePage <= 1}
        >
          ‹ Zurück
        </button>
        <span className="data-page-info">
          Seite {safePage} / {totalPages}
        </span>
        <button
          className="btn btn-secondary"
          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          disabled={safePage >= totalPages}
        >
          Weiter ›
        </button>
      </div>
    </div>
  );
}
