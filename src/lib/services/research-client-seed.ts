/**
 * Step 3 of "understand the client's material" (2 Dec 2026): the works the
 * client's own chapters cite become the first references of the project's
 * research, before any search, so later chapters build on the sources the
 * client already used instead of a fresh set.
 *
 * Each WORK the confirmed material cites is matched in OpenAlex (by its DOI,
 * else by title through workMatches, which accepts only the same work). A
 * match is kept with its real record (clientVerified); a work OpenAlex does not
 * hold (most books, Nigerian law reports) is kept as the client gave it and
 * flagged for the specialist (founder: never swapped for another). Both are
 * KEPT, CORE and pinned: the relevance check, the trim to the ceiling and the
 * curation pass never touch a fromClient row. Cases, statutes and treaties are
 * not references (cases go to the approved sources, see source-stage.ts).
 */

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { lookupWorkByDoi, searchWorksByTitle, type OpenAlexWork } from "@/lib/openalex";
import { workMatches, type ParsedCitation } from "@/lib/client-material/rules";
import { parsedClientCitations } from "@/lib/services/client-material";

const CONCURRENCY = 5;
const MAX_SEEDED = 150;

async function findWork(c: ParsedCitation): Promise<OpenAlexWork | null> {
  if (c.doi) {
    const byDoi = await lookupWorkByDoi(c.doi);
    if (byDoi) return byDoi;
  }
  if (!c.title) return null;
  const candidates = await searchWorksByTitle(c.title);
  return candidates.find((w) => workMatches(c, w)) ?? null;
}

/** "Achebe; Falola" → "Achebe; Falola" (the reference list's author field, surnames as the client gave them). */
function authorsOf(c: ParsedCitation): string {
  return c.authors.replace(/\s*;\s*/g, "; ").trim();
}

/**
 * Seeds the job once (ResearchJob.clientSeededAt). Returns how many rows were
 * added. With nothing confirmed or nothing cited, it only stamps the job.
 */
export async function seedClientReferences(job: { id: string; projectId: string; clientSeededAt: Date | null }, opts: { again?: boolean } = {}): Promise<{ added: number; verified: number }> {
  if (job.clientSeededAt && !opts.again) return { added: 0, verified: 0 };
  const works = (await parsedClientCitations(job.projectId)).filter((c) => c.kind === "WORK" && (c.title || c.doi)).slice(0, MAX_SEEDED);

  const found: (OpenAlexWork | null)[] = [];
  for (let i = 0; i < works.length; i += CONCURRENCY) {
    found.push(...(await Promise.all(works.slice(i, i + CONCURRENCY).map((c) => findWork(c).catch(() => null)))));
  }

  const existing = await db.reference.findMany({ where: { researchJobId: job.id }, select: { doi: true, title: true } });
  const seenDoi = new Set(existing.map((r) => r.doi?.toLowerCase()).filter(Boolean) as string[]);
  const seenTitle = new Set(existing.map((r) => (r.title ?? "").toLowerCase()).filter(Boolean));
  const rows: Prisma.ReferenceCreateManyInput[] = [];
  let verified = 0;
  works.forEach((c, i) => {
    const w = found[i];
    const title = (w?.title ?? c.title ?? c.text).slice(0, 500);
    if ((w && seenDoi.has(w.doi)) || seenTitle.has(title.toLowerCase())) return;
    if (w) seenDoi.add(w.doi);
    seenTitle.add(title.toLowerCase());
    if (w) verified++;
    rows.push({
      researchJobId: job.id,
      projectId: job.projectId,
      proposedTitle: title,
      proposedYear: w?.year ?? c.year,
      doi: w?.doi ?? null,
      title,
      authors: w?.authors ?? (authorsOf(c) || null),
      year: w?.year ?? c.year,
      journal: w?.journal ?? null,
      abstract: w?.abstract ?? null,
      citedByCount: w?.citedByCount ?? null,
      access: "PAYWALLED",
      status: "KEPT",
      classification: "CORE",
      classificationReason: w ? "Cited in the client's own chapter (matched in OpenAlex)." : "Cited in the client's own chapter; not found in OpenAlex, kept as the client gave it.",
      fromClient: true,
      clientCitation: c.text,
      clientVerified: Boolean(w),
    });
  });

  await db.$transaction([
    ...(rows.length ? [db.reference.createMany({ data: rows })] : []),
    db.researchJob.update({ where: { id: job.id }, data: { clientSeededAt: new Date() } }),
  ]);
  if (rows.length) console.log(`[research] ${job.projectId}: seeded ${rows.length} of the client's works (${verified} matched in OpenAlex)`);
  return { added: rows.length, verified };
}

/**
 * After the founder or the COO confirms the client's material: a research job
 * that already exists (started before the confirmation, or finished) gets the
 * client's works too. Rows already there are skipped, so this is safe to run
 * on every confirmation. Never throws.
 */
export async function seedExistingJob(projectDbId: string): Promise<void> {
  try {
    const job = await db.researchJob.findUnique({ where: { projectId: projectDbId }, select: { id: true, projectId: true, clientSeededAt: true } });
    if (job) await seedClientReferences(job, { again: true });
  } catch (error) {
    console.error("[research] the client's works could not be added to the existing research", projectDbId, error);
  }
}
