import { db } from "@/lib/db";
import { signRealtimePass } from "@/lib/connect/signing";
import { LIVE_EVENT, SERVER_SENDER, userTopic, type LiveEvent } from "@/lib/connect/events";

/**
 * EduCraft Connect 0.5: HQ tells people that something changed, on each person's own private channel.
 *
 * Sent over Supabase's broadcast endpoint with HQ's own server pass (`sub` = educraft-hq-server; the only pass the
 * policy on realtime.messages lets broadcast), about 300 ms to the screen. If that fails it falls back to
 * realtime.send through HQ's own database connection (about a second). Never throws, never holds a request up for
 * long: a missed event only means the screen's slow fallback poll picks the change up.
 */

const TIMEOUT_MS = 4_000;
let serverPass: { token: string; expiresAt: number } | null = null;

async function passForServer(): Promise<string> {
  if (!serverPass || serverPass.expiresAt - Date.now() < 5 * 60_000) serverPass = await signRealtimePass(SERVER_SENDER);
  return serverPass.token;
}

function configured(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key && process.env.CONNECT_SIGNING_KEY ? { url, key } : null;
}

async function overWeb(topics: string[], event: LiveEvent, cfg: { url: string; key: string }): Promise<boolean> {
  const res = await fetch(`${cfg.url}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: { apikey: cfg.key, Authorization: `Bearer ${await passForServer()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messages: topics.map((topic) => ({ topic, event: LIVE_EVENT, payload: event, private: true })) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 401 || res.status === 403) serverPass = null;
  return res.ok;
}

async function overDatabase(topics: string[], event: LiveEvent): Promise<void> {
  const payload = JSON.stringify(event);
  for (const topic of topics) await db.$executeRaw`select realtime.send(${payload}::jsonb, ${LIVE_EVENT}, ${topic}, true)`;
}

export async function publishToUsers(userIds: (string | null | undefined)[], event: LiveEvent): Promise<void> {
  const cfg = configured();
  const ids = [...new Set(userIds.filter((x): x is string => Boolean(x)))];
  if (!cfg || !ids.length) return;
  const topics = ids.map(userTopic);
  try {
    if (await overWeb(topics, event, cfg)) return;
  } catch (error) {
    console.warn("[connect] broadcast over the web failed, using the database", error instanceof Error ? error.message : error);
  }
  try {
    await overDatabase(topics, event);
  } catch (error) {
    console.error("[connect] live event not sent", error instanceof Error ? error.message : error);
  }
}


const lastTyping = new Map<string, number>();
/** True when `key` (person + chat) has not announced typing in the last 2.5 s; keeps the map small. */
export function typingAllowed(key: string, now = Date.now()): boolean {
  const last = lastTyping.get(key);
  if (last && now - last < 2_500) return false;
  lastTyping.set(key, now);
  if (lastTyping.size > 2_000) for (const [k, t] of lastTyping) if (now - t > 10_000) lastTyping.delete(k);
  return true;
}
