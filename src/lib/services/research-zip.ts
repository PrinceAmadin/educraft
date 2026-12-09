/**
 * Every free PDF of a project's research in one zip (9 Dec 2026, founder: "a
 * supervisor or client can just download all papers at once in a click").
 * One builder for the four doors: the supervisor's link, the client's
 * Documents tab, the worker's research panel and the staff Documents tab. Each
 * route checks who may see the papers, then hands the KEPT references here.
 *
 * The zip holds the PDFs (stored, not compressed: a PDF barely shrinks and
 * compressing only costs time) plus the reference list as a Word file. Papers
 * are read a few at a time; if the request budget runs short, the zip is sent
 * with what it has and a note naming the papers left out, rather than failing
 * outright, so a slow store never costs the person the whole download.
 */
import JSZip from "jszip";
import { downloadName } from "@/lib/files/policy";
import { requestBudgetMs } from "@/lib/host";
import { buildReferencesDocx, type DocReference, type ReferencingStyle } from "@/lib/research-references-doc";
import { hasPdf, readReferencePdf, type ReferencePdfFields } from "@/lib/services/research-files";

export type ZipReference = DocReference & ReferencePdfFields;

const PARALLEL = 4;

/** The PDF's name inside the zip: "Okafor 2021 Title words.pdf", unique within the zip. */
function paperName(ref: ZipReference, taken: Set<string>): string {
  const firstAuthor = (ref.authors ?? "").split(";")[0]?.split(",")[0]?.trim() ?? "";
  const title = (ref.title ?? ref.proposedTitle).trim().split(/\s+/).slice(0, 10).join(" ");
  const base = downloadName([firstAuthor, ref.year ? String(ref.year) : "", title], "");
  let name = `${base}.pdf`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).pdf`;
  taken.add(name.toLowerCase());
  return name;
}

/** How many of these references the zip would carry a PDF for. */
export function zipPaperCount(refs: ReferencePdfFields[]): number {
  return refs.filter(hasPdf).length;
}

export async function buildPapersZip(input: {
  projectCode: string;
  references: ZipReference[];
  style: ReferencingStyle | null;
}): Promise<{ zip: Buffer; filename: string; papers: number; missing: number } | null> {
  const started = Date.now();
  // Leave room to zip and send what was read.
  const deadline = started + Math.max(10_000, requestBudgetMs() - 12_000);
  const withPdf = input.references.filter(hasPdf);
  if (withPdf.length === 0) return null;

  const taken = new Set<string>();
  const named = withPdf.map((ref) => ({ ref, name: paperName(ref, taken) }));
  const read: { name: string; bytes: Uint8Array }[] = [];
  const missing: string[] = [];

  let next = 0;
  async function worker() {
    while (next < named.length) {
      const item = named[next++];
      if (Date.now() > deadline) {
        missing.push(item.name);
        continue;
      }
      try {
        const file = await readReferencePdf(item.ref);
        if (!file) {
          missing.push(item.name);
          continue;
        }
        read.push({ name: item.name, bytes: new Uint8Array(await new Response(file.stream).arrayBuffer()) });
      } catch (error) {
        console.error("[research zip] could not read", item.name, error);
        missing.push(item.name);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, named.length) }, worker));
  if (read.length === 0) return null;

  const zip = new JSZip();
  const folder = zip.folder(`${input.projectCode} Research papers`) ?? zip;
  read.sort((a, b) => a.name.localeCompare(b.name)).forEach((f) => folder.file(f.name, f.bytes, { binary: true }));
  try {
    folder.file(`${input.projectCode} References.docx`, await buildReferencesDocx(input.references, input.style));
  } catch (error) {
    // The papers are what was asked for: never lose them over the list.
    console.error("[research zip] reference list failed", error);
  }
  if (missing.length > 0) {
    folder.file(
      "Papers not included.txt",
      [
        `${missing.length} of the papers could not be added to this zip. Download them one at a time from the same page:`,
        "",
        ...missing.sort().map((m) => `- ${m.replace(/\.pdf$/, "")}`),
        "",
      ].join("\r\n")
    );
  }

  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
  return {
    zip: buffer,
    filename: `${input.projectCode} Research papers.zip`,
    papers: read.length,
    missing: missing.length,
  };
}

/** The zip as a download response. */
export function zipResponse(built: { zip: Buffer; filename: string }, contentDisposition: (name: string) => string): Response {
  return new Response(new Uint8Array(built.zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(built.zip.length),
      "Content-Disposition": contentDisposition(built.filename),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
