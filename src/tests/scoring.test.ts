/**
 * Automatisierte Tests der Bewertungs-Pipeline (§12).
 *
 * 14 geforderte Fälle:
 *  1.  vollständiger Standardfall
 *  2.  fehlendes Pflichtitem
 *  3.  leeres Kann-Feld
 *  4.  tatsächlicher Nullwert
 *  5.  nicht anwendbare Angabe
 *  6.  negative EBIT-Angabe
 *  7.  EBIT-Anteil über 100 %
 *  8.  gleiche Werte mehrerer Unternehmen (Ties)
 *  9.  inverse Bewertung unveränderter Produkte
 * 10.  Unternehmen exakt an einer Größenklassengrenze
 * 11.  doppelt importierter Fragebogen (Dublette)
 * 12.  widersprüchliche Top-Innovationsangaben
 * 13.  Rangänderung durch alternatives Modulgewicht
 * 14.  Rangänderung durch alternative M1-Gewichtung
 *
 * Abnahmekriterien (§12): Reproduzierbarkeit, Gewichtssummen, Ränge je
 * Größenklasse, Kann-Felder ohne Primärmodell-Einfluss, Freitexte ohne
 * Score-Einfluss, Sensitivitätsmodelle vergleichbar, Warnungen auf
 * Rohdaten zurückführbar, offene Parameter nicht als beschlossen.
 */

import { describe, expect, it } from 'vitest';
import { computeScoring } from '../scoring/compute';
import { DEFAULT_CONFIG, WEIGHT_MODELS, M2_INDICATORS } from '../scoring/config';
import { M1_ITEMS, GESTALTUNGSFELDER } from '../scoring/items';
import {
  LIKERT5_RECODE,
  LIKERT5_ENTWICKLUNG_RECODE,
  recodeM1,
  recodeM3,
  parsePercent,
  parseEmployeeCount,
  patentAverage,
  sizeClassFromCount,
} from '../scoring/recoding';
import { rowValue } from '../mapping';
import { percentileRanks } from '../scoring/percentile';
import { identityOriginal, makeRows, type CompanySpec } from './fixtures';

const deps = { original: identityOriginal };

function run(specs: CompanySpec[], llmInnovationScores?: Map<string, number>) {
  return computeScoring(makeRows(specs), deps, undefined, llmInnovationScores);
}

function companyByName(result: ReturnType<typeof computeScoring>, name: string) {
  const c = result.companies.find((x) => x.record.name === name);
  if (!c) throw new Error(`Firma ${name} nicht gefunden`);
  return c;
}

// ---------------------------------------------------------------------------
// Fall 1: vollständiger Standardfall
// ---------------------------------------------------------------------------

describe('Fall 1: vollständiger Standardfall', () => {
  it('berechnet M1/M2/M3 und Gesamtindex reproduzierbar', () => {
    const specs: CompanySpec[] = [
      { name: 'Firma Alpha', employees: '100', str21: '4', patents: ['10', '20', '30'], wir13: 'A1' },
      { name: 'Firma Beta', employees: '100', str21: '3', patents: ['5', '5', '5'], wir13: 'A1' },
      { name: 'Firma Gamma', employees: '100', str21: '5', patents: ['1', '1', '1'], wir13: 'A1' },
    ];
    const r1 = run(specs);
    const r2 = run(specs);

    // Reproduzierbarkeit
    for (const c of r1.companies) {
      const c2 = r2.companies.find((x) => x.record.id === c.record.id)!;
      for (const ix of c.indices) {
        const ix2 = c2.indices.find((x) => x.modelKey === ix.modelKey)!;
        expect(ix.total).toBe(ix2.total);
      }
    }

    const alpha = companyByName(r1, 'Firma Alpha');
    expect(alpha.record.m1ValidCount).toBe(66);
    expect(alpha.m1?.scoreA).toBeCloseTo(75, 5); // alle '4' → 75
    expect(alpha.m1?.scoreB).toBeCloseTo(75, 5);
    expect(alpha.m2?.score).not.toBeNull();
    // Ohne LLM-Lauf ist Modul 3 leer (kein Provisorium mehr)
    expect(alpha.m3?.provisionalScore).toBeNull();
    expect(alpha.m3?.source).toBe('none');
    expect(alpha.status.status).toBe('eligible');

    // Gesamtindex = gewichtete Summe (70/20/10), M3-Gewicht wird
    // implizit auf M1/M2 umverteilt, solange kein KI-Score vorliegt
    const primary = alpha.indices.find((i) => i.modelKey === 'primary')!;
    expect(primary.total).not.toBeNull();
    const expectedNoM3 =
      (0.7 * (alpha.m1?.scoreA ?? 0) + 0.2 * (alpha.m2?.score ?? 0)) / 0.9;
    expect(primary.total!).toBeCloseTo(expectedNoM3, 5);

    // Nach LLM-Lauf: KI-Innovationsscore (1–5) wird auf 0–100 reskaliert
    // und fließt mit 10 % in den Gesamtindex ein
    const r3 = run(specs, new Map([['Unbekannte Datei::row-0', 4]]));
    const alphaLlm = companyByName(r3, 'Firma Alpha');
    expect(alphaLlm.m3?.provisionalScore).toBe(80); // 4 × 20
    expect(alphaLlm.m3?.source).toBe('llm');
    const primaryLlm = alphaLlm.indices.find((i) => i.modelKey === 'primary')!;
    const expectedWithM3 =
      0.7 * (alphaLlm.m1?.scoreA ?? 0) +
      0.2 * (alphaLlm.m2?.score ?? 0) +
      0.1 * (alphaLlm.m3?.provisionalScore ?? 0);
    expect(primaryLlm.total!).toBeCloseTo(expectedWithM3, 5);

    // Gewichtssummen der Modelle
    for (const model of WEIGHT_MODELS) {
      const w = model.weights;
      expect(w.m1 + w.m2 + w.m3).toBeCloseTo(1, 10);
    }
    const m2WeightSum = M2_INDICATORS.reduce((a, b) => a + b.weight, 0);
    expect(m2WeightSum).toBeCloseTo(1, 10);
  });

  it('vergibt Ränge nur innerhalb der Größenklasse', () => {
    const r = run([
      { name: 'Klein A', employees: '10', m1: allM1('5') },
      { name: 'Klein B', employees: '20', m1: allM1('3') },
      { name: 'Groß A', employees: '500', m1: allM1('3') },
      { name: 'Groß B', employees: '800', m1: allM1('5') },
    ]);
    const kleinA = companyByName(r, 'Klein A');
    const kleinB = companyByName(r, 'Klein B');
    const grossA = companyByName(r, 'Groß A');
    const grossB = companyByName(r, 'Groß B');

    const rank = (c: ReturnType<typeof companyByName>) =>
      c.indices.find((i) => i.modelKey === 'primary')!.rank;
    expect(rank(kleinA)).toBe(1);
    expect(rank(kleinB)).toBe(2);
    expect(rank(grossB)).toBe(1);
    expect(rank(grossA)).toBe(2);
    expect(kleinA.indices[0].rankBase).toBe(2);
    expect(grossB.indices[0].rankBase).toBe(2);
  });

  it('vergibt KEINE Ränge an Test-Datensätze und unvollständige Firmen', () => {
    const r = run([
      { name: 'Echte Firma', employees: '100', m1: allM1('5') },
      { name: 'Testfirma GmbH', employees: '100', m1: allM1('5') },
      { name: 'Mit Lücke', employees: '100', m1: { KMW_01: '' } },
    ]);
    const echte = companyByName(r, 'Echte Firma');
    const testfirma = companyByName(r, 'Testfirma GmbH');
    const luecke = companyByName(r, 'Mit Lücke');

    // Test-Datensatz erkannt?
    expect(testfirma.record.isTest).toBe(true);
    expect(luecke.status.status).toBe('data_incomplete');

    // Rang-Basis darf NUR die bewertbare Firma enthalten
    expect(echte.indices[0].rank).toBe(1);
    expect(echte.indices[0].rankBase).toBe(1);
    expect(testfirma.indices[0].rank).toBeNull();
    expect(luecke.indices[0].rank).toBeNull();
    expect(r.ranked).toHaveLength(1);
  });
});

