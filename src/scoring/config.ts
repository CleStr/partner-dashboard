/**
 * Bewertungs-Konfiguration (§3, §5, §9F).
 *
 * Grundsatz der Spezifikation: Keine offene fachliche Entscheidung wird als
 * beschlossen ausgegeben. Jeder Parameter trägt daher einen Status:
 *  - 'beschlossen'  : fachlich verbindlich (nur Größenklassen, Rekodierung)
 *  - 'arbeitsvorschlag' : aktueller Arbeitsvorschlag, noch nicht final
 *  - 'offen'        : noch festzulegen — UI zeigt „noch festzulegen"
 */

// ---------------------------------------------------------------------------
// Status-Typ und Kennzeichnung
// ---------------------------------------------------------------------------

export type ParamStatus = 'beschlossen' | 'arbeitsvorschlag' | 'umgesetzt' | 'offen';

export interface ParamMeta {
  status: ParamStatus;
  note: string;
}

// ---------------------------------------------------------------------------
// Gesamtmodell-Gewichte (§3)
// ---------------------------------------------------------------------------

export interface ModuleWeights {
  m1: number;
  m2: number;
  m3: number;
}

export interface WeightModel {
  key: string;
  label: string;
  weights: ModuleWeights;
  meta: ParamMeta;
}

/** Primärmodell 70/20/10 + Sensitivitätsmodelle S1/S2 (§3). */
export const WEIGHT_MODELS: WeightModel[] = [
  {
    key: 'primary',
    label: 'Primärmodell 70/20/10',
    weights: { m1: 0.7, m2: 0.2, m3: 0.1 },
    meta: {
      status: 'arbeitsvorschlag',
      note: 'Ausgangsgewichtung 70/20/10 ist das primäre Modell, aber nicht irreversibel.',
    },
  },
  {
    key: 'S1',
    label: 'Sensitivitätsmodell S1 65/25/10',
    weights: { m1: 0.65, m2: 0.25, m3: 0.1 },
    meta: {
      status: 'arbeitsvorschlag',
      note: 'Sensitivitätsmodell S1 gemäß Spezifikation §3.',
    },
  },
  {
    key: 'S2',
    label: 'Sensitivitätsmodell S2 60/25/15',
    weights: { m1: 0.6, m2: 0.25, m3: 0.15 },
    meta: {
      status: 'arbeitsvorschlag',
      note: 'Sensitivitätsmodell S2 gemäß Spezifikation §3.',
    },
  },
];

// ---------------------------------------------------------------------------
// Modul-2-Gewichte (§5, „aktueller Arbeitsvorschlag")
// ---------------------------------------------------------------------------

export interface M2IndicatorConfig {
  /** new_name im Variablen-Mapping bzw. Spezial-Schlüssel */
  key: string;
  label: string;
  weight: number;
  /** true = niedriger Rohwert ist besser (unveränderte Produkte) */
  inverse: boolean;
  meta: ParamMeta;
}

export const M2_INDICATORS: M2IndicatorConfig[] = [
  { key: 'WIR_01', label: 'Umsatzanteil Marktneuheiten', weight: 0.22, inverse: false, meta: { status: 'arbeitsvorschlag', note: 'Arbeitsvorschlag §5' } },
  { key: 'WIR_02', label: 'EBIT-Anteil Marktneuheiten', weight: 0.18, inverse: false, meta: { status: 'arbeitsvorschlag', note: 'Arbeitsvorschlag §5' } },
  { key: 'WIR_03', label: 'Umsatzanteil innovative Verbesserungen', weight: 0.15, inverse: false, meta: { status: 'arbeitsvorschlag', note: 'Arbeitsvorschlag §5' } },
  { key: 'WIR_04', label: 'EBIT-Anteil innovative Verbesserungen', weight: 0.12, inverse: false, meta: { status: 'arbeitsvorschlag', note: 'Arbeitsvorschlag §5' } },
  { key: 'WIR_05', label: 'Umsatzanteil Sortimentsneuheiten', weight: 0.1, inverse: false, meta: { status: 'arbeitsvorschlag', note: 'Arbeitsvorschlag §5' } },
  { key: 'WIR_06', label: 'EBIT-Anteil Sortimentsneuheiten', weight: 0.08, inverse: false, meta: { status: 'arbeitsvorschlag', note: 'Arbeitsvorschlag §5' } },
  { key: 'WIR_07', label: 'Umsatzanteil unveränderte Produkte', weight: 0.05, inverse: true, meta: { status: 'arbeitsvorschlag', note: 'inverse Bewertung' } },
  { key: 'WIR_08', label: 'EBIT-Anteil unveränderte Produkte', weight: 0.05, inverse: true, meta: { status: 'arbeitsvorschlag', note: 'inverse Bewertung' } },
  { key: 'PATENTE', label: 'Patente (Ø 2023–2025)', weight: 0.05, inverse: false, meta: { status: 'umgesetzt', note: 'Entscheidung 1a (Anne, 2026-12-02): Patente bleiben bei 5 %; Aussagekraft branchenabhängig; Aggregation Ø 2023–2025' } },
];

