// ---------------------------------------------------------------------------
// pdf.ts — Zeichen-Primitiven für die Innovationsbilanz-PDFs.
//
// Koordinaten-Konvention: ALLE y-Werte sind Abstände von der SEITENOBERKANTE
// (Top-Left), passend zu den PyMuPDF-Vermessungen der Design-Vorlage.
// pdf-lib arbeitet nativ mit Bottom-Left-Koordinaten; die Umrechnung passiert
// ausschließlich zentral über toNative(). Text fließt immer nach UNTEN;
// Rückgabewerte sind Cursor-Positionen (Glyphen-Oberkante der Folgezeile),
// an die sich weitere Blöcke ketten lassen.
// ---------------------------------------------------------------------------

import {
  PDFDocument,
  PDFPage,
  PDFFont,
  StandardFonts,
  rgb,
  type RGB,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { ReportAssets } from './assets';

export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
export const MARGIN = 57;
export const CONTENT_W = PAGE_W - MARGIN * 2;

/** Top-Left-y in natives pdf-lib-Bottom-Left-y. */
export function toNative(y: number): number {
  return PAGE_H - y;
}

/** Farbwelt: schwarz · weiß · gold (TOP 100). */
export const C = {
  gold: rgb(0xae / 255, 0x93 / 255, 0x70 / 255),
  goldLight: rgb(0xd4 / 255, 0xc3 / 255, 0xa6 / 255),
  green: rgb(0x00 / 255, 0x79 / 255, 0x6f / 255),
  greenDark: rgb(0x00 / 255, 0x46 / 255, 0x3f / 255),
  teal: rgb(0x00 / 255, 0xa7 / 255, 0x9d / 255),
  offWhite: rgb(0xed / 255, 0xe8 / 255, 0xe1 / 255),
  darkText: rgb(0x1e / 255, 0x2a / 255, 0x2a / 255),
  gray: rgb(0x6e / 255, 0x76 / 255, 0x76 / 255),
  white: rgb(1, 1, 1),
  black: rgb(0.02, 0.03, 0.04),
  barTrack: rgb(0xe6 / 255, 0xe2 / 255, 0xdb / 255),
  barTrackDark: rgb(0x3a / 255, 0x44 / 255, 0x44 / 255),
  firmGold: rgb(0xe2 / 255, 0xad / 255, 0x5b / 255),
  firmGoldFill: rgb(0xf3 / 255, 0xe0 / 255, 0xc2 / 255),
  benchmarkLine: rgb(0x8a / 255, 0x93 / 255, 0x93 / 255),
  benchmarkLineDark: rgb(0x9a / 255, 0xa4 / 255, 0xa4 / 255),
  gridLine: rgb(0xd8 / 255, 0xd4 / 255, 0xcc / 255),
  gridLineDark: rgb(0x3a / 255, 0x44 / 255, 0x44 / 255),
  hintBox: rgb(0xf6 / 255, 0xf3 / 255, 0xee / 255),
  hintBorder: rgb(0xd4 / 255, 0xc3 / 255, 0xa6 / 255),
  frame: rgb(0xbd / 255, 0xb8 / 255, 0xb0 / 255),
};

/** Approximierter Font-Aszent (Anteil der Schriftgröße über der Baseline). */
const ASCENT = 0.75;

export interface ReportFonts {
  serifRegular: PDFFont;
  serifBold: PDFFont;
  serifSemibold: PDFFont;
  sansLight: PDFFont;
  sansRegular: PDFFont;
  sansSemibold: PDFFont;
  sansBold: PDFFont;
}

export interface PageContext {
  doc: PDFDocument;
  page: PDFPage;
  fonts: ReportFonts;
  dark: boolean;
}

export interface RadarAxis {
  label: string;
  value: number | null;
  benchmark?: number | null;
  top10?: number | null;
  /** Anker-Override für das Achsenlabel (Vorlage S. 4: linksbündig trotz linker Position). */
  labelAnchor?: 'left' | 'right' | 'center';
  /** Feinkorrektur der Label-Position in pt (positiv = tiefer); Baseline-Kalibrierung gegen Vorlage. */
  labelDy?: number;
}

export interface LegendItem {
  color: RGB;
  label: string;
  dashed?: boolean;
  /** Durchgezogene Linie statt Quadrat (z. B. TOP-100-Marker). */
  line?: boolean;
}

// --- Textgrundlagen ---------------------------------------------------------

export function lineHeight(size: number): number {
  return size * 1.48;
}

export function textWidth(text: string, font: PDFFont, size: number): number {
  try {
    return font.widthOfTextAtSize(text, size);
  } catch {
    return 0.5 * size * text.length;
  }
}

export function wrapText(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    if (para.length === 0) {
      out.push('');
      continue;
    }
    const words = para.split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const next = line.length === 0 ? word : `${line} ${word}`;
      if (line.length === 0 || textWidth(next, font, size) <= maxWidth) {
        line = next;
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

export interface DrawTextOptions {
  font: PDFFont;
  size: number;
  color?: RGB;
  x?: number;
  /** Glyphen-Oberkante der ersten Zeile (Top-Left). */
  y: number;
  maxWidth?: number;
  align?: 'left' | 'center' | 'right';
  leading?: number;
}

/**
 * Zeichnet Text mit automatischem Umbruch. y ist die Glyphen-Oberkante der
 * ersten Zeile (Top-Left), Zeilen fließen nach unten. Rückgabe: Cursor
 * (Glyphen-Oberkante der Folgezeile) für Chaining.
 */
export function drawText(
  page: PDFPage,
  text: string,
  opts: DrawTextOptions,
): number {
  const {
    font,
    size,
    color = C.darkText,
    x = MARGIN,
    y,
    maxWidth = CONTENT_W,
    align = 'left',
    leading = lineHeight(size),
  } = opts;
  let cursor = y;
  for (const para of text.split('\n')) {
    const lines = para.length > 0 ? wrapText(para, font, size, maxWidth) : [''];
    for (const line of lines) {
      if (line.length > 0) {
        const w = textWidth(line, font, size);
        let lx = x;
        if (align === 'center') lx = x + (maxWidth - w) / 2;
        else if (align === 'right') lx = x + maxWidth - w;
        page.drawText(line, {
          x: lx,
          y: toNative(cursor + ASCENT * size),
          size,
          font,
          color,
        });
      }
      cursor += leading;
    }
  }
  return cursor;
}

// --- Seitenbausteine --------------------------------------------------------

/** Kicker (goldene Vorzeile) am Seitenkopf — mit Gold-Balken darüber (Vorlage). */
export function drawKicker(ctx: PageContext, text: string, y = 74): number {
  ctx.page.drawRectangle({
    x: MARGIN,
    y: toNative(y - 12),
    width: 42,
    height: 2.8,
    color: C.gold,
  });
  return drawText(ctx.page, text, {
    font: ctx.fonts.sansBold,
    size: 9.5,
    color: ctx.dark ? C.goldLight : C.gold,
    x: MARGIN,
    y: y - 0.14,
    maxWidth: CONTENT_W,
  });
}

/**
 * Hauptüberschrift in Serif. Glyphen-Oberkante bei 90 (Vorlage), unabhängig
 * von der Schriftgröße; der y-Parameter wird daher ignoriert. Leading nach
 * Vorlage.
 */
export function drawH1(
  ctx: PageContext,
  text: string,
  _y = 90,
  size = 30,
): number {
  return drawText(ctx.page, text, {
    font: ctx.fonts.serifRegular,
    size,
    color: ctx.dark ? C.white : C.darkText,
    x: MARGIN,
    y: 90 - 0.015 * size,
    maxWidth: CONTENT_W,
    leading: size * (size >= 40 ? 1.136 : 1.067),
  });
}

/** Kürzt Text auf eine Zeile mit Auslassungszeichen, falls er maxWidth überschreitet. */
export function fitOneLine(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string {
  if (textWidth(text, font, size) <= maxWidth) return text;
  const ellipsis = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(text.slice(0, mid) + ellipsis, font, size) <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, lo) + ellipsis;
}

/** Fußzeile: Seitenzahl · Sektion · Rechtstext; Trennlinie davor (Vorlage). */
export function drawFooter(
  ctx: PageContext,
  pageNo: number,
  section: string,
  right: string,
): void {
  const color = ctx.dark ? C.goldLight : C.gray;
  ctx.page.drawLine({
    start: { x: 80, y: toNative(804.6) },
    end: { x: 106, y: toNative(804.6) },
    thickness: 0.5,
    color: ctx.dark ? C.goldLight : C.darkText,
  });
  const base = { font: ctx.fonts.sansRegular, size: 8, color, y: 799.88 };
  drawText(ctx.page, String(pageNo), {
    ...base,
    x: 57,
    maxWidth: 40,
  });
  drawText(ctx.page, section, { ...base, x: 111, maxWidth: 230 });
  const rightW = PAGE_W - MARGIN - 348.88;
  drawText(ctx.page, fitOneLine(right, ctx.fonts.sansRegular, 8, rightW), {
    ...base,
    x: 348.88,
    maxWidth: rightW,
  });
}

// --- Innovation Power Bar ---------------------------------------------------

export interface PowerBarOptions {
  x: number;
  /** Balken-Oberkante (Top-Left). */
  y: number;
  width: number;
  height?: number;
  value: number | null;
  top100?: number | null;
  top10?: number | null;
  dark?: boolean;
  label?: string;
  labelSize?: number;
  /** Abstand Balken-Unterkante → Glyphen-Oberkante Label. */
  labelGap?: number;
  valueText?: string;
}

export function drawPowerBar(ctx: PageContext, opts: PowerBarOptions): void {
  const {
    x,
    y,
    width,
    height = 8,
    value,
    top100 = null,
    top10 = null,
    dark = false,
    label,
    labelSize = 9,
    labelGap = 12,
    valueText,
  } = opts;
  const track = dark ? C.barTrackDark : C.barTrack;
  ctx.page.drawRectangle({
    x,
    y: toNative(y + height),
    width,
    height,
    color: track,
  });
  const v = value === null ? 0 : Math.min(100, Math.max(0, value));
  if (value !== null && v > 0) {
    ctx.page.drawRectangle({
      x,
      y: toNative(y + height),
      width: (v / 100) * width,
      height,
      color: C.green,
    });
  }
  const marker = (m: number) => {
    const mx = x + (Math.min(100, Math.max(0, m)) / 100) * width;
    ctx.page.drawLine({
      start: { x: mx, y: toNative(y) },
      end: { x: mx, y: toNative(y + height) },
      thickness: 2,
      color: dark ? C.benchmarkLineDark : C.benchmarkLine,
    });
  };
  if (top100 !== null) marker(top100);
  if (top10 !== null) marker(top10);
  if (label === undefined && valueText === undefined) return;
  const ly = y + height + labelGap;
  if (label) {
    drawText(ctx.page, label, {
      font: ctx.fonts.sansSemibold,
      size: labelSize,
      color: dark ? C.offWhite : C.darkText,
      x,
      y: ly,
      maxWidth: Math.max(40, width - 44),
    });
  }
  if (valueText) {
    const w = textWidth(valueText, ctx.fonts.sansRegular, labelSize);
    drawText(ctx.page, valueText, {
      font: ctx.fonts.sansRegular,
      size: labelSize,
      color: dark ? C.offWhite : C.darkText,
      x: x + width - w,
      y: ly,
      maxWidth: w,
    });
  }
}

// --- Vertikale Index-Bar (GF-Detail, Vorlage S. 13) --------------------------

export interface VerticalIndexBarOptions {
  /** Linke Kante des Track-Rahmens. */
  x: number;
  /** Oberkante des Track-Rahmens (Top-Left). */
  y: number;
  /** Außenbreite inkl. Rahmen. */
  width: number;
  /** Außenhöhe inkl. Rahmen. */
  height: number;
  /** Rahmenstärke. */
  frame?: number;
  value: number | null;
  top100?: number | null;
  top10?: number | null;
  /** x-Position der Marker-Texte (Glyphen-Oberkante = y-Param der drawText-Aufrufe im Caller). */
  labelX: number;
  /** Dunkle Variante (Vorlage S. 10): Gold-Rahmen, weißer Track, Gold-Fill, weiße Labels. */
  dark?: boolean;
}

export interface VerticalIndexBarResult {
  /** Oberkante des Wert-Fills (Top-Left) oder null ohne Wert. */
  fillTop: number | null;
  /** y-Position der TOP-10-Markerlinie oder null. */
  my10: number | null;
  /** y-Position der TOP-100-Markerlinie oder null. */
  my100: number | null;
  /** Unterkante (Glyphen-Box) der untersten Marker-Beschriftung; ohne Marker: innerTop. */
  lowestLabelBottom: number;
}

/**
 * Vertikale Balkengrafik mit Benchmark-Markern nach Vorlage S. 13:
 * Track-Rahmen (#bdb8b0), Track-Fill offWhite, Wert-Fill teal von unten,
 * 9 Ticks greenDark, gestrichelte TOP-10- und solide TOP-100-Markerlinie
 * mit Beschriftung rechts. Marker nur bei Wert ≠ null. Liegen beide Marker
 * näher als 12pt beieinander, wird das untere Label nach unten versetzt.
 */
export function drawVerticalIndexBar(
  ctx: PageContext,
  opts: VerticalIndexBarOptions,
): VerticalIndexBarResult {
  const {
    x,
    y,
    width,
    height,
    frame = 4,
    value,
    top100 = null,
    top10 = null,
    labelX,
    dark = false,
  } = opts;
  const innerX = x + frame;
  const innerW = width - frame * 2;
  const innerTop = y + frame;
  const innerH = height - frame * 2;

  // Track-Rahmen
  ctx.page.drawRectangle({
    x,
    y: toNative(y + height),
    width,
    height,
    borderColor: dark ? C.goldLight : C.frame,
    borderWidth: 1,
  });
  // Track-Fill
  ctx.page.drawRectangle({
    x: innerX,
    y: toNative(y + height - frame),
    width: innerW,
    height: innerH,
    color: dark ? C.white : C.offWhite,
  });
  // Wert-Fill von unten
  let fillTop: number | null = null;
  if (value !== null) {
    const v = Math.min(100, Math.max(0, value));
    const fillH = (v / 100) * innerH;
    fillTop = innerTop + innerH - fillH;
    ctx.page.drawRectangle({
      x: innerX,
      y: toNative(innerTop + innerH),
      width: innerW,
      height: fillH,
      color: dark ? C.gold : C.teal,
    });
  }
  // 9 Ticks
  const tickStep = innerH / 10;
  for (let i = 1; i <= 9; i++) {
    const ty = innerTop + i * tickStep;
    ctx.page.drawLine({
      start: { x: innerX + innerW * 0.3, y: toNative(ty) },
      end: { x: innerX + innerW * 0.7, y: toNative(ty) },
      thickness: 0.4,
      color: C.greenDark,
    });
  }
  // Markerlinien + Beschriftung
  const markerY = (pct: number) =>
    innerTop + innerH - (Math.min(100, Math.max(0, pct)) / 100) * innerH;
  const my10 = top10 !== null ? markerY(top10) : null;
  const my100 = top100 !== null ? markerY(top100) : null;
  let push10 = false;
  let push100 = false;
  if (my10 !== null && my100 !== null && Math.abs(my10 - my100) < 12) {
    if (my10 > my100) push10 = true;
    else push100 = true;
  }
  const labelBottoms: number[] = [];
  const marker = (
    my: number | null,
    color: RGB,
    dashed: boolean,
    label: string,
    pushDown: boolean,
  ) => {
    if (my === null) return;
    ctx.page.drawLine({
      start: { x: x - 6, y: toNative(my) },
      end: { x: x + width + 16, y: toNative(my) },
      thickness: 0.9,
      color,
      dashArray: dashed ? [2, 1.5] : undefined,
    });
    ctx.page.drawRectangle({
      x: x + width + 16,
      y: toNative(my + 1.5),
      width: 3,
      height: 3,
      color,
    });
    const cursor = pushDown ? my + 9 : my - 3.1;
    drawText(ctx.page, label, {
      font: ctx.fonts.sansSemibold,
      size: 10,
      color: dark ? C.white : C.darkText,
      x: labelX,
      y: cursor,
      maxWidth: 200,
    });
    labelBottoms.push(cursor + 1.078 * 10);
  };
  marker(my10, dark ? C.white : C.darkText, true, top10 !== null ? `TOP 10 · ${Math.round(top10)} %` : '', push10);
  marker(my100, dark ? C.goldLight : C.green, false, top100 !== null ? `TOP 100 · ${Math.round(top100)} %` : '', push100);
  const lowestLabelBottom =
    labelBottoms.length > 0 ? Math.max(...labelBottoms) : innerTop;
  return { fillTop, my10, my100, lowestLabelBottom };
}

// --- Radar -------------------------------------------------------------------

export interface RadarOptions {
  cx: number;
  /** Zentrum (Top-Left). */
  cy: number;
  radius: number;
  axes: RadarAxis[];
  dark?: boolean;
  labelSize?: number;
  rings?: number[];
}

export function drawRadar(ctx: PageContext, opts: RadarOptions): void {
  const {
    cx,
    cy,
    radius,
    axes,
    dark = false,
    labelSize = 8,
    rings = [20, 40, 60, 80, 100],
  } = opts;
  const n = axes.length;
  if (n < 3) return;

  const ncy = toNative(cy);
  // Achse 0 zeigt nach OBEN, die weiteren Achsen verlaufen im
  // Uhrzeigersinn (wie in der Vorlage). vertex() liefert bereits
  // native PDF-Koordinaten (y zeigt nach oben).
  const angle = (i: number): number => ((90 - (i * 360) / n) * Math.PI) / 180;
  const vertex = (i: number, r: number): [number, number] => {
    const a = angle(i);
    return [cx + r * Math.cos(a), ncy + r * Math.sin(a)];
  };
  // drawSvgPath transformiert mit translate(x,y) + scale(1,-1):
  // Pfadpunkt (px,py) → nativ (x+px, y-py). Mit x=0/y=0 und negierter
  // nativer y-Koordinate im Pfad bleiben die berechneten Punkte erhalten.
  const svgPath = (pts: [number, number][]): string =>
    `${pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(2)} ${(-p[1]).toFixed(2)}`)
      .join(' ')} Z`;

  const gridColor = dark ? C.gridLineDark : C.frame;

  rings.forEach((ring, ri) => {
    const r = (Math.min(100, Math.max(0, ring)) / 100) * radius;
    ctx.page.drawSvgPath(
      svgPath(Array.from({ length: n }, (_, i) => vertex(i, r))),
      {
        x: 0,
        y: 0,
        borderColor: gridColor,
        borderWidth: ri === rings.length - 1 ? 0.7 : 0.4,
      },
    );
  });

  for (let i = 0; i < n; i++) {
    const [ex, ey] = vertex(i, radius);
    ctx.page.drawLine({
      start: { x: cx, y: ncy },
      end: { x: ex, y: ey },
      thickness: 0.4,
      color: gridColor,
    });
  }

  // TOP-100-Serie: solide grün mit 3,6pt-Kreisen an den Vertices (Vorlage)
  if (axes.every((ax) => ax.benchmark != null)) {
    const pts = axes.map((ax, i) =>
      vertex(i, ((ax.benchmark ?? 0) / 100) * radius),
    );
    ctx.page.drawSvgPath(svgPath(pts), {
      x: 0,
      y: 0,
      borderColor: dark ? C.benchmarkLineDark : C.green,
      borderWidth: 1.1,
    });
    for (const [qx, qy] of pts) {
      // qy ist bereits eine native Y-Koordinate (aus vertex()) —
      // kein toNative() (sonst werden die Marker an der Seite gespiegelt).
      ctx.page.drawCircle({
        x: qx,
        y: qy,
        size: 1.8,
        color: dark ? C.benchmarkLineDark : C.green,
      });
    }
  }

  // TOP-10-Serie: gestrichelt dunkelgrün, ohne Vertex-Quadrate
  if (axes.every((ax) => ax.top10 != null)) {
    const pts = axes.map((ax, i) =>
      vertex(i, ((ax.top10 ?? 0) / 100) * radius),
    );
    ctx.page.drawSvgPath(svgPath(pts), {
      x: 0,
      y: 0,
      borderColor: dark ? C.offWhite : C.darkText,
      borderWidth: 0.8,
      borderDashArray: [2.5, 2],
    });
  }

  // Firmen-Serie: gold, gefüllt, mit 5pt-Quadraten an den Vertices
  const firmPts = axes.map((ax, i) => vertex(i, ((ax.value ?? 0) / 100) * radius));
  ctx.page.drawSvgPath(svgPath(firmPts), {
    x: 0,
    y: 0,
    color: C.gold,
    borderColor: C.gold,
    borderWidth: 1.6,
  });
  for (const [qx, qy] of firmPts) {
    // qy ist bereits nativ; drawRectangle erwartet die untere linke Ecke.
    ctx.page.drawRectangle({
      x: qx - 2.5,
      y: qy - 2.5,
      width: 5,
      height: 5,
      color: C.gold,
    });
  }

  // Achsen-Labels: 10pt sansSemibold grau, Ausrichtung positionsabhängig,
  // zweizeilig bei Zeilenumbruch (\n).
  for (let i = 0; i < n; i++) {
    const a = angle(i);
    const lx = cx + (radius + 16) * Math.cos(a);
    const ly = cy - (radius + 16) * Math.sin(a);
    const lines = axes[i].label.split('\n');
    const labelColor = dark ? C.offWhite : C.gray;
    lines.forEach((line, li) => {
      const w = textWidth(line, ctx.fonts.sansSemibold, labelSize);
      const cosA = Math.cos(a);
      const anchor = axes[i].labelAnchor;
      let x: number;
      if (anchor === 'left' || anchor === 'right' || anchor === 'center') {
        // per-Axis-Override (Vorlage S. 4: Bottom-Left-Label linksbündig am Anker)
        x = anchor === 'left' ? lx : anchor === 'right' ? lx - w : lx - w / 2;
      } else if (Math.abs(cosA) < 0.35) {
        // oben/unten: zentriert
        x = lx - w / 2;
      } else if (cosA > 0) {
        // rechts: linksbündig
        x = lx;
      } else {
        // links: rechtsbündig
        x = lx - w;
      }
      x = Math.max(MARGIN, Math.min(x, PAGE_W - MARGIN - w));
      const lineH = 10.0;
      const yTop = ly - labelSize / 2 - (lines.length - 1 - li) * lineH + (axes[i].labelDy ?? 0);
      drawText(ctx.page, line, {
        font: ctx.fonts.sansSemibold,
        size: labelSize,
        color: labelColor,
        x,
        y: yTop,
        maxWidth: w + 2,
      });
    });
  }
}

// --- Legende / Hinweisbox / Logo ---------------------------------------------

export function drawLegend(
  ctx: PageContext,
  items: LegendItem[],
  x: number,
  y: number,
  /** Feste Symbol-x-Positionen (Vorlage); ohne Array: dynamisch ab x mit 100pt-Abstand. */
  symbolXs?: number[],
): void {
  const size = 10;
  let cx = x;
  items.forEach((item, i) => {
    const sx = symbolXs ? symbolXs[i] : cx;
    if (item.dashed || item.line) {
      ctx.page.drawLine({
        start: { x: sx, y: toNative(y + 4.65) },
        end: { x: sx + 12, y: toNative(y + 4.65) },
        thickness: item.dashed ? 0.8 : 1.1,
        color: item.color,
        dashArray: item.dashed ? [2.5, 2] : undefined,
      });
    } else {
      ctx.page.drawRectangle({
        x: sx,
        y: toNative(y + 8.15),
        width: 7,
        height: 7,
        color: item.color,
      });
    }
    drawText(ctx.page, item.label, {
      font: ctx.fonts.sansSemibold,
      size,
      color: ctx.dark ? C.offWhite : C.gray,
      x: sx + 16,
      y,
      maxWidth: 140,
    });
    cx = sx + 100;
  });
}

/** Hinweisbox; y = Oberkante, Rückgabe = Unterkante (Top-Left). */
export function drawHintBox(
  ctx: PageContext,
  text: string,
  y: number,
  height?: number,
): number {
  const size = 9;
  const leading = lineHeight(size);
  const pad = 10;
  const lines = wrapText(text, ctx.fonts.sansRegular, size, CONTENT_W - pad * 2);
  const h = height ?? pad * 2 + lines.length * leading;
  ctx.page.drawRectangle({
    x: MARGIN,
    y: toNative(y + h),
    width: CONTENT_W,
    height: h,
    color: C.hintBox,
    borderColor: C.hintBorder,
    borderWidth: 0.8,
  });
  drawText(ctx.page, text, {
    font: ctx.fonts.sansRegular,
    size,
    color: C.darkText,
    x: MARGIN + pad,
    y: y + pad,
    maxWidth: CONTENT_W - pad * 2,
  });
  return y + h;
}

/** Logo als PNG; y = Oberkante (Top-Left). Fehlt das Logo → no-op. */
export async function drawLogo(
  ctx: PageContext,
  png: Uint8Array | null,
  x: number,
  y: number,
  w: number,
  h: number,
): Promise<void> {
  if (!png) return;
  try {
    const image = await ctx.doc.embedPng(png);
    ctx.page.drawImage(image, { x, y: toNative(y + h), width: w, height: h });
  } catch {
    // Logo nicht einbettbar → überspringen
  }
}

// --- Seite / Fonts -----------------------------------------------------------

export function newPage(doc: PDFDocument, dark = false): PDFPage {
  const page = doc.addPage([PAGE_W, PAGE_H]);
  if (dark) {
    page.drawRectangle({
      x: 0,
      y: 0,
      width: PAGE_W,
      height: PAGE_H,
      color: C.black,
    });
  }
  return page;
}

export async function embedFonts(
  doc: PDFDocument,
  assets: ReportAssets | null,
): Promise<ReportFonts> {
  try {
    doc.registerFontkit(fontkit);
  } catch {
    // fontkit nicht verfügbar → Helvetica-Fallback
  }
  const fallback = async (): Promise<PDFFont> => {
    try {
      return await doc.embedFont(StandardFonts.Helvetica, { subset: false });
    } catch {
      return await doc.embedFont(StandardFonts.Helvetica);
    }
  };
  const tryEmbed = async (bytes: Uint8Array | null): Promise<PDFFont> => {
    if (!bytes) return fallback();
    try {
      return await doc.embedFont(bytes, { subset: true });
    } catch {
      return fallback();
    }
  };
  const [
    serifRegular,
    serifBold,
    serifSemibold,
    sansLight,
    sansRegular,
    sansSemibold,
    sansBold,
  ] = await Promise.all([
    tryEmbed(assets?.serifRegular ?? null),
    tryEmbed(assets?.serifBold ?? null),
    tryEmbed(assets?.serifSemibold ?? null),
    tryEmbed(assets?.sansLight ?? null),
    tryEmbed(assets?.sansRegular ?? null),
    tryEmbed(assets?.sansSemibold ?? null),
    tryEmbed(assets?.sansBold ?? null),
  ]);
  return {
    serifRegular,
    serifBold,
    serifSemibold,
    sansLight,
    sansRegular,
    sansSemibold,
    sansBold,
  };
}
