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

import { PDFDocument, rgb } from 'pdf-lib';
import type { ScoredCompany } from '../scoring/model';
import type { ClassBenchmark } from '../scoring/benchmarks';
import { M2_CATEGORIES, m2CategoryValue } from '../scoring/benchmarks';
import { GESTALTUNGSFELDER, m1ItemsByGf, type Gestaltungsfeld } from '../scoring/items';
import type { ReportAssets } from './assets';
import {
  C, MARGIN, CONTENT_W, PAGE_W, PAGE_H, toNative,
  embedFonts, newPage, drawKicker, drawH1, drawFooter, drawText,
  drawRadar, drawLegend, drawHintBox, drawLogo,
  drawVerticalIndexBar, textWidth, wrapText,
  type PageContext, type RadarAxis, type LegendItem,
} from './pdf';
import {
  gfLongLabel, gfRadarLabel, gfValue, gfBenchmark, totalScore,
  summaryNarrative, indexNarrative, modulesNarrative, m1RadarNarrative,
  gfDetailNarrative, gfIntro, m2Narrative, topInnovationNarrative, potentialsNarrative,
  leverNarrative, type NarrativeContext, type GfNarrativeInput,
} from './narrative';
import { fmtPct } from '../components/scoring/format';

export const REPORT_YEAR = 2026;
const REPORT_TITLE = `Innovationsbilanz ${REPORT_YEAR}`;
const footerRight = (name: string) => `${REPORT_TITLE} · ${name}`;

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
    x, y, size: 10, font: ctx.fonts.sansSemibold,
    color: ctx.dark ? C.white : C.gray,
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
    x, y, size: 10, font: ctx.fonts.sansSemibold,
    color: ctx.dark ? C.white : C.gray,
  });
}

/** Standard-Legende für Vergleichsgrafiken (Vorlagen-Design S. 4/12/13). */
function comparisonLegend(ctx: PageContext, x: number, y: number, symbolXs?: number[]): void {
  const items: LegendItem[] = [
    { color: C.gold, label: 'Ihr Unternehmen' },
    { color: C.green, label: 'TOP 100', line: true },
    { color: C.darkText, label: 'TOP 10', dashed: true },
  ];
  drawLegend(ctx, items, x, y, symbolXs);
}

// ---------------------------------------------------------------------------
// Seiten
// ---------------------------------------------------------------------------

/** S. 1: Cover (dunkel) — Hintergrundfoto, Logos, Titel, Firmenname, Autoren. */
async function pageCover(
  doc: PDFDocument,
  fonts: Awaited<ReturnType<typeof embedFonts>>,
  assets: ReportAssets | null,
  company: ScoredCompany
): Promise<void> {
  const page = newPage(doc, true);
  const ctx: PageContext = { doc, page, fonts, dark: true };
  const name = companyName(company);

  // Hintergrundfoto ganzseitig (Vorlage S. 1: Full-Page-Render mit gebackenen
  // Logos, Chips und Gold-Balken), Fallback: dunkler Grund (newPage zeichnet
  // bereits schwarz) + SVG-Logos als Notbehelf.
  let hasBg = false;
  if (assets?.coverBg) {
    try {
      const img = await doc.embedPng(assets.coverBg);
      // Vorlage: Bild 629×876pt, Seite 595×842 → Überstand je ~17pt.
      const overX = (img.width * (PAGE_H / img.height) - PAGE_W) / 2;
      const overY = (img.height * (PAGE_W / img.width) - PAGE_H) / 2;
      const w = PAGE_W + 2 * Math.max(0, overX);
      const h = PAGE_H + 2 * Math.max(0, overY);
      page.drawImage(img, {
        x: -Math.max(0, overX),
        y: toNative(PAGE_H + Math.max(0, overY)),
        width: w,
        height: h,
      });
      hasBg = true;
    } catch {
      // Bild defekt → dunkler Grund bleibt.
    }
  }
  if (!hasBg) {
    // Fallback ohne Hintergrundbild: Logos + Gold-Balken selbst zeichnen.
    await drawLogo(ctx, assets?.top100Dark ?? null, MARGIN, 57, 83, 74);
    await drawLogo(ctx, assets?.iaoDark ?? null, MARGIN, 784, 92, 24.5);
    page.drawRectangle({
      x: MARGIN,
      y: toNative(586 + 2.8),
      width: 42,
      height: 2.8,
      color: C.gold,
    });
  }

  // Titelblock unten links (Vorlage S. 1: Titel 44pt Serif weiß, Firma 19pt
  // goldLight). Auto-Fit: ab 44pt in 1pt-Schritten verkleinern, bis der Titel
  // einzeilig in die Inhaltsbreite passt (unsere Serif ist breiter als Macklin).
  let titleSize = 44;
  while (titleSize > 36 && textWidth(REPORT_TITLE, fonts.serifRegular, titleSize) > CONTENT_W) {
    titleSize -= 1;
  }
  drawText(page, REPORT_TITLE, {
    font: fonts.serifRegular, size: titleSize, color: C.white, x: MARGIN,
    y: 618 + 0.287 * titleSize,
    maxWidth: CONTENT_W,
  });
  drawText(page, name, {
    font: fonts.serifRegular, size: 19, color: C.goldLight, x: MARGIN, y: 680,
    maxWidth: CONTENT_W,
  });

  // Credits unten (Vorlage S. 1): links Institut, rechts Autoren
  // (rechtsbündig)
  drawText(page, 'Wissenschaftlich geleitet vom', {
    font: fonts.sansRegular, size: 8, color: C.white, x: MARGIN, y: 770,
  });
  drawText(page, 'Autorinnen und Autoren', {
    font: fonts.sansRegular, size: 7, color: C.white, x: MARGIN, y: 770,
    maxWidth: CONTENT_W, align: 'right',
  });
  drawText(page, 'Prof. Dr. habil. Katharina Hölzle', {
    font: fonts.sansRegular, size: 7, color: C.white, x: MARGIN, y: 779.5,
    maxWidth: CONTENT_W, align: 'right',
  });
  drawText(page, 'Dr. Christine Haller · Dr. Clemens Striebing', {
    font: fonts.sansRegular, size: 7, color: C.white, x: MARGIN, y: 789,
    maxWidth: CONTENT_W, align: 'right',
  });
}

