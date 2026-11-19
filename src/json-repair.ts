/**
 * JSON-Extraktion und -Reparatur aus LLM-Antworten.
 * Port von _parse_llm_json / _repair_llm_json / _repair_llm_json_line_by_line
 * (app.py).
 */

/**
 * Extrahiert das JSON-Objekt aus der LLM-Antwort.
 * Drei-Stufen-Pipeline: direkt → globale Ersetzungen → zeichenweise Reparatur.
 */
export function parseLlmJson(raw: string): Record<string, unknown> | null {
  let text = raw.trim();
  // Markdown-Fences entfernen: ALLE Zeilen, deren strip mit ``` beginnt
  if (text.startsWith('```')) {
    const lines = text.split('\n').filter((l) => !l.trim().startsWith('```'));
    text = lines.join('\n').trim();
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  const snippet = text.slice(start, end + 1);

  // Erster Versuch: direkt parsen
  try {
    return JSON.parse(snippet) as Record<string, unknown>;
  } catch {
    /* weiter mit Reparatur */
  }
  // Zweiter Versuch: typische LLM-Probleme global reparieren
  const repaired = repairLlmJson(snippet);
  if (repaired !== snippet) {
    try {
      return JSON.parse(repaired) as Record<string, unknown>;
    } catch {
      /* weiter mit zeilenweiser Reparatur */
    }
  }
  // Dritter Versuch: zeichenweise Reparatur (deutsche Anführungszeichen etc.)
  const repaired2 = repairLlmJsonLineByLine(snippet);
  if (repaired2 !== snippet) {
    try {
      return JSON.parse(repaired2) as Record<string, unknown>;
    } catch {
      /* Aufgeben */
    }
  }
  return null;
}

/** Ersetzt typografische Anführungszeichen durch normale (globale Strategie). */
export function repairLlmJson(snippet: string): string {
  const replacements: Array<[string, string]> = [
    ['\u201E', '"'], // „ (low-9 double quote, öffnend, deutsch)
    ['\u201C', '"'], // " (left double quote)
    ['\u201D', '"'], // " (right double quote)
    ['\u201A', "'"], // ‚ (low-9 single quote)
    ['\u2018', "'"], // ' (left single quote)
    ['\u2019', "'"], // ' (right single quote)
    ['\u00AB', '"'], // « (guillemet)
    ['\u00BB', '"'], // » (guillemet)
  ];
  let result = snippet;
  for (const [old, replacement] of replacements) {
    result = result.split(old).join(replacement);
  }
  return result;
}

const TYPOGRAPHIC_QUOTES = new Set(['\u201E', '\u201C', '\u201D', '\u201A', '\u2018', '\u2019', '\u00AB', '\u00BB']);
const VALID_AFTER_STRING = new Set([',', '}', ']', ':', ' ', '\t', '\n', '\r']);

/**
 * Repariert JSON zeichenweise, indem String-Werte identifiziert werden:
 * 1. Typografische Anführungszeichen innerhalb eines Strings → \".
 * 2. Ein " das einen String "schließt", aber von einem ungültigen
 *    Folgezeichen gefolgt wird, war Inhalt → \".
 */
export function repairLlmJsonLineByLine(snippet: string): string {
  const result: string[] = [];
  let inString = false;
  let i = 0;
  while (i < snippet.length) {
    const ch = snippet[i];
    if (ch === '\\' && inString && i + 1 < snippet.length) {
      // Escapetes Zeichen im String: unverändert übernehmen
      result.push(ch, snippet[i + 1]);
      i += 2;
      continue;
    }
    if (ch === '"') {
      if (inString) {
        // Prüfen, ob dieses " den String wirklich schließt
        // Look-ahead: nächstes Zeichen (nur ' ' und '\t' überspringen)
        let j = i + 1;
        while (j < snippet.length && (snippet[j] === ' ' || snippet[j] === '\t')) {
          j += 1;
        }
        const nextCh = j < snippet.length ? snippet[j] : '';
        if (nextCh === '' || VALID_AFTER_STRING.has(nextCh)) {
          // Gültiges String-Ende
          inString = false;
          result.push(ch);
          i += 1;
        } else {
          // Das " war Inhalt (z. B. deutsches schließendes
          // Anführungszeichen „..."). Als \" escapen.
          result.push('\\"');
          i += 1;
        }
      } else {
        // String beginnt
        inString = true;
        result.push(ch);
        i += 1;
      }
      continue;
    }
    if (TYPOGRAPHIC_QUOTES.has(ch) && inString) {
      // Typografisches Anführungszeichen innerhalb eines Strings:
      // als escaptes normales Anführungszeichen einfügen
      result.push('\\"');
      i += 1;
      continue;
    }
    result.push(ch);
    i += 1;
  }
  return result.join('');
}
