// Assets für die PDF-Generierung: Custom-Fonts und Logos.
// Im Browser werden Fonts aus public/fonts/ gefetcht und die SVG-Logos per
// Canvas zu PNG rasterisiert. In Tests/Node wird null übergeben — der
// Generator fällt dann auf Standard-Fonts zurück und lässt Logos weg.

export interface ReportAssets {
  /** Source Sans 3 (Light/Regular/Semibold/Bold) — Body-Font */
  sansLight: Uint8Array | null;
  sansRegular: Uint8Array | null;
  sansSemibold: Uint8Array | null;
  sansBold: Uint8Array | null;
  /** Source Serif 4 (Regular/Semibold/Bold) — Display-Font für Überschriften */
  serifRegular: Uint8Array | null;
  serifSemibold: Uint8Array | null;
  serifBold: Uint8Array | null;
  /** TOP-100-Logo für dunklen Grund (PNG) */
  top100Dark: Uint8Array | null;
  /** TOP-100-Logo für hellen Grund (PNG) */
  top100Light: Uint8Array | null;
  /** Fraunhofer-IAO-Logo für dunklen Grund (PNG) */
  iaoDark: Uint8Array | null;
  /** Fraunhofer-IAO-Logo für hellen Grund (PNG) */
  iaoLight: Uint8Array | null;
  /** Porträt Prof. Hölzle (Vorwort-Seite, PNG) */
  hoenzle: Uint8Array | null;
  /** Cover-Hintergrund: grüner Vorlagen-Verlauf (PNG) */
  coverBg: Uint8Array | null;
  /** TOC-Hintergrund: grüner Verlauf mit Kunst unten rechts (PNG) */
  bgToc: Uint8Array | null;
  /** Methodik-Divider-Hintergrund: grüner Verlauf (PNG) */
  bgDivider: Uint8Array | null;
  /** Index-Hero-Hintergrund: grüner Verlauf, Index-Bar ausgespart (PNG) */
  bgIndex: Uint8Array | null;
  /** Rückseiten-Hintergrund: grüner Verlauf (PNG) */
  bgBack: Uint8Array | null;
  /** Hebel-Band (Gradient + Gold-Kurven) aus der Vorlage, Text entfernt (PNG) */
  bandLever: Uint8Array | null;
  /** TOP-Innovatoren-Foto (S. 6 Photo-Box, PNG) */
  top100Photo: Uint8Array | null;
  /** Beige-Grafik „seit 1993" (S. 6, PNG) */
  graphic1993: Uint8Array | null;
  /** Fraunhofer-IAO-Logo mit grünem Symbol (S. 6, PNG) */
  iaoLogo: Uint8Array | null;
}

const FONT_FILES = {
  sansLight: 'fonts/SourceSans3-Light.ttf',
  sansRegular: 'fonts/SourceSans3-Regular.ttf',
  sansSemibold: 'fonts/SourceSans3-Semibold.ttf',
  sansBold: 'fonts/SourceSans3-Bold.ttf',
  serifRegular: 'fonts/SourceSerif4-Regular.ttf',
  serifSemibold: 'fonts/SourceSerif4-Semibold.ttf',
  serifBold: 'fonts/SourceSerif4-Bold.ttf',
} as const;

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

/** Rastert ein SVG per Canvas zu PNG-Bytes (nur Browser). */
async function rasterizeSvg(url: string, width: number, height: number): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const svgText = await res.text();
    const blob = new Blob([svgText], { type: 'image/svg+xml' });
    const blobUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('image load failed'));
        el.src = blobUrl;
      });
      const canvas = document.createElement('canvas');
      // 3x Auflösung für scharfe Darstellung im PDF
      canvas.width = Math.round(width * 3);
      canvas.height = Math.round(height * 3);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      const base64 = dataUrl.split(',')[1];
      if (!base64) return null;
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return bytes;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  } catch {
    return null;
  }
}

/** Lädt alle Report-Assets im Browser. Fehlt eine Ressource, ist der Wert null. */
export async function loadReportAssets(): Promise<ReportAssets> {
  const base = import.meta.env.BASE_URL ?? '/';
  const [sansLight, sansRegular, sansSemibold, sansBold, serifRegular, serifSemibold, serifBold] =
    await Promise.all(Object.values(FONT_FILES).map((f) => fetchBytes(base + f)));
  const [top100Dark, top100Light, iaoDark, iaoLight, hoenzle, coverBg, bgToc, bgDivider, bgIndex, bgBack, bandLever, top100Photo, graphic1993, iaoLogo] = await Promise.all([
    rasterizeSvg(base + 'top100-logo-dark.svg', 137, 137),
    rasterizeSvg(base + 'top100-logo.svg', 137, 137),
    rasterizeSvg(base + 'iao-dark.svg', 258, 72),
    rasterizeSvg(base + 'iao.svg', 258, 72),
    fetchBytes(base + 'hoenzle.png'),
    fetchBytes(base + 'bg-cover-green.png'),
    fetchBytes(base + 'bg-toc-green.png'),
    fetchBytes(base + 'bg-divider-green.png'),
    fetchBytes(base + 'bg-index-green-nobar.png'),
    fetchBytes(base + 'bg-back-green.png'),
    fetchBytes(base + 'band-lever.png'),
    fetchBytes(base + 'top100-photo.png'),
    fetchBytes(base + 'graphic-1993.png'),
    fetchBytes(base + 'iao-logo-s6.png'),
  ]);
  return {
    sansLight, sansRegular, sansSemibold, sansBold,
    serifRegular, serifSemibold, serifBold,
    top100Dark, top100Light, iaoDark, iaoLight,
    hoenzle, coverBg, bgToc, bgDivider, bgIndex, bgBack, bandLever,
    top100Photo, graphic1993, iaoLogo,
  };
}
