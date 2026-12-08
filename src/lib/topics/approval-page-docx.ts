/**
 * The topic approval page a student takes to their supervisor: their details,
 * the proposed topic, one aim, the objectives and one research question per
 * objective. Times New Roman 12, 1-inch margins, justified, no EduCraft name
 * anywhere (a student may not want us in front of their supervisor). Built on
 * demand from what is stored; nothing is kept as a file.
 *
 * An ENT package's page (8 Dec 2026) is the business idea for the lecturer:
 * the business, what it sells, to whom, where, and why it fits. No aim or
 * objectives: an ENT report is written on a business, not a research question.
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
  /** Set for an ENT business-idea page; the aim and objectives are then unused. */
  business?: ApprovalBusiness | null;
}

export interface ApprovalBusiness {
  name: string;
  sells: string;
  customers: string;
  place: string;
  why: string;
}

/** Every heading on the business-idea page, in order. */
export const BUSINESS_PAGE_TEXT = {
  heading: "BUSINESS IDEA FOR APPROVAL",
  name: "PROPOSED BUSINESS",
  sells: "WHAT THE BUSINESS SELLS",
  customers: "WHO THE CUSTOMERS ARE",
  place: "WHERE IT WILL OPERATE",
  why: "WHY THIS BUSINESS",
} as const;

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

  if (input.business) {
    const b = input.business;
    const section = (title: string, text: string) => (text.trim() ? [heading(title), para([run(text.trim())])] : []);
    const body: Paragraph[] = [
      para([run(BUSINESS_PAGE_TEXT.heading, { bold: true })], { center: true, after: 200 }),
      ...details,
      heading(BUSINESS_PAGE_TEXT.name),
      para([run(b.name.toUpperCase(), { bold: true })]),
      ...section(BUSINESS_PAGE_TEXT.sells, b.sells),
      ...section(BUSINESS_PAGE_TEXT.customers, b.customers),
      ...section(BUSINESS_PAGE_TEXT.place, b.place),
      ...section(BUSINESS_PAGE_TEXT.why, b.why),
    ];
    return pageDocument(input, body);
  }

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
  return pageDocument(input, children);
}

function pageDocument(input: ApprovalPageInput, children: Paragraph[]): Document {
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
export function approvalPageAsBrief(input: {
  title: string;
  aim: string;
  objectives: string[];
  questions: string[];
  business?: ApprovalBusiness | null;
}): string {
  if (input.business) return businessAsBrief(input.business);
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

/**
 * The ENT form's own keys (src/lib/intake-fields.ts) filled from an approved
 * idea, so "Start my report" carries it into the order. Pure, for `check:topics`.
 */
export function businessFieldsFrom(b: ApprovalBusiness): Record<string, string> {
  const end = (s: string) => (s && !/[.!?]$/.test(s) ? `${s}.` : s);
  return {
    businessName: b.name,
    businessIdea: [end(b.sells), end(b.why)].filter(Boolean).join(" "),
    businessOffer: [end(b.sells), end(b.customers)].filter(Boolean).join(" "),
    businessCity: b.place,
  };
}

/** An approved business idea as brief lines, for the ENT report's writer and specialist. */
export function businessAsBrief(b: ApprovalBusiness): string {
  return [
    `Business idea approved by the lecturer: ${b.name}`,
    b.sells ? `What it sells: ${b.sells}` : "",
    b.customers ? `Customers: ${b.customers}` : "",
    b.place ? `Where it operates: ${b.place}` : "",
    b.why ? `Why this business: ${b.why}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
