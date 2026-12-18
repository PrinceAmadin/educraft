/**
 * npm run pdf:backfill — the PDF copies of documents approved before the format picker (18 Dec 2026).
 * Dry run by default: lists every released version's client-facing file (the formatted copy when there
 * is one) that is Word or PowerPoint and has no PDF yet. `-- --apply` converts them one at a time
 * through the converter (PDF_CONVERTER_URL); idempotent, since the cache is keyed by content.
 * Downloads convert on demand anyway: this only makes the first PDF download of old documents instant.
 */
import { db } from "../src/lib/db";
import { canMakePdf } from "../src/lib/documents/download-formats";
import { preparePdfForFile } from "../src/lib/files/pdf-copies";
import { pdfConverterConfigured } from "../src/lib/files/pdf-converter";

async function main() {
  const apply = process.argv.includes("--apply");
  const versions = await db.deliverableVersion.findMany({
    where: { releaseNo: { not: null }, deliverable: { archivedAt: null } },
    select: {
      fileId: true,
      formattedFileId: true,
      file: { select: { fileName: true, deletedAt: true, storage: true, project: { select: { projectId: true } } } },
      formattedFile: { select: { id: true, fileName: true, deletedAt: true } },
      deliverable: { select: { title: true } },
    },
  });
  const made = new Set((await db.documentPdf.findMany({ where: { sourceFileId: { not: null } }, select: { sourceFileId: true } })).map((p) => p.sourceFileId));
  const todo: { id: string; label: string }[] = [];
  for (const v of versions) {
    const formatted = v.formattedFile && !v.formattedFile.deletedAt ? v.formattedFile : null;
    const id = formatted ? formatted.id : v.fileId;
    const name = formatted ? formatted.fileName : v.file.fileName;
    if (!formatted && (v.file.deletedAt || v.file.storage !== "PRIVATE_BLOB")) continue;
    if (!canMakePdf(name) || made.has(id)) continue;
    todo.push({ id, label: `${v.file.project.projectId} · ${v.deliverable.title} · ${name}` });
  }
  console.log(`${todo.length} approved document(s) without a PDF copy.`);
  for (const t of todo) console.log(`  ${t.label}`);
  if (!apply) {
    console.log("Dry run. Add -- --apply to make them.");
    return;
  }
  if (!pdfConverterConfigured()) {
    console.error("PDF_CONVERTER_URL is not set: nothing converted.");
    process.exit(1);
  }
  const counts: Record<string, number> = {};
  for (const t of todo) {
    const r = await preparePdfForFile(t.id);
    counts[r] = (counts[r] ?? 0) + 1;
    console.log(`  ${r.padEnd(7)} ${t.label}`);
  }
  console.log(counts);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
