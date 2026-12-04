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
import { computeAwards, type AwardsResult } from '../awards';
import { FUTURE_AGENDA_SCORE_LABELS } from '../constants';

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
// Gesamtscore = Innovationsscore (1–5); die Zukunftsagenda fließt nicht in
// die Bewertung ein (sie dient der Sonderpreisvergabe).
function finalScoreBadgeClass(score: number | null): string {
  if (score === null || score === undefined) return 'none';
  if (score >= 4) return 'ja';
  if (score >= 3) return 'vielleicht';
  if (score >= 2) return 'nein';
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

const CLASS_ORDER = ['A', 'B', 'C'] as const;
const CLASS_ICONS: Record<string, string> = { A: '🏭', B: '🏢', C: '🏛️' };
const SIZE_ORDER = ['A', 'B', 'C', 'unbekannt'] as const;
const SIZE_ICONS: Record<string, string> = { A: '🏭', B: '🏢', C: '🏛️', unbekannt: '❓' };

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
        const loaded = await query<DataRow>('SELECT * FROM responses ORDER BY rowid');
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
    const first = [...CLASS_ORDER, 'unbekannt'].find((k) => jbc[k] && jbc[k].cases.length > 0);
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
      const first = [...CLASS_ORDER, 'unbekannt'].find((k) => jbc[k] && jbc[k].cases.length > 0);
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
  const classTabs = [...CLASS_ORDER, 'unbekannt'].filter((k) => justifiedByClass[k] && justifiedByClass[k].cases.length > 0);

  return (
    <div className="view">
      {/* Aktionsbereich (index.html tab-dashboard) */}
      <section className="card gesamtergebnis-action">
        <div className="card-kicker">Gesamtauswertung</div>
        <div className="card-header">
          <h2>Gesamtauswertung</h2>
        </div>
        <p className="gesamtergebnis-intro">
          Führt die KI-Prüfung der <em>Wirkung der Innovation</em> für alle Organisationen
          durch. Sie erhalten die geprüften Innovationsscores (1–5) und ein Ranking nach
          Größenklasse (Beschäftigte in Deutschland). Für die Top-Unternehmen wird eine
          belastbare Jury-Begründung generiert. Die <em>Zukunftsagenda</em> fließt nicht in
          die Bewertung ein — sie wird separat für die Sonderpreisvergabe ausgewertet.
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
                <span className="stat-label">Höchstpunktzahl (5)</span>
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

          {/* Sonderpreise Zukunftsagenda (A: innovationsstärkstes Unternehmen je Feld, B: stärkster einzelner Innovationsbeitrag) */}
          <AwardsSection result={result} />

          {/* Jury-Begründungen mit Subreitern pro Größenklasse */}
          {classTabs.length > 0 && (
            <section className="card gesamtergebnis-justifications">
              <div className="card-kicker">Jury</div>
              <div className="card-header">
                <h2>Jury-Begründungen</h2>
                <span className="gesamtergebnis-mode-badge">{modeLabel}</span>
              </div>
              <div className="jury-subtabs">
                {classTabs.map((key) => (
                  <button
                    key={key}
                    className={activeClassTab === key ? 'jury-subtab active' : 'jury-subtab'}
                    onClick={() => setActiveClassTab(key)}
                  >
                    {(CLASS_ICONS[key] ?? SIZE_ICONS[key] ?? '')} {justifiedByClass[key].label}{' '}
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
                          Gesamt-
                          <br />
                          score
                          <br />
                          <small>1–5</small>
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
                              {c.final_score != null ? (
                                <span className={`verdict-badge ${finalScoreBadgeClass(c.final_score)}`} style={{ fontWeight: 'bold' }}>
                                  {c.final_score}
                                </span>
                              ) : (
                                <span className="muted">–</span>
                              )}
                              <small className="muted"> /5</small>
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
 * Modul 3 (KI-bewertete Innovationswirkung).
 * M1/M2 werden regelbasiert sofort beim Laden berechnet; M3 entsteht erst
 * durch die KI-Jury-Auswertung und füllt sich danach automatisch.
 */
function CompleteResultSection({ result }: { result: ScoringResult }) {
  const model = activeWeightModel(result.config);
  const ranked = result.ranked;
  const hasLlmM3 = ranked.some((c) => c.m3?.provisionalScore != null);

  // Größenklassen aus den gerankten Firmen ableiten (Reihenfolge A → C)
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
        <strong>Hinweis:</strong> Modul 1 und Modul 2 werden automatisch beim Laden der
        Daten lokal im Browser berechnet. Modul 3 ist der <em>KI-bewertete</em> Innovationsscore
        (1–5, auf 0–100 reskaliert) aus der Jury-Auswertung (&bdquo;Gesamtauswertung
        durchführen&ldquo;): Vor dem KI-Lauf bleibt Modul 3 leer und der Gesamtindex wird
        automatisch über die verbleibenden Module umgerechnet (implizite
        Gewichts-Umverteilung). Nach Abschluss der KI-Auswertung füllt sich Modul 3 und
        das Gesamtranking passt sich automatisch an.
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
                      <small>KI-Innovationswirkung</small>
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
                            <span title="Modul 3: KI-bewerteter Innovationsscore (1–5, auf 0–100 reskaliert) aus der Jury-Auswertung">
                              {fmtNum(c.m3?.provisionalScore ?? null, 1)}
                            </span>
                          ) : hasLlmM3 ? (
                            fmtNum(null, 1)
                          ) : (
                            <span className="muted" title="Wird automatisch nach der KI-Jury-Auswertung befüllt">
                              – (nach KI-Auswertung)
                            </span>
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

/**
 * Sonderpreise Zukunftsagenda: Die Zukunftsagenda fließt nicht in die
 * Gesamtbewertung ein, sondern stiftet je der 7 Felder zwei Preise:
 * (A) innovationsstärkstes Unternehmen im Feld (höchster KI-Innovationsscore),
 * (B) stärkster einzelner Innovationsbeitrag im Feld (höchster
 * Zukunftsagenda-Score). Gesamtmatrix + Top-5-Tabellen je Feld.
 */
function AwardsSection({ result }: { result: OverallResult }) {
  const awards: AwardsResult = computeAwards(result);
  const nFieldsWithCases = awards.fields.filter((f) => f.n_cases > 0).length;

  return (
    <section className="card awards-card">
      <div className="card-kicker">Sonderpreise</div>
      <div className="card-header">
        <h2>Sonderpreise Zukunftsagenda</h2>
        <span className="muted">
          {awards.n_evaluated} von {awards.n_total_cases} bewerteten Fällen zugeordnet
        </span>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Die Zukunftsagenda fließt <strong>nicht</strong> in die Gesamtbewertung ein. Je Feld
        der sieben TOP100-Zukunftsagenden werden zwei Sonderpreise vergeben:{' '}
        <strong>(A) Innovationsstärkstes Unternehmen</strong> — höchster KI-Innovationsscore
        (1–5) unter den Unternehmen, deren primäre Zukunftsagenda dieses Feld ist;{' '}
        <strong>(B) Stärkster einzelner Innovationsbeitrag</strong> — höchster
        Zukunftsagenda-Score (1–5), also der belegbar stärkste Beitrag der Innovation zu
        diesem Thema. Zuordnung über die <em>primäre</em> Agenda des Falls.
      </p>

      {awards.n_evaluated === 0 ? (
        <p className="muted">
          Noch keine bewerteten Fälle mit Zukunftsagenda-Zuordnung — bitte zuerst die
          Gesamtauswertung durchführen.
        </p>
      ) : (
        <>
          {/* Gesamtmatrix: 7 Felder × Gewinner A/B + Fallzahl */}
          <h3 className="awards-subheading">Gesamtmatrix</h3>
          <div className="table-wrap">
            <table className="ranking-table awards-matrix">
              <thead>
                <tr>
                  <th className="rank-col">#</th>
                  <th>Feld der Zukunftsagenda</th>
                  <th>
                    Fälle<br />
                    <small>primäre Agenda</small>
                  </th>
                  <th>
                    (A) Innovationsstärkstes<br />
                    Unternehmen
                  </th>
                  <th>
                    (A) Innovations-<br />
                    score
                  </th>
                  <th>
                    (B) Stärkster einzelner<br />
                    Innovationsbeitrag
                  </th>
                  <th>
                    (B) Agenda-<br />
                    score
                  </th>
                </tr>
              </thead>
              <tbody>
                {awards.fields.map((f) => {
                  const winnerA = f.top_innovation[0];
                  const winnerB = f.top_contribution[0];
                  return (
                    <tr key={f.field} className={winnerA || winnerB ? 'awards-winner-row' : ''}>
                      <td className="rank-col">{f.field}</td>
                      <td>
                        <strong>{f.label}</strong>
                      </td>
                      <td>{f.n_cases}</td>
                      <td>{winnerA ? winnerA.company : <span className="muted">–</span>}</td>
                      <td>
                        {winnerA?.innovation_score != null ? (
                          <span className="verdict-badge ja" style={{ fontWeight: 'bold' }}>
                            {winnerA.innovation_score}
                          </span>
                        ) : (
                          <span className="muted">–</span>
                        )}
                      </td>
                      <td>{winnerB ? winnerB.company : <span className="muted">–</span>}</td>
                      <td>
                        {winnerB?.future_agenda_score != null ? (
                          <span className="verdict-badge ja" style={{ fontWeight: 'bold' }}>
                            {winnerB.future_agenda_score}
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

          {/* Top-5-Tabellen je Feld */}
          <h3 className="awards-subheading">
            Top 5 je Feld ({nFieldsWithCases} Felder mit Fällen)
          </h3>
          {awards.fields.map((f) => (
            <div key={f.field} className="awards-field-block">
              <h4>
                {f.field}. {f.label}{' '}
                <small className="muted">· {f.n_cases} Fall{f.n_cases === 1 ? '' : 'e'}</small>
              </h4>
              {f.n_cases === 0 ? (
                <p className="muted awards-empty-field">
                  Kein bewerteter Fall mit dieser primären Agenda.
                </p>
              ) : (
                <div className="awards-top-tables">
                  <div className="awards-top-table">
                    <div className="awards-top-title">(A) Innovationsstärkstes Unternehmen</div>
                    <div className="table-wrap">
                      <table className="ranking-table">
                        <thead>
                          <tr>
                            <th className="rank-col">#</th>
                            <th>Unternehmen</th>
                            <th>
                              Innovations-<br />
                              score <small>1–5</small>
                            </th>
                            <th>
                              Agenda-<br />
                              score <small>1–5</small>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {f.top_innovation.map((e) => (
                            <tr key={e.case_key} className={e.rank === 1 ? 'rank-1' : ''}>
                              <td className="rank-col">{e.rank}</td>
                              <td className="company-cell">
                                <strong>{e.company}</strong>
                                <small className="muted">
                                  {e.size_class_label} · Fall-ID: {e.fall_id}
                                </small>
                              </td>
                              <td>
                                <span className={`verdict-badge ${innovationScoreBadgeClass(e.innovation_score)}`} style={{ fontWeight: 'bold' }}>
                                  {e.innovation_score ?? '–'}
                                </span>
                              </td>
                              <td>{e.future_agenda_score ?? '–'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div className="awards-top-table">
                    <div className="awards-top-title">(B) Stärkster einzelner Innovationsbeitrag</div>
                    <div className="table-wrap">
                      <table className="ranking-table">
                        <thead>
                          <tr>
                            <th className="rank-col">#</th>
                            <th>Unternehmen</th>
                            <th>
                              Agenda-<br />
                              score <small>1–5</small>
                            </th>
                            <th>Beitrag</th>
                          </tr>
                        </thead>
                        <tbody>
                          {f.top_contribution.map((e) => (
                            <tr key={e.case_key} className={e.rank === 1 ? 'rank-1' : ''}>
                              <td className="rank-col">{e.rank}</td>
                              <td className="company-cell">
                                <strong>{e.company}</strong>
                                <small className="muted">
                                  {e.size_class_label} · Fall-ID: {e.fall_id}
                                </small>
                              </td>
                              <td>
                                <span className="verdict-badge ja" style={{ fontWeight: 'bold' }}>
                                  {e.future_agenda_score ?? '–'}
                                  {e.future_agenda_score != null && FUTURE_AGENDA_SCORE_LABELS[e.future_agenda_score]
                                    ? ` — ${FUTURE_AGENDA_SCORE_LABELS[e.future_agenda_score]}`
                                    : ''}
                                </span>
                              </td>
                              <td className="awards-reason-cell">{e.future_agenda_reason || '–'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function JuryCard({ c, index }: { c: OverallCase; index: number }) {
  const isMax = c.final_score === 5;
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
          <span className="jury-score-pill jury-score-final">
            Innovationsscore: <strong>{c.innovation_score ?? '–'}/5</strong>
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
