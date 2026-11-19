// Word-Export für Plausibilität (Wirkung der Innovation) und Zukunftsagenda.
// Portiert aus app.py export_plausibility_word (Z. 3344–3652): Der Bericht
// enthält Titel, Methode, Zusammenfassung und Einzelergebnisse; mit
// includeZukunft wird die Zukunftsagenda-Sektion angehängt (wie ?include_zukunft=1).
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  PageBreak,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { FUTURE_AGENDAS, FUTURE_AGENDA_SCORE_LABELS, STR21_LEVEL_LABELS } from './constants';
import type { EvaluateLlmResult } from './evaluate';

export interface WordExportCase extends EvaluateLlmResult {
  fall_id: string;
  company: string;
}

export interface PlausibilityWordOptions {
  datasetName: string;
  methodLabel: string;
  llmAvailable: boolean;
  str21Label?: string;
  str22Label?: string;
  includeZukunft?: boolean;
}

const borderStyle = { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' };
const tableBorders = {
  top: borderStyle,
  bottom: borderStyle,
  left: borderStyle,
  right: borderStyle,
  insideHorizontal: borderStyle,
  insideVertical: borderStyle,
};

function cellParas(text: string, opts?: { bold?: boolean; size?: number }): Paragraph[] {
  return text
    .split('\n')
    .map(
      (line) =>
        new Paragraph({
          children: [new TextRun({ text: line, bold: opts?.bold, size: opts?.size })],
          spacing: { after: 0 },
        }),
    );
}

function twoColTable(rows: [string, string][]): Table {
  return new Table({
    borders: tableBorders,
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: rows.map(
      ([k, v]) =>
        new TableRow({
          children: [
            new TableCell({
              children: cellParas(k, { bold: true }),
              width: { size: 40, type: WidthType.PERCENTAGE },
            }),
            new TableCell({
              children: cellParas(v),
              width: { size: 60, type: WidthType.PERCENTAGE },
            }),
          ],
        }),
    ),
  });
}

function dataTable(headers: string[], rows: string[][]): Table {
  const colWidth = Math.floor(100 / headers.length);
  return new Table({
    borders: tableBorders,
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map(
          (h) =>
            new TableCell({
              children: cellParas(h, { bold: true, size: 18 }),
              width: { size: colWidth, type: WidthType.PERCENTAGE },
            }),
        ),
      }),
      ...rows.map(
        (r) =>
          new TableRow({
            children: r.map((v) => new TableCell({ children: cellParas(v, { size: 16 }) })),
          }),
      ),
    ],
  });
}

function levelText(level: number | null, label: string): string {
  if (level === null || level === undefined) return '–';
  return label ? `${level}  ${label}` : String(level);
}

const VERDICT_SYMBOLS: Record<string, string> = {
  ja: '✓ ja',
  vielleicht: '? vielleicht',
  nein: '✗ nein',
};

function verdictText(c: WordExportCase): string {
  const base = VERDICT_SYMBOLS[c.verdict ?? ''] ?? '— nicht prüfbar';
  return c.verdict_reason ? `${base}\n${c.verdict_reason}` : base;
}

