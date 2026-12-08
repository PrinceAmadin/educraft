"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuInfo, LuLoaderCircle } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/Field";
import { NAME_PART_MAX, NAME_PARTS_TEXT as T } from "@/lib/call-name";

export interface NamePartsValue {
  surname: string;
  firstName: string;
  middleName: string;
}

/**
 * The person's own name in three boxes, on their profile. Saves to their own
 * login; their records take the surname-first order when the words match, and
 * the form says so plainly when a record keeps its old name.
 */
export function NamePartsForm({ initial }: { initial: NamePartsValue }) {
  const router = useRouter();
  const [value, setValue] = React.useState<NamePartsValue>(initial);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);
  const [kept, setKept] = React.useState<string[]>([]);

  const dirty =
    value.surname.trim() !== initial.surname ||
    value.firstName.trim() !== initial.firstName ||
    value.middleName.trim() !== initial.middleName;

  function set(key: keyof NamePartsValue, v: string) {
    setValue((prev) => ({ ...prev, [key]: v }));
    setSaved(null);
    setError(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/me/name", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
      });
      const data = (await res.json().catch(() => null)) as
        | { preferredName?: string; keptNames?: string[]; error?: string }
        | null;
      if (!res.ok || !data?.preferredName) throw new Error(data?.error ?? "Could not save. Try again.");
      setSaved(data.preferredName);
      setKept(data.keptNames ?? []);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3">
      <div>
        <p className="text-sm font-medium text-foreground">{T.profileTitle}</p>
        <p className="text-xs text-muted-foreground">{T.profileHelp}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label={T.surname} required htmlFor="me-surname">
          <Input
            id="me-surname"
            autoComplete="family-name"
            maxLength={NAME_PART_MAX}
            value={value.surname}
            onChange={(e) => set("surname", e.target.value)}
          />
        </Field>
        <Field label={T.firstName} required htmlFor="me-first">
          <Input
            id="me-first"
            autoComplete="given-name"
            maxLength={NAME_PART_MAX}
            value={value.firstName}
            onChange={(e) => set("firstName", e.target.value)}
          />
        </Field>
        <Field label={T.middleName} htmlFor="me-middle" hint={T.middleHint}>
          <Input
            id="me-middle"
            autoComplete="additional-name"
            maxLength={NAME_PART_MAX}
            value={value.middleName}
            onChange={(e) => set("middleName", e.target.value)}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={busy || !dirty}>
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
          {T.save}
        </Button>
        {error ? (
          <span className="inline-flex items-start gap-1.5 text-xs text-danger">
            <LuCircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {error}
          </span>
        ) : saved ? (
          <span className="text-xs text-success">
            {T.saved} {saved}.
          </span>
        ) : null}
      </div>
      {saved && kept.length > 0 ? (
        <p className="inline-flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
          <LuInfo className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{kept.map((n) => T.recordKept(n)).join(" ")}</span>
        </p>
      ) : null}
    </form>
  );
}
