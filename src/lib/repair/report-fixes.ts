import { db } from "@/lib/db";
import { chapterTextHash } from "@/lib/quality/chapter-hash";

/**
 * The complete report's in-place fixes (18 Dec 2026). A fix to a full report is kept as a corrected copy of
 * the chapter, tied to the exact text it was made from: the report uses it only while that chapter's text is
 * unchanged, so a chapter approved again or written again drops it on its own. The approved chapter files
 * are never altered. One Setting per project.
 */
export const reportFixKey = (projectDbId: string) => `report_fix:${projectDbId}`;

export interface ReportFix {
  baseHash: string;
  text: string;
  at: string;
}

export async function readReportFixes(projectDbId: string): Promise<Record<string, ReportFix>> {
  const row = await db.setting.findUnique({ where: { key: reportFixKey(projectDbId) }, select: { value: true } }).catch(() => null);
  try {
    return row?.value ? (JSON.parse(row.value) as Record<string, ReportFix>) : {};
  } catch {
    return {};
  }
}

export async function writeReportFix(projectDbId: string, chapter: number, baseText: string, text: string): Promise<void> {
  const all = await readReportFixes(projectDbId);
  all[String(chapter)] = { baseHash: chapterTextHash(baseText), text, at: new Date().toISOString() };
  const value = JSON.stringify(all);
  await db.setting.upsert({ where: { key: reportFixKey(projectDbId) }, create: { key: reportFixKey(projectDbId), value }, update: { value } });
}

/** The corrected text for each chapter whose source text is still the one the fix was made from. */
export function applyReportFixes<T extends { number: number; text: string }>(chapters: T[], fixes: Record<string, ReportFix>): { chapters: T[]; applied: number[] } {
  const applied: number[] = [];
  const out = chapters.map((c) => {
    const fix = fixes[String(c.number)];
    if (!fix || fix.baseHash !== chapterTextHash(c.text)) return c;
    applied.push(c.number);
    return { ...c, text: fix.text };
  });
  return { chapters: out, applied };
}
