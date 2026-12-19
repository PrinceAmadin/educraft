/** EduCraft Connect: the pure rules, starting with the Realtime pass (0.2-0.3). No database, no network. */
import { createLocalJWKSet, decodeProtectedHeader, exportPKCS8, generateKeyPair, jwtVerify } from "jose";

let passed = 0;
const failed: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else failed.push(`${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
}

(async () => {
  // A throwaway key, never the real one.
  const pair = await generateKeyPair("ES256", { extractable: true });
  process.env.CONNECT_SIGNING_KEY = Buffer.from(await exportPKCS8(pair.privateKey)).toString("base64");
  process.env.CONNECT_ISSUER = "https://educraft-hq.com/";
  const { signRealtimePass, publicJwks, openIdConfiguration, PASS_TTL_SECONDS } = await import("../src/lib/connect/signing");

  const jwks = await publicJwks();
  const key = jwks.keys[0] as Record<string, unknown>;
  check("one public key is published", jwks.keys.length === 1);
  check("the published key holds no private part", !("d" in key) && key.kty === "EC" && key.crv === "P-256");
  check("the published key has an id and says it signs", typeof key.kid === "string" && (key.kid as string).length > 20 && key.use === "sig" && key.alg === "ES256");

  const conf = openIdConfiguration();
  check("issuer has no trailing slash", conf.issuer === "https://educraft-hq.com");
  check("discovery points at the key", conf.jwks_uri === "https://educraft-hq.com/.well-known/jwks.json");
  check("discovery says ES256 (Supabase refuses HS256)", JSON.stringify(conf.id_token_signing_alg_values_supported) === '["ES256"]');

  const now = Date.UTC(2026, 11, 19, 9, 0);
  const { token, expiresAt } = await signRealtimePass("user_abc", now);
  const header = decodeProtectedHeader(token);
  check("the pass carries the key id (Supabase needs kid)", header.kid === key.kid && header.alg === "ES256");
  const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), { issuer: conf.issuer, audience: "authenticated", currentDate: new Date(now + 1000) });
  check("the pass names the person and nothing else", payload.sub === "user_abc" && payload.role === "authenticated" && Object.keys(payload).sort().join(",") === "aud,exp,iat,iss,role,sub", Object.keys(payload));
  check("the pass lasts an hour", payload.exp! - payload.iat! === PASS_TTL_SECONDS && expiresAt === (Math.floor(now / 1000) + PASS_TTL_SECONDS) * 1000);
  let expired = false;
  try {
    await jwtVerify(token, createLocalJWKSet(jwks), { currentDate: new Date(now + (PASS_TTL_SECONDS + 5) * 1000) });
  } catch {
    expired = true;
  }
  check("an hour later the pass is refused", expired);
  const other = await generateKeyPair("ES256");
  let forged = false;
  try {
    const { SignJWT } = await import("jose");
    const fake = await new SignJWT({ role: "authenticated" }).setProtectedHeader({ alg: "ES256", kid: key.kid as string }).setSubject("user_abc").setIssuer(conf.issuer).setExpirationTime("1h").sign(other.privateKey);
    await jwtVerify(fake, createLocalJWKSet(jwks));
  } catch {
    forged = true;
  }
  check("a pass signed with another key is refused", forged);

  // 0.5: live events carry no content and match only their own chat.
  const ev = await import("../src/lib/connect/events");
  const chat = ev.chatEvent("cmproj1", "EC-00067", "team");
  check("a chat event holds only its allowed keys", Object.keys(chat).sort().join() === [...ev.ALLOWED_KEYS.chat].sort().join());
  check("a bell event holds nothing but its kind", Object.keys(ev.BELL_EVENT).join() === "t");
  check("an event survives the network", JSON.stringify(ev.parseLiveEvent(JSON.parse(JSON.stringify(chat)))) === JSON.stringify(chat));
  check("extra fields from the network are dropped", JSON.stringify(ev.parseLiveEvent({ ...chat, body: "secret", name: "Ada" })) === JSON.stringify(chat));
  check("unknown or broken events are dropped", ev.parseLiveEvent({ t: "chat", project: "x" }) === null && ev.parseLiveEvent({ t: "nope" }) === null && ev.parseLiveEvent("x") === null && ev.parseLiveEvent(null) === null);
  check("a chat event reaches the Team chat by code", ev.eventMatchesEndpoint(chat, "/api/worker/projects/EC-00067/chat/team"));
  check("a chat event reaches the Team chat by id", ev.eventMatchesEndpoint(chat, "/api/admin/projects/cmproj1/chat/team?x=1"));
  check("a Team chat event never refreshes the client chat", !ev.eventMatchesEndpoint(chat, "/api/admin/projects/EC-00067/chat/client"));
  check("a chat event never refreshes another project", !ev.eventMatchesEndpoint(chat, "/api/admin/projects/EC-00068/chat/team") && !ev.eventMatchesEndpoint(chat, "/api/admin/projects/EC-000671/chat/team"));
  check("an encoded code still matches", ev.eventMatchesEndpoint(ev.chatEvent("id", "EC 1", "client"), "/api/client/projects/EC%201/chat/client"));
  check("the bell never refreshes a chat", !ev.eventMatchesEndpoint(ev.BELL_EVENT, "/api/admin/projects/EC-00067/chat/team"));
  check("each person has their own topic", ev.userTopic("abc") === "user:abc");
  check("the server's sender name can never be an HQ user id (cuids have no hyphens)", ev.SERVER_SENDER.includes("-"));

  // Phase 1: who may message whom (the blueprint's role table + its hard rules).
  const r = await import("../src/lib/connect/rules");
  const P = r.DEFAULT_PERMISSIONS;
  const may = (a: string, b: string, f = {}) => r.mayMessage(P, a as never, b as never, f);
  check("every HQ role maps to a Connect role (OPS_MANAGER is the COO)", ["SUPER_ADMIN", "COO", "OPS_MANAGER", "CO_CEO_CFO", "HOG", "WORKER", "AMBASSADOR", "CLIENT"].map(r.connectRoleOf).join() === "CEO,COO,COO,CFO,HOG,WORKER,AMBASSADOR,CLIENT" && r.connectRoleOf("nope") === null);
  check("the CEO messages the COO, CFO and HOG", may("CEO", "COO") && may("CEO", "CFO") && may("CEO", "HOG"));
  check("the CEO meets workers in project rooms, not direct chats", !may("CEO", "WORKER"));
  check("the CEO never starts a chat with a client", !may("CEO", "CLIENT"));
  check("the COO messages clients, workers and the other executives", ["CLIENT", "WORKER", "CEO", "CFO", "HOG"].every((t) => may("COO", t)));
  check("the CFO messages only the CEO, COO and HOG", may("CFO", "CEO") && may("CFO", "COO") && may("CFO", "HOG") && !may("CFO", "WORKER") && !may("CFO", "AMBASSADOR") && !may("CFO", "CLIENT"));
  check("the HOG messages ambassadors, not workers or clients", may("HOG", "AMBASSADOR") && !may("HOG", "WORKER") && !may("HOG", "CLIENT"));
  check("a worker messages only the COO", may("WORKER", "COO") && !may("WORKER", "CEO") && !may("WORKER", "CFO") && !may("WORKER", "HOG") && !may("WORKER", "AMBASSADOR"));
  check("workers never message workers, even if the table were changed to allow it", !r.mayMessage(P.map((x) => (x.role === "WORKER" ? { ...x, canMessage: ["COO", "WORKER"] } : x)), "WORKER", "WORKER"));
  check("nobody but the COO messages a client, even if the table were changed", !r.mayMessage(P.map((x) => (x.role === "HOG" ? { ...x, canMessage: [...x.canMessage, "CLIENT"] } : x)), "HOG", "CLIENT"));
  check("a client starts nothing", ["CEO", "COO", "CFO", "HOG", "WORKER", "AMBASSADOR", "CLIENT"].every((t) => !may("CLIENT", t)));
  check("an ambassador reaches another ambassador only in their own team", !may("AMBASSADOR", "AMBASSADOR") && may("AMBASSADOR", "AMBASSADOR", { sameAmbassadorTeam: true }));
  check("an ambassador messages the HOG, never the COO or a worker", may("AMBASSADOR", "HOG") && !may("AMBASSADOR", "COO") && !may("AMBASSADOR", "WORKER"));
  check("the Agency Owner is built but switched off", !r.roleEnabled(P, "AGENCY_OWNER") && !may("HOG", "AGENCY_OWNER") && !may("AGENCY_OWNER", "HOG"));
  check("a role switched off in the table loses Connect", !r.mayMessage(P.map((x) => (x.role === "CFO" ? { ...x, enabled: false } : x)), "CEO", "CFO"));
  check("an open direct chat can be answered by either side", r.mayWriteDirect(P, "WORKER", "COO") && r.mayWriteDirect(P, "COO", "WORKER") && !r.mayWriteDirect(P, "WORKER", "WORKER"));
  check("one direct chat per pair, whoever starts it", r.directKey("b", "a") === r.directKey("a", "b"));
  check("executives and ambassadors may make groups; workers and clients may not", r.mayCreateGroup("CEO") && r.mayCreateGroup("AMBASSADOR") && !r.mayCreateGroup("WORKER") && !r.mayCreateGroup("CLIENT"));
  check("in a channel only admins post", !r.mayPost({ kind: "CHANNEL", onlyAdminsPost: false }, { userId: "u", role: "MEMBER" }) && r.mayPost({ kind: "CHANNEL", onlyAdminsPost: false }, { userId: "u", role: "ADMIN" }));
  check("an admins-only group: members read, admins post", !r.mayPost({ kind: "GROUP", onlyAdminsPost: true }, { userId: "u", role: "MEMBER" }) && r.mayPost({ kind: "GROUP", onlyAdminsPost: false }, { userId: "u", role: "MEMBER" }));
  check("a non-member never posts", !r.mayPost({ kind: "GROUP", onlyAdminsPost: false }, null));
  check("a built-in group's members are never edited by hand", !r.mayManage({ systemKey: "executives" }, { userId: "u", role: "ADMIN" }) && r.mayManage({ systemKey: null }, { userId: "u", role: "ADMIN" }) && !r.mayManage({ systemKey: null }, { userId: "u", role: "MEMBER" }));
  check("the last admin can't leave others stranded", r.wouldOrphan([{ userId: "a", role: "ADMIN" }, { userId: "b", role: "MEMBER" }], "a") && !r.wouldOrphan([{ userId: "a", role: "ADMIN" }, { userId: "b", role: "ADMIN" }], "a") && !r.wouldOrphan([{ userId: "a", role: "ADMIN" }], "a"));
  check("group names are tidied and capped", r.cleanTitle("  Final   year\n team  ") === "Final year team" && r.cleanTitle("x".repeat(99)).length === r.MAX_TITLE);
  const t0 = Date.UTC(2026, 11, 19);
  check("mute for 8 hours ends after 8 hours", r.isMuted(r.muteUntil("8h", t0), t0 + 7 * 3_600_000) && !r.isMuted(r.muteUntil("8h", t0), t0 + 9 * 3_600_000) && r.muteUntil("off", t0) === null);
  check("a new message brings an archived chat back", r.isArchived(new Date(t0), new Date(t0 - 1000)) && !r.isArchived(new Date(t0), new Date(t0 + 1000)) && !r.isArchived(null, new Date(t0)));
  check("the chat list puts the newest first", [{ lastMessageAt: "2026-12-01T00:00:00Z", createdAt: "2026-11-01T00:00:00Z" }, { lastMessageAt: null, createdAt: "2026-12-05T00:00:00Z" }].sort(r.listOrder)[0].createdAt === "2026-12-05T00:00:00Z");
  check("the CEO opening anyone's chat is audited; an executive outside their area is audited; members never", r.auditForOpening("CEO", false) === "super_admin_opened" && r.auditForOpening("CFO", false) === "opened_outside_area" && r.auditForOpening("CEO", true) === null && r.auditForOpening("WORKER", false) === null);
  const conv = ev.convEvent("cmconv1");
  check("a Connect chat event holds only its id", Object.keys(conv).sort().join() === "id,t" && JSON.stringify(ev.parseLiveEvent({ ...conv, body: "x" })) === JSON.stringify(conv));
  check("a Connect chat event refreshes only its own chat", ev.eventMatchesEndpoint(conv, "/api/connect/conversations/cmconv1/messages?read=1") && !ev.eventMatchesEndpoint(conv, "/api/connect/conversations/cmconv2/messages") && !ev.eventMatchesEndpoint(chat, "/api/connect/conversations/cmconv1/messages"));

  // 1.8: typing names nobody in a project chat; a Connect chat's typing carries only the chat id and the member's id.
  const ty = ev.typingEvent("cmproj1", "EC-00067", "client");
  check("project-chat typing holds no name, no person, no text", Object.keys(ty).sort().join() === "chat,code,project,t" && JSON.stringify(ev.parseLiveEvent({ ...ty, who: "Prince", body: "x" })) === JSON.stringify(ty));
  const ct = ev.convTypingEvent("cmconv1", "cmuser1");
  check("Connect typing holds only the chat and the member", Object.keys(ct).sort().join() === "by,id,t" && JSON.stringify(ev.parseLiveEvent({ ...ct, name: "Wale" })) === JSON.stringify(ct));
  check("typing events are recognised as typing, chat events are not", ev.isTypingEvent(ty) && ev.isTypingEvent(ct) && !ev.isTypingEvent(chat) && !ev.isTypingEvent(conv));
  check("typing reaches the screen of its own chat only", ev.eventMatchesEndpoint(ty, "/api/client/projects/EC-00067/chat/client") && !ev.eventMatchesEndpoint(ty, "/api/admin/projects/EC-00067/chat/team") && ev.eventMatchesEndpoint(ct, "/api/connect/conversations/cmconv1/messages") && !ev.eventMatchesEndpoint(ct, "/api/connect/conversations/cmconv9/messages"));
  check("a malformed typing event is dropped", ev.parseLiveEvent({ t: "typing", project: "p", code: "c", chat: "secret" }) === null && ev.parseLiveEvent({ t: "ctyping", id: "c" }) === null);
  check("every event kind has its key list", ["chat", "conv", "bell", "typing", "ctyping"].every((k) => Array.isArray((ev.ALLOWED_KEYS as Record<string, unknown>)[k])));
  const lagos2pm = Date.UTC(2026, 11, 19, 13, 0); // 14:00 in Lagos
  check("seen a minute ago is online", r.isOnline(new Date(lagos2pm - 60_000), lagos2pm) && r.lastSeenLabel(new Date(lagos2pm - 60_000), lagos2pm) === "online");
  check("seen 3 minutes ago is not online", !r.isOnline(new Date(lagos2pm - 180_000), lagos2pm) && r.lastSeenLabel(new Date(lagos2pm - 180_000), lagos2pm) === "last seen today at 13:57");
  check("yesterday, in Lagos time", r.lastSeenLabel(new Date(Date.UTC(2026, 11, 18, 20, 5)), lagos2pm) === "last seen yesterday at 21:05");
  check("older: the date", r.lastSeenLabel(new Date(Date.UTC(2026, 11, 12, 9, 0)), lagos2pm) === "last seen 12 Dec" && r.lastSeenLabel(new Date(Date.UTC(2025, 5, 2, 9, 0)), lagos2pm) === "last seen 2 Jun 2025");
  check("never seen says nothing", r.lastSeenLabel(null, lagos2pm) === "" && !r.isOnline(null, lagos2pm));
  check("typing is sent less often than it is shown", r.TYPING_SEND_EVERY_MS < r.TYPING_SHOW_MS && r.PRESENCE_PING_MS < r.ONLINE_WITHIN_MS && r.PRESENCE_WRITE_EVERY_MS < r.PRESENCE_PING_MS);
  const { typingAllowed } = await import("../src/lib/connect/realtime");
  check("the server sends one typing event per person per chat every 2.5 s", typingAllowed("u:c", 1_000) && !typingAllowed("u:c", 2_000) && typingAllowed("u:c", 3_600) && typingAllowed("u:other", 2_000));

  // 1.11: files in Connect chats.
  const paths = await import("../src/lib/files/paths");
  const policy = await import("../src/lib/files/policy");
  const { parseRange } = await import("../src/lib/files/range");
  const cr = await import("../src/lib/chat/rules");
  const cp = paths.buildConnectPath({ conversationId: "cmconv1abc", random: "a".repeat(24), ext: "mp4" });
  check("a Connect file lives under connect/<chat>/ with a random name only", cp === `connect/cmconv1abc/${"a".repeat(24)}.mp4` && JSON.stringify(paths.parseConnectPath(cp)) === JSON.stringify({ conversationId: "cmconv1abc", name: `${"a".repeat(24)}.mp4` }));
  check("a Connect path is never mistaken for a project path, and the other way round", paths.parsePrivatePath(cp) === null && paths.parseConnectPath(`projects/cmproj1abc/message/thread/${"a".repeat(24)}.pdf`) === null);
  check("a made-up Connect path is refused", paths.parseConnectPath("connect/../x.mp4") === null && paths.parseConnectPath(`connect/cmconv1abc/sub/${"a".repeat(24)}.mp4`) === null && paths.parseConnectPath("connect/cmconv1abc/evil.html") === null);
  check("storage knows a Connect file's kind (content type, size cap)", paths.storedPathInfo(cp)?.purpose === "connect");
  check("Connect chats take phone videos; project chats still don't", policy.contentTypeFor("connect", "clip.MP4") === "video/mp4" && policy.contentTypeFor("connect", "clip.mov") === "video/quicktime" && policy.contentTypeFor("connect", "old.3gp") === "video/3gpp" && policy.contentTypeFor("message", "clip.mp4") === null);
  check("Connect chats take what project chats take (photos, documents, voice notes)", ["a.jpg", "a.png", "a.pdf", "a.docx", "a.xlsx", "a.pptx", "a.ogg", "a.webm", "a.m4a"].every((f) => policy.contentTypeFor("connect", f) !== null));
  check("programs, pages and archives are refused", ["a.exe", "a.html", "a.js", "a.zip", "a.apk", "a.svg"].every((f) => policy.contentTypeFor("connect", f) === null));
  check("a Connect file may be up to 100 MB (phone videos)", policy.maxBytesFor("connect") === 100 * 1024 * 1024);
  const ftyp = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);
  check("a real MP4/MOV starts with ftyp; a page renamed .mp4 is refused", policy.magicMatches("a.mp4", ftyp) && policy.magicMatches("a.mov", ftyp) && !policy.magicMatches("a.mp4", new TextEncoder().encode("<html><body>....")));
  check("the picker offers videos in Connect chats only", policy.acceptAttribute("connect").includes(".mp4") && !policy.acceptAttribute("message").includes(".mp4"));
  check("videos are recognised; voice notes and photos are not videos", cr.isVideo("a.mp4") && cr.isVideo("A.MOV") && !cr.isVideo("a.webm") && !cr.isVideo("a.jpg"));
  check("byte ranges: a start and an end", JSON.stringify(parseRange("bytes=0-1023", 5000)) === "[0,1023]" && JSON.stringify(parseRange("bytes=4000-", 5000)) === "[4000,4999]");
  check("byte ranges: the last N bytes, an end past the file", JSON.stringify(parseRange("bytes=-500", 5000)) === "[4500,4999]" && JSON.stringify(parseRange("bytes=100-99999", 5000)) === "[100,4999]");
  check("byte ranges: nonsense and past-the-end are refused", parseRange("bytes=6000-", 5000) === null && parseRange("bytes=0-1,5-9", 5000) === null && parseRange("items=0-1", 5000) === null && parseRange(null, 5000) === null && parseRange("bytes=-0", 5000) === null);

  if (failed.length) {
    console.error(`check:connect — ${failed.length} failed, ${passed} passed`);
    for (const f of failed) console.error(`  FAIL ${f}`);
    process.exit(1);
  }
  console.log(`check:connect — all ${passed} checks passed`);
})();
