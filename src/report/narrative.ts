// Regelbasierte, deutschsprachige Narrativ-Texte für den PDF-Bericht.
// Kein LLM: Alle Texte werden aus den Score-Daten abgeleitet und folgen den
// Formulierungsmustern der Innovationsbilanz-Vorlage.

import type { ScoredCompany } from '../scoring/model';
import type { ClassBenchmark } from '../scoring/benchmarks';
import { GESTALTUNGSFELDER, type Gestaltungsfeld } from '../scoring/items';
import { M2_INDICATORS } from '../scoring/config';
import { M2_CATEGORIES, m2CategoryValue } from '../scoring/benchmarks';
import { fmtPct } from '../components/scoring/format';

/** Schwelle (Prozentpunkte) für „auf Augenhöhe mit den TOP 100". */
const ON_PAR_THRESHOLD = 3;
/** Schwelle für klare Stärken gegenüber dem Größenklassen-Durchschnitt. */
const STRENGTH_THRESHOLD = 5;

export interface GfNarrativeInput {
  gf: Gestaltungsfeld;
  /** GF-Mittelwert der Firma (0–100) oder null */
  value: number | null;
  /** TOP-100-Mittelwert des GF in der Größenklasse oder null */
  top100: number | null;
  /** TOP-10-Mittelwert des GF in der Größenklasse oder null */
  top10: number | null;
}

export interface NarrativeContext {
  company: ScoredCompany;
  benchmark: ClassBenchmark | null;
  /** Stärken (beste Differenz zum Klassen-Ø zuerst) */
  strengths: Gestaltungsfeld[];
  /** Schwächen (größte negative Differenz zuerst) */
  weaknesses: Gestaltungsfeld[];
}

function gfLabelLong(gf: Gestaltungsfeld): string {
  switch (gf) {
    case 'kunden_markt': return 'Kunden, Markt und Wettbewerb';
    case 'strategie': return 'Innovationsstrategie';
    case 'planung': return 'Innovationsplanung';
    case 'organisation': return 'Innovationsorganisation';
    case 'kompetenz': return 'Innovationskompetenz';
    case 'technologie': return 'Technologie und Digitalisierung';
    case 'kultur': return 'Innovationskultur';
    case 'open_innovation': return 'Open Innovation';
  }
}

/** Radar-Achsen-Label mit Zeilenumbruch (drawRadar unterstützt \n). */
export function gfRadarLabel(gf: Gestaltungsfeld): string {
  switch (gf) {
    case 'kunden_markt': return 'Kunden, Markt und\nWettbewerb';
    case 'technologie': return 'Technologie und\nDigitalisierung';
    default: return gfLabelLong(gf);
  }
}

export function gfLongLabel(gf: Gestaltungsfeld): string {
  return gfLabelLong(gf);
}

