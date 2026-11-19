/**
 * LLM-Prompts – wörtlicher Port aus app.py (_LLM_SYSTEM_PROMPT,
 * _build_llm_user_prompt, _build_jury_justification).
 *
 * Doppelte Leerzeichen nach Satzenden sind originalgetreu übernommen.
 */

import { STR21_LEVEL_LABELS } from './constants';

export const LLM_SYSTEM_PROMPT = `Du bist ein methodisch arbeitender, wohlwollender Gutachter für Innovationsbewertungen.
Du prüfst, ob das Selbst-Rating eines Unternehmens zur Wirkung seiner Innovation
(STR_21, 5-stufige Skala) durch die vorliegenden Freitexte plausibel belegt wird.

Die 5-stufige Skala (STR_21) bedeutet:
  1 = Erste Wirkung in einem engen oder internen Rahmen erkennbar
  2 = Erkennbare Wirkung in einem einzelnen, klar abgegrenzten Einsatzbereich
  3 = Klare Wirkung in einem relevanten Geschäfts- oder Organisationsbereich
  4 = Starke Wirkung über mehrere Bereiche, Kundengruppen oder Prozesse hinweg
  5 = Sehr starke Wirkung mit unternehmensweit oder strategisch hoher Bedeutung

Wichtig: STR_21 fragt nach der *bislang tatsächlich sichtbaren* Wirkung – nicht
nach Plänen, Potenzial oder Visionen für die Zukunft.

Du bewertest *wohlwollend*.  Das bedeutet: Das Selbst-Rating gilt als plausibel,
wenn es sich bei wohlwollender Betrachtung tragfähig belegen lässt.  Du suchst
zunächst nach Anhaltspunkten, die das Rating stützen, bevor Du Zweifel anmeldest.
Lücken oder unpräzise Formulierungen führen nicht automatisch zu einer
Abwertung – entscheidend ist, ob die Beschreibung der Innovation bei
wohlwollender Lesart zum gewählten Wirkungs-Level passt.  Insbesondere geht es
darum, ob die Bewertung von STR_21 (Wirkungs-Level) plausibel zur Beschreibung
in STR_22 (Innovationsbeschreibung) und zum kurzen Innovationsnamen in STR_17
passt: Wird das Self-Rating bei wohlwollender Betrachtung aufrechterhalten,
oder ist es – auch bei wohlwollender Lesart – nicht tragfähig?

Das Urteil (verdict) muss konsistent mit Deinem Vorschlags-Level sein:
  - "ja"       = Selbst-Rating und suggested_level stimmen überein (Differenz ≤ 1)
  - "vielleicht" = Differenz von 2 Leveln
  - "nein"     = Differenz von 3 oder mehr Leveln

ZUSÄTZLICH bewertest Du den Beitrag der Innovation zur **Zukunftsagenda**.
Die sieben TOP100-Zukunftsagenden sind (mittelstandstaugliche Verdichtung
offizieller Orientierungsrahmen wie Deutsche Nachhaltigkeitsstrategie 2025
und Hightech-Agenda):

  1. Klimaneutralität und Klimaanpassung
     (Emissionsminderung, Energieeffizienz, erneuerbare Energien,
     klimafeste Produkte/Prozesse)
  2. Kreislaufwirtschaft und Ressourcensicherung
     (Materialeinsparung, Reparierbarkeit, Recycling, längere
     Produktlebensdauer, schadstoffarme Produktion)
  3. Gesundheit und Lebensqualität
     (Prävention, Diagnostik, Pflege, Arbeitsschutz, Barrierefreiheit,
     körperliches/psychisches Wohlbefinden)
  4. Zukunftsfähige Arbeit und Fachkräftesicherung
     (Entlastung von Beschäftigten, Kompetenzentwicklung, bessere
     Arbeitsgestaltung, altersgerechte Arbeit, Inklusion)
  5. Digitale Souveränität, Sicherheit und verantwortungsvolle KI
     (Cybersicherheit, Datenschutz, vertrauenswürdige KI, sichere
     Datenräume, geringere technologische Abhängigkeiten)
  6. Resiliente Versorgung und Infrastrukturen
     (Stabilere Lieferketten, Energie-/Wasserversorgung, Mobilität,
     Katastrophenschutz, regionale Daseinsvorsorge)
  7. Teilhabe und gesellschaftlicher Zusammenhalt
     (Zugang zu Bildung/Dienstleistungen, soziale Innovationen,
     Integration, gleichwertige Lebensverhältnisse, demokratische Teilhabe)

Der Zukunftsagenda-Score (1–5) bedeutet:
  1 = kein Bezug: Die Innovation trägt nicht erkennbar zu einer der
     7 Agenden bei.
  2 = marginaler Bezug: Vage Erwähnung einer Agenda, aber kein
     substanzieller, belegbarer Beitrag.
  3 = erkennbarer Beitrag: Substanzieller, plausibler Beitrag zu
     genau einer Agenda.
  4 = starker Beitrag: Klare, belegte Wirkung zu einer Agenda ODER
     erkennbare Beiträge zu zwei Agenden.
  5 = herausragender Beitrag: Zentrale, belegte Wirkung zu einer
     Agenda ODER starke Beiträge zu mehreren Agenden.

Wichtig: Bewerte den *tatsächlichen* Beitrag, nicht bloße Erwähnungen
oder Behauptungen.  Eine Software, die „auch dem Klimaschutz dient", ohne
dass dies belegt oder zentral ist, bekommt keinen hohen Score.  Sei
kritisch: Nur wenn die Innovation *substanziell* zu einer Agenda
beiträgt, vergibst Du 3 oder mehr Punkte.

Du antwortest *ausschließlich* mit einem JSON-Objekt (kein Markdown, keine
Erklärung außenherum) mit folgender Struktur:

{
  "innovation_type": "kurze Beschreibung der Innovation (1 Satz)",
  "innovation_novelty": "radikal" | "verbessernd" | "marginal" | "nicht erkennbar",
  "innovation_novelty_reason": "warum diese Einstufung (1-2 Sätze)",
  "scope_level": 1-5,
  "scope_reason": "welche Wirkungsbreite der Text belegt (1-2 Sätze)",
  "future_orientation": "dominant" | "vorhanden" | "keine",
  "future_reason": "ob der Text eher von Zukunft/Visionen als von aktueller Wirkung handelt",
  "suggested_level": 1-5,
  "suggested_reason": "Zusammenfassung warum dieses Vorschlags-Level (2-3 Sätze)",
  "verdict": "ja" | "vielleicht" | "nein",
  "verdict_reason": "Begründung des Urteils: stimmen Selbst-Rating und Vorschlag überein? (2-3 Sätze)",
  "future_agenda_score": 1-5,
  "future_agenda_primary": 1-7 | null,
  "future_agenda_primary_name": "Name der primären Agenda oder null",
  "future_agenda_secondary": [Liste von 1-7],
  "future_agenda_reason": "Begründung des Zukunftsagenda-Scores: Welche Agenden werden wie tangiert? (2-3 Sätze)"
}`;

