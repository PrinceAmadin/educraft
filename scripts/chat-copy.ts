/**
 * Copies the old threads into the chat base (17 Dec 2026). Safe to run again: messages keep their ids, so a
 * second run adds only what was written since and carries over read times. Dry run by default.
 *
 *   npm run chat:copy                     what would be copied (Team chat)
 *   npm run chat:copy -- --apply          copy the Team chat
 *   npm run chat:copy -- --client --apply also the client chat (only once the code that reads it is live)
 */
import { db } from "../src/lib/db";

const apply = process.argv.includes("--apply");
const client = process.argv.includes("--client");

const conversations = (kind: string, table: string) => `
  INSERT INTO "Conversation" (id, kind, "projectId", "lastMessageAt", "createdAt", "updatedAt")
  SELECT 'c_' || md5('${kind}' || t."projectId"), '${kind}'::"ConversationKind", t."projectId", max(t."createdAt"), min(t."createdAt"), now()
  FROM "${table}" t GROUP BY t."projectId"
  ON CONFLICT ("kind", "projectId") DO UPDATE SET "lastMessageAt" = GREATEST("Conversation"."lastMessageAt", EXCLUDED."lastMessageAt"), "updatedAt" = now()`;

const messages = (kind: string, table: string, side: string, msgKind: string) => `
  INSERT INTO "ChatMessage" (id, "conversationId", "authorUserId", "authorSide", kind, body, "deliveredAt", "readAt", "createdAt")
  SELECT t.id, c.id, t."authorUserId", (${side})::"ChatSide", (${msgKind})::"ChatMessageKind", t.body, t."readAt", t."readAt", t."createdAt"
  FROM "${table}" t JOIN "Conversation" c ON c.kind = '${kind}'::"ConversationKind" AND c."projectId" = t."projectId"
  ON CONFLICT (id) DO UPDATE SET "readAt" = COALESCE("ChatMessage"."readAt", EXCLUDED."readAt"), "deliveredAt" = COALESCE("ChatMessage"."deliveredAt", EXCLUDED."deliveredAt")`;

(async () => {
  const [team] = await db.$queryRawUnsafe<{ n: bigint; copied: bigint }[]>(`SELECT count(*) n, count(m.id) copied FROM "ProjectTeamMessage" t LEFT JOIN "ChatMessage" m ON m.id = t.id`);
  const [cl] = await db.$queryRawUnsafe<{ n: bigint; copied: bigint; files: bigint }[]>(`SELECT count(*) n, count(m.id) copied, (SELECT count(*) FROM "ProjectFile" WHERE "messageId" IS NOT NULL AND "chatMessageId" IS NULL) files FROM "ProjectMessage" t LEFT JOIN "ChatMessage" m ON m.id = t.id`);
  console.log(`Team chat: ${team.n} messages, ${team.copied} already copied.`);
  console.log(`Client chat: ${cl.n} messages, ${cl.copied} already copied, ${cl.files} files still to point at the chat.${client ? "" : " (not copied without --client)"}`);
  if (!apply) return console.log("Dry run. Add -- --apply to copy.");
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(conversations("PROJECT_TEAM", "ProjectTeamMessage"));
    await tx.$executeRawUnsafe(messages("PROJECT_TEAM", "ProjectTeamMessage", `t."authorSide"::text`, `'TEXT'`));
    if (client) {
      await tx.$executeRawUnsafe(conversations("PROJECT_CLIENT", "ProjectMessage"));
      await tx.$executeRawUnsafe(messages("PROJECT_CLIENT", "ProjectMessage", `CASE WHEN t."authorSide"::text = 'CLIENT' THEN 'CLIENT' ELSE 'STAFF' END`, `CASE WHEN t.body = '' THEN 'FILE' ELSE 'TEXT' END`));
      await tx.$executeRawUnsafe(`UPDATE "ProjectFile" SET "chatMessageId" = "messageId" WHERE "messageId" IS NOT NULL AND "chatMessageId" IS NULL`);
    }
  });
  const [after] = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM "ChatMessage"`);
  console.log(`Copied. The chat now holds ${after.n} messages.`);
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