/** Kurzer fachlicher Intro-Text je Gestaltungsfeld (GF-Detail-Seiten, ~4 Zeilen). */
export function gfIntro(gf: Gestaltungsfeld): string {
  switch (gf) {
    case 'kunden_markt':
      return 'Dieses Gestaltungsfeld betrachtet, wie systematisch das Unternehmen Kunden und Markt erschließt: die Analyse von Kundenbedürfnissen und Wettbewerbspositionen, die Ableitung von Innovationszielen aus Marktsignalen sowie die Ausrichtung des Portfolios auf zukunftsfähige Angebote.';
    case 'strategie':
      return 'Dieses Gestaltungsfeld erfasst, wie klar die Innovationsstrategie formuliert und im Unternehmen verankert ist: die Verbindlichkeit strategischer Ziele, die Passung von Innovationsvorhaben zur Geschäftstrategie sowie die Bereitstellung der dafür benötigten Ressourcen.';
    case 'planung':
      return 'Dieses Gestaltungsfeld beleuchtet die Planung von Innovationen: wie Ideen gesammelt, bewertet und priorisiert werden, wie Innovationsprojekte begleitet und gesteuert werden und inwiefern Planungsprozesse verbindlich in die Unternehmenssteuerung eingebunden sind.';
    case 'organisation':
      return 'Dieses Gestaltungsfeld untersucht die organisatorischen Rahmenbedingungen für Innovationen: die Verteilung von Rollen und Verantwortlichkeiten, die Förderung unternehmensübergreifender Zusammenarbeit sowie die Schaffung von Freiräumen, in denen Neues entstehen kann.';
    case 'kompetenz':
      return 'Dieses Gestaltungsfeld widmet sich den Fähigkeiten der Mitarbeitenden: der gezielte Aufbau von Innovationskompetenz durch Qualifizierung, die Förderung von unternehmerischem Denken sowie die systematische Entwicklung und Bindung von Schlüsselkompetenzen.';
    case 'technologie':
      return 'Dieses Gestaltungsfeld analysiert den Umgang mit Technologie und Digitalisierung: die Bewertung neuer Technologien auf ihr Potenzial hin, der Stand der digitalen Durchdringung von Prozessen sowie die Fähigkeit, technologische Veränderungen frühzeitig zu erkennen und zu nutzen.';
    case 'kultur':
      return 'Dieses Gestaltungsfeld betrachtet die Innovationskultur des Unternehmens: die Offenheit für neue Ideen, der konstruktive Umgang mit Fehlern und Risiken sowie die Frage, inwieweit Kreativität und Experimentierfreude im Alltag aktiv gelebt und belohnt werden.';
    case 'open_innovation':
      return 'Dieses Gestaltungsfeld erfasst die Öffnung des Innovationsprozesses nach außen: die Zusammenarbeit mit externen Partnern wie Kunden, Hochschulen oder Start-ups, die Nutzung externer Impulse für die eigene Innovationstätigkeit sowie die Vermarktung von Ideen über neue Wege.';
  }
}

