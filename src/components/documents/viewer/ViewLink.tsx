"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import dynamic from "next/dynamic";
import { LuEye, LuX } from "react-icons/lu";
import { viewerKind } from "@/lib/documents/viewer-kinds";

const DocumentReader = dynamic(() => import("./DocumentReader").then((m) => m.DocumentReader), { ssr: false });

/**
 * Opens a document over the page, full screen, with Download inside it. Sits beside a Download link and reads
 * the same address. `fileName`, when known, hides it for types HQ has no reader for (ZIP, old Office files).
 */
export function ViewLink({
  href,
  title,
  fileName,
  className,
  children,
  actions,
  ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "title" | "onClick" | "type"> & {
  href: string;
  title: string;
  fileName?: string | null;
  /** Extra buttons for the viewer's bar, such as Edit. */
  actions?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  if (fileName && !viewerKind(fileName)) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} {...rest}>
        {children ?? (
          <>
            <LuEye className="size-4 shrink-0" aria-hidden />
            View
          </>
        )}
      </button>
      {open ? <DocumentViewer href={href} title={title} fileName={fileName} actions={actions} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The full-screen viewer. The phone's Back button closes it and leaves the page underneath where it was. */
export function DocumentViewer({ href, title, fileName, actions, onClose }: { href: string; title: string; fileName?: string | null; actions?: React.ReactNode; onClose: () => void }) {
  const close = React.useRef(onClose);
  close.current = onClose;
  const pushed = React.useRef(false);

  React.useEffect(() => {
    if (!pushed.current) {
      pushed.current = true;
      window.history.pushState({ ...window.history.state, hqViewer: true }, "");
    }
    const back = () => close.current();
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  // Closing with the button or Escape goes back through the same entry, so none is left behind.
  const dismiss = () => (window.history.state?.hqViewer ? window.history.back() : close.current());

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => (open ? null : dismiss())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-0 z-modal bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] focus:outline-none">
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          <DocumentReader
            href={href}
            title={title}
            fileName={fileName}
            className="h-full"
            actions={
              <>
                {actions}
                <DialogPrimitive.Close aria-label="Close" title="Close" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <LuX className="size-5" aria-hidden />
                </DialogPrimitive.Close>
              </>
            }
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
