/**
 * Ansicht B — Unternehmensübersicht / Rangliste (§9B).
 *
 * Alle Firmen mit Größenklasse, Status, Gesamtindex (aktives Modell),
 * M1/M2/M3, Rang INNERHALB der Größenklasse, Robustheit, offenen Fällen
 * und Kann-Befunden. Ranglisten NUR innerhalb der Größenklasse (§1).
 */

import { useMemo, useState } from 'react';
import type { ScoredCompany, ScoringResult } from '../../scoring/model';
import { activeWeightModel } from '../../scoring/config';
import { activeTotal } from '../../scoring/benchmarks';
import { fmtNum, fmtPct, robustnessLabel, statusLabel } from './format';

interface Props {
  result: ScoringResult;
  onSelect: (company: ScoredCompany) => void;
  onGeneratePdf: (company: ScoredCompany) => void;
  pdfBusyFor: string | null;
}

const STATUS_CLASS: Record<string, string> = {
  eligible: 'sc-status sc-status--ok',
  review_required: 'sc-status sc-status--warn',
  not_eligible: 'sc-status sc-status--err',
  data_incomplete: 'sc-status sc-status--muted',
};

const ROBUSTNESS_CLASS: Record<string, string> = {
  robust: 'sc-status sc-status--ok',
  beobachten: 'sc-status sc-status--warn',
  sensitiv: 'sc-status sc-status--err',
  nicht_bewertbar: 'sc-status sc-status--muted',
};