function list(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} und ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} sowie ${items[items.length - 1]}`;
}

function companyName(company: ScoredCompany): string {
  return company.record.name ?? 'Ihr Unternehmen';
}

/** GF-Mittelwert der Firma oder null. */
export function gfValue(company: ScoredCompany, gf: Gestaltungsfeld): number | null {
  const entry = company.m1?.gfScores.find((g) => g.gf === gf);
  return entry ? entry.mean : null;
}

/** TOP-100-/TOP-10-Mittelwert eines GF aus dem Benchmark oder null. */
export function gfBenchmark(benchmark: ClassBenchmark | null, gf: Gestaltungsfeld): { top100: number | null; top10: number | null } {
  if (!benchmark) return { top100: null, top10: null };
  const idx = GESTALTUNGSFELDER.findIndex((g) => g.key === gf);
  const top100 = benchmark.gfMeans[idx] ?? null;
  const top10 = benchmark.gfTop10[idx] ?? null;
  return { top100, top10 };
}

/** Aktiver Index (Total) der Firma oder null. */
export function totalScore(company: ScoredCompany): number | null {
  const active = company.indices.find((i) => i.modelKey === 'primary') ?? company.indices[0];
  return active ? active.total : null;
}

/** Management-Summary-Einleitung nach Vorlagenmuster (S. 4). */
export function summaryNarrative(ctx: NarrativeContext): string {
  const name = companyName(ctx.company);
  const total = totalScore(ctx.company);
  if (total === null) {
    return `${name} nimmt an der TOP 100-Innovationsanalyse teil. Für das Unternehmen liegen derzeit nicht alle erforderlichen Angaben in vollständiger Form vor, sodass der Innovationsindex noch nicht abschließend berechnet werden kann. Die vorliegende Analyse zeigt dennoch, welche Themenbereiche im Fragebogen bereits bearbeitet wurden und wo sich Handlungsansätze ergeben.`;
  }
  const strengthText = ctx.strengths.length > 0
    ? ` Besonders überzeugend sind die Ergebnisse in ${list(ctx.strengths.map(gfLabelLong))}.`
    : '';
  const weaknessText = ctx.weaknesses.length > 0
    ? ` Entwicklungsbedarf zeigt sich dagegen in ${list(ctx.weaknesses.map(gfLabelLong))}.`
    : '';
  return `${name} erreicht in der TOP 100-Innovationsanalyse einen Innovationsindex von ${fmtPct(total)}.${strengthText}${weaknessText} Die folgenden Seiten zeigen, wie sich dieses Ergebnis auf die drei Module Innovationsmanagement, Innovationskennzahlen und TOP-Innovation verteilt – und wo die größten Hebel für die weitere Entwicklung liegen.`;
}

/** Index-Hero-Narrativ (S. 10): Abstände zu TOP 100 und TOP 10. */
export function indexNarrative(ctx: NarrativeContext): string {
  const total = totalScore(ctx.company);
  if (total === null || !ctx.benchmark) {
    return 'Der Innovationsindex konnte für Ihr Unternehmen noch nicht abschließend berechnet werden. Sobald die erforderlichen Angaben vollständig vorliegen, zeigt der Index, zu wie viel Prozent Ihr Akku für Innovationsfähigkeit gefüllt ist – im Vergleich mit den TOP 100 und den TOP 10 Ihrer Größenklasse.';
  }
  const gap100 = Math.round(total - (ctx.benchmark.top100Mean ?? total));
  const gap10 = Math.round(total - (ctx.benchmark.top10Mean ?? total));
  const parts: string[] = [];
  if (gap100 >= 0) {
    parts.push(`Mit ${fmtPct(total)} liegt Ihr Innovationsindex ${Math.abs(gap100) === 0 ? 'genau auf dem' : `um ${Math.abs(gap100)} Prozentpunkte über dem`} Durchschnitt der TOP 100 Ihrer Größenklasse.`);
  } else {
    parts.push(`Mit ${fmtPct(total)} fehlen zum Durchschnitt der TOP 100 Ihrer Größenklasse ${Math.abs(gap100)} Prozentpunkte.`);
  }
  if (gap10 >= 0) {
    parts.push(`Zu den TOP 10 der Größenklasse besteht ein Vorsprung von ${Math.abs(gap10)} Prozentpunkten.`);
  } else {
    parts.push(`Zu den TOP 10 Ihrer Größenklasse fehlen ${Math.abs(gap10)} Prozentpunkte.`);
  }
  parts.push('Der Vergleich der drei Module zeigt, wo dieser Abstand entsteht – und wo Sie bereits auf Augenhöhe mit den Besten sind.');
  return parts.join(' ');
}

/** Modul-Übersichts-Narrativ (S. 11). */
export function modulesNarrative(ctx: NarrativeContext): string {
  const { company, benchmark } = ctx;
  const m1 = company.m1?.scoreA ?? null;
  const m2 = company.m2?.score ?? null;
  const m3 = company.m3?.provisionalScore ?? null;
  if (m1 === null && m2 === null && m3 === null) {
    return 'Für die drei Module liegen derzeit keine abschließenden Werte vor. Die Modulwerte werden ergänzt, sobald die erforderlichen Angaben vollständig sind.';
  }
  const parts: string[] = [];
  if (m1 !== null && benchmark?.m1Mean != null) {
    const diff = Math.round(m1 - benchmark.m1Mean);
    parts.push(diff >= 0
      ? `Im Innovationsmanagement liegen Sie ${diff === 0 ? 'auf dem' : `um ${diff} Prozentpunkte über dem`} Niveau der TOP 100.`
      : `Im Innovationsmanagement liegt der Abstand zu den TOP 100 bei ${Math.abs(diff)} Prozentpunkten.`);
  }
  if (m2 !== null && benchmark?.m2Mean != null) {
    const diff = Math.round(m2 - benchmark.m2Mean);
    parts.push(diff >= 0
      ? `Bei den Innovationskennzahlen erzielen Sie ${diff === 0 ? 'genau den' : `einen Vorsprung von ${diff} Prozentpunkten auf den`} TOP-100-Durchschnitt.`
      : `Bei den Innovationskennzahlen fehlen ${Math.abs(diff)} Prozentpunkte zum TOP-100-Durchschnitt.`);
  }
  if (m3 !== null && benchmark?.m3Mean != null) {
    const diff = Math.round(m3 - benchmark.m3Mean);
    parts.push(diff >= 0
      ? `Ihre TOP-Innovation bewegt sich ${diff === 0 ? 'auf dem' : `um ${diff} Prozentpunkte über dem`} Niveau der TOP 100.`
      : `Ihre TOP-Innovation liegt ${Math.abs(diff)} Prozentpunkte unter dem TOP-100-Durchschnitt.`);
  }
  parts.push('Da das Innovationsmanagement am stärksten in den Innovationsindex eingeht, wirken Verbesserungen hier besonders deutlich auf Ihr Gesamtergebnis.');
  return parts.join(' ');
}

/** M1-Radar-Narrativ (S. 12): GFs auf Niveau vs. Entwicklungsbedarf. */
export function m1RadarNarrative(ctx: NarrativeContext): string {
  const name = companyName(ctx.company);
  const onPar: string[] = [];
  const below: string[] = [];
  for (const gf of GESTALTUNGSFELDER) {
    const value = gfValue(ctx.company, gf.key);
    const { top100 } = gfBenchmark(ctx.benchmark, gf.key);
    if (value === null) continue;
    if (top100 === null || value >= top100 - ON_PAR_THRESHOLD) onPar.push(gfLabelLong(gf.key));
    else below.push(gfLabelLong(gf.key));
  }
  const parts: string[] = [];
  if (onPar.length > 0) {
    const onParWord = ['keinem', 'einem', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht'][onPar.length] ?? String(onPar.length);
    parts.push(`${onPar.length === GESTALTUNGSFELDER.length
      ? `${name} bewegt sich in allen acht Gestaltungsfeldern auf dem Niveau der TOP 100.`
      : `In ${onParWord} der acht Gestaltungsfelder bewegt sich ${name} auf dem Niveau der TOP 100: ${list(onPar)}.`}`);
  }
  if (below.length > 0) {
    parts.push(`Entwicklungsbedarf zeigen ${below.length === 1 ? 'dagegen vor allem' : 'dagegen'} ${list(below)}.`);
  }
  if (parts.length === 0) {
    return 'Die Ausprägungen der acht Gestaltungsfelder werden dargestellt, sobald die zugehörigen Angaben vollständig vorliegen.';
  }
  return parts.join(' ');
}

/** GF-Detail-Narrativ (S. 13–16): Bewertung eines Gestaltungsfelds. */
export function gfDetailNarrative(gf: Gestaltungsfeld, input: GfNarrativeInput): string {
  const { value, top100 } = input;
  if (value === null) {
    return `Für das Gestaltungsfeld ${gfLabelLong(gf)} liegen derzeit keine auswertbaren Angaben vor. Sobald die zugehörigen Fragen beantwortet sind, wird das Feld in die Bewertung einbezogen.`;
  }
  if (top100 === null) {
    return `Im Gestaltungsfeld ${gfLabelLong(gf)} erreicht Ihr Unternehmen ${fmtPct(value)}. Ein Vergleich mit den TOP 100 Ihrer Größenklasse ist für dieses Feld derzeit nicht verfügbar.`;
  }
  const diff = Math.round(value - top100);
  if (diff >= STRENGTH_THRESHOLD) {
    return `Im Gestaltungsfeld ${gfLabelLong(gf)} erreichen Sie ${fmtPct(value)} und liegen damit ${diff} Prozentpunkte über dem TOP-100-Durchschnitt Ihrer Größenklasse. Hier zählen Sie bereits zu den stärkeren Unternehmen des Vergleichsfelds.`;
  }
  if (diff >= -ON_PAR_THRESHOLD) {
    return `Im Gestaltungsfeld ${gfLabelLong(gf)} erreichen Sie ${fmtPct(value)} und bewegen sich damit auf dem Niveau der TOP 100 Ihrer Größenklasse (${fmtPct(top100)}). Gezielte Impulse können das Feld weiter stärken.`;
  }
  return `Im Gestaltungsfeld ${gfLabelLong(gf)} erreichen Sie ${fmtPct(value)} und liegen damit ${Math.abs(diff)} Prozentpunkte unter dem TOP-100-Durchschnitt Ihrer Größenklasse (${fmtPct(top100)}). Dieses Feld gehört zu den Entwicklungsbereichen mit spürbarem Hebel für Ihren Innovationsindex.`;
}

/** Kennzahlen-Narrativ (S. 21): stärkste und schwächste M2-Radar-Kategorien. */
export function m2Narrative(ctx: NarrativeContext): string {
  const m2 = ctx.company.m2;
  if (!m2 || m2.indicators.length === 0) {
    return 'Die Innovationskennzahlen werden dargestellt, sobald die wirtschaftlichen Angaben zu Ihren Innovationen vollständig vorliegen.';
  }
  const covered = m2.indicators.filter((i) => i.percentile !== null);
  if (covered.length === 0) {
    return 'Für die Innovationskennzahlen liegen derzeit keine vergleichbaren Werte vor. Die Kennzahlen fließen in den Innovationsindex ein, sobald sie vollständig erfasst sind.';
  }
  // Kategorie-Werte (Perzentil-Skala 0–100) für die Radar-Achsen.
  const catVals = M2_CATEGORIES
    .map((cat) => ({ cat, value: m2CategoryValue(ctx.company, cat.key) }))
    .filter((cv): cv is { cat: typeof cv.cat; value: number } => cv.value !== null)
    .sort((a, b) => b.value - a.value);
  if (catVals.length === 0) {
    return 'Für die Innovationskennzahlen liegen derzeit keine vergleichbaren Werte vor. Die Kennzahlen fließen in den Innovationsindex ein, sobald sie vollständig erfasst sind.';
  }
  const best = catVals[0];
  const worst = catVals[catVals.length - 1];
  const parts: string[] = [];
  parts.push(`Von den erfassten Innovationskennzahlen erzielen Sie bei „${best.cat.label}" mit Perzentil ${Math.round(best.value)} das stärkste Ergebnis im Vergleich Ihrer Größenklasse.`);
  if (worst.cat.key !== best.cat.key) {
    parts.push(`Den größten Entwicklungsbedarf zeigt die Kategorie „${worst.cat.label}" (Perzentil ${Math.round(worst.value)}).`);
  }
  if (m2.coveredWeight < 1) {
    parts.push(`Hinweis: Aktuell fließen ${fmtPct(m2.coveredWeight * 100)} der Kennzahlengewichte in die Bewertung ein; fehlende Kennzahlen werden neutral behandelt.`);
  }
  return parts.join(' ');
}

