// evaluate_plausibility_llm — Portierung aus app.py (2237–2543).
// LLM-gestützte Plausibilitätsprüfung pro Fall mit client-seitigem Cache
// (IndexedDB statt uploads/llm_evaluations.json). Bei deaktiviertem Proxy
// oder Fehlern wird auf die regelbasierte Heuristik zurückgegriffen.

import { LLM_DEFAULTS, isLlmEnabled, chatCompletions, type ChatMessage } from './llm';
import { normalizeLlmResult, type NormalizedLlmResult, LLM_PROVIDER } from './normalize';
import {
  type Verdict,
  type DataRow,
  evaluatePlausibilityExtended,
  rulebasedFutureAgenda,
} from './rulebased';
import { rowValue, type MappingStore } from './mapping';
import { LLM_SYSTEM_PROMPT, buildLlmUserPrompt, type PromptSource } from './prompts';
import { parseLlmJson } from './json-repair';
import { computeInnovationScore, rulebasedToInnovationScore, pythonRound2 } from './scores';
import { STR21_ORDER, EXCLUDED_EXT_VARS } from './constants';

export interface EvaluateSource {
  var: string;
  label: string;
  snippet: string;
  length: number;
}

export interface EvaluateLlmResult {
  llm_used: boolean;
  llm_model: string;
  llm_provider: string;
  llm_cached: boolean;
  llm_error: string;
  innovation_type: string;
  innovation_novelty: string;
  innovation_novelty_reason: string;
  scope_level: number | null;
  scope_reason: string;
  future_orientation: string;
  future_reason: string;
  suggested_level: number | null;
  suggested_reason: string;
  verdict: Verdict;
  verdict_reason: string;
  future_agenda_score: number | null;
  future_agenda_primary: number | null;
  future_agenda_primary_name: string;
  future_agenda_secondary: number[];
  future_agenda_reason: string;
  innovation_score: number | null;
  innovation_score_float: number | null;
  innovation_detail: Record<string, unknown>;
  final_score: number | null;
  sources: EvaluateSource[];
  n_sources: number;
  combined_length: number;
  str21_raw: string;
  str21_level: number | null;
  str22_text: string;
  str22_preview: string;
  str22_length: number;
  str17_text: string;
}

interface CacheEntry {
  fall_id: string;
  model: string;
  prompt: string;
  raw_response: string;
  result: NormalizedLlmResult;
  timestamp: string;
}

// ---------------------------------------------------------------------------
// LLM-Cache in IndexedDB (Parität zu _load_llm_cache/_save_llm_cache).
// _save_llm_cache schluckt OSError (except OSError: pass) — Save-Fehler hier
// ebenfalls still ignorieren.
// ---------------------------------------------------------------------------