/** S. 2: Überblick / Inhaltsverzeichnis mit dynamischen Seitenzahlen. */
async function pageToc(
  ctx: PageContext,
  company: ScoredCompany,
  assets: ReportAssets | null,
): Promise<void> {
  const name = companyName(company);
  const { page, fonts } = ctx;
  const doc = page.doc;

  // Hintergrund ganzseitig (Vorlage S. 2: grüner Grund, Gold-Balken und
  // Grafik gebacken). Gold-Balken des Kickers liegt im Bild → Kicker-Text
  // direkt zeichnen (ohne zweiten Balken).
  if (assets?.bgToc) {
    try {
      const img = await doc.embedPng(assets.bgToc);
      page.drawImage(img, { x: 0, y: toNative(PAGE_H), width: PAGE_W, height: PAGE_H });
    } catch {
      // Fallback: dunkler Grund (newPage zeichnet bereits schwarz).
    }
  }
  drawText(page, REPORT_TITLE, {
    font: fonts.sansBold, size: 9.5, color: C.gold, x: MARGIN, y: 74 - 0.14,
    maxWidth: CONTENT_W,
  });
  drawText(page, 'Überblick', {
    font: fonts.serifRegular, size: 30, color: C.white, x: MARGIN, y: 90 - 0.015 * 30,
    maxWidth: CONTENT_W,
  });

  // Drei Ebenen (Vorlage S. 2): Haupt 20pt Serif weiß x=150, Sub 12pt Sans
  // x=168, SubSub 10.5pt Sans-Light x=186. Seitenzahlen 9.5pt Sans-Bold gold,
  // rechtsbündig (x=83.4, maxWidth=40); Zahl-y = Text-y + 8 (Haupt) bzw. +3.
  const tocNum = (pageNo: number, y: number, dy: number): void => {
    drawText(page, String(pageNo).padStart(2, '0'), {
      font: fonts.sansBold, size: 9.5, color: C.gold, x: 83.4, y: y + dy,
      maxWidth: 40, align: 'right',
    });
  };
  const main = (label: string, pageNo: number, y: number, lines = 1): void => {
    drawText(page, label, {
      font: fonts.serifRegular, size: 20, color: C.white, x: 150, y,
      maxWidth: PAGE_W - MARGIN - 150, leading: 20,
    });
    tocNum(pageNo, y, 8);
    if (lines > 1) y += 20 * (lines - 1);
  };
  const sub = (label: string, pageNo: number, y: number): void => {
    drawText(page, label, {
      font: fonts.sansRegular, size: 12, color: C.white, x: 168, y,
      maxWidth: PAGE_W - MARGIN - 168,
    });
    tocNum(pageNo, y, 3);
  };
  const subsub = (label: string, pageNo: number, y: number): void => {
    drawText(page, label, {
      font: fonts.sansLight, size: 10.5, color: C.white, x: 186, y,
      maxWidth: PAGE_W - MARGIN - 186,
    });
    tocNum(pageNo, y, 3);
  };

  main('Vorwort der wissenschaftlichen Leiterin', 3, 198);
  main('Management Summary', 4, 249);
  main(`Die innovativsten Unternehmen des\nMittelstands ${REPORT_YEAR}`, 6, 300, 2);
  main('TOP 100-Innovationsanalyse©', 7, 376);
  sub('Methodisches Vorgehen der TOP 100-Innovationsanalyse©', 8, 415);
  sub('Ihr Ergebnis der Innovationsanalyse', 10, 439);
  subsub('Innovationsmanagement', 12, 463);
  subsub('Innovationskennzahlen', 21, 485);
  subsub('TOP-Innovation', 22, 507);
  sub('Ihre Entwicklungspotenziale', 23, 529);
  main('Kontakt', 24, 573);

  drawFooter(ctx, 2, 'Überblick', footerRight(name));
}

/** S. 3: Vorwort (statischer Text aus der Vorlage). */
async function pageForeword(
  ctx: PageContext,
  company: ScoredCompany,
  assets: ReportAssets | null,
): Promise<void> {
  const name = companyName(company);
  drawKicker(ctx, 'Vorwort');
  drawH1(ctx, 'Vorwort der wissenschaftlichen\nLeiterin', 90);

  // Foto rechts (Vorlage S. 3): x=356, y=185.6, w=182.6, h=228.2
  if (assets?.hoenzle) {
    await drawLogo(ctx, assets.hoenzle, 356, 185.6, 182.6, 228.2);
  }

  // Intro-Absatz 12pt (Vorlage: 3 Zeilen, Leading 17, maxWidth ≈ 266)
  const intro =
    'Mit Ihrer Teilnahme an TOP 100 haben Sie sich einer der anspruchsvollsten Analysen der Innovationsfähigkeit im deutschen Mittelstand gestellt.';
  const endIntro = drawText(ctx.page, intro, {
    font: ctx.fonts.sansRegular, size: 12, color: C.darkText, x: MARGIN, y: 186,
    maxWidth: 266, leading: 17,
  });

  // Body 10.5pt Light (Vorlage: ab y=246.6, Leading 15.5, maxWidth ≈ 272)
  const body =
    'Allein die Beantwortung des Fragebogens ist eine intensive Auseinandersetzung mit dem eigenen Innovationsmanagement – und damit bereits ein erster Impuls für mehr Innovationskraft.\n' +
    'Die vorliegende Innovationsbilanz macht diese Auseinandersetzung sichtbar. Sie zeigt Ihnen auf wissenschaftlicher Grundlage, wo Ihr Unternehmen heute steht: in Ihrem Innovationsmanagement, bei Ihren Innovationskennzahlen und mit Ihrer wichtigsten Innovation der vergangenen Jahre. Der Vergleich mit den TOP 100 und den TOP 10 Ihrer Größenklasse macht Stärken greifbar und lenkt den Blick auf ungenutzte Potenziale.\n' +
    'Unser Ziel ist es, Ihnen nicht nur eine Bewertung, sondern konkrete Anhaltspunkte für die nächsten Schritte an die Hand zu geben. Nutzen Sie die Ergebnisse als Grundlage für den Dialog in Ihrem Team – denn Innovation ist kein Zufallsprodukt, sondern das Ergebnis systematischer Arbeit.\n' +
    'Ich wünsche Ihnen eine aufschlussreiche Lektüre und viel Erfolg auf Ihrem weiteren Weg.';
  const bodyEnd = drawText(ctx.page, body, {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: endIntro + 4,
    maxWidth: 272, leading: 15.5,
  });

  // Signatur unten (Vorlage S. 3): dynamisch nach Body-Ende, min. Vorlagenposition
  const sigY = Math.max(538.1, bodyEnd + 8);
  drawText(ctx.page, 'Ihre', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: sigY,
  });
  drawText(ctx.page, 'Katharina Hölzle', {
    font: ctx.fonts.sansBold, size: 8.5, color: C.darkText, x: MARGIN, y: sigY + 59.5,
  });
  drawFooter(ctx, 3, 'Vorwort', footerRight(name));
}

/** S. 4: Management Summary — Thermometer, Dreiecks-Radar, Narrative. */
function pageSummary(ctx: PageContext, company: ScoredCompany, bench: ClassBenchmark | null, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Management Summary');
  drawH1(ctx, `Ergebnisse von\n${name}`, 90);

  // Kicker-Labels nebeneinander (Vorlage: beide 9.5pt gold Bold, bbox top 186)
  drawText(ctx.page, 'Ihr Gesamtscore', {
    font: ctx.fonts.sansBold, size: 9.5, color: C.gold, x: MARGIN, y: 185.86,
  });
  drawText(ctx.page, 'Ihre Innovationsanalyse im Überblick', {
    font: ctx.fonts.sansBold, size: 9.5, color: C.gold, x: 300, y: 185.86,
  });

  // Linke Spalte: Thermometer + Großzahl (Vorlage S. 4)
  const total = totalScore(company);
  const bar = drawVerticalIndexBar(ctx, {
    x: 60.7, y: 212, width: 48, height: 300,
    value: total, top100: bench?.top100Mean ?? null, top10: bench?.top10Mean ?? null,
    labelX: 132.7,
  });
  // Großzahl an der Fill-Oberkante ausrichten, aber unterhalb der Marker-Labels halten
  const numberCursor = bar.fillTop !== null
    ? Math.min(Math.max(bar.fillTop + 20.6, bar.lowestLabelBottom + 24.4), 400)
    : 252;
  drawBigNumber(ctx, total, 132.7, numberCursor, 64, C.gold);
  drawText(ctx.page, 'Innovationsindex Ihres Unternehmens', {
    font: ctx.fonts.sansSemibold, size: 10, color: C.gray, x: 132.7, y: numberCursor + 42.2,
  });

  // Rechte Spalte: Dreiecks-Radar (Vorlage S. 4: Zentrum (410,360), r=112)
  const mods = moduleValues(company);
  drawRadar(ctx, {
    cx: 410, cy: 360, radius: 112, labelSize: 10,
    axes: [
      { label: 'Innovationsmanagement', value: mods.m1, benchmark: bench?.m1Mean ?? null, top10: bench?.m1Top10 ?? null, labelDy: 4.74 },
      { label: 'Innovationskennzahlen', value: mods.m2, benchmark: bench?.m2Mean ?? null, top10: bench?.m2Top10 ?? null, labelDy: 4.85 },
      { label: 'TOP-Innovation', value: mods.m3, benchmark: bench?.m3Mean ?? null, top10: bench?.m3Top10 ?? null, labelAnchor: 'left', labelDy: 4.85 },
    ],
  });
  comparisonLegend(ctx, MARGIN, 471.85, [300, 400, 480]);

  // Trennlinie (Vorlage S. 4)
  ctx.page.drawLine({
    start: { x: MARGIN, y: toNative(540) },
    end: { x: 538.6, y: toNative(540) },
    thickness: 0.5, color: C.frame,
  });

  drawText(ctx.page, 'Ihre Ergebnisse', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText, x: MARGIN, y: 559.85,
  });
  drawText(ctx.page, summaryNarrative(nctx), {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 577.35,
    maxWidth: 284, leading: 15.5,
  });
  drawFooter(ctx, 4, 'Management Summary', footerRight(name));
}

