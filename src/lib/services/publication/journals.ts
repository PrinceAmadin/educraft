/**
 * The journals HQ writes papers for (15 Dec 2026). A person saves the journal's guide for authors
 * from a browser and uploads it; Claude proposes each rule with the guide's own line; the founder or
 * the COO confirms. The rules themselves are pure: src/lib/publication/journal-rules.ts.
 */

import mammoth from "mammoth";
import { Prisma, type JournalProfile } from "@prisma/client";
import { AnthropicError, callClaudeForJson } from "@/lib/anthropic";
import { pdfPages } from "@/lib/data-fetchers/company-report";
import { db } from "@/lib/db";
import {
  GUIDE_TOOL,
  INDEX_STATUSES,
  JOURNAL_TEXT,
  acceptProposals,
  cleanRuleValue,
  guidePrompt,
  mergeProposals,
  missingRules,
  readRules,
  ruleConflicts,
  type IndexStatus,
  type JournalRuleKey,
  type JournalRules,
} from "@/lib/publication/journal-rules";

export { GUIDE_MAX_BYTES } from "@/lib/publication/journal-rules";
/** About 40 pages: a guide for authors is far shorter than this. */
const GUIDE_MAX_CHARS = 120_000;

export class JournalError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export interface JournalView {
  id: string;
  name: string;
  publisher: string | null;
  guideUrl: string | null;
  guideFileName: string | null;
  guideReadAt: string | null;
  rules: JournalRules;
  missing: string[];
  confirmedAt: string | null;
  confirmedBy: string | null;
  indexStatus: IndexStatus;
  indexedOn: string | null;
  note: string | null;
  updatedAt: string;
}

const statusOf = (s: string): IndexStatus => ((INDEX_STATUSES as readonly string[]).includes(s) ? (s as IndexStatus) : "NOT_CHECKED");

