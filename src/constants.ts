/**
 * Bewertungs-Konstanten – 1:1-Port aus app.py (Schlüsselwort-Listen,
 * Skalen, Scores, Größenklassen).
 *
 * Alle Keywords sind kleingeschrieben und werden per Substring-Match
 * gegen den kleingeschriebenen Text geprüft (siehe checkKeywords()).
 */

// STR_21 Skalen-Werte (kleingeschrieben) → Level 1-5
export const STR21_ORDER: Record<string, number> = {
  'erste wirkung in einem engen oder internen rahmen erkennbar': 1,
  'erkennbare wirkung in einem einzelnen, klar abgegrenzten einsatzbereich': 2,
  'klare wirkung in einem relevanten geschäfts- oder organisationsbereich': 3,
  'starke wirkung über mehrere bereiche, kundengruppen oder prozesse hinweg': 4,
  'sehr starke wirkung mit unternehmensweit oder strategisch hoher bedeutung': 5,
};

// Variablen, die in der erweiterten Prüfung NICHT berücksichtigt werden
// (administrative Felder, Adressen, Datenschutzhinweise, IDs etc.)
export const EXCLUDED_EXT_VARS = new Set<string>([
  'ABS_01', 'BEA_01', 'BEA_02', 'PRA_04',
  'SYS_01', 'SYS_02', 'SYS_03',
  'UNN_01', // Unternehmen (bereits separat angezeigt)
  // Adressfelder (Standorte)
  'UNN_21_S1ORT', 'UNN_24_S2ORT', 'UNN_25_S2BL',
  'UNN_27_S3ORT', 'UNN_28_S3BL', 'UNN_31_S4BL',
  'UNN_34_S5BL', 'UNN_37_S6BL', 'UNN_38_S7PLZ',
  'UNN_39_S7ORT', 'UNN_40_S7BL', 'UNN_42_S8ORT',
  'UNN_43_S8BL', 'UNN_44_S9PLZ', 'UNN_45_S9ORT',
  'UNN_46_S9BL', 'UNN_47_S10PLZ', 'UNN_48_S10ORT',
  'UNN_49_S10BL',
]);

// Wirkungsbreite: je höher die Stufe, desto breiter der Wirkungsradius
export const SCOPE_KEYWORDS: Record<number, string[]> = {
  5: [
    'unternehmensweit', 'strategisch', 'gesamtunternehm', 'gesamte',
    'gesamtes', 'komplette', 'aller', 'transformation', 'strategisch unabhängig',
    'gesamt', 'unternehmen als ganz', 'durchgängig',
  ],
  4: [
    'mehrere bereiche', 'kundengruppen', 'prozesse', 'abteilungsübergreifend',
    'bereichsübergreifend', 'verschiedene bereiche', 'alle kunden',
    'alle bereiche', 'diverse bereiche', 'firmenweit',
  ],
  3: [
    'geschäftsbereich', 'organisationsbereich', 'produktionsbereich',
    'relevanten bereich', 'abteilung', 'geschäftsfeld', 'sparte',
  ],
  2: [
    'einzelnen', 'engen', 'intern', 'einsatzbereich',
    'einzelner', 'begrenzten', 'spezifischen anwendung',
  ],
  1: [
    'erste wirkung', 'pilot', 'versuch', 'testphase', 'erstmalig',
    'in ansätzen', 'im ansatz',
  ],
};

// Konkrete Wirkungsbelege (Geschäftskennzahlen / messbare Effekte)
export const IMPACT_KEYWORDS: string[] = [
  'umsatz', 'ertrag', 'gewinn', 'kosten', 'effizienz', 'einsparung',
  'wettbewerbsvorteil', 'produktivität', 'durchlaufzeit', 'stillstandszeit',
  'rüstzeit', 'ausschuss', 'qualität', 'kundenzufriedenheit', 'marktanteil',
  'rendite', 'roi', 'marge', 'kapazität', 'output', 'durchsatz',
];

// Umsetzungsbestätigung (Innovation ist bereits real im Einsatz)
export const IMPLEMENTATION_KEYWORDS: string[] = [
  'wurde eingeführt', 'eingeführt', 'implementiert', 'im einsatz',
  'läuft', 'angewendet', 'wirksam', 'erfolgreich', 'etabliert',
  'in produktion', 'im produktiv', 'ausgerollt', 'rollout',
  'eingesetzt', 'nutzen', 'genutzt', 'verwenden', 'verwendet',
];

// Zukunftsorientierung (Abzug, da STR_21 nach *aktueller* Wirkung fragt)
export const FUTURE_KEYWORDS: string[] = [
  'geplant', 'zukünftig', 'künftig', 'wird', 'potenzial', 'zukunft',
  'vision', 'ziel', 'soll', 'vorgesehen', 'angestrebt', 'beabsichtigt',
  'in zukunft', 'in nächster', 'nächste schritt',
];

// Platzhalter / leere Antworten
export const PLACEHOLDER_PATTERNS: string[] = [
  'noch ausfüllen', 'noch offen', 'tbd', 'n/a', 'keine angabe',
  'noch nicht', 'folgt', 'wird nachgereicht',
];

// Menschenlesbare Labels für die STR_21-Levels (1-5)
export const STR21_LEVEL_LABELS: Record<number, string> = {
  1: 'Erste Wirkung (eng/intern)',
  2: 'Einzelner Einsatzbereich',
  3: 'Relevanter Bereich',
  4: 'Mehrere Bereiche',
  5: 'Unternehmensweit/strategisch',
};

