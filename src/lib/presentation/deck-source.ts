/**
 * What a defence deck is drawn from.
 *
 *   A chapter report (every final-year, combo, thesis and PhD service): the
 *   chosen run of chapters, read through the same loader as the Word report
 *   (`loadAssemblyInput`, canonical), so an approved upload wins over AI text,
 *   and drawn diagrams and the report's pictures come with it.
 *
 *   Any other report (seminar, IT/SIWES, ENT project, business proposal): the
 *   whole report as one piece, read from the latest Word file of its finished
 *   document, else the client's own uploaded report. Its range is 1 of 1.
 *
 *   A standalone slides order (8 Dec 2026: the client brings their own report):
 *   the same whole-document path, from the .docx uploaded with the order.
 *
 * Server only.
 */

import crypto from "crypto";
import { db } from "@/lib/db";
import { loadAssemblyInput } from "@/lib/assembly/assemble";
import { extractMedia, readChapterDocx, type ImageType } from "@/lib/assembly/read-chapter-docx";
import { supervisorsLine } from "@/lib/supervisors";
import { extensionOf } from "@/lib/files/policy";
import { expectedChapters } from "@/lib/deliverables";
import { isReportTemplate } from "@/lib/generation/generation-state";
import { lookupDepartment, type SectionKey } from "@/lib/generation/department-map";
import type { DegreeLevel } from "@/lib/degree-level";
import { bytesOf, FILE_SELECT, type FileRow } from "@/lib/publication/paper-source";
import { chaptersIn, deckEligible, isStandaloneSlidesOrder, picturesIn, reportKindFor, type DeckRange, type ReportKind } from "./deck-plan";

/** About 250,000 tokens: a whole doctoral thesis fits, and it is read once per plan. */
const MAX_SOURCE_CHARS = 1_000_000;

export const DECK_SOURCE_TEXT = {
  notReport: "Decks are built from reports. This project is not a report.",
  noText: "There is no report text to build the deck from yet. Write the chapters, or upload the finished report as a Word file.",
  tooLong: "The chosen chapters are longer than can be read in one go. Pick fewer chapters.",
  oldWord: "The report is an old Word file (.doc). Ask for a .docx.",
} as const;

export class DeckSourceError extends Error {
  constructor(
    message: string,
    readonly status = 409,
    readonly code = "NO_SOURCE",
  ) {
    super(message);
  }
}

const REPORT_SELECT = {
  id: true,
  projectId: true,
  projectTitle: true,
  matricNumber: true,
  supervisorName: true,
  otherSupervisors: true,
  degreeLevel: true,
  chapterCount: true,
  additionalData: true,
  parentProjectId: true,
  service: { select: { serviceCode: true, intakeFormTemplate: true } },
  client: { select: { fullName: true, department: true, faculty: true, university: { select: { name: true } } } },
} as const;

export interface DeckReportInfo {
  id: string;
  code: string;
  title: string;
  serviceCode: string;
  level: DegreeLevel;
  kind: ReportKind;
  department: string;
  section: SectionKey | null;
  student: string;
  matric: string | null;
  supervisor: string | null;
  university: string | null;
  /** True for a chapter report; false when the deck reads the whole finished document. */
  chapterReport: boolean;
  /** The report's chapters (1 for a whole-document report). */
  chapters: number[];
  /** Which of them can be built on now. */
  written: number[];
}

/** The Word file a whole-document report is read from: its finished document, else the client's upload. */
async function wholeDocumentFile(projectDbId: string): Promise<FileRow | null> {
  const version = await db.deliverableVersion.findFirst({
    where: { deliverable: { projectId: projectDbId, kind: "FINAL", archivedAt: null }, file: { deletedAt: null, fileName: { endsWith: ".docx", mode: "insensitive" } } },
    orderBy: { createdAt: "desc" },
    select: { file: { select: FILE_SELECT } },
  });
  if (version) return version.file;
  return db.projectFile.findFirst({
    where: { projectId: projectDbId, deletedAt: null, category: { in: ["from_client", "department_outline"] }, fileName: { endsWith: ".docx", mode: "insensitive" } },
    orderBy: { createdAt: "desc" },
    select: FILE_SELECT,
  });
}

