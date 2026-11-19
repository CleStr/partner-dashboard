/**
 * ScoringView — Container für die Ansichten A–F (§9).
 *
 * Untertabs: A Datenqualität · B Übersicht · C Detail · D Methodenvergleich ·
 * E Jury · F Konfiguration. Verwaltet die Auswahl für Ansicht C.
 */

import { useMemo, useState } from 'react';
import type { ScoredCompany, ScoringResult } from '../../scoring/model';
import { computeBenchmarks } from '../../scoring/benchmarks';
import { GESTALTUNGSFELDER } from '../../scoring/items';
import { downloadCompanyPdf, downloadAllPdfsAsZip } from '../../report/download';
import QualityView from './QualityView';
import ScoringOverviewTable from './ScoringOverviewTable';
import CompanyDetailView from './CompanyDetailView';
import MethodComparisonView from './MethodComparisonView';
import JuryView from './JuryView';
import ConfigView from './ConfigView';

export type ScoringTab = 'quality' | 'overview' | 'detail' | 'methods' | 'jury' | 'config';

interface Props {
  result: ScoringResult;
  config: ScoringResult['config'];
  onConfigChange: (next: ScoringResult['config']) => void;
}

const TABS: { key: ScoringTab; label: string }[] = [
  { key: 'quality', label: 'A · Datenqualität' },
  { key: 'overview', label: 'B · Übersicht' },
  { key: 'detail', label: 'C · Unternehmensdetail' },
  { key: 'methods', label: 'D · Methodenvergleich' },
  { key: 'jury', label: 'E · Jury' },
  { key: 'config', label: 'F · Konfiguration' },
];

export default function ScoringView({ result, config, onConfigChange }: Props) {
  const [tab, setTab] = useState<ScoringTab>('overview');
  const [selected, setSelected] = useState<ScoredCompany | null>(null);
  const [pdfBusyFor, setPdfBusyFor] = useState<string | null>(null);
  const [batch, setBatch] = useState<{
    running: boolean;
    done: number;
    total: number;
    current: string | null;
    error: string | null;
  }>({ running: false, done: 0, total: 0, current: null, error: null });

  const benchmarks = useMemo(
    () => computeBenchmarks(result, GESTALTUNGSFELDER),
    [result]
  );

  const benchFor = (c: ScoredCompany) =>
    c.record.sizeClass ? benchmarks.get(c.record.sizeClass) ?? null : null;

  const openDetail = (c: ScoredCompany) => {
    setSelected(c);
    setTab('detail');
  };

  // Einzel-PDF aus der Übersichtstabelle
  const handlePdf = async (c: ScoredCompany) => {
    setPdfBusyFor(c.record.id);
    try {
      await downloadCompanyPdf(c, benchFor(c));
    } finally {
      setPdfBusyFor(null);
    }
  };

  // Batch: alle bewerteten Firmen als ZIP
  const handleBatch = async () => {
    const companies = result.ranked;
    if (companies.length === 0) return;
    setBatch({ running: true, done: 0, total: companies.length, current: null, error: null });
    try {
      const { failures } = await downloadAllPdfsAsZip(companies, benchFor, (p) =>
        setBatch((b) => ({ ...b, done: p.done, total: p.total, current: p.currentName }))
      );
      const error =
        failures.length > 0
          ? `${failures.length} PDF(s) fehlgeschlagen: ${failures.map((f) => f.name).join(', ')}`
          : null;
      setBatch((b) => ({ ...b, running: false, current: null, error }));
    } catch (err) {
      setBatch((b) => ({
        ...b,
        running: false,
        current: null,
        error: err instanceof Error ? err.message : 'Unbekannter Fehler beim Batch-Download.',
      }));
    }
  };

  return (
    <div className="scoring-view">
      <div className="sc-tabs">
        {TABS.map((t) => (
          <button
            key={t.key}
            className={`sc-tab ${tab === t.key ? 'active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="card" style={{ marginBottom: '1rem' }}>
          <div className="card-kicker">Bewertung</div>
          <div className="card-header">
            PDF-Berichte
            <span className="filters">
              <button
                className="btn primary"
                onClick={handleBatch}
                disabled={batch.running || result.ranked.length === 0}
                title="Innovationsbilanz-PDF für alle bewerteten Firmen als ZIP generieren"
              >
                {batch.running
                  ? `Generiere ${batch.done}/${batch.total}${batch.current ? ` — ${batch.current}` : ''}…`
                  : `Alle PDFs generieren (${result.ranked.length})`}
              </button>
            </span>
          </div>
          <div className="card-desc">
            Erstellt für jede bewertete Firma die unternehmensspezifische Innovationsbilanz
            (25 Seiten) und lädt alle PDFs als ZIP-Datei herunter. Einzelne PDFs gibt es
            je Zeile über den „PDF"-Button oder in der Detailansicht.
          </div>
          {batch.error && (
            <div className="sc-review-note">
              <strong>Hinweis:</strong> {batch.error}
            </div>
          )}
        </div>
      )}

      {tab === 'quality' && <QualityView result={result} />}
      {tab === 'overview' && (
        <ScoringOverviewTable
          result={result}
          onSelect={openDetail}
          onGeneratePdf={handlePdf}
          pdfBusyFor={pdfBusyFor}
        />
      )}
      {tab === 'detail' && selected && (
        <CompanyDetailView
          company={selected}
          result={result}
          benchmarks={benchmarks}
          onBack={() => setTab('overview')}
        />
      )}
      {tab === 'detail' && !selected && (
        <div className="card">
          <div className="card-kicker">Unternehmensdetail</div>
          <div className="card-header">Unternehmensdetail</div>
          <p className="small">Bitte eine Firma in der Übersicht (Tab B) auswählen.</p>
        </div>
      )}
      {tab === 'methods' && <MethodComparisonView result={result} />}
      {tab === 'jury' && <JuryView result={result} />}
      {tab === 'config' && <ConfigView config={config} onConfigChange={onConfigChange} scoringResult={result} />}
    </div>
  );
}
