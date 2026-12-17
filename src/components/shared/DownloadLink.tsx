"use client";

import * as React from "react";
import { LuCircleAlert, LuLoaderCircle } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchFile, FileRefused, saveFile } from "@/lib/files/fetch-file";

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
      saveFile(await fetchFile(href));
    } catch (err) {
      setError(err instanceof FileRefused ? err.message : "The download didn't go through. Check your connection and try again.");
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
