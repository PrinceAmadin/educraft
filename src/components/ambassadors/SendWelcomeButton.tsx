"use client";

import * as React from "react";
import { LuCheck, LuCircleAlert, LuCopy, LuLoaderCircle, LuMail, LuMessageCircle } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { waLink } from "@/lib/whatsapp";

interface Welcome {
  callName: string;
  fullName: string;
  phone: string | null;
  waNumber: string | null;
  email: string | null;
  message: string;
}

/**
 * "Send WhatsApp welcome" on an ambassador's page: the same message approval
 * prepares (the Settings > Ambassador welcome template, filled for them, with
 * their existing welcome-page link), so the HOG can send it again to anyone who
 * never got it. There is no WhatsApp API: the chat opens with it typed and the
 * HOG taps send. Copy covers a missing or unreadable number.
 */
export function SendWelcomeButton({ ambassadorId }: { ambassadorId: string }) {
  const [open, setOpen] = React.useState(false);
  const [welcome, setWelcome] = React.useState<Welcome | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [emailing, setEmailing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [nameDraft, setNameDraft] = React.useState("");
  const [savingName, setSavingName] = React.useState(false);

  async function call(sendEmail: boolean, preferredName?: string): Promise<Welcome & { emailed: boolean | null }> {
    const res = await fetch(`/api/admin/ambassadors/${ambassadorId}/welcome`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(preferredName === undefined ? { sendEmail } : { sendEmail, preferredName }),
    });
    const data = (await res.json().catch(() => null)) as (Welcome & { emailed: boolean | null; error?: string }) | null;
    if (!res.ok || !data?.message) throw new Error(data?.error ?? "Could not prepare the welcome. Try again.");
    return data;
  }

  async function openDialog() {
    setOpen(true);
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const w = await call(false);
      setWelcome(w);
      setNameDraft(w.callName);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not prepare the welcome. Try again.");
    } finally {
      setLoading(false);
    }
  }

  async function copy() {
    if (!welcome) return;
    try {
      await navigator.clipboard.writeText(welcome.message);
      setNotice("Message copied. Paste it into their WhatsApp chat.");
    } catch {
      setNotice("Could not copy automatically. Select the message above and copy it.");
    }
  }

  async function saveName() {
    if (!nameDraft.trim() || nameDraft.trim() === welcome?.callName) return;
    setSavingName(true);
    setError(null);
    setNotice(null);
    try {
      const w = await call(false, nameDraft.trim());
      setWelcome(w);
      setNameDraft(w.callName);
      setNotice(`We'll call them ${w.callName} from now on.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the name.");
    } finally {
      setSavingName(false);
    }
  }

  async function email() {
    setEmailing(true);
    setError(null);
    setNotice(null);
    try {
      await call(true);
      setNotice(`Welcome email sent to ${welcome?.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The email could not be sent.");
    } finally {
      setEmailing(false);
    }
  }

  const waUrl = welcome?.waNumber ? waLink(welcome.waNumber, welcome.message) : null;

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={openDialog}>
        <LuMessageCircle className="size-4" aria-hidden />
        Send WhatsApp welcome
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Welcome message{welcome ? ` for ${welcome.callName}` : ""}</DialogTitle>
            <DialogDescription>
              The same message they get on approval, with their own ambassador link and welcome page. WhatsApp opens
              with it typed in: tap send there. Change the wording on Settings &gt; Ambassador welcome.
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LuLoaderCircle className="size-4 animate-spin" aria-hidden />
              Preparing their message…
            </p>
          ) : welcome ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="welcome-callname" className="text-sm font-medium text-foreground">
                  Greet them as
                </label>
                <div className="flex gap-2">
                  <Input
                    id="welcome-callname"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    maxLength={60}
                    className="max-w-[14rem]"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={saveName}
                    disabled={savingName || !nameDraft.trim() || nameDraft.trim() === welcome.callName}
                  >
                    {savingName ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
                    Use this name
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Full name: {welcome.fullName}. Their dashboard greets them by this name too.
                </p>
              </div>
              <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-zone p-3 font-sans text-sm text-foreground">
                {welcome.message}
              </pre>

              {waUrl ? (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <LuMessageCircle className="size-4" aria-hidden />
                  Open WhatsApp chat with {welcome.phone}
                </a>
              ) : (
                <p className="flex items-start gap-2 text-sm text-gold">
                  <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {welcome.phone
                    ? `${welcome.phone} doesn't read as a Nigerian WhatsApp number, so we can't open the chat. Copy the message and send it yourself, or correct the number with Edit.`
                    : "There is no phone number on record. Copy the message and send it yourself, or add their number with Edit."}
                </p>
              )}

              <div className="flex flex-col gap-2 sm:flex-row">
                <Button type="button" variant="outline" onClick={copy} className="sm:flex-1">
                  <LuCopy className="size-4" aria-hidden />
                  Copy message
                </Button>
                {welcome.email ? (
                  <Button type="button" variant="outline" onClick={email} disabled={emailing} className="sm:flex-1">
                    {emailing ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuMail className="size-4" aria-hidden />}
                    Email it too
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="flex items-start gap-2 text-sm text-danger">
              <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {error}
            </p>
          ) : notice ? (
            <p className="flex items-start gap-2 text-sm text-success">
              <LuCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
              {notice}
            </p>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