export async function listJournals(): Promise<JournalView[]> {
  const rows = await db.journalProfile.findMany({ where: { archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, publisher: true, guideUrl: true, guideFileName: true, guideReadAt: true, rules: true, confirmedById: true, confirmedAt: true, indexStatus: true, indexedOn: true, note: true, updatedAt: true } });
  const people = await db.user.findMany({ where: { id: { in: rows.map((r) => r.confirmedById).filter((x): x is string => Boolean(x)) } }, select: { id: true, displayName: true, email: true } });
  return rows.map((r) => {
    const rules = readRules(r.rules);
    const by = people.find((p) => p.id === r.confirmedById);
    return {
      id: r.id,
      name: r.name,
      publisher: r.publisher,
      guideUrl: r.guideUrl,
      guideFileName: r.guideFileName,
      guideReadAt: r.guideReadAt?.toISOString() ?? null,
      rules,
      missing: missingRules(rules),
      confirmedAt: r.confirmedAt?.toISOString() ?? null,
      confirmedBy: by ? by.displayName || by.email : null,
      indexStatus: statusOf(r.indexStatus),
      indexedOn: r.indexedOn?.toISOString() ?? null,
      note: r.note,
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

async function live(id: string): Promise<JournalProfile> {
  const row = await db.journalProfile.findFirst({ where: { id, archivedAt: null } });
  if (!row) throw new JournalError("That journal is no longer here. Refresh the page.", 404);
  return row;
}

export async function addJournal(input: { name: string; publisher?: string | null; guideUrl?: string | null; actorId: string }): Promise<string> {
  const name = input.name.replace(/\s+/g, " ").trim();
  const same = await db.journalProfile.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true, archivedAt: true } });
  const details = { publisher: input.publisher?.trim() || null, guideUrl: input.guideUrl?.trim() || null };
  if (same && !same.archivedAt) throw new JournalError(`${name} is already on this page.`, 409);
  // Added back after being removed: its rules come back with it.
  if (same) {
    await db.journalProfile.update({ where: { id: same.id }, data: { archivedAt: null } });
    return same.id;
  }
  return (await db.journalProfile.create({ data: { name, ...details, createdById: input.actorId }, select: { id: true } })).id;
}

export async function removeJournal(id: string): Promise<void> {
  await live(id);
  await db.journalProfile.update({ where: { id }, data: { archivedAt: new Date() } });
}

export interface JournalPatch {
  publisher?: string | null;
  guideUrl?: string | null;
  note?: string | null;
  index?: { status: IndexStatus; on: Date | null };
  /** One rule: a null value clears it. A value changed by a person loses the guide's line. */
  rule?: { key: JournalRuleKey; value: unknown; confirmed: boolean };
}

export async function updateJournal(id: string, patch: JournalPatch, actorId: string): Promise<void> {
  const row = await live(id);
  const data: Prisma.JournalProfileUpdateManyMutationInput = {};
  if (patch.publisher !== undefined) data.publisher = patch.publisher?.trim() || null;
  if (patch.guideUrl !== undefined) data.guideUrl = patch.guideUrl?.trim() || null;
  if (patch.note !== undefined) data.note = patch.note?.trim() || null;
  if (patch.index) {
    if (patch.index.status !== "NOT_CHECKED" && !patch.index.on) throw new JournalError("Give the date you looked it up on the Scopus Sources page.");
    if (patch.index.on && patch.index.on.getTime() > Date.now() + 86_400_000) throw new JournalError("That date is in the future.");
    data.indexStatus = patch.index.status;
    data.indexedOn = patch.index.status === "NOT_CHECKED" ? null : patch.index.on;
  }
  if (patch.rule) {
    const rules = readRules(row.rules);
    const { key, confirmed } = patch.rule;
    if (patch.rule.value === null) delete rules[key];
    else {
      const value = cleanRuleValue(key, patch.rule.value);
      if (value === null) throw new JournalError("That value does not fit this rule. Use a whole number for a limit.");
      const same = JSON.stringify(rules[key]?.value) === JSON.stringify(value);
      rules[key] = { value, quote: same ? (rules[key]?.quote ?? null) : null, confirmed };
    }
    const conflicts = ruleConflicts(rules);
    if (conflicts.length) throw new JournalError(conflicts[0]);
    data.rules = rules as unknown as Prisma.InputJsonValue;
    data.confirmedById = actorId;
    data.confirmedAt = new Date();
  }
  // Two people confirming rules at once must not undo each other: the row read is the row written.
  const saved = await db.journalProfile.updateMany({ where: { id, updatedAt: row.updatedAt }, data });
  if (saved.count !== 1) throw new JournalError("Someone else has just changed this journal. Refresh and try again.", 409);
}

async function guideText(fileName: string, bytes: Uint8Array): Promise<string> {
  const ext = fileName.split(".").pop()?.toLowerCase();
  try {
    if (ext === "pdf") return (await pdfPages(bytes)).join("\n");
    if (ext === "docx") return (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    if (ext === "txt") return new TextDecoder().decode(bytes);
  } catch {
    throw new JournalError("This file could not be opened. Save the guide again and upload it.");
  }
  throw new JournalError("Upload the guide as a PDF, Word (.docx) or text file.");
}

/** Reads an uploaded guide and proposes its rules. Nothing it proposes is used until a person confirms it. */
export async function readGuide(id: string, file: { name: string; bytes: Uint8Array }): Promise<{ message: string; found: number }> {
  await live(id);
  const text = (await guideText(file.name, file.bytes)).replace(/\u0000/g, "").trim();
  if (text.replace(/\s/g, "").length < 400) throw new JournalError(JOURNAL_TEXT.guideEmpty);
  if (text.length > GUIDE_MAX_CHARS) throw new JournalError("This file is too long to be a guide for authors. Save only the guide's own page.");
  let reply: unknown;
  try {
    reply = await callClaudeForJson<unknown>({
      system: guidePrompt(),
      user: `THE GUIDE FOR AUTHORS (${file.name})\n\n${text}`,
      toolName: GUIDE_TOOL.name,
      toolDescription: GUIDE_TOOL.description,
      inputSchema: GUIDE_TOOL.schema as unknown as Record<string, unknown>,
      maxTokens: 6_000,
      // Inside the host's 60 seconds a request may take.
      timeoutMs: 45_000,
      usage: { subsystem: "publication", step: "journal_guide" },
    });
  } catch (error) {
    if (error instanceof AnthropicError) throw new JournalError(`The guide could not be read just now. ${error.message}`, 502);
    throw error;
  }
  const { rules, dropped } = acceptProposals(reply, text);
  const found = Object.keys(rules).length;
  if (!found) throw new JournalError(JOURNAL_TEXT.guideEmpty);
  // Read again: a rule confirmed while Claude was reading stays confirmed.
  for (let i = 0; i < 3; i++) {
    const row = await live(id);
    const merged = mergeProposals(readRules(row.rules), rules);
    const saved = await db.journalProfile.updateMany({
      where: { id, updatedAt: row.updatedAt },
      data: { guideFileName: file.name.slice(0, 200), guideText: text, guideReadAt: new Date(), rules: merged as unknown as Prisma.InputJsonValue },
    });
    // Rules a paper needs that neither this guide nor an earlier one gave: said now, not found later.
    const unstated = missingRules(Object.fromEntries(Object.entries(merged).map(([k, r]) => [k, { ...r!, confirmed: true }])) as JournalRules);
    if (saved.count === 1) return { message: JOURNAL_TEXT.guideRead(found, dropped) + JOURNAL_TEXT.guideMissing(unstated), found };
  }
  throw new JournalError("Someone else is changing this journal. Try again.", 409);
}
