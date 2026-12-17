/** Runs inside Chrome for scripts/check-doc-editor.ts: open a file, change one word, save it, hand the bytes back. */
import { createDocxEditor } from "@docx-editor.dev/core";
import { packagedFonts } from "@docx-editor.dev/fonts";
import { createPptxEditor } from "@pptx-editor.dev/core";
import "@docx-editor.dev/core/styles/editor.css";
import "@pptx-editor.dev/core/styles/editor.css";

type Result = { saved: string; openMs: number; fullMs: number; pages: number; replaced: string; notes: string[] };

const toB64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* The library objects are read loosely here: this file only runs in the test browser. */
async function ready(snapshot: () => any, opened: (s: any) => boolean): Promise<any> {
  for (let i = 0; i < 400; i++) {
    const s = snapshot();
    if (s.parseError || s.openFailure) throw new Error(`could not open: ${JSON.stringify(s.parseError ?? s.openFailure)}`);
    if (opened(s)) return s;
    await wait(100);
  }
  throw new Error("did not open in 40 seconds");
}

async function docx(url: string, word: string, text: string, edit: boolean): Promise<Result> {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const box = document.getElementById("stage")!;
  box.innerHTML = "";
  const started = performance.now();
  const editor: any = createDocxEditor({ document: bytes, fonts: packagedFonts(), mode: edit ? "edit" : "view" } as any);
  editor.attach(box);
  const snap = await ready(() => editor.snapshot(), (s) => !s.isLoading && !s.isOpening && s.page?.total > 0);
  const openMs = Math.round(performance.now() - started);
  // The first pages show at once; a long report goes on loading behind them, and text not loaded yet takes no edit.
  let pages = 0;
  for (let same = 0; same < 10; await wait(200)) {
    const now = editor.snapshot().page.total;
    same = now === pages ? same + 1 : 0;
    pages = now;
  }
  const fullMs = Math.round(performance.now() - started) - 2000;
  let replaced = "";
  if (edit) {
    const all = editor.findMatches(word, { wholeWord: true }).filter((m: any) => !m.scope || m.scope === "body" || m.scope?.kind === "body");
    // The middle of the document; a match inside a text box is edited from inside that box, so take the next one.
    let done: any = null;
    for (const match of all.slice(Math.floor(all.length / 2))) {
      done = editor.exec({ type: "replaceMatch", match, text });
      if (done.ok) {
        replaced = `${all.length} matches, paragraph ${match.paragraphIndex}`;
        break;
      }
    }
    if (!done?.ok) throw new Error(done ? `the edit was refused: ${done.reason}` : `"${word}" is not in the document`);
  }
  const saved = new Uint8Array(await editor.save());
  (window as any).__editor = editor;
  return { saved: toB64(saved), openMs, fullMs, pages, replaced, notes: (snap.fontSubstitutions ?? []).map((f: any) => JSON.stringify(f)).slice(0, 6) };
}

async function pptx(url: string, word: string, text: string, edit: boolean): Promise<Result> {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const box = document.getElementById("stage")!;
  box.innerHTML = "";
  const started = performance.now();
  const editor: any = createPptxEditor({ document: bytes, mode: edit ? "edit" : "view" } as any);
  editor.attach(box);
  const snap = await ready(() => editor.snapshot(), (s) => (s.slides?.length ?? 0) > 0);
  const openMs = Math.round(performance.now() - started);
  let replaced = "";
  if (edit) {
    const all = editor.find.matches(word, { wholeWord: true, matchCase: true });
    if (all.length) {
      const done = editor.exec({ type: "replace", match: all[Math.floor(all.length / 2)], replacement: text });
      if (!done.ok) throw new Error(`the edit was refused: ${done.reason}`);
      replaced = `${all.length} matches`;
    }
  }
  const saved = new Uint8Array(await editor.save());
  (window as any).__editor = editor;
  return { saved: toB64(saved), openMs, fullMs: openMs, pages: snap.slides.length, replaced, notes: [] };
}

(window as any).docEditorCheck = { docx, pptx };
