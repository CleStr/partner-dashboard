import { useEffect, useRef, useState } from 'react';
import type { DataRow } from '../rulebased';
import { query } from '../duckdb';
import { rowValue, type MappingStore } from '../mapping';
import { cleanRaw } from '../scoring/recoding';
import { STR21_LEVEL_LABELS, STR21_ORDER } from '../constants';
import { LLM_PROVIDER } from '../normalize';
import { isLlmEnabled, LLM_DEFAULTS } from '../llm';
import { evaluatePlausibilityLlm, getCachedFallIds } from '../evaluate';
import { isLlmRelevantRow } from '../llm-filter';
import type { EvaluateLlmResult, EvaluateSource } from '../evaluate';
import { exportPlausibilityWord } from '../plausibilityWord';
import type { InnovationDetailEntry } from '../scores';
import type { OverallResult } from '../overall';

interface PlausibilityCase extends EvaluateLlmResult {
  fall_id: string;
  case_key: string;
  company: string;
  str21_label: string;
  suggested_label: string;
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

// Badge-Helper, portiert aus static/app.js Z. 919–935, 1075–1083, 1263–1269.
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

function verdictBadgeClass(verdict: string | null): string {
  if (verdict === 'ja' || verdict === 'vielleicht' || verdict === 'nein') return verdict;
  return 'none';
}

function verdictLabel(verdict: string | null): string {
  if (verdict === 'ja') return '✓ ja';
  if (verdict === 'vielleicht') return '? vielleicht';
  if (verdict === 'nein') return '✗ nein';
  return '— nicht prüfbar';
}

function innovationScoreBadgeClass(score: number | null): string {
  if (score === null || score === undefined) return 'none';
  if (score >= 4) return 'ja';
  if (score >= 3) return 'vielleicht';
  if (score >= 2) return 'nein';
  return 'none';
}

export default function PlausibilityView({ store, overallResult }: Props) {
  const [cases, setCases] = useState<PlausibilityCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filterText, setFilterText] = useState('');
  const [verdictFilter, setVerdictFilter] = useState('');
  const [singleFallId, setSingleFallId] = useState('');
  const [running, setRunning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ pct: number; text: string; count: string } | null>(null);
  const [meta, setMeta] = useState({
    n_cases: 0,
    verdict_counts: { ja: 0, vielleicht: 0, nein: 0, nicht_pruefbar: 0 },
    llm_available: isLlmEnabled(),
    llm_model: LLM_DEFAULTS.model,
    llm_provider: LLM_PROVIDER,
  });
  const runningRef = useRef(false);
  const casesRef = useRef<PlausibilityCase[]>([]);

