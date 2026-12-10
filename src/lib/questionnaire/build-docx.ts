/**
 * The printed questionnaire, laid out like a Nigerian undergraduate's own
 * (Cynthia's 2026/27 report): ANNEXURE 1 the informed consent letter,
 * ANNEXURE 2 the questionnaire — the title in capitals, the tick instruction,
 * Section A as numbered tick-box questions, then one bordered, scored table
 * per section whose rows never break across a page. Times New Roman 12,
 * 1-inch margins. No company name anywhere.
 *
 * The same blocks go into the report's annexures (assemble.ts), so the
 * instrument in the report is the one the supervisor approved.
 */

import {
  AlignmentType,
  BorderStyle,
  Document,
  PageBreak,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";
import { FONT, ONE_AND_HALF, PAGE, SINGLE, SIZE, TEXT_WIDTH } from "@/lib/assembly/styles";
import { finalizeDocx } from "@/lib/assembly/finalize-docx";
import type { QuestionnaireContent, QuestionnaireSection } from "./types";

export const ANNEXURE_TITLES = {
  consent: "ANNEXURE 1: INFORMED CONSENT",
  questionnaire: "ANNEXURE 2: QUESTIONNAIRE",
} as const;

const BOX = "☐";
const AFTER = 120;

function run(text: string, opts: { bold?: boolean; italic?: boolean } = {}): TextRun {
  return new TextRun({ text, font: FONT, size: SIZE, bold: opts.bold, italics: opts.italic });
}

type ParaOpts = { bold?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; after?: number; before?: number; keepNext?: boolean; spacing?: "single" | "oneHalf" };
type Para = (text: string | TextRun[], opts?: ParaOpts) => Paragraph;

function printedPara(text: string | TextRun[], opts: ParaOpts = {}): Paragraph {
  const base = opts.spacing === "single" ? SINGLE : ONE_AND_HALF;
  return new Paragraph({
    children: typeof text === "string" ? [run(text, { bold: opts.bold })] : text,
    alignment: opts.align ?? AlignmentType.JUSTIFIED,
    spacing: { ...base, before: opts.before ?? 0, after: opts.after ?? AFTER },
    keepNext: opts.keepNext,
  });
}

/**
 * Inside a report the paragraphs carry no spacing of their own: they take the report's
 * double spacing with nothing before or after (the formatting rules S1 and S5).
 */
function reportPara(text: string | TextRun[], opts: ParaOpts = {}): Paragraph {
  return new Paragraph({
    children: typeof text === "string" ? [run(text, { bold: opts.bold })] : text,
    alignment: opts.align ?? AlignmentType.JUSTIFIED,
    keepNext: opts.keepNext,
  });
}

const LINE = { style: BorderStyle.SINGLE, size: 4, color: "000000" } as const;
const BORDERS = { top: LINE, bottom: LINE, left: LINE, right: LINE, insideHorizontal: LINE, insideVertical: LINE };

function cell(text: string, width: number, opts: { bold?: boolean; center?: boolean } = {}): TableCell {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: 40, bottom: 40, left: 80, right: 80 },
    children: [
      new Paragraph({
        children: [run(text, { bold: opts.bold })],
        alignment: opts.center ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { ...SINGLE },
      }),
    ],
  });
}

/** The scored table: S/N | Statement | one column per scale point. Rows never split; the header repeats. */
function likertTable(s: QuestionnaireSection): Table {
  const labels = s.scale?.labels ?? [];
  const scores = s.scale?.scores ?? [];
  const sn = 700;
  const point = labels.length >= 5 ? 1000 : 1150;
  const statement = TEXT_WIDTH - sn - point * labels.length;
  const header = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: [
      cell("S/N", sn, { bold: true, center: true }),
      cell(s.kind === "LIKERT" && /practice|often|frequen/i.test(labels.join(" ")) ? "Practice" : "Statement", statement, { bold: true }),
      ...labels.map((l, i) => cell(`${l} (${scores[i] ?? ""})`, point, { bold: true, center: true })),
    ],
  });
  const rows = s.items.map(
    (it, i) =>
      new TableRow({
        cantSplit: true,
        children: [cell(`${i + 1}.`, sn, { center: true }), cell(it.text, statement), ...labels.map(() => cell("", point))],
      }),
  );
  return new Table({
    width: { size: TEXT_WIDTH, type: WidthType.DXA },
    columnWidths: [sn, statement, ...labels.map(() => point)],
    borders: BORDERS,
    rows: [header, ...rows],
  });
}

