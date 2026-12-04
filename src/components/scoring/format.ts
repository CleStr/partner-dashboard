/**
 * Anzeige-Helfer (§10: „keine Scheinpräzision").
 *
 * Runden erst bei der Anzeige — alle Berechnungen laufen ungerundet.
 * Prozentwerte: ganzzahlig; Kennzahlen mit Nachkommastellen: max. 1 Stelle.
 */

export function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  return `${Math.round(v)} %`;
}

export function fmtPct1(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  return `${v.toFixed(1).replace('.', ',')} %`;
}

export function fmtNum(v: number | null | undefined, decimals = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  return v.toFixed(decimals).replace('.', ',');
}

export function fmtRank(rank: number | null | undefined, base: number): string {
  if (rank === null || rank === undefined) return '–';
  return `${rank}. / ${base}`;
}

/** Skalen-Label der Power-Bar-Skala (§10, Vorlage „Innovationsbilanz"). */
export function powerScaleLabel(v: number | null | undefined): string {
  if (v === null || v === undefined) return 'nicht bewertbar';
  if (v > 90) return 'außerordentlich';
  if (v > 80) return 'sehr stark';
  if (v >= 60) return 'stark';
  if (v >= 40) return 'moderat';
  if (v >= 20) return 'ausbaufähig';
  return 'gering';
}

/** Status-Label (§9A). */
export function statusLabel(status: string): string {
  switch (status) {
    case 'eligible': return 'bewertbar';
    case 'review_required': return 'Review erforderlich';
    case 'not_eligible': return 'nicht bewertbar';
    case 'data_incomplete': return 'Daten unvollständig';
    default: return status;
  }
}

/** Robustheits-Label (§3). */
export function robustnessLabel(r: string): string {
  switch (r) {
    case 'robust': return 'robust';
    case 'beobachten': return 'beobachten';
    case 'sensitiv': return 'sensitiv';
    case 'nicht_bewertbar': return 'nicht bewertbar';
    default: return r;
  }
}

/** ParamStatus-Label (§13 Punkt 8). */
export function paramStatusLabel(s: string): string {
  switch (s) {
    case 'beschlossen': return 'beschlossen';
    case 'arbeitsvorschlag': return 'Arbeitsvorschlag';
    case 'umgesetzt': return 'umgesetzt';
    case 'offen': return 'noch festzulegen';
    default: return s;
  }
}
