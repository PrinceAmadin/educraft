/**
 * Phase 3 step 2: the tier utilities are pure, so they are proven here
 * without a database. `npm run check:tiers`.
 */
import { activityStatus, ambassadorTier, buildReferralCode, calculateTier, conversionsTillNextTier, isEligibleForSubTeam, percentLabel, platinumBonusClientCount, platinumByOffice, subTeamThresholdLabel, tierLadderRows, tierProgress, tierProgressFor, tierProgressPercent, tierRate, toNextTier, TOP_TIER, topTierMinConversions } from "../src/lib/ambassadors/tier-utils";
import { buildExecIndex, execForRecord, execRoleForRecord } from "../src/lib/executive-identity";
import { ambassadorTotalRate, calculateAmbassadorSplit, nairaPercent, personLegs } from "../src/lib/finance/commission-config";
import { DEFAULT_CASHFLOW } from "../src/lib/finance/cashflow-default";
import { badgesFor as badgesForLadder, isBackFromDormant, isPromotion, type BadgeInput } from "../src/lib/ambassadors/badges";

const S = DEFAULT_CASHFLOW;
const T = S.tiers;
const badgesFor = (input: BadgeInput) => badgesForLadder(input, T);
import { leaderboardMessage, spotlightMessage } from "../src/lib/ambassadors/spotlight";
import { isoWeekKey, weekStart } from "../src/lib/ambassadors/weeks";

let failures = 0;
function expect(label: string, actual: unknown, wanted: unknown) {
  const a = JSON.stringify(actual);
  const w = JSON.stringify(wanted);
  if (a !== w) {
    failures++;
    console.log(`FAIL ${label}\n     got    ${a}\n     wanted ${w}`);
  }
}

// Thresholds from the spec: 0–5 Bronze, 6–15 Silver, 16–30 Gold, 31+ Platinum.
for (const [n, tier] of [
  [0, "BRONZE"], [5, "BRONZE"], [6, "SILVER"], [15, "SILVER"], [16, "GOLD"], [30, "GOLD"], [31, "PLATINUM"], [200, "PLATINUM"], [-3, "BRONZE"],
] as const) {
  expect(`calculateTier(${n})`, calculateTier(n, T), tier);
}
expect("rates follow the structure", [tierRate("BRONZE", T), tierRate("SILVER", T), tierRate("GOLD", T), tierRate("PLATINUM", T)], [0.1, 0.12, 0.15, 0.15]);

// Distance to the next tier.
for (const [n, left] of [[0, 6], [5, 1], [6, 10], [15, 1], [16, 15], [30, 1], [31, null], [40, null]] as const) {
  expect(`conversionsTillNextTier(${n})`, conversionsTillNextTier(n, T), left);
}
expect("progress through Bronze at 3", tierProgressPercent(3, T), 50);
expect("progress at Platinum", tierProgressPercent(31, T), 100);

// Labels derived from the structure (no figures typed into components).
expect("sub-team threshold label", subTeamThresholdLabel(T), "Silver (6 conversions)");
expect("percent labels", [percentLabel(ambassadorTotalRate(S)), percentLabel(personLegs({ price: 100, workerPayout: 40, ambassadorCommission: 15, parentCommission: null, ambassadorId: "a" }, S).find((l) => l.role === "HOG")!.ratePercent / 100), percentLabel(0.12)], ["15%", "3%", "12%"]);
expect("the portal's ladder rows", tierLadderRows(T).map((r) => `${r.label}:${r.minPayingClients}:${r.rate}`), ["Bronze:0:10", "Silver:6:12", "Gold:16:15", "Platinum:31:15"]);
expect("portal progress from the stored tier", tierProgress("SILVER", 9, T), { current: "SILVER", currentLabel: "Silver", next: "GOLD", nextLabel: "Gold", payingClients: 9, toNext: 7, percent: 30, eligibleForPromotion: false });
expect("a count above the stored tier is eligible for promotion", tierProgress("BRONZE", 8, T).eligibleForPromotion, true);

// A different ladder (published later) moves every threshold and rate with it.
const wider = T.map((t) => (t.key === "SILVER" ? { ...t, minConversions: 4, ratePercent: 11 } : t.key === "BRONZE" ? { ...t, maxConversions: 3 } : t));
expect("a new ladder: Silver from 4 at 11%", [calculateTier(4, wider), tierRate("SILVER", wider), conversionsTillNextTier(2, wider)], ["SILVER", 0.11, 2]);