export default function ScoringOverviewTable({ result, onSelect, onGeneratePdf, pdfBusyFor }: Props) {
  const [sizeFilter, setSizeFilter] = useState<'all' | 'A' | 'B' | 'C'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'eligible' | 'review' | 'incomplete'>('all');
  const [sortKey, setSortKey] = useState<'rank' | 'name' | 'total'>('rank');
  const modelKey = activeWeightModel(result.config).key;

  const rows = useMemo(() => {
    let list = [...result.companies];
    if (sizeFilter !== 'all') {
      list = list.filter((c) => c.record.sizeClass === sizeFilter);
    }
    switch (statusFilter) {
      case 'eligible':
        list = list.filter((c) => c.status.status === 'eligible');
        break;
      case 'review':
        list = list.filter((c) => c.status.status === 'review_required');
        break;
      case 'incomplete':
        list = list.filter((c) => c.status.status === 'data_incomplete');
        break;
    }
    if (sortKey === 'rank') {
      list.sort((a, b) => {
        const ra = a.indices.find((i) => i.modelKey === modelKey)?.rank ?? Infinity;
        const rb = b.indices.find((i) => i.modelKey === modelKey)?.rank ?? Infinity;
        if (ra !== rb) return ra - rb;
        return (a.record.name ?? '').localeCompare(b.record.name ?? '', 'de');
      });
    } else if (sortKey === 'name') {
      list.sort((a, b) => (a.record.name ?? '').localeCompare(b.record.name ?? '', 'de'));
    } else {
      list.sort((a, b) => (activeTotal(b, modelKey) ?? -1) - (activeTotal(a, modelKey) ?? -1));
    }
    return list;
  }, [result, sizeFilter, statusFilter, sortKey, modelKey]);

  const kannFindings = (c: ScoredCompany): string[] => {
    const out: string[] = [];
    const m2 = c.m2;
    if (!m2) return out;
    for (const ind of m2.indicators) {
      if (ind.key === 'PATENTE') {
        if (ind.rawValue !== null && ind.rawValue > 0) {
          out.push(`Patente Ø ${fmtNum(ind.rawValue, 0)}`);
        }
      }
    }
    const wir13 = c.record.wir13;
    if (wir13 === 'A1' || /^ja$/i.test(wir13 ?? '')) {
      out.push('Patente gemeldet (WIR_13 = Ja)');
    }
    return out;
  };

  return (
    <div className="sc-view">
      <div className="card">
        <div className="card-kicker">Bewertung</div>
        <div className="card-header">
          Bewertete Firmen — {result.ranked.length} von {result.companies.length}
          <span className="filters">
            <select value={sizeFilter} onChange={(e) => setSizeFilter(e.target.value as 'all' | 'A' | 'B' | 'C')}>
              <option value="all">Alle Klassen</option>
              <option value="A">Klasse A (bis 50)</option>
              <option value="B">Klasse B (51–200)</option>
              <option value="C">Klasse C (ab 201)</option>
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | 'eligible' | 'review' | 'incomplete')}>
              <option value="all">Alle Status</option>
              <option value="eligible">Bewertbar</option>
              <option value="review">Review</option>
              <option value="incomplete">Unvollständig</option>
            </select>
            <select value={sortKey} onChange={(e) => setSortKey(e.target.value as 'rank' | 'name' | 'total')}>
              <option value="rank">Sortierung: Rang</option>
              <option value="total">Sortierung: Index</option>
              <option value="name">Sortierung: Name</option>
            </select>
          </span>
        </div>
        <div className="card-desc">
          Rang und Index beziehen sich auf das aktive Modell ({activeWeightModel(result.config).label},
          {' '}Arbeitsvorschlag). Ranglisten gelten ausschließlich innerhalb der Größenklasse.
        </div>
        <table className="sc-table overview">
          <thead>
            <tr>
              <th className="num">#</th>
              <th>Firma</th>
              <th>Klasse</th>
              <th>Status</th>
              <th className="num">Index</th>
              <th className="num">M1</th>
              <th className="num">M2</th>
              <th className="num">M3*</th>
              <th className="num">Rang</th>
              <th>Robustheit</th>
              <th>Kann-Befunde</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const ix = c.indices.find((i) => i.modelKey === modelKey);
              const kann = kannFindings(c);
              return (
                <tr key={c.record.id} className={c.status.status === 'data_incomplete' ? 'sc-row--muted' : ''}>
                  <td className="num mono">{ix?.rank ?? '–'}</td>
                  <td>{c.record.name ?? <em>(ohne Namen)</em>}</td>
                  <td className="mono">{c.record.sizeClass ?? '–'}</td>
                  <td><span className={STATUS_CLASS[c.status.status] ?? ''}>{statusLabel(c.status.status)}</span></td>
                  <td className="num">{ix?.total !== null && ix?.total !== undefined ? fmtPct(ix.total) : '–'}</td>
                  <td className="num">{c.m1?.scoreA !== null && c.m1?.scoreA !== undefined ? fmtPct(c.m1.scoreA) : '–'}</td>
                  <td className="num">{c.m2?.score !== null && c.m2?.score !== undefined ? fmtPct(c.m2.score) : '–'}</td>
                  <td className="num">{c.m3?.provisionalScore !== null && c.m3?.provisionalScore !== undefined ? fmtPct(c.m3.provisionalScore) : '–'}</td>
                  <td className="num mono">{ix?.rank ? `${ix.rank}. / ${ix.rankBase}` : '–'}</td>
                  <td><span className={ROBUSTNESS_CLASS[c.robustness] ?? ''}>{robustnessLabel(c.robustness)}</span></td>
                  <td className="small">{kann.length > 0 ? kann.join(' · ') : ''}</td>
                  <td>
                    <button className="btn small-btn" onClick={() => onSelect(c)}>
                      Details
                    </button>
                    <button
                      className="btn small-btn"
                      onClick={() => onGeneratePdf(c)}
                      disabled={pdfBusyFor === c.record.id}
                      title="Innovationsbilanz-PDF generieren"
                    >
                      {pdfBusyFor === c.record.id ? 'PDF…' : 'PDF'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="small sc-footnote">
          * M3 = KI-Innovationsscore (LLM-Jury „Wirkung der Innovation", ×20 → 0–100); vor der KI-Auswertung leer.
          Kann-Befunde fließen NICHT in den Index ein (§5).
        </p>
      </div>
    </div>
  );
}
