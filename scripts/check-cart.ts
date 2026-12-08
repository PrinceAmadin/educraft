/**
 * Proves the cart rules with no database:
 *
 *   npm run check:cart
 *
 * The founder's case: a master's dissertation, three papers drawn from it, and
 * two CVs. One checkout charges the dissertation's and the CVs' downpayments;
 * the papers wait for the dissertation and bill their own later.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cartProblem,
  cartTotals,
  decodeCart,
  encodeCart,
  isReportService,
  maxCopies,
  normalizeLine,
  unitLabel,
  waitingLineHold,
  type CartLine,
  type CartService,
} from "../src/lib/cart";
import { intakeBasePrice } from "../src/lib/chapter-pricing";
import { computePrice } from "../src/lib/pricing";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

const svc = (code: string, basePrice: number, more: Partial<CartService> = {}): CartService => ({
  serviceCode: code,
  serviceName: code,
  basePrice,
  pricingModel: "FIXED",
  intakeFormTemplate: "academic_seminar",
  downpaymentPercentage: 45,
  allowsQuantity: false,
  maxQuantity: 1,
  variants: [],
  ...more,
});

const services: CartService[] = [
  svc("MSC", 120_000, { intakeFormTemplate: "academic_fyp", variants: [{ id: "msc-da", name: "With Data Analysis", priceAddon: 40_000 }] }),
  svc("PUB", 20_000, { intakeFormTemplate: "academic_publication", allowsQuantity: true, maxQuantity: 5, variants: [{ id: "pub-out", name: "Outside report", priceAddon: 5_000 }] }),
  svc("CV", 10_000, { intakeFormTemplate: "career_cv", allowsQuantity: true, maxQuantity: 3 }),
  svc("FYP-CHAPTERS", 75_000, { intakeFormTemplate: "academic_fyp" }),
  svc("EDIT", 0, { pricingModel: "VARIABLE", intakeFormTemplate: "editing" }),
  svc("TOPIC", 2_500, { intakeFormTemplate: "academic_topic" }),
];

// ── The founder's order ──
const order: CartLine[] = [
  { serviceCode: "MSC", quantity: 1 },
  { serviceCode: "PUB", quantity: 1, papers: 3, after: "MSC" },
  { serviceCode: "CV", quantity: 2 },
];
check("founder's order is valid", cartProblem(order, services) === null, cartProblem(order, services));
const t = cartTotals(order, services);
check("4 projects: dissertation, papers, 2 CVs", t.units.length === 4, t.units.length);
check("papers are one project with 3 papers", t.units[1].papers === 3 && t.units[1].of === 1);
check("papers wait for the dissertation", t.units[1].afterIndex === 0, t.units[1].afterIndex);
check("everything else starts now", [0, 2, 3].every((i) => t.units[i].afterIndex === null));
const pubPrice = intakeBasePrice({ serviceCode: "PUB", basePrice: 20_000, variantAddon: 0, chapters: [], papers: 3 });
check("papers priced on the ladder", t.units[1].total === pubPrice && pubPrice === 52_000, pubPrice);
check("CV copies priced each", t.units[2].total === 10_000 && t.units[3].total === 10_000);
check("due now = 45% of dissertation + 2 CVs", t.dueNow === 54_000 + 4_500 + 4_500, t.dueNow);
check("due later = 45% of the papers", t.dueLater === computePrice({ basePrice: 52_000, downpaymentPercentage: 45 }).downpaymentAmount, t.dueLater);
check("total is every line", t.total === 120_000 + 52_000 + 20_000, t.total);
check("labels", unitLabel(t.units[1]) === "PUB (3 papers)" && unitLabel(t.units[3]) === "CV (2 of 2)" && unitLabel(t.units[0]) === "MSC");

// ── Options and quantities ──
const da = cartTotals([{ serviceCode: "MSC", quantity: 1, variantId: "msc-da" }], services);
check("an option adds its amount", da.units[0].total === 160_000, da.units[0].total);
check("publication is never copies", maxCopies(services[1]) === 1);
check("a service without quantity is one", maxCopies(services[0]) === 1);
check("quantity capped by the service", maxCopies(services[2]) === 3);
check("too many copies refused", cartProblem([{ serviceCode: "CV", quantity: 4 }], services) !== null);
check("a second copy of a one-only service refused", cartProblem([{ serviceCode: "MSC", quantity: 2 }], services) !== null);
check("normalize clamps copies", normalizeLine({ serviceCode: "CV", quantity: 9 }, services[2]).quantity === 3);
check("normalize drops unknown option", normalizeLine({ serviceCode: "CV", quantity: 1, variantId: "nope" }, services[2]).variantId === undefined);
check("normalize clamps papers", normalizeLine({ serviceCode: "PUB", quantity: 1, papers: 40 }, services[1]).papers === 6);

// ── Refusals ──
check("empty cart refused", cartProblem([], services) !== null);
check("same service twice refused", cartProblem([{ serviceCode: "CV", quantity: 1 }, { serviceCode: "CV", quantity: 1 }], services) !== null);
check("unknown service refused", cartProblem([{ serviceCode: "NOPE", quantity: 1 }], services) !== null);
check("variable price refused", cartProblem([{ serviceCode: "EDIT", quantity: 1 }], services) !== null);
check("topic package refused", cartProblem([{ serviceCode: "TOPIC", quantity: 1 }], services) !== null);
check("chapters needed", cartProblem([{ serviceCode: "FYP-CHAPTERS", quantity: 1, chapters: [] }], services) !== null);
check("chapters accepted", cartProblem([{ serviceCode: "FYP-CHAPTERS", quantity: 1, chapters: [1, 2] }], services) === null);
check("papers out of range refused", cartProblem([{ serviceCode: "PUB", quantity: 1, papers: 7 }], services) !== null);
check("waiting needs the report in the cart", cartProblem([{ serviceCode: "PUB", quantity: 1, after: "MSC" }], services) !== null);
check("waiting on a non-report refused", cartProblem([{ serviceCode: "CV", quantity: 1 }, { serviceCode: "PUB", quantity: 1, after: "CV" }], services) !== null);
check("only publication waits", cartProblem([{ serviceCode: "MSC", quantity: 1 }, { serviceCode: "CV", quantity: 1, after: "MSC" }], services) !== null);
check("waiting papers carry no outside premium", cartProblem([{ serviceCode: "MSC", quantity: 1 }, { serviceCode: "PUB", quantity: 1, after: "MSC", variantId: "pub-out" }], services) !== null);
check("a chapter order is not a report to wait for", !isReportService(services[3]) && isReportService(services[0]));
check("seven lines refused", cartProblem(Array.from({ length: 7 }, (_, i) => ({ serviceCode: `X${i}`, quantity: 1 })), services) !== null);

// ── The URL round trip ──
const withChapters: CartLine[] = [...order, { serviceCode: "FYP-CHAPTERS", quantity: 1, chapters: [1, 3] }];
const back = decodeCart(encodeCart(withChapters));
check("encode/decode round trip", JSON.stringify(back) === JSON.stringify(withChapters), back);
check("junk decodes to nothing", decodeCart("<script>*1").length === 0 && decodeCart("").length === 0 && decodeCart(null).length === 0);
check("bad quantity decodes to 1", decodeCart("CV*abc")[0].quantity === 1);

// ── Waiting lines ──
const hold = (status: string, waits = true, parent = true) =>
  waitingLineHold({ waitsForParent: waits, parent: parent ? { projectId: "EC-00001", status } : null });
check("held while the report is being written", hold("IN_PROGRESS") !== null && hold("IN_QA_REVIEW") !== null && hold("REVISION_NEEDED") !== null);
check("held message names the report", (hold("IN_PROGRESS") ?? "").includes("EC-00001"));
check("free once the report is approved", ["APPROVED", "BALANCE_VERIFIED", "DELIVERED", "SUPERVISOR_CORRECTIONS", "COMPLETED"].every((s) => hold(s) === null));
check("a line that does not wait is never held", hold("NEW", false) === null);
check("a removed report holds nothing", hold("NEW", true, false) === null);

// ── Staff recording a bank transfer by hand (founder, 8 Dec 2026: blocked too) ──
const staffHold = (status: string) =>
  waitingLineHold({ waitsForParent: true, parent: { projectId: "EC-00001", status } }, "staff");
const statuses = ["NEW", "IN_PROGRESS", "IN_QA_REVIEW", "REVISION_NEEDED", "APPROVED", "BALANCE_VERIFIED", "DELIVERED", "SUPERVISOR_CORRECTIONS", "COMPLETED"];
check("staff are held exactly when the client is", statuses.every((s) => (staffHold(s) === null) === (hold(s) === null)));
check("the staff message names the report and says when", (staffHold("IN_PROGRESS") ?? "").includes("EC-00001") && /recorded once/.test(staffHold("IN_PROGRESS") ?? ""));
{
  // Every hand-recorded payment (project page, revenue tracker) goes through these two.
  const src = readFileSync(join(__dirname, "../src/lib/services/projects.ts"), "utf8");
  const body = (name: string) => src.slice(src.indexOf(`export async function ${name}(`), src.indexOf("\nexport ", src.indexOf(`export async function ${name}(`) + 10));
  for (const name of ["markPaymentPaid", "verifyPayment"]) {
    const b = body(name);
    check(`${name} refuses a waiting line's downpayment`, b.includes('waitingLineHold(') && b.includes('"staff"') && b.includes("parentProject: { select: { projectId: true, status: true } }"));
  }
}

if (failures.length) {
  console.error(`check:cart — ${failures.length} failed, ${passed} passed`);
  for (const f of failures) console.error("  ✗ " + f);
  process.exit(1);
}
console.log(`check:cart — all ${passed} passed`);