// Neuheitsgrad → Score (Default 2.0 bei unbekannter Angabe)
export const NOVELTY_SCORES: Record<string, number> = {
  radikal: 5.0,
  verbessernd: 3.5,
  marginal: 2.0,
  'nicht erkennbar': 1.0,
};

// Zukunftsorientierung → Score (Default 3.0 bei unbekannter Angabe)
export const FUTURE_ORIENT_SCORES: Record<string, number> = {
  keine: 5.0,
  vorhanden: 3.0,
  dominant: 1.0,
};

// Gewichtung des Innovationsscores
export const INNOVATION_WEIGHTS = {
  novelty: 0.4,
  scope: 0.4,
  future: 0.2,
} as const;

// Die sieben TOP100-Zukunftsagenden
export const FUTURE_AGENDAS: Record<number, string> = {
  1: 'Klimaneutralität und Klimaanpassung',
  2: 'Kreislaufwirtschaft und Ressourcensicherung',
  3: 'Gesundheit und Lebensqualität',
  4: 'Zukunftsfähige Arbeit und Fachkräftesicherung',
  5: 'Digitale Souveränität, Sicherheit und verantwortungsvolle KI',
  6: 'Resiliente Versorgung und Infrastrukturen',
  7: 'Teilhabe und gesellschaftlicher Zusammenhalt',
};

// Keywords für die regelbasierte Zuordnung der 7 Zukunftsagenden
export const FUTURE_AGENDA_KEYWORDS: Record<number, string[]> = {
  1: [ // Klimaneutralität und Klimaanpassung
    'klima', 'co2', 'emission', 'treibhaus', 'klimaneutral',
    'dekarbonis', 'klimaanpassung', 'energiewende', 'erneuerbar',
    'photovoltaik', 'solar', 'windenergie', 'wasserkraft',
  ],
  2: [ // Kreislaufwirtschaft und Ressourcensicherung
    'kreislauf', 'recycl', 'wiederverwend', 'ressourc', 'abfall',
    'nachhaltig', 'bioabfall', 'kompost', 'sekundärrohstoff',
    'müllvermeid', 'wiederverwert',
  ],
  3: [ // Gesundheit und Lebensqualität
    'gesundheit', 'patient', 'pflege', 'medizin', 'therapi',
    'diagnos', 'rehabilitation', 'prävention', 'lebensqualität',
    'wohlbefind', 'mental', 'psychisch',
  ],
  4: [ // Zukunftsfähige Arbeit und Fachkräftesicherung
    'fachkraft', 'mitarbeiter', 'qualifizierung', 'weiterbildung',
    'ausbildung', 'upskilling', 'reskilling', 'new work',
    'flexibel arbeiten', 'homeoffice', 'remote arbeit',
    'arbeit 4.0', 'digitalisierung arbeit',
  ],
  5: [ // Digitale Souveränität, Sicherheit und verantwortungsvolle KI
    'digitale souverän', 'datenschutz', 'cybersecurity', 'it-sicherheit',
    'informationssicherheit', 'verantwortungsvolle ki', 'ethische ki',
    'ai ethics', 'digitale autonomie', 'souveränität',
  ],
  6: [ // Resiliente Versorgung und Infrastrukturen
    'resilienz', 'versorgung', 'lieferkette', 'supply chain',
    'infrastruktur', 'kritische infrastruktur', 'logistik',
    'wertschöpfungskette', 'beschaffung', 'sicherheit versorgung',
  ],
  7: [ // Teilhabe und gesellschaftlicher Zusammenhalt
    'teilhabe', 'inklus', 'zusammenhalt', 'diversität',
    'integration', 'barrierefrei', 'zugänglichkeit', 'sozial',
    'gesellschaft', 'partizipation', 'demokratie',
  ],
};

// Menschenlesbare Labels für den Zukunftsagenda-Score (1-5)
export const FUTURE_AGENDA_SCORE_LABELS: Record<number, string> = {
  1: 'Kein Bezug',
  2: 'Marginaler Bezug',
  3: 'Erkennbarer Beitrag',
  4: 'Starker Beitrag',
  5: 'Herausragender Beitrag',
};

// Größenklassen nach Beschäftigtenzahl
export interface SizeClass {
  key: string;
  label: string;
  desc: string;
  min: number;
  max: number;
}

export const SIZE_CLASSES: SizeClass[] = [
  { key: 'klein', label: 'Kleine Unternehmen', desc: 'bis einschließlich 49 Beschäftigte', min: 0, max: 49 },
  { key: 'mittel', label: 'Mittlere Unternehmen', desc: 'bis einschließlich 249 Beschäftigte', min: 50, max: 249 },
  { key: 'gross', label: 'Großunternehmen', desc: 'ab einschließlich 250 Beschäftigte', min: 250, max: 1_000_000_000 },
];

/** Liefert die Liste der gefundenen Schlüsselwörter (case-insensitive, Substring). */
export function checkKeywords(textLower: string, keywords: string[]): string[] {
  return keywords.filter((kw) => textLower.includes(kw));
}

/** Kategorisiert die Textlänge. Liefert [label, score 0-3]. */
export function textLengthCategory(length: number): [string, number] {
  if (length === 0) return ['leer', 0];
  if (length < 30) return ['sehr kurz', 0];
  if (length < 100) return ['kurz', 1];
  if (length < 300) return ['mittel', 2];
  return ['ausführlich', 3];
}

/** Prüft, ob der Text Zahlen/Prozentangaben enthält (Detail-Indikator). */
export function hasNumbers(text: string): boolean {
  return /\d+([.,]\d+)?\s*%|\d{2,}/.test(text);
}