/** Extrahiert eine Jahreszahl (19xx/20xx) aus einem Text. */
export function extractYear(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = text.match(/\b(19|20)\d{2}\b/);
  if (!match) return null;
  const year = Number(match[0]);
  if (year >= 1900 && year <= 2100) return year;
  return null;
}

/** TOP-Innovation-Narrativ (S. 18) aus M3 und Kontextvariablen. */
export function topInnovationNarrative(ctx: NarrativeContext): string {
  const rec = ctx.company.record;
  const name = rec.kannValues.get('STR_17')?.trim() || null;
  const desc = rec.kannValues.get('STR_22')?.trim() || null;
  const m3 = ctx.company.m3;
  const level = m3?.provisionalScore ?? null;
  const parts: string[] = [];
  if (name) {
    parts.push(`Als wichtigste Innovation der Jahre 2023 bis 2025 haben Sie „${name}" benannt.`);
  } else {
    parts.push('Als wichtigste Innovation der Jahre 2023 bis 2025 haben Sie eine Innovation Ihres Unternehmens benannt.');
  }
  const year = extractYear(desc);
  if (year !== null) {
    parts.push(`Die Innovation wurde im Jahr ${year} eingeführt.`);
  }
  if (desc) {
    const short = desc.length > 320 ? `${desc.slice(0, 317).replace(/\s+\S*$/, '')} …` : desc;
    parts.push(`Sie beschreiben sie wie folgt: „${short}"`);
  }
  if (level !== null) {
    const ref = ctx.benchmark?.m3Mean ?? null;
    if (ref !== null) {
      const diff = Math.round(level - ref);
      parts.push(diff >= 0
        ? `Im Vergleich zu den TOP-Innovationen der anderen Teilnehmer liegt ihre Wirksamkeit damit ${diff === 0 ? 'auf dem' : `um ${diff} Prozentpunkte über dem`} Durchschnitt.`
        : `Im Vergleich zu den TOP-Innovationen der anderen Teilnehmer liegt ihre Wirksamkeit damit ${Math.abs(diff)} Prozentpunkte unter dem Durchschnitt.`);
    } else {
      parts.push('Die Bewertung ihrer Wirksamkeit erfolgt im Vergleich zu den Innovationen der anderen TOP 100-Teilnehmer.');
    }
  }
  return parts.join(' ');
}