/** S. 5: Hebel-Seite — Ausblick auf das Folgejahr. */
async function pageLever(
  ctx: PageContext,
  company: ScoredCompany,
  nctx: NarrativeContext,
  assets: ReportAssets | null,
): Promise<void> {
  const name = companyName(company);
  const { page, fonts } = ctx;
  const doc = page.doc;

  // Kicker + H1 (Vorlage: Gold-Balken gezeichnet, Titel 30pt Serif)
  drawKicker(ctx, 'Management Summary');
  drawH1(ctx, `Potenzial von ${name}`, 90, 30);

  // Kicker 2 + zweispaltiges Narrative (Vorlage: 12pt Sans, Leading 17, Spaltenbreite 240)
  drawText(page, 'Ihre Entwicklungspotenziale', {
    font: fonts.sansBold, size: 9.5, color: C.gold, x: MARGIN, y: 186 - 0.14,
    maxWidth: CONTENT_W,
  });
  const narrative = leverNarrative(nctx, REPORT_YEAR);
  const leftLines = wrapText(narrative, fonts.sansRegular, 12, 240);
  const half = Math.ceil(leftLines.length / 2);
  drawText(page, leftLines.slice(0, half).join('\n'), {
    font: fonts.sansRegular, size: 12, color: C.darkText, x: MARGIN, y: 210,
    maxWidth: 240, leading: 17,
  });
  drawText(page, leftLines.slice(half).join('\n'), {
    font: fonts.sansRegular, size: 12, color: C.darkText, x: 309.6, y: 210,
    maxWidth: 240, leading: 17,
  });

  // Band (Vorlage: Full-Bleed y=556–780, Grafik gebacken)
  if (assets?.bandLever) {
    try {
      const img = await doc.embedPng(assets.bandLever);
      page.drawImage(img, { x: 0, y: toNative(780), width: PAGE_W, height: 224 });
    } catch {
      // Fallback: schlichter dunkelgrüner Band
      page.drawRectangle({
        x: 0, y: toNative(780), width: PAGE_W, height: 224, color: C.greenDark,
      });
    }
  } else {
    page.drawRectangle({
      x: 0, y: toNative(780), width: PAGE_W, height: 224, color: C.greenDark,
    });
  }

  // Band-Texte (Vorlage: H1 30pt Serif weiß, Body 10,5pt SansLight weiß, Jahreszahl 76pt goldLight)
  drawText(page, 'Auf dem Weg zum TOP-Innovator', {
    font: fonts.serifRegular, size: 30, color: C.white, x: MARGIN, y: 596,
    maxWidth: 300,
  });
  drawText(page,
    'Mit den richtigen Impulsen steigern Sie Ihre Innovationsfähigkeit gezielt – und stellen sich im nächsten Jahrgang erneut dem Vergleich mit den Besten.',
    {
      font: fonts.sansLight, size: 10.5, color: C.white, x: MARGIN, y: 646,
      maxWidth: 310, leading: 15.5,
    });
  drawText(page, String(REPORT_YEAR + 1), {
    font: fonts.serifRegular, size: 76, color: C.goldLight, x: 369.6, y: 660,
    maxWidth: 169, align: 'right',
  });
  drawFooter(ctx, 5, 'Management Summary', footerRight(name));
}

/** S. 6: TOP 100 in Zahlen (statisch, Jahreszahlen angepasst). */
async function pageTop100Numbers(
  ctx: PageContext,
  company: ScoredCompany,
  assets: ReportAssets | null,
): Promise<void> {
  const name = companyName(company);
  const { page, fonts } = ctx;
  const doc = page.doc;

  drawKicker(ctx, 'Management Summary');
  drawH1(ctx, 'TOP 100-Wettbewerb in Zahlen', 90, 30);

  // Vier Boxen (Vorlage): dunkelgrün, beige, Foto (dunkel), dunkelgrün
  page.drawRectangle({ x: 56.7, y: toNative(380), width: 235.9, height: 194, color: C.greenDark });
  page.drawRectangle({ x: 56.7, y: toNative(584), width: 235.9, height: 194, color: C.offWhite });
  page.drawRectangle({ x: 302.6, y: toNative(482), width: 236, height: 296, color: C.darkText });
  page.drawRectangle({ x: 302.6, y: toNative(780), width: 236, height: 288, color: C.greenDark });

  // Links oben: Text + Jahreszahl
  drawText(page, 'Auf der Suche nach den TOP-Innovatoren', {
    font: fonts.sansRegular, size: 12, color: C.white, x: 72.7, y: 202, maxWidth: 200,
  });
  drawText(page, String(REPORT_YEAR), {
    font: fonts.serifRegular, size: 76, color: C.goldLight, x: 72.7, y: 282, maxWidth: 200,
  });

  // Links unten (beige): Grafik 1993 + Text
  if (assets?.graphic1993) {
    try {
      const img = await doc.embedPng(assets.graphic1993);
      page.drawImage(img, { x: 72.7, y: toNative(476.1), width: 80, height: 64.1 });
    } catch { /* Grafik optional */ }
  }
  drawText(page, 'zeichnet seit', {
    font: fonts.sansRegular, size: 12, color: C.darkText, x: 160, y: 416,
  });
  drawText(page, '1993', {
    font: fonts.serifRegular, size: 30, color: C.gold, x: 160, y: 436,
  });
  drawText(page, 'Unternehmen aus.', {
    font: fonts.sansRegular, size: 12, color: C.darkText, x: 160, y: 478,
  });

  // Unter der Beige-Box: Fraunhofer-Verweis + IAO-Logo
  drawText(page, 'Wissenschaftlich geleitet vom', {
    font: fonts.sansRegular, size: 12, color: C.darkText, x: 72.7, y: 610,
  });
  if (assets?.iaoLogo) {
    try {
      const img = await doc.embedPng(assets.iaoLogo);
      page.drawImage(img, { x: 72.7, y: toNative(709.1), width: 170, height: 45.1 });
    } catch { /* Logo optional */ }
  }

  // Rechts oben: Foto + Kicker
  if (assets?.top100Photo) {
    try {
      const img = await doc.embedPng(assets.top100Photo);
      page.drawImage(img, { x: 302.6, y: toNative(482), width: 236, height: 296 });
    } catch { /* Foto optional */ }
  }
  drawText(page, `TOP-Innovatoren ${REPORT_YEAR - 1}`, {
    font: fonts.sansBold, size: 9.5, color: C.gold, x: 318.6, y: 200 - 0.14, maxWidth: 200,
  });

  // Rechts unten: 4.000+ Zahl
  drawText(page, '4.000+', {
    font: fonts.serifRegular, size: 64, color: C.gold, x: 318.6, y: 620, maxWidth: 200,
  });
  drawText(page, 'kleine und mittelständische Unternehmen', {
    font: fonts.sansRegular, size: 12, color: C.white, x: 318.6, y: 704, maxWidth: 200,
  });
  drawText(page, 'bereits analysiert.', {
    font: fonts.sansRegular, size: 12, color: C.white, x: 318.6, y: 721, maxWidth: 200,
  });

  drawFooter(ctx, 6, 'Management Summary', footerRight(name));
}

