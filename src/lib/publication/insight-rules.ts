/**
 * The rules behind HQ's reading of a report for a paper (paper-insights.ts makes the calls). Pure: the
 * plan prompt, the plan validator and scripts/check-paper.ts share them.
 */

export const PICTURE_KINDS = ["results_chart", "method_diagram", "architecture_diagram", "data_table", "app_screen", "console_output", "test_output", "photograph", "logo_or_decoration", "other"] as const;
export type PictureKind = (typeof PICTURE_KINDS)[number];

/** Evidence a journal reader wants. */
export const EVIDENCE_KINDS: ReadonlySet<PictureKind> = new Set(["results_chart", "method_diagram", "architecture_diagram", "data_table"]);
/** Never in a paper: a printout or a screen of a test runner proves nothing a reviewer can read. */
export const NEVER_KINDS: ReadonlySet<PictureKind> = new Set(["console_output", "test_output", "logo_or_decoration", "photograph"]);
/** At most one screen of the application, and only when the application is the paper's contribution. */
export const MAX_APP_SCREENS = 1;

export interface PictureLine {
  key: string;
  marker: string;
  caption: string;
}

export interface PictureLabel extends PictureLine {
  kind: PictureKind;
  shows: string;
  /** 1 (decoration) to 5 (the result the paper rests on). */
  evidence: number;
}

export interface Finding {
  id: string;
  claim: string;
  evidence: string;
  /** 1 to 5. */
  strength: number;
  kind: string;
  /** The pictures that show it (keys). */
  pictures: string[];
}

export interface PaperInsights {
  at: string;
  pictures: PictureLabel[];
  contribution: string;
  /** Strongest first. */
  findings: Finding[];
}

const KEY = /^\[IMAGE:\s*([^|\]]+?)\s*\|[^\]]*\]\s*$/;

/** The report's pictures, each with the caption under it. */
export function pictureLines(text: string): PictureLine[] {
  const lines = text.split("\n");
  const out: PictureLine[] = [];
  lines.forEach((l, i) => {
    const m = KEY.exec(l.trim());
    if (!m) return;
    const caption = lines.slice(i + 1, i + 4).find((x) => x.trim())?.trim() ?? "";
    if (!out.some((o) => o.key === m[1])) out.push({ key: m[1], marker: l.trim(), caption: /^(?:Figure|Fig\.)\s/i.test(caption) ? caption : "" });
  });
  return out;
}

const str = (v: unknown, max = 400) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown, lo: number, hi: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
};
const listOf = (v: unknown, key: string): unknown[] => {
  let x = v;
  if (typeof x === "string") {
    try {
      x = JSON.parse(x);
    } catch {
      return [];
    }
  }
  const l = Array.isArray(x) ? x : (x as Record<string, unknown> | null)?.[key];
  return Array.isArray(l) ? l : [];
};

export function readPictureLabels(raw: unknown, batch: PictureLine[]): PictureLabel[] {
  const out: PictureLabel[] = [];
  for (const r of listOf(raw, "pictures") as Record<string, unknown>[]) {
    const k = num(r?.number, 0, batch.length) - 1;
    if (k < 0 || !batch[k] || out.some((o) => o.key === batch[k].key)) continue;
    const kind = (PICTURE_KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as PictureKind) : "other";
    out.push({ ...batch[k], kind, shows: str(r.shows, 300), evidence: num(r.evidence, 1, 5) });
  }
  return out;
}

export function readFindings(raw: unknown, pictures: PictureLabel[]): Pick<PaperInsights, "contribution" | "findings"> {
  const keys = new Set(pictures.map((p) => p.key));
  const contribution = str((typeof raw === "object" && raw ? (raw as Record<string, unknown>).contribution : ""), 800);
  const findings = (listOf(raw, "findings") as Record<string, unknown>[])
    .map((f, i) => ({
      id: `F${i + 1}`,
      claim: str(f?.claim, 500),
      evidence: str(f?.evidence, 500),
      strength: num(f?.strength, 1, 5),
      kind: str(f?.kind, 40) || "result",
      pictures: (Array.isArray(f?.pictures) ? f.pictures : []).map((p: unknown) => str(p, 200)).filter((p: string) => keys.has(p)),
    }))
    .filter((f) => f.claim)
    .slice(0, 12)
    .sort((a, b) => b.strength - a.strength)
    .map((f, i) => ({ ...f, id: `F${i + 1}` }));
  return { contribution, findings };
}

/**
 * The findings a plan must carry: every one rated 4 or 5, up to five. Three left EC-00069's robustness and
 * validation analyses out (ranked 4th to 7th), and the reviewer asked for them back (18 Dec 2026).
 */
export const MUST_CARRY = 5;
export const mustCarry = (ins: PaperInsights | null): Finding[] => (ins?.findings ?? []).filter((f) => f.strength >= 4).slice(0, MUST_CARRY);

/** Why a figure may not go in the paper, or null. `appScreens` counts screens already chosen. */
export function figureRefusal(label: PictureLabel | undefined, appScreens: number): string | null {
  if (!label) return null;
  if (NEVER_KINDS.has(label.kind)) return `it is ${label.kind.replace(/_/g, " ")}, not evidence a journal reader can use`;
  if (label.kind === "app_screen" && appScreens >= MAX_APP_SCREENS) return "a paper carries at most one screen of the application";
  return null;
}

