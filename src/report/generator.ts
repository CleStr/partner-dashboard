/**
 * Innovationsbilanz-Generator: Baut das unternehmensspezifische PDF nach dem
 * Design der Vorlage „Innovationsbilanz 2027" (compamedia/Fraunhofer IAO).
 *
 * 25 Seiten:
 *  1 Cover (dunkel) · 2 Überblick · 3 Vorwort · 4 Management Summary ·
 *  5 Hebel · 6 TOP 100 in Zahlen · 7 Methodik-Hero (dunkel) · 8 Methodik ·
 *  9 Erläuterungen · 10 Innovationsindex-Hero (dunkel) · 11 Die 3 Module ·
 *  12 Innovationsmanagement-Radar · 13–20 Gestaltungsfeld-Details (1 GF/Seite) ·
 *  21 Innovationskennzahlen · 22 TOP-Innovation · 23 Entwicklungspotenziale ·
 *  24 Kontakt · 25 Rückseite (dunkel)
 */

import { PDFDocument } from 'pdf-lib';
import type { ScoredCompany } from '../scoring/model';
import type { ClassBenchmark } from '../scoring/benchmarks';
import { GESTALTUNGSFELDER, m1ItemsByGf, type Gestaltungsfeld } from '../scoring/items';
import { M2_INDICATORS } from '../scoring/config';
import type { ReportAssets } from './assets';
import {
  C, MARGIN, CONTENT_W, PAGE_W, toNative, lineHeight,
  embedFonts, newPage, drawKicker, drawH1, drawFooter, drawText,
  drawPowerBar, drawRadar, drawLegend, drawHintBox, drawLogo,
  drawVerticalIndexBar,
  type PageContext, type RadarAxis, type LegendItem,
} from './pdf';
import {
  gfLongLabel, gfValue, gfBenchmark, totalScore,
  summaryNarrative, indexNarrative, modulesNarrative, m1RadarNarrative,
  gfDetailNarrative, gfIntro, m2Narrative, topInnovationNarrative, potentialsNarrative,
  leverNarrative, type NarrativeContext, type GfNarrativeInput,
} from './narrative';
import { fmtPct } from '../components/scoring/format';

export const REPORT_YEAR = 2026;
const REPORT_TITLE = `Innovationsbilanz ${REPORT_YEAR}`;

export interface BuildReportOptions {
  /** Datum der Erstellung (ISO); Default: jetzt. */
  createdAt?: Date;
}

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

function companyName(c: ScoredCompany): string {
  return c.record.name ?? 'Ihr Unternehmen';
}

function sanitizeFileName(name: string): string {
  return name
    .replace(/[äÄ]/g, 'ae').replace(/[öÖ]/g, 'oe').replace(/[üÜ]/g, 'ue').replace(/[ß]/g, 'ss')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'Unternehmen';
}

export function reportFileName(c: ScoredCompany): string {
  return `Innovationsbilanz_${REPORT_YEAR}_${sanitizeFileName(companyName(c))}.pdf`;
}

function fmtDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

/** Stärken/Schwächen (GF-Keys) nach dem Muster aus CompanyDetailView. */
function strengthsWeaknesses(
  company: ScoredCompany,
  bench: ClassBenchmark | null
): { strengths: Gestaltungsfeld[]; weaknesses: Gestaltungsfeld[] } {
  if (!company.m1 || !bench) return { strengths: [], weaknesses: [] };
  const diffs = company.m1.gfScores
    .map((g) => {
      const idx = GESTALTUNGSFELDER.findIndex((x) => x.key === g.gf);
      const classMean = bench.gfMeans[idx] ?? null;
      return {
        gf: g.gf,
        diff: g.mean !== null && classMean !== null ? g.mean - classMean : null,
      };
    })
    .filter((d): d is { gf: Gestaltungsfeld; diff: number } => d.diff !== null)
    .sort((a, b) => b.diff - a.diff);
  return {
    strengths: diffs.slice(0, 3).map((d) => d.gf),
    weaknesses: diffs.slice(-3).reverse().map((d) => d.gf),
  };
}

/** Modulwerte für Summary/Module-Seiten. */
function moduleValues(c: ScoredCompany): { m1: number | null; m2: number | null; m3: number | null } {
  return {
    m1: c.m1?.scoreA ?? null,
    m2: c.m2?.score ?? null,
    m3: c.m3?.provisionalScore ?? null,
  };
}

/** „TOP 10 · 93 %"-Zeile; null-Benchmark → Zeile weglassen. y = Glyphen-Oberkante. */
function drawTopRef(
  ctx: PageContext,
  label: string,
  value: number | null,
  x: number,
  y: number
): void {
  if (value === null) return;
  drawText(ctx.page, `${label} · ${fmtPct(value)}`, {
    x, y, size: 9.5, font: ctx.fonts.sansRegular,
    color: ctx.dark ? C.goldLight : C.gray,
  });
}

/**
 * Große Zahl (z. B. „72 %") in Serif; null → „–".
 * y = Glyphen-Oberkante. plain=true rendert den Rohwert ohne Prozent
 * (für Jahreszahlen/Stückzahlen).
 */
function drawBigNumber(
  ctx: PageContext,
  value: number | null,
  x: number,
  y: number,
  size = 72,
  color?: ReturnType<typeof import('pdf-lib').rgb> | undefined,
  plain = false
): void {
  const text = value === null
    ? '–'
    : plain ? String(value) : fmtPct(value);
  drawText(ctx.page, text, {
    x, y, size,
    font: ctx.fonts.serifRegular,
    color: color ?? (ctx.dark ? C.goldLight : C.darkText),
  });
}

/** „Ihr Wert"-Label unter einer Großzahl. y = Glyphen-Oberkante. */
function drawYourValueLabel(ctx: PageContext, x: number, y: number): void {
  drawText(ctx.page, 'Ihr Wert', {
    x, y, size: 9.5, font: ctx.fonts.sansRegular,
    color: ctx.dark ? C.goldLight : C.gray,
  });
}

