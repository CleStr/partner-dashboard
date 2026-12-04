/**
 * Ansicht F — Konfiguration (§9F, §13).
 *
 * Alle Parameter mit Status (beschlossen / Arbeitsvorschlag / umgesetzt / offen),
 * versionierte Änderungen via applyConfigChange, offene Entscheidungen
 * ausdrücklich als „noch festzulegen" gekennzeichnet (nie als beschlossen).
 */

import { useMemo, useState } from 'react';
import type { ScoringConfig } from '../../scoring/config';
import {
  WEIGHT_MODELS,
  M2_INDICATORS,
  ROBUSTNESS,
  MINIMUM_REQUIREMENTS,
  KANN_FELD,
  applyConfigChange,
} from '../../scoring/config';
import { GESTALTUNGSFELDER, M1_ITEMS } from '../../scoring/items';
import type { ScoringResult } from '../../scoring/model';
import { buildLogbook, downloadLogbook } from '../../scoring/logbook';
import { fmtPct1, paramStatusLabel } from './format';

interface Props {
  config: ScoringConfig;
  onConfigChange: (next: ScoringConfig) => void;
  scoringResult?: ScoringResult | null;
}

const STATUS_CLASS: Record<string, string> = {
  beschlossen: 'sc-status sc-status--ok',
  arbeitsvorschlag: 'sc-status sc-status--warn',
  umgesetzt: 'sc-status sc-status--ok',
  offen: 'sc-status sc-status--err',
};

