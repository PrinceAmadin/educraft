/**
 * Figures HQ draws itself (6 Dec 2026, founder: "HQ should be able to handle those
 * diagrams ... using professional tools format").
 *
 * A chapter marks every figure it needs as "[FIGURE PLACEHOLDER: description]". The
 * figures that are STRUCTURE — flowcharts, data flow and context diagrams, entity-
 * relationship diagrams, use case, class, activity and state diagrams, system
 * architecture and block diagrams, conceptual frameworks, hierarchies — can be drawn
 * from the text alone, so HQ draws them: Claude writes the diagram in Graphviz DOT
 * (the language professional diagram tools export), Graphviz lays it out and the
 * picture goes into the chapter in Times-compatible type.
 *
 * Figures that show EVIDENCE — screenshots, photographs, charts and plots of results,
 * maps, micrographs, circuit schematics — cannot be drawn from words without inventing
 * what they show, so they stay placeholders for the specialist. UML sequence diagrams
 * are drawn too, by sequence.ts: Graphviz cannot lay out lifelines (15 Dec 2026).
 *
 * Pure: no DB, no Claude. Every sentence sent to Claude is in DIAGRAM_TEXT.
 */

/** "[FIGURE PLACEHOLDER: …]" on a line of chapter text, with its description. */
export const FIGURE_PLACEHOLDER_LINE = /\[FIGURE PLACEHOLDER:\s*([^\]]+?)\s*\]/g;

/** The key a drawn diagram carries on its [IMAGE: …] line: "diagram/<ProjectFile id>.png". */
export const DIAGRAM_KEY = /^diagram\/([a-z0-9]{8,40})\.png$/;
export const diagramKey = (fileId: string) => `diagram/${fileId}.png`;
export const DIAGRAM_FILE_CATEGORY = "diagram";

/** Evidence: never drawn from words (checked first, so "a chart of the results flowchart" is still evidence). */
const EVIDENCE =
  /\b(screenshots?|screen ?shots?|photo(graph)?s?|pictures? of|images? of|plots?|bar (chart|graph)|pie chart|line (chart|graph)|histograms?|scatter|box ?plots?|curves?|roc\b|auc\b|shap (summary|beeswarm|bar|waterfall|force)|beeswarm|confusion matri(x|ces)|heat ?maps?|maps? of|satellite|micrograph|x-?ray|specimens?|circuit (diagram|schematic)|schematics?|wiring|pcb|oscilloscope|waveforms?|spectr(um|a)|output of the|results? (chart|graph|figure)|graph of|trend|distribution of|gantt)\b/i;

/**
 * A figure that names its own diagram type is that diagram, whatever it is about: "Activity
 * diagram for classifying photographs of leaves" is drawn, not left as a photograph.
 */
export const NAMED_DIAGRAM =
  /\b(use[- ]case|class|sequence|activity|state(?:[- ](?:machine|transition))?|component|deployment|package|object|context|data[- ]?flow|entity[- ]relationship|e-?r|(?:system )?architecture|block) diagram\b|\bflow ?chart\b/i;
const OPENS_AS_PICTURE = /^\W*(?:an? |the )?(?:screen ?shots?|photo(?:graph)?s?|pictures?|images?)\b/i;

export const isSequenceDiagram = (description: string) => /\bsequence diagrams?\b/i.test(description);

