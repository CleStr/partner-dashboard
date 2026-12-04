import { Fragment, useEffect, useRef, useState } from 'react';
import type { DataRow } from '../rulebased';
import { query } from '../duckdb';
import { rowValue, type MappingStore } from '../mapping';
import { cleanRaw } from '../scoring/recoding';
import { FUTURE_AGENDAS, FUTURE_AGENDA_SCORE_LABELS, STR21_ORDER } from '../constants';
import { LLM_PROVIDER } from '../normalize';
import { isLlmEnabled, LLM_DEFAULTS } from '../llm';
import { evaluatePlausibilityLlm, getCachedFallIds } from '../evaluate';
import { isLlmRelevantRow } from '../llm-filter';
import type { EvaluateLlmResult } from '../evaluate';
import { exportPlausibilityWord } from '../plausibilityWord';
import type { OverallResult } from '../overall';

interface ZukunftCase extends EvaluateLlmResult {
  fall_id: string;
  case_key: string;
  company: string;
  cached: boolean;
  row: DataRow;
}

interface Props {
  store: MappingStore;
  overallResult?: OverallResult | null;
}

const EMPTY_EVAL: Omit<EvaluateLlmResult, 'str21_raw' | 'str21_level' | 'str22_text' | 'str22_preview' | 'str22_length' | 'str17_text'> = {
  llm_used: false,
  llm_model: LLM_DEFAULTS.model,
  llm_provider: LLM_PROVIDER,
  llm_cached: false,
  llm_error: '',
  innovation_type: '',
  innovation_novelty: '',
  innovation_novelty_reason: '',
  scope_level: null,
  scope_reason: '',
  future_orientation: '',
  future_reason: '',
  suggested_level: null,
  suggested_reason: '',
  verdict: null,
  verdict_reason: '',
  future_agenda_score: null,
  future_agenda_primary: null,
  future_agenda_primary_name: '',
  future_agenda_secondary: [],
  future_agenda_reason: '',
  innovation_score: null,
  innovation_score_float: null,
  innovation_detail: {},
  final_score: null,
  sources: [],
  n_sources: 0,
  combined_length: 0,
};

// Badge-Helper, portiert aus static/app.js Z. 1245–1269.
function noveltyBadgeClass(novelty: string): string {
  if (novelty === 'radikal') return 'ja';
  if (novelty === 'verbessernd') return 'vielleicht';
  if (novelty === 'marginal') return 'nein';
  return 'none';
}

function noveltyLabel(novelty: string): string {
  if (novelty === 'radikal' || novelty === 'verbessernd' || novelty === 'marginal') return novelty;
  return 'nicht erkennbar';
}

function agendaBadgeClass(score: number | null): string {
  if (score === 5) return 'ja';
  if (score === 4) return 'ja';
  if (score === 3) return 'vielleicht';
  if (score === 2) return 'nein';
  return 'none';
}

function innovationScoreBadgeClass(score: number | null): string {
  if (score === null || score === undefined) return 'none';
  if (score >= 4) return 'ja';
  if (score >= 3) return 'vielleicht';
  if (score >= 2) return 'nein';
  return 'none';
}

