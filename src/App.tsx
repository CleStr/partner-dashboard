import { useState, useCallback, useRef, useEffect } from 'react';
import { decryptJson } from './crypto';
import { MappingStore, type VariableMapping } from './mapping';
import { ingestCsvs, type MultiIngestResult } from './ingest';
import { buildOverview, detectAndApplyTestExclusion, resetSubmittedFilterCache, type OverviewEntry } from './stats';
import { purge } from './duckdb';
import { isLlmEnabled, checkLlmHealth, setLlmApiKey, LLM_DEFAULTS, API_KEY_INVALID_MESSAGE, type LlmHealthState } from './llm';
import OverviewTable from './components/OverviewTable';
import DetailView from './components/DetailView';
import TimeseriesView from './components/TimeseriesView';
import PlausibilityView from './components/PlausibilityView';
import ZukunftView from './components/ZukunftView';
import DataBrowserView from './components/DataBrowserView';
import GesamtView, { EMPTY_OVERALL_RUN, type OverallRunState } from './components/GesamtView';
import ScoringView from './components/scoring/ScoringView';
import { computeScoring } from './scoring/compute';
import { query } from './duckdb';
import type { ScoringConfig } from './scoring/config';
import type { ScoringResult } from './scoring/model';

type Phase = 'login' | 'upload' | 'app';

type TokenState = 'checking' | 'not_configured' | LlmHealthState;