/** Structure: drawn by HQ. */
const STRUCTURE =
  /\b(flow ?charts?|flow diagram|data ?flow|dfd|context diagram|level [0-2]\b|entity[- ]relationship|e-?r diagram|erd|chen notation|crow'?s foot|use[- ]case|class diagram|activity diagram|state (diagram|machine|transition)|component diagram|deployment diagram|package diagram|architecture|block diagram|system (design|overview|model)|conceptual (framework|model)|theoretical framework|research (model|framework|design)|framework|hierarch(y|ical)|organi[sz]ational (chart|structure)|organogram|pipeline|work ?flow|process (model|flow|diagram)|network (diagram|topology)|topology|decision tree|tree diagram|structure chart|schema diagram|database (schema|design)|data model|model diagram|stages? of|steps? of|diagram)\b/i;

export type FigureKind = "diagram" | "evidence";

/** Whether HQ draws this figure (diagram) or leaves it for the specialist (evidence). */
export function classifyFigure(description: string): FigureKind {
  if (NAMED_DIAGRAM.test(description) && !OPENS_AS_PICTURE.test(description)) return "diagram";
  if (EVIDENCE.test(description)) return "evidence";
  return STRUCTURE.test(description) ? "diagram" : "evidence";
}

/**
 * Whether HQ may draw diagrams in this chapter. A build project's (Mode 3) Chapter Four is the
 * evidence that the delivered system works: every figure in it is a screenshot of the running
 * system, a report it exported, or real test or training output, supplied by the specialist.
 * A drawn diagram there reads as padding to a supervisor (founder, 15 Dec 2026, EC-00032), so
 * none is drawn, whatever the placeholder says; structural diagrams belong to Chapter Three.
 */
export function chapterDrawsDiagrams(mode: number | null | undefined, chapter: number): boolean {
  return !(mode === 3 && chapter === 4);
}

/** The placeholders in a text, in order, with whether each is drawn (none, when `evidenceOnly`). */
export function figurePlaceholders(text: string, opts: { evidenceOnly?: boolean } = {}): { placeholder: string; description: string; kind: FigureKind }[] {
  return [...text.matchAll(FIGURE_PLACEHOLDER_LINE)].map((m) => ({ placeholder: m[0], description: m[1], kind: opts.evidenceOnly ? "evidence" : classifyFigure(m[1]) }));
}

export const MAX_DOT_CHARS = 20_000;
export const DIAGRAM_FONT = "Times New Roman";

export class DotRejected extends Error {}

/**
 * A DOT text made safe and house-styled: no pictures or links from outside, every
 * font Times New Roman, black on white. Throws DotRejected for something that is
 * not one graph.
 */
export function cleanDot(raw: string): string {
  let dot = raw.trim().replace(/^```(?:dot|graphviz)?\s*/i, "").replace(/```\s*$/, "").trim();
  if (dot.length > MAX_DOT_CHARS) throw new DotRejected(`The diagram is too long (${dot.length} characters).`);
  if (!/^(strict\s+)?(di)?graph\b[^{]*\{/i.test(dot)) throw new DotRejected("The diagram must be one graph or digraph { … }.");
  // Nothing that reaches outside the text: pictures, shape files, links.
  dot = dot
    .replace(/\b(image|shapefile|imagepath|fontpath|URL|href|tooltip|target|id)\s*=\s*("([^"\\]|\\.)*"|<[^>]*>|[^\s,\];]+)\s*,?/gi, "")
    .replace(/<\s*IMG[^>]*>/gi, "");
  // One typeface throughout, the report's own.
  dot = dot.replace(/\bfontname\s*=\s*("([^"\\]|\\.)*"|[^\s,\];]+)/gi, `fontname="${DIAGRAM_FONT}"`);
  // Graphviz's right-angled lines cannot place edge labels (they land on top of the lines): polyline can.
  dot = dot.replace(/\bsplines\s*=\s*"?ortho"?/gi, "splines=polyline");
  dot = roomForActors(dedupeEdges(dot));
  const open = dot.indexOf("{");
  const spring = /\blayout\s*=\s*"?(neato|fdp|sfdp)"?/i.test(dot) ? ` overlap=false; sep="+14"; esep="+6";` : "";
  const defaults = ` graph [fontname="${DIAGRAM_FONT}", fontsize=14, bgcolor="white", pad=0.2, nodesep=0.45, ranksep=0.55];${spring} node [fontname="${DIAGRAM_FONT}", fontsize=13]; edge [fontname="${DIAGRAM_FONT}", fontsize=11];`;
  return dot.slice(0, open + 1) + defaults + dot.slice(open + 1);
}

/**
 * A use case actor (class="actor") gets the box its stick figure is drawn in (render.ts):
 * 44 points for the figure, the name under it. Any shape the model gave it is dropped.
 */
export function roomForActors(dot: string): string {
  return dot.replace(/\[([^\[\]]*\bclass\s*=\s*"?actor"?[^\[\]]*)\]/g, (_all, attrs: string) => {
    const kept = attrs.replace(/\b(shape|style|width|height|margin|labelloc|fixedsize|peripheries|fillcolor)\s*=\s*("[^"]*"|[^\s,;]+)\s*[,;]?/g, "").replace(/[\s,;]+$/, "").trim();
    const lines = ((/\blabel\s*=\s*"([^"]*)"/.exec(attrs)?.[1] ?? "").match(/\\n/g)?.length ?? 0) + 1;
    return `[${kept}, shape=box, width=0.8, height=${(0.72 + lines * 0.22).toFixed(2)}, margin="0.02,0.02", labelloc=b]`;
  });
}

const EDGE_LINE = /^(\s*)("[^"]+"|[\w.]+)\s*(--|->)\s*("[^"]+"|[\w.]+)\s*(\[[^\n]*\])?\s*;?\s*$/;

/**
 * The same two nodes joined twice on lines of their own (the model draws the lines, then draws
 * them again with their labels): the last one is kept, so every line appears once. On an edge
 * that has a label, head and tail labels repeating it are dropped ("N" printed twice).
 */
export function dedupeEdges(dot: string): string {
  const lines = dot.split("\n");
  const lastAt = new Map<string, number>();
  lines.forEach((line, i) => {
    const m = EDGE_LINE.exec(line);
    if (m) lastAt.set(`${m[2]}${m[3]}${m[4]}`, i);
  });
  return lines
    .filter((line, i) => {
      const m = EDGE_LINE.exec(line);
      return !m || lastAt.get(`${m[2]}${m[3]}${m[4]}`) === i;
    })
    .map((line) => {
      const m = EDGE_LINE.exec(line);
      if (!m?.[5] || !/\blabel\s*=\s*"[^"]+"/.test(m[5])) return line;
      return line.replace(/,?\s*\b(head|tail)label\s*=\s*("[^"]*"|[^\s,\]]+)/g, "");
    })
    .join("\n");
}

/** A drawing far wider than tall is unreadable at page width: it is laid out top to bottom instead. */
export const TOO_WIDE = 3;
export function turnedTopToBottom(dot: string): string | null {
  if (/\brankdir\s*=\s*"?(LR|RL)"?/i.test(dot)) return dot.replace(/\brankdir\s*=\s*"?(LR|RL)"?/gi, "rankdir=TB");
  return null;
}

/** Text width of an A4 page inside 1 inch margins, in the 96-dpi pixels docx sizes pictures in. */
export const PAGE_WIDTH_PX = 600;
/** Leave room under the picture for its caption on the same page. */
export const PAGE_HEIGHT_PX = 760;

/** The size a drawn diagram is set at on the page: its own size, scaled down to fit, never up past natural size. */
export function figureSize(naturalWidthPt: number, naturalHeightPt: number): { width: number; height: number } {
  // Graphviz measures in points (1/72 in); docx pictures in 96-dpi pixels.
  let width = (naturalWidthPt * 96) / 72;
  let height = (naturalHeightPt * 96) / 72;
  const scale = Math.min(1, PAGE_WIDTH_PX / width, PAGE_HEIGHT_PX / height);
  width *= scale;
  height *= scale;
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

/** The [IMAGE: …] line a drawn placeholder becomes. */
export const diagramImageLine = (fileId: string, size: { width: number; height: number }) => `[IMAGE: ${diagramKey(fileId)} | ${size.width}x${size.height}]`;

/** Every drawn-diagram file id named in a chapter text. */
export function diagramIdsIn(text: string): string[] {
  return [...new Set([...text.matchAll(/^\[IMAGE:\s*diagram\/([a-z0-9]{8,40})\.png\s*\|/gm)].map((m) => m[1]))];
}

export const DIAGRAM_TEXT = {
  toolName: "record_diagram",
  toolDescription: "Record the figure as one Graphviz DOT graph.",
  system: [
    "You draw the figures of Nigerian university research reports as Graphviz DOT, the language professional diagramming tools use. The DOT you write is laid out by Graphviz and placed in the report as the figure, so it must be complete, valid and exactly the figure described.",
    "Draw only what the chapter text states: the processes, entities, actors, data stores, attributes, steps and labels the text names, in its own words. Never add a component, step or relationship the text does not support, and never invent numbers.",
    "Follow the conventions of the diagram type as a supervisor would expect them:",
    "- Flowchart: start and end as ellipses (shape=ellipse), processes as rectangles (shape=box), decisions as diamonds (shape=diamond) with Yes/No edge labels, input/output as parallelograms (shape=parallelogram), top to bottom (rankdir=TB).",
    "- Data flow diagram (Yourdon/DeMarco): external entities as rectangles (shape=box), processes as circles or rounded boxes numbered 1.0, 2.0 … (a Level 0 context diagram has ONE process numbered 0), data stores as open-ended boxes written D1 Name (shape=record or shape=box with style=filled fillcolor=\"#f2f2f2\"), every arrow labelled with the data it carries.",
    "- Entity-relationship diagram: in Chen notation entities as rectangles, attributes as ellipses (primary key underlined with an HTML label <<u>key</u>>), relationships as diamonds, cardinality (1, N, M) on the edges, undirected (graph, not digraph); in crow's foot style use shape=record entities listing attributes with PK/FK markers.",
    "- Use case diagram: rankdir=LR; every actor a node with class=\"actor\" and its name as the label (it is drawn as a stick figure), outside the system boundary; the use cases as ellipses (shape=ellipse) inside one subgraph cluster labelled with the system name, one under another; plain lines (dir=none) from actor to use case; «include» and «extend» as labels on dashed arrows (style=dashed). Put a second actor on the right by drawing its lines from use case to actor.",
    "- Class diagram: shape=record classes \"{Name|- attribute: type\\l- attribute: type\\l|+ method(): type\\l}\" (each line ends \\l so it sits on the left), inheritance with arrowhead=empty, composition with arrowtail=diamond dir=back, use with a dashed arrow labelled «use», and multiplicities (1, 0..1, *) as taillabel/headlabel with no label on that edge.",
    "- Activity or state diagram: a filled start circle (shape=circle style=filled fillcolor=black width=0.25 label=\"\"), rounded action boxes (shape=box style=rounded), decision diamonds, an end bull's-eye (shape=doublecircle).",
    "- Deployment diagram: each device or server a cluster labelled «device» or «server» with its name, the software it runs as boxes inside (shape=component), the connection between them labelled with its protocol.",
    "- Architecture, block, pipeline or framework diagrams: boxes for components grouped into labelled clusters (layers, tiers, stages), arrows for the flow between them, left to right where the flow is a pipeline.",
    "House style: black lines and text on white, light grey fills (#f2f2f2 or #e6e6e6) only to group; no colour, no shadows, no icons or pictures, no title inside the drawing (the caption is under it). Keep labels short (wrap long ones with \\n). Use splines=polyline for neat lines (never ortho: it cannot place labels). Join any two shapes once only, with the label on that one edge (never the same edge twice, never label plus headlabel/taillabel repeating it). Size it to fit a portrait A4 page: lay long chains out top to bottom (rankdir=TB), with at most about 5 shapes side by side; use rankdir=LR only for a short pipeline of 5 steps or fewer. For an entity-relationship diagram in Chen notation use layout=neato.",
    "Write DOT only in the tool's field: no Markdown fences, no comments about the diagram.",
  ].join("\n"),
  user: (input: { title: string; chapter: number; description: string; context: string; retryError?: string }) =>
    [
      `Report: ${input.title}`,
      `Chapter ${input.chapter}. The figure to draw: ${input.description}`,
      "",
      "The chapter text around the figure (draw from this):",
      input.context,
      ...(input.retryError ? ["", `Your previous answer for this figure could not be drawn: ${input.retryError} Write it again, valid this time.`] : []),
    ].join("\n"),
} as const;

/** A sequence diagram is recorded as its participants and messages, not as DOT (sequence.ts draws it). */
export const SEQUENCE_TEXT = {
  toolName: "record_sequence_diagram",
  toolDescription: "Record the UML sequence diagram: who takes part, then every message in order.",
  system: [
    "You describe the UML sequence diagrams of Nigerian university research reports as data: the participants, then the messages between them in order from top to bottom. The diagram is drawn from exactly what you record.",
    "Draw only what the chapter text states: the user, pages, services, modules, classes and stores it names, in its own words, doing what it says they do. Never add a component, message or condition the text does not support.",
    "The user comes first, as an actor. Then the parts of the system in the order they are first used, left to right: 3 to 6 in all. A message is a call or a request, worded as the method or action (predict(input), save record); a reply is what comes back (prediction and explanation), and goes from the one that was called to the one that called it. A participant may send a message to itself for work it does alone.",
    "Show the choice that matters (valid or not, found or not found) as an alt frame with an else, a repeated step as a loop, and nothing more: 6 to 16 messages. Keep every text to ten words at most.",
  ].join("\n"),
} as const;

export const DIAGRAM_SCHEMA = {
  type: "object",
  properties: {
    dot: { type: "string", description: "The whole figure as one Graphviz DOT graph or digraph." },
  },
  required: ["dot"],
} as const;

/** The chapter text around a placeholder (what the diagram is drawn from): the paragraphs before and after it. */
export function contextAround(text: string, placeholder: string, chars = 7000): string {
  const at = text.indexOf(placeholder);
  if (at === -1) return text.slice(0, chars);
  const start = Math.max(0, at - Math.round(chars * 0.7));
  return text.slice(start, Math.min(text.length, at + placeholder.length + Math.round(chars * 0.3)));
}