export default function ZukunftView({ store, overallResult }: Props) {
  const [cases, setCases] = useState<ZukunftCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filterText, setFilterText] = useState('');
  const [singleFallId, setSingleFallId] = useState('');
  const [running, setRunning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ pct: number; text: string; count: string } | null>(null);
  const [meta, setMeta] = useState({
    n_cases: 0,
    llm_available: isLlmEnabled(),
    llm_model: LLM_DEFAULTS.model,
    llm_provider: LLM_PROVIDER,
  });
  const runningRef = useRef(false);
  const casesRef = useRef<ZukunftCase[]>([]);

  // Basisdaten laden (app.js loadPlausibilityBase — renderZukunft teilt die
  // Fallliste mit dem Plausibility-Tab; im Port lädt jede View selbst).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await query<DataRow>('SELECT * FROM responses ORDER BY rowid');
        if (cancelled) return;
        const fallIdCol = store.originalByNewName('SYS_01');
        const companyCol = store.originalByNewName('UNN_01');
        const str21Col = store.originalByNewName('STR_21');
        const str22Col = store.originalByNewName('STR_22');
        const str17Col = store.originalByNewName('STR_17');
        const cachedIds = await getCachedFallIds();
        if (cancelled) return;
        const loaded: ZukunftCase[] = [];
        for (const row of rows) {
          // Gleiche Normalisierung wie overall.ts/scoring: cleanRaw entfernt
          // Zero-Width-Zeichen, damit case_key mit compute.ts übereinstimmt.
          const fallId = cleanRaw(rowValue(row, fallIdCol ?? '')) ?? '';
          if (!fallId) continue;
          // Nutzer-Entscheidung: Nur abgeschickte Fragebögen echter
          // Unternehmen bewerten (keine Test-Datensätze, keine Entwürfe).
          if (!isLlmRelevantRow(row, store)) continue;
          const str21Raw = rowValue(row, str21Col ?? '') ?? '';
          const str21Level = STR21_ORDER[str21Raw.trim().toLowerCase()] ?? null;
          const str22Text = rowValue(row, str22Col ?? '') ?? '';
          const str17Text = rowValue(row, str17Col ?? '') ?? '';
          // case_key = Quelldatei + Fall-ID: bei kombiniertem Import
          // (alter + neuer Fragebogen) kollidieren die Fall-IDs beider Dateien.
          const sourceFile = String(row['__source_file'] ?? 'Unbekannte Datei');
          const caseKey = `${sourceFile}::${fallId}`;
          loaded.push({
            ...EMPTY_EVAL,
            fall_id: fallId,
            case_key: caseKey,
            company: (rowValue(row, companyCol ?? '') ?? '').trim(),
            str21_raw: str21Raw,
            str21_level: str21Level,
            str22_text: str22Text,
            str22_preview: str22Text.length > 200 ? str22Text.slice(0, 200) + '…' : str22Text,
            str22_length: str22Text.length,
            str17_text: str17Text,
            // Anzeige-Flag grob per fall_id (Port aus app.py): Der eigentliche
            // Cache-Schlüssel ist content-basiert (llmCacheKey) und bleibt bei
            // kollidierenden Fall-IDs präzise; nach einer Bewertung oder dem
            // Sync mit der Gesamtauswertung wird das Flag per case_key korrekt.
            cached: cachedIds.has(fallId),
            llm_cached: cachedIds.has(fallId),
            row,
          });
        }
        if (cancelled) return;
        setCases(loaded);
        casesRef.current = loaded;
        setMeta((m) => ({ ...m, n_cases: loaded.length }));
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Filter-Debounce 300 ms (app.js Z. 60–64).
  const [debouncedFilter, setDebouncedFilter] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedFilter(filterText), 300);
    return () => clearTimeout(t);
  }, [filterText]);

  // Sync mit der Gesamtauswertung (Parität zu app.js syncPlausibilityFromGesamtergebnis
  // Z. 367–401): Evaluate-Felder aus all_cases in die lokalen Cases mergen.
  // ZukunftCase hat keine Label-Felder → nur die EvaluateLlmResult-Felder übernehmen.
  useEffect(() => {
    if (!overallResult || loading) return;
    const allCases = overallResult.all_cases;
    if (!allCases || !Array.isArray(allCases) || allCases.length === 0) return;
    const byCaseKey = new Map(allCases.map((oc) => [oc.case_key, oc]));
    let changed = false;
    const updated = casesRef.current.map((c) => {
      const oc = byCaseKey.get(c.case_key);
      if (!oc) return c;
      changed = true;
      return {
        ...c,
        ...oc,
        cached: true,
      };
    });
    if (!changed) return;
    casesRef.current = updated;
    setCases(updated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overallResult, loading]);

  const applyEvaluation = (caseKey: string, result: EvaluateLlmResult): ZukunftCase[] => {
    // State-Update synchron in ein lokales Array spiegeln (React-Updater läuft
    // asynchron — für die Live-Summary brauchen wir das aktualisierte Array).
    const updated = casesRef.current.map((c) =>
      c.case_key === caseKey ? { ...c, ...result, cached: true } : c,
    );
    casesRef.current = updated;
    setCases(updated);
    return updated;
  };

  const runSingle = async () => {
    const fallId = singleFallId.trim();
    if (!fallId || runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setProgress({ pct: 0, text: `Bewerte Fall ${fallId} …`, count: '' });
    try {
      // Bei kombiniertem Import (alter + neuer Fragebogen) kann dieselbe
      // Fall-ID in mehreren Quelldateien vorkommen — alle Treffer bewerten,
      // nicht nur den ersten (Fall-Identität ist case_key, nicht fall_id).
      const targets = cases.filter((c) => c.fall_id === fallId);
      if (targets.length === 0) {
        setProgress({ pct: 0, text: `Fall ${fallId} nicht gefunden.`, count: '' });
        return;
      }
      for (const target of targets) {
        const result = await evaluatePlausibilityLlm(
          fallId,
          target.company,
          rowValue(target.row, store.originalByNewName('STR_21') ?? ''),
          rowValue(target.row, store.originalByNewName('STR_22') ?? ''),
          target.row,
          store,
        );
        applyEvaluation(target.case_key, result);
      }
      setProgress({ pct: 100, text: 'Einzeltest abgeschlossen.', count: `${targets.length} / ${targets.length} (100%)` });
    } catch (err) {
      setProgress({ pct: 0, text: `Fehler: ${err instanceof Error ? err.message : String(err)}`, count: '' });
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };

  const runAll = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    const snapshot = cases;
    const total = snapshot.length;
    let evaluated = 0;
    try {
      for (const c of snapshot) {
        if (!c.fall_id) continue;
        setProgress({
          pct: Math.round((evaluated / total) * 100),
          text: `Bewerte Fall ${c.fall_id} (${c.company || ''}) …`,
          count: `${evaluated} / ${total} (${Math.round((evaluated / total) * 100)}%)`,
        });
        try {
          const result = await evaluatePlausibilityLlm(
            c.fall_id,
            c.company,
            rowValue(c.row, store.originalByNewName('STR_21') ?? ''),
            rowValue(c.row, store.originalByNewName('STR_22') ?? ''),
            c.row,
            store,
          );
          applyEvaluation(c.case_key, result);
        } catch {
          // Fall überspringen — Bewertung bleibt leer (app.js runZukunftAll).
        }
        evaluated++;
      }
      setProgress({ pct: 100, text: 'Gesamttest abgeschlossen.', count: `${evaluated} / ${total} (100%)` });
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };

  const handleExport = async () => {
    if (exporting || running) return;
    setExporting(true);
    try {
      await exportPlausibilityWord(cases, {
        datasetName: 'TOP100 Partner-Auswertung',
        methodLabel: meta.llm_available
          ? `${meta.llm_provider} / ${meta.llm_model} (LLM)`
          : 'regelbasiert (Fallback)',
        llmAvailable: meta.llm_available,
        includeZukunft: true,
      });
    } catch (e) {
      setProgress({ pct: 0, text: `Export-Fehler: ${e instanceof Error ? e.message : String(e)}`, count: '' });
    }
    setExporting(false);
  };

  const filtered = cases.filter((c) => {
    const q = debouncedFilter.toLowerCase();
    if (q && !c.fall_id.toLowerCase().includes(q) && !c.company.toLowerCase().includes(q)) return false;
    return true;
  });

  // Summary über die gefilterte Liste — Parität zu app.js renderZukunft
  // (Z. 1300–1330: Filter wird vor der Summary-Berechnung angewendet).
  const evaluatedList = filtered.filter((c) => c.future_agenda_score !== null && c.future_agenda_score !== undefined);
  const nEval = evaluatedList.length;
  const avgFuture =
    nEval > 0 ? (evaluatedList.reduce((s, c) => s + (c.future_agenda_score || 0), 0) / nEval).toFixed(2) : '–';
  const avgFinal =
    nEval > 0 ? (evaluatedList.reduce((s, c) => s + (c.final_score || 0), 0) / nEval).toFixed(2) : '–';
  const maxFinal = nEval > 0 ? Math.max(...evaluatedList.map((c) => c.final_score || 0)) : '–';

  const isEvaluated = (c: ZukunftCase) => c.future_agenda_score !== null && c.future_agenda_score !== undefined;

  const innovationCell = (c: ZukunftCase) => {
    if (!isEvaluated(c)) return <span className="muted">noch nicht bewertet</span>;
    return (
      <>
        <div>{c.innovation_type || '–'}</div>
        <span className={`verdict-badge ${noveltyBadgeClass(c.innovation_novelty)}`}>{noveltyLabel(c.innovation_novelty)}</span>
      </>
    );
  };

  const wirkungCell = (c: ZukunftCase) => {
    const evaluated = isEvaluated(c);
    if (evaluated && c.innovation_score) {
      return (
        <>
          <span className={`verdict-badge ${innovationScoreBadgeClass(c.innovation_score)}`} style={{ fontWeight: 700 }}>
            {c.innovation_score}
          </span>
          <small className="muted"> /5</small>
        </>
      );
    }
    return <span className="muted">–</span>;
  };

  const agendaCell = (c: ZukunftCase) => {
    const evaluated = isEvaluated(c);
    if (evaluated && c.future_agenda_primary) {
      const num = c.future_agenda_primary;
      const name = c.future_agenda_primary_name || FUTURE_AGENDAS[num] || '';
      return (
        <>
          <strong>
            {num}. {name}
          </strong>
          {c.future_agenda_secondary && c.future_agenda_secondary.length > 0 && (
            <>
              <br />
              <small className="muted">
                Sekundär:
                <br />
                {c.future_agenda_secondary.map((n, i) => (
                  <Fragment key={i}>
                    {i > 0 && <br />}
                    {n}. {FUTURE_AGENDAS[n] || ''}
                  </Fragment>
                ))}
              </small>
            </>
          )}
        </>
      );
    }
    if (evaluated) return <span className="muted">keine primäre Agenda</span>;
    return <span className="muted">noch nicht bewertet</span>;
  };

  const scoreCell = (c: ZukunftCase) => {
    const evaluated = isEvaluated(c);
    if (evaluated && c.future_agenda_score) {
      return (
        <span className={`verdict-badge ${agendaBadgeClass(c.future_agenda_score)}`}>
          {c.future_agenda_score} – {FUTURE_AGENDA_SCORE_LABELS[c.future_agenda_score] || ''}
        </span>
      );
    }
    if (evaluated) return <span className="muted">–</span>;
    return <span className="muted">noch nicht bewertet</span>;
  };

  const reasonCell = (c: ZukunftCase) => {
    const evaluated = isEvaluated(c);
    if (evaluated && c.future_agenda_reason) {
      return <div className="verdict-reason">{c.future_agenda_reason}</div>;
    }
    if (evaluated) return <span className="muted">–</span>;
    return <span className="muted">noch nicht bewertet</span>;
  };

  if (loading) {
    return (
      <section className="card">
        <div className="card-kicker">Zukunftsagenda</div>
        <div className="card-header">
          <h2>Zukunftsagenda-Score</h2>
        </div>
        <p className="busy" style={{ padding: '1.5rem' }}>
          Lade Zukunftsagenda-Score …
        </p>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="card">
        <div className="card-kicker">Zukunftsagenda</div>
        <div className="card-header">
          <h2>Zukunftsagenda-Score</h2>
        </div>
        <p className="error" style={{ padding: '1.5rem' }}>
          {loadError}
        </p>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="card-kicker">Zukunftsagenda</div>
      <div className="card-header">
        <h2>Zukunftsagenda-Score</h2>
        <div className="plausibility-actions">
          <input
            type="text"
            className="filter-input"
            placeholder="Fall/Unternehmen filtern …"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          <input
            type="text"
            className="filter-input"
            style={{ maxWidth: 140 }}
            placeholder="Fall-ID testen …"
            value={singleFallId}
            onChange={(e) => setSingleFallId(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') runSingle();
            }}
          />
          <button className="btn btn-secondary" onClick={runSingle} disabled={running}>
            🔍 Einzeltest
          </button>
          <button className="btn btn-primary" onClick={runAll} disabled={running}>
            {running ? '⏳ läuft …' : '▶ Gesamttest starten'}
          </button>
          <button className="btn btn-secondary" onClick={handleExport} disabled={exporting || running || cases.length === 0}>
            {exporting ? '⏳ Export läuft …' : '📄 Word-Export'}
          </button>
        </div>
      </div>

      {progress && (
        <div className="plausibility-progress-wrap">
          <div className="plausibility-progress-info">
            <span>{progress.text}</span>
            <span>{progress.count}</span>
          </div>
          <div className="plausibility-progress-bar-outer">
            <div className="plausibility-progress-bar-inner" style={{ width: `${progress.pct}%` }} />
          </div>
        </div>
      )}

      <div className="card-desc" style={{ padding: '0 1.5rem 0.5rem' }}>
        <p>
          Der <strong>Zukunftsagenda-Score</strong> (1–5) bewertet, inwiefern die Innovation
          zu einer der sieben TOP100-Zukunftsagenden beiträgt. Das LLM prüft den
          <em>tatsächlichen</em> Beitrag – nicht bloße Erwähnungen oder Behauptungen.
        </p>
        <p>
          Die Zukunftsagenda fließt <strong>nicht</strong> in die Gesamtbewertung ein. Sie dient
          ausschließlich der <em>Sonderpreisvergabe</em>: je Feld der Zukunftsagenda wird das
          innovationsstärkste Unternehmen sowie der stärkste einzelne Innovationsbeitrag
          ermittelt (siehe Reiter <em>Gesamtergebnis</em>).
        </p>
        <details className="plausibility-explanation">
          <summary>Die sieben TOP100-Zukunftsagenden</summary>
          <div className="plausibility-explanation-body">
            <ol>
              <li>
                <strong>Klimaneutralität und Klimaanpassung</strong> – Emissionsminderung, Energieeffizienz,
                erneuerbare Energien, klimafeste Produkte/Prozesse
              </li>
              <li>
                <strong>Kreislaufwirtschaft und Ressourcensicherung</strong> – Materialeinsparung,
                Reparierbarkeit, Recycling, längere Produktlebensdauer, schadstoffarme Produktion
              </li>
              <li>
                <strong>Gesundheit und Lebensqualität</strong> – Prävention, Diagnostik, Pflege,
                Arbeitsschutz, Barrierefreiheit, körperliches/psychisches Wohlbefinden
              </li>
              <li>
                <strong>Zukunftsfähige Arbeit und Fachkräftesicherung</strong> – Entlastung von
                Beschäftigten, Kompetenzentwicklung, bessere Arbeitsgestaltung, altersgerechte Arbeit, Inklusion
              </li>
              <li>
                <strong>Digitale Souveränität, Sicherheit und verantwortungsvolle KI</strong> – Cybersicherheit,
                Datenschutz, vertrauenswürdige KI, sichere Datenräume, geringere technologische Abhängigkeiten
              </li>
              <li>
                <strong>Resiliente Versorgung und Infrastrukturen</strong> – Stabilere Lieferketten,
                Energie-/Wasserversorgung, Mobilität, Katastrophenschutz, regionale Daseinsvorsorge
              </li>
              <li>
                <strong>Teilhabe und gesellschaftlicher Zusammenhalt</strong> – Zugang zu
                Bildung/Dienstleistungen, soziale Innovationen, Integration, gleichwertige Lebensverhältnisse,
                demokratische Teilhabe
              </li>
            </ol>
            <p>
              <strong>Bewertungsskala (1–5):</strong>
            </p>
            <ol>
              <li>
                <strong>1 – Kein Bezug:</strong> Die Innovation trägt nicht erkennbar zu einer der 7 Agenden bei.
              </li>
              <li>
                <strong>2 – Marginaler Bezug:</strong> Vage Erwähnung einer Agenda, aber kein substanzieller,
                belegbarer Beitrag.
              </li>
              <li>
                <strong>3 – Erkennbarer Beitrag:</strong> Substanzieller, plausibler Beitrag zu genau einer Agenda.
              </li>
              <li>
                <strong>4 – Starker Beitrag:</strong> Klare, belegte Wirkung zu einer Agenda ODER erkennbare
                Beiträge zu zwei Agenden.
              </li>
              <li>
                <strong>5 – Herausragender Beitrag:</strong> Zentrale, belegte Wirkung zu einer Agenda ODER
                starke Beiträge zu mehreren Agenden.
              </li>
            </ol>
          </div>
        </details>
      </div>

      <div className="plausibility-summary">
        <div className="plausibility-stat">
          <div className="stat-num">{meta.n_cases}</div>
          <div className="stat-label">Fälle gesamt</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-num">{nEval}</div>
          <div className="stat-label">bewertet</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-num">{avgFuture}</div>
          <div className="stat-label">Ø Zukunftsagenda</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-num">{avgFinal}</div>
          <div className="stat-label">Ø Innovationsscore</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-num">{maxFinal}</div>
          <div className="stat-label">Max. Innovationsscore</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-label" style={{ marginTop: 4 }}>
            Bewertungsmethode
          </div>
          <span className={`verdict-badge ${meta.llm_available ? 'ja' : 'vielleicht'}`} style={{ fontSize: '0.8em' }}>
            {meta.llm_available ? 'LLM aktiv' : 'Regelbasiert'}
          </span>
          <small className="muted">
            {meta.llm_provider} · {meta.llm_model}
          </small>
        </div>
      </div>

      <div className="plausibility-table-wrap">
        <table className="plausibility-table">
          <thead>
            <tr>
              <th>Fall-ID</th>
              <th>Unternehmen</th>
              <th>
                Innovation<br />
                <small>Typ</small>
              </th>
              <th>
                Innovations-<br />
                score<br />
                <small>1–5</small>
              </th>
              <th>
                Zukunfts-<br />
                agenda<br />
                <small>primäre Agenda</small>
              </th>
              <th>
                Zukunfts-<br />
                agenda-Score<br />
                <small>1–5</small>
              </th>
              <th>
                Begründung<br />
                <small>Zukunftsagenda</small>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ textAlign: 'center', padding: '2rem', color: 'var(--muted)' }}>
                  Keine Fälle für den aktuellen Filter.
                </td>
              </tr>
            ) : (
              filtered.map((c) => (
                <tr key={c.case_key}>
                  <td>{c.fall_id}</td>
                  <td>{c.company}</td>
                  <td>{innovationCell(c)}</td>
                  <td>{wirkungCell(c)}</td>
                  <td>{agendaCell(c)}</td>
                  <td>{scoreCell(c)}</td>
                  <td>{reasonCell(c)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
