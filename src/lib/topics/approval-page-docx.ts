/**
 * The topic approval page a student takes to their supervisor: their details,
 * the proposed topic, one aim, the objectives and one research question per
 * objective. Times New Roman 12, 1-inch margins, justified, no EduCraft name
 * anywhere (a student may not want us in front of their supervisor). Built on
 * demand from what is stored; nothing is kept as a file.
 */

import { AlignmentType, Document, LineRuleType, Packer, Paragraph, TextRun } from "docx";

export interface ApprovalPageInput {
  studentName: string;
  matricNumber: string | null;
  department: string;
  university: string | null;
  title: string;
  aim: string;
  objectives: string[];
  questions: string[];
}

const FONT = "Times New Roman";
const SIZE = 24; // half-points: 12pt
const LINE = 360; // 1.5 lines, so the whole page fits on one sheet

function run(text: string, opts: { bold?: boolean } = {}): TextRun {
  return new TextRun({ text, font: FONT, size: SIZE, bold: opts.bold });
}

function para(children: TextRun[], opts: { center?: boolean; after?: number; indentHanging?: boolean } = {}): Paragraph {
  return new Paragraph({
    children,
    alignment: opts.center ? AlignmentType.CENTER : AlignmentType.JUSTIFIED,
    spacing: { line: LINE, lineRule: LineRuleType.AUTO, before: 0, after: opts.after ?? 0 },
    indent: opts.indentHanging ? { left: 360, hanging: 360 } : undefined,
  });
}

function heading(text: string): Paragraph {
  return new Paragraph({
    children: [run(text, { bold: true })],
    alignment: AlignmentType.LEFT,
    spacing: { line: LINE, lineRule: LineRuleType.AUTO, before: 160, after: 0 },
  });
}

/** Lower-cases the first letter after "To" so the list reads on from "The specific objectives are to:". */
function asListItem(objective: string): string {
  const rest = objective.replace(/^to\s+/i, "");
  return rest.charAt(0).toLowerCase() + rest.slice(1);
}

export function buildApprovalPageDocument(input: ApprovalPageInput): Document {
  const details: Paragraph[] = [
    para([run("Name: ", { bold: true }), run(input.studentName)]),
    input.matricNumber ? para([run("Matriculation number: ", { bold: true }), run(input.matricNumber)]) : null,
    para([run("Department: ", { bold: true }), run(input.department)]),
    input.university ? para([run("Institution: ", { bold: true }), run(input.university)]) : null,
  ].filter((p): p is Paragraph => p !== null);

  const children: Paragraph[] = [
    para([run("PROJECT TOPIC FOR APPROVAL", { bold: true })], { center: true, after: 200 }),
    ...details,
    heading("PROPOSED TOPIC"),
    para([run(input.title.toUpperCase(), { bold: true })]),
    heading("AIM OF THE STUDY"),
    para([run(input.aim)]),
    heading("OBJECTIVES OF THE STUDY"),
    para([run("The specific objectives of this study are to:")]),
    ...input.objectives.map((o, i) => para([run(`${i + 1}. ${asListItem(o)}`)], { indentHanging: true })),
  ];
  if (input.questions.length > 0) {
    children.push(heading("RESEARCH QUESTIONS"));
    children.push(...input.questions.map((q, i) => para([run(`${i + 1}. ${q}`)], { indentHanging: true })));
  }

  return new Document({
    creator: input.studentName,
    title: input.title,
    styles: { default: { document: { run: { font: FONT, size: SIZE } } } },
    sections: [
      {
        properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
        children,
      },
    ],
  });
}

export async function buildApprovalPageDocx(input: ApprovalPageInput): Promise<Buffer> {
  return Packer.toBuffer(buildApprovalPageDocument(input));
}

/**
 * The page as plain lines the report pipeline already reads word for word:
 * an "Aim:" line and a run of "To …" objectives (extractClientStatedAim /
 * extractClientStatedObjectives), so Chapter One states what the supervisor approved.
 */
export function approvalPageAsBrief(input: { title: string; aim: string; objectives: string[]; questions: string[] }): string {
  return [
    `Topic approved by the supervisor: ${input.title}`,
    "",
    `Aim: ${input.aim}`,
    "",
    "Objectives:",
    ...input.objectives.map((o, i) => `${i + 1}. ${o}`),
    "",
    input.questions.length ? "Research questions:" : "",
    ...input.questions.map((q, i) => `RQ${i + 1}: ${q}`),
  ]
    .filter((l, i, all) => !(l === "" && all[i - 1] === ""))
    .join("\n")
    .trim();
}