/** S. 7: Methodik-Hero (dunkel, statisch). */
async function pageMethodHero(
  ctx: PageContext,
  company: ScoredCompany,
  assets: ReportAssets | null,
): Promise<void> {
  const name = companyName(company);
  const { page, fonts } = ctx;
  const doc = page.doc;

  // Hintergrund ganzseitig (Vorlage S. 7: grüner Divider, Grafik gebacken).
  if (assets?.bgDivider) {
    try {
      const img = await doc.embedPng(assets.bgDivider);
      page.drawImage(img, { x: 0, y: toNative(PAGE_H), width: PAGE_W, height: PAGE_H });
    } catch {
      // Fallback: dunkler Grund (newPage zeichnet bereits schwarz).
    }
  }

  // Textblock unten (Vorlage): Kicker y=514, Titel 44pt zweizeilig y=532/582.
  drawText(page, 'Methodik der Innovationsanalyse', {
    font: fonts.sansBold, size: 9.5, color: C.gold, x: MARGIN, y: 514 - 0.14,
    maxWidth: CONTENT_W,
  });
  drawText(page, 'TOP 100-\nInnovationsanalyse©', {
    font: fonts.serifRegular, size: 44, color: C.white, x: MARGIN, y: 532,
    maxWidth: CONTENT_W, leading: 50,
  });
  drawFooter(ctx, 7, 'Methodik der Innovationsanalyse', footerRight(name));
}

/** S. 8: Methodik — Der Innovationsindex und die drei Module (statisch). */
function pageMethod(ctx: PageContext, company: ScoredCompany): void {
  const name = companyName(company);
  const { page, fonts } = ctx;

  drawKicker(ctx, 'Methodik der Innovationsanalyse');
  drawH1(ctx, 'Der Innovationsindex', 90, 30);

  // Absatz 1 (Vorlage: 10,5pt SansLight, Leading 15,5, y=186–365,5)
  const para1 =
    'Im Rahmen des TOP 100-Wettbewerbs wird die Innovationsfähigkeit der teilnehmenden Unternehmen umfassend untersucht. Wer TOP 100-Innovator werden möchte, durchläuft ein wissenschaftlich fundiertes Auswahlverfahren, in dem die Innovationsfähigkeit ganzheitlich betrachtet und überprüft wird.\n' +
    'Das aktuelle Bewertungsverfahren der TOP 100-Innovationsanalyse© wurde vom Team des Fraunhofer IAO unter der Leitung von Prof. Dr. habil. Katharina Hölzle erarbeitet. Auf Basis des aktuellen Stands der internationalen Innovationsforschung, fortlaufender Untersuchungen und der Erfahrung vieler Jahre mit Innovationsfähigkeitsbewertung wird die Innovationsanalyse stetig weiterentwickelt.\n' +
    'Im Fokus der Analyse stehen drei Bereiche: Ihr Innovationsmanagement, Ihre Innovationskennzahlen und Ihre TOP-Innovation der letzten Jahre. Dieser Dreiklang liefert einen ganzheitlichen und umfassenden Überblick über das Innovationspotenzial Ihres Unternehmens. In die Analyse fließen insgesamt über 80 verschiedene Kennzahlen und Indikatoren ein.';
  drawText(page, para1, {
    font: fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 186,
    maxWidth: CONTENT_W, leading: 15.5,
  });

  // Kicker 2 + Absatz 2
  drawText(page, 'Die drei Module des Innovationsindex', {
    font: fonts.sansBold, size: 9.5, color: C.gold, x: MARGIN, y: 374 - 0.14,
    maxWidth: CONTENT_W,
  });
  drawText(page,
    'Der Innovationserfolg des Unternehmens wird ganzheitlich in einem Innovationsindex für Innovationsfähigkeit dargestellt. Der Innovationsindex setzt sich aus drei unterschiedlich gewichteten Modulen zusammen.',
    {
      font: fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 392,
      maxWidth: CONTENT_W, leading: 15.5,
    });

  // Graues Label + Gold-Quadrat (Vorlage: [293.6,448,301.6,456])
  drawText(page, 'Ihr Innovationsindex im TOP 100-Wettbewerb', {
    font: fonts.sansSemibold, size: 10, color: C.gray, x: 200.5, y: 430,
    maxWidth: 300,
  });
  page.drawRectangle({ x: 293.6, y: toNative(456), width: 8, height: 8, color: C.gold });

  // Modul-Balken (Vorlage: y=526–586, Breiten 286,1 / 131,9 / 57,8, 3pt-Lücken)
  page.drawRectangle({ x: 56.7, y: toNative(586), width: 286.1, height: 60, color: C.greenDark });
  page.drawRectangle({ x: 345.8, y: toNative(586), width: 131.9, height: 60, color: C.green });
  page.drawRectangle({ x: 480.8, y: toNative(586), width: 57.8, height: 60, color: C.gold });

  // Gold-Quadrate 5×5 über den Balken (Vorlage: y=520–525)
  page.drawRectangle({ x: 197.3, y: toNative(525), width: 5, height: 5, color: C.gold });
  page.drawRectangle({ x: 409.3, y: toNative(525), width: 5, height: 5, color: C.gold });
  page.drawRectangle({ x: 507.2, y: toNative(525), width: 5, height: 5, color: C.gold });

  // Weiße Labels in den Balken (Vorlage: y=569,9)
  drawText(page, 'Innovationsmanagement', {
    font: fonts.sansSemibold, size: 10, color: C.white, x: 64.7, y: 569.9, maxWidth: 270,
  });
  drawText(page, 'Innovationskennzahlen', {
    font: fonts.sansSemibold, size: 10, color: C.white, x: 353.8, y: 569.9, maxWidth: 120,
  });
  drawText(page, 'TOP-\nInnovation', {
    font: fonts.sansSemibold, size: 10, color: C.white, x: 485.8, y: 559.9, maxWidth: 50,
    leading: 10,
  });

  // Unterstriche (Vorlage: y=596–599)
  page.drawRectangle({ x: 56.7, y: toNative(599), width: 147.3, height: 3, color: C.greenDark });
  page.drawRectangle({ x: 224, y: toNative(599), width: 147.3, height: 3, color: C.green });
  page.drawRectangle({ x: 391.3, y: toNative(599), width: 147.3, height: 3, color: C.gold });

  // Drei Beschreibungsspalten (Vorlage: 10,5pt SansLight, Leading 15,5, ab y=606)
  const col1 =
    'Das Modul »Innovationsmanagement« erfasst Erfolgsfaktoren für ein exzellentes, ganzheitliches Innovationsmanagement. Das Modul umfasst acht Gestaltungsfelder von der Innovationsstrategie und Innovationsplanung über die Innovationsorganisation bis zur Innovationskultur Ihres Unternehmens.';
  const col2 =
    'Das Modul »Innovationskennzahlen« umfasst ein differenziertes Kennzahlenset zu Wirkung und Erfolg Ihrer Innovationen und Ihrem Unternehmen. Für verschiedene Innovationsarten – wie Produkt-, Dienstleistungs-, Prozess- und Geschäftsmodellinnovationen – werden wirtschaftliche Kennzahlen erfasst.';
  const col3 =
    'Das Modul »TOP-Innovation« betrachtet die wichtigste Innovation Ihres Unternehmens aus den Jahren 2023 bis 2025. In die Analyse und Bewertung fließt ihre Wirksamkeit im Vergleich zu Innovationen anderer TOP 100-Teilnehmer ein.';
  drawText(page, col1, {
    font: fonts.sansLight, size: 10.5, color: C.darkText, x: 56.7, y: 606,
    maxWidth: 160, leading: 15.5,
  });
  drawText(page, col2, {
    font: fonts.sansLight, size: 10.5, color: C.darkText, x: 224, y: 606,
    maxWidth: 160, leading: 15.5,
  });
  drawText(page, col3, {
    font: fonts.sansLight, size: 10.5, color: C.darkText, x: 391.3, y: 606,
    maxWidth: 147.3, leading: 15.5,
  });

  drawFooter(ctx, 8, 'Methodik der Innovationsanalyse', footerRight(name));
}