// Sub-teams from Silver up.
expect("Bronze cannot activate a sub-team", isEligibleForSubTeam("BRONZE"), false);
expect("Silver can", isEligibleForSubTeam("SILVER"), true);
expect("Gold can", isEligibleForSubTeam("GOLD"), true);
expect("Platinum can", isEligibleForSubTeam("PLATINUM"), true);

// The 15% rule, from the same config the payout engine uses.
for (const [subTier, subPct, corePct] of [["BRONZE", 10, 5], ["SILVER", 12, 3], ["GOLD", 15, 0], ["PLATINUM", 15, 0]] as const) {
  const split = calculateAmbassadorSplit(tierRate(subTier, T), S);
  expect(`sub at ${subTier}: sub ${subPct}% + core ${corePct}% = 15%`, [Math.round(split.subRate * 100), Math.round(split.coreOverride * 100)], [subPct, corePct]);
  expect(`sub at ${subTier}: total is 15%`, Math.round((split.subRate + split.coreOverride) * 100), Math.round(ambassadorTotalRate(S) * 100));
}
expect("Bronze sub on ₦70,000: sub ₦7,000 + core ₦3,500 = ₦10,500", [nairaPercent(70000, 0.1), nairaPercent(70000, 0.05), nairaPercent(70000, 0.1) + nairaPercent(70000, 0.05)], [7000, 3500, 10500]);
expect("Gold sub on ₦70,000: sub ₦10,500 + core ₦0", [nairaPercent(70000, 0.15), nairaPercent(70000, 0)], [10500, 0]);

