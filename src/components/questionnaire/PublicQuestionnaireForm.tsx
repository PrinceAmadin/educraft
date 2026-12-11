"use client";

import { useEffect, useMemo, useState } from "react";
import {
  LuArrowLeft,
  LuArrowRight,
  LuCheck,
  LuEye,
  LuLoader,
} from "react-icons/lu";
import { cn } from "@/lib/utils";
import { PUBLIC_TEXT } from "@/lib/questionnaire/copy";
import type { QuestionnaireContent } from "@/lib/questionnaire/types";

const DEVICE_KEY = "q-device";

/** A random id this phone keeps, so one phone answers once (a soft guard; never sent anywhere else). */
function deviceId(): string | null {
  try {
    let id = window.localStorage.getItem(DEVICE_KEY);
    if (!id) {
      const bytes = new Uint8Array(18);
      window.crypto.getRandomValues(bytes);
      id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      window.localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

function Choice({
  name,
  label,
  checked,
  onPick,
}: {
  name: string;
  label: string;
  checked: boolean;
  onPick: () => void;
}) {
  return (
    <label
      className={cn(
        "flex min-h-[48px] cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
        checked
          ? "bg-primary/10 text-foreground ring-1 ring-primary/40"
          : "bg-input text-foreground hover:bg-zone",
      )}
    >
      <input
        type="radio"
        name={name}
        className="h-4 w-4 shrink-0 accent-primary"
        checked={checked}
        onChange={onPick}
      />
      <span>{label}</span>
    </label>
  );
}

/** `preview`: the same form, but Submit only checks the answers; nothing is sent or saved. */
export function PublicQuestionnaireForm({
  token,
  content,
  preview = false,
}: {
  token: string;
  content: QuestionnaireContent;
  preview?: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [device, setDevice] = useState<string | null>(null);
  useEffect(() => setDevice(deviceId()), []);

  const required = useMemo(
    () =>
      content.sections
        .filter((s) => s.kind !== "OPEN")
        .flatMap((s) => s.items.map((i) => i.id)),
    [content],
  );
  const answered = required.filter((id) => answers[id] !== undefined).length;
  const set = (id: string, v: string | number) =>
    setAnswers((a) => ({ ...a, [id]: v }));

  // One page at a time (11 Dec 2026, founder): the letter and consent first, then one section per page.
  const [page, setPage] = useState(0);
  const pages = content.sections.length + 1;
  const last = page === pages - 1;
  const section = page > 0 ? content.sections[page - 1] : null;
  const leftOnPage =
    section && section.kind !== "OPEN"
      ? section.items.filter((i) => answers[i.id] === undefined).length
      : 0;

  function go(to: number) {
    setError(null);
    setPage(to);
    if (typeof window !== "undefined")
      window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function next() {
    if (page === 0 && !consent) return setError(PUBLIC_TEXT.consentFirst);
    if (leftOnPage > 0) return setError(PUBLIC_TEXT.answerPage(leftOnPage));
    go(page + 1);
  }

  async function submit() {
    setError(null);
    if (!consent) return setError("Tick the box to agree to take part first.");
    if (answered < required.length)
      return setError(
        `Answer every question (${required.length - answered} left).`,
      );
    if (preview) return setDone(PUBLIC_TEXT.previewDone);
    setBusy(true);
    try {
      const res = await fetch(`/api/q/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers, device, consent: true }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) setDone(PUBLIC_TEXT.thanks);
      else if (res.status === 409 || res.status === 410)
        setDone(json.error ?? PUBLIC_TEXT.closed);
      else setError(json.error ?? "Something went wrong. Try again.");
    } catch {
      setError("No connection. Check your network and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-xl bg-zone p-8 text-center">
        <LuCheck className="mx-auto h-8 w-8 text-primary" aria-hidden />
        <p className="mt-3 text-base text-foreground">{done}</p>
        {preview ? (
          <button
            type="button"
            className="mt-4 min-h-[48px] text-sm font-semibold text-primary"
            onClick={() => setDone(null)}
          >
            {PUBLIC_TEXT.previewAgain}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {preview ? (
        <p className="flex items-start gap-2 rounded-lg bg-gold/10 p-3 text-sm text-foreground">
          <LuEye className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
          {PUBLIC_TEXT.previewBanner}
        </p>
      ) : null}
      <div className="space-y-2" aria-live="polite">
        <p className="text-xs font-medium text-muted-foreground">
          {PUBLIC_TEXT.pageOf(page + 1, pages)}
        </p>
        <div className="h-1.5 overflow-hidden rounded-full bg-zone">
          <div
            className="h-full rounded-full bg-primary transition-all duration-300"
            style={{ width: `${Math.round(((page + 1) / pages) * 100)}%` }}
          />
        </div>
      </div>

      {page === 0 ? (
        <>
          <header className="space-y-3">
            <h1 className="text-xl font-bold leading-snug text-foreground sm:text-2xl">
              {content.title}
            </h1>
            {content.note && (
              <p className="text-sm text-muted-foreground">{content.note}</p>
            )}
          </header>

          <section className="space-y-3 text-sm leading-relaxed text-foreground">
            <p>{content.consent.salutation}</p>
            {content.consent.body.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
            <p>
              {content.consent.signOff}
              <br />
              {content.consent.signatory}
            </p>
            <label className="mt-4 flex min-h-[48px] cursor-pointer items-start gap-3 rounded-lg bg-zone p-3">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 shrink-0 accent-primary"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>{PUBLIC_TEXT.consentAgree}</span>
            </label>
          </section>
        </>
      ) : null}

      {content.sections.map((s, si) =>
        si + 1 !== page ? null : (
          <section key={s.id} className="space-y-5">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Section {s.letter}: {s.title}
              </h2>
              {s.instruction && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {s.instruction}
                </p>
              )}
            </div>
            {s.items.map((it, i) => (
              <fieldset key={it.id} className="space-y-2">
                <legend className="text-sm font-medium text-foreground">
                  {i + 1}. {it.text}
                </legend>
                {s.kind === "CHOICE" && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {it.options.map((o) => (
                      <Choice
                        key={o}
                        name={it.id}
                        label={o}
                        checked={answers[it.id] === o}
                        onPick={() => set(it.id, o)}
                      />
                    ))}
                  </div>
                )}
                {s.kind === "LIKERT" && s.scale && (
                  <div className="grid gap-2 sm:grid-cols-4">
                    {s.scale.labels.map((l, k) => (
                      <Choice
                        key={l}
                        name={it.id}
                        label={l}
                        checked={answers[it.id] === s.scale!.scores[k]}
                        onPick={() => set(it.id, s.scale!.scores[k])}
                      />
                    ))}
                  </div>
                )}
                {s.kind === "OPEN" && (
                  <textarea
                    className="min-h-[96px] w-full rounded-lg bg-input px-3 py-2 text-sm text-foreground outline-none ring-1 ring-input-border focus:ring-primary"
                    maxLength={1000}
                    value={(answers[it.id] as string) ?? ""}
                    onChange={(e) => set(it.id, e.target.value)}
                  />
                )}
              </fieldset>
            ))}
          </section>
        ),
      )}

      <div className="space-y-3 pb-10">
        {error && <p className="text-sm text-danger">{error}</p>}
        {page > 0 ? (
          <p className="text-xs text-muted-foreground">
            {answered} of {required.length} answered
          </p>
        ) : null}
        <div className="flex gap-3">
          {page > 0 ? (
            <button
              type="button"
              onClick={() => go(page - 1)}
              disabled={busy}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-lg bg-zone px-5 text-sm font-semibold text-foreground transition-colors hover:bg-input sm:flex-none"
            >
              <LuArrowLeft className="h-4 w-4" aria-hidden />
              {PUBLIC_TEXT.back}
            </button>
          ) : null}
          {last ? (
            <button
              type="button"
              onClick={submit}
              disabled={busy}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60 sm:flex-none"
            >
              {busy && (
                <LuLoader className="h-4 w-4 animate-spin" aria-hidden />
              )}
              {PUBLIC_TEXT.submit}
            </button>
          ) : (
            <button
              type="button"
              onClick={next}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 sm:flex-none"
            >
              {PUBLIC_TEXT.next}
              <LuArrowRight className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
        {last ? (
          <p className="text-center text-xs font-semibold text-muted-foreground">
            {content.closing}
          </p>
        ) : null}
      </div>
    </div>
  );
}
