"use client";

import * as React from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PRESENCE_PING_MS } from "@/lib/connect/rules";
import { LIVE_EVENT, parseLiveEvent } from "@/lib/connect/events";
import { emitLive, setLiveConnected } from "@/components/connect/live";

interface Pass {
  token: string;
  expiresAt: number;
  url: string | null;
  anonKey: string | null;
  channel: string;
}

/**
 * Opens this person's live channel (EduCraft Connect 0.6). HQ gives a one-hour pass (/api/connect/token) that names
 * only them; Supabase lets that pass hear their own channel and nothing else. Renders nothing. If live updates are
 * not set up, or the network blocks them, nothing breaks: every screen keeps polling.
 */
export function LiveUpdates() {
  React.useEffect(() => {
    let stopped = false;
    let client: SupabaseClient | null = null;
    let renew: number | null = null;
    let pass: Pass | null = null;

    async function currentPass(): Promise<Pass | null> {
      if (pass && pass.expiresAt - Date.now() > 5 * 60_000) return pass;
      try {
        const res = await fetch("/api/connect/token", { cache: "no-store" });
        if (!res.ok) return null;
        pass = (await res.json()) as Pass;
        return pass;
      } catch {
        return null;
      }
    }

    // Online status (1.8): "still here" once a minute while this screen is in front, and on coming back to it.
    const ping = () => {
      if (document.visibilityState === "visible") void fetch("/api/connect/presence", { method: "POST", keepalive: true }).catch(() => undefined);
    };
    ping();
    const presence = window.setInterval(ping, PRESENCE_PING_MS);
    document.addEventListener("visibilitychange", ping);

    (async () => {
      const first = await currentPass();
      if (stopped || !first?.url || !first.anonKey) return;
      const { createClient } = await import("@supabase/supabase-js");
      if (stopped) return;
      client = createClient(first.url, first.anonKey, { accessToken: async () => (await currentPass())?.token ?? null });
      // The pass must be on the connection before joining, or Supabase refuses the first join.
      await client.realtime.setAuth();
      if (stopped) return;
      client
        .channel(first.channel, { config: { private: true } })
        .on("broadcast", { event: LIVE_EVENT }, (message) => {
          const event = parseLiveEvent(message.payload);
          if (event) emitLive(event);
        })
        .subscribe((status) => setLiveConnected(status === "SUBSCRIBED"));
      // A fresh pass well before the hour is up.
      renew = window.setInterval(() => void client?.realtime.setAuth(), 20 * 60_000);
    })().catch(() => setLiveConnected(false));

    return () => {
      stopped = true;
      window.clearInterval(presence);
      document.removeEventListener("visibilitychange", ping);
      if (renew) window.clearInterval(renew);
      setLiveConnected(false);
      void client?.removeAllChannels();
    };
  }, []);
  return null;
}