/** Potenzial-Narrativ (S. 19): Hebel aus Stärken/Schwächen. */
export function potentialsNarrative(ctx: NarrativeContext): string {
  const name = companyName(ctx.company);
  if (ctx.weaknesses.length === 0 && ctx.strengths.length === 0) {
    return `Für ${name} liegen derzeit keine abschließenden Stärken-Schwäche-Profile vor. Sobald die Angaben vollständig sind, zeigt diese Seite, wo die größten Entwicklungspotenziale liegen.`;
  }
  const parts: string[] = [];
  if (ctx.weaknesses.length > 0) {
    parts.push(`Den größten Hebel sieht die Analyse in ${list(ctx.weaknesses.map(gfLabelLong))}. Klare Verantwortlichkeiten, ein strukturierter Ideenprozess und mehr Freiräume für Mitarbeitende können die Wirkung Ihrer Innovationsaktivitäten spürbar erhöhen.`);
  }
  if (ctx.strengths.length > 0) {
    parts.push(`Ihre Stärken in ${list(ctx.strengths.map(gfLabelLong))} bilden dabei ein solides Fundament, auf dem die weiteren Entwicklungsschritte aufbauen können.`);
  }
  parts.push('Mit den richtigen Impulsen steigern Sie Ihre Innovationsfähigkeit gezielt – und stellen sich im nächsten Jahrgang erneut dem Vergleich mit den Besten.');
  return parts.join(' ');
}

