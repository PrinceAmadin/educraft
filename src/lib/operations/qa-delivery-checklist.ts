/**
 * The Layer 4 delivery checklist from the EduCraft Quality Standard: the
 * sixteen things a human reviewer confirms before a report is approved, and
 * the shorter list for work that is not a report (a paper has no matric number
 * or table of contents, 15 Dec 2026). `deliveryItemsFor` picks the list.
 * Fixed in code on purpose — it is a quality standard, not a preference, so
 * a change to the standard is a code change, never a setting.
 */

export type DeliveryCheckId =
  | "d1" | "d2" | "d3" | "d4" | "d5"
  | "d6" | "d7" | "d8" | "d9" | "d10" | "d11" | "d12"
  | "d13" | "d14" | "d15" | "d16"
  | "p1" | "p2" | "p3" | "p4" | "b1" | "b2" | "s1" | "s2" | "s3" | "f1";

export type DeliveryCheckGroup = "Document navigation" | "Client information" | "Content" | "File quality";

export interface DeliveryCheckItem {
  id: DeliveryCheckId;
  code: string;
  label: string;
  group: DeliveryCheckGroup;
}

/** The standard's sixteen, for every report. */
export const DELIVERY_CHECKLIST: readonly DeliveryCheckItem[] = [
  { id: "d1", code: "D1", group: "Document navigation", label: "Table of contents page numbers are correct (update fields, verify)" },
  { id: "d2", code: "D2", group: "Document navigation", label: "List of figures entries match actual figures with correct page numbers" },
  { id: "d3", code: "D3", group: "Document navigation", label: "List of tables entries match actual tables with correct page numbers" },
  { id: "d4", code: "D4", group: "Document navigation", label: "List of appendices entries match actual appendices" },
  { id: "d5", code: "D5", group: "Document navigation", label: "Page numbering correct throughout (Roman prelims, Arabic body, no gaps)" },
  { id: "d6", code: "D6", group: "Client information", label: "Client's name spelled correctly everywhere (title page, certification, declaration)" },
  { id: "d7", code: "D7", group: "Client information", label: "Matric number correct on all pages" },
  { id: "d8", code: "D8", group: "Client information", label: "Supervisor's name spelled correctly" },
  { id: "d9", code: "D9", group: "Client information", label: "HOD's name spelled correctly" },
  { id: "d10", code: "D10", group: "Client information", label: "Dedication names correct and match the client's instructions" },
  { id: "d11", code: "D11", group: "Client information", label: "Acknowledgment names correct" },
  { id: "d12", code: "D12", group: "Client information", label: "University name and department correct throughout" },
  { id: "d13", code: "D13", group: "File quality", label: "File saved as .docx" },
  { id: "d14", code: "D14", group: "File quality", label: "PDF version also available" },
  { id: "d15", code: "D15", group: "File quality", label: "No tracked changes, comments, or hidden revision marks" },
  { id: "d16", code: "D16", group: "File quality", label: "No placeholder text (\"insert figure here\", \"TODO\", \"[reference needed]\")" },
];

/** What work that is not a report is also checked for. */
const OTHER_CHECKS: readonly DeliveryCheckItem[] = [
  { id: "p1", code: "P1", group: "Client information", label: "Title, authors and affiliations are correct" },
  { id: "p2", code: "P2", group: "Content", label: "The numbers in the paper match the client's report" },
  { id: "p3", code: "P3", group: "Content", label: "Every citation is in the reference list" },
  { id: "p4", code: "P4", group: "Content", label: "Tables and figures are numbered in order and mentioned in the text" },
  { id: "b1", code: "B1", group: "Content", label: "The figures agree with each other and with the client's own capital" },
  { id: "b2", code: "B2", group: "Document navigation", label: "Cover page and page numbers are correct" },
  { id: "s1", code: "S1", group: "File quality", label: "Opens in PowerPoint with nothing cut off or overlapping" },
  { id: "s2", code: "S2", group: "Client information", label: "Name, title, school and department are correct on the slides" },
  { id: "s3", code: "S3", group: "Content", label: "What the slides say matches the client's report" },
  { id: "f1", code: "F1", group: "Content", label: "Every page looked at against the client's own file: nothing lost, moved or cut off" },
];

const ALL_ITEMS: readonly DeliveryCheckItem[] = [...DELIVERY_CHECKLIST, ...OTHER_CHECKS];

/** Every id a saved checklist may hold. */
export const DELIVERY_CHECK_IDS: readonly DeliveryCheckId[] = ALL_ITEMS.map((i) => i.id);

const NAMED: Record<"paper" | "business" | "slides" | "formatting" | "short" | "letter", readonly DeliveryCheckId[]> = {
  paper: ["p1", "p2", "p3", "p4", "d13", "d15", "d16"],
  business: ["b2", "d6", "d7", "d12", "b1", "d13", "d15", "d16"],
  slides: ["s2", "s3", "s1", "d16"],
  formatting: ["d1", "d2", "d3", "d4", "d5", "f1", "d13", "d15"],
  short: ["d6", "d7", "d12", "d13", "d15", "d16"],
  letter: ["d6", "d13", "d15", "d16"],
};

/** The delivery checks this kind of work is held to. Anything not named here is a report: all sixteen. */
export function deliveryItemsFor(service: { serviceCode: string; intakeFormTemplate: string }): readonly DeliveryCheckItem[] {
  const code = service.serviceCode.toUpperCase();
  const template = service.intakeFormTemplate;
  const kind: keyof typeof NAMED | null =
    template === "academic_publication" ? "paper"
    : code === "ENT-PROJ" || template === "academic_ent" ? "business"
    : template === "design_presentation" ? "slides"
    : template === "formatting" || template === "editing" ? "formatting"
    : template === "academic_termpaper" || template === "academic_essay" || template === "academic_casestudy" ? "short"
    : template === "letter" || template === "career_cv" ? "letter"
    : null;
  if (!kind) return DELIVERY_CHECKLIST;
  return NAMED[kind].map((id) => ALL_ITEMS.find((i) => i.id === id)!);
}

export const DELIVERY_CHECK_GROUPS: readonly DeliveryCheckGroup[] = ["Document navigation", "Client information", "Content", "File quality"];

export type DeliveryChecklistState = Record<DeliveryCheckId, boolean>;

/** The saved JSON as a full map (unknown keys dropped, missing keys false). */
export function deliveryChecklistState(raw: unknown): DeliveryChecklistState {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out = {} as DeliveryChecklistState;
  for (const item of ALL_ITEMS) out[item.id] = source[item.id] === true;
  return out;
}

export function deliveryChecksDone(state: DeliveryChecklistState, items: readonly DeliveryCheckItem[]): number {
  return items.filter((i) => state[i.id]).length;
}

export function allDeliveryChecksPassed(state: DeliveryChecklistState, items: readonly DeliveryCheckItem[]): boolean {
  return deliveryChecksDone(state, items) === items.length;
}

export function isDeliveryCheckId(value: string): value is DeliveryCheckId {
  return ALL_ITEMS.some((i) => i.id === value);
}
