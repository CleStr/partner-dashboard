// LLM-Proxy für Fraunhofer-Infrastruktur (Node.js, deployment-fertig).
//
// Sicherheitsmodell:
// - Der Fraunhofer-API-Token liegt ausschließlich in der Umgebungsvariable
//   FHG_API_KEY auf dem Proxy-Host — nie im Frontend, nie im Git.
// - Egress-Allowlist: der Proxy ruft ausschließlich den konfigurierten
//   Fraunhofer-Endpunkt auf (kein offener Weiterleitungs-Proxy).
// - Kein Logging von Anfrage-Inhalten; nur Metadaten (Zeitpunkt, Status).
// - Rate-Limit pro IP, damit der Token nicht exfiltriert werden kann.
//
// Start: FHG_API_KEY=... node server.mjs
// Env:   PORT (Default 8787), FHG_BASE_URL (Default Fraunhofer-Endpoint),
//        ALLOWED_ORIGIN (CORS, Komma-getrennt, z. B. https://<user>.github.io),
//        ADMIN_CODE (Schutz für POST /admin/api-key — nur Betreiber)
//
// Endpunkte:
// - POST /chat/completions  Bewertungs-Prompts (gekürzte Textauszüge) an FhG.
// - GET  /health[?model=…]  Key-Gültigkeit prüfen (Minimal-Request, 5-Min-Cache).
// - POST /analyze           Legacy: Auswertung aggregierter Kennzahlen.
// - POST /admin/api-key     API-Key zur Laufzeit setzen (nur mit ADMIN_CODE).
// Upstream 401/403 → {"error":"api_key_invalid"} — das Frontend zeigt daraufhin
// die Partner-Meldung (Ansprechpartner kontaktieren); der Key bleibt unsichtbar.
//
// Der Proxy startet auch ohne FHG_API_KEY (Warnung statt Exit), damit der
// Betreiber den Key über die Plattform (Admin-Dialog) setzen kann. Bis ein
// Key gesetzt ist, liefert /health api_key_invalid.

import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';

const PORT = Number(process.env.PORT ?? 8787);
const FHG_BASE_URL = process.env.FHG_BASE_URL ?? 'https://fhgenie.fraunhofer.de/v1';
let FHG_API_KEY = process.env.FHG_API_KEY ?? '';
const ADMIN_CODE = process.env.ADMIN_CODE ?? '';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const MAX_BODY = 256 * 1024; // 256 KB — Textauszüge der Fallbewertung
const RATE_LIMIT = 30; // Anfragen pro IP pro Minute
const UPSTREAM_TIMEOUT_MS = 600_000; // 10 min — LLM-Bewertung (wie das Original)
const HEALTH_TIMEOUT_MS = 30_000; // Health-Check (wie das Original)
const HEALTH_CACHE_MS = 300_000; // Health-Status 5 min cachen (wie das Original)
const MAX_MESSAGES = 10;
const MAX_MESSAGE_CHARS = 48_000;
const rateMap = new Map();
const healthCache = new Map(); // model -> { payload, at }

if (!FHG_API_KEY) {
  console.warn(
    'Warnung: FHG_API_KEY ist nicht gesetzt. Der Proxy startet trotzdem; ' +
    '/health meldet api_key_invalid, bis der Key über POST /admin/api-key gesetzt wird.'
  );
}

function rateLimited(ip) {
  const now = Date.now();
  const entry = rateMap.get(ip);
  if (!entry || now > entry.reset) {
    rateMap.set(ip, { count: 1, reset: now + 60_000 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

function send(res, status, body, origin = '', extra = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': origin || ALLOWED_ORIGINS[0] || '',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  res.on('error', () => {}); // Client-Disconnects dürfen den Prozess nicht crashen
  const ip = req.socket.remoteAddress ?? 'unknown';
  const origin = req.headers.origin ?? '';

  if (ALLOWED_ORIGINS.length && !ALLOWED_ORIGINS.includes(origin)) {
    send(res, 403, JSON.stringify({ error: 'Origin nicht erlaubt.' }), origin);
    return;
  }

  if (req.method === 'OPTIONS') {
    send(res, 204, '', origin, { 'Access-Control-Max-Age': '86400' });
    return;
  }

  // Rate-Limit nur für POST (Upstream-Schutz); GET /health ist serverseitig
  // gecacht und muss auch während laufender Bewertungen erreichbar bleiben.
  if (req.method === 'POST' && rateLimited(ip)) {
    send(res, 429, JSON.stringify({ error: 'Zu viele Anfragen.' }), origin);
    return;
  }

  const path = req.url.split('?')[0];

  if (req.method === 'GET' && path === '/health') {
    const model = new URLSearchParams(req.url.split('?')[1] ?? '').get('model') ?? 'default';
    await handleHealth(res, origin, model);
    return;
  }

  if (req.method === 'POST' && path === '/chat/completions') {
    await handleChatCompletions(req, res, origin);
    return;
  }

  if (req.method === 'POST' && path === '/analyze') {
    await handleAnalyze(req, res, origin);
    return;
  }

  if (req.method === 'POST' && path === '/admin/api-key') {
    await handleAdminApiKey(req, res, origin);
    return;
  }

  send(res, 404, JSON.stringify({ error: 'Nicht gefunden.' }), origin);
});

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (msg) => {
      if (done) return;
      done = true;
      reject(new Error(msg));
    };
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        req.destroy();
        fail('Anfrage zu groß.');
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      } catch {
        reject(new Error('Ungültiges JSON.'));
      }
    });
    req.on('error', () => fail('Verbindungsfehler.'));
  });
}

function validateChatPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'JSON-Objekt erforderlich.';
  }
  if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
    return 'messages (Array) erforderlich.';
  }
  if (payload.messages.length > MAX_MESSAGES) {
    return `Maximal ${MAX_MESSAGES} Nachrichten.`;
  }
  for (const msg of payload.messages) {
    if (!msg || typeof msg !== 'object') return 'Ungültige Nachricht.';
    if (msg.role !== 'system' && msg.role !== 'user') {
      return 'Nur die Rollen "system" und "user" sind erlaubt.';
    }
    if (typeof msg.content !== 'string' || msg.content.length === 0) {
      return 'Nachrichteninhalt muss ein nicht-leerer String sein.';
    }
    if (msg.content.length > MAX_MESSAGE_CHARS) {
      return `Nachricht zu lang (max. ${MAX_MESSAGE_CHARS} Zeichen).`;
    }
  }
  return null;
}

// Key-Gültigkeit prüfen — Muster wie im Original (app.py _check_llm_token):
// Minimal-Request, 401/403 = ungültig, 429 = Rate-Limit (Key trotzdem gültig).
async function handleHealth(res, origin, model) {
  const now = Date.now();
  const cached = healthCache.get(model);
  if (cached && now - cached.at < HEALTH_CACHE_MS) {
    send(res, 200, JSON.stringify(cached.payload), origin);
    return;
  }

  let ok = false;
  let error = null;
  let statusCode = null;
  try {
    const up = await callUpstream(
      {
        model,
        messages: [{ role: 'user', content: 'Hi' }],
        max_tokens: 1,
        temperature: 0,
        stream: false,
      },
      HEALTH_TIMEOUT_MS
    );
    statusCode = up.statusCode;
    if (up.statusCode === 200 || up.statusCode === 429) {
      ok = true; // 429 = nur Rate-Limit, Key ist gültig
    } else if (up.statusCode === 401 || up.statusCode === 403) {
      error = 'api_key_invalid';
    } else {
      error = `Upstream ${up.statusCode}`;
    }
  } catch {
    error = 'Verbindung fehlgeschlagen';
  }

  const payload = {
    ok,
    error,
    status_code: statusCode,
    checked_at: new Date().toISOString(),
    llm_model: model,
  };
  healthCache.set(model, { payload, at: now });
  send(res, 200, JSON.stringify(payload), origin);
}

async function handleChatCompletions(req, res, origin) {
  let payload;
  try {
    payload = await readBody(req);
  } catch (e) {
    send(res, 400, JSON.stringify({ error: e.message }), origin);
    return;
  }

  const validationError = validateChatPayload(payload);
  if (validationError) {
    send(res, 400, JSON.stringify({ error: validationError }), origin);
    return;
  }

  const upstreamPayload = {
    model: typeof payload.model === 'string' && payload.model.trim() ? payload.model : 'default',
    messages: payload.messages,
    temperature: typeof payload.temperature === 'number' ? payload.temperature : 0,
    max_tokens: typeof payload.max_tokens === 'number' && payload.max_tokens > 0 ? payload.max_tokens : 4000,
    stream: false, // Streaming wird erzwungen aus — Antworten müssen vollständig sein
  };

  let up;
  try {
    up = await callUpstream(upstreamPayload, UPSTREAM_TIMEOUT_MS);
  } catch {
    send(res, 502, JSON.stringify({ error: 'FhG-API nicht erreichbar.' }), origin);
    return;
  }

  if (up.statusCode === 401 || up.statusCode === 403) {
    send(res, up.statusCode, JSON.stringify({ error: 'api_key_invalid' }), origin);
    return;
  }
  if (up.statusCode !== 200) {
    send(res, 502, JSON.stringify({ error: 'FhG-API-Fehler.' }), origin);
    return;
  }
  try {
    JSON.parse(up.body);
  } catch {
    send(res, 502, JSON.stringify({ error: 'Ungültige Upstream-Antwort.' }), origin);
    return;
  }

  // Upstream-Antwort 1:1 durchreichen — die Content-Extraktion (inkl.
  // reasoning_content-Fallback für Reasoning-Modelle) macht das Frontend,
  // exakt wie die Original-App.
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': origin || ALLOWED_ORIGINS[0] || '',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(up.body);
}

