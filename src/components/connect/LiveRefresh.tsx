"use client";

import { useRouter } from "next/navigation";
import type { LiveEvent } from "@/lib/connect/events";
import { useDebounced, useLive } from "@/components/connect/live";

/** Re-reads a server-rendered page when a live event of the given kinds arrives (e.g. the Client inbox). */
export function LiveRefresh({ on }: { on: LiveEvent["t"][] }) {
  const router = useRouter();
  const refresh = useDebounced(() => router.refresh(), 800);
  useLive((e) => {
    if (on.includes(e.t)) refresh();
  });
  return null;
}
