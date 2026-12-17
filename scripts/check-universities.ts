/** Universities: the list, matching what people type, and what approval accepts (no DB). */
import { UNIVERSITIES } from "../prisma/universities";
import {
  findListedUniversity,
  normaliseUniversity,
  suggestShortName,
  suggestUniversity,
  universityMatchesQuery,
} from "../src/lib/universities";
import { approveApplicationSchema } from "../src/lib/validations/application";

let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean) => {
  if (ok) passed++;
  else {
    failed++;
    console.error(`  FAIL ${name}`);
  }
};
const list = UNIVERSITIES.map((u) => ({ ...u, id: u.abbreviation }));
const exact = (t: string) => findListedUniversity(t, list)?.id ?? null;
const guess = (t: string) => suggestUniversity(t, list)?.id ?? null;

check("short names are unique", new Set(list.map((u) => u.abbreviation)).size === list.length);
check("names are unique", new Set(list.map((u) => normaliseUniversity(u.name))).size === list.length);
check("every school finds itself", list.every((u) => exact(u.name) === u.id && exact(u.abbreviation) === u.id));

check("case and punctuation", exact("federal university of technology akure") === "FUTA");
check("& and 'uni'", exact("Lagos State Uni of Science & Technology") === "LASUSTECH");
check("apostrophes", exact("Redeemers University") === "RUN");
check("a former name", exact("Samuel Adegboyega University") === "GVU");
check("an unlisted school is not linked", exact("Federal University Wukari") === null);
check("blank", exact("  ") === null && guess("") === null);

check("a town after the name is suggested", guess("Adekunle ajasin University akungba akoko") === "AAUA");
check("...but never linked unseen", exact("Adekunle ajasin University akungba akoko") === null);
check("a different school with a longer name", guess("Lagos State University of Education") === null);
check("the longest name wins", guess("Lagos State University of Science and Technology Ikorodu") === "LASUSTECH");
check("a listed name in the middle of another", guess("Western University of Delta, Agbor") === null);

const find = (q: string) => list.filter((u) => universityMatchesQuery(u, q)).map((u) => u.id);
check("picker: former name", find("adegboyega").includes("GVU"));
check("picker: without the comma", find("technology akure").includes("FUTA"));
check("picker: short name", find("uniuyo").includes("UNIUYO"));
check("picker: nothing", find("zzz").length === 0);

check("short name suggested", suggestShortName("Federal University of Wukari", ["UI"]) === "FUW");
check("a taken short name is not suggested", suggestShortName("Covenant University", ["CU"]) === "");

const add = { name: "Federal University Wukari", abbreviation: "fuwukari", type: "FEDERAL", state: "Taraba" };
const ok = approveApplicationSchema.safeParse({ newUniversity: add });
check("approval accepts a new school, short name in capitals", ok.success && ok.data.newUniversity?.abbreviation === "FUWUKARI");
check("approval with nothing to add", approveApplicationSchema.safeParse({}).success);
check("an unknown state is refused", !approveApplicationSchema.safeParse({ newUniversity: { ...add, state: "Accra" } }).success);
check("a missing short name is refused", !approveApplicationSchema.safeParse({ newUniversity: { ...add, abbreviation: "" } }).success);
check("both at once is refused", !approveApplicationSchema.safeParse({ universityId: "x", newUniversity: add }).success);

console.log(`${passed} passed, ${failed} failed (${list.length} universities)`);
process.exit(failed ? 1 : 0);