/** Hebel-Seite (S. 5): Ausblick auf das Folgejahr. */
export function leverNarrative(ctx: NarrativeContext, reportYear: number): string {
  const parts: string[] = [];
  if (ctx.weaknesses.length > 0) {
    parts.push(`Den größten Hebel sieht die Analyse in ${list(ctx.weaknesses.map(gfLabelLong))}. Klare Verantwortlichkeiten, ein strukturierter Ideenprozess und mehr Freiräume für Mitarbeitende können die Wirkung Ihrer Innovationsaktivitäten spürbar erhöhen.`);
  } else {
    parts.push('Ihr Innovationsmanagement zeigt bereits breite Stärken. Der nächste Schritt besteht darin, diese Stärken zu festigen und gezielt in die Fläche zu tragen.');
  }
  const m2 = ctx.company.m2;
  if (m2) {
    const missing = m2.indicators.filter((i) => i.percentile === null);
    if (missing.length > 0) {
      const labels = missing.map((i) => M2_INDICATORS.find((c) => c.key === i.key)?.label ?? i.label);
      parts.push(`Bei den Kennzahlen lohnt der Blick auf ${list(labels)} – hier liegen derzeit keine vergleichbaren Werte vor.`);
    }
  }
  parts.push(`Mit den richtigen Impulsen steigern Sie Ihre Innovationsfähigkeit gezielt weiter – der TOP 100-Vergleich ${reportYear + 1} bietet dazu die nächste Gelegenheit.`);
  return parts.join(' ');
}