export async function exportPlausibilityWord(
  cases: WordExportCase[],
  options: PlausibilityWordOptions,
): Promise<void> {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`;
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

  const str21Label = options.str21Label || 'STR_21';
  const str22Label = options.str22Label || 'STR_22';
  const includeZukunft = options.includeZukunft === true;

  const vc = { ja: 0, vielleicht: 0, nein: 0, nicht_pruefbar: 0 };
  for (const c of cases) {
    if (c.verdict === 'ja') vc.ja++;
    else if (c.verdict === 'vielleicht') vc.vielleicht++;
    else if (c.verdict === 'nein') vc.nein++;
    else vc.nicht_pruefbar++;
  }

  const children: (Paragraph | Table)[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      children: [new TextRun('Wirkung der Innovation – Plausibilitätsbericht')],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: `Erstellt am: ${dateStr} ${timeStr}\nDatensatz: ${options.datasetName}\nAnzahl Fälle: ${cases.length}\nBewertungsmethode: ${options.methodLabel}`,
          size: 20,
          color: '6B7280',
        }),
      ],
    }),
    new Paragraph({ text: '' }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun('Hintergrund & Methode')],
    }),
    new Paragraph({
      text: `${str21Label} fragt nach der bislang tatsächlich sichtbaren Wirkung einer Innovation (5-stufige Skala: 1 = eng/intern … 5 = unternehmensweit/strategisch). ${str22Label} ist die ausführliche Freitext-Beschreibung derselben Innovation.`,
    }),
  ];

  if (options.llmAvailable) {
    children.push(
      new Paragraph({
        text: 'Die Bewertung wird durch ein LLM (Sprachmodell) durchgeführt, das den Inhalt der Freitexte wohlwollend auswertet – nicht nur Schlüsselwörter erkennt, sondern beurteilt, ob sich das Self-Rating bei wohlwollender Betrachtung aufrecht erhalten lässt. Alle Textquellen eines Falls (insbesondere STR_22 sowie weitere Freitextfelder) werden einbezogen.',
      }),
      new Paragraph({
        text: 'Reproduzierbarkeit: Das LLM wird mit temperature=0 aufgerufen und Ergebnisse werden im lokalen Browser-Cache (IndexedDB) gespeichert, sodass gleiche Eingaben immer dieselbe Ausgabe liefern.',
      }),
    );
  } else {
    children.push(
      new Paragraph({
        text: 'Es ist kein LLM konfiguriert. Die Bewertung erfolgt daher automatisch über eine regelbasierte Heuristik als Fallback.',
      }),
    );
  }

  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun('Ablauf der Bewertung')],
    }),
  );
  const steps = [
    'Innovationsart & Neuheitsgrad: Ist die Innovation radikal, verbessernd, marginal oder nicht erkennbar? Eine bloße Produkterweiterung wird als marginal eingestuft und stützt kein hohes Wirkungs-Level (radikal = 5,0 / verbessernd = 3,5 / marginal = 2,0 / nicht erkennbar = 1,0).',
    'Wirkungsbreite (Scope): Wie breit ist die belegte Wirkung – eng/intern (1) bis unternehmensweit/strategisch (5)? Entspricht der 5-stufigen STR_21-Skala.',
    'Zukunftsorientierung (invers): Handelt der Text eher von Visionen/Potenzial als von aktueller Wirkung? Weniger Zukunftsorientierung ist besser, da STR_21 nach bisher sichtbarer Wirkung fragt (keine = 5,0 / vorhanden = 3,0 / dominant = 1,0).',
    'Innovationsscore: Aus diesen drei Aspekten wird ein transparenter, gewichteter Innovationsscore (1–5) berechnet: 0,40×Neuheit + 0,40×Scope + 0,20×Zukunft.',
    'Vorschlags-Level: Das Bewertungsverfahren schlägt ein Wirkungs-Level (1–5) vor, das durch die Texte belegt ist (zum Abgleich mit dem Selbst-Rating).',
    'Urteil: Stimmen Selbst-Rating und Vorschlag überein? → ja / vielleicht / nein.',
    'Scope bei bestätigtem Selbst-Rating: Lautet das Urteil ja, gilt das Selbst-Rating (STR_21) als validiert und wird als Scope für den Innovationsscore herangezogen.',
  ];
  steps.forEach((step, i) => {
    children.push(new Paragraph({ text: `${i + 1}. ${step}`, spacing: { after: 60 } }));
  });

  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun('Zusammenfassung')],
    }),
    twoColTable([
      ['✓ Ja (plausibel)', String(vc.ja)],
      ['? Vielleicht', String(vc.vielleicht)],
      ['✗ Nein (nicht plausibel)', String(vc.nein)],
      ['— Nicht prüfbar', String(vc.nicht_pruefbar)],
      ['Fälle gesamt', String(cases.length)],
    ]),
    new Paragraph({ text: '' }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun('Einzelergebnisse')],
    }),
  );

  const detailRows = cases.map((c) => {
    const preview = c.str22_text
      ? c.str22_text.length > 150
        ? c.str22_text.slice(0, 150) + '…'
        : c.str22_text
      : '';
    let innovation = c.innovation_type || '–';
    if (c.innovation_novelty) innovation += `\n[${c.innovation_novelty}]`;
    if (c.innovation_novelty_reason) innovation += `\n${c.innovation_novelty_reason}`;
    let scope = levelText(c.scope_level, STR21_LEVEL_LABELS[c.scope_level ?? -1] ?? '');
    if (c.scope_reason) scope += `\n${c.scope_reason}`;
    let suggestion = levelText(
      c.suggested_level,
      STR21_LEVEL_LABELS[c.suggested_level ?? -1] ?? '',
    );
    if (c.suggested_reason) suggestion += `\n${c.suggested_reason}`;
    let sources = String(c.n_sources ?? 0);
    if (c.sources && c.n_sources > 0) {
      const names = (c.sources as { var: string }[]).slice(0, 4).map((s) => s.var).join(', ');
      sources += `\n(${names})`;
    }
    return [
      c.fall_id,
      c.company,
      levelText(c.str21_level ?? null, STR21_LEVEL_LABELS[c.str21_level ?? -1] ?? ''),
      preview,
      innovation,
      scope,
      suggestion,
      verdictText(c),
      sources,
    ];
  });
  children.push(
    dataTable(
      [
        'Fall-ID',
        'Unternehmen',
        'STR_21\nSelf-Rating',
        'STR_22\n(Ausschnitt)',
        'Innovation\n(Typ & Neuheit)',
        'Scope',
        'Vorschlag',
        'Urteil',
        'Quellen\n(Anzahl)',
      ],
      detailRows,
    ),
  );

  if (includeZukunft) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        heading: HeadingLevel.TITLE,
        alignment: AlignmentType.CENTER,
        children: [new TextRun('Zukunftsagenda-Score')],
      }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun('Die sieben TOP100-Zukunftsagenden')],
      }),
    );
    Object.values(FUTURE_AGENDAS).forEach((label, i) => {
      children.push(new Paragraph({ text: `${i + 1}. ${label}`, spacing: { after: 60 } }));
    });
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [new TextRun('Bewertungsskala (1–5)')],
      }),
    );
    const scoreDesc = [
      '1 – Kein Bezug: Die Innovation trägt nicht erkennbar zu einer der 7 Agenden bei.',
      '2 – Marginaler Bezug: Vage Erwähnung einer Agenda, aber kein substanzieller, belegbarer Beitrag.',
      '3 – Erkennbarer Beitrag: Substanzieller, plausibler Beitrag zu genau einer Agenda.',
      '4 – Starker Beitrag: Klare, belegte Wirkung zu einer Agenda ODER erkennbare Beiträge zu zwei Agenden.',
      '5 – Herausragender Beitrag: Zentrale, belegte Wirkung zu einer Agenda ODER starke Beiträge zu mehreren Agenden.',
    ];
    scoreDesc.forEach((s, i) => {
      children.push(new Paragraph({ text: `${i + 1}. ${s}`, spacing: { after: 60 } }));
    });
    children.push(
      new Paragraph({
        text: 'Das Endergebnis ist das Produkt aus Innovationsscore und Zukunftsagenda-Score: Innovationsscore × Zukunftsagenda-Score = 1–25.',
      }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun('Zusammenfassung Zukunftsagenda')],
      }),
    );

    const evaluated = cases.filter((c) => c.future_agenda_score !== null && c.future_agenda_score !== undefined);
    const nEval = evaluated.length;
    if (nEval > 0) {
      const avgFuture = evaluated.reduce((s, c) => s + (c.future_agenda_score ?? 0), 0) / nEval;
      const avgFinal = evaluated.reduce((s, c) => s + (c.final_score ?? 0), 0) / nEval;
      const maxFinal = Math.max(...evaluated.map((c) => c.final_score ?? 0));
      children.push(
        twoColTable([
          ['Fälle gesamt', String(cases.length)],
          ['bewertet', String(nEval)],
          ['Ø Zukunftsagenda-Score', avgFuture.toFixed(2)],
          ['Ø Endergebnis', avgFinal.toFixed(2)],
          ['Max. Endergebnis', String(maxFinal)],
        ]),
      );
    } else {
      children.push(new Paragraph({ text: 'Noch keine Fälle bewertet.' }));
    }

    children.push(
      new Paragraph({ text: '' }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun('Einzelergebnisse Zukunftsagenda')],
      }),
    );

    const zukunftRows = cases.map((c) => {
      let primary = '–';
      if (c.future_agenda_primary) {
        primary = `${c.future_agenda_primary}. ${c.future_agenda_primary_name || FUTURE_AGENDAS[c.future_agenda_primary] || ''}`;
        const sec = c.future_agenda_secondary as number[];
        if (sec && sec.length > 0) {
          const secNames = sec.map((n) => `${n}. ${FUTURE_AGENDAS[n] || ''}`).join(', ');
          primary += `\nSekundär: ${secNames}`;
        }
      }
      const faScore = c.future_agenda_score;
      const faText =
        faScore !== null && faScore !== undefined
          ? `${faScore}  ${FUTURE_AGENDA_SCORE_LABELS[faScore] ?? ''}`
          : '–';
      const final = c.final_score;
      const finalText =
        final !== null && final !== undefined
          ? `${final}  (${c.innovation_score ?? '?'} × ${faScore ?? '?'})`
          : '–';
      return [
        c.fall_id,
        c.company,
        c.innovation_type || '–',
        levelText(c.suggested_level, STR21_LEVEL_LABELS[c.suggested_level ?? -1] ?? ''),
        primary,
        faText,
        finalText,
        c.future_agenda_reason || '–',
      ];
    });
    children.push(
      dataTable(
        [
          'Fall-ID',
          'Unternehmen',
          'Innovation\n(Typ)',
          'Wirkungs-\nscore',
          'Primäre\nAgenda',
          'Zukunfts-\nagenda-Score',
          'Endergebnis\n(Wirkung × Zukunft)',
          'Begründung',
        ],
        zukunftRows,
      ),
    );
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: 'Calibri', size: 22 },
        },
      },
    },
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = includeZukunft
    ? `Zukunftsagenda_TOP100_${stamp}.docx`
    : `Wirkung_der_Innovation_TOP100_${stamp}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