/** Standard-Legende für Vergleichsgrafiken (Vorlagen-Design S. 13/14). */
function comparisonLegend(ctx: PageContext, x: number, y: number): void {
  const items: LegendItem[] = [
    { color: C.gold, label: 'Ihr Unternehmen' },
    { color: C.green, label: 'TOP 100', line: true },
    { color: C.darkText, label: 'TOP 10', dashed: true },
  ];
  drawLegend(ctx, items, x, y);
}

// ---------------------------------------------------------------------------
// Seiten
// ---------------------------------------------------------------------------

/** S. 1: Cover (dunkel) — Logos, Titel, Firmenname, Autoren. */
async function pageCover(
  doc: PDFDocument,
  fonts: Awaited<ReturnType<typeof embedFonts>>,
  assets: ReportAssets | null,
  company: ScoredCompany
): Promise<void> {
  const page = newPage(doc, true);
  const ctx: PageContext = { doc, page, fonts, dark: true };
  const name = companyName(company);

  // Logos oben
  await drawLogo(ctx, assets?.top100Dark ?? null, MARGIN, 57, 40, 40);
  await drawLogo(ctx, assets?.iaoDark ?? null, PAGE_W - MARGIN - 103, 57, 103, 28);

  // Titelblock mittig
  drawText(page, REPORT_TITLE, {
    font: fonts.sansBold, size: 13, color: C.goldLight, x: MARGIN, y: 460,
    maxWidth: CONTENT_W, align: 'center',
  });
  drawText(page, name, {
    font: fonts.serifRegular, size: 34, color: C.white, x: MARGIN, y: 400,
    maxWidth: CONTENT_W, align: 'center',
  });

  // Unterer Block
  drawText(page, 'Wissenschaftlich geleitet vom', {
    font: fonts.sansRegular, size: 9.5, color: C.gray, x: MARGIN, y: 210, align: 'center',
  });
  drawText(page, 'Fraunhofer-Institut für Arbeitswirtschaft und Organisation IAO', {
    font: fonts.sansSemibold, size: 11, color: C.white, x: MARGIN, y: 192, align: 'center',
  });
  drawText(page, 'Autorinnen und Autoren', {
    font: fonts.sansRegular, size: 9.5, color: C.gray, x: MARGIN, y: 150, align: 'center',
  });
  drawText(page, 'Prof. Dr. habil. Katharina Hölzle', {
    font: fonts.sansSemibold, size: 10, color: C.white, x: MARGIN, y: 132, align: 'center',
  });
  drawText(page, 'Dr. Christine Haller · Dr. Clemens Striebing', {
    font: fonts.sansRegular, size: 10, color: C.white, x: MARGIN, y: 114, align: 'center',
  });
}

/** S. 2: Überblick / Inhaltsverzeichnis mit dynamischen Seitenzahlen. */
function pageToc(ctx: PageContext, company: ScoredCompany): void {
  const name = companyName(company);
  drawKicker(ctx, REPORT_TITLE);
  drawH1(ctx, 'Überblick', 90);
  const entries: [string, number][] = [
    ['Vorwort der wissenschaftlichen Leiterin', 3],
    ['Management Summary', 4],
    [`Die innovativsten Unternehmen des Mittelstands ${REPORT_YEAR}`, 6],
    ['TOP 100-Innovationsanalyse©', 7],
    ['Methodisches Vorgehen der TOP 100-Innovationsanalyse©', 8],
    ['Ihr Ergebnis der Innovationsanalyse', 10],
    ['Innovationsmanagement', 12],
    ['Innovationskennzahlen', 21],
    ['TOP-Innovation', 22],
    ['Ihre Entwicklungspotenziale', 23],
    ['Kontakt', 24],
  ];
  let y = 170;
  for (const [label, pageNo] of entries) {
    drawText(ctx.page, label, {
      font: ctx.fonts.sansRegular, size: 11, color: C.darkText, x: MARGIN, y, maxWidth: CONTENT_W - 40,
    });
    drawText(ctx.page, String(pageNo).padStart(2, '0'), {
      font: ctx.fonts.sansRegular, size: 11, color: C.gold, x: PAGE_W - MARGIN - 40, y,
      maxWidth: 40, align: 'right',
    });
    y += 30;
  }
  drawFooter(ctx, 2, 'Überblick', name);
}

/** S. 3: Vorwort (statischer Text aus der Vorlage). */
function pageForeword(ctx: PageContext, company: ScoredCompany): void {
  const name = companyName(company);
  drawKicker(ctx, 'Vorwort');
  drawH1(ctx, 'Vorwort der wissenschaftlichen Leiterin', 90);
  const body =
    'Mit Ihrer Teilnahme an TOP 100 haben Sie sich einer der anspruchsvollsten Analysen der Innovationsfähigkeit im deutschen Mittelstand gestellt.\n' +
    'Allein die Beantwortung des Fragebogens ist eine intensive Auseinandersetzung mit dem eigenen Innovationsmanagement – und damit bereits ein erster Impuls für mehr Innovationskraft.\n' +
    'Die vorliegende Innovationsbilanz macht diese Auseinandersetzung sichtbar. Sie zeigt Ihnen auf wissenschaftlicher Grundlage, wo Ihr Unternehmen heute steht: in Ihrem Innovationsmanagement, bei Ihren Innovationskennzahlen und mit Ihrer wichtigsten Innovation der vergangenen Jahre. Der Vergleich mit den TOP 100 und den TOP 10 Ihrer Größenklasse macht Stärken greifbar und lenkt den Blick auf ungenutzte Potenziale.\n' +
    'Unser Ziel ist es, Ihnen nicht nur eine Bewertung, sondern konkrete Anhaltspunkte für die nächsten Schritte an die Hand zu geben. Nutzen Sie die Ergebnisse als Grundlage für den Dialog in Ihrem Team – denn Innovation ist kein Zufallsprodukt, sondern das Ergebnis systematischer Arbeit.\n' +
    'Ich wünsche Ihnen eine aufschlussreiche Lektüre und viel Erfolg auf Ihrem weiteren Weg.';
  drawText(ctx.page, body, {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 200,
    maxWidth: CONTENT_W, leading: lineHeight(10.5),
  });
  drawText(ctx.page, 'Ihre', {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 120,
  });
  drawText(ctx.page, 'Katharina Hölzle', {
    font: ctx.fonts.serifSemibold, size: 14, color: C.darkText, x: MARGIN, y: 96,
  });
  drawFooter(ctx, 3, 'Vorwort', name);
}

