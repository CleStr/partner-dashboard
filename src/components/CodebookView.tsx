import { useEffect, useMemo, useState } from 'react';
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, AlignmentType, BorderStyle, WidthType } from 'docx';
import { TYPE_LABELS_DE, buildCodebook } from '../codebook';
import type { CodebookEntry } from '../codebook';
import type { OverviewEntry, OrdinalStats } from '../stats';

interface Props {
  entries: OverviewEntry[];
}

interface StatTile {
  label: string;
  value: string;
}

// renderCodebookStats (app.js Z. 660-758): Kacheln je Statistik-Typ.
function statTiles(entry: CodebookEntry): StatTile[] {
  const stats = entry.stats;
  switch (stats.kind) {
    case 'metrisch': {
      const s = stats.stats;
      return [
        { label: 'N', value: String(s.n) },
        { label: 'Fehlend', value: String(s.missing) },
        { label: 'Mittelwert', value: String(s.mean) },
        { label: 'Median', value: String(s.median) },
        { label: 'Std.abw.', value: String(s.std) },
        { label: 'Minimum', value: String(s.min) },
        { label: 'Maximum', value: String(s.max) },
        { label: 'Q25', value: String(s.q25) },
        { label: 'Q75', value: String(s.q75) },
      ];
    }
    case 'ordinal':
    case 'nominal': {
      const s = stats.stats;
      const tiles: StatTile[] = [
        { label: 'N', value: String(s.n) },
        { label: 'Fehlend', value: String(s.missing) },
        { label: 'Kategorien', value: String(s.n_unique) },
      ];
      if (stats.kind === 'ordinal') {
        const o = stats.stats as OrdinalStats;
        if (o.mean !== null && o.mean !== undefined) {
          tiles.push({ label: 'Mittelwert', value: String(o.mean) });
        }
        if (o.std !== null && o.std !== undefined) {
          tiles.push({ label: 'Std.abw.', value: String(o.std) });
        }
      }
      return tiles;
    }
    case 'text': {
      const s = stats.stats;
      return [
        { label: 'N', value: String(s.n) },
        { label: 'Ausgefüllt', value: String(s.filled) },
        { label: 'Fehlend', value: String(s.missing) },
        { label: 'Eindeutig', value: String(s.n_unique) },
        { label: 'Ø Zeichen', value: String(s.avg_length) },
      ];
    }
    case 'datum': {
      const s = stats.stats;
      return [
        { label: 'N', value: String(s.n) },
        { label: 'Gültig', value: String(s.valid) },
        { label: 'Fehlend', value: String(s.missing) },
        { label: 'Frühestes', value: s.min },
        { label: 'Spätestes', value: s.max },
      ];
    }
    case 'id': {
      const s = stats.stats;
      return [
        { label: 'N', value: String(s.n) },
        { label: 'Eindeutig', value: String(s.n_unique) },
        { label: 'Fehlend', value: String(s.missing) },
      ];
    }
    default:
      return [];
  }
}

