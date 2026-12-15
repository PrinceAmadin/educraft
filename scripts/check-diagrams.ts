/**
 * The design diagrams HQ draws itself: which figures are drawn, use case actors, UML sequence diagrams,
 * and a line Graphviz lost. Run:  npm run check:diagrams
 */
import { classifyFigure, cleanDot, isSequenceDiagram } from "../src/lib/diagrams/diagram-rules";
import { drawDot, drawSequence } from "../src/lib/diagrams/render";
import { parseSequence, sequenceSvg } from "../src/lib/diagrams/sequence";
import { parseChapter } from "../src/lib/assembly/parse-chapter";

let failed = 0;
let passed = 0;
function check(label: string, ok: boolean, detail: unknown = "") {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "FAILED"} ${label}${ok ? "" : ` — ${String(detail).slice(0, 300)}`}`);
}
async function refused(run: () => unknown): Promise<string> {
  try {
    await run();
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

const LOGIN = {
  participants: [
    { id: "u", label: "Student", actor: true },
    { id: "p", label: "Login page" },
    { id: "s", label: "Auth service" },
  ],
  steps: [
    { type: "message", from: "u", to: "p", text: "enter email and password" },
    { type: "message", from: "p", to: "s", text: "signIn(email, password)" },
    { type: "message", from: "s", to: "s", text: "compare the stored hash with the one given" },
    { type: "alt", text: "details correct" },
    { type: "reply", from: "s", to: "p", text: "session" },
    { type: "else", text: "details wrong" },
    { type: "reply", from: "s", to: "p", text: "error" },
    { type: "end" },
  ],
};

async function main() {
  const kind = (d: string) => classifyFigure(d);
  check("the UML diagrams are drawn", ["Use case diagram of the system", "Class diagram", "Sequence diagram for login", "Activity diagram for classifying photographs of leaves", "System architecture diagram", "Level 1 data flow diagram"].every((d) => kind(d) === "diagram"));
  check("a screenshot is never drawn, even of a diagram page", ["Screenshot of the login page", "Screenshot of the architecture diagram page"].every((d) => kind(d) === "evidence"));
  check("a sequence diagram is recognised", isSequenceDiagram("UML sequence diagram for login") && !isSequenceDiagram("Class diagram"));

  const text = sequenceSvg(LOGIN).svg;
  check("a sequence diagram has its participants, its frame and its guards", ["Student", "Login page", "Auth service", "alt", "details correct", "details wrong"].every((t) => text.includes(t)));
  const drawn = await drawSequence(LOGIN);
  check("…and becomes a picture", drawn.png.length > 5000, drawn.png.length);
  check("a message to nobody is refused", (await refused(() => parseSequence({ ...LOGIN, steps: [{ type: "message", from: "u", to: "zz", text: "x" }] }))) !== "");
  check("a frame left open is refused", /never closed/.test(await refused(() => parseSequence({ ...LOGIN, steps: LOGIN.steps.slice(0, -1) }))));

  const actor = cleanDot('digraph G { A [class="actor", label="Student", shape=box]; A->B; }');
  check("a use case actor keeps room for its stick figure", /class="actor"/.test(actor) && /labelloc=b/.test(actor), actor);
  // EC-00032's level 1 diagram: Graphviz reported success and left out two labelled lines drawn along one rank.
  const lost = await refused(() =>
    drawDot(`digraph G { rankdir=TB; node [shape=box]; C [label="Records"]; R [label="Researcher"];
 P1 [label="1.0 Prepare"]; P2 [label="2.0 Train"]; P3 [label="3.0 Rank"]; P4 [label="4.0 Predict"]; P5 [label="5.0 Analyse"]; P6 [label="6.0 Export"];
 node [shape=record]; D1 [label="D1|Prepared dataset"]; D2 [label="D2|Model file"];
 {rank=same; C; P1; D1;} {rank=same; P3; P2; D2;} {rank=same; P5; R; P4;}
 C->P1 [label="41 mouse\\nrecords"]; P1->D1 [label="labelled\\nrecords"]; D1->P2 [label="35 mice"]; P2->P3 [label="fitted model"]; P2->D2 [label="model and\\nevaluation"]; P3->D2 [label="SHAP ranking"]; D2->P4 [label="coefficients"];
 R->P4 [label="mouse values"]; R->P5 [label="study file"]; P4->P6 [label="predictions"]; P5->P6 [label="results"]; P6->R [label="files"]; }`),
  );
  check("a drawing that lost a labelled line is refused", /lost/.test(lost), lost || "drawn without complaint");

  const parsed = parseChapter("[H1] CHAPTER THREE\n[H1] DESIGN\n\n[H2] 3.1 Deployment\n\nFigure 3.2 is the deployment diagram. It shows three machines.\n\n[IMAGE: a/b.png | 300x200]\n\nFigure 3.2: Deployment diagram (Author, 2026)\n", 3);
  const fig = parsed.blocks.find((b) => b.kind === "figure");
  check("a sentence that opens with the figure's number is not its caption", fig?.kind === "figure" && fig.caption === "Figure 3.2: Deployment diagram (Author, 2026)", JSON.stringify(parsed.blocks));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
main();
