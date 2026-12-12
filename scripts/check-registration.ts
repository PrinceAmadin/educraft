/**
 * Project registration rules (11 Dec 2026): what may be ticked, the topics a
 * student may bring, the stage machine, when topics can be bought, and the
 * money at activation. No DB, no network.
 *
 *   npm run check:registration
 */
import type { RegistrationStage } from "@prisma/client";
import {
  MAX_REGISTRATION_SERVICES,
  REGISTRATION_SERVICE_CODES,
  activationPlan,
  approvedTopicProblem,
  canBuyTopics,
  cleanTopics,
  daysRegistered,
  isOpenRegistration,
  isRegistrationTemplate,
  mainRegistrationService,
  nextRegistrationStage,
  otherProjectTitle,
  registrationChoiceName,
  registrationChoices,
  registrationPicksProblem,
  registrationServicesOf,
  registrationTopicsProblem,
  toggleChoice,
} from "@/lib/registration/rules";
import { DEFAULT_CASHFLOW } from "@/lib/finance/cashflow-default";
import { expectedBucketAllocation, personLegs, workerLeg, type ProjectLegs } from "@/lib/finance/commission-config";
import { isCartable } from "@/lib/cart";
import { SUPPORTED_TEMPLATES, TEMPLATE_CHOICES, resolveTemplate } from "@/lib/intake-templates";
import { serviceDaysProblem } from "@/lib/validations/settings";

let failed = 0;
let count = 0;
function check(name: string, ok: boolean, got?: unknown) {
  count += 1;
  if (ok) return;
  failed += 1;
  console.error(`FAIL  ${name}`, got !== undefined ? JSON.stringify(got) : "");
}

// ── The service ──
check("recognised by its template, whatever the code", isRegistrationTemplate("project_registration") && !isRegistrationTemplate("academic_fyp") && !isRegistrationTemplate(null));
check("the template resolves", resolveTemplate("project_registration") === "project_registration");
check("every supported template can be chosen in Settings", SUPPORTED_TEMPLATES.every((t) => TEMPLATE_CHOICES.some((c) => c.value === t)), TEMPLATE_CHOICES);
check("a registration never goes in the cart", !isCartable({ pricingModel: "FIXED", basePrice: 1500, intakeFormTemplate: "project_registration" }));
check("a registration may have 0 days", serviceDaysProblem("project_registration", 0) === null);
check("any other service needs a day or more", serviceDaysProblem("academic_fyp", 0) !== null);

// ── Picks ──
const pick = (serviceCode: string) => ({ serviceCode });
check("nothing ticked is refused", registrationPicksProblem([]) !== null && registrationPicksProblem(null) !== null);
check("one project is fine", registrationPicksProblem([pick("FYP-FULL")]) === null);
check("undergraduate and postgraduate may both be ticked", REGISTRATION_SERVICE_CODES.includes("THESIS") && REGISTRATION_SERVICE_CODES.includes("FYP-FULL"));
check("codes are read in any case", registrationPicksProblem([pick(" fyp-full ")]) === null);
check("the same project twice is refused", registrationPicksProblem([pick("SEM"), pick("sem")]) !== null);
check("a service that cannot be registered is refused", registrationPicksProblem([pick("TOPIC")]) !== null);
check("too many is refused", registrationPicksProblem(REGISTRATION_SERVICE_CODES.slice(0, MAX_REGISTRATION_SERVICES + 1).map(pick)) !== null);

const fyp = registrationChoices({ serviceCode: "FYP-FULL", serviceName: "Final Year Project (Full)", basePrice: 75000, variants: [{ id: "da", name: "With Data Analysis", priceAddon: 20000 }] });
const [sem] = registrationChoices({ serviceCode: "SEM", serviceName: "Seminar Report", basePrice: 35000, variants: [] });
check("a project with an option is two lines, each at its own price", fyp.map((c) => `${c.label} ${c.price}`).join("|") === "Final Year Project (Full), without data analysis 75000|Final Year Project (Full), with data analysis 95000", fyp);
check("a project with no option is one plain line", sem.label === "Seminar Report" && sem.variantId === null && sem.key === "SEM", sem);
check("ticking the other option replaces the first and keeps its place", toggleChoice(toggleChoice([fyp[0]], sem), fyp[1]).map((c) => c.key).join() === "FYP-FULL:da,SEM");
check("ticking again unticks", toggleChoice([fyp[1], sem], fyp[1]).map((c) => c.key).join() === "SEM");
check("an unknown option keeps the plain name", registrationChoiceName("X", [{ id: "a", name: "With Y" }], "gone") === "X");

const stored = registrationServicesOf([
  { serviceId: "a", serviceCode: "FYP-FULL", serviceName: "Final year project", variantId: "", main: false },
  { serviceId: "b", serviceCode: "SEM", serviceName: "Seminar", variantId: "v", main: true, projectCode: "EC-00099" },
  "junk",
  { serviceId: 4 },
]);
check("stored rows read back, junk dropped", stored.length === 2 && stored[0].variantId === null && stored[1].projectCode === "EC-00099", stored);
check("exactly one main", stored.filter((s) => s.main).length === 1 && mainRegistrationService(stored)?.serviceCode === "SEM");
check("no main marked: the first is", mainRegistrationService(registrationServicesOf([{ serviceId: "a", serviceCode: "SEM" }, { serviceId: "b", serviceCode: "THESIS" }]))?.serviceCode === "SEM");
check("a bad value never throws", registrationServicesOf(null).length === 0 && mainRegistrationService([]) === null);