function CodebookStats({ entry }: { entry: CodebookEntry }) {
  const stats = entry.stats;
  if (stats.kind === 'error') {
    return <p className="error">{stats.stats.error}</p>;
  }
  const tiles = statTiles(entry);
  const cats =
    stats.kind === 'ordinal' || stats.kind === 'nominal'
      ? stats.stats.categories
      : null;
  const maxCount = cats ? Math.max(...cats.map((c) => c.count), 1) : 1;

  return (
    <div className="codebook-stats">
      <h3>Deskriptive Statistik</h3>
      {stats.kind === 'datum' ? (
        // Original rendert Datum in zwei detail-stats-Blöcken
        <>
          <div className="detail-stats">
            {tiles.slice(0, 3).map((t) => (
              <div key={t.label} className="detail-stat">
                <div className="detail-stat-value">{t.value}</div>
                <div className="detail-stat-label">{t.label}</div>
              </div>
            ))}
          </div>
          <div className="detail-stats">
            {tiles.slice(3).map((t) => (
              <div key={t.label} className="detail-stat">
                <div className="detail-stat-value">{t.value}</div>
                <div className="detail-stat-label">{t.label}</div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="detail-stats">
          {tiles.map((t) => (
            <div key={t.label} className="detail-stat">
              <div className="detail-stat-value">{t.value}</div>
              <div className="detail-stat-label">{t.label}</div>
            </div>
          ))}
        </div>
      )}
      {cats && (
        <table className="freq-table">
          <thead>
            <tr>
              <th>Wert</th>
              <th>Häufigkeit</th>
              <th>Verteilung</th>
              <th>%</th>
            </tr>
          </thead>
          <tbody>
            {cats.map((c) => (
              <tr key={c.value}>
                <td>{c.value}</td>
                <td className="freq-value">{c.count}</td>
                <td>
                  <div className="freq-bar-bg">
                    <div
                      className="freq-bar"
                      style={{ width: `${(c.count / maxCount) * 100}%` }}
                    />
                  </div>
                </td>
                <td className="freq-percent">{c.percent}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// Word-Export (app.py Z. 1393-1487): Titel, Meta-Absatz, pro Variable
// Heading 1 + Meta-Tabelle + Heading 2 + stats_text + Trennlinie.
async function exportWord(entries: CodebookEntry[], datasetName: string) {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`;
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

  const borderStyle = { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' };
  const tableBorders = {
    top: borderStyle,
    bottom: borderStyle,
    left: borderStyle,
    right: borderStyle,
    insideHorizontal: borderStyle,
    insideVertical: borderStyle,
  };

  const children: (Paragraph | Table)[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      children: [new TextRun('Codebuch – TOP100 Analyse-Plattform')],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: `Erstellt am: ${dateStr} ${timeStr}\nDatensatz: ${datasetName}\nAnzahl Variablen: ${entries.length}`,
          size: 20,
          color: '6B7280',
        }),
      ],
    }),
    new Paragraph({ text: '' }),
  ];

  entries.forEach((entry, i) => {
    const headingText =
      entry.label !== entry.name
        ? `${i + 1}. ${entry.label}  (${entry.name})`
        : `${i + 1}. ${entry.label}`;
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun(headingText)],
      })
    );
    const metaCell = (key: string, value: string) =>
      new TableRow({
        children: [
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: key, bold: true })] })],
            width: { size: 30, type: WidthType.PERCENTAGE },
          }),
          new TableCell({
            children: [new Paragraph({ children: [new TextRun(value)] })],
            width: { size: 70, type: WidthType.PERCENTAGE },
          }),
        ],
      });
    children.push(
      new Table({
        borders: tableBorders,
        rows: [
          metaCell('Variablenname', entry.name),
          metaCell('Label', entry.label),
          metaCell('Variablentyp', TYPE_LABELS_DE[entry.type] ?? entry.type),
          metaCell(
            'Skalenbeschriftungen',
            entry.scale_labels.length > 0 ? entry.scale_labels.join(', ') : '–'
          ),
        ],
      })
    );
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [new TextRun('Deskriptive Statistik')],
      })
    );
    entry.stats_text.split('\n').forEach((line) => {
      children.push(
        new Paragraph({
          text: line,
          spacing: { after: 0 },
        })
      );
    });
    children.push(
      new Paragraph({
        text: '_'.repeat(60),
        spacing: { after: 240 },
      })
    );
  });

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: 'Calibri', size: 22 },
        },
      },
    },
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Codebuch_TOP100_${stamp}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function CodebookView({ entries }: Props) {
  const [filter, setFilter] = useState('');
  const [codebook, setCodebook] = useState<CodebookEntry[] | null>(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  // Codebuch einmalig aus den Overview-Einträgen bauen (inkl. Scale-Labels)
  useEffect(() => {
    let cancelled = false;
    buildCodebook(entries)
      .then((result) => {
        if (!cancelled) setCodebook(result);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [entries]);

  const filtered = useMemo(() => {
    if (!codebook) return [];
    const q = filter.trim().toLowerCase();
    if (!q) return codebook;
    return codebook.filter(
      (e) =>
        e.name.toLowerCase().includes(q) || e.label.toLowerCase().includes(q)
    );
  }, [codebook, filter]);

  const handleExport = async () => {
    if (!codebook) return;
    setExporting(true);
    setError('');
    try {
      await exportWord(codebook, 'TOP100 Partner-Auswertung');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setExporting(false);
  };

  if (error) {
    return <p className="error">{error}</p>;
  }

  return (
    <div className="codebook">
      <div className="codebook-actions">
        <input
          type="search"
          className="filter-input"
          placeholder="Variable suchen …"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          className="btn btn-primary"
          onClick={handleExport}
          disabled={exporting || !codebook}
        >
          {exporting ? 'Export läuft …' : 'Word-Export'}
        </button>
      </div>
      {!codebook && <div className="codebook-loading">Codebuch wird erstellt …</div>}
      {codebook && filtered.length === 0 && (
        <div className="codebook-empty">Keine Variablen gefunden.</div>
      )}
      {codebook && filtered.length > 0 && (
        <div className="codebook-list">
          {filtered.map((entry) => (
            <div key={entry.name} className="codebook-entry">
              <div className="codebook-entry-header">
                <div className="codebook-entry-title">
                  <span className="codebook-idx">#{entry.index + 1}</span>
                  <span className="codebook-entry-name">{entry.label}</span>
                  <span className={`type-badge type-${entry.type}`}>
                    {TYPE_LABELS_DE[entry.type] ?? entry.type}
                  </span>
                </div>
              </div>
              <table className="codebook-meta-table">
                <tbody>
                  <tr>
                    <th>Variablenname</th>
                    <td>{entry.name}</td>
                  </tr>
                  <tr>
                    <th>Label</th>
                    <td>{entry.label}</td>
                  </tr>
                  <tr>
                    <th>Variablentyp</th>
                    <td>{TYPE_LABELS_DE[entry.type] ?? entry.type}</td>
                  </tr>
                  <tr>
                    <th>Skalenbeschriftungen</th>
                    <td>
                      {entry.scale_labels.length > 0 ? (
                        entry.scale_labels.map((s) => (
                          <span key={s} className="scale-chip">{s}</span>
                        ))
                      ) : (
                        '–'
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
              <CodebookStats entry={entry} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
