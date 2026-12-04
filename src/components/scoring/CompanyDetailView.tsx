/**
 * Ansicht C — Unternehmensdetail (§9C) mit Drill-down (§11).
 *
 * Drill-down-Pfad: Gesamtscore → Module → Gestaltungsfelder → Items →
 * Rohantwort → Rekodierung → Gewicht → Formel.
 * Radar NUR auf 8-GF-Ebene (§10). Vergleiche nur innerhalb der Größenklasse.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import type { ScoredCompany, ScoringResult } from '../../scoring/model';
import { GESTALTUNGSFELDER, M1_ITEMS, findM1Item } from '../../scoring/items';
import { activeWeightModel } from '../../scoring/config';
import { type ClassBenchmark } from '../../scoring/benchmarks';
import PowerBar from './PowerBar';
import { downloadCompanyPdf } from '../../report/download';
import { fmtPct, fmtPct1, fmtNum, powerScaleLabel, robustnessLabel, statusLabel } from './format';

interface Props {
  company: ScoredCompany;
  result: ScoringResult;
  benchmarks: Map<string, ClassBenchmark>;
  onBack: () => void;
}

interface ItemDrill {
  itemKey: string;
  rawAnswer: string | null;
  recoded: string;
  weight: string;
  formula: string;
}

export default function CompanyDetailView({ company, result, benchmarks, onBack }: Props) {
  const [drillGf, setDrillGf] = useState<string | null>(null);
  const [drillItem, setDrillItem] = useState<ItemDrill | null>(null);
  const [compareMode, setCompareMode] = useState<'mean' | 'median'>('mean');
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const modelKey = activeWeightModel(result.config).key;
  const model = activeWeightModel(result.config);
  const bench = company.record.sizeClass ? benchmarks.get(company.record.sizeClass) ?? null : null;

  const ix = company.indices.find((i) => i.modelKey === modelKey);
  const total = ix?.total ?? null;

  // Klassen-Vergleichswerte je Item (Mittelwert/Median der Klasse)
  const itemClassStats = useMemo(() => {
    const stats = new Map<string, { mean: number | null; median: number | null; n: number }>();
    const peers = result.ranked.filter(
      (c) => c.record.sizeClass === company.record.sizeClass && c.record.id !== company.record.id
    );
    for (const item of M1_ITEMS) {
      const vals: number[] = [];
      for (const p of peers) {
        const st = p.record.m1Answers.get(item.newName);
        if (st && st.kind === 'valid') vals.push(st.value);
      }
      if (vals.length === 0) {
        stats.set(item.newName, { mean: null, median: null, n: 0 });
        continue;
      }
      const meanV = vals.reduce((a, b) => a + b, 0) / vals.length;
      const sorted = [...vals].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const medianV =
        sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
      stats.set(item.newName, { mean: meanV, median: medianV, n: vals.length });
    }
    return stats;
  }, [result, company.record.sizeClass, company.record.id]);

  // Stärken/Schwächen: GFs sortiert nach Abweichung vom Klassen-Ø
  const strengthsWeaknesses = useMemo(() => {
    if (!company.m1 || !bench) return { strengths: [], weaknesses: [] };
    const diffs = company.m1.gfScores
      .map((g) => {
        const gfDef = GESTALTUNGSFELDER.find((x) => x.key === g.gf);
        const idx = GESTALTUNGSFELDER.findIndex((x) => x.key === g.gf);
        const classMean = bench.gfMeans[idx] ?? null;
        return {
          gf: g.gf,
          label: gfDef?.label ?? g.gf,
          value: g.mean,
          classMean,
          diff: g.mean !== null && classMean !== null ? g.mean - classMean : null,
        };
      })
      .filter((d) => d.diff !== null) as {
      gf: string; label: string; value: number | null; classMean: number | null; diff: number;
    }[];
    const sorted = [...diffs].sort((a, b) => b.diff - a.diff);
    return {
      strengths: sorted.slice(0, 3),
      weaknesses: sorted.slice(-3).reverse(),
    };
  }, [company.m1, bench]);

  const radarRef = useRef<HTMLDivElement | null>(null);

  // Radar: 8 GFs vs. Klassen-Ø
  useEffect(() => {
    if (!radarRef.current || !company.m1) return;
    const chart = echarts.init(radarRef.current);
    const gfLabels = GESTALTUNGSFELDER.map((g) => g.label);
    // `?? 0`: ECharts-Radar benötigt numerische Werte — ein GF ohne gültige
    // Items (mean = null) bzw. fehlender Klassen-Benchmark wird als 0 gezeichnet.
    const own = GESTALTUNGSFELDER.map(
      (g) => company.m1?.gfScores.find((x) => x.gf === g.key)?.mean ?? 0
    );
    const classAvg = GESTALTUNGSFELDER.map((_, i) => bench?.gfMeans[i] ?? 0);
    chart.setOption({
      backgroundColor: 'transparent',
      tooltip: { trigger: 'item' },
      legend: {
        bottom: 0,
        textStyle: { color: 'rgba(26,25,25,0.85)' },
        data: ['Ihr Profil', 'Ø Klasse'],
      },
      radar: {
        indicator: gfLabels.map((name) => ({ name, max: 100 })),
        splitArea: { areaStyle: { color: ['rgba(0,0,0,0.02)', 'rgba(0,0,0,0.04)'] } },
        axisLine: { lineStyle: { color: 'rgba(0,0,0,0.12)' } },
        splitLine: { lineStyle: { color: 'rgba(0,0,0,0.12)' } },
        axisName: { color: 'rgba(26,25,25,0.7)', fontSize: 10 },
      },
      series: [
        {
          type: 'radar',
          data: [
            {
              value: own,
              name: 'Ihr Profil',
              itemStyle: { color: '#b79052' },
              areaStyle: { color: 'rgba(183,144,82,0.18)' },
              lineStyle: { color: '#b79052' },
            },
            {
              value: classAvg,
              name: 'Ø Klasse',
              itemStyle: { color: 'rgba(26,25,25,0.45)' },
              areaStyle: { color: 'rgba(26,25,25,0.05)' },
              lineStyle: { color: 'rgba(26,25,25,0.45)', type: 'dashed' },
            },
          ],
        },
      ],
    });
    return () => chart.dispose();
  }, [company.m1, bench]);
  // GF-Detail öffnen
  const openGf = (gfKey: string) => {
    setDrillGf(gfKey);
    setDrillItem(null);
  };

  // Innovationsbilanz-PDF generieren und herunterladen
  const handlePdf = async () => {
    setPdfBusy(true);
    setPdfError(null);
    try {
      await downloadCompanyPdf(company, bench);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'PDF konnte nicht generiert werden.');
    } finally {
      setPdfBusy(false);
    }
  };

  // Item-Drill-down: Rohantwort → Rekodierung → Gewicht → Formel
  const openItem = (itemKey: string) => {
    const item = findM1Item(itemKey);
    if (!item) return;
    const st = company.record.m1Answers.get(item.newName);
    const rawAnswer = st?.raw ?? null;
    let recoded = 'fehlend';
    if (st?.kind === 'valid') recoded = `${st.value} (von 100)`;
    else if (st?.kind === 'not_applicable') recoded = 'nicht relevant (herausgerechnet)';
    else if (st?.kind === 'invalid') recoded = 'ungültig (herausgerechnet)';

    const gfDef = GESTALTUNGSFELDER.find((g) => g.key === item.gf);
    const nItemsInGf = M1_ITEMS.filter((i) => i.gf === item.gf).length;
    const weight = `1/${nItemsInGf} im GF „${gfDef?.label ?? item.gf}" → GF zählt 1/8 in M1-A`;

    const formula =
      st?.kind === 'valid'
        ? `GF-Mittelwert = Summe der gültigen Item-Werte / Anzahl gültiger Items (n.r. ausgeschlossen, §4). ` +
          `M1-A = Ø der 8 GF-Mittelwerte. Gesamtindex = ${model.weights.m1 * 100} % × M1-A + ${model.weights.m2 * 100} % × M2 + ${model.weights.m3 * 100} % × M3.`
        : 'Kein Beitrag — Item fließt nicht in den Nenner ein.';

    setDrillItem({
      itemKey,
      rawAnswer,
      recoded,
      weight,
      formula,
    });
  };

  const gfDetail = drillGf ? GESTALTUNGSFELDER.find((g) => g.key === drillGf) : null;

  return (
    <div className="sc-view">
      <div className="card">
        <div className="card-kicker">Unternehmensdetail</div>
        <div className="card-header">
          <button className="btn small-btn" onClick={onBack}>← Zurück</button>
          <span className="sc-company-title">{company.record.name ?? '(ohne Namen)'}</span>
          <span className="sc-badges">
            {company.record.sizeClass && <span className="badge">Klasse {company.record.sizeClass}</span>}
            <span className="badge">{statusLabel(company.status.status)}</span>
            <span className="badge">{robustnessLabel(company.robustness)}</span>
            <button
              className="btn small-btn"
              onClick={handlePdf}
              disabled={pdfBusy}
              title="Innovationsbilanz-PDF generieren und herunterladen"
            >
              {pdfBusy ? 'PDF wird erstellt…' : 'PDF-Bericht'}
            </button>
          </span>
        </div>

        {pdfError && (
          <div className="sc-review-note">
            <strong>PDF-Fehler:</strong> {pdfError}
          </div>
        )}

        {company.status.reasons.length > 0 && (
          <div className="sc-review-note">
            <strong>Review-Hinweise:</strong> {company.status.reasons.join('; ')}
          </div>
        )}

        {/* Gesamtindex */}
        <div className="sc-index-block">
          <div className="sc-index-main">
            <div className="sc-index-label">Innovationsindex (aktives Modell, Arbeitsvorschlag)</div>
            <div className="sc-index-value">{total !== null ? fmtPct(total) : '–'}</div>
            <div className="small">{total !== null ? powerScaleLabel(total) : 'nicht bewertbar'}</div>
            {ix?.rank && (
              <div className="small">
                Rang {ix.rank}. von {ix.rankBase} in Klasse {company.record.sizeClass}
              </div>
            )}
          </div>
          <div className="sc-index-bars">
            <PowerBar label="Innovationsindex" value={total} benchmark100={bench?.top100Mean ?? null} benchmark10={bench?.top10Mean ?? null} />
          </div>
        </div>

        {/* Module */}
        <div className="sc-modules-grid">
          <div className="sc-module-card">
            <div className="sc-module-head">M1 · Innovationsmanagement</div>
            <PowerBar compact value={company.m1?.scoreA ?? null} benchmark100={bench?.m1Mean ?? null} />
            <div className="small">Gewicht {model.weights.m1 * 100} % · {company.record.m1AnsweredCount}/66 Items beantwortet ({company.record.m1ValidCount} gültig)</div>
          </div>
          <div className="sc-module-card">
            <div className="sc-module-head">M2 · Innovationskennzahlen</div>
            <PowerBar compact value={company.m2?.score ?? null} benchmark100={bench?.m2Mean ?? null} />
            <div className="small">Gewicht {model.weights.m2 * 100} % · Perzentilränge in Klasse {company.record.sizeClass ?? '–'}</div>
          </div>
          <div className="sc-module-card">
            <div className="sc-module-head">M3 · TOP-Innovation (KI-basiert)</div>
            <PowerBar compact value={company.m3?.provisionalScore ?? null} benchmark100={bench?.m3Mean ?? null} />
            <div className="small">Gewicht {model.weights.m3 * 100} % · KI-Innovationsscore (×20 → 0–100), leer vor KI-Auswertung</div>
          </div>
        </div>
      </div>

      {/* Stärken / Schwächen */}
      {bench && (strengthsWeaknesses.strengths.length > 0 || strengthsWeaknesses.weaknesses.length > 0) && (
        <div className="card">
          <div className="card-kicker">Unternehmensdetail</div>
          <div className="card-header">Stärken und Entwicklungsfelder (vs. Ø Klasse {company.record.sizeClass})</div>
          <div className="sc-sw-grid">
            <div>
              <h4>Stärken</h4>
              <ul className="sc-sw-list">
                {strengthsWeaknesses.strengths.map((s) => (
                  <li key={s.gf}>
                    <button className="btn small-btn" onClick={() => openGf(s.gf)}>{s.label}</button>
                    <span className="small"> {fmtPct(s.value)} (Ø {fmtPct(s.classMean)}, +{fmtNum(s.diff, 0)} Pkt.)</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Entwicklungsfelder</h4>
              <ul className="sc-sw-list">
                {strengthsWeaknesses.weaknesses.map((s) => (
                  <li key={s.gf}>
                    <button className="btn small-btn" onClick={() => openGf(s.gf)}>{s.label}</button>
                    <span className="small"> {fmtPct(s.value)} (Ø {fmtPct(s.classMean)}, {fmtNum(s.diff, 0)} Pkt.)</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Radar + GF-Tabelle */}
      <div className="card">
        <div className="card-kicker">Unternehmensdetail</div>
        <div className="card-header">Gestaltungsfelder (8) — Profil vs. Klasse</div>
        <div className="sc-radar-row">
          <div ref={radarRef} className="sc-radar" />
          <table className="sc-table">
            <thead>
              <tr>
                <th>Gestaltungsfeld</th>
                <th className="num">Ihr Wert</th>
                <th className="num">Ø Klasse</th>
                <th className="num">Δ</th>
                <th className="num">n gültig</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {company.m1?.gfScores.map((g) => {
                const gfDef = GESTALTUNGSFELDER.find((x) => x.key === g.gf);
                const idx = GESTALTUNGSFELDER.findIndex((x) => x.key === g.gf);
                const cm = bench?.gfMeans[idx] ?? null;
                const diff = g.mean !== null && cm !== null ? g.mean - cm : null;
                return (
                  <tr key={g.gf}>
                    <td>{gfDef?.label ?? g.gf}</td>
                    <td className="num">{g.mean !== null ? fmtPct(g.mean) : '–'}</td>
                    <td className="num">{cm !== null ? fmtPct(cm) : '–'}</td>
                    <td className={`num ${diff !== null && diff < 0 ? 'sc-neg' : ''}`}>
                      {diff !== null ? `${diff >= 0 ? '+' : ''}${fmtNum(diff, 0)}` : '–'}
                    </td>
                    <td className="num small">{g.validItems}/{g.validItems + g.notApplicableItems + g.missingItems}</td>
                    <td>
                      <button className="btn small-btn" onClick={() => openGf(g.gf)}>Items</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* GF-Drill-down */}
      {gfDetail && (
        <div className="card">
          <div className="card-kicker">Unternehmensdetail</div>
          <div className="card-header">
            <button className="btn small-btn" onClick={() => { setDrillGf(null); setDrillItem(null); }}>← Alle Felder</button>
            Items im Gestaltungsfeld „{gfDetail.label}"
            <span className="filters">
              <button
                className={`btn small-btn ${compareMode === 'mean' ? 'active' : ''}`}
                onClick={() => setCompareMode('mean')}
              >Vergleich: Mittelwert</button>
              <button
                className={`btn small-btn ${compareMode === 'median' ? 'active' : ''}`}
                onClick={() => setCompareMode('median')}
              >Vergleich: Median</button>
            </span>
          </div>
          <table className="sc-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Antwort</th>
                <th className="num">Rekodiert</th>
                <th className="num">Ø Klasse</th>
                <th className="num">Δ</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {M1_ITEMS.filter((i) => i.gf === gfDetail.key).map((item) => {
                const st = company.record.m1Answers.get(item.newName);
                const stats = itemClassStats.get(item.newName);
                const cmp = compareMode === 'mean' ? stats?.mean ?? null : stats?.median ?? null;
                const val = st?.kind === 'valid' ? st.value : null;
                const diff = val !== null && cmp !== null ? val - cmp : null;
                return (
                  <tr key={item.newName} className={st?.kind !== 'valid' ? 'sc-row--muted' : ''}>
                    <td>{item.label}</td>
                    <td className="small">{st?.raw ?? '–'}</td>
                    <td className="num">{val !== null ? fmtPct(val) : st?.kind === 'not_applicable' ? 'n. r.' : '–'}</td>
                    <td className="num">{cmp !== null ? fmtPct(cmp) : '–'}</td>
                    <td className={`num ${diff !== null && diff < 0 ? 'sc-neg' : ''}`}>
                      {diff !== null ? `${diff >= 0 ? '+' : ''}${fmtNum(diff, 0)}` : '–'}
                    </td>
                    <td>
                      <button className="btn small-btn" onClick={() => openItem(item.newName)}>Berechnung</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Item-Drill-down (§11) */}
      {drillItem && (
        <div className="card sc-drill">
          <div className="card-kicker">Unternehmensdetail</div>
          <div className="card-header">
            Berechnungspfad: {findM1Item(drillItem.itemKey)?.label ?? drillItem.itemKey}
          </div>
          <ol className="sc-drill-steps">
            <li><strong>Rohantwort:</strong> <span className="mono">{drillItem.rawAnswer ?? '(leer)'}</span></li>
            <li><strong>Rekodierung:</strong> {drillItem.recoded}</li>
            <li><strong>Gewicht:</strong> {drillItem.weight}</li>
            <li><strong>Formel:</strong> {drillItem.formula}</li>
          </ol>
        </div>
      )}

      {/* M2-Kennzahlen */}
      {company.m2 && (
        <div className="card">
          <div className="card-kicker">Unternehmensdetail</div>
          <div className="card-header">M2 · Innovationskennzahlen (Perzentilrang in Klasse {company.record.sizeClass})</div>
          <table className="sc-table">
            <thead>
              <tr>
                <th>Kennzahl</th>
                <th className="num">Wert</th>
                <th className="num">Perzentil</th>
                <th className="num">Gewicht</th>
                <th className="num">Beitrag</th>
                <th className="num">n</th>
              </tr>
            </thead>
            <tbody>
              {company.m2.indicators.map((ind) => (
                <tr key={ind.key}>
                  <td>{ind.label}{ind.inverse ? ' (invers)' : ''}</td>
                  <td className="num">{ind.rawValue !== null ? fmtNum(ind.rawValue, ind.key === 'PATENTE' ? 1 : 1) : '–'}</td>
                  <td className="num">{ind.percentile !== null ? fmtPct(ind.percentile) : '–'}</td>
                  <td className="num small">{fmtPct1(ind.weight * 100)}</td>
                  <td className="num small">{ind.contribution !== null ? fmtNum(ind.contribution, 2) : '–'}</td>
                  <td className="num small">{ind.n}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small sc-footnote">
            M2-Score = gewichtete Summe der Perzentilränge / Summe der gedeckten Gewichte (fehlende Werte ausgeschlossen).
            Gewichte sind Arbeitsvorschlag.
          </p>
        </div>
      )}

      {/* M3 + Kontext */}
      <div className="card">
        <div className="card-kicker">Unternehmensdetail</div>
        <div className="card-header">M3 · TOP-Innovation (KI-basiert) und Kontext</div>
        <table className="sc-table">
          <tbody>
            <tr>
              <td className="small">KI-Innovationsscore (Score-Basis M3)</td>
              <td>{company.m3?.rawAnswer ?? '–'} → {company.m3?.provisionalScore !== null && company.m3?.provisionalScore !== undefined ? fmtPct(company.m3.provisionalScore) : 'nicht bewertbar'}</td>
            </tr>
            <tr>
              <td className="small">STR_22 (Freitext Innovation)</td>
              <td className="small">{company.record.kannValues.get('STR_22') ?? '–'}</td>
            </tr>
            <tr>
              <td className="small">Mitarbeiterzahl (UNN_06)</td>
              <td>{company.record.employeeCount !== null ? fmtNum(company.record.employeeCount, 0) : '–'} {company.record.employeeCountReviewHint ? <em className="small">(bereinigt)</em> : ''}</td>
            </tr>
          </tbody>
        </table>
        <p className="small sc-footnote">
          M3 wird aus der KI-Jury-Auswertung der „Wirkung der Innovation" befüllt (Innovationsscore 1–5, ×20 → 0–100).
          Vor der KI-Auswertung bleibt M3 leer; der Gesamtindex wird dann allein aus M1+M2 gebildet (Gewichts-Umverteilung).
          Nach Abschluss fließt M3 mit {model.weights.m3 * 100} % in den Index ein.
        </p>
      </div>

      {/* Plausibilität */}
      <div className="card">
        <div className="card-kicker">Unternehmensdetail</div>
        <div className="card-header">Plausibilitätsbefunde für diese Firma</div>
        {(() => {
          const fs = result.findings.filter((f) => f.companyId === company.record.id);
          if (fs.length === 0) return <p className="small">Keine Befunde.</p>;
          return (
            <table className="sc-table">
              <thead>
                <tr><th>Regel</th><th>Befund</th><th>Schwere</th></tr>
              </thead>
              <tbody>
                {fs.map((f, i) => (
                  <tr key={i}>
                    <td className="mono">{f.ruleId}</td>
                    <td className="small">{f.explanation}</td>
                    <td><span className={`sc-status sc-status--${f.severity === 'hoch' ? 'err' : f.severity === 'mittel' ? 'warn' : 'muted'}`}>{f.severity}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
        })()}
      </div>
    </div>
  );
}