/** S. 4: Management Summary — Gesamtscore, Modul-Power-Bars, Narrative. */
function pageSummary(ctx: PageContext, company: ScoredCompany, bench: ClassBenchmark | null, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Management Summary');
  drawH1(ctx, `Ergebnisse von ${name}`, 90, 26);

  drawText(ctx.page, 'Ihre Innovationsanalyse im Überblick', {
    font: ctx.fonts.sansRegular, size: 11, color: C.gray, x: MARGIN, y: 186,
  });
  drawText(ctx.page, 'Ihr Gesamtscore', {
    font: ctx.fonts.sansSemibold, size: 11, color: C.gold, x: MARGIN, y: 170,
  });

  // Linke Spalte: Großzahl + TOP-Refs
  const total = totalScore(company);
  drawTopRef(ctx, 'TOP 10', bench?.top10Mean ?? null, 132.7, 230.4);
  drawTopRef(ctx, 'TOP 100', bench?.top100Mean ?? null, 132.7, 265.5);
  drawBigNumber(ctx, total, 132.7, 265.5 + 30, 72);
  drawText(ctx.page, 'Innovationsindex Ihres Unternehmens', {
    font: ctx.fonts.sansRegular, size: 9.5, color: C.gray, x: 132.7, y: 357.7,
  });

  // Rechte Spalte: Modul-Power-Bars
  const mods = moduleValues(company);
  const barX = 300;
  const barW = 238;
  drawText(ctx.page, 'Innovationsmanagement', {
    font: ctx.fonts.sansSemibold, size: 10, color: C.darkText, x: barX, y: 231.9,
  });
  drawPowerBar(ctx, {
    x: barX, y: 208, width: barW, value: mods.m1,
    top100: bench?.m1Mean ?? null, top10: null,
    label: '', valueText: mods.m1 !== null ? fmtPct(mods.m1) : '–',
  });
  drawText(ctx.page, 'Innovationskennzahlen', {
    font: ctx.fonts.sansSemibold, size: 10, color: C.darkText, x: barX, y: 324,
  });
  drawPowerBar(ctx, {
    x: barX, y: 301, width: barW, value: mods.m2,
    top100: bench?.m2Mean ?? null, top10: null,
    label: '', valueText: mods.m2 !== null ? fmtPct(mods.m2) : '–',
  });
  drawText(ctx.page, 'TOP-Innovation', {
    font: ctx.fonts.sansSemibold, size: 10, color: C.darkText, x: barX, y: 416,
  });
  drawPowerBar(ctx, {
    x: barX, y: 393, width: barW, value: mods.m3,
    top100: bench?.m3Mean ?? null, top10: null,
    label: '', valueText: mods.m3 !== null ? fmtPct(mods.m3) : '–',
  });
  comparisonLegend(ctx, MARGIN, 472);

  drawText(ctx.page, 'Ihre Ergebnisse', {
    font: ctx.fonts.sansSemibold, size: 11, color: C.darkText, x: MARGIN, y: 560,
  });
  drawText(ctx.page, summaryNarrative(nctx), {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 577.5,
    maxWidth: CONTENT_W,
  });
  drawFooter(ctx, 4, 'Management Summary', name);
}

/** S. 5: Hebel-Seite — Ausblick auf das Folgejahr. */
function pageLever(ctx: PageContext, company: ScoredCompany, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Management Summary');
  drawH1(ctx, 'Ihr Entwicklungshebel', 90, 26);

  drawText(ctx.page, `Potenzial von ${name}`, {
    font: ctx.fonts.sansSemibold, size: 11, color: C.gold, x: MARGIN, y: 170,
  });

  // Großzahl: Folgejahr (Jahreszahl, ohne Prozent)
  drawBigNumber(ctx, REPORT_YEAR + 1, MARGIN, 220, 96, undefined, true);
  drawText(ctx.page, 'Auf dem Weg zum TOP-Innovator', {
    font: ctx.fonts.sansSemibold, size: 13, color: C.darkText, x: MARGIN, y: 330,
  });

  drawText(ctx.page, leverNarrative(nctx, REPORT_YEAR), {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 360,
    maxWidth: CONTENT_W,
  });
  drawFooter(ctx, 5, 'Management Summary', name);
}

/** S. 6: TOP 100 in Zahlen (statisch, Jahreszahlen angepasst). */
function pageTop100Numbers(ctx: PageContext, company: ScoredCompany): void {
  const name = companyName(company);
  drawKicker(ctx, 'Management Summary');
  drawH1(ctx, 'TOP 100-Wettbewerb in Zahlen', 90, 26);

  drawText(ctx.page, 'Auf der Suche nach den TOP-Innovatoren', {
    font: ctx.fonts.sansSemibold, size: 13, color: C.darkText, x: MARGIN, y: 200,
  });
  drawText(ctx.page, `Der TOP 100-Wettbewerb zeichnet seit 1993 Unternehmen aus. Wissenschaftlich geleitet vom Fraunhofer-Institut für Arbeitswirtschaft und Organisation IAO, wurden bereits über 4.000 kleine und mittelständische Unternehmen analysiert.`, {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 240,
    maxWidth: CONTENT_W,
  });

  // Zahlen-Blöcke
  drawBigNumber(ctx, 1993, MARGIN, 400, 40, undefined, true);
  drawText(ctx.page, 'zeichnet seit', {
    font: ctx.fonts.sansRegular, size: 9.5, color: C.gray, x: MARGIN, y: 440,
  });
  drawBigNumber(ctx, REPORT_YEAR, 220, 400, 40, undefined, true);
  drawText(ctx.page, 'TOP-Innovatoren', {
    font: ctx.fonts.sansRegular, size: 9.5, color: C.gray, x: 220, y: 440,
  });
  drawBigNumber(ctx, 4000, 400, 400, 40, undefined, true);
  drawText(ctx.page, 'kleine und mittelständische\nUnternehmen bereits analysiert.', {
    font: ctx.fonts.sansRegular, size: 9.5, color: C.gray, x: 400, y: 440,
  });

  drawFooter(ctx, 6, 'Management Summary', name);
}