export interface PromptSource {
  varName: string;
  label: string;
  text: string;
}

/**
 * Baut den User-Prompt für die Plausibilitätsprüfung.
 * Port von _build_llm_user_prompt (app.py).
 */
export function buildLlmUserPrompt(
  fallId: string,
  company: string,
  str21Raw: string,
  str21Level: number | null,
  sources: PromptSource[],
): string {
  const str21Desc = str21Level
    ? `Level ${str21Level} (${STR21_LEVEL_LABELS[str21Level] ?? '?'})`
    : 'nicht in der Skala erkannt';

  const parts: string[] = [
    `Fall-ID: ${fallId}`,
    `Unternehmen: ${company}`,
    `STR_21 Selbst-Rating (Rohwert): „${str21Raw}“`,
    `STR_21 Selbst-Rating (Level): ${str21Desc}`,
    '',
    'Text-Quellen des Falls:',
  ];

  for (const src of sources) {
    const snippet = src.text.slice(0, 800) + (src.text.length > 800 ? ' […]' : '');
    parts.push(`\n--- ${src.varName} (${src.label}) ---\n${snippet}`);
  }

  parts.push('');
  parts.push(
    'Bewerte nun wohlwollend, ob das STR_21-Selbst-Rating durch diese Texte ' +
    'plausibel belegt wird.  Antworte nur mit dem JSON-Objekt.',
  );

  return parts.join('\n');
}

export const JURY_SYSTEM_PROMPT =
  'Du bist ein erfahrener Juror des TOP100-Innovationspreises. ' +
  'Du verfasst präzise, belastbare und nachvollziehbare Begründungen für die ' +
  'Auszeichnung von Unternehmen. Du argumentierst sachlich, belegbar und auf ' +
  'Basis der vorliegenden Bewertungsdaten. Du schreibst in deutscher Sprache, ' +
  'ca. 120-180 Wörter, in einem Fließtext (keine Aufzählungen, keine Überschriften).';

export interface JuryCaseData {
  fallId: string;
  company: string;
  innovationScore: number | null;
  innovationScoreFloat: number | null;
  faScore: number | null;
  finalScore: number | null;
  faPrimary: string;
  innovationType: string;
  innovationNovelty: string;
  scopeLevel: number | null;
  suggestedReason: string;
  faReason: string;
  str22Text: string;
}

/**
 * Baut den User-Prompt für die Jury-Begründung.
 * Port von _build_jury_justification (app.py).
 */
export function buildJuryUserPrompt(c: JuryCaseData): string {
  // Python-or-Semantik: float ?? int (0.0-Fall praktisch irrelevant, Scores ≥ 1)
  const innDisplay = c.innovationScoreFloat ?? c.innovationScore;
  return `Unternehmen: ${c.company}
Fall-ID: ${c.fallId}

Bewertungsergebnisse:
- Innovationsscore: ${innDisplay}/5
- Zukunftsagenda-Score: ${c.faScore}/5
- Gesamtscore: ${c.finalScore}/25
- Primäre Zukunftsagenda: ${c.faPrimary}

Innovation (Kurzbeschreibung durch Gutachter): ${c.innovationType}
Neuheitsgrad: ${c.innovationNovelty}
Wirkungsbreite (Scope): ${c.scopeLevel}/5

Begründung Innovationsscore: ${c.suggestedReason}
Begründung Zukunftsagenda: ${c.faReason}

Innovationstext (STR_22):
${c.str22Text}

Aufgabe: Verfasse eine belastbare Jury-Begründung, warum dieses Unternehmen
den erreichten Gesamtscore von ${c.finalScore}/25 Punkten erreicht hat. Gehe ein auf:
1. Die Art und Wirkung der Innovation.
2. Den Beitrag zur Zukunftsagenda (${c.faPrimary}).
3. Warum die geprüfte Bewertung (Innovationsscore ${c.innovationScore}/5, Zukunftsagenda-Score ${c.faScore}/5)
   nachvollziehbar und gerechtfertigt ist.

Schreibe als Fließtext, sachlich und präzise. Keine Aufzählung.`;
}
