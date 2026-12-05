/**
 * npm run check:call-name — what HQ calls a person (src/lib/call-name.ts) and
 * the order form's login wording (src/lib/intake-account.ts). No DB.
 */
import { callName, lastNameWord, validatePreferredName } from "../src/lib/call-name";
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

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("Call-name and order-form login rules hold.");
