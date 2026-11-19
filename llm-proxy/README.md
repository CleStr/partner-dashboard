# LLM-Proxy – Fraunhofer-API

Minimaler Node-Proxy (keine Abhängigkeiten) zwischen Partner-Dashboard und
Fraunhofer-LLM-API (FhGenie). Der API-Key verlässt den Proxy nie, Partner-Authentifizierung
ist nicht erforderlich.

## Sicherheitsmerkmale

- **Key-Broker:** `FHG_API_KEY` liegt nur auf dem Proxy; das Frontend erhält ihn nie.
- **Egress-Whitelist:** Ausgehende Verbindungen nur zu `FHG_BASE_URL`.
- **CORS:** nur `ALLOWED_ORIGIN` (Komma-getrennt, z. B. die Dashboard-URL).
- **Rate-Limit:** 30 Anfragen/min/IP (In-Memory-Sliding-Window).
- **Body-Limit:** 256 KB; max. 10 Nachrichten à 48.000 Zeichen, nur die Rollen
  `system` und `user` sind erlaubt.
- **Kein Content-Logging:** Anfrageinhalte werden nicht protokolliert.
- **Streaming erzwungen aus:** Antworten kommen vollständig gebündelt (`stream: false`).

## Datenfluss

Das Dashboard sendet Bewertungs-Prompts mit **gekürzten Textauszügen** (max. 800 Zeichen
pro Textquelle, wie im Original) an `/chat/completions`. Die Auswertung läuft über die
Fraunhofer-FhGenie-API — laut Fraunhofer werden eingegebene Daten nicht ausgewertet,
nicht zum Training von Sprachmodellen verwendet, und ein Contentfilter prüft auf
missbräuchliche Nutzung. Der CSV-Rohdatensatz verlässt den Browser nie.

## Endpunkte

### `POST /chat/completions`

Bewertungs-Prompts an FhGenie. Der Proxy ergänzt den Bearer-Key, erzwingt
`stream: false` und validiert die Nachrichten (Rollen, Länge, Anzahl).

```json
{
  "model": "<FhG-Modellname oder \"default\">",
  "messages": [
    { "role": "system", "content": "<System-Prompt>" },
    { "role": "user", "content": "<Bewertungs-Prompt>" }
  ],
  "temperature": 0,
  "max_tokens": 4000
}
```

Antwort: die Upstream-Antwort wird 1:1 durchgereicht (OpenAI-kompatibles
`choices`-Format). Die Content-Extraktion (inkl. `reasoning_content`-Fallback für
Reasoning-Modelle) macht das Frontend — exakt wie die Original-App.

**Key-Fehler:** Upstream 401/403 → `{"error":"api_key_invalid"}`. Das Frontend zeigt
daraufhin die Partner-Meldung („Der zentrale API-Schlüssel ist ungültig/abgelaufen.
Bitte wenden Sie sich an Ihren Ansprechpartner …"). Der Key selbst bleibt unsichtbar.

### `POST /admin/api-key`

Nur für den **Betreiber**: setzt oder ersetzt den Fraunhofer-API-Key zur
Laufzeit, ohne Proxy-Neustart. Geschützt durch die Umgebungsvariable
`ADMIN_CODE` (nicht gesetzt → Endpoint antwortet 404).

```json
{ "admin_code": "<ADMIN_CODE>", "api_key": "<neuer FHG-Key>" }
```

- Falscher Admin-Code → `403`
- Leerer Key → `400`
- Erfolg → `200`; der Health-Cache wird geleert, das Dashboard zeigt den
  neuen Status nach spätestens 5 Minuten (oder sofort nach Dialog-Speichern)

Der Key wird nie protokolliert und erscheint nicht in Antworten.

### `GET /health[?model=…]`

Prüft die Key-Gültigkeit mit einem Minimal-Request (`max_tokens: 1`, Timeout 30 s),
5 Minuten gecacht — Muster wie im Original (`_check_llm_token`):

- HTTP 200 **oder 429** → `ok: true` (429 = nur Rate-Limit, Key ist gültig)
- HTTP 401/403 → `ok: false, error: "api_key_invalid"`
- Verbindungsfehler → `ok: false, error: "Verbindung fehlgeschlagen"`

```json
{ "ok": true, "error": null, "status_code": 200, "checked_at": "…", "llm_model": "…" }
```

### `POST /analyze` (Legacy)

Auswertung aggregierter Kennzahlen (altes Dashboard). Antwort: `{ "analysis": "<LLM-Text>" }`.

## Betrieb

```bash
FHG_API_KEY=<key> ADMIN_CODE=<geheim> PORT=8787 ALLOWED_ORIGIN=https://<dashboard-host> node server.mjs
```

| Variable | Pflicht | Default | Bedeutung |
|---|---|---|---|
| `FHG_API_KEY` | ja* | – | Fraunhofer-API-Key (ohne: Start bricht ab) |
| `ADMIN_CODE` | nein | – | Admin-Code für `POST /admin/api-key` (nicht gesetzt → Endpoint deaktiviert/404) |
| `PORT` | nein | `8787` | Listen-Port |
| `FHG_BASE_URL` | nein | `https://api.fhgenie.fraunhofer.de/v1` | Upstream-Basis-URL |
| `ALLOWED_ORIGIN` | nein | – | Erlaubte Dashboard-Origins (Komma-getrennt) |

\* Alternativ kann der Key nach dem Start über den Admin-Dialog im Dashboard
(`POST /admin/api-key`) gesetzt werden — dann genügt `ADMIN_CODE` beim Start.

Start-Check: `node --check server.mjs` (Syntax) — Runtime-Test mit Dummy-Key
liefert erwartungsgemäß `api_key_invalid` (401/403), wenn die Konnektivität steht.

## Frontend-Anbindung

Im Dashboard-Build setzen (sonst ist die KI-Auswertung deaktiviert):

```
VITE_LLM_PROXY_URL=https://<proxy-host>
VITE_LLM_MODEL=<FhG-Modellname>
```

Basis-URL **ohne** Pfad-Suffix — das Frontend hängt `/chat/completions` und
`/health` selbst an (ein endendes `/analyze` wird toleriert und entfernt).

## Deployment-Hinweise (FhG-Infra)

- Node.js ≥ 18, kein Build-Schritt, keine npm-Abhängigkeiten.
- Als Dienst betreiben, z. B. systemd mit `EnvironmentFile`:

```ini
[Unit]
Description=TOP100 LLM-Proxy
After=network.target

[Service]
EnvironmentFile=/opt/top100-llm-proxy/proxy.env
ExecStart=/usr/bin/node /opt/top100-llm-proxy/server.mjs
Restart=always
User=www-data
NoNewPrivileges=true
ProtectSystem=strict
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

`/opt/top100-llm-proxy/proxy.env` (chmod 600, Owner root/www-data):

```bash
FHG_API_KEY=<key>
ADMIN_CODE=<geheim>
PORT=8787
FHG_BASE_URL=https://api.fhgenie.fraunhofer.de/v1
ALLOWED_ORIGIN=https://clestr.github.io
```

- Key-Erneuerung: entweder `proxy.env` anpassen + `systemctl restart top100-llm-proxy`,
  oder ohne Neustart über den Admin-Dialog im Dashboard (Klick auf das
  Status-Badge oben rechts → Admin-Code + neuen Key eingeben).
- Der Proxy muss vom Dashboard-Host aus erreichbar sein (HTTPS, feste URL).
- `FHG_API_KEY` nicht in Dateien committen, sondern über `proxy.env` bzw. das
  Secret-Management der Infrastruktur setzen.