/** S. 9: Erläuterungen und Interpretationshilfe (statisch). */
function pageLegendNotes(ctx: PageContext, company: ScoredCompany): void {
  const name = companyName(company);
  const { page, fonts } = ctx;

  drawKicker(ctx, 'Methodik der Innovationsanalyse');
  drawH1(ctx, 'Erläuterungen und\nInterpretationshilfe', 90, 30);

  // Drei Beige-Boxen mit Größenklassen (Vorlage: [56.7/222/387.3, 186, 151,3×64])
  const classes: [number, string, string, string][] = [
    [56.7, 'A', 'Größenklasse A · bis inkl. 50', 'Beschäftigte'],
    [222, 'B', 'Größenklasse B · 51 bis 200', 'Beschäftigte'],
    [387.3, 'C', 'Größenklasse C · ab 201', 'Beschäftigte'],
  ];
  for (const [x, k, l1, l2] of classes) {
    page.drawRectangle({ x, y: toNative(250), width: 151.3, height: 64, color: C.offWhite });
    drawText(page, k, {
      font: fonts.serifRegular, size: 28, color: C.gold, x: x + 14, y: 196, maxWidth: 30,
    });
    drawText(page, l1, {
      font: fonts.sansSemibold, size: 10, color: C.gray, x: x + 14, y: 225.2, maxWidth: 140,
    });
    drawText(page, l2, {
      font: fonts.sansSemibold, size: 10, color: C.gray, x: x + 14, y: 235.2, maxWidth: 140,
    });
  }

  // Linke Spalte: Fließtext (Vorlage: 10,5pt SansLight, Leading 15,5, ab y=280, Breite ~226)
  const body =
    'Jedes TOP 100-Unternehmen hat die TOP 100-Innovationsanalyse© mit Auszeichnung bestanden. Die Ermittlung der TOP 100 des deutschen Mittelstands erfolgt in drei Größenklassen: A (bis inkl. 50 Beschäftigte), B (51 bis 200 Beschäftigte), C (ab 201 Beschäftigte). Der TOP 100-Fragebogen erlaubt eine detaillierte Analyse der Innovationsfähigkeit und einen umfassenden Vergleich innerhalb der Größenklassen.\n' +
    'Zur Ermittlung der TOP 100 wird aus allen Indikatoren und Kennzahlen ein Innovationsindex gebildet. Die maximal hundert Unternehmen pro Größenklasse, die unter allen Bewerbern den höchsten Innovationsindex erreichen, werden in den Kreis der besonders innovativen TOP 100-Unternehmen aufgenommen und dürfen das Prädikat TOP 100 führen.\n' +
    'Die Innovationsbilanz liefert eine individuelle Stärken- und Schwächenanalyse sowie einen Vergleich zu den TOP 100- und den TOP 10-Unternehmen desselben Jahrgangs.\n' +
    'Alleine die Beantwortung des TOP 100-Fragebogens und damit die differenzierte Auseinandersetzung mit dem eigenen Innovationsmanagement liefert bereits wichtige Impulse zur Steigerung der eigenen Innovationsfähigkeit.';
  drawText(page, body, {
    font: fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 280,
    maxWidth: 226, leading: 15.5,
  });

  // Rechte Spalte: Innovation Power Bar (Vorlage: x=316)
  drawText(page, 'Innovation Power Bar', {
    font: fonts.sansSemibold, size: 10.5, color: C.darkText, x: 316, y: 280,
  });
  drawText(page,
    'Der Innovationsindex Ihrer Innovationsfähigkeit, wie auch die Werte der drei Module, werden in sogenannten Innovation Power Bars dargestellt. Diese zeigen, zu wie viel Prozent Ihr Akku für Innovationsfähigkeit gefüllt ist. Anhand der Innovation Power Bars ist außerdem ein Vergleich mit den anderen TOP 100-Innovatoren sowie ein Vergleich mit den TOP 10-Unternehmen möglich.',
    {
      font: fonts.sansLight, size: 10.5, color: C.darkText, x: 316, y: 297.5,
      maxWidth: 222, leading: 15.5,
    });

  // Farbskala (Vorlage: 6 Balken x=320, Breite 34, y=478–778)
  const scale: [string, number, number][] = [
    ['#00463F', 478, 507.2], ['#00796F', 508.8, 537.2], ['#00A79D', 538.8, 597.2],
    ['#AE9370', 598.8, 657.2], ['#D4C3A6', 658.8, 717.2], ['#BDB8B0', 718.8, 778],
  ];
  const scaleLabels = ['> 90 %', '> 80 %', '< 80 %', '< 60 %', '< 40 %', '< 20 %'];
  const labelYs = [488, 518, 563, 623, 683, 743];
  scale.forEach(([hex, y0, y1], i) => {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    page.drawRectangle({
      x: 320, y: toNative(y1), width: 34, height: y1 - y0,
      color: rgb(r, g, b),
    });
    drawText(page, scaleLabels[i], {
      font: fonts.sansSemibold, size: 10, color: C.gray, x: 364, y: labelYs[i], maxWidth: 60,
    });
  });

  // Beispiel-Bar (Vorlage: Track [456,478,488,778] Beige, Füllung [456,562,488,778] Teal = 72 %)
  drawText(page, 'Beispiel', {
    font: fonts.sansSemibold, size: 10, color: C.gray, x: 440, y: 458, maxWidth: 60,
  });
  page.drawRectangle({ x: 456, y: toNative(778), width: 32, height: 300, color: C.offWhite });
  page.drawRectangle({ x: 456, y: toNative(778), width: 32, height: 216, color: C.teal });
  // Marker: TOP 10 (93 %) dunkel, TOP 100 (81 %) grün
  page.drawRectangle({ x: 508, y: toNative(500.5), width: 3, height: 3, color: C.darkText });
  page.drawRectangle({ x: 508, y: toNative(536.5), width: 3, height: 3, color: C.green });
  drawText(page, 'TOP 10', {
    font: fonts.sansSemibold, size: 10, color: C.gray, x: 500, y: 486, maxWidth: 40,
  });
  drawText(page, 'TOP 100', {
    font: fonts.sansSemibold, size: 10, color: C.gray, x: 500, y: 522, maxWidth: 40,
  });

  drawFooter(ctx, 9, 'Methodik der Innovationsanalyse', footerRight(name));
}

