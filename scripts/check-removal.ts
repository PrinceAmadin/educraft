/**
 * npm run check:removal — the rules for removing an ambassador and resting
 * their slot (no DB).
 */
import { SLOT_REST_DAYS, slotIsResting, slotReopensAt, isPaused, REMOVAL_TEXT } from "../src/lib/ambassadors/removal";

let fails = 0;
function eq(name: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fails++;
    console.error(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}
const DAY = 86_400_000;
const now = new Date("2026-12-05T12:00:00Z");

eq("rest is 30 days", SLOT_REST_DAYS, 30);
eq("never emptied = free", slotIsResting(null, now), false);
eq("no date, no reopen", slotReopensAt(null), null);
eq("emptied today rests", slotIsResting(now, now), true);
eq("emptied 29 days ago rests", slotIsResting(new Date(now.getTime() - 29 * DAY), now), true);
eq("emptied 30 days ago is free", slotIsResting(new Date(now.getTime() - 30 * DAY), now), false);
eq("emptied 90 days ago is free", slotIsResting(new Date(now.getTime() - 90 * DAY), now), false);
eq("reopens 30 days on", slotReopensAt(now)!.toISOString(), new Date(now.getTime() + 30 * DAY).toISOString());

for (const s of ["Suspended", "Paused", "Lapsed"]) eq(`${s} is paused`, isPaused(s), true);
for (const s of ["Active", "Terminated"]) eq(`${s} is not paused`, isPaused(s), false);

eq("slot sentence names the slot", REMOVAL_TEXT.removeSlot("EduCraftA-047", "4 Jan 2027").includes("EduCraftA-047"), true);
eq("one sub", REMOVAL_TEXT.removeSubs(1).includes("1 sub-ambassador stay"), true);
eq("two subs", REMOVAL_TEXT.removeSubs(2).includes("2 sub-ambassadors"), true);

if (fails) {
  console.error(`${fails} removal check(s) failed`);
  process.exit(1);
}
console.log("Removal and slot-rest rules hold.");
