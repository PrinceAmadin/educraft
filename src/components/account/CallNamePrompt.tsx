"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuLoaderCircle, LuUserRound } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CALL_NAME_TEXT, validatePreferredName } from "@/lib/call-name";

/**
 * "What should we call you?" — shown once on a dashboard to someone who has not
 * answered (`variant="prompt"`), and as an always-there field on their profile
 * (`variant="field"`). Saves to their own login only.
 */
export function CallNamePrompt({
  current,
  variant = "prompt",
}: {
  current: string | null;
  variant?: "prompt" | "field";
}) {
  const router = useRouter();
  const [value, setValue] = React.useState(current ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const checked = validatePreferredName(value);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/me/preferred-name", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferredName: checked.value }),
      });
      const data = (await res.json().catch(() => null)) as { preferredName?: string; error?: string } | null;
      if (!res.ok || !data?.preferredName) throw new Error(data?.error ?? "Could not save. Try again.");
      setValue(data.preferredName);
      setSaved(data.preferredName);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <form onSubmit={save} className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          aria-label={CALL_NAME_TEXT.label}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setSaved(null);
          }}
          autoComplete="given-name"
          maxLength={60}
          className="sm:max-w-xs"
        />
        <Button type="submit" disabled={busy} className="sm:w-auto">
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
          {CALL_NAME_TEXT.save}
        </Button>
      </div>
      {error ? (
        <p className="flex items-start gap-1.5 text-xs text-danger">
          <LuCircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : saved ? (
        <p className="text-xs text-success">
          {CALL_NAME_TEXT.saved} {saved}.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{CALL_NAME_TEXT.hint}</p>
      )}
    </form>
  );

  if (variant === "field") {
    return (
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-foreground">{CALL_NAME_TEXT.label}</p>
        {form}
      </div>
    );
  }

  return (
    <section className="surface space-y-3 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
          <LuUserRound className="size-4" aria-hidden />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-foreground">{CALL_NAME_TEXT.promptTitle}</h2>
          <p className="text-sm text-muted-foreground">{CALL_NAME_TEXT.promptBody}</p>
        </div>
      </div>
      {form}
    </section>
  );
}