function choiceBlock(s: QuestionnaireSection, startAt: number, para: Para): Paragraph[] {
  const out: Paragraph[] = [];
  s.items.forEach((it, i) => {
    out.push(para(`${startAt + i}.  ${it.text}`, { keepNext: true, after: 0, align: AlignmentType.LEFT }));
    out.push(para(it.options.map((o) => `${o} ${BOX}`).join("     "), { align: AlignmentType.LEFT }));
  });
  return out;
}

function openBlock(s: QuestionnaireSection, para: Para): Paragraph[] {
  const out: Paragraph[] = [];
  s.items.forEach((it, i) => {
    out.push(para(`${i + 1}.  ${it.text}`, { keepNext: true, after: 0, align: AlignmentType.LEFT }));
    out.push(para("....................................................................................................................................", { after: 0, align: AlignmentType.LEFT }));
    out.push(para("....................................................................................................................................", { align: AlignmentType.LEFT }));
  });
  return out;
}

export interface AnnexureBlocks {
  consent: Paragraph[];
  questionnaire: (Paragraph | Table)[];
}

/** The two annexures' bodies, without their headings (the caller styles those). `report`: spaced as the report is. */
export function questionnaireAnnexureBlocks(content: QuestionnaireContent, opts: { report?: boolean } = {}): AnnexureBlocks {
  const para: Para = opts.report ? reportPara : printedPara;
  const c = content.consent;
  const consent: Paragraph[] = [
    ...c.address.map((line, i) => para(line, { align: AlignmentType.LEFT, after: i === c.address.length - 1 ? 240 : 0 })),
    para(c.salutation, { align: AlignmentType.LEFT }),
    ...c.body.map((p) => para(p)),
    para(c.signOff, { align: AlignmentType.LEFT, before: 120, after: 0 }),
    para(c.signatory, { align: AlignmentType.LEFT, after: 360 }),
    para(c.consentHeading, { bold: true, align: AlignmentType.LEFT }),
    para(c.consentText),
    para("Signature: ............................................        Date: ...................................", { align: AlignmentType.LEFT, before: 240 }),
  ];

  const questionnaire: (Paragraph | Table)[] = [para(content.title.toUpperCase(), { bold: true, align: AlignmentType.CENTER })];
  if (content.note) questionnaire.push(para([run("Note: ", { bold: true }), run(content.note.replace(/^note:\s*/i, ""))]));
  questionnaire.push(para([run("INSTRUCTION: ", { bold: true }), run(content.instruction.replace(/^instruction:\s*/i, ""))]));
  for (const s of content.sections) {
    questionnaire.push(para(`SECTION ${s.letter}: ${s.title.toUpperCase()}`, { bold: true, align: AlignmentType.LEFT, before: 240, keepNext: true }));
    if (s.instruction) questionnaire.push(para([run("Instruction: ", { italic: true }), run(s.instruction, { italic: true })], { keepNext: true }));
    if (s.kind === "CHOICE") questionnaire.push(...choiceBlock(s, 1, para));
    else if (s.kind === "LIKERT") questionnaire.push(likertTable(s), ...(opts.report ? [] : [para("", { after: 0 })]));
    else questionnaire.push(...openBlock(s, para));
  }
  questionnaire.push(para(content.closing, { bold: true, align: AlignmentType.CENTER, before: 360 }));
  return { consent, questionnaire };
}

export function buildQuestionnaireDocument(content: QuestionnaireContent, opts: { author?: string } = {}): Document {
  const blocks = questionnaireAnnexureBlocks(content);
  const heading = (text: string) => printedPara(text, { bold: true, align: AlignmentType.CENTER, after: 240 });
  return new Document({
    creator: opts.author ?? content.consent.signatory,
    title: content.title,
    styles: { default: { document: { run: { font: FONT, size: SIZE } } } },
    sections: [
      {
        properties: { page: { size: PAGE.size, margin: PAGE.margin } },
        children: [
          heading(ANNEXURE_TITLES.consent),
          ...blocks.consent,
          new Paragraph({ children: [new PageBreak()] }),
          heading(ANNEXURE_TITLES.questionnaire),
          ...blocks.questionnaire,
        ],
      },
    ],
  });
}

export async function buildQuestionnaireDocx(content: QuestionnaireContent, opts: { author?: string } = {}): Promise<Buffer> {
  return finalizeDocx(await Packer.toBuffer(buildQuestionnaireDocument(content, opts)));
}

/** "Questionnaire - <topic>.docx", safe for a download header. */
export function questionnaireFileName(topic: string, version: number): string {
  const short = topic.replace(/[^\w\s-]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
  return `Questionnaire v${version} - ${short || "study"}.docx`;
}
