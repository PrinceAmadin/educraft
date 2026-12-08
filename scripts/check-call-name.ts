/**
 * npm run check:call-name — what HQ calls a person (src/lib/call-name.ts) and
 * the order form's login wording (src/lib/intake-account.ts). No DB.
 */
import {
  callName,
  cleanNamePart,
  composeFullName,
  isValidNamePart,
  lastNameWord,
  namesFromParts,
  sameNameWords,
  validatePreferredName,
} from "../src/lib/call-name";
import { intakeSubmitSchema } from "../src/lib/validations/intake";
import { ambassadorApplicationSchema } from "../src/lib/validations/application";
import { workerRegistrationSchema } from "../src/lib/validations/worker-application";
import { createProjectSchema } from "../src/lib/validations/projects";
import { firstName } from "../src/lib/utils";
import { greetingName } from "../src/lib/whatsapp";
import { fillWelcomeMessage, ambassadorIdLabel, DEFAULT_WELCOME_MESSAGE, validateWelcomeTemplate } from "../src/lib/ambassadors/welcome-message";
import { INTAKE_ACCOUNT_TEXT, INTAKE_PASSWORD_MIN } from "../src/lib/intake-account";

let failed = 0;
function eq(label: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failed++;
    console.error(`FAIL ${label}\n     got ${JSON.stringify(got)}\n  wanted ${JSON.stringify(want)}`);
  }
}

// The stored answer always wins, whichever order the full name was typed in.
eq("preferred wins (given first)", callName("Prince Amadin", "Prince"), "Prince");
eq("preferred wins (surname first)", callName("Amadin Prince", "Prince"), "Prince");
eq("preferred softened", callName("x", "PRAISE"), "Praise");
// Without an answer: the last word (surname-first convention).
eq("fallback last word", callName("Amadin Prince"), "Prince");
eq("fallback three words", callName("Igbinovia Efosa Timothy"), "Timothy");
eq("fallback caps", callName("KELVIN JANUARIUS IKPEMINOGHENA"), "Ikpeminoghena");
eq("one word", callName("Funmilola"), "Funmilola");
eq("empty -> fallback", callName("  ", null, "there"), "there");
eq("blank preferred ignored", callName("Amadin Prince", "   "), "Prince");
eq("lastNameWord", lastNameWord("Eddy-Igbinedion Osamagbe Prosper"), "Prosper");
eq("firstName delegates", firstName("Amadin Prince", "there", null), "Prince");
eq("firstName preferred", firstName("Amadin Prince", "there", "Pee"), "Pee");
eq("greetingName delegates", greetingName("OYEWOLE Tunde"), "Tunde");
eq("greetingName preferred", greetingName("OYEWOLE Tunde", "Tunde"), "Tunde");

// Validation.
eq("valid", validatePreferredName("  Chiamaka  "), { ok: true, value: "Chiamaka" });
eq("valid hyphen", validatePreferredName("Mary-Jane").ok, true);
eq("valid apostrophe", validatePreferredName("O'Neil").ok, true);
eq("caps softened", validatePreferredName("DANIEL"), { ok: true, value: "Daniel" });
eq("empty refused", validatePreferredName("").ok, false);
eq("digits refused", validatePreferredName("Dan1").ok, false);
eq("link refused", validatePreferredName("http://x").ok, false);
eq("too long refused", validatePreferredName("a".repeat(41)).ok, false);

// The welcome message greets by the call name and uses a Core/Sub link as is.
const base = { fullName: "Praise Oselumen Ighodalo", slotCode: "076", siteUrl: "https://x.app", welcomePageUrl: "https://x.app/ambassador-group/t" };
eq("welcome fallback", fillWelcomeMessage("Hi {AMBASSADOR}", base), "Hi Ighodalo");
eq("welcome preferred", fillWelcomeMessage("Hi {AMBASSADOR}", { ...base, preferredName: "Praise" }), "Hi Praise");
eq("welcome general link", fillWelcomeMessage("{AMBASSADOR_LINK}", base), "https://x.app/EduCraftA/076");
eq("welcome core link", fillWelcomeMessage("{AMBASSADOR_LINK}", { ...base, slotCode: "ECCA-001", linkPath: "/ECCA/ECCA-001" }), "https://x.app/ECCA/ECCA-001");
eq("id label general", ambassadorIdLabel("076"), "EduCraftA-076");
eq("id label core", ambassadorIdLabel("ECCA-001"), "ECCA-001");
eq("id label sub", ambassadorIdLabel("ECSA-001-002"), "ECSA-001-002");

// The sender is whoever sends it, never a name typed into the default.
eq("default has no typed sender", /Ayomidele|Head of Growth/.test(DEFAULT_WELCOME_MESSAGE), false);
eq("sender filled", fillWelcomeMessage("{SENDER_NAME}, {SENDER_TITLE}", { ...base, sender: { name: "Prince", title: "CEO" } }), "Prince, CEO");
eq("sender missing", fillWelcomeMessage("{SENDER_NAME}", base), "The EduCraft team");
eq("sender placeholders allowed", validateWelcomeTemplate("Hi {SENDER_NAME} {SENDER_TITLE} {WELCOME_PAGE}").ok, true);