/** The lines the plan instruction gets: what the report shows, ranked, and which pictures are evidence. */
export function insightsForPlan(ins: PaperInsights | null): string {
  if (!ins || (!ins.findings.length && !ins.pictures.length)) return "";
  const must = new Set(mustCarry(ins).map((f) => f.id));
  return [
    "HQ'S READING OF THE REPORT (a reviewer's reading, done before you plan; follow it):",
    ins.contribution ? `The report's real contribution: ${ins.contribution}` : "",
    "Its findings, strongest first. The paper is built on the strongest: carry every finding marked MUST, each in the section that shows its evidence, and list their ids in \"findings\".",
    ...ins.findings.map((f) => `- ${f.id}${must.has(f.id) ? " (MUST)" : ""} [${f.kind}, strength ${f.strength}/5] ${f.claim} Evidence: ${f.evidence}${f.pictures.length ? ` Pictures: ${f.pictures.join(", ")}` : ""}`),
    ins.pictures.length ? "The report's pictures, as HQ looked at them. Carry evidence (results charts, method and architecture diagrams); never console output, test-runner screens, logos or photographs; at most one screen of the application, and only when the application is the contribution:" : "",
    ...ins.pictures.map((p) => `- ${p.marker} ${p.caption ? `"${p.caption}" ` : ""}→ ${p.kind.replace(/_/g, " ")}, evidence ${p.evidence}/5: ${p.shows}`),
  ]
    .filter(Boolean)
    .join("\n");
}

export const INSIGHTS_TEXT = {
  pictureSystem: [
    "You look at figures taken from a university research report, to decide which belong in a journal paper.",
    "For each picture, in order, record: its kind; what it shows, in one plain sentence naming any values you can read; and its evidence value from 1 to 5.",
    "Kinds: results_chart (a chart or plot of findings: ROC curves, bar charts of results, calibration, confusion matrix, robustness), method_diagram (a flowchart or schematic of the method), architecture_diagram (system architecture, UML, ER, data-flow diagrams), data_table (a table rendered as a picture), app_screen (a screen of the software built), console_output (a terminal or log printout), test_output (a test runner's results), photograph, logo_or_decoration, other.",
    "Evidence: 5 = a result the study's conclusions rest on; 4 = strong supporting result or the core method; 3 = useful context; 2 = illustration; 1 = no evidence. A console printout or a test screen is at most 2 even when it shows numbers: the numbers belong in the text or a table.",
  ].join("\n"),
  pictureUser: (captions: string[]) => [`The ${captions.length} pictures above are numbered 1 to ${captions.length} in order. Their captions in the report:`, ...captions.map((c, i) => `${i + 1}. ${c || "(no caption)"}`)].join("\n"),
  findingsSystem: [
    "You are an experienced journal reviewer. You read a university research report to decide what a journal paper drawn from it must be built on.",
    "Record the report's real contribution in one or two sentences: what is new, useful or tested here, beyond restating the method.",
    "Then its findings, strongest first, at most 12. Strength 5: a central result with strong evidence (validated, robust across checks, compared against a baseline). 4: a strong supporting result, a robustness or validation analysis, or the artefact that is the contribution. 3: useful. 1-2: weak, descriptive or only engineering detail (installation, tests passing, screens).",
    "Robustness checks, external or leave-group-out validation, calibration, comparisons with baselines and honest negative results are strong evidence when the report has them: rank them as such, do not bury them.",
    "For each finding give the evidence in the report's own numbers, its kind (main_result, robustness, validation, comparison, method, artefact, negative_result, descriptive) and the picture keys (word/media/...) that show it, from the list given.",
    "Use only what the report states. Never invent a number.",
  ].join("\n"),
  findingsUser: (report: string, pictures: PictureLabel[]) =>
    [
      "THE REPORT:",
      report,
      "",
      "ITS PICTURES, AS LOOKED AT:",
      ...(pictures.length ? pictures.map((p) => `- ${p.key}: ${p.caption || "(no caption)"} — ${p.kind}, evidence ${p.evidence}/5: ${p.shows}`) : ["(none could be read)"]),
    ].join("\n"),
} as const;

export const PICTURE_SCHEMA = {
  type: "object",
  properties: {
    pictures: {
      type: "array",
      items: {
        type: "object",
        properties: {
          number: { type: "integer" },
          kind: { type: "string", enum: [...PICTURE_KINDS] },
          shows: { type: "string" },
          evidence: { type: "integer" },
        },
        required: ["number", "kind", "shows", "evidence"],
      },
    },
  },
  required: ["pictures"],
} as const;

export const FINDINGS_SCHEMA = {
  type: "object",
  properties: {
    contribution: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          claim: { type: "string" },
          evidence: { type: "string" },
          strength: { type: "integer" },
          kind: { type: "string" },
          pictures: { type: "array", items: { type: "string" } },
        },
        required: ["claim", "evidence", "strength", "kind", "pictures"],
      },
    },
  },
  required: ["contribution", "findings"],
} as const;
