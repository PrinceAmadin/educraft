"use client";

import * as React from "react";
import { LuCircleAlert, LuLoaderCircle, LuRotateCcw } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/forms/Field";
import { FormActions } from "@/components/forms/FormActions";
import {
  DEFAULT_WELCOME_MESSAGE,
  PREVIEW_VALUES,
  WELCOME_PLACEHOLDERS,
  fillWelcomeMessage,
  validateWelcomeTemplate,
} from "@/lib/ambassadors/welcome-message";
import { formatDateTime } from "@/lib/utils";

interface State {
  template: string;
  isDefault: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
}

/**
 * The WhatsApp welcome template with its placeholders and a live preview. The
 * same `validateWelcomeTemplate` the server runs is run here, so a refusal
 * shows before Save.
 */
export function AmbassadorWelcomeEditor({
  initial,
  sender,
}: {
  initial: State;
  /** The signed-in executive: the preview shows the message as they would send it. */
  sender?: { name: string; title: string } | null;
}) {
  const [saved, setSaved] = React.useState(initial);
  const [text, setText] = React.useState(initial.template);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [confirmReset, setConfirmReset] = React.useState(false);

  const check = validateWelcomeTemplate(text);
  const preview = fillWelcomeMessage(text.trim() || DEFAULT_WELCOME_MESSAGE, {
    ...PREVIEW_VALUES,
    sender: sender ?? PREVIEW_VALUES.sender,
  });
  const dirty = text.trim() !== saved.template.trim();

  async function save(template: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/settings/ambassador-welcome", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template }),
      });
      const data = (await res.json().catch(() => null)) as (State & { error?: string }) | null;
      if (!res.ok || !data) throw new Error(data?.error ?? "Could not save the message.");
      setSaved(data);
      setText(data.template);
      setNotice(data.isDefault ? "Back to the default message." : "Saved. The next approval uses this message.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the message.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        save(text);
      }}
    >
      <div>
        <h2 className="text-lg font-semibold text-foreground">Ambassador welcome</h2>
        <p className="mt-1 max-w-[65ch] text-sm text-muted-foreground">
          The WhatsApp message the Head of Growth sends a new ambassador the moment they are approved. It opens already
          typed in a chat with them; you only tap send. Write the placeholders below where each ambassador&apos;s own
          details should go — the system fills them in for every ambassador automatically.
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          {saved.isDefault
            ? "Using the default message."
            : `Last changed ${saved.updatedAt ? formatDateTime(saved.updatedAt) : ""}${saved.updatedByName ? ` by ${saved.updatedByName}` : ""}.`}
        </p>
      </div>

      <div className="rounded-xl bg-zone p-4">
        <p className="meta-label">Placeholders</p>
        <dl className="mt-2 space-y-1.5 text-sm">
          {WELCOME_PLACEHOLDERS.map((p) => (
            <div key={p.token} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
              <dt className="shrink-0 font-mono text-xs font-medium text-primary sm:w-40 sm:pt-0.5">{p.token}</dt>
              <dd className="text-muted-foreground">{p.meaning}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Field
          label="Welcome message"
          htmlFor="welcomeMessage"
          error={!check.ok ? check.error : undefined}
          hint="Keep {WELCOME_PAGE}: it is how they get into the WhatsApp group. Leave empty to reset to the default."
        >
          <Textarea
            id="welcomeMessage"
            rows={20}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setNotice(null);
            }}
            className="font-sans"
          />
        </Field>

        <div className="space-y-1.5">
          <p className="text-sm font-medium text-foreground">Preview</p>
          <div className="whitespace-pre-wrap break-words rounded-xl bg-elevated p-4 text-sm text-foreground shadow-soft">
            {preview}
          </div>
          <p className="text-xs text-muted-foreground">With a sample ambassador. Each real one gets their own name and links.</p>
        </div>
      </div>

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
      {notice ? <p className="text-sm text-success">{notice}</p> : null}

      <FormActions>
        <Button
          type="button"
          variant="ghost"
          disabled={busy || saved.isDefault}
          onClick={() => {
            if (!confirmReset) {
              setConfirmReset(true);
              return;
            }
            setConfirmReset(false);
            save("");
          }}
          onBlur={() => setConfirmReset(false)}
        >
          <LuRotateCcw className="size-4" aria-hidden />
          {confirmReset ? "Tap again to replace your wording" : "Reset to default"}
        </Button>
        <Button type="submit" disabled={busy || !dirty || !check.ok}>
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
          Save message
        </Button>
      </FormActions>
    </form>
  );
}
