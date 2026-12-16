/**
 * The in-HQ editor must never damage a document (16 Dec 2026). Opens each file in real Chrome with the
 * same libraries HQ uses, changes one word, saves, and compares the saved file with the original, element
 * by element in every part. Only the edited paragraph may differ, and only by that word.
 *
 *   npm run check:doc-editor                     the fixtures: a full report, two Word-edited chapters, decks
 *   npm run check:doc-editor -- --dir <folder>   every .docx and .pptx in a folder as well
 *   npm run check:doc-editor -- --save <folder>  keep the saved copies, to open in Word
 *
 * Run it before and after any change of @docx-editor.dev/* or @pptx-editor.dev/*. Needs Chrome; no
 * database, no network beyond this machine.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { build } from "esbuild";
import JSZip from "jszip";
import { chromium } from "playwright-core";
import { readChapterDocx } from "../src/lib/assembly/read-chapter-docx";
import { packReport } from "../src/lib/assembly/assemble";
import { readDocxParts, runFormattingChecks } from "../src/lib/quality/formatting-checks";
import { fixtureInput } from "./fixtures/quality-fixture";

const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const ROOT = process.cwd();
const WORD = "the";
const EDIT = "QAEDIT";

// ─── Comparing two packages ──────────────────────────────────────────────────

/** Identity marks editors write freely, and formatting of the XML itself. Nothing a reader sees. */
const NOISE = /^(xmlns(:|$)|w14:paraId$|w14:textId$|w:rsid|mc:Ignorable$|xml:space$)/;

interface Flat {
  xml: string;
  text: string;
}

function flat(node: Node, edited: boolean): Flat {
  if (node.nodeType === 3 || node.nodeType === 4) return { xml: (node.nodeValue ?? "").trim() ? (node.nodeValue ?? "") : "", text: node.nodeValue ?? "" };
  if (node.nodeType !== 1) return { xml: "", text: "" };
  const el = node as Element;
  const attrs: string[] = [];
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes.item(i)!;
    if (!NOISE.test(a.name)) attrs.push(`${a.name}=${a.value}`);
  }
  const isText = el.localName === "t";
  let xml = `<${el.nodeName} ${attrs.sort().join(" ")}>`;
  let text = "";
  for (let i = 0; i < el.childNodes.length; i++) {
    const c = flat(el.childNodes.item(i)!, edited);
    xml += isText && edited ? "" : c.xml;
    text += isText ? el.childNodes.item(i)!.nodeValue ?? "" : el.childNodes.item(i)!.nodeType === 1 ? c.text : "";
  }
  return { xml: `${xml}</>`, text };
}

const parse = (xml: string) => new DOMParser({ errorHandler: () => undefined }).parseFromString(xml, "text/xml").documentElement as unknown as Element;
const elements = (el: Element) => {
  const out: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i++) if (el.childNodes.item(i)!.nodeType === 1) out.push(el.childNodes.item(i) as Element);
  return out;
};

/** Parts an editor may rewrite without the document changing: the save date, the app's statistics. */
const IGNORED_PARTS = new Set(["docProps/core.xml", "docProps/app.xml"]);