// Legacy-Endpunkt: Auswertung aggregierter Kennzahlen (altes Dashboard).
async function handleAnalyze(req, res, origin) {
  let payload;
  try {
    payload = await readBody(req);
  } catch (e) {
    send(res, 400, JSON.stringify({ error: e.message }), origin);
    return;
  }
  if (!payload.variable || typeof payload.stats !== 'object') {
    send(res, 400, JSON.stringify({ error: 'variable und stats erforderlich.' }), origin);
    return;
  }

  // Prompt nur aus Label + aggregierten Kennzahlen bauen
  const prompt = `Du bist ein Analyst für Innovationsforschung. Interpretiere die folgende aggregierte Statistik einer Umfragevariable und fasse die wichtigsten Erkenntnisse in 3-5 Sätzen auf Deutsch zusammen. Nutze ausschließlich die gelieferten Daten.\n\nVariable: ${payload.variable}\nKennzahlen: ${JSON.stringify(payload.stats)}`;

  let up;
  try {
    up = await callUpstream(
      { model: payload.model ?? 'default', messages: [{ role: 'user', content: prompt }] },
      UPSTREAM_TIMEOUT_MS
    );
  } catch {
    send(res, 502, JSON.stringify({ error: 'FhG-API-Fehler.' }), origin);
    return;
  }
  if (up.statusCode === 401 || up.statusCode === 403) {
    send(res, up.statusCode, JSON.stringify({ error: 'api_key_invalid' }), origin);
    return;
  }
  if (up.statusCode !== 200) {
    send(res, 502, JSON.stringify({ error: 'FhG-API-Fehler.' }), origin);
    return;
  }
  try {
    const json = JSON.parse(up.body);
    const content = json.choices?.[0]?.message?.content ?? json.choices?.[0]?.message?.reasoning_content ?? '';
    send(res, 200, JSON.stringify({ analysis: content }), origin);
  } catch {
    send(res, 502, JSON.stringify({ error: 'Ungültige Upstream-Antwort.' }), origin);
  }
}

// Admin-Endpoint: API-Key zur Laufzeit setzen — nur mit korrektem ADMIN_CODE.
// Der Key wird nie geloggt und nie zurückgegeben; nach dem Setzen wird der
// Health-Cache geleert, damit der neue Key sofort geprüft werden kann.
async function handleAdminApiKey(req, res, origin) {
  if (!ADMIN_CODE) {
    send(res, 404, JSON.stringify({ error: 'Admin-Zugriff nicht konfiguriert (ADMIN_CODE fehlt am Proxy).' }), origin);
    return;
  }

  let payload;
  try {
    payload = await readBody(req);
  } catch (e) {
    send(res, 400, JSON.stringify({ error: e.message }), origin);
    return;
  }

  const adminCode = typeof payload.admin_code === 'string' ? payload.admin_code : '';
  const apiKey = typeof payload.api_key === 'string' ? payload.api_key.trim() : '';
  if (adminCode !== ADMIN_CODE) {
    send(res, 403, JSON.stringify({ error: 'Admin-Code falsch.' }), origin);
    return;
  }
  if (!apiKey) {
    send(res, 400, JSON.stringify({ error: 'api_key erforderlich.' }), origin);
    return;
  }

  FHG_API_KEY = apiKey;
  healthCache.clear();
  console.log(`[admin] API-Key gesetzt (${new Date().toISOString()}) — Health-Cache geleert.`);
  send(res, 200, JSON.stringify({ ok: true }), origin);
}

function callUpstream(payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const url = new URL(FHG_BASE_URL.replace(/\/$/, '') + '/chat/completions');
    const isHttps = url.protocol === 'https:';
    const doRequest = isHttps ? httpsRequest : httpRequest;
    const body = JSON.stringify(payload);
    const options = {
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${FHG_API_KEY}`,
        'Content-Length': Buffer.byteLength(body),
      },
    };
    const upstream = doRequest(options, (up) => {
      let data = '';
      up.on('data', (d) => (data += d.toString()));
      up.on('end', () => resolve({ statusCode: up.statusCode, body: data }));
      up.on('error', reject);
    });
    upstream.setTimeout(timeoutMs, () => upstream.destroy(new Error('Upstream-Timeout')));
    upstream.on('error', reject);
    upstream.end(body);
  });
}

server.listen(PORT, () => {
  console.log(`LLM-Proxy lauscht auf :${PORT} (/chat/completions, /health, /analyze). Egress nur zu ${FHG_BASE_URL}`);
});
