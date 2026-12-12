/**
 * Where a service sits on the price list (tabs and section chosen on Settings >
 * Services, or automatic) and what deleting one does. No DB, no network.
 *
 *   npm run check:service-placement
 */
import {
  PLACEABLE_TABS,
  SERVICE_GROUPS,
  SERVICE_TABS,
  autoGroupKey,
  autoTabsFor,
  groupKeyFor,
  groupServices,
  hasFixedSection,
  parseTabs,
  placementToStore,
  servicesOnTab,
  tabsFor,
  turnaroundLabel,
  type PlacedService,
} from "@/lib/service-groups";
import { deleteOutcome, deleteProblem, deleteWarning } from "@/lib/service-delete";
import { createServiceFormSchema, updateServiceSchema } from "@/lib/validations/settings";

let failed = 0;
let count = 0;
function check(name: string, ok: boolean, got?: unknown) {
  count += 1;
  if (ok) return;
  failed += 1;
  console.error(`FAIL  ${name}`, got !== undefined ? JSON.stringify(got) : "");
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const svc = (serviceCode: string, extra: Partial<PlacedService> = {}): PlacedService => ({ serviceCode, category: "ACADEMIC", ...extra });

// ── Nothing chosen: every service stays where it was before this feature ──
const before: [string, string, string[]][] = [
  ["TOPIC", "topic", ["undergraduate", "postgraduate"]],
  ["FYP-FULL", "fyp", ["undergraduate"]],
  ["SEM", "fyp", ["undergraduate"]],
  ["BIZ-PROP", "fyp", ["undergraduate"]],
  ["PPT-FYP", "slides", ["undergraduate"]],
  ["THESIS", "postgraduate", ["postgraduate"]],
  ["PHD-THESIS", "postgraduate", ["postgraduate"]],
  ["PPT-PG", "pgslides", ["postgraduate"]],
  ["PUB", "publication", ["undergraduate", "postgraduate"]],
  ["FMT-UG", "formatting", ["undergraduate"]],
  ["EDFMT-PG", "pgformatting", ["postgraduate"]],
  ["FYP-CHAPTERS", "chapters", ["chapters"]],
  ["THESIS-CHAPTERS", "chapters", ["chapters"]],
  ["IT-REPORT", "it", []],
  ["LTR-APP", "letters", []],
  ["COMBO-PR", "combos", []],
];
for (const [code, group, tabs] of before) {
  check(`${code} section`, groupKeyFor(svc(code)) === group, groupKeyFor(svc(code)));
  check(`${code} tabs`, same(tabsFor(svc(code, { catalogueTabs: null })), tabs), tabsFor(svc(code)));
}
for (const tab of SERVICE_TABS) {
  const all = before.map(([c]) => svc(c));
  const old = all.filter((s) => tab.groups.includes(groupKeyFor(s))).map((s) => s.serviceCode);
  check(`${tab.key} tab lists what it did`, same(servicesOnTab(all, tab.key).map((s) => s.serviceCode), old), old);
}

// ── The registration: beside the topic page on both level tabs, whatever its code ──
const reg = svc("PROJECT-REGISTRATION", { intakeFormTemplate: "project_registration" });
check("registration section", groupKeyFor(reg) === "topic");
check("registration tabs", same(tabsFor(reg), ["undergraduate", "postgraduate"]), tabsFor(reg));
check("registration and topic share one heading", (() => {
  const g = groupServices(servicesOnTab([svc("TOPIC"), reg], "postgraduate"));
  return g.length === 1 && g[0].group.key === "topic" && g[0].services.length === 2;
})());
check("registration turnaround", turnaroundLabel(0) === "Same day" && turnaroundLabel(1) === "~1 day" && turnaroundLabel(7) === "~7 days");

// ── The founder's own choice ──
const all3 = svc("IT-REPORT", { catalogueTabs: ["undergraduate", "postgraduate", "chapters"] });
for (const t of PLACEABLE_TABS) check(`ticked into ${t.key}`, servicesOnTab([all3], t.key).length === 1);
check("always on All", servicesOnTab([all3, svc("SEM", { catalogueTabs: [] })], "all").length === 2);
check("unticked everywhere = All only", tabsFor(svc("SEM", { catalogueTabs: [] })).length === 0 && servicesOnTab([svc("SEM", { catalogueTabs: [] })], "undergraduate").length === 0);
check("own section", groupKeyFor(svc("SEM", { catalogueGroup: "academic" })) === "academic");
check("unknown section falls back", groupKeyFor(svc("SEM", { catalogueGroup: "nowhere" })) === "fyp");
check("the calculator keeps its section", groupKeyFor(svc("FYP-CHAPTERS", { catalogueGroup: "fyp" })) === "chapters" && hasFixedSection("fyp-chapters"));
check("the calculator can sit on another tab", servicesOnTab([svc("FYP-CHAPTERS", { catalogueTabs: ["undergraduate", "chapters"] })], "undergraduate").length === 1);
check("junk tabs dropped", same(parseTabs(["all", "postgraduate", 3]), ["postgraduate"]) && parseTabs("x") === null && parseTabs(null) === null);
check("a retired combo stays hidden unless placed", servicesOnTab([svc("COMBO-PR")], "all").length === 0 && servicesOnTab([svc("COMBO-PR", { catalogueTabs: ["undergraduate"] })], "all").length === 1);

// ── What is stored ──
check("same as automatic stores nothing", same(placementToStore(svc("TOPIC"), { tabs: ["undergraduate", "postgraduate"], group: "topic" }), { catalogueTabs: null, catalogueGroup: null }));
check("tick order does not matter", placementToStore(svc("TOPIC"), { tabs: ["postgraduate", "undergraduate"], group: "topic" }).catalogueTabs === null);
check("a change is stored", same(placementToStore(svc("TOPIC"), { tabs: ["undergraduate"], group: "academic" }), { catalogueTabs: ["undergraduate"], catalogueGroup: "academic" }));
check("no tabs is stored as none", same(placementToStore(svc("TOPIC"), { tabs: [], group: "topic" }).catalogueTabs, []));
check("a fixed section is never stored", placementToStore(svc("PHD-CHAPTERS"), { tabs: ["postgraduate"], group: "fyp" }).catalogueGroup === null);
for (const g of SERVICE_GROUPS) {
  for (const tabs of [[], ["undergraduate"], ["postgraduate", "chapters"], autoTabsFor(g.key)] as ("undergraduate" | "postgraduate" | "chapters")[][]) {
    const base = svc("SEM");
    const round = { ...base, ...placementToStore(base, { tabs, group: g.key }) };
    check(`round trip ${g.key}/${tabs.join("+")}`, groupKeyFor(round) === g.key && same(tabsFor(round), tabs), round);
  }
}
check("automatic section ignores the saved one", autoGroupKey(svc("SEM", { catalogueGroup: "academic" })) === "fyp");

// ── The form ──
const form = { serviceCode: "PROJECT-REGISTRATION", serviceName: "Project Registration", category: "ACADEMIC", basePrice: 1500, intakeFormTemplate: "project_registration", estimatedDays: 0, downpaymentPercentage: 100, tabs: ["undergraduate", "postgraduate"], section: "topic" };
check("form accepts tabs and section", createServiceFormSchema.safeParse(form).success);
check("form accepts no tabs", createServiceFormSchema.safeParse({ ...form, tabs: [] }).success);
check("form refuses an unknown tab", !createServiceFormSchema.safeParse({ ...form, tabs: ["all"] }).success);
check("form refuses an unknown section", !createServiceFormSchema.safeParse({ ...form, section: "nowhere" }).success);
check("an edit may leave placement out", updateServiceSchema.safeParse({ basePrice: 2000 }).success);

// ── Delete ──
check("never used: removed", deleteOutcome({ projects: 0, links: 0 }) === "REMOVED");
check("projects: kept hidden", deleteOutcome({ projects: 1, links: 0 }) === "ARCHIVED");
check("links already sent: kept hidden", deleteOutcome({ projects: 0, links: 2 }) === "ARCHIVED");
const free = { name: "Seminar Report", pricedFromIt: [], waitingProjects: [], atCheckout: 0 };
check("nothing in the way", deleteProblem(free) === null);
check("another price depends on it", (deleteProblem({ ...free, pricedFromIt: ["Combo A"] }) ?? "").includes("Combo A"));
check("a registration waits on it", (deleteProblem({ ...free, waitingProjects: ["EC-00040"] }) ?? "").includes("EC-00040 is waiting"));
check("long lists are cut", (deleteProblem({ ...free, waitingProjects: ["1", "2", "3", "4", "5", "6"] }) ?? "").includes("and 2 more"));
check("someone is paying", deleteProblem({ ...free, atCheckout: 1 }) !== null);
check("warning names what happens", deleteWarning(0).includes("cannot be undone") && deleteWarning(1).includes("1 project used") && deleteWarning(3).includes("3 projects used"));

if (failed) {
  console.error(`\n${failed} of ${count} checks failed`);
  process.exit(1);
}
console.log(`All ${count} service placement checks pass`);