  // Basisdaten laden (app.js loadPlausibilityBase / app.py plausibility_fall_ids).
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
        const loaded: PlausibilityCase[] = [];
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
            str21_label: str21Level !== null ? STR21_LEVEL_LABELS[str21Level] ?? '' : '',
            suggested_label: '',
            // Anzeige-Flag grob per fall_id (Port aus app.py): Der eigentliche
            // Cache-Schlüssel ist content-basiert (llmCacheKey) und bleibt bei
            // kollidierenden Fall-IDs präzise; nach einer Bewertung oder dem
            // Sync mit der Gesamtauswertung wird das Flag per case_key korrekt.
            cached: cachedIds.has(fallId),
            llm_cached: cachedIds.has(fallId),
            str22_text: str22Text,
            str22_preview: str22Text.length > 200 ? str22Text.slice(0, 200) + '…' : str22Text,
            str22_length: str22Text.length,
            str17_text: str17Text,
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
  // Z. 367–401): Nach runGesamtergebnis die Evaluate-Felder aus all_cases in die
  // lokalen Cases mergen. Wartet, bis der Basis-Load abgeschlossen ist (loading).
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
        str21_label: oc.str21_label ?? '',
        suggested_label: oc.suggested_label ?? '',
        cached: true,
      };
    });
    if (!changed) return;
    casesRef.current = updated;
    setCases(updated);
    setMeta((m) => ({ ...m, verdict_counts: countVerdicts(updated) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overallResult, loading]);

  const applyEvaluation = (caseKey: string, result: EvaluateLlmResult): PlausibilityCase[] => {
    // State-Update synchron in ein lokales Array spiegeln (React-Updater läuft
    // asynchron — für die Live-Zählung brauchen wir das aktualisierte Array).
    const updated = casesRef.current.map((c) =>
      c.case_key === caseKey
        ? {
            ...c,
            ...result,
            str21_label: result.str21_level !== null ? STR21_LEVEL_LABELS[result.str21_level] ?? '' : '',
            suggested_label: result.suggested_level !== null ? STR21_LEVEL_LABELS[result.suggested_level] ?? '' : '',
            cached: true,
          }
        : c,
    );
    casesRef.current = updated;
    setCases(updated);
    return updated;
  };

  const countVerdicts = (list: PlausibilityCase[]) => {
    const vc = { ja: 0, vielleicht: 0, nein: 0, nicht_pruefbar: 0 };
    for (const c of list) {
      if (c.verdict === 'ja') vc.ja++;
      else if (c.verdict === 'vielleicht') vc.vielleicht++;
      else if (c.verdict === 'nein') vc.nein++;
      else vc.nicht_pruefbar++;
    }
    return vc;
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
      let updated = casesRef.current;
      for (const target of targets) {
        const result = await evaluatePlausibilityLlm(
          fallId,
          target.company,
          rowValue(target.row, store.originalByNewName('STR_21') ?? ''),
          rowValue(target.row, store.originalByNewName('STR_22') ?? ''),
          target.row,
          store,
        );
        updated = applyEvaluation(target.case_key, result);
      }
      setMeta((m) => ({ ...m, verdict_counts: countVerdicts(updated) }));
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
    const vc = { ja: 0, vielleicht: 0, nein: 0, nicht_pruefbar: 0 };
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
          const updated = applyEvaluation(c.case_key, result);
          if (result.verdict === 'ja') vc.ja++;
          else if (result.verdict === 'vielleicht') vc.vielleicht++;
          else if (result.verdict === 'nein') vc.nein++;
          else vc.nicht_pruefbar++;
          setMeta((m) => ({ ...m, verdict_counts: { ...vc } }));
          void updated;
        } catch {
          // Fall überspringen — Bewertung bleibt leer (app.js Z. 1063–1065).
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
        includeZukunft: false,
      });
    } catch (e) {
      setProgress({ pct: 0, text: `Export-Fehler: ${e instanceof Error ? e.message : String(e)}`, count: '' });
    }
    setExporting(false);
  };

  const filtered = cases.filter((c) => {
    const q = debouncedFilter.toLowerCase();
    if (q && !c.fall_id.toLowerCase().includes(q) && !c.company.toLowerCase().includes(q)) return false;
    if (verdictFilter && (c.verdict || 'nicht_pruefbar') !== verdictFilter) return false;
    return true;
  });

  const nEvaluated = meta.verdict_counts.ja + meta.verdict_counts.vielleicht + meta.verdict_counts.nein + meta.verdict_counts.nicht_pruefbar;

  const str21Cell = (c: PlausibilityCase) =>
    c.str21_level !== null ? (
      <>
        <strong>{c.str21_level}</strong>
        <br />
        <small>{c.str21_label}</small>
      </>
    ) : (
      <span className="muted">–</span>
    );

  const str17Cell = (c: PlausibilityCase) =>
    c.str17_text ? (
      <span className="str17-text" title={c.str17_text}>
        {c.str17_text}
      </span>
    ) : (
      <span className="muted">–</span>
    );

  const textCell = (c: PlausibilityCase) =>
    c.str22_text ? (
      <span className="str22-text" title={c.str22_text}>
        {c.str22_preview}
      </span>
    ) : (
      <span className="muted">kein Text</span>
    );

  const innovationCell = (c: PlausibilityCase) => {
    const evaluated = c.verdict !== null && c.verdict !== undefined;
    if (!evaluated) return <span className="muted">noch nicht bewertet</span>;
    return (
      <>
        <div>{c.innovation_type || '–'}</div>
        <span className={`verdict-badge ${noveltyBadgeClass(c.innovation_novelty)}`}>{noveltyLabel(c.innovation_novelty)}</span>
        {c.innovation_novelty_reason && <div className="verdict-reason">{c.innovation_novelty_reason}</div>}
      </>
    );
  };

  const scopeCell = (c: PlausibilityCase) => {
    const evaluated = c.verdict !== null && c.verdict !== undefined;
    if (!evaluated) return <span className="muted">noch nicht bewertet</span>;
    if (c.scope_level !== null) {
      return (
        <>
          <strong>{c.scope_level}</strong>
          {c.scope_reason && <small> {c.scope_reason}</small>}
        </>
      );
    }
    return <span>–</span>;
  };

  const innScoreCell = (c: PlausibilityCase) => {
    const evaluated = c.verdict !== null && c.verdict !== undefined;
    if (!evaluated) return <span className="muted">noch nicht bewertet</span>;
    if (c.innovation_score !== null) {
      const detail = Object.entries(c.innovation_detail)
        .map(([k, v]) => `${k}: ${(v as InnovationDetailEntry).value}`)
        .join(' · ');
      return (
        <>
          <span className={`verdict-badge ${innovationScoreBadgeClass(c.innovation_score)}`} style={{ fontWeight: 700 }}>
            {c.innovation_score}
          </span>
          {detail && <div className="verdict-reason">{detail}</div>}
        </>
      );
    }
    return <span>–</span>;
  };

  const suggestCell = (c: PlausibilityCase) => {
    const evaluated = c.verdict !== null && c.verdict !== undefined;
    if (!evaluated) return <span className="muted">noch nicht bewertet</span>;
    if (c.suggested_level !== null) {
      return (
        <>
          <strong>{c.suggested_level}</strong>
          {c.suggested_label && <small> {c.suggested_label}</small>}
          {c.suggested_reason && <div className="verdict-reason">{c.suggested_reason}</div>}
        </>
      );
    }
    return <span>–</span>;
  };

  const verdictCell = (c: PlausibilityCase) => {
    const evaluated = c.verdict !== null && c.verdict !== undefined;
    if (!evaluated) return <span className="muted">noch nicht bewertet</span>;
    return (
      <>
        <span className={`verdict-badge ${verdictBadgeClass(c.verdict)}`}>{verdictLabel(c.verdict)}</span>
        {c.verdict_reason && <div className="verdict-reason">{c.verdict_reason}</div>}
      </>
    );
  };

  const sourcesCell = (c: PlausibilityCase) => {
    const evaluated = c.verdict !== null && c.verdict !== undefined;
    if (!evaluated) return <span className="muted">–</span>;
    if (c.n_sources > 0) {
      return (
        <>
          <strong>{c.n_sources}</strong>
          <small className="muted"> {(c.sources as EvaluateSource[]).slice(0, 4).map((s) => s.var).join(', ')}</small>
        </>
      );
    }
    return <span>keine</span>;
  };

  if (loading) {
    return (
      <section className="card">
        <div className="card-kicker">Wirkung der Innovation</div>
        <div className="card-header">
          <h2>Wirkung der Innovation</h2>
        </div>
        <p className="busy" style={{ padding: '1.5rem' }}>
          Lade Plausibilitätsprüfung …
        </p>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="card">
        <div className="card-kicker">Wirkung der Innovation</div>
        <div className="card-header">
          <h2>Wirkung der Innovation</h2>
        </div>
        <p className="error" style={{ padding: '1.5rem' }}>
          {loadError}
        </p>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="card-kicker">Wirkung der Innovation</div>
      <div className="card-header">
        <h2>Wirkung der Innovation</h2>
        <div className="plausibility-actions">
          <input
            type="text"
            className="filter-input"
            placeholder="Fall/Unternehmen filtern …"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          <select
            className="filter-select"
            value={verdictFilter}
            onChange={(e) => setVerdictFilter(e.target.value)}
          >
            <option value="">Alle Urteile</option>
            <option value="ja">✓ Ja</option>
            <option value="vielleicht">? Vielleicht</option>
            <option value="nein">✗ Nein</option>
            <option value="nicht_pruefbar">— Nicht prüfbar</option>
          </select>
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
          <strong>STR_21</strong> fragt nach der bislang <em>tatsächlich sichtbaren</em> Wirkung einer Innovation
          (5-stufig: 1 = eng/intern … 5 = unternehmensweit/strategisch).
          <strong> STR_22</strong> ist die ausführliche Freitext-Beschreibung derselben Innovation.
        </p>
        <p>
          Die Bewertung wird durch ein <strong>LLM (Sprachmodell)</strong> durchgeführt, das den
          <em>Inhalt</em> der Freitexte wohlwollend auswertet – nicht nur Schlüsselwörter erkennt, sondern
          beurteilt, ob sich das Self-Rating bei wohlwollender Betrachtung aufrecht erhalten lässt. Alle Teilbewertungen werden transparent ausgewiesen und
          sind über einen lokalen Cache <em>reproduzierbar</em>.
        </p>
        <details className="plausibility-explanation">
          <summary>Wie funktioniert die LLM-Bewertung im Detail?</summary>
          <div className="plausibility-explanation-body">
            <p>
              Das LLM erhält alle Textquellen eines Falls (insbesondere STR_22 sowie weitere
              Freitextfelder) zusammen mit dem STR_21-Selbst-Rating und dem kurzen Innovationsnamen (STR_17) und bewertet <em>wohlwollend</em>:
            </p>
            <ol>
              <li>
                <strong>Innovationsart &amp; Neuheitsgrad:</strong> Ist die Innovation <em>radikal</em>,{' '}
                <em>verbessernd</em>, <em>marginal</em> oder <em>nicht erkennbar</em>? Eine bloße Produkterweiterung (z. B. „neue Limonade entwickelt“) wird als <em>marginal</em> eingestuft und stützt kein hohes Wirkungs-Level.
                <table className="score-table">
                  <thead>
                    <tr>
                      <th>Ausprägung</th>
                      <th>Punkte</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr><td>radikal</td><td>5,0</td></tr>
                    <tr><td>verbessernd</td><td>3,5</td></tr>
                    <tr><td>marginal</td><td>2,0</td></tr>
                    <tr><td>nicht erkennbar</td><td>1,0</td></tr>
                  </tbody>
                </table>
              </li>
              <li>
                <strong>Wirkungsbreite (Scope):</strong> Wie breit ist die belegte Wirkung – eng/intern (1) bis unternehmensweit/strategisch (5)? Entspricht der 5-stufigen STR_21-Skala.
                <table className="score-table">
                  <thead>
                    <tr>
                      <th>Stufe</th>
                      <th>Bedeutung</th>
                      <th>Punkte</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr><td>1</td><td>erste Wirkung, eng/intern</td><td>1,0</td></tr>
                    <tr><td>2</td><td>einzelner Einsatzbereich</td><td>2,0</td></tr>
                    <tr><td>3</td><td>klarer Geschäfts-/Organisationsbereich</td><td>3,0</td></tr>
                    <tr><td>4</td><td>mehrere Bereiche/Kundengruppen/Prozesse</td><td>4,0</td></tr>
                    <tr><td>5</td><td>unternehmensweit/strategisch</td><td>5,0</td></tr>
                  </tbody>
                </table>
              </li>
              <li>
                <strong>Zukunftsorientierung <em>(invers)</em>:</strong> Handelt der Text eher von Visionen/Potenzial als von aktueller Wirkung? (STR_21 fragt nach <em>bisher</em> sichtbarer Wirkung.) <strong>Weniger Zukunftsorientierung ist besser</strong>, da die Frage nach <em>aktueller</em> Wirkung stellt – wer nur von Plänen spricht, antwortet vorbei.
                <table className="score-table">
                  <thead>
                    <tr>
                      <th>Ausprägung</th>
                      <th>Punkte</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr><td>keine (Text handelt von aktueller Wirkung)</td><td>5,0</td></tr>
                    <tr><td>vorhanden (Mischung aktuell/zukünftig)</td><td>3,0</td></tr>
                    <tr><td>dominant (Text handelt überwiegend von Visionen)</td><td>1,0</td></tr>
                  </tbody>
                </table>
              </li>
              <li>
                <strong>Innovationsscore:</strong> Aus diesen drei Aspekten wird ein transparenter, gewichteter{' '}
                <strong>Innovationsscore (1–5)</strong> berechnet:{' '}
                <code>0,40×Neuheit + 0,40×Scope + 0,20×Zukunft</code>.
                So schlägt z. B. ein Unternehmen mit engem Scope (Flensburger Limonade) nicht überproportional im Gesamtergebnis zu Buche, wenn die Innovation nur marginal ist.
              </li>
              <li>
                <strong>Vorschlags-Level:</strong> Das LLM schlägt zusätzlich ein Wirkungs-Level (1–5) vor, das durch die Texte belegt ist (zum Abgleich mit dem Selbst-Rating).
              </li>
              <li>
                <strong>Urteil:</strong> Stimmen Selbst-Rating und Vorschlag überein? →{' '}
                <span className="verdict-badge ja">ja</span> / <span className="verdict-badge vielleicht">vielleicht</span> /{' '}
                <span className="verdict-badge nein">nein</span>.
              </li>
              <li>
                <strong>Scope bei bestätigtem Selbst-Rating:</strong> Lautet das Urteil{' '}
                <span className="verdict-badge ja">ja</span>, gilt das Selbst-Rating (STR_21) als validiert und wird als Scope für den Innovationsscore herangezogen.
              </li>
            </ol>
            <p>
              <strong>Reproduzierbarkeit:</strong> Das LLM wird mit <code>temperature=0</code> aufgerufen
              und Ergebnisse werden im lokalen Browser-Cache (IndexedDB) gespeichert, sodass
              gleiche Eingaben immer dieselbe Ausgabe liefern. Ist kein LLM konfiguriert, wird
              automatisch auf eine regelbasierte Heuristik zurückgegriffen.
            </p>
          </div>
        </details>
      </div>

      <div className="plausibility-summary">
        <div className="plausibility-stat">
          <div className="stat-num ja">{meta.verdict_counts.ja}</div>
          <div className="stat-label">ja</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-num vielleicht">{meta.verdict_counts.vielleicht}</div>
          <div className="stat-label">vielleicht</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-num nein">{meta.verdict_counts.nein}</div>
          <div className="stat-label">nein</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-num none">{meta.verdict_counts.nicht_pruefbar}</div>
          <div className="stat-label">nicht prüfbar</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-num">{meta.n_cases}</div>
          <div className="stat-label">Fälle gesamt</div>
        </div>
        <div className="plausibility-stat">
          <div className="stat-num">{nEvaluated}</div>
          <div className="stat-label">bewertet</div>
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
                STR_21<br />
                <small>Self-Rating</small>
              </th>
              <th>
                STR_17<br />
                <small>Innovationsname</small>
              </th>
              <th>
                STR_22<br />
                <small>Beschreibung (Ausschnitt)</small>
              </th>
              <th>
                Innovation<br />
                <small>Typ &amp; Neuheitsgrad</small>
              </th>
              <th>
                Scope<br />
                <small>Wirkungsbreite</small>
              </th>
              <th>
                Innovations-<br />
                score<br />
                <small>1–5</small>
              </th>
              <th>
                Vorschlag<br />
                <small>LLM</small>
              </th>
              <th>Urteil</th>
              <th>
                Quellen<br />
                <small>(Anzahl)</small>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={11} style={{ textAlign: 'center', padding: '2rem', color: 'var(--muted)' }}>
                  Keine Fälle für den aktuellen Filter.
                </td>
              </tr>
            ) : (
              filtered.map((c) => (
                <tr key={c.case_key}>
                  <td>{c.fall_id}</td>
                  <td>{c.company}</td>
                  <td>{str21Cell(c)}</td>
                  <td>{str17Cell(c)}</td>
                  <td>{textCell(c)}</td>
                  <td>{innovationCell(c)}</td>
                  <td>{scopeCell(c)}</td>
                  <td>{innScoreCell(c)}</td>
                  <td>{suggestCell(c)}</td>
                  <td>{verdictCell(c)}</td>
                  <td>{sourcesCell(c)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