/** S. 7: Methodik-Hero (dunkel, statisch). */
function pageMethodHero(ctx: PageContext, company: ScoredCompany): void {
  const name = companyName(company);
  drawKicker(ctx, 'Methodik der Innovationsanalyse');
  drawH1(ctx, 'TOP 100-Innovationsanalyse©', 90, 34);
  drawText(ctx.page, 'Die wissenschaftliche Grundlage Ihrer Innovationsbilanz', {
    font: ctx.fonts.sansRegular, size: 11, color: C.gray, x: MARGIN, y: 200,
  });
  drawFooter(ctx, 7, 'Methodik der Innovationsanalyse', name);
}

/** S. 8: Methodik — Der Innovationsindex und die drei Module (statisch). */
function pageMethod(ctx: PageContext, company: ScoredCompany): void {
  const name = companyName(company);
  drawKicker(ctx, 'Methodik der Innovationsanalyse');
  drawH1(ctx, 'Der Innovationsindex', 90, 26);
  drawText(ctx.page, 'Die drei Module des Innovationsindex', {
    font: ctx.fonts.sansSemibold, size: 12, color: C.gold, x: MARGIN, y: 140,
  });

  const intro =
    'Im Rahmen des TOP 100-Wettbewerbs wird die Innovationsfähigkeit der teilnehmenden Unternehmen umfassend untersucht. Wer TOP 100-Innovator werden möchte, durchläuft ein wissenschaftlich fundiertes Auswahlverfahren, in dem die Innovationsfähigkeit ganzheitlich betrachtet und überprüft wird.\n' +
    'Das aktuelle Bewertungsverfahren der TOP 100-Innovationsanalyse© wurde vom Team des Fraunhofer IAO unter der Leitung von Prof. Dr. habil. Katharina Hölzle erarbeitet. Auf Basis des aktuellen Stands der internationalen Innovationsforschung, fortlaufender Untersuchungen und der Erfahrung vieler Jahre mit Innovationsfähigkeitsbewertung wird die Innovationsanalyse stetig weiterentwickelt.\n' +
    'Im Fokus der Analyse stehen drei Bereiche: Ihr Innovationsmanagement, Ihre Innovationskennzahlen und Ihre TOP-Innovation der letzten Jahre. Dieser Dreiklang liefert einen ganzheitlichen und umfassenden Überblick über das Innovationspotenzial Ihres Unternehmens. In die Analyse fließen insgesamt über 80 verschiedene Kennzahlen und Indikatoren ein.\n' +
    'Der Innovationserfolg des Unternehmens wird ganzheitlich in einem Innovationsindex für Innovationsfähigkeit dargestellt. Der Innovationsindex setzt sich aus drei unterschiedlich gewichteten Modulen zusammen.';
  drawText(ctx.page, intro, {
    font: ctx.fonts.sansRegular, size: 10, color: C.darkText, x: MARGIN, y: 180,
    maxWidth: CONTENT_W,
  });

  // Drei Modul-Boxen
  const modules: [string, string][] = [
    ['Innovationsmanagement',
      'Das Modul »Innovationsmanagement« erfasst Erfolgsfaktoren für ein exzellentes, ganzheitliches Innovationsmanagement. Das Modul umfasst acht Gestaltungsfelder von der Innovationsstrategie und Innovationsplanung über die Innovationsorganisation bis zur Innovationskultur Ihres Unternehmens.'],
    ['Innovationskennzahlen',
      'Das Modul »Innovationskennzahlen« umfasst ein differenziertes Kennzahlenset zu Wirkung und Erfolg Ihrer Innovationen und Ihrem Unternehmen. Für verschiedene Innovationsarten – wie Produkt-, Dienstleistungs-, Prozess- und Geschäftsmodellinnovationen – werden wirtschaftliche Kennzahlen erfasst.'],
    ['TOP-Innovation',
      'Das Modul »TOP-Innovation« betrachtet die wichtigste Innovation Ihres Unternehmens aus den Jahren 2023 bis 2025. In die Analyse und Bewertung fließt ihre Wirksamkeit im Vergleich zu Innovationen anderer TOP 100-Teilnehmer ein.'],
  ];
  let y = 400;
  for (const [title, text] of modules) {
    drawText(ctx.page, title, {
      font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText, x: MARGIN, y,
    });
    const end = drawText(ctx.page, text, {
      font: ctx.fonts.sansRegular, size: 9.5, color: C.darkText, x: MARGIN, y: y - 16,
      maxWidth: CONTENT_W,
    });
    y = end - 28;
  }
  drawFooter(ctx, 8, 'Methodik der Innovationsanalyse', name);
}

