// Fall-Filter für die KI-Auswertung (LLM-Jury, Reiter Zukunft /
// Plausibilität / Gesamtergebnis). Nutzer-Entscheidung: Die KI-Bewertung
// erfasst ausschließlich abgeschickte Fragebögen echter Unternehmen —
// Test-Datensätze und nie abgeschickte Entwürfe bleiben außen vor.
// Damit steht die KI-Auswertung auf derselben Datenbasis wie das
// regelbasierte Scoring (scoring/compute.ts).

import { rowValue, type MappingStore } from './mapping';
import { cleanRaw } from './scoring/recoding';
import { TEST_DATASET_PATTERNS } from './scoring/items';

/**
 * true, wenn die Zeile in die KI-Auswertung gehört:
 * 1. Fragebogen abgeschickt — SYS_02 („Datum Abgeschickt") nach cleanRaw
 *    nicht leer (gleiche Logik wie compute.ts submittedAt).
 * 2. Kein Test-Datensatz — Firmenname (UNN_01) trifft keines der
 *    Test-Muster (Substring, case-insensitive; wie compute.ts isTest).
 */
export function isLlmRelevantRow(row: Record<string, string>, mapping: MappingStore): boolean {
  const sys02Orig = mapping.originalByNewName('SYS_02');
  const submittedAt = cleanRaw(sys02Orig ? rowValue(row, sys02Orig) : null);
  if (!submittedAt) return false;

  const unn01Orig = mapping.originalByNewName('UNN_01');
  const name = unn01Orig ? rowValue(row, unn01Orig) : undefined;
  const haystack = (name ?? '').toLowerCase();
  for (const p of TEST_DATASET_PATTERNS) {
    if (haystack.includes(p.pattern)) return false;
  }
  return true;
}