function allM1(code: string): Record<string, string> {
  const m1: Record<string, string> = {};
  for (const item of M1_ITEMS) m1[item.newName] = code;
  return m1;
}

// ---------------------------------------------------------------------------
// Fall 2: fehlendes Pflichtitem
// ---------------------------------------------------------------------------

describe('Fall 2: fehlendes Pflichtitem', () => {
  it('markiert Firma als data_incomplete und erzeugt P5-Befund', () => {
    const r = run([
      { name: 'Komplett', employees: '100' },
      { name: 'Mit Lücke', employees: '100', m1: { KMW_01: '' } },
    ]);
    const luecke = companyByName(r, 'Mit Lücke');
    expect(luecke.record.m1ValidCount).toBe(65);
    expect(luecke.record.m1Completeness).toBeCloseTo(65 / 66, 5);
    // completenessThreshold = 1.0 → data_incomplete
    expect(luecke.status.status).toBe('data_incomplete');
    expect(r.ranked.find((c) => c.record.name === 'Mit Lücke')).toBeUndefined();

    const p5 = r.findings.find((f) => f.ruleId === 'P5' && f.companyId === luecke.record.id);
    expect(p5).toBeDefined();
    expect(p5!.explanation).toContain('1 von 66');

    // GF kunden_markt hat nur noch 5 gültige Items, Mittelwert bleibt korrekt
    const gf = luecke.m1?.gfScores.find((g) => g.gf === 'kunden_markt')!;
    expect(gf.validItems).toBe(5);
    expect(gf.missingItems).toBe(1);
    expect(gf.mean).toBeCloseTo(75, 5);
    // scoreA bleibt null, weil nicht alle 8 GFs einen Mittelwert haben? Nein:
    // kunden_markt hat noch 5 gültige → mean vorhanden → scoreA berechenbar
    expect(luecke.m1?.scoreA).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Fall 3: leeres Kann-Feld
// ---------------------------------------------------------------------------

describe('Fall 3: leeres Kann-Feld', () => {
  it('Kann-Feld (WIR_09) verändert den Primär-Score nicht', () => {
    const base = run([{ name: 'Ohne Kann', employees: '100' }]);
    const mitKann = run([
      { name: 'Mit Kann', employees: '100', kann: { WIR_09: 'irgendwas' } },
    ]);
    const ohneKann = run([{ name: 'Ohne Kann', employees: '100' }]);

    const t1 = base.companies[0].indices.find((i) => i.modelKey === 'primary')!.total;
    const t2 = ohneKann.companies[0].indices.find((i) => i.modelKey === 'primary')!.total;
    const t3 = mitKann.companies[0].indices.find((i) => i.modelKey === 'primary')!.total;
    expect(t1).toBe(t2);
    expect(t1).toBe(t3); // Kann-Feld fließt nicht in den Primär-Score ein
  });
});

// ---------------------------------------------------------------------------
// Fall 4: tatsächlicher Nullwert
// ---------------------------------------------------------------------------

describe('Fall 4: tatsächlicher Nullwert (Patente, WIR_13=Nein)', () => {
  it('behandelt 0 Patente als tatsächlichen Nullwert, nicht als fehlend', () => {
    const r = run([
      { name: 'Null-Patente', employees: '100', wir13: 'A2' },
      { name: 'Mit Patenten', employees: '100', patents: ['10', '10', '10'], wir13: 'A1' },
    ]);
    const zero = companyByName(r, 'Null-Patente');
    expect(zero.record.patentState?.kind).toBe('actual_zero');
    expect(zero.record.patentAverage).toBe(0);

    // Patent-Indikator hat einen Perzentilrang (0 ist gültiger Wert)
    const pat = zero.m2?.indicators.find((i) => i.key === 'PATENTE')!;
    expect(pat.rawValue).toBe(0);
    expect(pat.percentile).not.toBeNull();
    expect(pat.percentile!).toBeLessThan(pat.percentile! + 1); // existiert
  });
});

// ---------------------------------------------------------------------------
// Fall 5: nicht anwendbare Angabe
// ---------------------------------------------------------------------------

describe('Fall 5: nicht anwendbare Angabe (entwicklungsprozess, Code 1)', () => {
  it('rechnet n.r. aus dem GF-Mittelwert heraus (Nenner = gültige Items)', () => {
    const r = run([
      {
        name: 'Mit n.r.',
        employees: '100',
        m1: { OPI_02: '1', OPI_03: '1' }, // beide entwicklungsprozess-Items n.r.
      },
      { name: 'Ohne n.r.', employees: '100' },
    ]);
    const mit = companyByName(r, 'Mit n.r.');
    const ohne = companyByName(r, 'Ohne n.r.');

    const gfMit = mit.m1?.gfScores.find((g) => g.gf === 'open_innovation')!;
    const gfOhne = ohne.m1?.gfScores.find((g) => g.gf === 'open_innovation')!;
    expect(gfMit.notApplicableItems).toBe(2);
    expect(gfMit.validItems).toBe(7);
    expect(gfMit.mean).toBeCloseTo(75, 5); // 7 gültige '4'er → 75
    expect(gfOhne.validItems).toBe(9);
    expect(gfMit.mean).toBeCloseTo(gfOhne.mean!, 5); // gleicher Mittelwert

    // scoreA bleibt berechenbar (alle 8 GFs haben einen Mittelwert)
    expect(mit.m1?.scoreA).toBeCloseTo(75, 5);
    // n.r. zählt als beantwortet → Firma bleibt bewertbar (Nutzer-Entscheidung A)
    expect(mit.record.m1AnsweredCount).toBe(66);
    expect(mit.record.m1Completeness).toBe(1);
    expect(mit.status.status).toBe('eligible');
  });

  it('entwicklungsprozess-Rekodierung: 3 → 25 (nicht 50)', () => {
    expect(LIKERT5_ENTWICKLUNG_RECODE['3']).toBe(25);
    expect(LIKERT5_RECODE['3']).toBe(50);
    const st = recodeM1('3', 'likert5_entwicklung');
    expect(st.kind === 'valid' ? st.value : null).toBe(25);
    const nr = recodeM1('1', 'likert5_entwicklung');
    expect(nr.kind).toBe('not_applicable');
  });
});

// ---------------------------------------------------------------------------
// Fall 6: negative EBIT-Angabe
// ---------------------------------------------------------------------------

describe('Fall 6: negative EBIT-Angabe', () => {
  it('markiert negativen EBIT-Anteil als P2-Befund, löscht ihn NICHT', () => {
    const r = run([
      { name: 'Negativ', employees: '100', m2: { WIR_02: '-5', WIR_04: '30', WIR_06: '25', WIR_08: '50' } },
    ]);
    const neg = companyByName(r, 'Negativ');
    const wir02 = neg.record.m2Values.get('WIR_02');
    expect(wir02).toBe(-5); // wird nicht gelöscht

    const p2 = r.findings.find((f) => f.ruleId === 'P2' && f.variable === 'WIR_02');
    expect(p2).toBeDefined();
    expect(p2!.severity).toBe('hoch');
    expect(p2!.explanation).toContain('negativ');
    expect(p2!.reviewStatus).toBe('offen');
  });
});

// ---------------------------------------------------------------------------
// Fall 7: EBIT-Anteil über 100 %
// ---------------------------------------------------------------------------

describe('Fall 7: EBIT-Anteil über 100 %', () => {
  it('markiert >100 % als P2-Befund, löscht ihn NICHT', () => {
    const r = run([
      { name: 'Überhöht', employees: '100', m2: { WIR_02: '120' } },
    ]);
    const ueber = companyByName(r, 'Überhöht');
    expect(ueber.record.m2Values.get('WIR_02')).toBe(120);

    const p2 = r.findings.find((f) => f.ruleId === 'P2' && f.variable === 'WIR_02');
    expect(p2).toBeDefined();
    expect(p2!.explanation).toContain('über 100');
  });
});

// ---------------------------------------------------------------------------
// Fall 8: gleiche Werte mehrerer Unternehmen (Ties)
// ---------------------------------------------------------------------------

describe('Fall 8: gleiche Werte mehrerer Unternehmen (Ties)', () => {
  it('vergibt bei Ties den Midrank-Perzentilrang', () => {
    const r = run([
      { name: 'T1', employees: '100', m2: { WIR_01: '50' } },
      { name: 'T2', employees: '100', m2: { WIR_01: '50' } },
      { name: 'T3', employees: '100', m2: { WIR_01: '50' } },
      { name: 'Hoch', employees: '100', m2: { WIR_01: '80' } },
    ]);
    const t1 = companyByName(r, 'T1');
    const wir01 = t1.m2?.indicators.find((i) => i.key === 'WIR_01')!;
    // 3 Ties auf Rang 1–3 → Midrank 2 → (2-0.5)/4 × 100 = 37.5
    expect(wir01.percentile).toBeCloseTo(37.5, 5);

    const hoch = companyByName(r, 'Hoch');
    const wir01Hoch = hoch.m2?.indicators.find((i) => i.key === 'WIR_01')!;
    expect(wir01Hoch.percentile).toBeCloseTo(87.5, 5);

    // Direkter Perzentil-Test
    const pr = percentileRanks([
      { id: 'a', value: 50 },
      { id: 'b', value: 50 },
      { id: 'c', value: 50 },
      { id: 'd', value: 80 },
    ]);
    expect(pr.ranks.get('a')).toBeCloseTo(37.5, 5);
    expect(pr.ranks.get('d')).toBeCloseTo(87.5, 5);
    expect(pr.n).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// Fall 9: inverse Bewertung unveränderter Produkte
// ---------------------------------------------------------------------------

describe('Fall 9: inverse Bewertung (WIR_07/WIR_08)', () => {
  it('niedrigerer Anteil unveränderter Produkte → höherer Perzentilrang', () => {
    const r = run([
      { name: 'Wenig unverändert', employees: '100', m2: { WIR_07: '10', WIR_08: '10' } },
      { name: 'Viel unverändert', employees: '100', m2: { WIR_07: '90', WIR_08: '90' } },
    ]);
    const wenig = companyByName(r, 'Wenig unverändert');
    const viel = companyByName(r, 'Viel unverändert');

    const pWenig = wenig.m2?.indicators.find((i) => i.key === 'WIR_07')!;
    const pViel = viel.m2?.indicators.find((i) => i.key === 'WIR_07')!;
    expect(pWenig.percentile!).toBeGreaterThan(pViel.percentile!);

    // In der Rangfolge der Klasse liegt "wenig unverändert" vorne
    const rankWenig = wenig.indices.find((i) => i.modelKey === 'primary')!.rank;
    const rankViel = viel.indices.find((i) => i.modelKey === 'primary')!.rank;
    expect(rankWenig!).toBeLessThan(rankViel!);
  });
});

// ---------------------------------------------------------------------------
// Fall 10: Unternehmen exakt an einer Größenklassengrenze
// ---------------------------------------------------------------------------

describe('Fall 10: Größenklassengrenze', () => {
  it('50 → A, 51 → B, 200 → B, 201 → C', () => {
    expect(sizeClassFromCount(50)).toBe('A');
    expect(sizeClassFromCount(51)).toBe('B');
    expect(sizeClassFromCount(200)).toBe('B');
    expect(sizeClassFromCount(201)).toBe('C');

    const r = run([
      { name: 'G50', employees: '50' },
      { name: 'G51', employees: '51' },
      { name: 'G200', employees: '200' },
      { name: 'G201', employees: '201' },
    ]);
    expect(companyByName(r, 'G50').record.sizeClass).toBe('A');
    expect(companyByName(r, 'G51').record.sizeClass).toBe('B');
    expect(companyByName(r, 'G200').record.sizeClass).toBe('B');
    expect(companyByName(r, 'G201').record.sizeClass).toBe('C');
  });

  it('parst Problemwerte konservativ', () => {
    expect(parseEmployeeCount('<50').sizeClass).toBe('A');
    expect(parseEmployeeCount('<50').reviewHint).toBe(true);
    expect(parseEmployeeCount('45-50').value).toBeCloseTo(47.5, 5);
    expect(parseEmployeeCount('2.000').value).toBe(2000);
    expect(parseEmployeeCount('83 im Stammhaus').value).toBe(83);
    expect(parseEmployeeCount('n.a.').value).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Fall 11: doppelt importierter Fragebogen
// ---------------------------------------------------------------------------

describe('Fall 11: doppelt importierter Fragebogen', () => {
  it('erkennt Dublette über normalisierten Namen und schließt sie aus', () => {
    const r = run([
      { name: 'Musterfirma GmbH', employees: '100' },
      { name: 'musterfirma  gmbh', employees: '100' }, // Groß/Klein + Doppel-Leerzeichen
      { name: 'Andere GmbH', employees: '100' },
    ]);
    const dup = companyByName(r, 'musterfirma  gmbh');
    expect(dup.record.duplicateOf).toBe('row-0');
    expect(dup.status.status).toBe('data_incomplete');
    expect(r.ranked.length).toBe(2);
    expect(r.quality.duplicates).toBe(1);
  });

  it('abgeschickte Antwort gewinnt gegen nicht abgeschickten Stub — unabhängig von der Reihenfolge', () => {
    const specs = (order: 'alt-zuerst' | 'neu-zuerst') =>
      order === 'alt-zuerst'
        ? [
            { name: 'LABOKLIN', employees: '100', submitted: '2026-10-25 21:25:58', sourceFile: 'alt.csv' },
            { name: 'Laboklin ', employees: '100', submitted: null, sourceFile: 'neu.csv' }, // Stub: kein Absende-Datum
          ]
        : [
            { name: 'Laboklin ', employees: '100', submitted: null, sourceFile: 'neu.csv' }, // Stub zuerst
            { name: 'LABOKLIN', employees: '100', submitted: '2026-10-25 21:25:58', sourceFile: 'alt.csv' },
          ];

    for (const order of ['alt-zuerst', 'neu-zuerst'] as const) {
      const r = run(specs(order));
      const winner = companyByName(r, 'LABOKLIN');
      const loser = companyByName(r, 'Laboklin'); // Name wird getrimmt
      expect(winner.record.duplicateOf).toBeNull();
      expect(loser.record.duplicateOf).toBe(winner.record.id);
      expect(r.ranked.length).toBe(1);
      expect(r.quality.duplicates).toBe(1);
    }
  });

  it('bei zwei abgeschickten Antworten gewinnt das neuere Absende-Datum', () => {
    const r = run([
      { name: 'Alte Antwort GmbH', employees: '100', submitted: '2026-01-01 10:00:00' },
      { name: 'alte antwort gmbh', employees: '100', submitted: '2026-11-15 09:30:00' },
    ]);
    const winner = companyByName(r, 'alte antwort gmbh');
    const loser = companyByName(r, 'Alte Antwort GmbH');
    expect(winner.record.duplicateOf).toBeNull();
    expect(loser.record.duplicateOf).toBe(winner.record.id);
  });

  it('bei identischem Absende-Status gewinnt die vollständigere Antwort (mehr M1-Items)', () => {
    // Beide nicht abgeschickt; Zeile 2 beantwortet nur 30 von 66 M1-Items
    // (Rest explizit leer → missing, da makeRow defaultM1() untermischt).
    const partialM1: Record<string, string> = {};
    const all = M1_ITEMS.map((i) => i.newName);
    all.forEach((k, idx) => {
      partialM1[k] = idx < 30 ? '4' : '';
    });
    const r = run([
      { name: 'Vollstaendigere GmbH', employees: '100', submitted: null },
      { name: 'vollstaendigere  gmbh', employees: '100', submitted: null, m1: partialM1 },
    ]);
    const winner = companyByName(r, 'Vollstaendigere GmbH');
    const loser = companyByName(r, 'vollstaendigere  gmbh');
    expect(winner.record.m1AnsweredCount).toBeGreaterThan(loser.record.m1AnsweredCount);
    expect(loser.record.duplicateOf).toBe(winner.record.id);
  });
});

// ---------------------------------------------------------------------------
// Fall 11b: nicht abgeschickter Fragebogen (Nutzer-Entscheidung: nur
// abgeschickte Bögen zählen für Statistik UND Bewertung)
// ---------------------------------------------------------------------------

describe('Fall 11b: nicht abgeschickter Fragebogen', () => {
  it('markiert vollständige, aber nicht abgeschickte Antwort als data_incomplete und schließt sie aus der Wertung aus', () => {
    const r = run([
      { name: 'Abgeschickt GmbH', employees: '100', submitted: '2026-01-01 12:00:00' },
      { name: 'Ohne Absenden GmbH', employees: '100', submitted: null }, // M1 vollständig, aber nie abgeschickt
    ]);
    const oh = companyByName(r, 'Ohne Absenden GmbH');
    expect(oh.record.m1Completeness).toBe(1); // M1 vollständig …
    expect(oh.record.submittedAt).toBeNull();
    expect(oh.status.status).toBe('data_incomplete'); // … trotzdem nicht bewertbar
    expect(oh.status.reasons[0]).toContain('nicht abgeschickt');
    expect(r.ranked.find((c) => c.record.name === 'Ohne Absenden GmbH')).toBeUndefined();
    expect(r.ranked).toHaveLength(1);
    expect(r.quality.notSubmitted).toBe(1);
    expect(r.quality.complete).toBe(1);
  });

  it('Default ohne submitted-Angabe gilt als abgeschickt (bewertbar)', () => {
    const r = run([{ name: 'Default GmbH', employees: '100' }]);
    const def = companyByName(r, 'Default GmbH');
    expect(def.record.submittedAt).toBe('2026-01-01 12:00:00');
    expect(def.status.status).toBe('eligible');
    expect(r.ranked).toHaveLength(1);
    expect(r.quality.notSubmitted).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Fall 12: widersprüchliche Top-Innovationsangaben
// ---------------------------------------------------------------------------

describe('Fall 12: widersprüchliche Top-Innovationsangaben', () => {
  it('P4: sehr starke Wirkung bei minimalem Marktneuheits-Anteil', () => {
    const r = run([
      { name: 'Widerspruch', employees: '100', str21: '5', m2: { WIR_01: '2' } },
    ]);
    const p4 = r.findings.find((f) => f.ruleId === 'P4');
    expect(p4).toBeDefined();
    expect(p4!.explanation).toContain('Widerspruch');
  });

  it('P3: Einführungsjahr in der Zukunft', () => {
    const r = run([
      { name: 'Zukunft', employees: '100', str21: '4', str22: '2099' },
    ]);
    const p3 = r.findings.find((f) => f.ruleId === 'P3');
    expect(p3).toBeDefined();
    expect(p3!.explanation).toContain('Zukunft');
  });

  it('P1: Prozentsummen-Abweichung über Toleranz', () => {
    const r = run([
      {
        name: 'Schief',
        employees: '100',
        m2: { WIR_01: '40', WIR_03: '20', WIR_05: '10', WIR_07: '10' }, // Summe 80 ≠ 100
      },
    ]);
    const p1 = r.findings.find((f) => f.ruleId === 'P1');
    expect(p1).toBeDefined();
    expect(p1!.explanation).toContain('80.0');
  });
});

// ---------------------------------------------------------------------------
// Fall 13: Rangänderung durch alternatives Modulgewicht
// ---------------------------------------------------------------------------

describe('Fall 13: Rangänderung durch alternatives Modulgewicht', () => {
  it('M3 bleibt ohne LLM-Lauf leer und KI-Scores drehen die Rangfolge', () => {
    // Alpha: stark in M1, schwach in M2, KI-Innovationsscore 1
    // Beta:  mittelmäßig in M1 (~56), stark in M2, KI-Innovationsscore 5
    // Gamma: überall Mittelmaß, KI-Innovationsscore 3 (liefert die nötige
    //        Perzentil-Spreizung: mit nur 2 Firmen ist der Perzentilabstand
    //        max. 50 und Beta überholt Alpha im S2-Modell nicht)
    const betaM1 = allM1('3');
    for (const item of M1_ITEMS.filter(
      (i) => i.gf === 'kunden_markt' || i.gf === 'strategie',
    )) {
      betaM1[item.newName] = '4';
    }
    const specs: CompanySpec[] = [
      {
        name: 'Alpha',
        employees: '100',
        m1: allM1('5'),
        m2: { WIR_01: '10', WIR_02: '10', WIR_03: '10', WIR_04: '10', WIR_05: '10', WIR_06: '10', WIR_07: '70', WIR_08: '70' },
        str21: '1',
      },
      {
        name: 'Beta',
        employees: '100',
        m1: betaM1,
        m2: { WIR_01: '60', WIR_02: '60', WIR_03: '60', WIR_04: '60', WIR_05: '60', WIR_06: '60', WIR_07: '10', WIR_08: '10' },
        str21: '5',
      },
      {
        name: 'Gamma',
        employees: '100',
        m1: allM1('3'),
        m2: { WIR_01: '30', WIR_02: '30', WIR_03: '30', WIR_04: '30', WIR_05: '30', WIR_06: '30', WIR_07: '50', WIR_08: '50' },
        str21: '3',
      },
    ];

    // Phase 1 — vor dem LLM-Lauf: M3 bleibt leer, M1/M2-Gewichte werden
    // implizit umverteilt (primary: 0.7/0.2 → normiert auf 0.9).
    const r0 = run(specs);
    const alpha0 = companyByName(r0, 'Alpha');
    expect(alpha0.m3?.provisionalScore).toBeNull();
    expect(alpha0.m3?.source).toBe('none');
    const expected0 = (0.7 * (alpha0.m1?.scoreA ?? 0) + 0.2 * (alpha0.m2?.score ?? 0)) / 0.9;
    expect(alpha0.indices.find((i) => i.modelKey === 'primary')!.total).toBeCloseTo(expected0, 5);

    // Phase 2 — nach dem LLM-Lauf: Score-Map (case_key → KI-Innovationsscore)
    // füllt M3 (×20 auf 0–100) und dreht die Rangfolge im S2-Modell.
    const llmScores = new Map<string, number>([
      ['Unbekannte Datei::row-0', 1], // Alpha
      ['Unbekannte Datei::row-1', 5], // Beta
      ['Unbekannte Datei::row-2', 3], // Gamma
    ]);
    const r = run(specs, llmScores);
    const alpha = companyByName(r, 'Alpha');
    const beta = companyByName(r, 'Beta');
    const gamma = companyByName(r, 'Gamma');

    expect(alpha.m3?.provisionalScore).toBe(20);
    expect(alpha.m3?.source).toBe('llm');
    expect(beta.m3?.provisionalScore).toBe(100);
    expect(gamma.m3?.provisionalScore).toBe(60);

    const rankOf = (c: ReturnType<typeof companyByName>, key: string) =>
      c.indices.find((i) => i.modelKey === key)!.rank;

    // Primärmodell (M1 70 %): Alpha bleibt vor Beta
    expect(rankOf(alpha, 'primary')).toBe(1);
    expect(rankOf(beta, 'primary')).toBe(2);

    // S2 (M1 60 %, M3 15 %): Beta überholt Alpha
    // Alpha M1=100, M2≈16.7, M3=20; Beta M1≈56.3, M2≈83.3, M3=100
    // primary: A ≈ 75.3 > B ≈ 66.0 — S2: B ≈ 69.6 > A ≈ 67.2
    const rankAlphaS2 = rankOf(alpha, 'S2');
    const rankBetaS2 = rankOf(beta, 'S2');
    expect(rankAlphaS2).toBe(2);
    expect(rankBetaS2).toBe(1);

    // Robustheit: Alpha wechselt 1 Platz → robust (≤ 2)
    expect(alpha.robustness).toBe('robust');
    expect(beta.robustness).toBe('robust');
  });
});

// ---------------------------------------------------------------------------
// Fall 14: Rangänderung durch alternative M1-Gewichtung (A vs. B)
// ---------------------------------------------------------------------------

describe('Fall 14: alternative M1-Gewichtung (scoreA vs. scoreB)', () => {
  it('M1-A (GF-gleichgewichtet) und M1-B (Item-gleichgewichtet) können abweichen', () => {
    // Firma mit stark ungleichmäßigem GF-Profil:
    // kunden_markt 6 Items '5', alle anderen '1'
    const m1: Record<string, string> = {};
    for (const item of M1_ITEMS) m1[item.newName] = '1';
    for (const item of M1_ITEMS.filter((i) => i.gf === 'kunden_markt')) m1[item.newName] = '5';

    const r = run([
      { name: 'Schief', employees: '100', m1 },
      { name: 'Gleich', employees: '100', m1: allM1('4') },
    ]);
    const schief = companyByName(r, 'Schief');
    const gleich = companyByName(r, 'Gleich');

    // M1-A: 1 GF mit 100, 7 GFs mit 0 → 12.5
    expect(schief.m1?.scoreA).toBeCloseTo(100 / 8, 5);
    // M1-B: 6×100 + 58×0 / 64 → 9.375
    // (OPI_02/OPI_03 sind likert5_entwicklung: '1' = n.r., nicht 0 → 64 gültige Items)
    expect(schief.m1?.scoreB).toBeCloseTo((6 * 100) / 64, 5);
    expect(gleich.m1?.scoreA).toBeCloseTo(75, 5);
    expect(gleich.m1?.scoreB).toBeCloseTo(75, 5);

    // scoreA ≠ scoreB beim schiefen Profil
    expect(Math.abs(schief.m1!.scoreA! - schief.m1!.scoreB!)).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------------------
// Abnahmekriterien: weitere Checks
// ---------------------------------------------------------------------------

describe('Abnahmekriterien (§12)', () => {
  it('Freitexte (STR_22, Kann-Felder) verändern keine quantitativen Scores', () => {
    const r1 = run([{ name: 'F', employees: '100' }]);
    const r2 = run([{ name: 'F', employees: '100', str22: '2020', kann: { WIR_09: 'Text' } }]);
    const t1 = r1.companies[0].indices.find((i) => i.modelKey === 'primary')!.total;
    const t2 = r2.companies[0].indices.find(i => i.modelKey === 'primary')!.total;
    expect(t1).toBe(t2);
  });

  it('Test-Datensätze werden automatisch erkannt und ausgeschlossen', () => {
    const r = run([
      { name: 'Echte Firma', employees: '100' },
      { name: 'Testanmeldung GmbH', employees: '100' },
      { name: 'compamedia test', employees: '100' },
    ]);
    expect(r.quality.testRows).toBe(2);
    expect(r.ranked.length).toBe(1);
    expect(companyByName(r, 'Testanmeldung GmbH').record.isTest).toBe(true);
  });

  it('Patent-Durchschnitt: Ø 2023–2025, WIR_13=Nein → 0', () => {
    const avg = patentAverage('10', '20', '30', 'A1');
    expect(avg.average).toBeCloseTo(20, 5);
    expect(avg.state.kind).toBe('valid');

    const zero = patentAverage(null, null, null, 'A2');
    expect(zero.average).toBe(0);
    expect(zero.state.kind).toBe('actual_zero');

    const missing = patentAverage(null, null, null, null);
    expect(missing.average).toBeNull();
    expect(missing.state.kind).toBe('missing');
  });

  it('parsePercent akzeptiert deutsche Formate', () => {
    expect(parsePercent('12,5 %')).toBeCloseTo(12.5, 5);
    expect(parsePercent('12.5')).toBeCloseTo(12.5, 5);
    expect(parsePercent('')).toBeNull();
    expect(parsePercent('abc')).toBeNull();
  });

  it('offene Parameter werden nicht als beschlossen ausgegeben', () => {
    expect(DEFAULT_CONFIG.minimumTotalScore).toBeNull(); // offen
    expect(DEFAULT_CONFIG.kannFeldCutoff).toBeNull(); // offen
    expect(DEFAULT_CONFIG.completenessThreshold).toBe(1.0);
    // Alle Gewichtmodelle sind 'arbeitsvorschlag', nicht 'beschlossen'
    for (const m of WEIGHT_MODELS) {
      expect(m.meta.status).toBe('arbeitsvorschlag');
    }
  });

  it('M1-A benötigt alle 8 GF-Mittelwerte', () => {
    // Ein GF komplett leer → scoreA null, Gesamtindex null
    const m1: Record<string, string> = {};
    for (const item of M1_ITEMS) m1[item.newName] = '4';
    for (const item of M1_ITEMS.filter((i) => i.gf === 'strategie')) m1[item.newName] = '';

    const r = run([{ name: 'GF-Leer', employees: '100', m1 }]);
    const c = companyByName(r, 'GF-Leer');
    expect(c.m1?.scoreA).toBeNull();
    expect(c.indices.find((i) => i.modelKey === 'primary')!.total).toBeNull();
    expect(c.indices.find((i) => i.modelKey === 'primary')!.rank).toBeNull();
  });

  it('M2: fehlende Werte sind vom Perzentil ausgeschlossen (N = gültige)', () => {
    const r = run([
      { name: 'V1', employees: '100', m2: { WIR_01: '10' } },
      { name: 'V2', employees: '100', m2: { WIR_01: '20' } },
      { name: 'V3', employees: '100', m2: { WIR_01: '30' } },
      { name: 'Ohne', employees: '100', m2: { WIR_01: '' } },
    ]);
    const v1 = companyByName(r, 'V1');
    const wir01 = v1.m2?.indicators.find((i) => i.key === 'WIR_01')!;
    expect(wir01.n).toBe(3); // 'Ohne' zählt nicht
    expect(wir01.percentile).toBeCloseTo((1 - 0.5) / 3 * 100, 5);
  });

  it('GF-Partition deckt alle 66 Items ab', () => {
    const total = GESTALTUNGSFELDER.reduce(
      (acc, gf) => acc + M1_ITEMS.filter((i) => i.gf === gf.key).length,
      0
    );
    expect(total).toBe(66);
    expect(M1_ITEMS.length).toBe(66);
  });

  it('recodeM1 akzeptiert deutsche Antwort-Labels (LimeSurvey-Export)', () => {
    const val = (s: string, scale: Parameters<typeof recodeM1>[1]) =>
      (recodeM1(s, scale) as { value: number }).value;
    // Standard-likert5: 5 Labels
    expect(val('Trifft voll zu', 'likert5')).toBe(100);
    expect(val('Trifft eher zu', 'likert5')).toBe(75);
    expect(val('Trifft teils zu', 'likert5')).toBe(50);
    expect(val('Trifft eher weniger zu', 'likert5')).toBe(25);
    expect(val('Trifft gar nicht zu', 'likert5')).toBe(0);
    // Codes weiterhin gültig (Abwärtskompatibilität)
    expect(val('5', 'likert5')).toBe(100);
    expect(val('1', 'likert5')).toBe(0);
    // likert5_entwicklung: 4 Labels + 'Ist nicht relevant' (kein 'teils zu' auf 4er-Skala)
    expect(val('Trifft voll zu', 'likert5_entwicklung')).toBe(100);
    expect(val('Trifft eher zu', 'likert5_entwicklung')).toBe(75);
    expect(val('Trifft eher weniger zu', 'likert5_entwicklung')).toBe(25);
    expect(val('Trifft gar nicht zu', 'likert5_entwicklung')).toBe(0);
    expect(recodeM1('Ist nicht relevant', 'likert5_entwicklung').kind).toBe('not_applicable');
    expect(recodeM1('Trifft teils zu', 'likert5_entwicklung').kind).toBe('invalid');
    // Unbekanntes Label → invalid
    expect(recodeM1('Vielleicht', 'likert5').kind).toBe('invalid');
  });

  it('recodeM3 akzeptiert deutsche Wirkungs-Labels', () => {
    const val3 = (s: string) => (recodeM3(s) as { value: number }).value;
    expect(val3('Sehr starke Wirkung mit unternehmensweit oder strategisch hoher Bedeutung')).toBe(100);
    expect(val3('Starke Wirkung über mehrere Bereiche, Kundengruppen oder Prozesse hinweg')).toBe(75);
    expect(val3('Klare Wirkung in einem relevanten Geschäfts- oder Organisationsbereich')).toBe(50);
    expect(val3('Erste Wirkung in einem engen oder internen Rahmen erkennbar')).toBe(25);
    expect(val3('Erkennbare Wirkung in einem einzelnen, klar abgegrenzten Einsatzbereich')).toBe(0);
    // Codes weiterhin gültig
    expect(val3('5')).toBe(100);
    expect(val3('1')).toBe(0);
    expect(recodeM3('Unbekannt').kind).toBe('invalid');
  });

  it('rowValue: Header-Trim + Substring-Fallback für abweichende Fragebogen-Versionen', () => {
    // Trailing-Space-Header (DuckDB trimmt, Mapping-Original nicht; Doppelpunkt bleibt)
    const row = { 'Name des Unternehmens:': 'Firma A' };
    expect(rowValue(row, 'Name des Unternehmens: ')).toBe('Firma A');
    // STR_21: völlig anderer Fragetext im Export → Substring-Fallback
    const row2 = {
      ' Wie stark ist die bislang sichtbar gewordene Wirkung  Wirkung Wirkung meint alle … dieser Innovation? … ': 'Sehr starke Wirkung',
    };
    expect(rowValue(row2, 'Wie stark ist die bislang sichtbar gewordene Wirkung dieser Innovation?\xa0Gemeint ist nicht das zukünftige Potenzial, sondern die Wirkung, die bisher tatsächlich erkennbar ist.\xa0')).toBe('Sehr starke Wirkung');
    // Kein Fehl-Match bei unbekanntem Key
    expect(rowValue(row, 'Ganz andere Frage')).toBeUndefined();
  });

  it('rowValue: union_by_name-Spaltenpaare — NULL in der alten Spalte fällt auf die neue zurück', () => {
    // Kombinierter Import (alter + neuer Fragebogen): DuckDB legt für
    // abweichende Header BEIDE Spalten an; Zeilen der anderen Datei haben
    // dort NULL. rowValue muss über NULL hinweg zum gefüllten Pendant greifen.
    const oldKey = 'Im Folgenden geht es um die strategische Verankerung von Innovation in Ihrem Unternehmen. Bitte geben Sie an, inwieweit die folgenden Aussagen auf Ihr Unternehmen zutreffen. [Unsere Innovationsstrategie enthält Ziele zur proaktiven Anmeldung und Nutzung unserer Patenten. ]';
    const newKey = 'Im Folgenden geht es um die strategische Verankerung von Innovation in Ihrem Unternehmen. Bitte geben Sie an, inwieweit die folgenden Aussagen auf Ihr Unternehmen zutreffen. [Unsere Innovationsstrategie enthält die Anmeldung und Nutzung unserer Patente.]';
    // Zeile aus der NEUEN Datei: alte Spalte existiert, ist aber NULL
    const newRow: Record<string, string | null> = { [oldKey]: null, [newKey]: 'Trifft voll zu' };
    expect(rowValue(newRow as Record<string, string>, oldKey)).toBe('Trifft voll zu');
    // Zeile aus der ALTEN Datei: neue Spalte NULL, alte gefüllt
    const oldRow: Record<string, string | null> = { [oldKey]: 'Trifft eher zu', [newKey]: null };
    expect(rowValue(oldRow as Record<string, string>, oldKey)).toBe('Trifft eher zu');
    // Leerer String gilt wie NULL (kein Früh-Return mehr)
    const emptyRow: Record<string, string | null> = { [oldKey]: '', [newKey]: 'Trifft voll zu' };
    expect(rowValue(emptyRow as Record<string, string>, oldKey)).toBe('Trifft voll zu');
    // Beide leer → undefined (wirklich fehlende Antwort)
    const bothEmpty: Record<string, string | null> = { [oldKey]: '', [newKey]: null };
    expect(rowValue(bothEmpty as Record<string, string>, oldKey)).toBeUndefined();
  });
});