/** S. 9: Erläuterungen und Interpretationshilfe (statisch). */
function pageLegendNotes(ctx: PageContext, company: ScoredCompany): void {
  const name = companyName(company);
  drawKicker(ctx, 'Methodik der Innovationsanalyse');
  drawH1(ctx, 'Erläuterungen und Interpretationshilfe', 90, 24);

  // Größenklassen
  const classes: [string, string][] = [
    ['A', 'Größenklasse A · bis inkl. 50 Beschäftigte'],
    ['B', 'Größenklasse B · 51 bis 200 Beschäftigte'],
    ['C', 'Größenklasse C · ab 201 Beschäftigte'],
  ];
  let y = 180;
  for (const [k, label] of classes) {
    ctx.page.drawRectangle({
      x: MARGIN, y: y - 4, width: 22, height: 22, color: C.gold,
    });
    drawText(ctx.page, k, {
      font: ctx.fonts.sansBold, size: 12, color: C.white, x: MARGIN, y: y + 3,
      maxWidth: 22, align: 'center',
    });
    drawText(ctx.page, label, {
      font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN + 32, y,
    });
    y += 34;
  }

  // Skala
  const scaleHeadingY = y + 10;
  drawText(ctx.page, 'Skala der Innovation Power Bars', {
    font: ctx.fonts.sansSemibold, size: 11, color: C.darkText, x: MARGIN, y: scaleHeadingY,
  });
  const scale = ['> 90 %', '> 80 %', '< 80 %', '< 60 %', '< 40 %', '< 20 %'];
  let sx = MARGIN;
  for (const s of scale) {
    drawText(ctx.page, s, {
      font: ctx.fonts.sansRegular, size: 9.5, color: C.gray, x: sx, y: scaleHeadingY + 20,
    });
    sx += 80;
  }

  // Textblöcke
  const body =
    'Jedes TOP 100-Unternehmen hat die TOP 100-Innovationsanalyse© mit Auszeichnung bestanden. Die Ermittlung der TOP 100 des deutschen Mittelstands erfolgt in drei Größenklassen: A (bis inkl. 50 Beschäftigte), B (51 bis 200 Beschäftigte), C (ab 201 Beschäftigte). Der TOP 100-Fragebogen erlaubt eine detaillierte Analyse der Innovationsfähigkeit und einen umfassenden Vergleich innerhalb der Größenklassen.\n' +
    'Zur Ermittlung der TOP 100 wird aus allen Indikatoren und Kennzahlen ein Innovationsindex gebildet. Die maximal hundert Unternehmen pro Größenklasse, die unter allen Bewerbern den höchsten Innovationsindex erreichen, werden in den Kreis der besonders innovativen TOP 100-Unternehmen aufgenommen und dürfen das Prädikat TOP 100 führen.\n' +
    'Die Innovationsbilanz liefert eine individuelle Stärken- und Schwächenanalyse sowie einen Vergleich zu den TOP 100- und den TOP 10-Unternehmen desselben Jahrgangs.\n' +
    'Alleine die Beantwortung des TOP 100-Fragebogens und damit die differenzierte Auseinandersetzung mit dem eigenen Innovationsmanagement liefert bereits wichtige Impulse zur Steigerung der eigenen Innovationsfähigkeit.';
  const bodyEnd = drawText(ctx.page, body, {
    font: ctx.fonts.sansRegular, size: 10, color: C.darkText, x: MARGIN, y: scaleHeadingY + 44,
    maxWidth: CONTENT_W,
  });

  // Innovation Power Bar-Box
  const pbHeadingY = bodyEnd + 20;
  drawText(ctx.page, 'Innovation Power Bar', {
    font: ctx.fonts.sansSemibold, size: 11, color: C.darkText, x: MARGIN, y: pbHeadingY,
  });
  drawText(ctx.page,
    'Der Innovationsindex Ihrer Innovationsfähigkeit, wie auch die Werte der drei Module, werden in sogenannten Innovation Power Bars dargestellt. Diese zeigen, zu wie viel Prozent Ihr Akku für Innovationsfähigkeit gefüllt ist. Anhand der Innovation Power Bars ist außerdem ein Vergleich mit den anderen TOP 100-Innovatoren sowie ein Vergleich mit den TOP 10-Unternehmen möglich.',
    {
      font: ctx.fonts.sansRegular, size: 10, color: C.darkText, x: MARGIN, y: pbHeadingY + 18,
      maxWidth: CONTENT_W,
    });
  drawFooter(ctx, 9, 'Methodik der Innovationsanalyse', name);
}

/** S. 10: Innovationsindex-Hero (dunkel) — Großzahl + Narrative. */
function pageIndexHero(ctx: PageContext, company: ScoredCompany, bench: ClassBenchmark | null, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Ihr Ergebnis der Innovationsanalyse');
  drawH1(ctx, 'Ihr Innovations-index', 90, 30);

  drawTopRef(ctx, 'TOP 10', bench?.top10Mean ?? null, 478, 179.4);
  drawTopRef(ctx, 'TOP 100', bench?.top100Mean ?? null, 478, 250.5);

  drawBigNumber(ctx, totalScore(company), MARGIN, 250, 76);
  drawText(ctx.page, 'Innovationsindex Ihres Unternehmens', {
    font: ctx.fonts.sansRegular, size: 9.5, color: C.gray, x: MARGIN, y: 318.5,
  });

  drawText(ctx.page, indexNarrative(nctx), {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.white, x: MARGIN, y: 712.4,
    maxWidth: CONTENT_W,
  });
  drawFooter(ctx, 10, 'Ihr Ergebnis der Innovationsanalyse', name);
}

/** S. 11: Ergebnis der 3 Module. */
function pageModules(ctx: PageContext, company: ScoredCompany, bench: ClassBenchmark | null, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Innovationsanalyse');
  drawH1(ctx, 'Ihr Ergebnis der 3 Module', 90, 30);

  const mods = moduleValues(company);
  const cols: { label: string; x: number; value: number | null; top100: number | null; top10: number | null }[] = [
    { label: 'Innovationsmanagement', x: 56.7, value: mods.m1, top100: bench?.m1Mean ?? null, top10: null },
    { label: 'Innovationskennzahlen', x: 220.7, value: mods.m2, top100: bench?.m2Mean ?? null, top10: null },
    { label: 'TOP-Innovation', x: 384.7, value: mods.m3, top100: bench?.m3Mean ?? null, top10: null },
  ];
  for (const col of cols) {
    drawText(ctx.page, col.label, {
      font: ctx.fonts.sansSemibold, size: 10, color: C.darkText, x: col.x, y: 228,
      maxWidth: 150,
    });
    drawTopRef(ctx, 'TOP 10', col.top10, col.x + 72, 268.7);
    drawTopRef(ctx, 'TOP 100', col.top100, col.x + 72, 312.4);
    drawBigNumber(ctx, col.value, col.x, 369.8, 30, C.darkText);
    drawYourValueLabel(ctx, col.x, 394);
  }
  drawText(ctx.page, 'Ihr Ergebnis', {
    font: ctx.fonts.sansSemibold, size: 11, color: C.darkText, x: MARGIN, y: 618,
  });
  drawText(ctx.page, modulesNarrative(nctx), {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 635.5,
    maxWidth: CONTENT_W,
  });
  drawFooter(ctx, 11, 'Innovationsanalyse', name);
}