export default function ConfigView({ config, onConfigChange, scoringResult = null }: Props) {
  const [reason, setReason] = useState('');
  const [pendingModel, setPendingModel] = useState(config.activeWeightModel);
  const [logbookBusy, setLogbookBusy] = useState(false);

  const handleLogbook = () => {
    setLogbookBusy(true);
    try {
      const logbook = buildLogbook(config, scoringResult ?? null);
      downloadLogbook(logbook);
    } finally {
      setLogbookBusy(false);
    }
  };

  const changeLog = useMemo(() => {
    return [...config.changes].map((ch, i) => ({ ...ch, version: i + 2 })).reverse();
  }, [config.changes]);

  const applyModelChange = () => {
    if (pendingModel === config.activeWeightModel) return;
    if (!reason.trim()) {
      alert('Bitte eine Begründung angeben — jede Änderung wird protokolliert (§13).');
      return;
    }
    const next = applyConfigChange(config, {
      user: 'Plattform-Betreiber (lokal)',
      parameter: 'activeWeightModel',
      oldValue: config.activeWeightModel,
      newValue: pendingModel,
      reason: reason.trim(),
    }, {
      activeWeightModel: pendingModel,
    });
    onConfigChange(next);
    setReason('');
  };

  return (
    <div className="sc-view">
      <div className="card">
        <div className="card-kicker">Konfiguration</div>
        <div className="card-header">Konfiguration — Version {config.version}</div>
        <div className="card-desc">
          Jede Änderung wird versioniert protokolliert (Parameter, alter Wert, neuer Wert,
          Begründung, Zeitstempel). Noch nicht getroffene Entscheidungen sind ausdrücklich
          als „noch festzulegen" gekennzeichnet und werden nicht als beschlossen dargestellt.
        </div>
      </div>

      {/* Aktives Gesamtmodell */}
      <div className="card">
        <div className="card-kicker">Konfiguration</div>
        <div className="card-header">Aktives Gesamtmodell</div>
        <table className="sc-table">
          <thead>
            <tr><th>Modell</th><th className="num">M1</th><th className="num">M2</th><th className="num">M3</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {WEIGHT_MODELS.map((m) => (
              <tr key={m.key} className={m.key === config.activeWeightModel ? 'sc-row--active' : ''}>
                <td>{m.label}</td>
                <td className="num">{fmtPct1(m.weights.m1 * 100)}</td>
                <td className="num">{fmtPct1(m.weights.m2 * 100)}</td>
                <td className="num">{fmtPct1(m.weights.m3 * 100)}</td>
                <td><span className={STATUS_CLASS[m.meta.status] ?? ''}>{paramStatusLabel(m.meta.status)}</span></td>
                <td>
                  {m.key !== config.activeWeightModel && (
                    <button className="btn small-btn" onClick={() => setPendingModel(m.key)}>
                      Aktivieren
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {pendingModel !== config.activeWeightModel && (
          <div className="sc-config-apply">
            <input
              type="text"
              placeholder="Begründung für die Modelländerung (Pflicht)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <button className="btn primary" onClick={applyModelChange}>
              Änderung übernehmen (→ Version {config.version + 1})
            </button>
          </div>
        )}
      </div>

      {/* M2-Indikatoren */}
      <div className="card">
        <div className="card-kicker">Konfiguration</div>
        <div className="card-header">M2 · Innovationskennzahlen — Gewichte (Arbeitsvorschlag)</div>
        <table className="sc-table">
          <thead>
            <tr><th>Kennzahl</th><th className="num">Gewicht</th><th>Richtung</th><th>Status</th></tr>
          </thead>
          <tbody>
            {M2_INDICATORS.map((ind) => (
              <tr key={ind.key}>
                <td>{ind.label}</td>
                <td className="num">{fmtPct1(ind.weight * 100)}</td>
                <td className="small">{ind.inverse ? 'invers (niedriger = besser)' : 'direkt (höher = besser)'}</td>
                <td><span className={STATUS_CLASS[ind.meta.status] ?? ''}>{paramStatusLabel(ind.meta.status)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small sc-footnote">
          Fehlende Werte bleiben ausgeschlossen; der Score normalisiert auf die gedeckten Gewichte
          (coveredWeight). Gewichte sind Arbeitsvorschlag — finale Festlegung steht aus; ausgenommen sind als „umgesetzt" entschiedene Parameter (aktuell: Patente 5 %, Entscheidung 1a).
        </p>
      </div>

      {/* Offene Parameter */}
      <div className="card">
        <div className="card-kicker">Konfiguration</div>
        <div className="card-header">Offene Entscheidungen</div>
        <table className="sc-table">
          <thead>
            <tr><th>Parameter</th><th>Aktueller Wert</th><th>Status</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>Mindestgesamtindex (minimum_total_score)</td>
              <td>{MINIMUM_REQUIREMENTS.minimumTotalScore === null ? '–' : fmtPct1(MINIMUM_REQUIREMENTS.minimumTotalScore * 100)}</td>
              <td><span className={STATUS_CLASS[MINIMUM_REQUIREMENTS.minimumScoreMeta.status] ?? ''}>{paramStatusLabel(MINIMUM_REQUIREMENTS.minimumScoreMeta.status)}</span></td>
            </tr>
            <tr>
              <td>Vollständigkeitsgrenze M1</td>
              <td>{fmtPct1(MINIMUM_REQUIREMENTS.completenessThreshold * 100)}</td>
              <td><span className={STATUS_CLASS[MINIMUM_REQUIREMENTS.completenessMeta.status] ?? ''}>{paramStatusLabel(MINIMUM_REQUIREMENTS.completenessMeta.status)}</span></td>
            </tr>
            <tr>
              <td>Kann-Feld Cut-off (bonusCutoff)</td>
              <td>{KANN_FELD.bonusCutoff === null ? '–' : fmtPct1(KANN_FELD.bonusCutoff * 100)}</td>
              <td><span className={STATUS_CLASS[KANN_FELD.meta.status] ?? ''}>{paramStatusLabel(KANN_FELD.meta.status)}</span></td>
            </tr>
            <tr>
              <td>M3-Rubrik (KI-Innovationsscore)</td>
              <td>KI-Jury „Wirkung der Innovation": Score 1–5 ×20 → 0–100</td>
              <td><span className={STATUS_CLASS['umgesetzt']}>umgesetzt</span></td>
            </tr>
            <tr>
              <td>Robustheitsschwellen</td>
              <td>robust ≤ {ROBUSTNESS.robustMaxPlaces} Plätze · beobachten ≤ {ROBUSTNESS.watchMaxPlaces} Plätze</td>
              <td><span className={STATUS_CLASS[ROBUSTNESS.meta.status] ?? ''}>{paramStatusLabel(ROBUSTNESS.meta.status)}</span></td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Struktur-Übersicht */}
      <div className="card">
        <div className="card-kicker">Konfiguration</div>
        <div className="card-header">Struktur (fix)</div>
        <table className="sc-table">
          <tbody>
            <tr>
              <td className="small">M1-Items</td>
              <td>{M1_ITEMS.length} Items in {GESTALTUNGSFELDER.length} Gestaltungsfeldern (GF-Größen: {GESTALTUNGSFELDER.map((g) => `${g.label} ${M1_ITEMS.filter((i) => i.gf === g.key).length}`).join(', ')})</td>
            </tr>
            <tr>
              <td className="small">M1-A</td>
              <td>Ø der 8 GF-Mittelwerte (n. r. herausgerechnet, Nenner = gültige Items)</td>
            </tr>
            <tr>
              <td className="small">M1-B</td>
              <td>Ø aller gültigen Items</td>
            </tr>
            <tr>
              <td className="small">M2</td>
              <td>Perzentilränge je Größenklasse (Midrank-Ties), gewichtet, coveredWeight-Normalisierung</td>
            </tr>
            <tr>
              <td className="small">M3</td>
              <td>KI-Innovationsscore (LLM-Jury, ×20 → 0–100); leer vor KI-Auswertung</td>
            </tr>
            <tr>
              <td className="small">Rangbildung</td>
              <td>Nur innerhalb der Größenklasse (A ≤ 50 · B 51–200 · C ≥ 201)</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Algorithmus-Logbuch */}
      <div className="card">
        <div className="card-kicker">Konfiguration</div>
        <div className="card-header">Algorithmus-Logbuch</div>
        <p className="small card-desc">
          Erzeugt eine vollständige, druckbare Dokumentation der Score-Berechnung:
          welche Variablen in Modul 1, 2 und 3 eingehen, wie sie rekodiert und
          aggregiert werden, welche Variablen nicht verwendet wurden, welche
          Regelungen (Anker-Regel, Perzentilränge, Robustheit, Plausibilität)
          gelten und welche Parameter noch offen sind — inklusive
          Änderungsprotokoll. Zum Prüfen für Kolleginnen und Kollegen.
        </p>
        <button className="btn primary" onClick={handleLogbook} disabled={logbookBusy}>
          {logbookBusy ? 'Logbuch wird erzeugt …' : 'Algorithmus-Logbuch erstellen (HTML)'}
        </button>
      </div>

      {/* Änderungsprotokoll */}
      <div className="card">
        <div className="card-kicker">Konfiguration</div>
        <div className="card-header">Änderungsprotokoll ({changeLog.length})</div>
        {changeLog.length === 0 ? (
          <p className="small">Noch keine Änderungen protokolliert.</p>
        ) : (
          <table className="sc-table">
            <thead>
              <tr><th>Version</th><th>Zeit</th><th>Parameter</th><th>Alt → Neu</th><th>Begründung</th></tr>
            </thead>
            <tbody>
              {changeLog.map((ch, i) => (
                <tr key={i}>
                  <td className="mono">{ch.version}</td>
                  <td className="small">{new Date(ch.timestamp).toLocaleString('de-DE')}</td>
                  <td className="mono">{ch.parameter}</td>
                  <td className="small">{String(ch.oldValue)} → {String(ch.newValue)}</td>
                  <td className="small">{ch.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
