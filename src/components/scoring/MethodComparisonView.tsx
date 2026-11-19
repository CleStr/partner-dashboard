/**
 * Ansicht D — Methodenvergleich (§9D).
 *
 * M1-A/B/C, drei Gesamtmodelle, Rangkorrelationen (Spearman),
 * Rangverschiebungen, Top-10/Top-100-Veränderung je Größenklasse.
 */

import { useMemo, useState } from 'react';
import type { ScoringResult } from '../../scoring/model';
import { WEIGHT_MODELS, activeWeightModel } from '../../scoring/config';
import { fmtNum, fmtPct } from './format';

interface Props {
  result: ScoringResult;
}

function spearman(a: (number | null)[], b: (number | null)[]): number | null {
  const pairs = a
    .map((x, i) => ({ x, y: b[i] }))
    .filter((p): p is { x: number; y: number } => p.x !== null && p.y !== null);
  if (pairs.length < 3) return null;
  const rank = (arr: number[]) => {
    const idx = arr.map((v, i) => ({ v, i })).sort((p, q) => p.v - q.v);
    const r = new Array<number>(arr.length);
    let i = 0;
    while (i < idx.length) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j++;
      const mid = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k].i] = mid;
      i = j + 1;
    }
    return r;
  };
  const ra = rank(pairs.map((p) => p.x));
  const rb = rank(pairs.map((p) => p.y));
  const ma = ra.reduce((s, v) => s + v, 0) / ra.length;
  const mb = rb.reduce((s, v) => s + v, 0) / rb.length;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) ** 2;
    db += (rb[i] - mb) ** 2;
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : null;
}

