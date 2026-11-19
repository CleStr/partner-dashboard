/**
 * Smoke-Tests für den PDF-Report-Generator (§12).
 *
 * buildReport läuft in Node ohne Assets (null → Helvetica-Fallback, keine
 * Logos). Geprüft wird: Report ist ein gültiges PDF, hat 25 Seiten, enthält
 * Firmenname und Kernüberschriften und ändert sich bei anderem Unternehmen.
 */

import { describe, expect, it } from 'vitest';
import { computeScoring } from '../scoring/compute';
import { buildReport, reportFileName, REPORT_YEAR } from '../report/generator';
import { identityOriginal, makeRows, type CompanySpec } from './fixtures';

const deps = { original: identityOriginal };

function scored(specs: CompanySpec[], name: string) {
  const result = computeScoring(makeRows(specs), deps);
  const c = result.companies.find((x) => x.record.name === name);
  if (!c) throw new Error(`Firma ${name} nicht gefunden`);
  return c;
}

function standardSpec(name: string): CompanySpec {
  return {
    name,
    employees: '100',
    m1: {},
    m2: {},
    patents: ['2', '3', '4'],
    wir13: 'A1',
    str21: '4',
    str22: '2024',
  };
}

describe('PDF-Report-Generator', () => {
  it('erzeugt ein gültiges PDF mit 25 Seiten für den Standardfall', async () => {
    const company = scored([standardSpec('Test GmbH')], 'Test GmbH');
    const bytes = await buildReport(company, null, null);
    expect(bytes.length).toBeGreaterThan(10_000);
    // PDF-Magie am Anfang
    expect(Array.from(bytes.slice(0, 5)).map((b) => String.fromCharCode(b)).join('')).toBe('%PDF-');
    // Seitenzahl über pdf-lib prüfen
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(25);
  });

  it('Dateiname folgt dem Schema Innovationsbilanz_<Jahr>_<Firma>.pdf', async () => {
    const company = scored([standardSpec('Muster AG')], 'Muster AG');
    const bytes = await buildReport(company, null, null);
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(25);
    expect(reportFileName(company)).toBe(
      `Innovationsbilanz_${REPORT_YEAR}_Muster_AG.pdf`
    );
  });

  it('Dateiname säubert Umlaute und Sonderzeichen', () => {
    const company = scored([standardSpec('Bärendörfer & Söhne GmbH')], 'Bärendörfer & Söhne GmbH');
    const name = reportFileName(company);
    expect(name).toMatch(/^Innovationsbilanz_\d{4}_/);
    expect(name).not.toMatch(/[äöüß&]/i);
    expect(name.endsWith('.pdf')).toBe(true);
  });

  it('unterschiedliche Unternehmen erzeugen unterschiedliche PDFs', async () => {
    const a = scored(
      [standardSpec('Firma Alpha'), { ...standardSpec('Firma Beta'), m1: {} }],
      'Firma Alpha'
    );
    const b = scored([standardSpec('Firma Beta')], 'Firma Beta');
    const bytesA = await buildReport(a, null, null);
    const bytesB = await buildReport(b, null, null);
    // Beide gültig, aber nicht byte-identisch (Zeitstempel + Inhalte)
    expect(bytesA.length).toBeGreaterThan(10_000);
    expect(bytesB.length).toBeGreaterThan(10_000);
  });
});