/** S. 12: Innovationsmanagement-Radar (8 GFs). */
function pageRadar(ctx: PageContext, company: ScoredCompany, bench: ClassBenchmark | null, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Innovationsanalyse');
  drawH1(ctx, 'Innovationsmanagement', 90, 30);

  const axes: RadarAxis[] = GESTALTUNGSFELDER.map((g) => ({
    label: gfLongLabel(g.key),
    value: gfValue(company, g.key),
    benchmark: gfBenchmark(bench, g.key).top100,
  }));
  drawRadar(ctx, { cx: PAGE_W / 2, cy: 400, radius: 150, axes, dark: false, labelSize: 8 });

  comparisonLegend(ctx, MARGIN, 616);
  drawText(ctx.page, 'Ihr Ergebnis', {
    font: ctx.fonts.sansSemibold, size: 11, color: C.darkText, x: MARGIN, y: 640,
  });
  drawText(ctx.page, m1RadarNarrative(nctx), {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 657.5,
    maxWidth: CONTENT_W,
  });
  drawFooter(ctx, 12, 'Innovationsanalyse', name);
}

/** S. 13–20: Gestaltungsfeld-Details (1 GF pro Vollseite, Vorlage S. 13). */
function pageGfDetail(
  ctx: PageContext,
  company: ScoredCompany,
  bench: ClassBenchmark | null,
  gf: Gestaltungsfeld,
  pageNo: number
): void {
  const name = companyName(company);
  drawKicker(ctx, 'Innovationsanalyse');
  drawH1(ctx, gfLongLabel(gf), 90, 30);

  // Intro-Text (Vorlage: 4 Zeilen à 10.5pt, leading 15.5 = drawText-Default)
  const introEnd = drawText(ctx.page, gfIntro(gf), {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText,
    x: MARGIN, y: 181.8, maxWidth: CONTENT_W,
  });

  // Vertikale Index-Bar links (Vorlage: Track 62.7/262 → 106.7/594)
  const value = gfValue(company, gf);
  const gfBench = gfBenchmark(bench, gf);
  drawVerticalIndexBar(ctx, {
    x: 62.7, y: 262, width: 44, height: 332,
    value, top100: gfBench.top100, top10: gfBench.top10,
    labelX: 128.7,
  });
  // Großzahl + „Ihr Wert" rechts neben der Bar (Vorlage: Baseline 418.7/428.7)
  drawText(ctx.page, value === null ? '–' : fmtPct(value), {
    font: ctx.fonts.serifRegular, size: 30, color: C.darkText,
    x: 128.7, y: 396.2, maxWidth: 200,
  });
  drawText(ctx.page, 'Ihr Wert', {
    font: ctx.fonts.sansSemibold, size: 10, color: C.darkText,
    x: 128.7, y: 421.2, maxWidth: 200,
  });

  // Item-Blocks rechts: ALLE Items des Gestaltungsfelds, dynamisch kompakt
  // (Block: Label einzeilig bei barY, Bar 10pt hoch bei barY+14,
  //  Marker ±3 um die Bar, Wert rechtsbündig neben der Bar.)
  const items = m1ItemsByGf(gf);
  const n = items.length;
  const itemsTop = Math.max(260, introEnd + 16);
  const itemsBottom = 608; // Legende beginnt bei 616
  const blockH = 27;
  const step = n > 1
    ? Math.min(86, Math.floor((itemsBottom - blockH - itemsTop) / (n - 1)))
    : 86;
  let barY = itemsTop;
  for (const item of items) {
    const st = company.record.m1Answers.get(item.newName);
    const val = st && st.kind === 'valid' ? st.value : null;
    // Label (einzeilig; max. 50 Zeichen passen in 290pt bei 10.5pt)
    drawText(ctx.page, item.label, {
      font: ctx.fonts.sansLight, size: 10.5, color: C.darkText,
      x: 236, y: barY, maxWidth: 290,
    });
    // Bar-Track: Rahmen #bdb8b0, Fill offWhite, Wert-Fill teal/gold
    ctx.page.drawRectangle({
      x: 236, y: toNative(barY + 24),
      width: 254, height: 10,
      borderColor: C.frame, borderWidth: 0.8,
    });
    ctx.page.drawRectangle({
      x: 238.5, y: toNative(barY + 22.5),
      width: 249, height: 7,
      color: C.offWhite,
    });
    if (val !== null) {
      const v = Math.min(100, Math.max(0, val));
      ctx.page.drawRectangle({
        x: 238.5, y: toNative(barY + 22.5),
        width: (v / 100) * 249, height: 7,
        color: v < 60 ? C.gold : C.teal,
      });
    }
    // Wert rechtsbündig neben der Bar (endet bei x=538.6)
    drawText(ctx.page, val !== null ? fmtPct(val) : 'n. r.', {
      font: ctx.fonts.sansBold, size: 11.5, color: C.darkText,
      x: 236, y: barY + 14, maxWidth: 302.6, align: 'right',
    });
    // TOP-100-Marker (Klassen-Ø je Item); TOP-10 je Item liegt nicht vor.
    const itemMean = bench?.itemMeans?.[item.newName] ?? null;
    if (itemMean !== null) {
      const mx = 236 + (Math.min(100, Math.max(0, itemMean)) / 100) * 254;
      ctx.page.drawLine({
        start: { x: mx, y: toNative(barY + 27) },
        end: { x: mx, y: toNative(barY + 11) },
        thickness: 1.1,
        color: C.green,
      });
      ctx.page.drawRectangle({
        x: mx - 1.5, y: toNative(barY + 14),
        width: 3, height: 3,
        color: C.green,
      });
    }
    barY += step;
  }

  // Legende (Vorlage: y=616–626)
  comparisonLegend(ctx, MARGIN, 616);

  // Narrative unten (Vorlage: 'Ihr Ergebnis' Baseline 647.7, Text schmal)
  drawText(ctx.page, 'Ihr Ergebnis', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText,
    x: MARGIN, y: 640,
  });
  const input: GfNarrativeInput = { gf, value, top100: gfBench.top100, top10: gfBench.top10 };
  drawText(ctx.page, gfDetailNarrative(gf, input), {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText,
    x: MARGIN, y: 657.5, maxWidth: 280,
  });
  drawFooter(ctx, pageNo, 'Innovationsanalyse', name);
}

