/**
 * Ansicht A — Datenqualität (§9A).
 *
 * Übersicht je Firma: Status, Größenklasse, gültige/fehlende/n.r.-Items,
 * Vollständigkeit, Ausschlussgründe. Plus Zusammenfassung der Plausibilitäts-
 * befunde (P1–P6) mit Review-Status.
 */

import { useMemo, useState } from 'react';
import type { ScoringResult } from '../../scoring/model';
import { PLAUSIBILITY_RULES } from '../../scoring/plausibility';
import { fmtPct, statusLabel } from './format';

interface Props {
  result: ScoringResult;
}

const STATUS_CLASS: Record<string, string> = {
  eligible: 'sc-status sc-status--ok',
  review_required: 'sc-status sc-status--warn',
  not_eligible: 'sc-status sc-status--err',
  data_incomplete: 'sc-status sc-status--muted',
};

export default function QualityView({ result }: Props) {
  const [filter, setFilter] = useState<'all' | 'problems'>('all');
  const q = result.quality;

  const rows = useMemo(() => {
    const withReasons = result.companies.map((c) => ({
      company: c,
      reasons: c.status.reasons,
    }));
    if (filter === 'problems') {
      return withReasons.filter(
        (r) => r.company.status.status !== 'eligible' || r.reasons.length > 0
      );
    }
    return withReasons;
  }, [result, filter]);

  const findingsByCompany = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of result.findings) {
      m.set(f.companyId, (m.get(f.companyId) ?? 0) + 1);
    }
    return m;
  }, [result.findings]);

  const findingsByRule = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of result.findings) {
      m.set(f.ruleId, (m.get(f.ruleId) ?? 0) + 1);
    }
    return m;
  }, [result.findings]);

  return (
    <div className="sc-view">
      <div className="card">
        <div className="card-kicker">Datenqualität</div>
        <div className="card-header">Datenqualität — Zusammenfassung</div>
        <div className="card-desc">
          Grundlage: {q.totalRows} Zeilen · {q.testRows} Test-Datensätze ausgeschlossen ·{' '}
          {q.duplicates} Dubletten · {q.notSubmitted} nicht abgeschickt · {q.incomplete} unvollständig ·{' '}
          {q.complete} bewertbare Datensätze. In der Wertung zählen ausschließlich abgeschickte
          Fragebögen (Absende-Datum in „Datum Abgeschickt“ vorhanden).
          Berechnet am {new Date(result.computedAt).toLocaleString('de-DE')}.
        </div>
        <div className="sc-quality-grid">
          <div className="sc-quality-stat">
            <div className="sc-quality-num">{q.totalRows}</div>
            <div className="small">Zeilen gesamt</div>
          </div>
          <div className="sc-quality-stat">
            <div className="sc-quality-num">{q.testRows}</div>
            <div className="small">Test-Datensätze</div>
          </div>
          <div className="sc-quality-stat">
            <div className="sc-quality-num">{q.duplicates}</div>
            <div className="small">Dubletten</div>
          </div>
          <div className="sc-quality-stat">
            <div className="sc-quality-num">{q.notSubmitted}</div>
            <div className="small">Nicht abgeschickt</div>
          </div>
          <div className="sc-quality-stat">
            <div className="sc-quality-num">{q.incomplete}</div>
            <div className="small">Unvollständig</div>
          </div>
          <div className="sc-quality-stat">
            <div className="sc-quality-num">{q.complete}</div>
            <div className="small">Bewertbar</div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-kicker">Datenqualität</div>
        <div className="card-header">Plausibilitätsbefunde (P1–P6)</div>
        <div className="card-desc">
          Befunde führen nicht automatisch zum Ausschluss — sie sind Review-Hinweise (§7).
          Negative oder über 100 % liegende Werte werden nicht gelöscht.
        </div>
        <table className="sc-table">
          <thead>
            <tr>
              <th>Regel</th>
              <th>Beschreibung</th>
              <th className="num">Befunde</th>
            </tr>
          </thead>
          <tbody>
            {PLAUSIBILITY_RULES.map((r) => (
              <tr key={r.id}>
                <td className="mono">{r.id}</td>
                <td>{r.label}</td>
                <td className="num">{findingsByRule.get(r.id) ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="card-kicker">Datenqualität</div>
        <div className="card-header">
          Firmenübersicht
          <span className="filters">
            <button
              className={filter === 'all' ? 'btn small-btn active' : 'btn small-btn'}
              onClick={() => setFilter('all')}
            >
              Alle ({q.perCompany.length})
            </button>
            <button
              className={filter === 'problems' ? 'btn small-btn active' : 'btn small-btn'}
              onClick={() => setFilter('problems')}
            >
              Nur Auffälligkeiten
            </button>
          </span>
        </div>
        <table className="sc-table overview">
          <thead>
            <tr>
              <th>Firma</th>
              <th>Status</th>
              <th>Klasse</th>
              <th className="num">Beantwortet</th>
              <th className="num">Fehlend</th>
              <th className="num">n. r.</th>
              <th className="num">Vollständigkeit</th>
              <th className="num">Befunde</th>
              <th>Hinweise</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ company, reasons }) => {
              const qc = q.perCompany.find((p) => p.id === company.record.id);
              return (
                <tr key={company.record.id}>
                  <td>{company.record.name ?? <em>(ohne Namen)</em>}</td>
                  <td><span className={STATUS_CLASS[company.status.status] ?? ''}>{statusLabel(company.status.status)}</span></td>
                  <td className="mono">{company.record.sizeClass ?? '–'}</td>
                  <td className="num">{qc?.answeredItems ?? '–'}/66</td>
                  <td className="num">{qc?.missingItems ?? '–'}</td>
                  <td className="num">{qc?.notApplicableItems ?? '–'}</td>
                  <td className="num">{fmtPct((qc?.completeness ?? 0) * 100)}</td>
                  <td className="num">{findingsByCompany.get(company.record.id) ?? 0}</td>
                  <td className="small">
                    {reasons.length > 0 ? reasons.join('; ') : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
