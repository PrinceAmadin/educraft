"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LuMessageCircle } from "react-icons/lu";
import { useDebounced, useLive } from "@/components/connect/live";
import { cn } from "@/lib/utils";

/** The top bar's way into EduCraft Connect, with the unread count; it updates live. */
export function ConnectButton({ href }: { href: string }) {
  const pathname = usePathname();
  const [unread, setUnread] = React.useState(0);
  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/connect/unread", { cache: "no-store" });
      if (res.ok) setUnread(((await res.json()) as { unread: number }).unread ?? 0);
    } catch {
      /* offline: keep the last count */
    }
  }, []);
  React.useEffect(() => {
    void load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, [load, pathname]);
  const soon = useDebounced(() => void load(), 700);
  useLive((e) => {
    if (e.t === "conv") soon();
  });
  const here = pathname === href;
  return (
    <Link
      href={href}
      aria-label={unread > 0 ? `Chats, ${unread} unread` : "Chats"}
      aria-current={here ? "page" : undefined}
      className={cn("relative inline-flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-zone hover:text-foreground", here && "bg-primary/12 text-primary")}
    >
      <LuMessageCircle className="h-[18px] w-[18px]" aria-hidden />
      {unread > 0 ? <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-primary px-1 text-center font-mono text-[10px] leading-[18px] text-primary-foreground">{unread > 99 ? "99+" : unread}</span> : null}
    </Link>
  );
}
