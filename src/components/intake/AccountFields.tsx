"use client";

import * as React from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { LuCircleAlert, LuCircleCheck, LuEye, LuEyeOff, LuInfo, LuLoaderCircle } from "react-icons/lu";
import { Field } from "@/components/forms/Field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { INTAKE_ACCOUNT_TEXT as T, INTAKE_PASSWORD_MIN, type IntakeAccountKind } from "@/lib/intake-account";
import { CALL_NAME_TEXT } from "@/lib/call-name";
import type { IntakeSubmitInput } from "@/lib/validations/intake";

/**
 * Where the form keeps what it learned about the email, so Continue can refuse
 * to leave the details step until the login part is settled.
 */
export type AccountState =
  | { kind: "unknown" }
  | { kind: "checking" }
  | { kind: IntakeAccountKind; ready: boolean };

export const AccountStateContext = React.createContext<{
  state: AccountState;
  setState: React.Dispatch<React.SetStateAction<AccountState>>;
} | null>(null);

function noop() {}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "What should we call you?" — sits beside the full name. */
export function PreferredNameField() {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  return (
    <Field
      label={CALL_NAME_TEXT.label}
      required
      htmlFor="preferredName"
      error={errors.preferredName?.message}
      hint={CALL_NAME_TEXT.hint}
    >
      <Input id="preferredName" autoComplete="given-name" maxLength={60} {...register("preferredName")} />
    </Field>
  );
}

/**
 * The login part of the order form, under the email (founder, 4 Dec 2026):
 * a new email chooses a password here; an email that already has an EduCraft
 * account (client, specialist, ambassador or team) joins it; an email that has
 * ordered before without a password proves the inbox with an emailed code.
 */
export function AccountFields() {
  const ctx = React.useContext(AccountStateContext);
  const {
    register,
    control,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const email = (useWatch({ control, name: "email" }) ?? "").trim();
  const state = ctx?.state ?? { kind: "unknown" };
  // React's own setter: stable, so the check below never re-runs because state changed.
  const setState = ctx?.setState ?? noop;
  const [show, setShow] = React.useState(false);
  const lastChecked = React.useRef<string>("");
  const cleared = React.useRef(false);

  // Ask the server what this email is to us, once the typing stops.
  React.useEffect(() => {
    if (!EMAIL_RE.test(email)) {
      if (lastChecked.current !== "" || !cleared.current) setState({ kind: "unknown" });
      lastChecked.current = "";
      cleared.current = true;
      return;
    }
    cleared.current = false;
    if (email.toLowerCase() === lastChecked.current) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setState({ kind: "checking" });
      try {
        const res = await fetch("/api/intake/account", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
          signal: ctrl.signal,
        });
        const data = (await res.json().catch(() => null)) as { kind?: IntakeAccountKind } | null;
        if (!res.ok || !data?.kind) throw new Error();
        lastChecked.current = email.toLowerCase();
        // A new email is ready once its password passes the form's own rules.
        setState({ kind: data.kind, ready: data.kind !== "returning" });
      } catch {
        if (ctrl.signal.aborted) return;
        // Could not check: fall back to asking for a password; the server decides on submit.
        lastChecked.current = "";
        setState({ kind: "new", ready: true });
      }
    }, 600);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [email, setState]);

  if (state.kind === "unknown") return null;

  return (
    <div className="space-y-3 rounded-xl bg-zone p-4 sm:col-span-2">
      <p className="text-sm font-semibold text-foreground">{T.heading}</p>

      {state.kind === "checking" ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LuLoaderCircle className="size-4 animate-spin" aria-hidden />
          {T.checking}
        </p>
      ) : state.kind === "new" ? (
        <>
          <p className="text-sm text-muted-foreground">{T.newIntro}</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={T.password} required htmlFor="password" error={errors.password?.message} hint={T.passwordHint}>
              <div className="relative">
                <Input
                  id="password"
                  type={show ? "text" : "password"}
                  autoComplete="new-password"
                  className="pr-12"
                  {...register("password")}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  className="absolute inset-y-0 right-0 grid w-12 place-items-center text-muted-foreground hover:text-foreground"
                  aria-label={show ? "Hide password" : "Show password"}
                >
                  {show ? <LuEyeOff className="size-4" aria-hidden /> : <LuEye className="size-4" aria-hidden />}
                </button>
              </div>
            </Field>
            <Field label={T.confirm} required htmlFor="passwordConfirm" error={errors.passwordConfirm?.message}>
              <Input
                id="passwordConfirm"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                {...register("passwordConfirm")}
              />
            </Field>
          </div>
        </>
      ) : state.kind === "login" ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <LuInfo className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span>
            {T.loginIntro}{" "}
            <a
              href={`/login/set-password?email=${encodeURIComponent(email)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {T.forgot}
            </a>
          </span>
        </p>
      ) : (
        <ReturningClient email={email} done={state.ready} onDone={() => setState({ kind: "returning", ready: true })} />
      )}
    </div>
  );
}

/** An email that ordered before without a password: a code to the inbox, then a password, all here. */
function ReturningClient({ email, done, onDone }: { email: string; done: boolean; onDone: () => void }) {
  const [phase, setPhase] = React.useState<"start" | "code">("start");
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  if (done) {
    return (
      <p className="flex items-start gap-2 text-sm text-success">
        <LuCircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        {T.passwordSet}
      </p>
    );
  }

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/client/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: email }),
      });
      const data = (await res.json().catch(() => null)) as
        | { status?: string; sentTo?: string; retryAfter?: number; codeStillValid?: boolean; error?: string }
        | null;
      if (!res.ok) throw new Error(data?.error ?? "Could not send the code. Try again.");
      if (data?.status === "sent" || (data?.status === "wait" && data.codeStillValid)) {
        setSentTo(data.sentTo ?? email);
        setPhase("code");
      } else if (data?.status === "wait") {
        throw new Error(`Please wait ${data.retryAfter ?? 60} seconds before asking for another code.`);
      } else {
        throw new Error("We couldn't send a code to this email. Message us on WhatsApp and we'll help.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the code. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setError(null);
    if (!/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code from the email.");
    if (password.length < INTAKE_PASSWORD_MIN) return setError(T.tooShort);
    if (password !== confirm) return setError(T.mismatch);
    setBusy(true);
    try {
      const res = await fetch("/api/client/password/set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: email, code: code.trim(), password }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !data?.ok) throw new Error(data?.error ?? "That code did not work.");
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That code did not work.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{T.returningIntro}</p>
      {phase === "start" ? (
        <Button type="button" variant="outline" onClick={sendCode} disabled={busy}>
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
          {T.sendCode}
        </Button>
      ) : (
        <>
          {sentTo ? <p className="text-sm text-foreground">{T.codeSentTo(sentTo)}</p> : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label={T.code} htmlFor="returningCode">
              <Input
                id="returningCode"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </Field>
            <Field label={T.password} htmlFor="returningPassword" hint={T.passwordHint}>
              <Input
                id="returningPassword"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Field label={T.confirm} htmlFor="returningConfirm">
              <Input
                id="returningConfirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={save} disabled={busy}>
              {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
              {T.setPassword}
            </Button>
            <Button type="button" variant="ghost" onClick={sendCode} disabled={busy}>
              {T.resend}
            </Button>
          </div>
        </>
      )}
      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </div>
  );
}
