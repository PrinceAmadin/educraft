/**
 * The research job's note (ResearchJob.errorMessage) is shown to workers and
 * staff. Curation's housekeeping ("Curation demoted N reference(s)…", "N
 * further flag(s) held back…") describes papers already taken out of the
 * list, so it only made a strong set look weak (founder, 10 Dec 2026). It is
 * no longer written, and jobs that stored it before then have it stripped
 * here. Coverage gaps stay: they are something someone may act on.
 *
 * Pure, so the worker panel (client) and the services can both use it.
 */
const HOUSEKEEPING = [
  /Curation demoted \d+ reference\(s\) as redundant or weakly related\.\s*/g,
  /\d+ further flag\(s\) held back to keep the set at the \d+-reference floor\.\s*/g,
];

export function visibleResearchNote(note: string | null | undefined): string | null {
  if (!note) return null;
  let text = note;
  for (const pattern of HOUSEKEEPING) text = text.replace(pattern, "");
  text = text.trim();
  return text.length > 0 ? text : null;
}