/** S. 10: Innovationsindex-Hero (dunkel) — Thermometer + Großzahl + Narrative. */
async function pageIndexHero(
  ctx: PageContext,
  company: ScoredCompany,
  bench: ClassBenchmark | null,
  nctx: NarrativeContext,
  assets: ReportAssets | null,
): Promise<void> {
  const name = companyName(company);
  const { page, fonts } = ctx;

  // Hintergrund (Logos/Boxen/Gold-Divider gebacken, Bar-Region frei)
  let bgDrawn = false;
  if (assets?.bgIndex) {
    try {
      const png = await ctx.doc.embedPng(assets.bgIndex);
      page.drawImage(png, { x: 0, y: 0, width: PAGE_W, height: PAGE_H });
      bgDrawn = true;
    } catch { /* Fallback: dunkelgrüner Hintergrund */ }
  }
  if (!bgDrawn) {
    page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: C.greenDark });
  }

  // Kicker-Text direkt (Gold-Balken ist im Hintergrund gebacken)
  drawText(page, 'Ihr Ergebnis der Innovationsanalyse', {
    font: fonts.sansBold, size: 9.5, color: C.gold, x: MARGIN, y: 74 - 0.14,
    maxWidth: CONTENT_W,
  });
  // Titel zweizeilig 44pt (Vorlage: y=92/142)
  drawText(page, 'Ihr Innovations-\nindex', {
    font: fonts.serifRegular, size: 44, color: C.white, x: MARGIN, y: 92,
    maxWidth: CONTENT_W, leading: 50,
  });

  // Eigene vertikale Bar n. Vorlage: Track [406,144,460,736] weiß@20 %, Füllung Gold von unten
  const barX = 406, barTop = 144, barW = 54, barBottom = 736;
  const barH = barBottom - barTop;
  page.drawRectangle({
    x: barX, y: toNative(barBottom), width: barW, height: barH,
    color: rgb(63 / 255, 156 / 255, 147 / 255),
  });
  const score = totalScore(company) ?? 0;
  const fillH = (Math.min(100, Math.max(0, score)) / 100) * barH;
  page.drawRectangle({
    x: barX, y: toNative(barBottom), width: barW, height: fillH, color: C.gold,
  });

  // Marker + Labels (Vorlage: Quadrate [480,183.9]/[480,255], Labels x=486)
  const markerY = (pct: number) => barBottom - (Math.min(100, Math.max(0, pct)) / 100) * barH;
  const t10 = bench?.top10Mean ?? null;
  if (t10 !== null) {
    const my = markerY(t10);
    page.drawRectangle({ x: 480, y: toNative(my + 3), width: 3, height: 3, color: C.white });
    drawText(page, `TOP 10 · ${Math.round(t10)} %`, {
      font: fonts.sansSemibold, size: 10, color: C.white, x: 486, y: my - 3.1, maxWidth: 100,
    });
  }
  const t100 = bench?.top100Mean ?? null;
  if (t100 !== null) {
    const my = markerY(t100);
    page.drawRectangle({ x: 480, y: toNative(my + 3), width: 3, height: 3, color: C.goldLight });
    drawText(page, `TOP 100 · ${Math.round(t100)} %`, {
      font: fonts.sansSemibold, size: 10, color: C.white, x: 486, y: my - 3.1, maxWidth: 100,
    });
  }
  // Großzahl + Label (Vorlage: 76pt GoldHell y=250, Label y=318.5)
  drawText(page, `${Math.round(score)} %`, {
    font: fonts.serifRegular, size: 76, color: C.goldLight, x: MARGIN, y: 250,
    maxWidth: 330,
  });
  drawText(page, 'Innovationsindex Ihres Unternehmens', {
    font: fonts.sansSemibold, size: 10, color: C.white, x: MARGIN, y: 318.5, maxWidth: 330,
  });

  // Body unten (Vorlage: 10,5pt SansLight weiß, y=712.4, Leading 15,5)
  drawText(page, indexNarrative(nctx), {
    font: fonts.sansLight, size: 10.5, color: C.white, x: MARGIN, y: 712.4,
    maxWidth: 341, leading: 15.5,
  });
  drawFooter(ctx, 10, 'Ihr Ergebnis der Innovationsanalyse', footerRight(name));
}

/** S. 11: Ergebnis der 3 Module — Thermometer je Modul (Vorlage S. 11). */
function pageModules(ctx: PageContext, company: ScoredCompany, bench: ClassBenchmark | null, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Innovationsanalyse');
  drawH1(ctx, 'Ihr Ergebnis der 3 Module', 90);

  const mods = moduleValues(company);
  const cols: { label: string; x: number; value: number | null; top100: number | null; top10: number | null }[] = [
    { label: 'Innovationsmanagement', x: 56.7, value: mods.m1, top100: bench?.m1Mean ?? null, top10: bench?.m1Top10 ?? null },
    { label: 'Innovationskennzahlen', x: 220.7, value: mods.m2, top100: bench?.m2Mean ?? null, top10: bench?.m2Top10 ?? null },
    { label: 'TOP-Innovation', x: 384.7, value: mods.m3, top100: bench?.m3Mean ?? null, top10: bench?.m3Top10 ?? null },
  ];
  for (const col of cols) {
    drawText(ctx.page, col.label, {
      font: ctx.fonts.sansBold, size: 11.5, color: C.darkText, x: col.x, y: 228,
      maxWidth: 150,
    });
    // Thermometer (Vorlage S. 11: Außen [x,252,44,320], Labels x = col.x+72)
    const bar = drawVerticalIndexBar(ctx, {
      x: col.x + 6, y: 252, width: 44, height: 320,
      value: col.value, top100: col.top100, top10: col.top10,
      labelX: col.x + 72,
    });
    // Großzahl an der Fill-Oberkante ausrichten, unterhalb der Marker-Labels halten
    const bigY = bar.fillTop !== null
      ? Math.min(Math.max(bar.fillTop - 8.5, bar.lowestLabelBottom + 6 + 8.61), 540)
      : 369.8;
    drawBigNumber(ctx, col.value, col.x + 72, bigY, 30, C.gold);
    drawYourValueLabel(ctx, col.x + 72, bigY + 39.7);
  }
  // Trennlinie (Vorlage S. 11: y=600)
  ctx.page.drawLine({
    start: { x: MARGIN, y: toNative(600) },
    end: { x: 538.6, y: toNative(600) },
    thickness: 0.5, color: C.frame,
  });
  drawText(ctx.page, 'Ihr Ergebnis', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText, x: MARGIN, y: 618,
  });
  drawText(ctx.page, modulesNarrative(nctx), {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 635.5,
    maxWidth: 283, leading: 15.5,
  });
  drawFooter(ctx, 11, 'Innovationsanalyse', footerRight(name));
}

/** Baseline-Feinkorrektur der Radar-Labels S. 12 (Vermessung Vorlage S. 12). */
const GF_RADAR_LABEL_DY: Record<string, number> = {
  kunden_markt: -5.26,
  open_innovation: -0.2,
  strategie: -0.2,
  kultur: -0.2,
  planung: -0.2,
  organisation: -0.2,
  technologie: 4.8,
  kompetenz: 4.85,
};

