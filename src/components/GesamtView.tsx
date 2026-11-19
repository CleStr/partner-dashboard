import { useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { DataRow } from '../rulebased';
import { query } from '../duckdb';
import type { MappingStore } from '../mapping';
import {
  runGesamtergebnis,
  type OverallCase,
  type OverallProgress,
  type OverallResult,
} from '../overall';
import type { ScoringResult, ScoredCompany } from '../scoring/model';
import { activeWeightModel } from '../scoring/config';
import { fmtNum, robustnessLabel, statusLabel } from './scoring/format';

// Lifted Run-State: lebt in App.tsx, damit das Ergebnis beim Tab-Wechsel
// erhalten bleibt (bedingter Mount verwirft lokalen State) und die Reiter
// „Wirkung der Innovation" / „Zukunftsagenda" synchronisiert werden können
// (Parität zu syncPlausibilityFromGesamtergebnis, app.js Z. 367–401).
export interface OverallRunState {
  result: OverallResult | null;
  running: boolean;
  progress: OverallProgress | null;
  runError: string;
}

export const EMPTY_OVERALL_RUN: OverallRunState = {
  result: null,
  running: false,
  progress: null,
  runError: '',
};

interface Props {
  store: MappingStore;
  run: OverallRunState;
  setRun: Dispatch<SetStateAction<OverallRunState>>;
  /** Regelbasiertes Scoring (Modul 1, 2, 3) aus der Bewertungspipeline */
  scoringResult: ScoringResult | null;
}

// Badge-Helper, portiert aus static/app.js (wie ZukunftView.tsx).
function finalScoreBadgeClass(score: number | null): string {
  if (score === null || score === undefined) return 'none';
  if (score >= 20) return 'ja';
  if (score >= 12) return 'vielleicht';
  if (score >= 6) return 'nein';
  return 'none';
}

function innovationScoreBadgeClass(score: number | null): string {
  if (score === null || score === undefined) return 'none';
  if (score >= 4) return 'ja';
  if (score >= 3) return 'vielleicht';
  if (score >= 2) return 'nein';
  return 'none';
}

// ETA-Schätzung, portiert aus static/app.js Z. 410–428.
function estimateEta(elapsed: number, current: number, total: number): string {
  if (!current || !total || elapsed < 1) return '';
  const avgPerStep = elapsed / current;
  const remaining = (total - current) * avgPerStep;
  return formatDuration(remaining);
}

function formatDuration(seconds: number): string {
  if (seconds < 1) return '';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s`;
}

// Fortschritt in %, portiert aus static/app.js Z. 296–303:
// evaluating 0–85 %, justifying 85–99 %, done 100 %.
function progressPercent(p: OverallProgress): number {
  if (p.phase === 'evaluating' && p.total > 0) {
    return Math.round((p.current / p.total) * 85);
  }
  if (p.phase === 'justifying' && p.n_to_justify > 0) {
    return 85 + Math.round((p.n_justified / p.n_to_justify) * 14);
  }
  if (p.phase === 'done') return 100;
  return 0;
}

const CLASS_ORDER = ['klein', 'mittel', 'gross'] as const;
const CLASS_ICONS: Record<string, string> = { klein: '🏭', mittel: '🏢', gross: '🏛️' };
const SIZE_ORDER = ['klein', 'mittel', 'gross', 'unbekannt'] as const;
const SIZE_ICONS: Record<string, string> = { klein: '🏭', mittel: '🏢', gross: '🏛️', unbekannt: '❓' };

export default function GesamtView({ store, run, setRun, scoringResult }: Props) {
  const [rows, setRows] = useState<DataRow[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [activeClassTab, setActiveClassTab] = useState<string>('');
  const runningRef = useRef(false);

  // Basisdaten laden (wie ZukunftView/PlausibilityView).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const loaded = await query<DataRow>('SELECT * FROM responses');
        if (!cancelled) setRows(loaded);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Beim Remount (Tab-Wechsel) mit vorhandenem Ergebnis das erste
  // Jury-Subreiter erneut ableiten, da activeClassTab lokal zurückgesetzt wurde.
  useEffect(() => {
    if (!run.result || activeClassTab) return;
    const jbc = run.result.justified_by_class ?? {};
    const first = CLASS_ORDER.find((k) => jbc[k] && jbc[k].cases.length > 0);
    if (first) setActiveClassTab(first);
  }, [run.result, activeClassTab]);

  const runAll = async () => {
    if (runningRef.current || !rows) return;
    runningRef.current = true;
    setRun((r) => ({ ...r, running: true, runError: '', result: null, progress: null }));
    try {
      const res = await runGesamtergebnis(rows, store, (p) => setRun((r) => ({ ...r, progress: p })));
      setRun((r) => ({ ...r, result: res }));
      // Erste Größenklasse mit Fällen als aktives Jury-Subreiter wählen.
      const jbc = res.justified_by_class ?? {};
      const first = CLASS_ORDER.find((k) => jbc[k] && jbc[k].cases.length > 0);
      setActiveClassTab(first ?? '');
    } catch (err) {
      setRun((r) => ({ ...r, runError: err instanceof Error ? err.message : String(err) }));
    } finally {
      runningRef.current = false;
      setRun((r) => ({ ...r, running: false }));
    }
  };

  const { result, running, progress, runError } = run;

  const pct = progress ? progressPercent(progress) : 0;

  const progressText = (() => {
    const p = progress;
    if (!p) return running ? 'Starte Auswertung …' : '';
    if (p.error) return `✗ ${p.error}`;
    if (p.phase === 'evaluating') {
      const eta = estimateEta(p.elapsed, p.current, p.total);
      return (
        `Bewerte Fall ${p.current + 1}/${p.total}` +
        (p.current_company ? ` — ${p.current_company.substring(0, 40)}` : '') +
        (eta ? ` · ⏱ Restdauer ca. ${eta}` : '') +
        ` · ${p.elapsed}s vergangen`
      );
    }
    if (p.phase === 'justifying') {
      const eta = estimateEta(p.elapsed, p.n_justified, p.n_to_justify);
      return (
        `Jury-Begründung ${p.n_justified + 1}/${p.n_to_justify}` +
        (p.current_company ? ` — ${p.current_company.substring(0, 40)}` : '') +
        (eta ? ` · ⏱ Restdauer ca. ${eta}` : '') +
        ` · ${p.elapsed}s vergangen`
      );
    }
    if (p.phase === 'done') return 'Auswertung abgeschlossen.';
    return '';
  })();

  const modeLabel = result
    ? result.summary.justification_mode === 'max_score'
      ? 'Alle Höchstpunktzahl-Unternehmen'
      : result.summary.justification_mode === 'top3_per_class'
        ? 'Top 3 pro Größenklasse (inkl. Ties)'
        : 'TOP 5 nach Gesamtscore'
    : '';

  const justifiedByClass = result?.justified_by_class ?? {};
  const classTabs = CLASS_ORDER.filter((k) => justifiedByClass[k] && justifiedByClass[k].cases.length > 0);

  return (
    <div className="view">
      {/* Aktionsbereich (index.html tab-dashboard) */}
      <section className="card gesamtergebnis-action">
        <div className="card-kicker">Gesamtauswertung</div>
        <div className="card-header">
          <h2>Gesamtauswertung</h2>
        </div>
        <p className="gesamtergebnis-intro">
          Führt die kombinierte Auswertung für <em>Wirkung der Innovation</em> und{' '}
          <em>Zukunftsagenda</em> für alle Organisationen durch. Sie erhalten die geprüften
          Punktzahlen, den Gesamtscore und ein Ranking nach Größenklasse (Beschäftigte in
          Deutschland). Für die Top-Unternehmen wird eine belastbare Jury-Begründung generiert.
        </p>
        <div className="gesamtergebnis-controls">
          <button className="btn gesamtergebnis-run" onClick={runAll} disabled={running || !rows}>
            {running ? '⏳ läuft …' : '▶ Gesamtauswertung durchführen'}
          </button>
        </div>
        {(running || (progress && progress.phase === 'done')) && (
          <div className="gesamtergebnis-progress-wrap">
            <div className="gesamtergebnis-progress-bar-track">
              <div className="gesamtergebnis-progress-bar" style={{ width: `${pct}%` }} />
            </div>
            <div className="gesamtergebnis-progress-text">{progressText}</div>
          </div>
        )}
      </section>

      {loadError && <div className="gesamtergebnis-error">✗ {loadError}</div>}
      {runError && <div className="gesamtergebnis-error">✗ {runError}</div>}

      {/* Komplettes Gesamtergebnis: Modul 1, 2 und 3 (regelbasiert) */}
      {scoringResult && <CompleteResultSection result={scoringResult} />}

      {result && (
        <>
          {/* Zusammenfassung (app.js renderGesamtergebnis) */}
          <section className="card gesamtergebnis-summary">
            <div className="card-kicker">Ergebnis</div>
            <div className="card-header">
              <h2>Zusammenfassung</h2>
            </div>
            <div className="gesamtergebnis-stats">
              <div className="gesamtergebnis-stat">
                <span className="stat-num">{result.summary.n_total_cases}</span>
                <span className="stat-label">Fälle gesamt</span>
              </div>
              <div className="gesamtergebnis-stat">
                <span className="stat-num">{result.summary.n_evaluated}</span>
                <span className="stat-label">bewertet</span>
              </div>
              <div className="gesamtergebnis-stat">
                <span className="stat-num">{result.summary.n_max_scorers}</span>
                <span className="stat-label">Höchstpunktzahl (25)</span>
              </div>
              <div className="gesamtergebnis-stat">
                <span className="stat-num">{result.summary.n_justified}</span>
                <span className="stat-label">Jury-Begründungen</span>
              </div>
              <div className="gesamtergebnis-stat">
                <span className="stat-num">{result.summary.elapsed}s</span>
                <span className="stat-label">Dauer</span>
              </div>
              <div className="gesamtergebnis-stat" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '0.2rem' }}>
                <span className="stat-label">Begründungsmodus</span>
                <strong>{modeLabel}</strong>
              </div>
            </div>
          </section>

          {/* Jury-Begründungen mit Subreitern pro Größenklasse */}
          {classTabs.length > 0 && (
            <section className="card gesamtergebnis-justifications">
              <div className="card-kicker">Jury</div>
              <div className="card-header">
                <h2>Jury-Begründungen</h2>
                <span className="gesamtergebnis-mode-badge">Top 3 pro Größenklasse (inkl. Ties)</span>
              </div>
              <div className="jury-subtabs">
                {classTabs.map((key) => (
                  <button
                    key={key}
                    className={activeClassTab === key ? 'jury-subtab active' : 'jury-subtab'}
                    onClick={() => setActiveClassTab(key)}
                  >
                    {CLASS_ICONS[key] ?? ''} {justifiedByClass[key].label}{' '}
                    <span className="jury-subtab-count">{justifiedByClass[key].cases.length}</span>
                  </button>
                ))}
              </div>
              {classTabs
                .filter((key) => key === activeClassTab)
                .map((key) => {
                  const cls = justifiedByClass[key];
                  return (
                    <div key={key}>
                      <p className="jury-subpanel-desc muted">
                        {cls.desc} · {cls.cases.length} Unternehmen
                      </p>
                      {cls.cases.map((c, i) => (
                        <JuryCard key={c.case_key} c={c} index={i} />
                      ))}
                    </div>
                  );
                })}
            </section>
          )}

          {/* Rankings nach Größenklasse */}
          {SIZE_ORDER.map((key) => {
            const r = result.rankings[key];
            if (!r || r.ranking.length === 0) return null;
            return (
              <section key={key} className="card gesamtergebnis-ranking">
                <div className="card-kicker">Ranking</div>
                <div className="card-header">
                  <h2>
                    {SIZE_ICONS[key] ?? ''} {r.label}
                  </h2>
                  <span className="muted">
                    {r.desc} · {r.n_total} Unternehmen
                  </span>
                </div>
                <div className="table-wrap">
                  <table className="ranking-table">
                    <thead>
                      <tr>
                        <th className="rank-col">#</th>
                        <th>Unternehmen</th>
                        <th>Beschäftigte</th>
                        <th>
                          Innovations-
                          <br />
                          score
                          <br />
                          <small>1–5</small>
                        </th>
                        <th>
                          Zukunfts-
                          <br />
                          agenda
                        </th>
                        <th>
                          Gesamt-
                          <br />
                          score
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.ranking.map((c, i) => {
                        const rank = i + 1;
                        const rankClass = rank === 1 ? 'rank-1' : rank === 2 ? 'rank-2' : rank === 3 ? 'rank-3' : '';
                        const nEmp = c.n_employees != null ? c.n_employees.toLocaleString('de-DE') : '–';
                        return (
                          <tr key={c.case_key} className={rankClass}>
                            <td className="rank-col">{rank}</td>
                            <td className="company-cell">
                              <strong>{c.company || '–'}</strong>
                              <small className="muted">Fall-ID: {c.fall_id}</small>
                            </td>
                            <td>{nEmp}</td>
                            <td>
                              {c.innovation_score != null ? (
                                <span className={`verdict-badge ${innovationScoreBadgeClass(c.innovation_score)}`} style={{ fontWeight: 'bold' }}>
                                  {c.innovation_score}
                                </span>
                              ) : (
                                <span className="muted">–</span>
                              )}
                              <small className="muted"> /5</small>
                            </td>
                            <td>
                              {c.future_agenda_score ?? '–'}
                              <small className="muted"> /5</small>
                            </td>
                            <td>
                              {c.final_score != null ? (
                                <span className={`verdict-badge ${finalScoreBadgeClass(c.final_score)}`} style={{ fontWeight: 'bold' }}>
                                  {c.final_score}
                                </span>
                              ) : (
                                <span className="muted">–</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

/**
 * Komplettes Gesamtergebnis: Modul 1 (Innovationskraft), Modul 2 (Wirkung),
 * Modul 3 (Zukunft) — regelbasiert, unabhängig von der LLM-Jury.
 * Zeigt je Größenklasse die Rangliste mit M1/M2/M3-Modulwerten und Gesamtindex.
 */
function CompleteResultSection({ result }: { result: ScoringResult }) {
  const model = activeWeightModel(result.config);
  const ranked = result.ranked;

  // Größenklassen aus den gerankten Firmen ableiten (Reihenfolge klein → gross)
  const byClass = new Map<string, ScoredCompany[]>();
  for (const c of ranked) {
    const key = c.record.sizeClass ?? 'unbekannt';
    const list = byClass.get(key);
    if (list) list.push(c);
    else byClass.set(key, [c]);
  }
  const classKeys = ['A', 'B', 'C', 'unbekannt'].filter((k) => byClass.has(k));

  // Modul-Verfügbarkeit über alle gerankten Firmen
  const nM1 = ranked.filter((c) => c.m1?.scoreA != null).length;
  const nM2 = ranked.filter((c) => c.m2?.score != null).length;
  const nM3 = ranked.filter((c) => c.m3?.provisionalScore != null).length;
  const nTotal = ranked.filter((c) => c.indices.find((i) => i.modelKey === model.key)?.total != null).length;

  const classLabel = (key: string): string => {
    switch (key) {
      case 'A': return 'Klasse A (bis 50 Beschäftigte)';
      case 'B': return 'Klasse B (51–200)';
      case 'C': return 'Klasse C (>200)';
      default: return 'Größenklasse unbekannt';
    }
  };
  const classIcon = (key: string): string => {
    switch (key) {
      case 'A': return '🏭';
      case 'B': return '🏢';
      case 'C': return '🏛️';
      default: return '❓';
    }
  };

  return (
    <section className="card gesamtergebnis-complete">
      <div className="card-kicker">Gesamtergebnis Modul 1–3</div>
      <div className="card-header">
        <h2>Komplettes Gesamtergebnis — Modul 1, 2 und 3</h2>
        <span className="muted">
          Gewichtsmodell „{model.label}" (M1 {Math.round(model.weights.m1 * 100)} % · M2{' '}
          {Math.round(model.weights.m2 * 100)} % · M3 {Math.round(model.weights.m3 * 100)} %)
        </span>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Regelbasierte Berechnung nach dem beschlossenen Scoring-Verfahren. Ranglisten je
        Größenklasse; Gesamtindex nur mit vorhandenem Modul-1-Wert (Anker). Berechnet am{' '}
        {new Date(result.computedAt).toLocaleString('de-DE')}.
      </p>
      <p className="muted" style={{ marginTop: 0 }}>
        <strong>Hinweis:</strong> Diese Modulwerte (1–3) werden automatisch beim Laden der
        Daten lokal im Browser berechnet — unabhängig von der KI-Jury-Auswertung
        (&bdquo;Gesamtauswertung durchführen&ldquo;), die zusätzlich die Jury-Begründungen
        erzeugt. Modul 3 ist provisorisch (§12).
      </p>

      <div className="gesamtergebnis-stats">
        <div className="gesamtergebnis-stat">
          <span className="stat-num">{ranked.length}</span>
          <span className="stat-label">bewertete Unternehmen</span>
        </div>
        <div className="gesamtergebnis-stat">
          <span className="stat-num">{nM1}</span>
          <span className="stat-label">mit Modul 1</span>
        </div>
        <div className="gesamtergebnis-stat">
          <span className="stat-num">{nM2}</span>
          <span className="stat-label">mit Modul 2</span>
        </div>
        <div className="gesamtergebnis-stat">
          <span className="stat-num">{nM3}</span>
          <span className="stat-label">mit Modul 3</span>
        </div>
        <div className="gesamtergebnis-stat">
          <span className="stat-num">{nTotal}</span>
          <span className="stat-label">mit Gesamtindex</span>
        </div>
      </div>

      {classKeys.length === 0 && (
        <p className="muted">Keine bewertbaren Unternehmen im Datensatz.</p>
      )}

      {classKeys.map((key) => {
        const list = byClass.get(key)!;
        return (
          <div key={key} className="complete-class-block">
            <h3>
              {classIcon(key)} {classLabel(key)} · {list.length} Unternehmen
            </h3>
            <div className="table-wrap">
              <table className="ranking-table">
                <thead>
                  <tr>
                    <th className="rank-col">#</th>
                    <th>Unternehmen</th>
                    <th>
                      Modul 1<br />
                      <small>Innovationskraft</small>
                    </th>
                    <th>
                      Modul 2<br />
                      <small>Wirkung</small>
                    </th>
                    <th>
                      Modul 3<br />
                      <small>Zukunft (provisorisch)</small>
                    </th>
                    <th>
                      Gesamt-<br />
                      index
                    </th>
                    <th>Robustheit</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((c, i) => {
                    const idx = c.indices.find((x) => x.modelKey === model.key);
                    const rank = idx?.rank ?? i + 1;
                    const rankClass = rank === 1 ? 'rank-1' : rank === 2 ? 'rank-2' : rank === 3 ? 'rank-3' : '';
                    return (
                      <tr key={c.record.id} className={rankClass}>
                        <td className="rank-col">{rank}</td>
                        <td className="company-cell">
                          <strong>{c.record.name || '–'}</strong>
                          <small className="muted">
                            {statusLabel(c.status.status)}
                            {c.status.reasons.length > 0 ? ` · ${c.status.reasons[0]}` : ''}
                          </small>
                        </td>
                        <td>{fmtNum(c.m1?.scoreA ?? null, 1)}</td>
                        <td>{fmtNum(c.m2?.score ?? null, 1)}</td>
                        <td>
                          {c.m3?.provisionalScore != null ? (
                            <span title="Provisorischer Modul-3-Wert: regelbasierte Umcodierung der Innovationswirkung (STR_21), keine KI-Jury-Bewertung">
                              {fmtNum(c.m3?.provisionalScore ?? null, 1)}
                            </span>
                          ) : (
                            fmtNum(null, 1)
                          )}
                        </td>
                        <td>
                          <strong>{fmtNum(idx?.total ?? null, 1)}</strong>
                        </td>
                        <td>{robustnessLabel(c.robustness)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function JuryCard({ c, index }: { c: OverallCase; index: number }) {
  const isMax = c.final_score === 25;
  return (
    <div className="jury-card">
      <div className="jury-card-header">
        <div>
          <h3>{c.company || '–'}</h3>
          <small className="muted">
            Fall-ID: {c.fall_id} · {c.size_class_label}
          </small>
        </div>
        <div className="jury-scores">
          <span className="jury-score-pill">
            Innovation: <strong>{c.innovation_score ?? '–'}/5</strong>
          </span>
          <span className="jury-score-pill">
            Zukunft: <strong>{c.future_agenda_score ?? '–'}/5</strong>
          </span>
          <span className="jury-score-pill jury-score-final">
            Gesamt: <strong>{c.final_score ?? '–'}/25</strong>
          </span>
          {isMax ? (
            <span className="verdict-badge ja">Höchstpunktzahl</span>
          ) : (
            <span className="verdict-badge vielleicht">Top {index + 1}</span>
          )}
        </div>
      </div>
      <div className="jury-begruendung">{c.jury_begründung || 'Keine Begründung verfügbar.'}</div>
    </div>
  );
}
