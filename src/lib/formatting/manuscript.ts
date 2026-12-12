/**
 * The client's own document on a per-page order (`rules.ts`): the one intake
 * attachment filed as "manuscript". The server always counts it itself, at
 * every step that prices the order, and never takes the form's number.
 */

import { attachmentSchema, type IntakeAttachment } from "@/lib/validations/intake";
import { countDocx, type DocxCount } from "./page-count";

const MAX_MANUSCRIPT_BYTES = 25 * 1024 * 1024;

export const MANUSCRIPT_MISSING = "Upload your project as a Word file (.docx) so we can count its pages.";

export function manuscriptOf(attachments: readonly IntakeAttachment[] | null | undefined): IntakeAttachment | null {
  return (attachments ?? []).find((a) => a.category === "manuscript") ?? null;
}

/** Fetch one of OUR intake uploads (never another address). Never throws. */
export async function fetchManuscript(url: string): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; error: string }> {
  // The intake's own rule: https, our Blob store only (re-checked here, on the server, where the store is known).
  const link = attachmentSchema.shape.url.safeParse(url);
  if (!link.success || !new URL(url).pathname.startsWith("/intake/")) {
    return { ok: false, error: "That file link is not one of ours. Please upload the file again." };
  }
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: "no-store" });
    if (!res.ok) return { ok: false, error: "We could not open your file. Please upload it again." };
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_MANUSCRIPT_BYTES) return { ok: false, error: "The file is over 25 MB." };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > MAX_MANUSCRIPT_BYTES) return { ok: false, error: "The file is over 25 MB." };
    return { ok: true, bytes };
  } catch {
    return { ok: false, error: "We could not open your file. Please try again in a moment." };
  }
}

/** Fetch one of our intake uploads and count it. Never throws. */
export async function countManuscriptUrl(url: string): Promise<DocxCount> {
  const got = await fetchManuscript(url);
  return got.ok ? countDocx(got.bytes) : got;
}

/** The count for an order's attachments: the manuscript's, or why there is none. */
export async function countOrderManuscript(attachments: readonly IntakeAttachment[] | null | undefined): Promise<DocxCount> {
  const file = manuscriptOf(attachments);
  if (!file) return { ok: false, error: MANUSCRIPT_MISSING };
  return countManuscriptUrl(file.url);
}
