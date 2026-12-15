import type { Metadata } from "next";
import { JournalsBoard } from "@/components/publication/JournalsBoard";
import { PageHeader } from "@/components/shared/PageHeader";
import { JOURNAL_TEXT } from "@/lib/publication/journal-rules";
import { listJournals } from "@/lib/services/publication/journals";

export const metadata: Metadata = { title: "Journals" };
export const dynamic = "force-dynamic";

/** What each journal asks of a manuscript: read from its guide, confirmed by the founder or the COO. */
export default async function JournalsPage() {
  return (
    <div className="space-y-7">
      <PageHeader title={JOURNAL_TEXT.heading} description={JOURNAL_TEXT.intro} />
      <JournalsBoard initial={await listJournals()} />
    </div>
  );
}
