import crypto from "node:crypto";
import JSZip from "jszip";

/**
 * The cache key of a document's PDF copy (DocumentPdf.sourceHash): a hash of what the document SAYS,
 * not of its bytes. A Word or PowerPoint file is a zip whose entries carry timestamps, and HQ builds
 * some documents on demand (joined chapters, topic page, questionnaire), so the same document comes
 * out with different bytes each time. Here the zip's entries are read and hashed by name and content,
 * in name order, leaving out docProps/core.xml and docProps/app.xml (the created/modified dates and
 * the generator's name). Anything that is not a readable zip is hashed as it is.
 *
 * CONVERTER_VERSION is part of the key: bump it to make every PDF again (a new converter or setting).
 */
export const CONVERTER_VERSION = "gotenberg9-lo-1";

const SKIPPED = new Set(["docprops/core.xml", "docprops/app.xml"]);

export async function documentContentHash(bytes: Uint8Array): Promise<string> {
  const hash = crypto.createHash("sha256");
  hash.update(`${CONVERTER_VERSION}\n`);
  const isZip = bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (isZip) {
    try {
      const zip = await JSZip.loadAsync(bytes);
      const names = Object.keys(zip.files)
        .filter((n) => !zip.files[n].dir && !SKIPPED.has(n.toLowerCase()))
        .sort();
      hash.update("zip\n");
      for (const name of names) {
        const content = await zip.files[name].async("uint8array");
        hash.update(`${name}\n${content.length}\n`);
        hash.update(content);
      }
      return hash.digest("hex");
    } catch {
      // Not a zip after all: hash the bytes below (a fresh hash, so nothing half-written leaks in).
      return crypto.createHash("sha256").update(`${CONVERTER_VERSION}\nraw\n`).update(bytes).digest("hex");
    }
  }
  hash.update("raw\n");
  hash.update(bytes);
  return hash.digest("hex");
}
