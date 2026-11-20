/**
 * Sichtprüfungs-Skript: Generiert ein Test-PDF mit echten Fonts + Hölzle-Foto
 * (Logos entfallen — SVG-Rasterisierung braucht einen Browser).
 * Läuft über vitest, damit TS-Imports + Vite-Aliases funktionieren.
 *
 * Aufruf: npx vitest run scripts/gen-preview.test.ts
 * Output: scripts/preview/Innovationsbilanz_Preview.pdf
 */

import { describe, it } from 'vitest';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { computeScoring } from '../scoring/compute';
import { buildReport } from '../report/generator';
import { computeBenchmarks } from '../scoring/benchmarks';
import { GESTALTUNGSFELDER } from '../scoring/items';
import { identityOriginal, makeRows, type CompanySpec } from './fixtures';

const PUB = resolve(__dirname, '../../public');

function readFont(rel: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(PUB, rel)));
}

describe('preview', () => {
  // Läuft nur bei explizitem Aufruf, damit normale Testläufe kein PDF schreiben:
  //   $env:GEN_PREVIEW='1'; npx vitest run src/tests/gen-preview.test.ts
  it.skipIf(process.env.GEN_PREVIEW !== '1')('generiert Preview-PDF', { timeout: 120_000 }, async () => {
    // 12 Firmen mit gestreuten Werten, damit Benchmarks + Ränge entstehen
    const names = ['Musterfirma GmbH', 'Alpha GmbH', 'Beta GmbH', 'Gamma GmbH', 'Delta GmbH', 'Epsilon GmbH',
      'Zeta GmbH', 'Eta GmbH', 'Theta GmbH', 'Iota GmbH', 'Kappa GmbH', 'Lambda GmbH'];
    const codes = ['5', '4', '3', '2', '5', '4', '3', '5', '4', '2', '3', '4'];

    const { M1_ITEMS } = await import('../scoring/items');
    const companies: CompanySpec[] = names.map((name, i) => {
      const code = codes[i % codes.length];
      const m1: Record<string, string> = {};
      M1_ITEMS.forEach((item, itemIdx) => {
        // Streuung über Item-Index UND Firma, damit GF-Mittelwerte variieren
        // (Name-Länge streut kaum: fast alle Item-Namen sind 6 Zeichen lang)
        const jitter = (itemIdx + i) % 3;
        const c = ['5', '4', '3', '2', '1'][((Number(code) - 1 + jitter) % 5)];
        m1[item.newName] = c;
      });
      return {
        name,
        employees: '100',
        m1,
        m2: {},
        patents: ['2', '3', '4'],
        wir13: 'A1',
        str21: '4',
        str22: '2024',
      };
    });

    const result = computeScoring(makeRows(companies), { original: identityOriginal });
    const company = result.companies.find((c) => c.record.name === 'Musterfirma GmbH');
    if (!company) throw new Error('Musterfirma nicht gefunden');

    const assets = {
      sansLight: readFont('fonts/SourceSans3-Light.ttf'),
      sansRegular: readFont('fonts/SourceSans3-Regular.ttf'),
      sansSemibold: readFont('fonts/SourceSans3-Semibold.ttf'),
      sansBold: readFont('fonts/SourceSans3-Bold.ttf'),
      serifRegular: readFont('fonts/SourceSerif4-Regular.ttf'),
      serifSemibold: readFont('fonts/SourceSerif4-Semibold.ttf'),
      serifBold: readFont('fonts/SourceSerif4-Bold.ttf'),
      top100Dark: null,
      top100Light: null,
      iaoDark: null,
      iaoLight: null,
      hoenzle: readFont('hoenzle.png'),
      coverBg: readFont('bg-cover-green.png'),
      bgToc: readFont('bg-toc-green.png'),
      bgDivider: readFont('bg-divider-green.png'),
      bgIndex: readFont('bg-index-green-nobar.png'),
      bgBack: readFont('bg-back-green.png'),
      bandLever: readFont('band-lever.png'),
      top100Photo: readFont('top100-photo.png'),
      graphic1993: readFont('graphic-1993.png'),
      iaoLogo: readFont('iao-logo-s6.png'),
    };

    const benchMap = computeBenchmarks(result, GESTALTUNGSFELDER);
    const bench = company.record.sizeClass ? benchMap.get(company.record.sizeClass) ?? null : null;
    const bytes = await buildReport(company, bench, assets);
    const outDir = resolve(__dirname, 'preview');
    mkdirSync(outDir, { recursive: true });
    const out = resolve(outDir, 'Innovationsbilanz_Preview.pdf');
    writeFileSync(out, bytes);
    console.log(`Preview geschrieben: ${out} (${(bytes.length / 1024).toFixed(0)} KB)`);
  });
});