// ── Topics ──
const three = ["Effect of mobile banking on traders", "Hand hygiene among nurses in Benin", "Solar drying of cassava chips"];
check("three topics are enough", registrationTopicsProblem(three) === null);
check("two are not", registrationTopicsProblem(three.slice(0, 2)) !== null);
check("blanks and repeats do not count", registrationTopicsProblem([three[0], three[0].toUpperCase(), "", three[1]]) !== null);
check("a clipped topic is refused", registrationTopicsProblem([...three, "Banking"]) !== null);
check("more than ten is refused", registrationTopicsProblem(Array.from({ length: 11 }, (_, i) => `A long enough topic number ${i}`)) !== null);
check("topics are tidied", cleanTopics(["  a   b  ", null, "A B"]).join("|") === "a b");
check("an approved topic is typed in full", approvedTopicProblem("Banks") !== null && approvedTopicProblem(three[0]) === null && approvedTopicProblem("x".repeat(301)) !== null);

// ── Stages ──
const open: RegistrationStage[] = ["AWAITING_TOPIC", "TOPICS_UNAPPROVED", "TOPIC_SUBMITTED"];
check("the three waiting stages are open", open.every(isOpenRegistration) && !isOpenRegistration("ACTIVATED") && !isOpenRegistration("CLOSED") && !isOpenRegistration(null));
check("any open stage may take the approved topic", open.every((s) => nextRegistrationStage(s, "submit_topic") === "TOPIC_SUBMITTED"));
check("activation needs the approved topic", nextRegistrationStage("TOPIC_SUBMITTED", "activate") === "ACTIVATED" && nextRegistrationStage("AWAITING_TOPIC", "activate") === null && nextRegistrationStage("TOPICS_UNAPPROVED", "activate") === null);
check("an activated registration never moves again", (["submit_topic", "reopen", "activate", "close"] as const).every((a) => nextRegistrationStage("ACTIVATED", a) === null));
check("sent back to where they came from", nextRegistrationStage("TOPIC_SUBMITTED", "reopen", { withTopics: true }) === "TOPICS_UNAPPROVED" && nextRegistrationStage("TOPIC_SUBMITTED", "reopen") === "AWAITING_TOPIC");
check("a closed registration can only be reopened", nextRegistrationStage("CLOSED", "reopen") === "AWAITING_TOPIC" && nextRegistrationStage("CLOSED", "activate") === null && nextRegistrationStage("CLOSED", "submit_topic") === null);
check("an order that is not a registration has no moves", nextRegistrationStage(null, "submit_topic") === null);

// ── Buying topics ──
const base = { registrationStage: "AWAITING_TOPIC" as RegistrationStage, registeredWithTopics: false, topicStage: null };
check("a student with no topic may buy three", canBuyTopics(base));
check("never twice", !canBuyTopics({ ...base, topicStage: "TOPICS_DRAFTING" }));
check("never through the public link (they pay the registration fee only)", !canBuyTopics({ ...base, registeredWithTopics: true }));
check("not once the topic is in", !canBuyTopics({ ...base, registrationStage: "TOPIC_SUBMITTED" }));

// ── Activation's money ──
for (const percent of [45, 50, 70, 100]) {
  for (const price of [15_000, 70_000, 120_000]) {
    for (const credit of [1_500, 4_000]) {
      const [main, second] = activationPlan(
        [
          { serviceCode: "FYP-FULL", price, downpaymentPercent: percent },
          { serviceCode: "SEM", price: 20_000, downpaymentPercent: percent },
        ],
        credit,
      );
      const label = `${price} at ${percent}% with ${credit}`;
      check(`main: credit + downpayment + balance = the price (${label})`, main.credit + main.downpaymentAmount + main.balanceAmount === price, main);
      check(`main: the credit comes off the downpayment (${label})`, main.downpaymentAmount === Math.round((price * percent) / 100) - credit, main);
      check(`second: full downpayment, no credit (${label})`, second.credit === 0 && second.downpaymentAmount === Math.round(200 * percent) && second.downpaymentAmount + second.balanceAmount === 20_000, second);
    }
  }
}
const deposit: ProjectLegs = { price: 1_500, workerPayout: 0, ambassadorCommission: null, parentCommission: null, ambassadorId: "amb-1", topicDeposit: true };
check("the fee owes nobody a share", workerLeg(deposit, DEFAULT_CASHFLOW) === 0 && personLegs(deposit, DEFAULT_CASHFLOW).length === 0);
check("the fee sits in the Operations Reserve", expectedBucketAllocation(deposit, 1_500, DEFAULT_CASHFLOW).operationsReserve === 1_500);

// ── The other projects ──
const topic = "Effect of mobile banking on traders";
check("the proposal and the project share the topic", otherProjectTitle("FYP-FULL", { serviceCode: "FYP-PROP", serviceName: "Proposal" }, topic) === topic);
check("a seminar is on its own topic", otherProjectTitle("FYP-FULL", { serviceCode: "SEM", serviceName: "Seminar" }, topic) === "Seminar: topic to confirm");
check("days registered never go negative", daysRegistered(new Date(Date.now() + 1e9), new Date()) === 0 && daysRegistered(new Date(0), new Date(3 * 86_400_000)) === 3);

console.log(failed ? `${failed} of ${count} checks FAILED` : `All ${count} registration checks passed`);
process.exit(failed ? 1 : 0);