// Activity from dates.
const now = new Date("2026-09-24T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
expect("conversion 3 days ago → Active", activityStatus({ lastConversionAt: daysAgo(3), createdAt: daysAgo(200), lifetimeConversions: 4 }, now), "ACTIVE");
expect("conversion 45 days ago → Dormant", activityStatus({ lastConversionAt: daysAgo(45), createdAt: daysAgo(200), lifetimeConversions: 4 }, now), "DORMANT");
expect("conversion 61 days ago → Inactive", activityStatus({ lastConversionAt: daysAgo(61), createdAt: daysAgo(200), lifetimeConversions: 4 }, now), "INACTIVE");
expect("joined 10 days ago, nothing yet → New", activityStatus({ lastConversionAt: null, createdAt: daysAgo(10), lifetimeConversions: 0 }, now), "NEW");
expect("joined 90 days ago, nothing ever → Inactive", activityStatus({ lastConversionAt: null, createdAt: daysAgo(90), lifetimeConversions: 0 }, now), "INACTIVE");
// Never converted: timed from joining, so "Inactive" always means 60+ days without a conversion.
expect("joined 45 days ago, never converted → Dormant (not yet 60 days)", activityStatus({ lastConversionAt: null, createdAt: daysAgo(45), lifetimeConversions: 0 }, now), "DORMANT");
expect("joined 61 days ago, never converted → Inactive", activityStatus({ lastConversionAt: null, createdAt: daysAgo(61), lifetimeConversions: 0 }, now), "INACTIVE");
expect("joined 31 days ago, never converted → Dormant", activityStatus({ lastConversionAt: null, createdAt: daysAgo(31), lifetimeConversions: 0 }, now), "DORMANT");
// A referral that has not paid is not activity (spec checklist: "a conversion in the last 30 days, not just a referral").
expect("last conversion 70 days ago, a referral logged yesterday → still Inactive", activityStatus({ lastConversionAt: daysAgo(70), createdAt: daysAgo(200), lifetimeConversions: 2 }, now), "INACTIVE");
expect("joined 10 days ago, nothing converted yet → New", activityStatus({ lastConversionAt: null, createdAt: daysAgo(10), lifetimeConversions: 0 }, now), "NEW");

// Referral code format: NAME3-SCH-NNN.
expect("Blessing at UNILAG → BLE-LAG-847", buildReferralCode("Blessing Eze", "UNILAG", () => 0.847), "BLE-LAG-847");
expect("David at UNIBEN → DAV-BEN-005", buildReferralCode("David Obi", "UNIBEN", () => 0.005), "DAV-BEN-005");
expect("UNN keeps its three letters", buildReferralCode("Faith Adamu", "UNN", () => 0.5), "FAI-UNN-500");
expect("a two-letter school is padded", buildReferralCode("Peter James", "UI", () => 0.123), "PET-UIX-123");
expect("format", /^[A-Z]{3}-[A-Z]{3}-\d{3}$/.test(buildReferralCode("Grace Daniel", "EKSU")), true);

// Leaderboard badges (Section 5).
const kinds = (b: { kind: string }[]) => b.map((x) => x.kind);
const quiet = { conversionsLast7Days: 0, challengeComplete: false, tierUpThisMonthTo: null, backFromDormant: false } as const;
expect("no badges for a quiet Bronze", kinds(badgesFor({ ...quiet, lifetimeConversions: 1 })), []);
expect("13 conversions → 3 away from Gold", badgesFor({ ...quiet, lifetimeConversions: 13 }).map((b) => b.label), ["3 away from Gold"]);
expect("12 conversions (4 away) is not a badge", kinds(badgesFor({ ...quiet, lifetimeConversions: 12 })), []);
expect("Platinum is never 'away'", kinds(badgesFor({ ...quiet, lifetimeConversions: 40 })), []);
expect("3 in 7 days → on fire; 2 is not", [kinds(badgesFor({ ...quiet, lifetimeConversions: 1, conversionsLast7Days: 3 })), kinds(badgesFor({ ...quiet, lifetimeConversions: 1, conversionsLast7Days: 2 }))], [["ON_FIRE"], []]);
expect("every badge, in order", kinds(badgesFor({ lifetimeConversions: 14, conversionsLast7Days: 5, challengeComplete: true, tierUpThisMonthTo: "SILVER", backFromDormant: true })), ["CHALLENGE_COMPLETE", "TIER_UP", "ON_FIRE", "NEAR_TIER", "BACK_FROM_DORMANT"]);
expect("tier up label", badgesFor({ ...quiet, lifetimeConversions: 6, tierUpThisMonthTo: "SILVER" })[0].label, "Tier up (just hit Silver)");
expect("promotion vs demotion", [isPromotion("BRONZE", "SILVER"), isPromotion("GOLD", "SILVER")], [true, false]);
expect(
  "back from dormant: 34 quiet days yes, 26 no, none-before counts from joining, no conversion no badge",
  [isBackFromDormant(daysAgo(21), daysAgo(55), daysAgo(400)), isBackFromDormant(daysAgo(4), daysAgo(30), daysAgo(400)), isBackFromDormant(daysAgo(2), null, daysAgo(100)), isBackFromDormant(null, daysAgo(90), daysAgo(400))],
  [true, false, true, false]
);

// Messages: plain text, no emoji.
const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const spot = spotlightMessage({ fullName: "Faith Bello", preferredName: "Faith", school: "UNN", thisWeek: 4, thisMonth: 12 });
expect("spotlight message", spot, "This week's spotlight: Faith Bello from UNN! 4 new clients this week alone. Faith has now referred 12 clients this month. Show them some love. #EduCraftAmbassador");
const board = leaderboardMessage("This month", [
  { rank: 1, fullName: "Faith Bello", school: "UNN", conversions: 12 },
  { rank: 2, fullName: "Moses Agu", school: null, conversions: 1 },
]);
expect("leaderboard message lines", board.split("\n").slice(0, 4), ["THIS MONTH", "", "1. Faith Bello (UNN) — 12 clients", "2. Moses Agu — 1 client"]);
expect("no emoji in either message", [emoji.test(spot), emoji.test(board)], [false, false]);

// Executives (founder, 27 Sept 2026): an executive's ambassador record is always Platinum.
expect("an executive is Platinum whatever the count", [ambassadorTier(0, true, T), ambassadorTier(2, true, T), ambassadorTier(40, true, T)], ["PLATINUM", "PLATINUM", "PLATINUM"]);
expect("everyone else by count", [ambassadorTier(0, false, T), ambassadorTier(6, false, T), ambassadorTier(31, false, T)], ["BRONZE", "SILVER", "PLATINUM"]);
expect("top tier and its floor", [TOP_TIER, topTierMinConversions(T)], ["PLATINUM", 31]);
expect("stored Platinum on 2 conversions: nothing to the next tier, progress full", [toNextTier("PLATINUM", 2, T), tierProgressFor("PLATINUM", 2, T)], [null, 100]);
expect("stored tier matches the count: same as before", [toNextTier("BRONZE", 5, T), tierProgressFor("BRONZE", 3, T), toNextTier("SILVER", 14, T)], [1, 50, 2]);
expect("Platinum by office vs by count", [platinumByOffice("PLATINUM", 2, T), platinumByOffice("PLATINUM", 31, T), platinumByOffice("GOLD", 2, T)], [true, false, false]);
expect("an executive is never 'away' from a tier and never 'tier up'", kinds(badgesFor({ ...quiet, lifetimeConversions: 5, tierUpThisMonthTo: "PLATINUM", executive: true })), []);
expect("but an executive can still be on fire", kinds(badgesFor({ ...quiet, lifetimeConversions: 5, conversionsLast7Days: 3, executive: true })), ["ON_FIRE"]);

// The Platinum quarterly bonus: an executive counts only clients paid on or after becoming Platinum.
const q = [new Date("2026-08-02T10:00:00Z"), new Date("2026-09-10T10:00:00Z"), new Date("2026-09-28T10:00:00Z")];
expect("Platinum by count: every client in the quarter", platinumBonusClientCount(q, { byOffice: false, promotedAt: null }), 3);
expect("executive promoted 27 Sept: only the 28 Sept client", platinumBonusClientCount(q, { byOffice: true, promotedAt: new Date("2026-09-27T20:00:00Z") }), 1);
expect("executive promoted before the quarter: all of them", platinumBonusClientCount(q, { byOffice: true, promotedAt: new Date("2026-06-01T00:00:00Z") }), 3);
expect("executive with no promotion on record: none", platinumBonusClientCount(q, { byOffice: true, promotedAt: null }), 0);

// Which records are an executive's: the login's email when there is a login, else the record's own.
const index = buildExecIndex([
  { userId: "u-ceo", role: "SUPER_ADMIN", email: "educraft611@gmail.com", fullName: "Prince Amadin", otherEmails: ["princeamadin25@gmail.com"] },
  { userId: "u-coo", role: "COO", email: "coo@example.com", fullName: "The COO", otherEmails: [] },
  { userId: "u-ops", role: "OPS_MANAGER", email: "ops@example.com", otherEmails: [] },
  { userId: "u-w", role: "WORKER", email: "worker@example.com", otherEmails: ["stray@example.com"] },
  { userId: "u-hog", role: "HOG", email: "hog@example.com", otherEmails: ["coo@example.com", " HOG.Alt@Example.com "] },
]);
expect("an executive's own login", execRoleForRecord(index, { email: null, user: { email: "coo@example.com", role: "COO" } }), "COO");
expect("a login on an other email (a worker login)", execRoleForRecord(index, { email: "princeamadin25@gmail.com", user: { email: "princeamadin25@gmail.com", role: "WORKER" } }), "SUPER_ADMIN");
expect("emails ignore case and spaces", execRoleForRecord(index, { email: null, user: { email: "PrinceAmadin25@Gmail.com", role: "WORKER" } }), "SUPER_ADMIN");
expect("a record with no login uses its own email", execRoleForRecord(index, { email: "hog.alt@example.com", user: null }), "HOG");
expect("the login email wins over the record's own email", execRoleForRecord(index, { email: "princeamadin25@gmail.com", user: { email: "someone@example.com", role: "WORKER" } }), null);
expect("OPS_MANAGER counts as COO", execRoleForRecord(index, { user: { email: "ops@example.com", role: "OPS_MANAGER" } }), "COO");
expect("a non-executive's list is ignored", execRoleForRecord(index, { email: "stray@example.com", user: null }), null);
expect("a login email is never taken by someone else's other email", execForRecord(index, { user: { email: "coo@example.com", role: "COO" } })?.userId, "u-coo");
expect("everyone else is not an executive", execRoleForRecord(index, { email: "eddyprince26.freelancer@gmail.com", user: { email: "eddyprince26.freelancer@gmail.com", role: "WORKER" } }), null);
expect("the primary email comes back for the switcher", execForRecord(index, { user: { email: "princeamadin25@gmail.com", role: "WORKER" } })?.primaryEmail, "educraft611@gmail.com");

// Weeks start on Monday in WAT: Sunday 23:30 UTC is already Monday 00:30 in Lagos.
expect("ISO week keys", [isoWeekKey(new Date("2026-09-24T12:00:00Z")), isoWeekKey(new Date("2027-01-01T12:00:00Z"))], ["2026-W39", "2026-W53"]);
expect("week start is Monday 00:00 WAT", weekStart(new Date("2026-09-24T12:00:00Z")).toISOString(), "2026-09-20T23:00:00.000Z");
expect("Sunday 23:30 UTC belongs to the next WAT week", weekStart(new Date("2026-09-27T23:30:00Z")).toISOString(), "2026-09-27T23:00:00.000Z");

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("Ambassador tier rules match the spec.");
