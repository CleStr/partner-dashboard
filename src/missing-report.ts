// Herunterladbarer HTML-Bericht zur Missing-Value-Analyse (Reiter Übersicht).
// Nutzer-Entscheidung: Alle Statistiken erfassen ausschließlich
// abgeschickte Fragebögen echter Unternehmen — Test-Datensätze sind
// ausgeschlossen. Der Bericht zeigt je Variable, wie viele der
// auswertbaren Bögen eine gültige Antwort enthalten und wie viele
// nicht — einheitlich definiert, damit Laien die Zahlen vergleichen
// können, obwohl die Spaltentypen (Zahl, Text, Datum …) technisch
// unterschiedlich gezählt werden.

import { SONSTIGES_SUFFIX_RE, type OverviewEntry } from './stats';

export interface MissingReportMeta {
  /** Basis: abgeschickte Bögen ohne Test-Datensätze (z. B. 214). */
  nMax: number;
  /** Abgeschickte Bögen gesamt (inkl. Test, z. B. 222). */
  submitted: number;
  /** Davon Test-Datensätze (z. B. 8). */
  testSubmitted: number;
  /** Insgesamt geladene Zeilen (z. B. 342). */
  loaded: number;
}

interface Row {
  name: string;
  label: string;
  group: string;
  type: string;
  valid: number | null; // null = Fehler/Zählung nicht möglich
  missing: number;
  percent: number;
  note: string;
}

/**
 * Gültige Antworten je Spaltentyp — einheitliche Laien-Definition:
 * Eine Antwort gilt als gültig, wenn sie inhaltlich auswertbar ist
 * (Zahl lesbar, Text nicht leer, Datum im erwarteten Format …).
 */
