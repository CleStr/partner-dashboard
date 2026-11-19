/**
 * LLM-Anbindung (nur über den zentralen Proxy).
 *
 * Datenschutz-Modell:
 * - Gesendet werden ausschließlich aggregierte Kennzahlen bzw. die für die
 *   Bewertung nötigen Prompt-Inhalte – nie Rohdaten-Zeilen oder
 *   Unternehmensdaten, die nicht Teil der Bewertung sind.
 * - Der API-Schlüssel liegt NIE im Frontend, sondern nur im Environment des
 *   Proxys (FhG-VM). Das Frontend kennt nur die Proxy-URL.
 * - Der Proxy leitet an die Fraunhofer-FhGenie-API weiter (keine Auswertung,
 *   kein Training, Contentfilter).
 */

export interface LlmConfig {
  proxyUrl: string;
  model: string;
}

export const LLM_DEFAULTS: LlmConfig = {
  proxyUrl: import.meta.env.VITE_LLM_PROXY_URL ?? '',
  model: import.meta.env.VITE_LLM_MODEL ?? 'deepseek-ai/DeepSeek-V4-Flash-0731',
};

export const API_KEY_INVALID_MESSAGE =
  'Der zentrale API-Schlüssel ist ungültig oder abgelaufen. ' +
  'Bitte wenden Sie sich an Ihren Ansprechpartner, damit der Schlüssel erneuert wird.';

export interface LlmAnalysisRequest {
  variableLabel: string;
  stats: Record<string, unknown>;
}

export interface LlmAnalysisResponse {
  analysis: string;
}

export function isLlmEnabled(): boolean {
  return LLM_DEFAULTS.proxyUrl !== '';
}

/** Basis-URL des Proxys (ohne Route-Suffix wie /analyze oder /chat/completions). */
function proxyBase(): string {
  let base = LLM_DEFAULTS.proxyUrl.replace(/\/+$/, '');
  base = base.replace(/\/analyze$/, '');
  base = base.replace(/\/chat\/completions$/, '');
  return base;
}

/** Liest den Fehlercode aus einem Proxy-/Upstream-Body, ohne zu werfen. */
async function extractErrorCode(resp: Response): Promise<string | null> {
  try {
    const body = (await resp.json()) as { error?: unknown };
    if (typeof body.error === 'string') return body.error;
  } catch {
    /* Body war kein JSON – Statuscode-basierte Klassifikation reicht */
  }
  return null;
}

export class LlmError extends Error {
  readonly kind: 'api_key_invalid' | 'rate_limited' | 'upstream' | 'network' | 'disabled';

  constructor(kind: LlmError['kind'], message: string) {
    super(message);
    this.name = 'LlmError';
    this.kind = kind;
  }
}

/** Klassifiziert einen fehlgeschlagenen Proxy-Aufruf in eine Partner-gerechte Meldung. */
async function classifyProxyError(resp: Response): Promise<LlmError> {
  const code = await extractErrorCode(resp);
  if (resp.status === 401 || resp.status === 403 || code === 'api_key_invalid') {
    return new LlmError('api_key_invalid', API_KEY_INVALID_MESSAGE);
  }
  if (resp.status === 429 || code === 'rate_limited') {
    return new LlmError('rate_limited', 'Zu viele Anfragen – bitte kurz warten und erneut versuchen.');
  }
  if (resp.status === 502) {
    return new LlmError('upstream', 'Die Fraunhofer-API ist derzeit nicht erreichbar. Bitte später erneut versuchen.');
  }
  return new LlmError('upstream', `Proxy-Fehler ${resp.status}`);
}

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface ChatCompletionsOptions {
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

/**
 * Chat-Completion über den Proxy (POST {base}/chat/completions).
 * Der Proxy erzwingt stream:false und reicht die Upstream-Antwort 1:1 durch.
 */
export async function chatCompletions(
  messages: ChatMessage[],
  opts: ChatCompletionsOptions = {},
): Promise<string> {
  if (!isLlmEnabled()) {
    throw new LlmError('disabled', 'LLM-Auswertung ist nicht aktiviert.');
  }
  let resp: Response;
  try {
    resp = await fetch(`${proxyBase()}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LLM_DEFAULTS.model,
        messages,
        temperature: opts.temperature ?? 0,
        max_tokens: opts.maxTokens ?? 4000,
      }),
      signal: opts.signal,
    });
  } catch (err) {
    throw new LlmError('network', `Proxy nicht erreichbar: ${(err as Error).message}`);
  }
  if (!resp.ok) throw await classifyProxyError(resp);

  let data: {
    choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
  };
  try {
    data = (await resp.json()) as typeof data;
  } catch {
    throw new LlmError('upstream', 'Ungültige Antwort des Proxys.');
  }
  const content = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.message?.reasoning_content;
  if (typeof content !== 'string' || content === '') {
    throw new LlmError('upstream', 'Die LLM-Antwort enthielt keinen auswertbaren Text.');
  }
  return content;
}

export type LlmHealthState = 'ok' | 'invalid' | 'unreachable';

export interface LlmHealthResult {
  state: LlmHealthState;
  /** Angezeigtes Modell laut Proxy (Query-Parameter wird gespiegelt). */
  model: string;
  /** ISO-Zeitstempel der Prüfung (vom Proxy gesetzt). */
  checkedAt: string;
  /** Technisches Detail für Tooltips (z. B. Fehlercode), kann leer sein. */
  detail?: string;
}

export type SetApiKeyResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Setzt den Fraunhofer-API-Key am Proxy (POST {base}/admin/api-key).
 * Nur der Betreiber kann das tun — geschützt durch den Admin-Code, der
 * ausschließlich am Proxy (Env ADMIN_CODE) liegt. Der Key selbst wird
 * nie im Frontend gespeichert, nur einmalig an den Proxy übertragen.
 */
export async function setLlmApiKey(adminCode: string, apiKey: string): Promise<SetApiKeyResult> {
  if (!isLlmEnabled()) {
    return { ok: false, error: 'Kein Proxy konfiguriert.' };
  }
  let resp: Response;
  try {
    resp = await fetch(`${proxyBase()}/admin/api-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ admin_code: adminCode, api_key: apiKey }),
    });
  } catch (err) {
    return { ok: false, error: `Proxy nicht erreichbar: ${(err as Error).message}` };
  }
  if (resp.ok) return { ok: true };
  let detail = `HTTP ${resp.status}`;
  try {
    const body = (await resp.json()) as { error?: unknown };
    if (typeof body.error === 'string') detail = body.error;
  } catch {
    /* Statuscode reicht */
  }
  return { ok: false, error: detail };
}