export async function deckReportInfo(projectDbId: string): Promise<DeckReportInfo> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: REPORT_SELECT });
  const eligible = p && (deckEligible(p.service.serviceCode, p.service.intakeFormTemplate) || isStandaloneSlidesOrder(p.service.serviceCode, p.parentProjectId));
  if (!p || !eligible) throw new DeckSourceError(DECK_SOURCE_TEXT.notReport, 404, "NOT_A_REPORT");
  const chapterReport = isReportTemplate(p.service.intakeFormTemplate);
  let chapters = [1];
  let written: number[] = [];
  if (chapterReport) {
    chapters = expectedChapters({ serviceCode: p.service.serviceCode, additionalData: p.additionalData, chapterCount: p.chapterCount });
    const [runs, uploads] = await Promise.all([
      db.generationCheckpoint.findMany({ where: { projectId: p.id, status: "COMPLETED", chapterNumber: { in: chapters } }, select: { chapterNumber: true } }),
      db.projectDeliverable.findMany({
        where: { projectId: p.id, kind: "CHAPTER", archivedAt: null, chapter: { in: chapters }, versions: { some: { readbackText: { not: null }, submittedByRole: { not: "SYSTEM" } } } },
        select: { chapter: true },
      }),
    ]);
    written = [...new Set([...runs.map((r) => r.chapterNumber), ...uploads.map((u) => u.chapter as number)])].sort((a, b) => a - b);
  } else {
    written = (await wholeDocumentFile(p.id)) ? [1] : [];
  }
  return {
    id: p.id,
    code: p.projectId,
    title: p.projectTitle ?? p.projectId,
    serviceCode: p.service.serviceCode,
    level: p.degreeLevel,
    kind: reportKindFor(p.service.serviceCode),
    department: p.client.department?.trim() || "",
    section: (lookupDepartment(p.client.department)?.section ?? null) as SectionKey | null,
    student: p.client.fullName,
    matric: p.matricNumber?.trim() ? p.matricNumber.trim().toUpperCase() : null,
    supervisor: supervisorsLine(p.supervisorName, p.otherSupervisors),
    university: p.client.university?.name ?? null,
    chapterReport,
    chapters,
    written,
  };
}

export interface DeckSource {
  text: string;
  hash: string;
  pictures: ReturnType<typeof picturesIn>;
}

export interface DeckMediaMap {
  get(key: string): { data: Uint8Array; type: ImageType } | undefined;
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** The text of the chosen chapters as the plan call reads it. */
export async function readDeckSource(info: DeckReportInfo, range: Pick<DeckRange, "from" | "to">): Promise<DeckSource> {
  let text: string;
  if (info.chapterReport) {
    const input = await loadAssemblyInput(info.id, { source: "canonical", only: chaptersIn(range) });
    text = input.chapters
      .slice()
      .sort((a, b) => a.number - b.number)
      .map((c) => `=== CHAPTER ${c.number} ===\n${c.text.trim()}`)
      .join("\n\n");
  } else {
    const file = await wholeDocumentFile(info.id);
    if (!file) throw new DeckSourceError(DECK_SOURCE_TEXT.noText);
    if (extensionOf(file.fileName) === "doc") throw new DeckSourceError(DECK_SOURCE_TEXT.oldWord);
    const bytes = await bytesOf(file).catch(() => null);
    if (!bytes) throw new DeckSourceError(DECK_SOURCE_TEXT.noText);
    const read = await readChapterDocx(bytes, { chapter: 1 });
    text = `=== FILE ${file.id} ===\n${read.markup}`;
  }
  if (!text.trim()) throw new DeckSourceError(DECK_SOURCE_TEXT.noText);
  if (text.length > MAX_SOURCE_CHARS) throw new DeckSourceError(DECK_SOURCE_TEXT.tooLong);
  return { text, hash: sha(text), pictures: picturesIn(text) };
}

/** The pictures a deck shows, read again when the deck is built. */
export async function deckMedia(info: DeckReportInfo, range: Pick<DeckRange, "from" | "to">, sourceText: string, keys: readonly string[]): Promise<Map<string, { data: Uint8Array; type: ImageType }>> {
  const out = new Map<string, { data: Uint8Array; type: ImageType }>();
  if (!keys.length) return out;
  if (info.chapterReport) {
    const input = await loadAssemblyInput(info.id, { source: "canonical", only: chaptersIn(range) });
    for (const k of keys) {
      const m = input.media?.get(k);
      if (m) out.set(k, m);
    }
    return out;
  }
  const fileId = /^=== FILE (\S+) ===/.exec(sourceText)?.[1];
  const file = fileId ? await db.projectFile.findUnique({ where: { id: fileId }, select: FILE_SELECT }) : null;
  const bytes = file ? await bytesOf(file).catch(() => null) : null;
  if (!bytes) return out;
  const read = await readChapterDocx(bytes, { chapter: 1 });
  const types = new Map(read.assets.map((a) => [a.key, a.type]));
  const data = await extractMedia(bytes, keys.filter((k) => types.has(k)));
  for (const [k, d] of data) out.set(k, { data: d, type: types.get(k)! });
  return out;
}