async function compare(before: Uint8Array, after: Uint8Array, main: string): Promise<{ problems: string[]; edited: number }> {
  const [a, b] = [await JSZip.loadAsync(before), await JSZip.loadAsync(after)];
  const names = (z: JSZip) => Object.keys(z.files).filter((n) => !z.files[n].dir);
  const problems: string[] = [];
  // Two clean-ups are allowed, each only when it can be shown nothing was lost: a comments part with no
  // comment in it (the report builder always writes one), and a picture no slide shows any more.
  const emptyComments = !/<w:comment /.test((await a.file("word/comments.xml")?.async("string")) ?? "");
  const unusedLinks = new Set<string>();
  for (const name of names(a).filter((n) => /slides\/_rels\/.*\.rels$/.test(n))) {
    const slide = (await a.file(name.replace("_rels/", "").replace(/\.rels$/, ""))?.async("string")) ?? "";
    for (const e of elements(parse(await a.file(name)!.async("string")))) if (!slide.includes(`"${e.getAttribute("Id")}"`)) unusedLinks.add(`${name} ${flat(e, false).xml}`);
  }
  const usedTargets = new Set<string>();
  for (const name of names(a).filter((n) => n.endsWith(".rels")))
    for (const e of elements(parse(await a.file(name)!.async("string")))) if (!unusedLinks.has(`${name} ${flat(e, false).xml}`)) usedTargets.add(path.posix.basename(e.getAttribute("Target") ?? ""));
  const harmless = (part: string) => (emptyComments && /^word\/(_rels\/)?comments\.xml/.test(part)) || (/^ppt\/media\//.test(part) && !usedTargets.has(path.posix.basename(part)));
  const gone = names(a).filter((n) => !b.file(n) && !harmless(n));
  const added = names(b).filter((n) => !a.file(n));
  if (gone.length) problems.push(`parts lost: ${gone.join(", ")}`);
  if (added.length) problems.push(`parts added: ${added.join(", ")}`);
  let edited = 0;
  for (const name of names(a)) {
    if (IGNORED_PARTS.has(name) || !b.file(name)) continue;
    if (!/\.(xml|rels)$/.test(name)) {
      const [x, y] = [await a.file(name)!.async("nodebuffer"), await b.file(name)!.async("nodebuffer")];
      if (!x.equals(y)) problems.push(`${name}: its bytes changed`);
      continue;
    }
    const [x, y] = [parse(await a.file(name)!.async("string")), parse(await b.file(name)!.async("string"))];
    if (name === "[Content_Types].xml" || name.endsWith(".rels")) {
      const set = (el: Element) => elements(el).map((e) => flat(e, false).xml).sort();
      const [p, q] = [set(x), set(y)];
      const lost = p.filter((e) => !q.includes(e) && !unusedLinks.has(`${name} ${e}`) && !(emptyComments && /comments\.xml/.test(e)));
      const extra = q.filter((e) => !p.includes(e));
      if (lost.length || extra.length) problems.push(`${name}: ${lost.length} entries lost, ${extra.length} added ${[...lost, ...extra][0]?.slice(0, 160)}`);
      continue;
    }
    const blocks = name === main ? [elements(elements(x).find((e) => e.localName === "body") ?? x), elements(elements(y).find((e) => e.localName === "body") ?? y)] : [elements(x), elements(y)];
    if (blocks[0].length !== blocks[1].length) {
      problems.push(`${name}: ${blocks[0].length} blocks became ${blocks[1].length}`);
      continue;
    }
    const roots = [x, y].map((e) => flat(e.cloneNode(false) as Element, false).xml);
    if (roots[0] !== roots[1]) problems.push(`${name}: the root changed`);
    for (let i = 0; i < blocks[0].length; i++) {
      const [p, q] = [flat(blocks[0][i], false), flat(blocks[1][i], false)];
      if (p.xml === q.xml) continue;
      if (q.text.includes(EDIT)) {
        edited++;
        // The word, and nothing else: the text matches once the word is put back, and the structure is the same.
        const at = q.text.indexOf(EDIT);
        const same = q.text.slice(0, at) === p.text.slice(0, at) && q.text.slice(at + EDIT.length) === p.text.slice(at + WORD.length);
        if (!same) problems.push(`${name} block ${i + 1}: more than the word changed`);
        // Editing a text box that shrinks to fit writes the marker it inherits, as PowerPoint does. A size change would carry a fontScale and still fail.
        const [s, t] = [blocks[0][i], blocks[1][i]].map((e) => flat(e, true).xml.replaceAll("<a:normAutofit ></>", ""));
        if (s !== t) problems.push(`${name} block ${i + 1}: the edited paragraph's formatting changed\n      was ${s.slice(0, 300)}\n      now ${t.slice(0, 300)}`);
        continue;
      }
      let d = 0;
      while (p.xml[d] === q.xml[d]) d++;
      problems.push(`${name} block ${i + 1} changed: …${p.xml.slice(Math.max(0, d - 60), d + 80)}… became …${q.xml.slice(Math.max(0, d - 60), d + 80)}…`);
    }
  }
  return { problems, edited };
}

// ─── Chrome ──────────────────────────────────────────────────────────────────

async function bundle(origin: string): Promise<{ js: string; css: string }> {
  const out = await build({
    entryPoints: [path.join(ROOT, "scripts/doc-editor/harness.ts")],
    bundle: true,
    write: false,
    outdir: "out",
    format: "esm",
    target: "es2022",
    loader: { ".ttf": "empty", ".woff2": "empty", ".svg": "dataurl" },
    logLevel: "error",
    plugins: [
      {
        // Fonts and the text engine are loaded next to the module that asks for them, as webpack does in HQ.
        name: "asset-urls",
        setup(b) {
          b.onLoad({ filter: /@(docx|pptx)-editor\.dev[\\/].*\.js$/ }, (file) => ({
            contents: readFileSync(file.path, "utf8").replace(/(new URL\((?:"[^"]*"|[\w$]+),)import\.meta\.url/g, (_m, start: string) => start + JSON.stringify(`${origin}/${path.relative(ROOT, file.path).replaceAll("\\", "/")}`)),
            loader: "js",
          }));
        },
      },
    ],
  });
  const pick = (ext: string) => out.outputFiles.find((f) => f.path.endsWith(ext))?.text ?? "";
  return { js: pick(".js"), css: pick(".css") };
}

async function main() {
  const files = new Map<string, Uint8Array>();
  const fixture = fixtureInput();
  const built = await packReport(fixture);
  files.set("full-report.docx", new Uint8Array(built.buffer));
  for (const n of [1, 2]) files.set(`word-edited-chapter${n}.docx`, new Uint8Array(readFileSync(`scripts/fixtures/word-edited-chapter${n}.docx`)));
  files.set("deck-template.pptx", new Uint8Array(readFileSync("assets/deck-templates/general.pptx")));
  const dir = arg("--dir");
  if (dir) for (const f of readdirSync(dir)) if (/\.(docx|pptx)$/i.test(f) && !f.startsWith("~$")) files.set(f, new Uint8Array(readFileSync(path.join(dir, f))));
  const keep = arg("--save");
  if (keep && !existsSync(keep)) mkdirSync(keep, { recursive: true });

  let page = { js: "", css: "" };
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const send = (type: string, body: string | Uint8Array) => res.writeHead(200, { "Content-Type": type }).end(body);
    if (url === "/") return send("text/html", '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/x.css"><div id="stage" style="height:900px;width:1200px;overflow:auto"></div><script type="module" src="/x.js"></script>');
    if (url === "/x.js") return send("text/javascript", page.js);
    if (url === "/x.css") return send("text/css", page.css);
    if (url.startsWith("/file/") && files.has(url.slice(6))) return send("application/octet-stream", files.get(url.slice(6))!);
    const local = path.join(ROOT, url);
    if (url.startsWith("/node_modules/") && local.startsWith(path.join(ROOT, "node_modules")) && existsSync(local)) return send(url.endsWith(".wasm") ? "application/wasm" : "application/octet-stream", readFileSync(local));
    return res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  page = await bundle(origin);

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const tab = await browser.newPage({ viewport: { width: 1280, height: 950 } });
  const errors: string[] = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto(origin);
  await tab.waitForFunction(() => "docEditorCheck" in window);

  let failed = 0;
  for (const [name, before] of files) {
    const deck = /\.pptx$/i.test(name);
    const problems: string[] = [];
    let line = "";
    try {
      for (const edit of [false, true]) {
        errors.length = 0;
        const r = await tab.evaluate(
          ([n, isDeck, e, w, t]) => {
            const api = (window as unknown as { docEditorCheck: { docx: (...a: unknown[]) => Promise<never>; pptx: (...a: unknown[]) => Promise<never> } }).docEditorCheck;
            return (isDeck ? api.pptx(`/file/${encodeURIComponent(n as string)}`, w, t, e) : api.docx(`/file/${encodeURIComponent(n as string)}`, w, t, e)) as Promise<{ saved: string; openMs: number; fullMs: number; pages: number; replaced: string; notes: string[] }>;
          },
          [name, deck, edit, WORD, EDIT] as const,
        );
        const after = new Uint8Array(Buffer.from(r.saved, "base64"));
        const result = await compare(before, after, deck ? "ppt/presentation.xml" : "word/document.xml");
        problems.push(...result.problems.map((p) => `${edit ? "after the edit" : "opened and saved"}: ${p}`));
        if (edit && result.edited !== (r.replaced ? 1 : 0)) problems.push(`the edit landed in ${result.edited} places`);
        if (errors.length) problems.push(`page error: ${errors[0]}`);
        if (edit) {
          line = `${r.pages} ${deck ? "slides" : "pages"}, first page in ${r.openMs} ms, all in ${r.fullMs} ms`;
          if (keep) writeFileSync(path.join(keep, name), after);
          const chapter = /^word-edited-chapter(\d)/.exec(name);
          if (chapter) {
            const [p, q] = [await readChapterDocx(before, { chapter: Number(chapter[1]) }), await readChapterDocx(after, { chapter: Number(chapter[1]) })];
            if (q.markup.replace(EDIT, WORD) !== p.markup) problems.push("HQ's Word reader no longer reads the same chapter");
            if (JSON.stringify(p.blocking) !== JSON.stringify(q.blocking) || JSON.stringify(p.assets) !== JSON.stringify(q.assets)) problems.push("HQ's Word reader reports different problems or pictures");
          }
          if (name === "full-report.docx") {
            const score = async (bytes: Uint8Array) => runFormattingChecks(await readDocxParts(Buffer.from(bytes)), { input: fixture, report: built.report, profile: "FYP_STANDARD" }).map((c) => `${c.id} ${c.status}`).join();
            const [p, q] = [(await score(before)).split(","), (await score(after)).split(",")];
            const moved = q.filter((r) => !p.includes(r));
            if (moved.length) problems.push(`the formatting rules score it differently: ${moved.join(", ")}`);
          }
        }
      }
    } catch (error) {
      problems.push(error instanceof Error ? error.message.split("\n")[0] : String(error));
    }
    if (problems.length) failed++;
    console.log(`${problems.length ? "✗" : "✓"} ${name}: ${line}`);
    for (const p of problems.slice(0, 8)) console.log(`    ${p}`);
    if (problems.length > 8) console.log(`    and ${problems.length - 8} more`);
  }
  await browser.close();
  server.close();
  console.log(failed ? `check:doc-editor — ${failed} of ${files.size} files did not survive` : `check:doc-editor — all ${files.size} files survive opening, editing and saving`);
  process.exit(failed ? 1 : 0);
}

void main();
