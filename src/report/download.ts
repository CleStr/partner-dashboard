/**
 * Download-Helfer für die Innovationsbilanz-PDFs.
 *
 * - Lädt die Report-Assets einmalig und cached sie (Modul-Level-Promise).
 * - downloadCompanyPdf: erzeugt ein einzelnes PDF und löst den Browser-Download aus.
 * - downloadAllPdfsAsZip: erzeugt alle PDFs und packt sie in ein ZIP (store-only,
 *   da PDFs bereits komprimiert sind — keine jszip-Dependency nötig).
 */

import type { ScoredCompany } from '../scoring/model';
import type { ClassBenchmark } from '../scoring/benchmarks';
import { loadReportAssets, type ReportAssets } from './assets';
import { buildReport, reportFileName, REPORT_YEAR } from './generator';

// ---------------------------------------------------------------------------
// Asset-Cache (einmalig laden, dann wiederverwenden)
// ---------------------------------------------------------------------------

let assetsPromise: Promise<ReportAssets> | null = null;

function getAssets(): Promise<ReportAssets> {
  if (!assetsPromise) {
    assetsPromise = loadReportAssets();
  }
  return assetsPromise;
}

// ---------------------------------------------------------------------------
// Generierung
// ---------------------------------------------------------------------------

/** Erzeugt die PDF-Bytes für ein Unternehmen (Assets aus dem Cache). */
export async function generateCompanyPdf(
  company: ScoredCompany,
  benchmark: ClassBenchmark | null
): Promise<Uint8Array> {
  const assets = await getAssets();
  return buildReport(company, benchmark, assets);
}

// ---------------------------------------------------------------------------
// Browser-Download
// ---------------------------------------------------------------------------

function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Erzeugt das PDF für ein Unternehmen und lädt es im Browser herunter. */
export async function downloadCompanyPdf(
  company: ScoredCompany,
  benchmark: ClassBenchmark | null
): Promise<void> {
  const bytes = await generateCompanyPdf(company, benchmark);
  triggerDownload(new Blob([bytes as BlobPart], { type: 'application/pdf' }), reportFileName(company));
}

// ---------------------------------------------------------------------------
// Store-only-ZIP (ohne Dependency; PDFs sind bereits komprimiert)
// ---------------------------------------------------------------------------

/** CRC32 (IEEE 802.3, reflektiert) — Tabelle einmalig aufbauen. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/**
 * Baut ein minimales ZIP (Methode 0 = store, keine Kompression).
 * Layout: [local file header + data]*, central directory, EOCD.
 */
function buildZip(entries: ZipEntry[]): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    // Local file header (30 bytes + name)
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // flags: UTF-8 names
    lv.setUint16(8, 0, true); // method: store
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x21, true); // mod date (1980-01-01)
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true); // compressed
    lv.setUint32(22, size, true); // uncompressed
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra length
    local.set(nameBytes, 30);

    chunks.push(local, entry.data);

    // Central directory record (46 bytes + name)
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // flags: UTF-8
    cv.setUint16(10, 0, true); // method
    cv.setUint16(12, 0, true); // mod time
    cv.setUint16(14, 0x21, true); // mod date
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra
    cv.setUint16(32, 0, true); // comment
    cv.setUint16(34, 0, true); // disk number
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // local header offset
    cd.set(nameBytes, 46);
    central.push(cd);

    offset += local.length + size;
  }

  const centralSize = central.reduce((s, c) => s + c.length, 0);
  chunks.push(...central);

  // EOCD (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true); // disk
  ev.setUint16(6, 0, true); // start disk
  ev.setUint16(8, entries.length, true); // entries on disk
  ev.setUint16(10, entries.length, true); // total entries
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true); // central dir offset
  ev.setUint16(20, 0, true); // comment length
  chunks.push(eocd);

  return new Blob(chunks as BlobPart[], { type: 'application/zip' });
}

// ---------------------------------------------------------------------------
// Batch-Download
// ---------------------------------------------------------------------------

export interface BatchProgress {
  done: number;
  total: number;
  currentName: string | null;
}

/**
 * Erzeugt PDFs für alle Unternehmen und lädt sie als ZIP herunter.
 * onProgress wird nach jedem Unternehmen aufgerufen (UI-Fortschritt).
 * Fehler bei einzelnen Firmen werden gesammelt und zurückgegeben,
 * statt den ganzen Batch abzubrechen.
 */
export async function downloadAllPdfsAsZip(
  companies: ScoredCompany[],
  benchmarkFor: (c: ScoredCompany) => ClassBenchmark | null,
  onProgress?: (p: BatchProgress) => void
): Promise<{ failures: { name: string; error: string }[] }> {
  const assets = await getAssets();
  const entries: ZipEntry[] = [];
  const failures: { name: string; error: string }[] = [];
  const usedNames = new Set<string>();

  for (let i = 0; i < companies.length; i++) {
    const c = companies[i];
    const name = c.record.name ?? `(ohne Namen ${c.record.id})`;
    onProgress?.({ done: i, total: companies.length, currentName: name });
    try {
      const bytes = await buildReport(c, benchmarkFor(c), assets);
      // Namenskollisionen vermeiden (gleicher Firmenname)
      let fileName = reportFileName(c);
      let n = 2;
      while (usedNames.has(fileName)) {
        fileName = reportFileName(c).replace(/\.pdf$/, `_${n++}.pdf`);
      }
      usedNames.add(fileName);
      entries.push({ name: fileName, data: bytes });
    } catch (err) {
      failures.push({ name, error: err instanceof Error ? err.message : String(err) });
    }
    // Dem Browser Luft zum Rendern geben, damit die Fortschritts-UI reagiert
    await new Promise((r) => setTimeout(r, 0));
  }

  onProgress?.({ done: companies.length, total: companies.length, currentName: null });

  if (entries.length > 0) {
    const zip = buildZip(entries);
    triggerDownload(zip, `Innovationsbilanzen_${REPORT_YEAR}.zip`);
  }
  return { failures };
}
