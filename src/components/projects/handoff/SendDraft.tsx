"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuCircleCheck, LuLoaderCircle, LuSend, LuUpload } from "react-icons/lu";
import { Button, buttonVariants } from "@/components/ui/button";
import { SEND_DRAFT_TEXT, type HandInState } from "@/lib/operations/hand-in";

/**
 * What to do with a draft HQ has finished: read it, then send it as it is (only when every check
 * passed), or upload a corrected version. The same on the specialist's and the admin's page.
 */
export function SendDraft({
  side,
  projectCode,
  draft,
  handIn,
  failed,
  toQa,
  against,
  onSent,
}: {
  side: "worker" | "admin";
  projectCode: string;
  draft: { kind: "paper"; number: number } | { kind: "ent" } | { kind: "deck"; number: number };
  handIn: HandInState | undefined;
  /** How many of HQ's own checks failed. */
  failed: number;
  /** The finished work goes to QA; slides on a report go to the COO. */
  toQa: boolean;
  /** "the client's report", "the client's brief". */
  against: string;
  onSent: () => void;
}) {
  const router = useRouter();
  const code = encodeURIComponent(projectCode);
  const id = React.useId();
  const [read, setRead] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [sent, setSent] = React.useState<string | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/${side}/projects/${code}/draft`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft, read }) });
      const data = (await res.json().catch(() => null)) as { error?: string; movedToQa?: boolean; missing?: string[] } | null;
      if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
      setSent(SEND_DRAFT_TEXT.sent(Boolean(data?.movedToQa), data?.missing ?? []));
      onSent();
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (sent || handIn?.state === "WAITING" || handIn?.state === "RELEASED") {
    return (
      <p className="flex items-start gap-2 text-sm text-foreground" role="status">
        <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
        {sent ?? (handIn?.state === "RELEASED" ? SEND_DRAFT_TEXT.released : SEND_DRAFT_TEXT.waiting)}
      </p>
    );
  }
  if (!handIn || handIn.state === "CLOSED") return handIn?.reason ? <p className="text-sm text-muted-foreground">{handIn.reason}</p> : null;

  const uploadLink = (
    <Link href={`/${side}/projects/${code}?tab=documents`} className={buttonVariants({ variant: "outline", className: "min-h-[48px]" })}>
      <LuUpload className="size-4" aria-hidden />
      {SEND_DRAFT_TEXT.upload}
    </Link>
  );

  return (
    <section aria-labelledby={`${id}-h`} className="space-y-3">
      <h4 id={`${id}-h`} className="text-sm font-semibold text-foreground">
        {SEND_DRAFT_TEXT.heading}
      </h4>
      {handIn.state === "RETURNED" || failed ? (
        <>
          <p className="text-sm text-muted-foreground">
            {handIn.state === "RETURNED" ? SEND_DRAFT_TEXT.returned : SEND_DRAFT_TEXT.failed}
            {handIn.reason ? <span className="mt-1 block whitespace-pre-wrap text-foreground">{handIn.reason}</span> : null}
          </p>
          {uploadLink}
        </>
      ) : (
        <>
          <p className="max-w-3xl text-sm text-muted-foreground">{SEND_DRAFT_TEXT.body(against)}</p>
          <label className="flex min-h-11 items-start gap-2.5 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-primary" checked={read} onChange={(e) => setRead(e.target.checked)} />
            {SEND_DRAFT_TEXT.tick(against)}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-[48px]" disabled={!read || busy} onClick={() => void send()}>
              {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuSend className="size-4" aria-hidden />}
              {SEND_DRAFT_TEXT.send(toQa)}
            </Button>
            {uploadLink}
          </div>
        </>
      )}
      {error ? (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </section>
  );
}
