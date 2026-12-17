/**
 * One-click QA ticks (16 Dec 2026): sections, "Tick all", and what still blocks an approval. No database.
 *
 *   npm run check:qa-ticks
 */
import { DELIVERY_CHECKLIST, DELIVERY_CHECK_GROUPS, allDeliveryChecksPassed, deliveryChecklistState, deliveryItemsFor } from "../src/lib/operations/qa-delivery-checklist";
import { combinedState, groupState, setAll, tickedHow, toggleGroup } from "../src/lib/operations/tick-groups";
import { qaChecklistSaveSchema, qaDecisionSchema } from "../src/lib/validations/operations";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

const ids = DELIVERY_CHECKLIST.map((i) => i.id);
const empty = deliveryChecklistState(null);

check("nothing ticked is empty", groupState(empty, ids) === "none");
check("one ticked is part-ticked", groupState({ ...empty, d1: true }, ids) === "some");
check("a section with no lines is empty, never full", groupState(empty, []) === "none");

for (const group of DELIVERY_CHECK_GROUPS) {
  const own = DELIVERY_CHECKLIST.filter((i) => i.group === group).map((i) => i.id);
  if (!own.length) continue;
  const on = toggleGroup(empty, own);
  check(`${group}: one click fills it`, groupState(on, own) === "all");
  check(`${group}: the other sections keep their ticks`, ids.filter((i) => !own.includes(i)).every((i) => !on[i]));
  check(`${group}: alone it does not allow approval`, !allDeliveryChecksPassed(on, DELIVERY_CHECKLIST));
  check(`${group}: a second click empties it`, groupState(toggleGroup(on, own), own) === "none");
  if (own.length > 1) check(`${group}: part-ticked is filled, not emptied`, groupState(toggleGroup({ ...empty, [own[0]]: true }, own), own) === "all");
}

const all = setAll(empty, ids, true);
check("Tick all allows approval", allDeliveryChecksPassed(all, DELIVERY_CHECKLIST));
check("one line unticked after Tick all stops approval", !allDeliveryChecksPassed({ ...all, d9: false }, DELIVERY_CHECKLIST));
check("Tick all leaves the input alone", !empty.d1);
check("both lists full is full", combinedState(["all", "all"]) === "all");
check("one list full is part-ticked", combinedState(["all", "none"]) === "some");
check("both empty is empty", combinedState(["none", "none"]) === "none");

for (const service of [
  { serviceCode: "PUB", intakeFormTemplate: "academic_publication" },
  { serviceCode: "ENT-PROJ", intakeFormTemplate: "academic_ent" },
  { serviceCode: "PPT", intakeFormTemplate: "design_presentation" },
  { serviceCode: "FMT", intakeFormTemplate: "formatting" },
  { serviceCode: "TP", intakeFormTemplate: "academic_termpaper" },
]) {
  const items = deliveryItemsFor(service);
  check(`${service.serviceCode}: its own list filled allows approval`, allDeliveryChecksPassed(setAll(empty, items.map((i) => i.id), true), items));
}

check("both lists save in one request", qaChecklistSaveSchema.safeParse({ checklist: { toc: true }, delivery: all }).success);
check("a decision may say Tick all was used", qaDecisionSchema.safeParse({ decision: "approve", notes: "", checklist: {}, delivery: all, tickedAll: true }).success);
check("a decision without it is still accepted", qaDecisionSchema.safeParse({ decision: "approve", delivery: all }).success);
check("the record says so", tickedHow(true).includes("Tick all") && tickedHow(false) === "" && tickedHow(undefined) === "");

if (failures.length) {
  console.error(`${failures.length} failed:\n${failures.map((f) => `  ✗ ${f}`).join("\n")}`);
  process.exit(1);
}
console.log(`check:qa-ticks — ${passed} checks passed`);