export default function App() {
  const [phase, setPhase] = useState<Phase>('login');
  const [store] = useState(() => new MappingStore());
  const [ingestInfo, setIngestInfo] = useState<MultiIngestResult | null>(null);
  const [testCounts, setTestCounts] = useState<{ submitted: number; testSubmitted: number } | null>(null);
  const [overview, setOverview] = useState<OverviewEntry[] | null>(null);
  const [selected, setSelected] = useState<OverviewEntry | null>(null);
  const [view, setView] = useState<'overview' | 'timeseries' | 'data' | 'plausibility' | 'zukunft' | 'overall' | 'scoring'>('overview');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tokenState, setTokenState] = useState<TokenState>('checking');
  const [tokenInfo, setTokenInfo] = useState({
    model: LLM_DEFAULTS.model,
    checkedAt: '',
    detail: '',
  });
  // Gesamtauswertung: Run-State lifted, damit das Ergebnis beim Tab-Wechsel
  // erhalten bleibt und an Plausibility/Zukunft synchronisiert werden kann.
  const [overallRun, setOverallRun] = useState<OverallRunState>(EMPTY_OVERALL_RUN);
  // Scoring (§9): Ergebnis + Konfiguration lifted; Neuberechnung bei Config-Änderung.
  const [scoringConfig, setScoringConfig] = useState<ScoringConfig | null>(null);
  const [scoringResult, setScoringResult] = useState<ScoringResult | null>(null);
  // Admin-Dialog für den Betreiber (API-Key am Proxy setzen).
  const [adminOpen, setAdminOpen] = useState(false);

  const handleLogin = useCallback(async (code: string) => {
    setBusy(true);
    setError('');
    try {
      const [mapping, overrides] = await Promise.all([
        fetch('encrypted/mapping.bin').then((r) => {
          if (!r.ok) throw new Error(`mapping.bin: HTTP ${r.status}`);
          return r.arrayBuffer();
        }),
        fetch('encrypted/overrides.bin').then((r) => {
          if (!r.ok) throw new Error(`overrides.bin: HTTP ${r.status}`);
          return r.arrayBuffer();
        }),
      ]);
      const map = await decryptJson<VariableMapping>(mapping, code);
      const ovr = await decryptJson<Record<string, string>>(overrides, code);
      store.load(map, ovr);
      setPhase('upload');
    } catch (e) {
      setError(
        e instanceof TypeError
          ? 'Verschlüsselte Dateien nicht erreichbar — läuft der Server?'
          : 'Zugangscode falsch.'
      );
    } finally {
      setBusy(false);
    }
  }, [store]);

  const handleFiles = useCallback(async (files: File[]) => {
    setBusy(true);
    setError('');
    try {
      const info = await ingestCsvs(files, store);
      setIngestInfo(info);
      // Übersichts-Statistiken zählen nur abgeschickte Bögen echter
      // Unternehmen — Cache zurücksetzen und Test-Datensätze per rowid
      // ausschließen (gleiche Logik wie Scoring und KI-Bewertung).
      resetSubmittedFilterCache();
      const counts = await detectAndApplyTestExclusion(store);
      setTestCounts(counts);
      const ov = await buildOverview(info.columns, store);
      setOverview(ov);
      // Scoring-Pipeline (§9): Rohzeilen aus DuckDB holen (Einfügereihenfolge = rowIndex)
      const rawRows = (await query('SELECT * FROM responses ORDER BY rowid')) as Record<string, string>[];
      const result = computeScoring(rawRows, { original: store.originalByNewName.bind(store) });
      setScoringResult(result);
      setScoringConfig(result.config);
      setPhase('app');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [store]);

  const handlePurge = useCallback(async () => {
    await purge();
    resetSubmittedFilterCache();
    setOverview(null);
    setIngestInfo(null);
    setTestCounts(null);
    setSelected(null);
    setOverallRun(EMPTY_OVERALL_RUN);
    setScoringResult(null);
    setScoringConfig(null);
    setPhase('upload');
  }, []);

  const handleSelect = useCallback(async (entry: OverviewEntry) => {
    setSelected(entry);
  }, []);

  const handleBack = useCallback(() => setSelected(null), []);

  // Token-Badge: Health-Check in jeder Phase + alle 5 Minuten.
  // Läuft auch ohne Proxy-Konfiguration — dann zeigt das Badge "nicht konfiguriert".
  const [healthTick, setHealthTick] = useState(0);
  useEffect(() => {
    if (!isLlmEnabled()) {
      setTokenState('not_configured');
      return;
    }
    let cancelled = false;
    const run = async () => {
      try {
        const r = await checkLlmHealth();
        if (cancelled) return;
        setTokenState(r.state);
        setTokenInfo({ model: r.model, checkedAt: r.checkedAt, detail: r.detail ?? '' });
      } catch {
        if (!cancelled) setTokenState('unreachable');
      }
    };
    run();
    const id = window.setInterval(run, 300_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [healthTick]);

  const refreshHealth = useCallback(() => setHealthTick((t) => t + 1), []);

  // Nach Abschluss der KI-Jury-Auswertung: Modul 3 aus dem KI-Innovationsscore
  // befüllen und das regelbasierte Scoring (Gesamtindex/Ranking) automatisch
  // neu berechnen. Vor dem KI-Lauf bleibt M3 leer (implizite Gewichts-
  // Umverteilung über M1+M2). Läuft auch bei Config-Änderungen.
  const overallResult = overallRun.result;
  useEffect(() => {
    if (!scoringConfig) return;
    const llmScores = new Map<string, number>();
    for (const c of overallResult?.all_cases ?? []) {
      if (c.innovation_score != null) llmScores.set(c.case_key, c.innovation_score);
    }
    let cancelled = false;
    void (async () => {
      const rawRows = (await query('SELECT * FROM responses ORDER BY rowid')) as Record<string, string>[];
      if (cancelled) return;
      const result = computeScoring(rawRows, { original: store.originalByNewName.bind(store) }, scoringConfig, llmScores.size > 0 ? llmScores : undefined);
      if (!cancelled) setScoringResult(result);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overallResult, scoringConfig, store]);

  const tokenBadgeClass =
    tokenState === 'ok' ? 'llm-token-badge--ok'
    : tokenState === 'checking' || tokenState === 'not_configured' ? ''
    : 'llm-token-badge--error';
  const tokenDotClass =
    tokenState === 'ok' ? 'badge-dot--ok'
    : tokenState === 'checking' || tokenState === 'not_configured' ? 'badge-dot--checking'
    : 'badge-dot--error';
  const tokenLabel =
    tokenState === 'checking' ? 'API-Key: wird geprüft …'
    : tokenState === 'not_configured' ? 'API-Key: nicht konfiguriert'
    : tokenState === 'ok' ? `API-Key gültig · ${tokenInfo.model}`
    : tokenState === 'invalid' ? 'API-Key: ungültig'
    : 'API-Key: nicht prüfbar';
  const tokenTitle =
    tokenState === 'checking' ? 'API-Key wird geprüft …'
    : tokenState === 'not_configured'
      ? 'Es ist kein KI-Proxy konfiguriert. KI-Funktionen sind deaktiviert.'
    : tokenState === 'ok'
      ? `API-Key gültig.\nAnbieter: Fraunhofer (FhGenie)\nModell: ${tokenInfo.model}\nGeprüft: ${tokenInfo.checkedAt}`
      : tokenState === 'invalid'
        ? `${API_KEY_INVALID_MESSAGE}\n\nGeprüft: ${tokenInfo.checkedAt}`
        : `Health-Check fehlgeschlagen: ${tokenInfo.detail || 'unbekannter Fehler'}`;

  if (phase === 'login') {
    return (
      <LoginScreen onSubmit={handleLogin} busy={busy} error={error} />
    );
  }

  if (phase === 'upload') {
    return (
      <UploadScreen onFiles={handleFiles} busy={busy} error={error} />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-brand">
          <img src="top100-logo-light.svg" alt="TOP 100" className="logo logo-top100" />
          <div className="topbar-title">
            <h1>TOP 100 – Partner-Auswertung</h1>
          </div>
          <img src="iao-light.svg" alt="Fraunhofer IAO" className="logo logo-iao" />
        </div>
        <div className="topbar-actions">
          <span className="badge ram">RAM-only</span>
          {isLlmEnabled() && <span className="badge llm">KI-Auswertung verfügbar</span>}
          <button
            type="button"
            className={`badge llm-token-badge llm-token-badge--button ${tokenBadgeClass}`}
            title={tokenTitle}
            onClick={() => setAdminOpen(true)}
          >
            <span className={`badge-dot ${tokenDotClass}`} aria-hidden="true" />
            {tokenLabel}
          </button>
          <button className="btn danger" onClick={handlePurge}>
            Daten löschen
          </button>
        </div>
      </header>
      {error && <div className="error">{error}</div>}
      {ingestInfo && (
        <div className="ingest-info">
          {(testCounts?.submitted ?? ingestInfo.submittedRows) - (testCounts?.testSubmitted ?? 0)} auswertbare
          Antworten ({ingestInfo.submittedRows} abgeschickt, davon {testCounts?.testSubmitted ?? 0} Test-Datensätze
          ausgeschlossen) · {ingestInfo.rows} geladene Datensätze ·{' '}
          {ingestInfo.columns.length} Spalten ·{' '}
          {ingestInfo.matched} zugeordnet
          {ingestInfo.unmatchedColumns.length > 0 && (
            <span title={ingestInfo.unmatchedColumns.join('\n')}>
              {' '}· {ingestInfo.unmatchedColumns.length} nicht zugeordnet
            </span>
          )}
          {ingestInfo.files.length > 1 && (
            <span className="ingest-files">
              {' '}· Dateien: {ingestInfo.files.map((f) =>
                `${f.fileName} (${f.rows} Zeilen, ${f.matched}/${f.columns} zugeordnet)`
              ).join(' | ')}
            </span>
          )}
        </div>
      )}
      <nav className="tabs">
        <button className={view === 'scoring' ? 'tab active' : 'tab'} onClick={() => { setView('scoring'); setSelected(null); }}>Bewertung</button>
        <button className={view === 'overall' ? 'tab active' : 'tab'} onClick={() => { setView('overall'); setSelected(null); }}>Gesamtergebnis</button>
        <button className={view === 'overview' ? 'tab active' : 'tab'} onClick={() => { setView('overview'); setSelected(null); }}>Übersicht</button>
        <button className={view === 'timeseries' ? 'tab active' : 'tab'} onClick={() => { setView('timeseries'); setSelected(null); }}>Zeitreihe</button>
        <button className={view === 'data' ? 'tab active' : 'tab'} onClick={() => { setView('data'); setSelected(null); }}>Datenreiter</button>
        <button className={view === 'plausibility' ? 'tab active' : 'tab'} onClick={() => { setView('plausibility'); setSelected(null); }}>Wirkung der Innovation</button>
        <button className={view === 'zukunft' ? 'tab active' : 'tab'} onClick={() => { setView('zukunft'); setSelected(null); }}>Zukunftsagenda</button>
      </nav>
      {view === 'overview' && !selected && overview && (
        <OverviewTable
          entries={overview}
          onSelect={handleSelect}
          meta={{
            nMax: overview[0]?.n_max ?? 0,
            submitted: testCounts?.submitted ?? ingestInfo?.submittedRows ?? 0,
            testSubmitted: testCounts?.testSubmitted ?? 0,
            loaded: ingestInfo?.rows ?? 0,
          }}
        />
      )}
      {view === 'overview' && selected && (
        <DetailView entry={selected} onBack={handleBack} />
      )}
      {view === 'timeseries' && <TimeseriesView columns={ingestInfo?.columns ?? []} store={store} />}
      {view === 'data' && <DataBrowserView columns={ingestInfo?.columns ?? []} store={store} />}
      {view === 'plausibility' && <PlausibilityView store={store} overallResult={overallRun.result} />}
      {view === 'zukunft' && <ZukunftView store={store} overallResult={overallRun.result} />}
      {view === 'overall' && <GesamtView store={store} run={overallRun} setRun={setOverallRun} scoringResult={scoringResult} />}
      {view === 'scoring' && scoringResult && scoringConfig && (
        <ScoringView
          result={scoringResult}
          config={scoringConfig}
          onConfigChange={(next) => {
            // Neuberechnung übernimmt der useEffect oben (berücksichtigt auch
            // vorhandene KI-Innovationsscores für Modul 3).
            setScoringConfig(next);
          }}
        />
      )}
      {adminOpen && (
        <AdminKeyDialog
          onClose={() => setAdminOpen(false)}
          onSaved={() => { setAdminOpen(false); refreshHealth(); }}
        />
      )}
    </div>
  );
}

function AdminKeyDialog({ onClose, onSaved }: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [adminCode, setAdminCode] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminCode || !apiKey) return;
    setBusy(true);
    setError('');
    const r = await setLlmApiKey(adminCode, apiKey);
    setBusy(false);
    if (r.ok) {
      onSaved();
    } else {
      setError(r.error);
    }
  };

  return (
    <div className="admin-overlay" onClick={onClose}>
      <div className="admin-card" onClick={(e) => e.stopPropagation()}>
        <h2>API-Key verwalten</h2>
        <p className="notice small">
          Hier kann ausschließlich der Betreiber den Fraunhofer-API-Key
          für die KI-Auswertung hinterlegen. Der Key wird nur an den
          zentralen Proxy übertragen und niemals im Browser gespeichert.
        </p>
        <form onSubmit={submit}>
          <label className="admin-label">
            Admin-Code
            <input
              type="password"
              value={adminCode}
              onChange={(e) => setAdminCode(e.target.value)}
              placeholder="Admin-Code"
              autoFocus
              autoComplete="off"
            />
          </label>
          <label className="admin-label">
            Fraunhofer-API-Key
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="API-Key"
              autoComplete="off"
            />
          </label>
          <div className="admin-actions">
            <button type="button" className="btn secondary" onClick={onClose} disabled={busy}>
              Abbrechen
            </button>
            <button type="submit" className="btn primary" disabled={busy || !adminCode || !apiKey}>
              {busy ? 'Speichern…' : 'Key setzen'}
            </button>
          </div>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}

function LoginScreen({ onSubmit, busy, error }: {
  onSubmit: (code: string) => void;
  busy: boolean;
  error: string;
}) {
  const [code, setCode] = useState('');
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-logos">
          <img src="top100-logo-dark.svg" alt="TOP 100" className="logo logo-top100" />
          <img src="iao-dark.svg" alt="Fraunhofer IAO" className="logo logo-iao" />
        </div>
        <h1>TOP 100 – Partner-Auswertung</h1>
        <p className="notice">
          Diese Auswertungsplattform speichert keine Unternehmensdaten.
          Alle Berechnungen laufen ausschließlich lokal in Ihrem Browser
          (RAM-only). Laden Sie den LimeSurvey-Datensatz selbst hoch —
          ohne Datensatz und Zugangscode ist die Plattform nicht nutzbar.
        </p>
        <p className="notice small">
          Hinweis: Die Nutzung der Plattform kann durch den Betreiber
          protokolliert werden (Zugriffszeiten, IP-Adresse).
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(code);
          }}
        >
          <input
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Zugangscode"
            autoFocus
            autoComplete="off"
          />
          <button type="submit" disabled={busy || code.length === 0}>
            {busy ? 'Prüfen…' : 'Entsperren'}
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}

function UploadScreen({ onFiles, busy, error }: {
  onFiles: (files: File[]) => void;
  busy: boolean;
  error: string;
}) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="upload-wrap">
      <div className="upload-head">
        <img src="top100-logo-light.svg" alt="TOP 100" className="logo logo-top100" />
        <img src="iao-light.svg" alt="Fraunhofer IAO" className="logo logo-iao" />
      </div>
      <div
        className={`dropzone ${drag ? 'drag' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const files = Array.from(e.dataTransfer.files).filter((f) => f.name.toLowerCase().endsWith('.csv'));
          if (files.length > 0) onFiles(files);
        }}
        onClick={() => inputRef.current?.click()}
      >
        <p>LimeSurvey-Datensätze hier ablegen</p>
        <p className="small">
          Eine oder mehrere CSV-Dateien (Komma- oder Semikolon-getrennt) — z.&nbsp;B.
          alter und neuer Fragebogen gemeinsam. Beide Formate werden automatisch
          zusammengeführt (Spalten-Vereinigung, fehlende Spalten bleiben leer).
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length > 0) onFiles(files);
            e.target.value = '';
          }}
        />
      </div>
      {busy && <p className="busy">Wird geladen…</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