export default function MethodComparisonView({ result }: Props) {
  const [sizeClass, setSizeClass] = useState<'A' | 'B' | 'C'>('A');
  const activeKey = activeWeightModel(result.config).key;

  const companies = useMemo(
    () => result.ranked.filter((c) => c.record.sizeClass === sizeClass),
    [result, sizeClass]
  );

  const modelTotals = useMemo(() => {
    return WEIGHT_MODELS.map((m) => ({
      key: m.key,
      label: m.label,
      totals: companies.map((c) => c.indices.find((i) => i.modelKey === m.key)?.total ?? null),
    }));
  }, [companies]);

  const correlations = useMemo(() => {
    const out: { a: string; b: string; rho: number | null }[] = [];
    for (let i = 0; i < modelTotals.length; i++) {
      for (let j = i + 1; j < modelTotals.length; j++) {
        out.push({
          a: modelTotals[i].label,
          b: modelTotals[j].label,
          rho: spearman(modelTotals[i].totals, modelTotals[j].totals),
        });
      }
    }
    return out;
  }, [modelTotals]);

  const rankShifts = useMemo(() => {
    return companies
      .map((c) => {
        const ranks = WEIGHT_MODELS.map((m) => ({
          key: m.key,
          rank: c.indices.find((i) => i.modelKey === m.key)?.rank ?? null,
        }));
        const active = ranks.find((r) => r.key === activeKey)?.rank ?? null;
        const maxDelta = Math.max(
          0,
          ...ranks.map((r) => (r.rank !== null && active !== null ? Math.abs(r.rank - active) : 0))
        );
        return { company: c, ranks, active, maxDelta };
      })
      .sort((a, b) => b.maxDelta - a.maxDelta);
  }, [companies, activeKey]);

  const top10Changes = useMemo(() => {
    const activeRanks = companies
      .map((c) => ({
        c,
        rank: c.indices.find((i) => i.modelKey === activeKey)?.rank ?? null,
      }))
      .filter((x): x is { c: typeof companies[number]; rank: number } => x.rank !== null)
      .sort((a, b) => a.rank - b.rank)
      .slice(0, 10);
    return WEIGHT_MODELS.map((m) => {
      const top10Active = new Set(activeRanks.map((x) => x.c.record.id));
      const top10Model = new Set(
        companies
          .map((c) => ({ id: c.record.id, rank: c.indices.find((i) => i.modelKey === m.key)?.rank ?? null }))
          .filter((x): x is { id: string; rank: number } => x.rank !== null)
          .sort((a, b) => a.rank - b.rank)
          .slice(0, 10)
          .map((x) => x.id)
      );
      const added = [...top10Model].filter((id) => !top10Active.has(id)).length;
      return { model: m.label, key: m.key, overlap: 10 - added, added };
    });
  }, [companies, activeKey]);

  // M1-A vs. M1-B Vergleich
  const m1ab = useMemo(() => {
    return companies
      .map((c) => ({
        name: c.record.name,
        a: c.m1?.scoreA ?? null,
        b: c.m1?.scoreB ?? null,
      }))
      .map((x) => ({ ...x, diff: x.a !== null && x.b !== null ? x.a - x.b : null }));
  }, [companies]);

  return (
    <div className="sc-view">
      <div className="card">
        <div className="card-kicker">Methodenvergleich</div>
        <div className="card-header">
          Methodenvergleich — Klasse{' '}
          <select value={sizeClass} onChange={(e) => setSizeClass(e.target.value as 'A' | 'B' | 'C')}>
            <option value="A">A (bis 50 MA)</option>
            <option value="B">B (51–200 MA)</option>
            <option value="C">C (ab 201 MA)</option>
          </select>
          <span className="small">· {companies.length} bewertete Firmen</span>
        </div>
        <div className="card-desc">
          Vergleich der Aggregations- und Gewichtungsalternativen (§3). Das aktive Modell ist{' '}
          <strong>{activeWeightModel(result.config).label}</strong> (Arbeitsvorschlag).
          M1-C ist explorativ und geht nicht in den Index ein.
        </div>
      </div>

      <div className="card">
        <div className="card-kicker">Methodenvergleich</div>
        <div className="card-header">Gesamtmodelle — Rangkorrelation (Spearman)</div>
        <table className="sc-table">
          <thead>
            <tr><th>Modellpaar</th><th className="num">ρ</th><th>Interpretation</th></tr>
          </thead>
          <tbody>
            {correlations.map((c, i) => (
              <tr key={i}>
                <td>{c.a} ↔ {c.b}</td>
                <td className="num">{c.rho !== null ? fmtNum(c.rho, 3) : '–'}</td>
                <td className="small">
                  {c.rho === null ? 'zu wenige Fälle' : c.rho >= 0.95 ? 'praktisch identische Rangfolge' : c.rho >= 0.8 ? 'stabile Rangfolge' : 'nennenswerte Unterschiede — Robustheit prüfen'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="card-kicker">Methodenvergleich</div>
        <div className="card-header">Top-10-Veränderung gegenüber aktivem Modell</div>
        <table className="sc-table">
          <thead>
            <tr><th>Modell</th><th className="num">Übereinstimmung Top 10</th><th className="num">Neu in Top 10</th></tr>
          </thead>
          <tbody>
            {top10Changes.map((t) => (
              <tr key={t.key} className={t.key === activeKey ? 'sc-row--active' : ''}>
                <td>{t.model}{t.key === activeKey ? ' (aktiv)' : ''}</td>
                <td className="num">{t.overlap}/10</td>
                <td className="num">{t.added}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="card-kicker">Methodenvergleich</div>
        <div className="card-header">Größte Rangverschiebungen (alle Modelle vs. aktiv)</div>
        <table className="sc-table overview">
          <thead>
            <tr>
              <th>Firma</th>
              {WEIGHT_MODELS.map((m) => <th key={m.key} className="num">{m.label}</th>)}
              <th className="num">Max. Δ Rang</th>
            </tr>
          </thead>
          <tbody>
            {rankShifts.slice(0, 15).map(({ company, ranks, maxDelta }) => (
              <tr key={company.record.id}>
                <td>{company.record.name ?? '(ohne Namen)'}</td>
                {ranks.map((r) => <td key={r.key} className="num mono">{r.rank ?? '–'}</td>)}
                <td className={`num ${maxDelta > 2 ? 'sc-neg' : ''}`}>{maxDelta}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="card-kicker">Methodenvergleich</div>
        <div className="card-header">M1-A (GF-Ø) vs. M1-B (Item-Ø)</div>
        <div className="card-desc">
          M1-A gewichtet alle 8 Gestaltungsfelder gleich, M1-B alle Items gleich — bei ungleicher
          Item-Zahl je GF führen beide zu unterschiedlichen Werten.
        </div>
        <table className="sc-table overview">
          <thead>
            <tr><th>Firma</th><th className="num">M1-A</th><th className="num">M1-B</th><th className="num">Δ</th></tr>
          </thead>
          <tbody>
            {m1ab.sort((a, b) => Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0)).map((r) => (
              <tr key={r.name}>
                <td>{r.name ?? '(ohne Namen)'}</td>
                <td className="num">{r.a !== null ? fmtPct(r.a) : '–'}</td>
                <td className="num">{r.b !== null ? fmtPct(r.b) : '–'}</td>
                <td className={`num ${(r.diff ?? 0) < 0 ? 'sc-neg' : ''}`}>{r.diff !== null ? `${r.diff >= 0 ? '+' : ''}${fmtNum(r.diff, 1)}` : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="card-kicker">Methodenvergleich</div>
        <div className="card-header">M1-C (explorativ) — Verteilungskennzahlen je Firma</div>
        <div className="card-desc">
          Varianz, Standardabweichung, Schiefe, Cronbachs α und Item-Rest-Korrelationen dienen der
          Methodenentwicklung und gehen nicht in den Index ein.
        </div>
        <table className="sc-table overview">
          <thead>
            <tr>
              <th>Firma</th>
              <th className="num">GF-Varianz</th>
              <th className="num">GF-SD</th>
              <th className="num">Schiefe</th>
              <th className="num">Cronbachs α</th>
              <th className="num">Ø Item-Rest-r</th>
            </tr>
          </thead>
          <tbody>
            {companies.map((c) => {
              const s = c.m1?.scoreC ?? null;
              const irc = s ? [...s.itemRestCorrelations.values()] : [];
              const avgIrc = irc.length > 0 ? irc.reduce((a, b) => a + b, 0) / irc.length : null;
              return (
                <tr key={c.record.id}>
                  <td>{c.record.name ?? '(ohne Namen)'}</td>
                  <td className="num">{s ? fmtNum(s.variance, 1) : '–'}</td>
                  <td className="num">{s ? fmtNum(s.sd, 1) : '–'}</td>
                  <td className="num">{s && s.skewness !== null ? fmtNum(s.skewness, 2) : '–'}</td>
                  <td className="num">{s && s.cronbachsAlpha !== null ? fmtNum(s.cronbachsAlpha, 2) : '–'}</td>
                  <td className="num">{avgIrc !== null ? fmtNum(avgIrc, 2) : '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