/** S. 12: Innovationsmanagement-Radar (8 GFs, Vorlage S. 12). */
function pageRadar(ctx: PageContext, company: ScoredCompany, bench: ClassBenchmark | null, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Innovationsanalyse');
  drawH1(ctx, 'Ihr Ergebnis:\nInnovationsmanagement', 90);

  const axes: RadarAxis[] = GESTALTUNGSFELDER.map((g) => {
    const b = gfBenchmark(bench, g.key);
    const labelDy = GF_RADAR_LABEL_DY[g.key] ?? 0;
    return {
      label: gfRadarLabel(g.key),
      value: gfValue(company, g.key),
      benchmark: b.top100,
      top10: b.top10,
      labelDy,
    };
  });
  drawRadar(ctx, { cx: 297.6, cy: 405, radius: 132, axes, dark: false, labelSize: 10 });

  comparisonLegend(ctx, MARGIN, 591.85, [56.7, 156.7, 256.7]);
  // Trennlinie (Vorlage S. 12: y=616)
  ctx.page.drawLine({
    start: { x: MARGIN, y: toNative(616) },
    end: { x: 538.6, y: toNative(616) },
    thickness: 0.5, color: C.frame,
  });
  drawText(ctx.page, 'Ihr Ergebnis', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText, x: MARGIN, y: 631.9,
  });
  drawText(ctx.page, m1RadarNarrative(nctx), {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 649.4,
    maxWidth: 276, leading: 15.5,
  });
  drawFooter(ctx, 12, 'Innovationsanalyse', footerRight(name));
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
  drawH1(ctx, `Ihr Ergebnis:\n${gfLongLabel(gf)}`, 90);

  // Intro-Text (Vorlage: 4 Zeilen à 10.5pt, leading 15.5 = drawText-Default)
  const introEnd = drawText(ctx.page, gfIntro(gf), {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText,
    x: MARGIN, y: 181.8, maxWidth: CONTENT_W,
  });

  // Vertikale Index-Bar links (Vorlage: Track 62.7/262 → 106.7/594)
  const value = gfValue(company, gf);
  const gfBench = gfBenchmark(bench, gf);
  const bar = drawVerticalIndexBar(ctx, {
    x: 62.7, y: 262, width: 44, height: 332,
    value, top100: gfBench.top100, top10: gfBench.top10,
    labelX: 128.7,
  });
  // Großzahl + „Ihr Wert" an der Fill-Oberkante ausrichten, unterhalb der Marker-Labels halten
  const numberCursor = bar.fillTop !== null
    ? Math.min(Math.max(bar.fillTop - 8.5, bar.lowestLabelBottom + 6 + 8.61), 560)
    : 396.6;
  drawText(ctx.page, value === null ? '–' : fmtPct(value), {
    font: ctx.fonts.serifRegular, size: 30, color: C.gold,
    x: 128.7, y: numberCursor, maxWidth: 200,
  });
  drawText(ctx.page, 'Ihr Wert', {
    font: ctx.fonts.sansSemibold, size: 10, color: C.gray,
    x: 128.7, y: numberCursor + 39.7, maxWidth: 200,
  });

  // Item-Blocks rechts (Vorlage S. 13: Text 2 Zeilen, Bar 16 hoch am Wert,
  //  beide Marker vertikal barY−6 → barY+22 mit 3×3-Quadrat oben)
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
    // Label (2 Zeilen à 10.5pt, Leading 15.5)
    drawText(ctx.page, item.label, {
      font: ctx.fonts.sansLight, size: 10.5, color: C.darkText,
      x: 236, y: barY, maxWidth: 290, leading: 15.5,
    });
    // Wert rechtsbündig (endet bei x=538.6), auf Höhe des Bar-Starts
    drawText(ctx.page, val !== null ? fmtPct(val) : 'n. r.', {
      font: ctx.fonts.sansBold, size: 11.5, color: C.darkText,
      x: 236, y: barY + 52, maxWidth: 302.6, align: 'right',
    });
    // Bar-Track 16 hoch (Vorlage: Rahmen [236,barY+52,490,barY+68], Innen +2.5)
    const trackY = barY + 52;
    ctx.page.drawRectangle({
      x: 236, y: toNative(trackY),
      width: 254, height: 16,
      borderColor: C.frame, borderWidth: 0.8,
    });
    ctx.page.drawRectangle({
      x: 238.5, y: toNative(trackY + 2.5),
      width: 249, height: 11,
      color: C.offWhite,
    });
    if (val !== null) {
      const v = Math.min(100, Math.max(0, val));
      // Teal, wenn der Item-Wert über dem GF-Gesamtwert liegt, sonst gold
      const fill =
        value !== null
          ? (val >= value ? C.teal : C.gold)
          : (v < 60 ? C.gold : C.teal);
      ctx.page.drawRectangle({
        x: 238.5, y: toNative(trackY + 2.5),
        width: (v / 100) * 249, height: 11,
        color: fill,
      });
    }
    // Marker vertikal: TOP-100 solide grün, TOP-10 gestrichelt dunkel
    const itemMean = bench?.itemMeans?.[item.newName] ?? null;
    if (itemMean !== null) {
      const mx = 238.5 + (Math.min(100, Math.max(0, itemMean)) / 100) * 249;
      ctx.page.drawLine({
        start: { x: mx, y: toNative(trackY - 6) },
        end: { x: mx, y: toNative(trackY + 22) },
        thickness: 1.1,
        color: C.green,
      });
      ctx.page.drawRectangle({
        x: mx - 1.5, y: toNative(trackY - 9),
        width: 3, height: 3,
        color: C.green,
      });
    }
    const itemTop10 = bench?.itemTop10s?.[item.newName] ?? null;
    if (itemTop10 !== null) {
      const mx = 238.5 + (Math.min(100, Math.max(0, itemTop10)) / 100) * 249;
      ctx.page.drawLine({
        start: { x: mx, y: toNative(trackY - 6) },
        end: { x: mx, y: toNative(trackY + 22) },
        thickness: 1.1,
        color: C.darkText,
        dashArray: [2, 1.5],
      });
      ctx.page.drawRectangle({
        x: mx - 1.5, y: toNative(trackY - 9),
        width: 3, height: 3,
        color: C.darkText,
      });
    }
    barY += step;
  }

  // Legende (Vorlage S. 13: feste Positionen, y=617)
  comparisonLegend(ctx, MARGIN, 615.85, [56.7, 156.7, 256.7]);

  // Narrative unten (Vorlage: 'Ihr Ergebnis' Baseline 647.7, Text schmal)
  drawText(ctx.page, 'Ihr Ergebnis', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText,
    x: MARGIN, y: 639.85,
  });
  const input: GfNarrativeInput = { gf, value, top100: gfBench.top100, top10: gfBench.top10 };
  drawText(ctx.page, gfDetailNarrative(gf, input), {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText,
    x: MARGIN, y: 657.35, maxWidth: 280,
  });
  drawFooter(ctx, pageNo, 'Innovationsanalyse', footerRight(name));
}

/** Baseline-Feinkorrektur der Radar-Labels S. 21 (Vermessung Vorlage S. 14, Achse 0). */
const M2_RADAR_LABEL_DY: Record<string, number> = {
  marktneuheiten: -5.26,
};

/** S. 21: Innovationskennzahlen — Radar über 5 Kategorien (Vorlage S. 14). */
function pageM2(ctx: PageContext, company: ScoredCompany, bench: ClassBenchmark | null, nctx: NarrativeContext): void {
  const name = companyName(company);
  drawKicker(ctx, 'Innovationsanalyse');
  drawH1(ctx, 'Innovationskennzahlen', 90, 30);

  const axes: RadarAxis[] = M2_CATEGORIES.map((cat) => ({
    label: cat.key === 'verbesserungen' ? 'Innovative\nVerbesserungen' : cat.label,
    value: m2CategoryValue(company, cat.key),
    benchmark: bench?.m2CategoryMeans?.[cat.key] ?? null,
    top10: bench?.m2CategoryTop10s?.[cat.key] ?? null,
    labelDy: M2_RADAR_LABEL_DY[cat.key] ?? 0,
  }));
  drawRadar(ctx, { cx: 297.6, cy: 405, radius: 132, axes, dark: false, labelSize: 10 });

  comparisonLegend(ctx, MARGIN, 591.85, [56.7, 156.7, 256.7]);
  // Trennlinie (Vorlage S. 14: y=616)
  ctx.page.drawLine({
    start: { x: MARGIN, y: toNative(616) },
    end: { x: 538.6, y: toNative(616) },
    thickness: 0.5, color: C.frame,
  });
  drawText(ctx.page, 'Ihr Ergebnis', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText, x: MARGIN, y: 631.9,
  });
  drawText(ctx.page, m2Narrative(nctx), {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 649.4,
    maxWidth: CONTENT_W, leading: 15.5,
  });
  drawFooter(ctx, 21, 'Innovationsanalyse', footerRight(name));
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
    'Hinweis: Das Modul TOP-Innovation (M3) wird durch die KI-Jury-Auswertung der „Wirkung der Innovation" befüllt (Innovationsscore 1–5, multipliziert mit 20, Skala 0–100). Vor Abschluss der KI-Auswertung bleibt dieser Wert leer.',
    720
  );
  drawFooter(ctx, 22, 'Innovationsanalyse', footerRight(name));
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
  drawFooter(ctx, 23, 'Innovationsanalyse', footerRight(name));
}