// ---------------------------------------------------------------------------
// Robustheitsschwellen (§3)
// ---------------------------------------------------------------------------

export interface RobustnessThresholds {
  robustMaxPlaces: number;
  watchMaxPlaces: number;
  meta: ParamMeta;
}

export const ROBUSTNESS: RobustnessThresholds = {
  robustMaxPlaces: 2,
  watchMaxPlaces: 5,
  meta: {
    status: 'arbeitsvorschlag',
    note: 'Technische Arbeitsannahmen, keine fachlich beschlossenen Grenzwerte: robust ≤ 2 Plätze, beobachten 3–5, sensitiv > 5.',
  },
};

// ---------------------------------------------------------------------------
// Mindestanforderungen (§2)
// ---------------------------------------------------------------------------

export interface MinimumRequirements {
  /** null = „noch festzulegen" (§2: keinen erfundenen Default setzen) */
  minimumTotalScore: number | null;
  /** Anteil gültiger M1-Items, ab dem der Fragebogen als hinreichend
   *  vollständig gilt (Mindestanforderung B). */
  completenessThreshold: number;
  completenessMeta: ParamMeta;
  minimumScoreMeta: ParamMeta;
}

export const MINIMUM_REQUIREMENTS: MinimumRequirements = {
  minimumTotalScore: null,
  completenessThreshold: 1.0,
  completenessMeta: {
    status: 'arbeitsvorschlag',
    note: 'Startwert: alle 66 M1-Items müssen gültig sein. Fachlich noch nicht final entschieden.',
  },
  minimumScoreMeta: {
    status: 'offen',
    note: 'minimum_total_score ist noch festzulegen. Kein erfundener Default.',
  },
};

// ---------------------------------------------------------------------------
// Kann-Feld-Bonus (§5)
// ---------------------------------------------------------------------------

export interface KannFeldConfig {
  /** Cut-off für „substanzieller Zusatzbefund" — null = noch festzulegen */
  bonusCutoff: number | null;
  meta: ParamMeta;
}

export const KANN_FELD: KannFeldConfig = {
  bonusCutoff: null,
  meta: {
    status: 'offen',
    note: 'Cut-off für substanzielle Zusatzbefunde noch nicht entschieden. Im Primärmodell wird kein Bonus addiert.',
  },
};

// ---------------------------------------------------------------------------
// Versionierung (§9F: jede Änderung versioniert mit Zeitstempel, Nutzer, Begründung)
// ---------------------------------------------------------------------------

export interface ConfigChange {
  timestamp: string;
  user: string;
  parameter: string;
  oldValue: string;
  newValue: string;
  reason: string;
}

export interface ScoringConfig {
  version: number;
  activeWeightModel: string;
  minimumTotalScore: number | null;
  completenessThreshold: number;
  robustness: RobustnessThresholds;
  kannFeldCutoff: number | null;
  changes: ConfigChange[];
}

export const DEFAULT_CONFIG: ScoringConfig = {
  version: 1,
  activeWeightModel: 'primary',
  minimumTotalScore: MINIMUM_REQUIREMENTS.minimumTotalScore,
  completenessThreshold: MINIMUM_REQUIREMENTS.completenessThreshold,
  robustness: ROBUSTNESS,
  kannFeldCutoff: KANN_FELD.bonusCutoff,
  changes: [],
};

/** Wendet eine Änderung an und protokolliert sie versioniert (§9F). */
export function applyConfigChange(
  config: ScoringConfig,
  change: Omit<ConfigChange, 'timestamp'>,
  patch: Partial<Pick<ScoringConfig, 'activeWeightModel' | 'minimumTotalScore' | 'completenessThreshold' | 'kannFeldCutoff' | 'robustness'>> & {
    robustness?: Partial<RobustnessThresholds>;
  }
): ScoringConfig {
  const next: ScoringConfig = {
    ...config,
    version: config.version + 1,
    ...patch,
    robustness: patch.robustness
      ? { ...config.robustness, ...patch.robustness }
      : config.robustness,
    changes: [
      ...config.changes,
      { ...change, timestamp: new Date().toISOString() },
    ],
  };
  return next;
}

/** Aktives Gesamtmodell. */
export function activeWeightModel(config: ScoringConfig): WeightModel {
  return WEIGHT_MODELS.find((m) => m.key === config.activeWeightModel) ?? WEIGHT_MODELS[0];
}
