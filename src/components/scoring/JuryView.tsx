/**
 * Ansicht E — Juryansicht (§9E).
 *
 * Knappe Platzierungen, Kann-Befunde, Widersprüche, sensible Fälle,
 * Begründungen. Keine Scheinpräzision: Werte gerundet, Abstände sichtbar.
 */

import { useMemo, useState } from 'react';
import type { ScoringResult } from '../../scoring/model';
import { activeWeightModel } from '../../scoring/config';
import { fmtNum, fmtPct, robustnessLabel } from './format';

interface Props {
  result: ScoringResult;
}

export default function JuryView({ result }: Props) {
  const [sizeClass, setSizeClass] = useState<'A' | 'B' | 'C'>('A');
  const modelKey = activeWeightModel(result.config).key;

  const companies = useMemo(
    () => result.ranked.filter((c) => c.record.sizeClass === sizeClass),
    [result, sizeClass]
  );

  // Knappe Platzierungen: Abstand zum nächsten Nachbarn ≤ 2 Punkte
  const closeRaces = useMemo(() => {
    const sorted = companies
      .map((c) => ({
        c,
        total: c.indices.find((i) => i.modelKey === modelKey)?.total ?? null,
        rank: c.indices.find((i) => i.modelKey === modelKey)?.rank ?? null,
      }))
      .filter((x): x is { c: typeof companies[number]; total: number; rank: number } =>
        x.total !== null && x.rank !== null
      )
      .sort((a, b) => a.rank - b.rank);

    return sorted
      .map((x, i) => {
        const next = sorted[i + 1];
        const prev = sorted[i - 1];
        const gapNext = next ? x.total - next.total : null;
        const gapPrev = prev ? prev.total - x.total : null;
        const minGap = gapNext !== null && gapPrev !== null ? Math.min(gapNext, gapPrev) : gapNext ?? gapPrev;
        return { ...x, gapNext, gapPrev, minGap };
      })
      .filter((x) => x.minGap !== null && x.minGap <= 2);
  }, [companies, modelKey]);

  // Sensible Fälle: sensitiv/beobachten + Review + Plausibilität hoch
  const sensitiveCases = useMemo(() => {
    return companies.filter((c) => {
      const hasHighFinding = result.findings.some(
        (f) => f.companyId === c.record.id && f.severity === 'hoch'
      );
      return c.robustness !== 'robust' || c.status.status === 'review_required' || hasHighFinding;
    });
  }, [companies, result.findings]);

  // Kann-Befunde (fließen nicht in den Index ein)
  const kannCases = useMemo(() => {
    return companies
      .map((c) => {
        const findings: string[] = [];
        const ps = c.record.patentState;
        if (ps?.kind === 'actual_zero') {
          findings.push('Keine Patente gemeldet (WIR_13 = Nein) — tatsächlicher Nullwert');
        } else if (ps?.kind === 'invalid') {
          findings.push('Patentangaben ungültig — aus Bewertung ausgeschlossen');
        } else if (ps?.kind === 'missing') {
          findings.push('Keine Patentangaben — aus Bewertung ausgeschlossen');
        } else if (c.record.patentAverage !== null && c.record.patentAverage > 20) {
          findings.push(`Hoher Patent-Durchschnitt (${fmtNum(c.record.patentAverage, 0)}/Jahr) — Ausreißer prüfen`);
        }
        const wir10 = c.record.kannValues.get('WIR_10');
        if (wir10 && /ja/i.test(wir10)) findings.push('WIR_10 = Ja (Kann-Feld)');
        const wir11 = c.record.kannValues.get('WIR_11');
        if (wir11 && wir11.trim()) findings.push(`WIR_11: ${wir11}`);
        const wir12 = c.record.kannValues.get('WIR_12');
        if (wir12 && wir12.trim()) findings.push(`WIR_12: ${wir12}`);
        return { c, findings };
      })
      .filter((x) => x.findings.length > 0);
  }, [companies]);

  // Widersprüche: STR_21 = 100 aber WIR_01 < 5 (P4), negative EBIT-Werte etc.
  const contradictions = useMemo(() => {
    return result.findings
      .filter((f) => f.severity === 'hoch' || f.severity === 'mittel')
      .map((f) => {
        const c = result.companies.find((x) => x.record.id === f.companyId);
        return { finding: f, company: c };
      })
      .filter((x): x is { finding: (typeof result.findings)[number]; company: NonNullable<typeof x.company> } => x.company !== undefined)
      .filter((x) => x.company.record.sizeClass === sizeClass || x.company.record.sizeClass === null);
  }, [result, sizeClass]);

  return (
    <div className="sc-view">
      <div className="card">
        <div className="card-kicker">Jury</div>
        <div className="card-header">
          Juryansicht — Klasse{' '}
          <select value={sizeClass} onChange={(e) => setSizeClass(e.target.value as 'A' | 'B' | 'C')}>
            <option value="A">A (bis 50 MA)</option>
            <option value="B">B (51–200 MA)</option>
            <option value="C">C (ab 201 MA)</option>
          </select>
          <span className="small">· {companies.length} bewertete Firmen</span>
        </div>
        <div className="card-desc">
          Diese Ansicht fasst entscheidungsrelevante Fälle zusammen: knappe Platzierungen,
          sensible Ergebnisse (Robustheit/Review), Kann-Befunde und Widersprüche.
          Alle Werte sind gerundet — Abstände unter 1 Punkt sind nicht interpretierbar.
        </div>
      </div>

      <div className="card">
        <div className="card-kicker">Jury</div>
        <div className="card-header">Knappe Platzierungen (Abstand ≤ 2 Punkte)</div>
        {closeRaces.length === 0 ? (
          <p className="small">Keine knappen Platzierungen in dieser Klasse.</p>
        ) : (
          <table className="sc-table">
            <thead>
              <tr>
                <th className="num">Rang</th>
                <th>Firma</th>
                <th className="num">Index</th>
                <th className="num">Abstand nach oben</th>
                <th className="num">Abstand nach unten</th>
                <th>Robustheit</th>
              </tr>
            </thead>
            <tbody>
              {closeRaces.map((x) => (
                <tr key={x.c.record.id}>
                  <td className="num mono">{x.rank}</td>
                  <td>{x.c.record.name ?? '(ohne Namen)'}</td>
                  <td className="num">{fmtPct(x.total)}</td>
                  <td className="num">{x.gapPrev !== null ? fmtNum(x.gapPrev, 1) : '–'}</td>
                  <td className="num">{x.gapNext !== null ? fmtNum(x.gapNext, 1) : '–'}</td>
                  <td><span className={`sc-status sc-status--${x.c.robustness === 'robust' ? 'ok' : x.c.robustness === 'beobachten' ? 'warn' : 'err'}`}>{robustnessLabel(x.c.robustness)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <div className="card-kicker">Jury</div>
        <div className="card-header">Sensible Fälle (Robustheit / Review / Befunde)</div>
        {sensitiveCases.length === 0 ? (
          <p className="small">Keine sensiblen Fälle in dieser Klasse.</p>
        ) : (
          <table className="sc-table">
            <thead>
              <tr><th>Firma</th><th>Index</th><th>Robustheit</th><th>Grund</th></tr>
            </thead>
            <tbody>
              {sensitiveCases.map((c) => {
                const ix = c.indices.find((i) => i.modelKey === modelKey);
                const highFindings = result.findings.filter(
                  (f) => f.companyId === c.record.id && f.severity === 'hoch'
                );
                const reasons: string[] = [];
                if (c.robustness !== 'robust') reasons.push(`Robustheit: ${robustnessLabel(c.robustness)}`);
                if (c.status.status === 'review_required') reasons.push(...c.status.reasons);
                reasons.push(...highFindings.map((f) => `${f.ruleId}: ${f.explanation}`));
                return (
                  <tr key={c.record.id}>
                    <td>{c.record.name ?? '(ohne Namen)'}</td>
                    <td className="num">{ix?.total !== null && ix?.total !== undefined ? fmtPct(ix.total) : '–'}</td>
                    <td><span className={`sc-status sc-status--${c.robustness === 'robust' ? 'ok' : c.robustness === 'beobachten' ? 'warn' : 'err'}`}>{robustnessLabel(c.robustness)}</span></td>
                    <td className="small">{reasons.join('; ')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <div className="card-kicker">Jury</div>
        <div className="card-header">Kann-Befunde (fließen nicht in den Index ein)</div>
        {kannCases.length === 0 ? (
          <p className="small">Keine Kann-Befunde in dieser Klasse.</p>
        ) : (
          <table className="sc-table">
            <thead>
              <tr><th>Firma</th><th>Befund</th></tr>
            </thead>
            <tbody>
              {kannCases.map(({ c, findings }) => (
                <tr key={c.record.id}>
                  <td>{c.record.name ?? '(ohne Namen)'}</td>
                  <td className="small">{findings.join('; ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <div className="card-kicker">Jury</div>
        <div className="card-header">Widersprüche / Plausibilität (hoch & mittel)</div>
        {contradictions.length === 0 ? (
          <p className="small">Keine relevanten Widersprüche in dieser Klasse.</p>
        ) : (
          <table className="sc-table">
            <thead>
              <tr><th>Firma</th><th>Regel</th><th>Befund</th><th>Schwere</th></tr>
            </thead>
            <tbody>
              {contradictions.map(({ finding, company }, i) => (
                <tr key={i}>
                  <td>{company.record.name ?? '(ohne Namen)'}</td>
                  <td className="mono">{finding.ruleId}</td>
                  <td className="small">{finding.explanation}</td>
                  <td><span className={`sc-status sc-status--${finding.severity === 'hoch' ? 'err' : 'warn'}`}>{finding.severity}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