/** S. 17: Innovationskennzahlen — 9 Indikatoren als Balken. */
function pageM2(ctx: PageContext, company: ScoredCompany, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Innovationsanalyse');
  drawH1(ctx, 'Innovationskennzahlen', 90, 30);

  const m2 = company.m2;
  const indicators = m2?.indicators ?? [];
  let y = 200;
  for (const ind of indicators) {
    const label = M2_INDICATORS.find((i) => i.key === ind.key)?.label ?? ind.label;
    drawText(ctx.page, label, {
      font: ctx.fonts.sansRegular, size: 9.5, color: C.darkText, x: MARGIN, y: y + 12,
      maxWidth: CONTENT_W - 60,
    });
    drawPowerBar(ctx, {
      x: MARGIN, y, width: CONTENT_W, height: 6, value: ind.percentile,
      label: '', valueText: ind.percentile !== null ? `P${Math.round(ind.percentile)}` : '–',
    });
    y += 34;
  }
  comparisonLegend(ctx, MARGIN, 592);
  drawText(ctx.page, 'Ihr Ergebnis', {
    font: ctx.fonts.sansSemibold, size: 11, color: C.darkText, x: MARGIN, y: 632,
  });
  drawText(ctx.page, m2Narrative(nctx), {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 649.5,
    maxWidth: CONTENT_W,
  });
  drawFooter(ctx, 21, 'Innovationsanalyse', name);
}

/** S. 18: TOP-Innovation. */
function pageTopInnovation(ctx: PageContext, company: ScoredCompany, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Innovationsanalyse');
  drawH1(ctx, 'TOP-Innovation', 90, 30);
  drawText(ctx.page, 'Individuelle Bewertung der TOP-Innovation', {
    font: ctx.fonts.sansSemibold, size: 11, color: C.gold, x: MARGIN, y: 140,
  });

  drawText(ctx.page, topInnovationNarrative(nctx), {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 180,
    maxWidth: CONTENT_W,
  });

  // M3-Wert
  const m3 = company.m3?.provisionalScore ?? null;
  drawBigNumber(ctx, m3, MARGIN, 320, 48);
  drawYourValueLabel(ctx, MARGIN, 380);
  drawTopRef(ctx, 'TOP 100', nctx.benchmark?.m3Mean ?? null, 220, 380);

  drawHintBox(ctx,
    'Hinweis: Das Modul TOP-Innovation wird derzeit auf Basis der Wirkungsstufe (STR_21) vorläufig bewertet. Die finale Rubrik ist noch nicht festgelegt; der Wert kann sich daher noch ändern.',
    720
  );
  drawFooter(ctx, 22, 'Innovationsanalyse', name);
}

/** S. 19: Entwicklungspotenziale. */
function pagePotentials(ctx: PageContext, company: ScoredCompany, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Innovationsanalyse');
  drawH1(ctx, 'Ihre Entwicklungspotenziale', 90, 30);
  drawText(ctx.page, potentialsNarrative(nctx), {
    font: ctx.fonts.sansRegular, size: 10.5, color: C.darkText, x: MARGIN, y: 160,
    maxWidth: CONTENT_W,
  });
  drawFooter(ctx, 23, 'Innovationsanalyse', name);
}

