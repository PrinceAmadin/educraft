"use client";

import * as React from "react";
import { LuCircleAlert, LuLoaderCircle } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * A download that never leaves the page. A plain <a href> to a download route
 * shows the route's JSON refusal as a bare page when it says no (a 409 such as
 * "Still to approve: Chapters 4 and 5"); this fetches the file instead, saves it
 * under the name the server gives, and shows a refusal in an EduCraft dialog.
 */
export function DownloadLink({
  href,
  className,
  children,
  title = "This download isn't ready",
  ...rest
}: Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick" | "title"> & {
  href: string;
  /** Heading of the dialog shown when the server refuses. */
  title?: string;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onClick(e: React.MouseEvent<HTMLAnchorElement>) {
    // Let the browser open it in a new tab or window if asked (ctrl/cmd/middle click).
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(href, { credentials: "same-origin" });
      if (!res.ok) {
        setError(await refusalText(res));
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileNameFrom(res.headers.get("content-disposition")) ?? "EduCraft file";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setError("The download didn't go through. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <a href={href} className={className} onClick={onClick} aria-busy={busy || undefined} data-busy={busy ? "" : undefined} {...rest}>
        {busy ? <LuLoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden /> : null}
        {children}
      </a>
      <Dialog open={error != null} onOpenChange={(open) => (open ? null : setError(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LuCircleAlert className="size-5 shrink-0 text-gold" aria-hidden />
              {title}
            </DialogTitle>
            <DialogDescription className="leading-relaxed">{error}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end">
            <Button type="button" className="h-11 w-full sm:w-auto" onClick={() => setError(null)}>
              OK
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

async function refusalText(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const data = JSON.parse(text) as { error?: unknown };
    if (typeof data.error === "string" && data.error.trim()) return data.error;
  } catch {
    // not JSON
  }
  if (res.status === 401) return "Your session has ended. Sign in again and retry.";
  if (res.status === 403) return "You don't have access to this file.";
  if (res.status === 404) return "This file could not be found. It may have been replaced.";
  if (res.status === 429) return "Too many downloads in a short time. Wait a minute and try again.";
  return "The file could not be prepared. Try again in a moment.";
}

/** filename*=UTF-8''… first (the real name), else filename="…". */
function fileNameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    } catch {
      // fall through
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(disposition);
  return plain ? plain[1].trim() : null;
}