/**
 * Health-Check des zentralen API-Schlüssels (GET {base}/health?model=…).
 * Der Proxy antwortet immer HTTP 200; der Zustand ergibt sich aus
 * data.ok / data.error. 429 vom Upstream gilt als "ok" (nur Rate-Limit).
 */
export async function checkLlmHealth(): Promise<LlmHealthResult> {
  if (!isLlmEnabled()) {
    return { state: 'unreachable', model: LLM_DEFAULTS.model, checkedAt: '', detail: 'Kein Proxy konfiguriert.' };
  }
  const url = `${proxyBase()}/health?model=${encodeURIComponent(LLM_DEFAULTS.model)}`;
  let resp: Response;
  try {
    resp = await fetch(url, { cache: 'no-store' });
  } catch (err) {
    return { state: 'unreachable', model: LLM_DEFAULTS.model, checkedAt: '', detail: (err as Error).message };
  }
  if (!resp.ok) {
    return { state: 'unreachable', model: LLM_DEFAULTS.model, checkedAt: '', detail: `HTTP ${resp.status}` };
  }
  let data: { ok?: unknown; error?: unknown; checked_at?: unknown; llm_model?: unknown };
  try {
    data = (await resp.json()) as typeof data;
  } catch {
    return { state: 'unreachable', model: LLM_DEFAULTS.model, checkedAt: '', detail: 'Ungültige Health-Antwort.' };
  }
  const checkedAt = typeof data.checked_at === 'string' ? data.checked_at : '';
  const model = typeof data.llm_model === 'string' && data.llm_model !== '' ? data.llm_model : LLM_DEFAULTS.model;
  if (data.ok === true) {
    return { state: 'ok', model, checkedAt };
  }
  if (data.error === 'api_key_invalid') {
    return { state: 'invalid', model, checkedAt, detail: 'api_key_invalid' };
  }
  return {
    state: 'unreachable',
    model,
    checkedAt,
    detail: typeof data.error === 'string' ? data.error : 'Unbekannter Health-Status.',
  };
}

/**
 * Legacy-Endpunkt für die Kennzahlen-Interpretation in der Detailansicht
 * (POST {base}/analyze). Nur aggregierte Kennzahlen werden gesendet.
 */
export async function requestLlmAnalysis(req: LlmAnalysisRequest): Promise<LlmAnalysisResponse> {
  if (!isLlmEnabled()) {
    throw new LlmError('disabled', 'LLM-Auswertung ist nicht aktiviert.');
  }
  let resp: Response;
  try {
    resp = await fetch(`${proxyBase()}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LLM_DEFAULTS.model,
        variable: req.variableLabel,
        stats: req.stats,
      }),
    });
  } catch (err) {
    throw new LlmError('network', `Proxy nicht erreichbar: ${(err as Error).message}`);
  }
  if (!resp.ok) throw await classifyProxyError(resp);

  let data: { analysis?: unknown };
  try {
    data = (await resp.json()) as typeof data;
  } catch {
    throw new LlmError('upstream', 'Ungültige Antwort des Proxys.');
  }
  if (typeof data.analysis !== 'string') {
    throw new LlmError('upstream', 'Ungültige Antwort des Proxys.');
  }
  return { analysis: data.analysis };
}
