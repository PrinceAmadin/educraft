"use client";

import * as React from "react";
import { DocumentReader } from "@/components/documents/viewer/DocumentReader";
import { cn } from "@/lib/utils";

/**
 * On a computer the document under review sits beside the checklist, so nothing has to be downloaded to judge
 * it. Below 1280px there is no room for both: the page stays one column and View opens the document full screen.
 */
export function QaReadingSplit({ docs, children }: { docs: { title: string; href: string; fileName: string }[]; children: React.ReactNode }) {
  const [wide, setWide] = React.useState(false);
  const [at, setAt] = React.useState(0);
  React.useEffect(() => {
    const query = window.matchMedia("(min-width: 1280px)");
    const read = () => setWide(query.matches);
    read();
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);

  const doc = docs[at] ?? docs[0];
  if (!doc) return <>{children}</>;
  return (
    <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_380px] xl:gap-8">
      <div className="hidden xl:block">
        <div className="sticky top-20 flex h-[calc(100dvh-6.5rem)] flex-col">
          {docs.length > 1 ? (
            <div role="tablist" aria-label="Documents under review" className="mb-2 flex gap-1 overflow-x-auto">
              {docs.map((d, i) => (
                <button key={d.href} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)} className={cn("min-h-10 shrink-0 rounded-lg px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", i === at ? "bg-card font-medium text-foreground shadow-soft" : "text-muted-foreground hover:bg-elevated hover:text-foreground")}>
                  {d.title}
                </button>
              ))}
            </div>
          ) : null}
          {wide ? <DocumentReader key={doc.href} href={doc.href} title={doc.title} fileName={doc.fileName} className="flex-1 overflow-hidden rounded-2xl shadow-soft" /> : null}
        </div>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