/** S. 20: Kontakt + Disclaimer. */
function pageContact(ctx: PageContext, company: ScoredCompany, createdAt: Date): void {
  const name = companyName(company);
  drawKicker(ctx, REPORT_TITLE);
  drawH1(ctx, 'Kontakt', 90);

  drawText(ctx.page, `Diese Analyse wurde erstellt am: ${fmtDate(createdAt)}`, {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 186,
    maxWidth: CONTENT_W,
  });

  // Unterstriche (Vorlage: grün links, gold rechts, y=236–239)
  ctx.page.drawRectangle({ x: 56.7, y: toNative(239), width: 228.9, height: 3, color: C.green });
  ctx.page.drawRectangle({ x: 309.6, y: toNative(239), width: 229, height: 3, color: C.gold });

  // Linke Spalte (Fraunhofer IAO) — maxWidth 250: SourceSans3 breiter als
  // Vorlagen-MacklinSans, sonst brechen „und"/„Spitzley,"/Mail-Adresse um
  // (rechte Spalte beginnt erst bei x=309,6)
  drawText(ctx.page, 'Fraunhofer-Institut für Arbeitswirtschaft und\nOrganisation IAO', {
    font: ctx.fonts.sansBold, size: 11.5, color: C.darkText, x: MARGIN, y: 250,
    maxWidth: 250,
  });
  drawText(ctx.page, 'Nobelstraße 12 · 70569 Stuttgart', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 283.7,
    maxWidth: 250,
  });
  drawText(ctx.page, 'www.iao.fraunhofer.de', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 306.2,
    maxWidth: 250,
  });
  drawText(ctx.page, 'Wissenschaftliche Leitung', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText, x: MARGIN, y: 334.7,
    maxWidth: 250,
  });
  drawText(ctx.page, 'Prof. Dr. habil. Katharina Hölzle', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 352.2,
    maxWidth: 250,
  });
  drawText(ctx.page, 'Wissenschaftliches Team', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText, x: MARGIN, y: 380.7,
    maxWidth: 250,
  });
  drawText(ctx.page, 'Dr. Christine Haller, Dr. Clemens Striebing, Anne Spitzley,\nJannick Schneider, Maike Arnold', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 398.2,
    maxWidth: 250,
  });
  drawText(ctx.page, 'Kontakt', {
    font: ctx.fonts.sansSemibold, size: 10.5, color: C.darkText, x: MARGIN, y: 442.2,
    maxWidth: 250,
  });
  drawText(ctx.page, 'Dr. Christine Haller · christine.haller@iao.fraunhofer.de', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 459.7,
    maxWidth: 250,
  });
  drawText(ctx.page, 'Dr. Clemens Striebing ·\nclemens.striebing@iao.fraunhofer.de', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: MARGIN, y: 482.2,
    maxWidth: 250,
  });

  // Rechte Spalte (compamedia)
  drawText(ctx.page, 'TOP 100 wird organisiert von', {
    font: ctx.fonts.sansBold, size: 11.5, color: C.darkText, x: 309.6, y: 250,
    maxWidth: 229,
  });
  drawText(ctx.page, 'compamedia GmbH', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: 309.6, y: 271.2,
    maxWidth: 229,
  });
  drawText(ctx.page, 'Nußdorfer Straße 4 · 88662 Überlingen', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: 309.6, y: 293.7,
    maxWidth: 229,
  });
  drawText(ctx.page, 'Telefon 07551 94986-30', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: 309.6, y: 316.2,
    maxWidth: 229,
  });
  drawText(ctx.page, 'info@top100.de · www.top100.de', {
    font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: 309.6, y: 338.7,
    maxWidth: 229,
  });

  // Beige-Disclaimer-Box (Vorlage: [56.7,580,538.6,785])
  ctx.page.drawRectangle({ x: 56.7, y: toNative(785), width: 481.9, height: 205, color: C.offWhite });
  drawText(ctx.page,
    `Die Analyse basiert ausschließlich auf den von ${name} gemachten Angaben. Übertragungsfeh-\nler sind unwahrscheinlich, aber nicht auszuschließen. Weder die Autorinnen und Autoren noch compa-\nmedia haften für die Richtigkeit der Angaben oder Folgen von Aktivitäten, die aus der Analyse oder den\nEmpfehlungen abgeleitet werden. Eine solche Studie dient grundsätzlich als Einstieg in die Steigerung der\neigenen Innovationsfähigkeit.`,
    {
      font: ctx.fonts.sansLight, size: 10.5, color: C.darkText, x: 74.7, y: 596,
      maxWidth: CONTENT_W - 18,
    });
  drawFooter(ctx, 24, REPORT_TITLE, footerRight(name));
}

/** S. 25: Rückseite (dunkel, statisch). */
/** S. 25: Rückseite (Vorlage S. 18: grüne Box + Logos gebacken, nur Text). */
async function pageBack(ctx: PageContext, assets: ReportAssets | null): Promise<void> {
  const { page, fonts } = ctx;
  let bgDrawn = false;
  if (assets?.bgBack) {
    try {
      const png = await ctx.doc.embedPng(assets.bgBack);
      page.drawImage(png, { x: 0, y: 0, width: PAGE_W, height: PAGE_H });
      bgDrawn = true;
    } catch { /* Fallback unten */ }
  }
  if (!bgDrawn) {
    page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: C.greenDark });
  }
  drawText(page, 'Organisiert von compamedia GmbH · Nußdorfer Straße 4 · 88662 Überlingen', {
    font: fonts.sansRegular, size: 7, color: C.white, x: MARGIN, y: 684,
    maxWidth: CONTENT_W, align: 'center',
  });
  drawText(page, 'Telefon 07551 94986-30 · info@top100.de · www.top100.de', {
    font: fonts.sansRegular, size: 7, color: C.white, x: MARGIN, y: 693.5,
    maxWidth: CONTENT_W, align: 'center',
  });
  drawText(page, 'Wissenschaftliche Leitung: Fraunhofer-Institut für Arbeitswirtschaft und Organisation IAO', {
    font: fonts.sansRegular, size: 7, color: C.white, x: MARGIN, y: 703,
    maxWidth: CONTENT_W, align: 'center',
  });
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
    const page = newPage(doc, true);
    const ctx: PageContext = { doc, page, fonts, dark: true };
    await pageToc(ctx, company, assets);
  }

  // --- Seite 3: Vorwort ---
  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    await pageForeword(ctx, company, assets);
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
    await pageLever(ctx, company, nctx, assets);
  }

  // --- Seite 6: TOP 100 in Zahlen ---
  {
    const page = newPage(doc);
    const ctx: PageContext = { doc, page, fonts, dark: false };
    await pageTop100Numbers(ctx, company, assets);
  }

  {
    const page = newPage(doc, true);
    const ctx: PageContext = { doc, page, fonts, dark: true };
    await pageMethodHero(ctx, company, assets);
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
    await pageIndexHero(ctx, company, benchmark, nctx, assets);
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
    pageM2(ctx, company, benchmark, nctx);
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
    await pageBack(ctx, assets);
  }

  return doc.save();
}
