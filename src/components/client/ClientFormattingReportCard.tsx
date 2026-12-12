import { LuMessageCircle } from "react-icons/lu";
import { IssueList } from "@/components/formatting/IssueList";
import { buttonVariants } from "@/components/ui/button";
import { TIER_COPY } from "@/lib/formatting/tier-copy";
import type { ClientFormattingReport } from "@/lib/formatting/run";
import { formatNaira } from "@/lib/utils";
import { educraftWaLink } from "@/lib/whatsapp";

/** Formatting delivered: the writing problems we noticed, free, and the way up to Editing & Formatting. */
export function ClientFormattingReportCard({ report, projectCode, whatsapp }: { report: ClientFormattingReport; projectCode: string; whatsapp: string }) {
  const heading = <h2 className="text-base font-semibold text-foreground">What we noticed in your writing</h2>;
  if (report.issues.length === 0) {
    return (
      <section className="rounded-2xl bg-success/10 p-5">
        {heading}
        <p className="mt-1 text-sm text-muted-foreground">Nothing to point out: no missing references, blanks or stock phrases that we could see.</p>
      </section>
    );
  }
  const name = TIER_COPY.EDIT_AND_FORMAT.name;
  return (
    <section className="space-y-3">
      <div>
        {heading}
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">We did not change your words. These are for you to look at before you submit, free of charge.</p>
      </div>
      <IssueList issues={report.issues} />
      {report.upgrade ? (
        <div className="rounded-2xl bg-zone p-5">
          <p className="text-sm text-foreground">
            Want us to fix these for you? Move up to {name} for <span className="font-mono tabular-nums">{formatNaira(report.upgrade)}</span> more. You pay only the difference.
          </p>
          <a
            href={educraftWaLink(whatsapp, `Hi EduCraft, I'd like to move ${projectCode} up to ${name} (${formatNaira(report.upgrade)} more).`)}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ className: "mt-3 min-h-12" })}
          >
            <LuMessageCircle className="size-4" aria-hidden />
            Ask on WhatsApp
          </a>
        </div>
      ) : null}
    </section>
  );
}
