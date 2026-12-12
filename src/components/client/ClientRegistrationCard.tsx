"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleCheck, LuLoaderCircle } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { RegistrationView } from "@/lib/services/registration-view";
import { REGISTRATION_TEXT } from "@/lib/registration/rules";
import { cn } from "@/lib/utils";

/**
 * The Topic tab of a registered project: tell us the approved topic (picked
 * from the student's own list, or typed), or buy three topics when their
 * supervisor asks for them. Nothing is actionable in the admin's preview.
 */
export function ClientRegistrationCard({ projectCode, view, preview = false }: { projectCode: string; view: RegistrationView; preview?: boolean }) {
  const router = useRouter();
  const text = REGISTRATION_TEXT;
  const [picked, setPicked] = React.useState<string | null>(null);
  const [typed, setTyped] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const waiting = view.stage === "AWAITING_TOPIC" || view.stage === "TOPICS_UNAPPROVED";

  async function post(body: Record<string, unknown>, key: string) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(`/api/client/projects/${encodeURIComponent(projectCode)}/registration`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; authorizationUrl?: string } | null;
      if (!res.ok || !data) throw new Error(data?.error ?? "Something went wrong. Try again.");
      if (data.authorizationUrl) {
        window.location.href = data.authorizationUrl;
        return; // stay busy until Paystack opens
      }
      startTransition(() => router.refresh());
      setBusy(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setBusy(null);
    }
  }

  const blocked = busy !== null || pending;
  const spin = (key: string) => (busy === key ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null);

  return (
    <section className="space-y-8">
      <RegistrationSummary view={view} />

      {waiting ? (
        <div className="space-y-4">
          <h2 className="text-base font-semibold text-foreground">{text.approvedQuestion}</h2>
          {view.topics.length > 0 ? (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm text-muted-foreground">{text.pickLabel}</legend>
              {view.topics.map((t) => (
                <label
                  key={t}
                  className={cn(
                    "flex min-h-12 cursor-pointer items-start gap-3 rounded-xl p-3.5 text-sm text-foreground transition-colors",
                    picked === t ? "bg-primary/10" : "bg-zone",
                  )}
                >
                  <input
                    type="radio"
                    name="approved-topic"
                    className="mt-0.5 size-4 shrink-0 accent-teal-600"
                    checked={picked === t}
                    disabled={preview || blocked}
                    onChange={() => {
                      setPicked(t);
                      setTyped(t);
                    }}
                  />
                  <span className="min-w-0">{t}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {preview ? null : (
            <>
              <div className="space-y-2">
                <label htmlFor="approved-topic-text" className="block text-sm font-medium text-foreground">
                  {view.topics.length > 0 ? text.modifiedLabel : text.typeApprovedLabel}
                </label>
                <Textarea id="approved-topic-text" rows={3} maxLength={300} value={typed} onChange={(e) => setTyped(e.target.value)} />
              </div>
              <Button type="button" size="lg" className="w-full sm:w-auto" disabled={blocked || !typed.trim()} onClick={() => void post({ action: "submit_topic", title: typed }, "submit")}>
                {spin("submit")}
                {text.submitApproved}
              </Button>
            </>
          )}
        </div>
      ) : null}

      {view.canBuyTopics && view.topicFee ? (
        <div className="space-y-3 rounded-2xl bg-zone p-5">
          <h2 className="text-base font-semibold text-foreground">{text.needTopicsQuestion}</h2>
          <p className="text-sm text-muted-foreground">{text.buyTopicsHint(view.topicFee)}</p>
          {preview ? null : (
            <Button type="button" variant="outline" className="h-auto min-h-12 w-full whitespace-normal sm:w-auto" disabled={blocked} onClick={() => void post({ action: "buy_topics" }, "buy")}>
              {spin("buy")}
              {text.buyTopics(view.topicFee)}
            </Button>
          )}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** Where the registration stands, on both the Progress and the Topic tab. */
export function RegistrationSummary({ view }: { view: RegistrationView }) {
  const submitted = view.stage === "TOPIC_SUBMITTED";
  return (
    <div className={cn("space-y-2 rounded-2xl p-5", submitted ? "bg-success/10" : "bg-primary/10")}>
      <p className="flex items-start gap-2 text-[15px] font-medium leading-snug text-foreground">
        <LuCircleCheck className={cn("mt-0.5 size-4 shrink-0", submitted ? "text-success" : "text-primary")} aria-hidden />
        {submitted && view.approvedTopic ? REGISTRATION_TEXT.submittedLine(view.approvedTopic) : REGISTRATION_TEXT.stageHeadline[view.stage]}
      </p>
      <p className="text-sm text-muted-foreground">{REGISTRATION_TEXT.servicesLine(view.services.map((s) => s.serviceName))}</p>
      <p className="text-sm text-muted-foreground">{REGISTRATION_TEXT.creditLine(view.credit)}</p>
    </div>
  );
}
