/** The chat's rules (src/lib/chat/rules.ts) and who may reach which chat. No database. */
import { readFileSync, readdirSync, statSync } from "node:fs";
import {
  DELETE_WINDOW_MS,
  EDIT_WINDOW_MS,
  MAX_PINS,
  REACTIONS,
  canDelete,
  canEdit,
  dayLabel,
  displayName,
  isReaction,
  nextReaction,
  otherSide,
  pinsToRelease,
  previewOf,
  shouldAlert,
  sideMayJoin,
  tickFor,
} from "../src/lib/chat/rules";
import { canUpload, contentTypeFor } from "../src/lib/files/policy";

let passed = 0;
const failed: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else failed.push(`${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
}

const now = Date.UTC(2026, 11, 17, 12, 0);
const msg = (minutesAgo: number, kind: "TEXT" | "VOICE" | "FILE" = "TEXT", deleted = false) => ({ authorUserId: "u1", kind, createdAt: new Date(now - minutesAgo * 60_000), deletedAt: deleted ? new Date(now) : null });

// Edit and delete.
check("edit: own text within 15 minutes", canEdit(msg(14), "u1", now));
check("edit: not after 15 minutes", !canEdit(msg(16), "u1", now));
check("edit: never someone else's", !canEdit(msg(1), "u2", now));
check("edit: never a voice note or a file", !canEdit(msg(1, "VOICE"), "u1", now) && !canEdit(msg(1, "FILE"), "u1", now));
check("edit: never a deleted message", !canEdit(msg(1, "TEXT", true), "u1", now));
check("delete: own within 48 hours", canDelete(msg(47 * 60), "u1", now) && !canDelete(msg(49 * 60), "u1", now));
check("delete: voice notes and files too", canDelete(msg(1, "VOICE"), "u1", now) && canDelete(msg(1, "FILE"), "u1", now));
check("delete: never someone else's, never twice", !canDelete(msg(1), "u2", now) && !canDelete(msg(1, "TEXT", true), "u1", now));
check("windows are WhatsApp's", EDIT_WINDOW_MS === 15 * 60_000 && DELETE_WINDOW_MS === 48 * 3_600_000);

// Pins.
const pin = (id: string, min: number) => ({ id, pinnedAt: new Date(now - min * 60_000) });
check("pins: room for a new one under the limit", pinsToRelease([pin("a", 3), pin("b", 2)]).length === 0);
check("pins: a fourth lets go of the oldest", JSON.stringify(pinsToRelease([pin("a", 1), pin("b", 9), pin("c", 5)])) === JSON.stringify(["b"]));
check("pins: at most three", MAX_PINS === 3);

// Reactions.
check("reactions: the six", REACTIONS.length === 6 && REACTIONS.every(isReaction) && !isReaction("🔥") && !isReaction("<b>"));
check("reactions: the same one again takes it off", nextReaction("👍", "👍") === null);
check("reactions: another replaces it", nextReaction("👍", "❤️") === "❤️" && nextReaction(null, "🙏") === "🙏");

// Ticks.
check("ticks: sent", tickFor({ deliveredAt: null, readAt: null }) === "sent");
check("ticks: delivered", tickFor({ deliveredAt: new Date(), readAt: null }) === "delivered");
check("ticks: read", tickFor({ deliveredAt: new Date(), readAt: new Date() }) === "read");

// Alerts.
check("alerts: the first message alerts", shouldAlert(null, now));
check("alerts: a burst is one alert", !shouldAlert(new Date(now - 30_000), now));
check("alerts: after two quiet minutes, again", shouldAlert(new Date(now - 121_000), now));

// Sides and access.
check("team chat: the specialist and the office", sideMayJoin("PROJECT_TEAM", "WORKER") && sideMayJoin("PROJECT_TEAM", "STAFF"));
check("team chat: never the client", !sideMayJoin("PROJECT_TEAM", "CLIENT"));
check("client chat: never the worker", !sideMayJoin("PROJECT_CLIENT", "WORKER") && sideMayJoin("PROJECT_CLIENT", "CLIENT"));
check("other side", otherSide("PROJECT_TEAM", "WORKER") === "STAFF" && otherSide("PROJECT_TEAM", "STAFF") === "WORKER" && otherSide("PROJECT_CLIENT", "STAFF") === "CLIENT");

// Names.
check("names: never a login email", displayName(["princeamadin25@gmail.com", null], "The specialist") === "The specialist");
check("names: the first real name wins", displayName([null, " Amadin Prince ", "x@y.z"], "x") === "Amadin Prince");

// Previews and days.
check("preview: voice note", previewOf({ kind: "VOICE", body: "", voiceDurationSec: 75 }) === "Voice note (1:15)");
check("preview: deleted", previewOf({ kind: "TEXT", body: "secret", deletedAt: new Date() }) === "This message was deleted");
check("preview: files", previewOf({ kind: "FILE", body: "", fileNames: ["a.pdf", "b.png"] }) === "2 files" && previewOf({ kind: "FILE", body: "", fileNames: ["a.pdf"] }) === "a.pdf");
const today = new Date(2026, 11, 17, 15);
check("days: today and yesterday", dayLabel(new Date(2026, 11, 17, 8), today) === "Today" && dayLabel(new Date(2026, 11, 16, 23), today) === "Yesterday");
check("days: older ones by date", /14 Dec/.test(dayLabel(new Date(2026, 11, 14), today)) && /2025/.test(dayLabel(new Date(2025, 11, 14), today)));

// Uploads: voice notes in chats, and the specialist may attach.
check("uploads: a voice note in a chat", ["webm", "m4a", "ogg"].every((e) => contentTypeFor("message", `Voice note.${e}`)));
check("uploads: nothing a browser runs", !contentTypeFor("message", "x.html") && !contentTypeFor("message", "x.svg"));
check("uploads: the specialist may attach to the Team chat", canUpload("WORKER", "message"));

// The client never reaches the Team chat: no client page, route or service mentions it.
const filesIn = (p: string): string[] => (statSync(p).isDirectory() ? readdirSync(p).flatMap((f) => filesIn(`${p}/${f}`)) : [p]);
const clientFiles = ["src/app/(dashboard)/client", "src/app/api/client", "src/components/client", "src/lib/services/client-portal.ts", "src/lib/services/client-messages.ts", "src/lib/services/client-notify.ts"].flatMap(filesIn);
const leaks = clientFiles.filter((f) => /PROJECT_TEAM|chat\/team|TeamTab|team_attachment/.test(readFileSync(f, "utf8")));
check("no client page, route or service touches the Team chat", clientFiles.length > 20 && leaks.length === 0, leaks);
const clientRoute = readFileSync("src/lib/chat/resolvers.ts", "utf8");
check("the client resolver refuses every chat but the client chat", /clientChat[\s\S]*kind !== "PROJECT_CLIENT"\) return notFound\(\)/.test(clientRoute));
check("the worker resolver refuses every chat but the Team chat", /workerChat[\s\S]*kind !== "PROJECT_TEAM"\) return notFound\(\)/.test(clientRoute));
check("the worker resolver matches the assigned worker", /workerId: guard\.workerId/.test(clientRoute));
const access = readFileSync("src/lib/services/file-access.ts", "utf8");
check("a worker's files never include the client chat's", /NOT: \{ category: "message_attachment" \}/.test(access));

check("a client downloads only their own chat's files, never the Team chat's", /chatMessage\?\.conversation\.kind === "PROJECT_CLIENT"/.test(access));
const inbox = readFileSync("src/lib/services/client-messages.ts", "utf8");
check("the client inbox reads only the client chat", /kind: "PROJECT_CLIENT"/.test(inbox) && !/PROJECT_TEAM/.test(inbox));

if (failed.length) {
  console.error(`check:chat — ${failed.length} failed, ${passed} passed`);
  for (const f of failed) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log(`check:chat — all ${passed} checks passed`);
