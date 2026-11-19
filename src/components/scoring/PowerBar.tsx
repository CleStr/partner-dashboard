/**
 * Innovation Power Bar (§10).
 *
 * Horizontale Balken 0–100 mit drei Markern: Ihr Wert, TOP-100-Ø, TOP-10-Ø.
 * Fehlende Werte werden als leere Spur mit „–" dargestellt, nie als 0.
 */

import { fmtPct } from './format';

export interface PowerBarProps {
  /** Wert der Firma (0–100) oder null */
  value: number | null;
  /** Ø aller bewerteten Firmen der Größenklasse */
  benchmark100?: number | null;
  /** Ø der 10 besten Firmen der Größenklasse */
  benchmark10?: number | null;
  /** Beschriftung links (z. B. „Ihr Wert") */
  label?: string;
  /** Kompakte Variante ohne Legende */
  compact?: boolean;
}

export default function PowerBar({
  value,
  benchmark100 = null,
  benchmark10 = null,
  label,
  compact = false,
}: PowerBarProps) {
  const hasValue = value !== null && value !== undefined && !Number.isNaN(value);
  const pct = hasValue ? Math.max(0, Math.min(100, value as number)) : 0;

  return (
    <div className={`powerbar ${compact ? 'powerbar--compact' : ''}`}>
      {!compact && (
        <div className="powerbar-head">
          <span className="powerbar-label">{label ?? 'Ihr Wert'}</span>
          <span className={`powerbar-value ${hasValue ? '' : 'powerbar-value--empty'}`}>
            {hasValue ? fmtPct(value) : '–'}
          </span>
        </div>
      )}
      <div className="powerbar-track" role="meter"
        aria-valuenow={hasValue ? Math.round(pct) : undefined}
        aria-valuemin={0} aria-valuemax={100}
        aria-label={label ?? 'Wert'}>
        {hasValue && (
          <div className="powerbar-fill" style={{ width: `${pct}%` }} />
        )}
        {benchmark100 !== null && !Number.isNaN(benchmark100) && (
          <div className="powerbar-marker powerbar-marker--100"
            style={{ left: `${Math.max(0, Math.min(100, benchmark100))}%` }}
            title={`TOP 100: ${fmtPct(benchmark100)}`} />
        )}
        {benchmark10 !== null && !Number.isNaN(benchmark10) && (
          <div className="powerbar-marker powerbar-marker--10"
            style={{ left: `${Math.max(0, Math.min(100, benchmark10))}%` }}
            title={`TOP 10: ${fmtPct(benchmark10)}`} />
        )}
      </div>
      {!compact && (benchmark100 !== null || benchmark10 !== null) && (
        <div className="powerbar-legend small">
          <span><span className="powerbar-marker powerbar-marker--100 powerbar-marker--inline" /> TOP 100: {fmtPct(benchmark100)}</span>
          <span><span className="powerbar-marker powerbar-marker--10 powerbar-marker--inline" /> TOP 10: {fmtPct(benchmark10)}</span>
        </div>
      )}
    </div>
  );
}
