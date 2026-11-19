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
  /** Cover-Hintergrundfoto (PNG) */
  coverBg: Uint8Array | null;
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
  const [top100Dark, top100Light, iaoDark, iaoLight, hoenzle, coverBg] = await Promise.all([
    rasterizeSvg(base + 'top100-logo-dark.svg', 137, 137),
    rasterizeSvg(base + 'top100-logo.svg', 137, 137),
    rasterizeSvg(base + 'iao-dark.svg', 258, 72),
    rasterizeSvg(base + 'iao.svg', 258, 72),
    fetchBytes(base + 'hoenzle.png'),
    fetchBytes(base + 'cover-bg.png'),
  ]);
  return {
    sansLight, sansRegular, sansSemibold, sansBold,
    serifRegular, serifSemibold, serifBold,
    top100Dark, top100Light, iaoDark, iaoLight,
    hoenzle, coverBg,
  };
}