function validCount(e: OverviewEntry): { valid: number | null; note: string } {
  switch (e.stats.kind) {
    case 'metrisch':
      return {
        valid: e.stats.stats.n,
        note: 'als Zahl lesbare bzw. konservativ geparste Antworten',
      };
    case 'ordinal':
    case 'nominal': {
      const valid = e.stats.stats.n - e.stats.stats.missing;
      return { valid, note: 'gewählte Antwortoptionen' };
    }
    case 'text':
      if (e.conditionalBase !== undefined) {
        return {
          valid: e.stats.stats.filled,
          note: `nicht leere Texteingaben — bedingtes Feld, Basis: ${e.conditionalBase} „Sonstiges"-Wähler`,
        };
      }
      if (SONSTIGES_SUFFIX_RE.test(e.full_name)) {
        return {
          valid: e.stats.stats.filled,
          note: '„Sonstiges"-Angaben; zugehörige Auswahlfrage fehlt im Export — Basis nicht ermittelbar',
        };
      }
      return { valid: e.stats.stats.filled, note: 'nicht leere Texteingaben' };
    case 'datum':
      return { valid: e.stats.stats.valid, note: 'erkennbare Datumsangaben' };
    case 'id': {
      const valid = e.stats.stats.n - e.stats.stats.missing;
      return { valid, note: 'vorhandene IDs' };
    }
    case 'error':
      return { valid: null, note: e.stats.stats.error };
  }
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function logoDataUri(file: string): Promise<string> {
  const svg = await fetch(file).then((r) => r.text());
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export async function buildMissingReportHtml(
  entries: OverviewEntry[],
  meta: MissingReportMeta
): Promise<string> {
  const nMax = meta.nMax;
  const rows: Row[] = [];
  for (const e of entries) {
    const { valid, note } = validCount(e);
    if (valid === null) {
      rows.push({
        name: e.name,
        label: e.label,
        group: e.group,
        type: e.type,
        valid: null,
        missing: 0,
        percent: 0,
        note,
      });
      continue;
    }
    // Basis: bei bedingten [Sonstiges]-Feldern die Zahl der „Sonstiges"-
    // Wähler der Parent-Frage, sonst alle auswertbaren Bögen. Für
    // [Sonstiges]-Felder ohne ermittelbare Basis (Parent-Spalte fehlt
    // im Export) ist keine Aussage über fehlende Werte möglich → 0.
    const base = e.conditionalBase ?? nMax;
    const noBase =
      SONSTIGES_SUFFIX_RE.test(e.full_name) &&
      e.conditionalBase === undefined;
    const missing = noBase ? 0 : Math.max(0, base - valid);
    const percent = base > 0 ? Math.round((missing / base) * 1000) / 10 : 0;
    rows.push({
      name: e.name,
      label: e.label,
      group: e.group,
      type: e.type,
      valid,
      missing,
      percent,
      note,
    });
  }

  // Nach Missing-Quote absteigend — die auffälligsten Variablen zuerst
  rows.sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name));

  const groups = [...new Set(rows.map((r) => r.group))].sort();

  const complete = rows.filter((r) => r.valid !== null && r.missing === 0).length;
  const countable = rows.filter((r) => r.valid !== null).length;
  const over50 = rows.filter((r) => r.valid !== null && r.percent >= 50).length;

  const [logoTop100, logoIao] = await Promise.all([
    logoDataUri('/top100-logo-dark.svg'),
    logoDataUri('/iao-dark.svg'),
  ]);

  const today = new Date().toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const bar = (pct: number) => `
        <div class="bar"><div class="bar-fill${pct >= 50 ? ' high' : pct >= 20 ? ' mid' : ''}" style="width:${Math.min(100, pct)}%"></div></div>`;

  const tableRows = rows
    .map((r) => {
      if (r.valid === null) {
        return `
        <tr class="err">
          <td class="mono">${esc(r.name)}</td>
          <td>${esc(r.label)}</td>
          <td>${esc(r.group)}</td>
          <td colspan="4">Zählung nicht möglich: ${esc(r.note)}</td>
        </tr>`;
      }
      return `
        <tr>
          <td class="mono">${esc(r.name)}</td>
          <td>${esc(r.label)}</td>
          <td>${esc(r.group)}</td>
          <td class="num">${r.valid}</td>
          <td class="num">${r.missing}</td>
          <td class="num">${r.percent.toLocaleString('de-DE')} %</td>
          <td>${bar(r.percent)}<span class="note">${esc(r.note)}</span></td>
        </tr>`;
    })
    .join('');

  const groupSummary = groups
    .map((g) => {
      const gr = rows.filter((r) => r.group === g && r.valid !== null);
      const avg =
        gr.length > 0
          ? Math.round(
              (gr.reduce((a, r) => a + r.percent, 0) / gr.length) * 10
            ) / 10
          : 0;
      const worst = [...gr].sort((a, b) => b.percent - a.percent)[0];
      return `
        <tr>
          <td>${esc(g)}</td>
          <td class="num">${gr.length}</td>
          <td class="num">${avg.toLocaleString('de-DE')} %</td>
          <td>${worst ? `${esc(worst.name)} (${worst.percent.toLocaleString('de-DE')} %)` : '—'}</td>
        </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>TOP 100 – Missing-Value-Analyse</title>
<style>
  :root {
    --gold: #b79052;
    --gold-dark: #8a6a2f;
    --ink: #1a1919;
    --muted: rgba(26, 25, 25, 0.6);
    --border: rgba(0, 0, 0, 0.12);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: 'Segoe UI', system-ui, sans-serif;
    color: var(--ink);
    background: #faf9f7;
    line-height: 1.5;
  }
  header {
    background: #0d0d0d;
    color: #fff;
    padding: 28px 40px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
  }
  header img { height: 44px; }
  header .iao { height: 34px; }
  header h1 { font-size: 22px; margin: 0; font-weight: 600; letter-spacing: 0.4px; }
  header .sub { color: rgba(255, 255, 255, 0.65); font-size: 13px; margin-top: 4px; }
  main { max-width: 1100px; margin: 0 auto; padding: 32px 40px 64px; }
  h2 { font-size: 17px; margin: 36px 0 12px; color: var(--ink); }
  h2 .n { color: var(--gold-dark); }
  .cards { display: flex; gap: 14px; flex-wrap: wrap; margin-top: 16px; }
  .card {
    flex: 1 1 150px;
    background: #fff;
    border: 1px solid var(--border);
    border-top: 3px solid var(--gold);
    border-radius: 10px;
    padding: 16px 18px;
  }
  .card .v { font-size: 26px; font-weight: 700; color: var(--ink); }
  .card .l { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .callout {
    background: rgba(183, 144, 82, 0.1);
    border-left: 4px solid var(--gold);
    border-radius: 0 8px 8px 0;
    padding: 14px 18px;
    font-size: 14px;
    margin: 20px 0;
  }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; font-size: 13.5px; }
  th {
    text-align: left;
    background: #0d0d0d;
    color: #fff;
    padding: 10px 12px;
    font-weight: 600;
    font-size: 12.5px;
    letter-spacing: 0.3px;
  }
  th.num, td.num { text-align: right; white-space: nowrap; }
  td { padding: 8px 12px; border-top: 1px solid var(--border); vertical-align: top; }
  tbody tr:hover { background: rgba(183, 144, 82, 0.06); }
  tr.err td { color: var(--muted); font-style: italic; }
  .mono { font-family: Consolas, monospace; font-size: 12.5px; white-space: nowrap; }
  .bar { height: 8px; background: rgba(0, 0, 0, 0.08); border-radius: 4px; overflow: hidden; min-width: 120px; }
  .bar-fill { height: 100%; background: var(--gold); border-radius: 4px; }
  .bar-fill.mid { background: #c98a3d; }
  .bar-fill.high { background: #c25454; }
  .note { display: block; font-size: 11.5px; color: var(--muted); margin-top: 3px; }
  footer { text-align: center; color: var(--muted); font-size: 12px; padding: 24px; border-top: 1px solid var(--border); margin-top: 48px; }
  @media print {
    header { padding: 16px 20px; }
    main { padding: 16px 20px; }
    tbody tr:hover { background: none; }
  }
</style>
</head>
<body>
<header>
  <div>
    <h1>Missing-Value-Analyse</h1>
    <div class="sub">TOP 100 – Partner-Auswertung · Fraunhofer IAO · Stand ${today}</div>
  </div>
  <div style="display:flex; gap:18px; align-items:center;">
    <img src="${logoTop100}" alt="TOP 100">
    <img class="iao" src="${logoIao}" alt="Fraunhofer IAO">
  </div>
</header>
<main>
  <h2>1. Datenbasis in Kürze</h2>
  <div class="cards">
    <div class="card"><div class="v">${meta.loaded}</div><div class="l">geladene Datensätze insgesamt</div></div>
    <div class="card"><div class="v">${meta.submitted}</div><div class="l">abgeschickte Fragebögen (inkl. Test)</div></div>
    <div class="card"><div class="v">${meta.testSubmitted}</div><div class="l">davon Test-Datensätze (ausgeschlossen)</div></div>
    <div class="card"><div class="v">${nMax}</div><div class="l">auswertbare Bögen = Basis aller Zahlen</div></div>
  </div>
  <div class="callout">
    <strong>Wie diese Zahlen zustande kommen:</strong> Von ${meta.loaded} geladenen Datensätzen wurden
    ${meta.submitted} Fragebögen tatsächlich abgeschickt. Davon sind ${meta.testSubmitted} Test-Datensätze
    (z.&nbsp;B. Anmelde-Tests), die nicht von echten Unternehmen stammen. Sie bleiben — wie auch alle
    nie abgeschickten Entwürfe — außen vor. Übrig bleiben <strong>${nMax} auswertbare Bögen echter
    Unternehmen</strong>. Jede untenstehende Quote bezieht sich auf diese ${nMax} Bögen.
  </div>

  <h2>2. Zusammenfassung</h2>
  <div class="cards">
    <div class="card"><div class="v">${countable}</div><div class="l">auswertbare Variablen</div></div>
    <div class="card"><div class="v">${complete}</div><div class="l">davon ohne einzige fehlende Antwort</div></div>
    <div class="card"><div class="v">${over50}</div><div class="l">Variablen mit ≥ 50 % fehlenden Werten</div></div>
  </div>
  <p style="font-size:13.5px; color:var(--muted); margin-top:14px;">
    Die Tabelle in Abschnitt 3 ist nach Missing-Quote sortiert: Die Variablen mit den meisten
    fehlenden Werten stehen oben. So sehen Sie auf einen Blick, wo Antworten besonders häufig
    ausbleiben — etwa bei optionalen Fragen oder Pflichtfeldern mit Sonderfällen.
  </p>

  <h2>3. Fehlende Werte je Variable <span class="n">(${rows.length} Variablen)</span></h2>
  <table>
    <thead>
      <tr>
        <th>Variable</th>
        <th>Kurzlabel</th>
        <th>Gruppe</th>
        <th class="num">Gültig</th>
        <th class="num">Fehlend</th>
        <th class="num">Quote</th>
        <th style="width:22%">Verteilung</th>
      </tr>
    </thead>
    <tbody>${tableRows}
    </tbody>
  </table>
  <p style="font-size:12.5px; color:var(--muted); margin-top:10px;">
    <strong>„Fehlend"</strong> bedeutet: Von den ${nMax} auswertbaren Bögen enthält diese Variable keine
    gültige Antwort — die Frage wurde übergangen, leer gelassen oder in einem Format beantwortet, das
    nicht auswertbar ist. Bedingte „Sonstiges"-Felder zählen nur gegen die Basis der Unternehmen, die
    in der zugehörigen Frage „Sonstiges" gewählt haben. <strong>„Gültig"</strong> ist je Fragetyp definiert (Zahl lesbar, Text nicht leer,
    Datum erkennbar …); die jeweilige Bedeutung steht unter dem Balken. Balkenfarbe:
    gold&nbsp;=&nbsp;unter&nbsp;20&nbsp;% fehlend, orange&nbsp;=&nbsp;20–50&nbsp;%, rot&nbsp;=&nbsp;über&nbsp;50&nbsp;%.
  </p>

  <h2>4. Durchschnittliche Missing-Quote je Fragegruppe</h2>
  <table>
    <thead>
      <tr>
        <th>Gruppe</th>
        <th class="num">Variablen</th>
        <th class="num">Ø Missing-Quote</th>
        <th>Auffälligste Variable</th>
      </tr>
    </thead>
    <tbody>${groupSummary}
    </tbody>
  </table>
</main>
<footer>
  TOP 100 – Partner-Auswertung · Missing-Value-Analyse · Fraunhofer-Institut für Arbeitswirtschaft und Organisation
</footer>
</body>
</html>`;
}

/** Bericht als eigenständige HTML-Datei herunterladen. */
export async function downloadMissingReport(
  entries: OverviewEntry[],
  meta: MissingReportMeta
): Promise<void> {
  const html = await buildMissingReportHtml(entries, meta);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'missing-report.html';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