// The form's login wording names the real minimum.
eq("min in hint", INTAKE_ACCOUNT_TEXT.passwordHint.includes(String(INTAKE_PASSWORD_MIN)), true);
eq("no jargon", /\b(AI|QA|worker|internal)\b/i.test(Object.values(INTAKE_ACCOUNT_TEXT).filter((v) => typeof v === "string").join(" ")), false);

// Surname / first name / middle name (founder, 6 Dec 2026).
eq("compose surname first", composeFullName({ surname: "Amadin", firstName: "Prince", middleName: "Osas" }), "Amadin Prince Osas");
eq("compose no middle", composeFullName({ surname: "Amadin", firstName: "Prince", middleName: "" }), "Amadin Prince");
eq("compose null middle", composeFullName({ surname: "Amadin", firstName: "Prince", middleName: null }), "Amadin Prince");
eq("compose spaces + caps", composeFullName({ surname: "  IGBINOVIA ", firstName: "efosa", middleName: " TIMOTHY " }), "Igbinovia Efosa Timothy");
eq("lower hyphenated", cleanNamePart("eddy-igbinedion"), "Eddy-Igbinedion");
eq("mixed case kept", cleanNamePart("McDonald"), "McDonald");
eq("clean part", cleanNamePart("  Mary   JANE "), "Mary Jane");
eq("part valid hyphen", isValidNamePart("Eddy-Igbinedion"), true);
eq("part valid apostrophe", isValidNamePart("O'Neil"), true);
eq("part digits refused", isValidNamePart("Prince2"), false);
eq("part empty refused", isValidNamePart("   "), false);
eq("part too long refused", isValidNamePart("a".repeat(41)), false);
const n = namesFromParts({ surname: "OYEWOLE", firstName: "TUNDE", middleName: "" });
eq("names: full", n.fullName, "Oyewole Tunde");
eq("names: preferred = first", n.preferredName, "Tunde");
eq("names: middle null", n.middleName, null);
eq("greeting is the first name", callName(n.fullName, n.preferredName), "Tunde");
eq("greeting with middle", callName(composeFullName({ surname: "Amadin", firstName: "Prince", middleName: "Osas" }), "Prince"), "Prince");
eq("same words any order", sameNameWords("Prince Amadin", "AMADIN prince"), true);
eq("same words differ", sameNameWords("Prince Amadin", "Prince Osas Amadin"), false);
eq("same words empty", sameNameWords("", ""), false);

// Every sign-up schema composes the name on the server; what the browser sent is replaced.
const person = {
  surname: "amadin",
  firstName: "Prince",
  middleName: "",
  fullName: "Hacked Name",
  preferredName: "Boss",
  phone: "08012345678",
  email: "qa@example.com",
};
const intake = intakeSubmitSchema.safeParse({
  ...person,
  template: "academic_seminar",
  serviceCode: "SEM",
  universityId: "u1",
  department: "Computer Science",
  projectTitle: "A seminar",
  agreeTerms: true,
});
eq("intake parses", intake.success, true);
if (intake.success) {
  eq("intake fullName composed", intake.data.fullName, "Amadin Prince");
  eq("intake preferredName = first", intake.data.preferredName, "Prince");
}
eq(
  "intake needs a first name",
  intakeSubmitSchema.safeParse({ ...person, firstName: "", template: "academic_seminar", serviceCode: "SEM", universityId: "u1", department: "CS", agreeTerms: true }).success,
  false
);
const amb = ambassadorApplicationSchema.safeParse({
  ...person,
  password: "password1",
  confirmPassword: "password1",
  universityId: "u1",
  bankName: "GTBank",
  accountNumber: "0123456789",
  accountName: "Amadin Prince",
  agreeTerms: true,
});
eq("ambassador parses", amb.success, true);
if (amb.success) eq("ambassador composed", [amb.data.fullName, amb.data.preferredName], ["Amadin Prince", "Prince"]);
const wk = workerRegistrationSchema.safeParse({ ...person, middleName: "Osas", password: "password1" });
eq("worker parses", wk.success, true);
if (wk.success) eq("worker composed", [wk.data.fullName, wk.data.preferredName], ["Amadin Prince Osas", "Prince"]);
const admin = createProjectSchema.safeParse({
  clientMode: "new",
  surname: "Amadin",
  firstName: "Prince",
  phone: "08012345678",
  universityId: "u1",
  department: "CS",
  level: "400",
  serviceId: "s1",
  projectTitle: "A project",
});
eq("admin new client parses", admin.success, true);
if (admin.success) eq("admin composed", admin.data.fullName, "Amadin Prince");
eq(
  "admin new client needs a surname",
  createProjectSchema.safeParse({ clientMode: "new", firstName: "Prince", phone: "08012345678", universityId: "u1", department: "CS", level: "400", serviceId: "s1", projectTitle: "A project" }).success,
  false
);

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("Call-name and order-form login rules hold.");
