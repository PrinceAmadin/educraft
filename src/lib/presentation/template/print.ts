/**
 * What a deck says and shows, as one short code: the words of every slide in
 * order and the pictures it holds. Opening and saving it in PowerPoint leaves
 * the code as it was; changing a word or a picture changes it. It is how an
 * uploaded deck is known to be the one HQ built, not yet touched by a person.
 */

import crypto from "crypto";
import { all, NS, parseXml, PptxPackage } from "./package";

const sha = (d: string | Uint8Array) => crypto.createHash("sha256").update(d).digest("hex").slice(0, 24);

export async function deckPrint(file: Uint8Array): Promise<string> {
  const pkg = await PptxPackage.open(Buffer.from(file));
  const words = pkg.slides().map((p) =>
    all(parseXml(pkg.text(p)), NS.a, "t")
      .map((t) => t.textContent ?? "")
      .join("")
      .replace(/\s+/g, ""),
  );
  const pictures = pkg
    .names()
    .filter((n) => n.startsWith("ppt/media/"))
    .map((n) => sha(pkg.bytes(n)))
    .sort();
  return sha(JSON.stringify([words, [...new Set(pictures)]]));
}