/** S. 20: Kontakt + Disclaimer. */
function pageContact(ctx: PageContext, company: ScoredCompany, createdAt: Date): void {
  const name = companyName(company);
  drawKicker(ctx, REPORT_TITLE);
  drawH1(ctx, 'Kontakt', 90);

  drawText(ctx.page, `Diese Analyse wurde erstellt am: ${fmtDate(createdAt)}`, {
    font: ctx.fonts.sansRegular, size: 10, color: C.gray, x: MARGIN, y: 160,
  });

  // Zwei Spalten — cursor-chained, damit mehrzeilige Blöcke nie kollidieren
  const colTop = 210;
  let y = drawText(ctx.page, 'Fraunhofer-Institut für Arbeitswirtschaft und Organisation IAO', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText, x: MARGIN, y: colTop,
    maxWidth: 220,
  });
  y = drawText(ctx.page, 'Nobelstraße 12 · 70569 Stuttgart\nwww.iao.fraunhofer.de', {
    font: ctx.fonts.sansRegular, size: 10, color: C.darkText, x: MARGIN, y: y + 6,
    maxWidth: 220,
  });
  y = drawText(ctx.page, 'Wissenschaftliche Leitung\nProf. Dr. habil. Katharina Hölzle', {
    font: ctx.fonts.sansRegular, size: 10, color: C.darkText, x: MARGIN, y: y + 14,
    maxWidth: 220,
  });
  drawText(ctx.page, 'Wissenschaftliches Team\nDr. Christine Haller, Dr. Clemens Striebing, Anne Spitzley, Jannick Schneider, Maike Arnold', {
    font: ctx.fonts.sansRegular, size: 10, color: C.darkText, x: MARGIN, y: y + 14,
    maxWidth: 220,
  });

  y = drawText(ctx.page, 'Kontakt\nDr. Christine Haller · christine.haller@iao.fraunhofer.de\nDr. Clemens Striebing · clemens.striebing@iao.fraunhofer.de', {
    font: ctx.fonts.sansRegular, size: 10, color: C.darkText, x: 300, y: colTop,
    maxWidth: 238,
  });
  drawText(ctx.page, 'TOP 100 wird organisiert von\ncompamedia GmbH\nNußdorfer Straße 4 · 88662 Überlingen\nTelefon 07551 94986-30\ninfo@top100.de · www.top100.de', {
    font: ctx.fonts.sansRegular, size: 10, color: C.darkText, x: 300, y: y + 14,
    maxWidth: 238,
  });

  // Disclaimer
  drawText(ctx.page,
    `Die Analyse basiert ausschließlich auf den von ${name} gemachten Angaben. Übertragungsfehler sind unwahrscheinlich, aber nicht auszuschließen. Weder die Autorinnen und Autoren noch compamedia haften für die Richtigkeit der Angaben oder Folgen von Aktivitäten, die aus der Analyse oder den Empfehlungen abgeleitet werden. Eine solche Studie dient grundsätzlich als Einstieg in die Steigerung der eigenen Innovationsfähigkeit.`,
    {
      font: ctx.fonts.sansRegular, size: 8.5, color: C.gray, x: MARGIN, y: 60,
      maxWidth: CONTENT_W,
    });
  drawFooter(ctx, 24, REPORT_TITLE, name);
}

/** S. 25: Rückseite (dunkel, statisch). */
function pageBack(ctx: PageContext, company: ScoredCompany): void {
  const name = companyName(company);
  drawText(ctx.page, 'Organisiert von compamedia GmbH · Nußdorfer Straße 4 · 88662 Überlingen', {
    font: ctx.fonts.sansRegular, size: 9, color: C.goldLight, x: MARGIN, y: 460,
    maxWidth: CONTENT_W, align: 'center',
  });
  drawText(ctx.page, 'Telefon 07551 94986-30 · info@top100.de · www.top100.de', {
    font: ctx.fonts.sansRegular, size: 9, color: C.goldLight, x: MARGIN, y: 444,
    maxWidth: CONTENT_W, align: 'center',
  });
  drawText(ctx.page, 'Wissenschaftliche Leitung: Fraunhofer-Institut für Arbeitswirtschaft und Organisation IAO', {
    font: ctx.fonts.sansRegular, size: 9, color: C.goldLight, x: MARGIN, y: 428,
    maxWidth: CONTENT_W, align: 'center',
  });
  drawFooter(ctx, 25, REPORT_TITLE, name);
}

// ---------------------------------------------------------------------------
// Hauptfunktion
// ---------------------------------------------------------------------------

/**
 * Baut das unternehmensspezifische Innovationsbilanz-PDF.
 * Assets null (Node/Tests) → Helvetica-Fallback, keine Logos.
 */
export async function buildReport(
  company: ScoredCompany,
  benchmark: ClassBenchmark | null,
  assets: ReportAssets | null,
  opts: BuildReportOptions = {}
): Promise<Uint8Array> {
  const createdAt = opts.createdAt ?? new Date();
  const doc = await PDFDocument.create();
  const fonts = await embedFonts(doc, assets);

  const { strengths, weaknesses } = strengthsWeaknesses(company, benchmark);
  const nctx: NarrativeContext = { company, benchmark, strengths, weaknesses };

  // Status-Hinweis (data_incomplete / review_required)
  const statusHint =
    company.status.status === 'data_incomplete'
      ? 'Hinweis: Für Ihr Unternehmen liegen derzeit nicht alle erforderlichen Angaben in vollständiger Form vor. Die Bewertung einzelner Module ist daher eingeschränkt.'
      : company.status.status === 'review_required'
        ? `Hinweis: ${company.status.reasons.join('; ')}.`
        : null;

  // --- Seite 1: Cover ---
  await pageCover(doc, fonts, assets, company);

  // --- Seite 2: Überblick ---
  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageToc(ctx, company);
  }

  // --- Seite 3: Vorwort ---
  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageForeword(ctx, company);
  }

  // --- Seite 4: Management Summary ---
  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageSummary(ctx, company, benchmark, nctx);
    if (statusHint) drawHintBox(ctx, statusHint, 720);
  }

  // --- Seite 5: Hebel ---
  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageLever(ctx, company, nctx);
  }

  // --- Seite 6: TOP 100 in Zahlen ---
  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageTop100Numbers(ctx, company);
  }

  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageMethodHero(ctx, company);
  }

  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageMethod(ctx, company);
  }

  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageLegendNotes(ctx, company);
  }

  {
    const page = newPage(doc, true);
    const ctx: PageContext = { doc, page, fonts, dark: true };
    pageIndexHero(ctx, company, benchmark, nctx);
  }

  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageModules(ctx, company, benchmark, nctx);
  }

  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageRadar(ctx, company, benchmark, nctx);
  }

  // --- Seiten 13–20: GF-Details (1 GF pro Vollseite) ---
  let gfPageNo = 13;
  for (const gf of GESTALTUNGSFELDER) {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageGfDetail(ctx, company, benchmark, gf.key, gfPageNo);
    gfPageNo++;
  }

  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageM2(ctx, company, nctx);
  }

  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageTopInnovation(ctx, company, nctx);
  }

  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pagePotentials(ctx, company, nctx);
  }

  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    pageContact(ctx, company, createdAt);
  }

  {
    const page = newPage(doc, true);
    const ctx: PageContext = { doc, page, fonts, dark: true };
    pageBack(ctx, company);
  }

  return doc.save();
}