const CACHE_DB_NAME = 'partner-dashboard';
const CACHE_STORE_NAME = 'llm_evaluations';

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(CACHE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(CACHE_STORE_NAME)) {
        req.result.createObjectStore(CACHE_STORE_NAME, { keyPath: 'cache_key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadLlmCacheFromDb(): Promise<Map<string, CacheEntry>> {
  const db = await openCacheDb();
  return await new Promise<Map<string, CacheEntry>>((resolve, reject) => {
    const tx = db.transaction(CACHE_STORE_NAME, 'readonly');
    const store = tx.objectStore(CACHE_STORE_NAME);
    const all = store.getAll();
    all.onsuccess = () => {
      const map = new Map<string, CacheEntry>();
      for (const entry of all.result as Array<CacheEntry & { cache_key: string }>) {
        map.set(entry.cache_key, entry);
      }
      resolve(map);
    };
    all.onerror = () => reject(all.error);
  });
}

// In-Memory-Spiegel des IndexedDB-Caches: einmal pro Session laden statt
// pro Fall (evaluatePlausibilityLlm lief sonst je Fall ein getAll() über
// den kompletten Cache). Bei Load-Fehlern wird nichts memoisiert, damit der
// nächste Aufruf erneut versucht zu laden.
let llmCachePromise: Promise<Map<string, CacheEntry>> | null = null;

function loadLlmCache(): Promise<Map<string, CacheEntry>> {
  if (llmCachePromise === null) {
    llmCachePromise = loadLlmCacheFromDb().catch(() => {
      llmCachePromise = null;
      return new Map<string, CacheEntry>();
    });
  }
  return llmCachePromise;
}

async function saveLlmCacheEntry(entry: CacheEntry & { cache_key: string }): Promise<void> {
  // In-Memory-Spiegel aktuell halten (Parität zu app.py: _llm_cache ist im
  // Prozess die Quelle, der Disk-Write ist Best-Effort).
  const cache = await loadLlmCache();
  cache.set(entry.cache_key, entry);
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE_NAME, 'readwrite');
      tx.objectStore(CACHE_STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Parität zu _save_llm_cache: except OSError: pass
  }
}

/** Cache-Schlüssel wie app.py _llm_cache_key: sha256("{fall_id}|{model}|{str21_raw}|{combined}")[:16] → "{fall_id}_{h}". */
async function llmCacheKey(fallId: string, str21Raw: string, combined: string): Promise<string> {
  const material = `${fallId}|${LLM_DEFAULTS.model}|${str21Raw}|${combined}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${fallId}_${hex.slice(0, 16)}`;
}

/** Für plausibility_fall_ids-UI: Menge der bereits gecachten Fall-IDs. */
export async function getCachedFallIds(): Promise<Set<string>> {
  const cache = await loadLlmCache();
  const ids = new Set<string>();
  for (const entry of cache.values()) {
    if (entry.fall_id) ids.add(String(entry.fall_id));
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Hauptfunktion
// ---------------------------------------------------------------------------

export async function evaluatePlausibilityLlm(
  fallId: string,
  company: string,
  str21Value: string | null | undefined,
  str22Text: string | null | undefined,
  row: DataRow,
  mapping: MappingStore,
): Promise<EvaluateLlmResult> {
  const result: EvaluateLlmResult = {
    llm_used: false,
    llm_model: LLM_DEFAULTS.model,
    llm_provider: LLM_PROVIDER,
    llm_cached: false,
    llm_error: '',
    innovation_type: '',
    innovation_novelty: '',
    innovation_novelty_reason: '',
    scope_level: null,
    scope_reason: '',
    future_orientation: '',
    future_reason: '',
    suggested_level: null,
    suggested_reason: '',
    verdict: null,
    verdict_reason: '',
    future_agenda_score: null,
    future_agenda_primary: null,
    future_agenda_primary_name: '',
    future_agenda_secondary: [],
    future_agenda_reason: '',
    innovation_score: null,
    innovation_score_float: null,
    innovation_detail: {},
    final_score: null,
    sources: [],
    n_sources: 0,
    combined_length: 0,
    str21_raw: str21Value == null ? '' : String(str21Value),
    str21_level: null,
    str22_text: '',
    str22_preview: '',
    str22_length: 0,
    str17_text: '',
  };

  // --- STR_21 Level bestimmen ---
  if (str21Value == null || !String(str21Value).trim()) {
    result.verdict = null;
    result.verdict_reason = 'Kein STR_21-Rating vorhanden – Prüfung nicht möglich.';
    return result;
  }
  const str21Lower = String(str21Value).trim().toLowerCase();
  result.str21_level = STR21_ORDER[str21Lower] ?? null;
  if (result.str21_level === null) {
    result.verdict = null;
    result.verdict_reason = 'STR_21-Wert nicht in der Skala erkannt.';
    return result;
  }

  // --- STR_22 Text vorbereiten ---
  if (str22Text != null && String(str22Text).trim()) {
    const text = String(str22Text).trim();
    result.str22_text = text;
    result.str22_length = text.length;
    result.str22_preview = text.length <= 200 ? text : text.slice(0, 200) + '…';
  }

  // --- STR_17 (kurzer Innovationsname) vorbereiten ---
  const str17Orig = mapping.originalByNewName('STR_17');
  if (str17Orig) {
    const v17 = rowValue(row, str17Orig);
    if (v17 != null && String(v17).trim()) {
      result.str17_text = String(v17).trim();
    }
  }

  // --- Alle Text-Felder des Falls sammeln (wie evaluate_plausibility_extended) ---
  const textFields: [string, string, string][] = [];
  for (const [origName, entry] of mapping.allPairs()) {
    const newName = entry.new_name || origName;
    if (EXCLUDED_EXT_VARS.has(newName)) continue;
    if (newName === 'STR_21') continue;
    const vtype = entry.type ?? '';
    const label = entry.label ?? newName;
    const val = rowValue(row, origName);
    if (val == null) continue;
    const valStr = String(val).trim();
    if (!valStr) continue;
    if (vtype === 'text') {
      textFields.push([newName, label, valStr]);
      continue;
    }
    if (newName === 'STR_22') {
      textFields.push([newName, label, valStr]);
      continue;
    }
    // STR_17 (kurzer Innovationsname, type "id") explizit aufnehmen –
    // gibt dem LLM Kontext für die Scope- und Neuheitsbewertung.
    if (newName === 'STR_17') {
      textFields.push([newName, label, valStr]);
      continue;
    }
    if (valStr.length >= 30 && vtype !== 'metrisch' && vtype !== 'datum' && vtype !== 'id') {
      textFields.push([newName, label, valStr]);
    }
  }

  // Duplikate entfernen
  const seenTexts = new Set<string>();
  const uniqueFields: [string, string, string][] = [];
  for (const [newName, label, txt] of textFields) {
    const key = txt.toLowerCase();
    if (seenTexts.has(key)) continue;
    seenTexts.add(key);
    uniqueFields.push([newName, label, txt]);
  }

  const combined = uniqueFields.map(([, , txt]) => txt).join(' ');
  result.combined_length = combined.length;

  for (const [newName, label, txt] of uniqueFields) {
    const snippet = txt.length <= 120 ? txt : txt.slice(0, 120) + '…';
    result.sources.push({ var: newName, label, snippet, length: txt.length });
  }
  result.n_sources = uniqueFields.length;

  // --- Keine Text-Quellen → Fallback ---
  if (uniqueFields.length === 0) {
    if (result.str21_level >= 4) {
      result.verdict = 'nein';
      result.suggested_level = 2;
      result.verdict_reason =
        'Keine Text-Quellen im Fall, aber hohes Wirkungs-Rating (≥4) – nicht belegt.';
    } else if (result.str21_level >= 2) {
      result.verdict = 'vielleicht';
      result.suggested_level = 2;
      result.verdict_reason = 'Keine Text-Quellen – Rating nicht überprüfbar.';
    } else {
      result.verdict = 'ja';
      result.suggested_level = 1;
      result.verdict_reason = 'Keine Text-Quellen, aber niedriges Rating – plausibel.';
    }
    // WICHTIG: Wenn verdict == "ja", wird das Selbst-Rating (str21_level)
    // als Scope verwendet – nicht das suggested_level.
    let scopeForScore: number | null = result.suggested_level;
    if (result.verdict === 'ja' && result.str21_level !== null) {
      scopeForScore = result.str21_level;
    }
    const inn = rulebasedToInnovationScore(scopeForScore, false);
    result.innovation_score = inn.scoreInt;
    result.innovation_score_float = pythonRound2(inn.scoreFloat);
    result.innovation_detail = inn.detail;
    // Endergebnis = Innovationsscore (1-5); Zukunftsagenda fließt nicht in
    // die Bewertung ein (nur Sonderpreisvergabe).
    result.final_score = inn.scoreInt;
    return result;
  }

  // --- LLM aufrufen (mit Cache) ---
  if (!isLlmEnabled()) {
    // Fallback: regelbasierte erweiterte Heuristik
    const ext = evaluatePlausibilityExtended(str21Value, str22Text, row, mapping);
    result.llm_error = 'Kein LLM-Proxy konfiguriert – regelbasierte Heuristik verwendet.';
    result.suggested_level = ext.ext_suggested_level;
    result.scope_level = ext.ext_scope_level;
    result.verdict = ext.ext_verdict;
    result.verdict_reason = ext.ext_verdict_reason;
    result.suggested_reason = 'Regelbasiert: ' + ext.ext_verdict_reason;
    const fa = rulebasedFutureAgenda(combined, ext);
    result.future_agenda_score = fa.future_agenda_score;
    result.future_agenda_primary = fa.future_agenda_primary;
    result.future_agenda_primary_name = fa.future_agenda_primary_name;
    result.future_agenda_secondary = fa.future_agenda_secondary;
    result.future_agenda_reason = fa.future_agenda_reason;
    const inn = rulebasedToInnovationScore(ext.ext_scope_level, ext.ext_future_penalty);
    result.innovation_score = inn.scoreInt;
    result.innovation_score_float = pythonRound2(inn.scoreFloat);
    result.innovation_detail = inn.detail;
    result.final_score = inn.scoreInt;
    return result;
  }

  const cacheKey = await llmCacheKey(fallId, result.str21_raw, combined);

  const cache = await loadLlmCache();
  const cached = cache.get(cacheKey);
  if (cached) {
    // Cache-Treffer → reproduzierbar
    Object.assign(result, (cached.result ?? {}) as Partial<EvaluateLlmResult>);
    result.llm_cached = true;
    result.llm_used = true;
    // Innovationsscore immer aus den gecachten Teilaspekten neu berechnen.
    // WICHTIG: Wenn verdict == "ja", wird das Selbst-Rating (str21_level)
    // als Scope verwendet – nicht der LLM-Scope-Vorschlag.
    let scopeForScore = result.scope_level;
    if (result.verdict === 'ja' && result.str21_level !== null) {
      scopeForScore = result.str21_level;
    }
    const inn = computeInnovationScore(
      String(result.innovation_novelty ?? '').trim().toLowerCase(),
      scopeForScore,
      String(result.future_orientation ?? '').trim().toLowerCase(),
    );
    result.innovation_score = inn.scoreInt;
    result.innovation_score_float = pythonRound2(inn.scoreFloat);
    result.innovation_detail = inn.detail;
    result.final_score = inn.scoreInt;
    return result;
  }

  // Prompt bauen und LLM aufrufen
  const promptSources: PromptSource[] = uniqueFields.map(([newName, label, txt]) => ({
    varName: newName,
    label,
    text: txt,
  }));
  const userPrompt = buildLlmUserPrompt(
    fallId,
    company,
    result.str21_raw,
    result.str21_level,
    promptSources,
  );

  try {
    const messages: ChatMessage[] = [
      { role: 'system', content: LLM_SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ];
    const rawResponse = await chatCompletions(messages);
    const parsed = parseLlmJson(rawResponse);
    if (parsed === null) {
      throw new Error('LLM-Antwort konnte nicht als JSON geparst werden.');
    }
    const normalized = normalizeLlmResult(parsed, result.str21_level);
    Object.assign(result, normalized);
    result.llm_used = true;

    // Im Cache speichern (reproduzierbar); Save-Fehler still ignorieren.
    await saveLlmCacheEntry({
      cache_key: cacheKey,
      fall_id: fallId,
      model: LLM_DEFAULTS.model,
      prompt: userPrompt,
      raw_response: rawResponse,
      result: normalized,
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    // Fallback bei Fehler
    const ext = evaluatePlausibilityExtended(str21Value, str22Text, row, mapping);
    result.llm_error = `LLM-Fehler (${(e as Error).message ?? String(e)}) – regelbasierte Heuristik verwendet.`;
    result.suggested_level = ext.ext_suggested_level;
    result.scope_level = ext.ext_scope_level;
    result.verdict = ext.ext_verdict;
    result.verdict_reason = ext.ext_verdict_reason;
    result.suggested_reason = 'Regelbasiert (Fallback): ' + ext.ext_verdict_reason;
    const fa = rulebasedFutureAgenda(combined, ext);
    result.future_agenda_score = fa.future_agenda_score;
    result.future_agenda_primary = fa.future_agenda_primary;
    result.future_agenda_primary_name = fa.future_agenda_primary_name;
    result.future_agenda_secondary = fa.future_agenda_secondary;
    result.future_agenda_reason = fa.future_agenda_reason;
    // WICHTIG: Wenn verdict == "ja", wird das Selbst-Rating (str21_level)
    // als Scope verwendet – nicht der regelbasierte Scope.
    let scopeForScore: number | null = ext.ext_scope_level;
    if (result.verdict === 'ja' && result.str21_level !== null) {
      scopeForScore = result.str21_level;
    }
    const inn = rulebasedToInnovationScore(scopeForScore, ext.ext_future_penalty);
    result.innovation_score = inn.scoreInt;
    result.innovation_score_float = pythonRound2(inn.scoreFloat);
    result.innovation_detail = inn.detail;
    result.final_score = inn.scoreInt;
  }

  return result;
}
