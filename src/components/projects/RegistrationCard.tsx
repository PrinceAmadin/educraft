"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LuLoaderCircle, LuRocket } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/confirm";
import type { RegistrationView } from "@/lib/services/registration-view";
import { REGISTRATION_STAFF_TEXT, isOpenRegistration } from "@/lib/registration/rules";
import { cn, formatNaira } from "@/lib/utils";

/** A registration as staff work it: what they registered for, the approved topic, then Activate. */
export function RegistrationCard({ view, endpoint }: { view: RegistrationView; endpoint: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [title, setTitle] = React.useState(view.approvedTopic ?? "");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = React.useTransition();
  const text = REGISTRATION_STAFF_TEXT;
  const open = isOpenRegistration(view.stage);
  const ready = view.stage === "TOPIC_SUBMITTED";
  const blocked = busy !== null || pending;

  React.useEffect(() => setTitle(view.approvedTopic ?? ""), [view.approvedTopic]);

  async function post(body: Record<string, unknown>, key: string) {
    setBusy(key);
    setMessage(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "Something went wrong. Try again.");
      setMessage({ ok: true, text: data?.message ?? "Saved." });
      startTransition(() => router.refresh());
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Something went wrong. Try again." });
    } finally {
      setBusy(null);
    }
  }
  const spin = (key: string) => (busy === key ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null);
  const unmade = view.stage === "ACTIVATED" ? view.services.filter((s) => !s.projectCode) : [];

  return (
    <div className="max-w-2xl space-y-8">
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-foreground">{text.registeredFor}</h3>
        <ul className="space-y-2">
          {view.services.map((s) => (
            <li key={s.serviceId} className="flex flex-wrap items-center gap-2 text-sm text-foreground">
              {s.serviceName}
              {s.main && view.services.length > 1 ? (
                <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">Main</span>
              ) : null}
              {s.projectCode && s.projectCode !== view.projectId ? (
                <Link href={`/admin/projects/${s.projectCode}`} className="font-mono text-primary hover:underline">
                  {s.projectCode}
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">{text.paidIn(formatNaira(view.credit), view.stage === "ACTIVATED")}</p>
      </section>

      {view.topics.length > 0 ? (
        <section className="space-y-3">
          <h3 className="text-base font-semibold text-foreground">{text.topicsGiven}</h3>
          <ol className="space-y-2">
            {view.topics.map((t, i) => (
              <li key={t} className="flex items-start gap-3 text-sm text-foreground">
                <span className="mt-0.5 font-mono text-xs text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1">{t}</span>
                {open && t !== title ? (
                  <button type="button" onClick={() => setTitle(t)} className="-my-2 min-h-11 shrink-0 px-2 text-sm font-medium text-primary hover:underline">
                    Use
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {open ? (
        <section className="space-y-3">
          <label htmlFor="registration-topic" className="block text-base font-semibold text-foreground">
            {text.approvedTopic}
          </label>
          <p className="text-sm text-muted-foreground">{ready ? text.approvedHintReady : text.approvedHint}</p>
          <Textarea id="registration-topic" rows={3} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {ready ? (
              <Button
                type="button"
                disabled={blocked || title.trim() !== view.approvedTopic}
                onClick={async () => {
                  if (await confirm({ title: text.activateTitle, description: text.activateConfirm(view.services.length), confirmLabel: text.activate }))
                    await post({ action: "activate" }, "activate");
                }}
              >
                {spin("activate") ?? <LuRocket className="size-4" aria-hidden />}
                {text.activate}
              </Button>
            ) : null}
            <Button
              type="button"
              variant={ready ? "outline" : "default"}
              disabled={blocked || !title.trim() || title.trim() === view.approvedTopic}
              onClick={() => void post({ action: "save_topic", title }, "save_topic")}
            >
              {spin("save_topic")}
              {text.saveTopic}
            </Button>
            {ready ? (
              <Button type="button" variant="ghost" disabled={blocked} onClick={() => void post({ action: "reopen" }, "reopen")}>
                {spin("reopen")}
                {text.reopen}
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      {unmade.length > 0 ? (
        <section className="space-y-3 rounded-2xl bg-gold/10 p-5">
          <p className="text-sm text-foreground">{text.restMissing(unmade.map((s) => s.serviceName))}</p>
          <Button type="button" variant="outline" disabled={blocked} onClick={() => void post({ action: "create_rest" }, "create_rest")}>
            {spin("create_rest")}
            {text.buildRest}
          </Button>
        </section>
      ) : null}

      {message ? (
        <p role={message.ok ? "status" : "alert"} className={cn("text-sm", message.ok ? "text-success" : "text-danger")}>
          {message.text}
        </p>
      ) : null}

      {open ? (
        <Button
          type="button"
          variant="ghost"
          disabled={blocked}
          className="text-muted-foreground"
          onClick={async () => {
            if (await confirm({ title: text.closeTitle, description: text.closeConfirm, confirmLabel: text.close, tone: "danger" })) await post({ action: "close" }, "close");
          }}
        >
          {spin("close")}
          {text.close}
        </Button>
      ) : view.stage === "CLOSED" ? (
        <Button type="button" variant="outline" disabled={blocked} onClick={() => void post({ action: "reopen" }, "reopen")}>
          {spin("reopen")}
          {text.reopenClosed}
        </Button>
      ) : null}
    </div>
  );
}
