"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { LuCircleAlert, LuCircleCheck, LuKeyRound, LuLoaderCircle } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/Field";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { createLoginSchema, type CreateLoginInput } from "@/lib/validations/portal-access";

/**
 * The client's sign-in, from the client page (founder only). With no login it
 * makes one with a password; on a client login it sets a new password (a login
 * made by a sign-in code has one nobody knows). A worker, ambassador or
 * executive login is that person's one login: it is shown, never changed here.
 */
export function ClientLoginControl({
  clientId,
  email,
  login,
  readOnly,
}: {
  clientId: string;
  email: string | null;
  login: { email: string; role: string } | null;
  readOnly: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const isClientLogin = login?.role === "CLIENT";

  const chip = login ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-xs font-medium text-success">
      <LuCircleCheck className="size-3.5" aria-hidden />
      {isClientLogin ? "Portal login active" : `Signs in with their ${login.role.toLowerCase().replace(/_/g, " ")} login`}
    </span>
  ) : (
    <span className="text-xs text-muted-foreground">No portal login yet</span>
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      {chip}
      {!readOnly && (!login || isClientLogin) ? (
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
          <LuKeyRound className="size-4" aria-hidden />
          {login ? "Set password" : "Create login"}
        </Button>
      ) : null}
      {notice ? <p className="w-full text-xs text-success">{notice}</p> : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          {open ? (
            <LoginForm
              endpoint={`/api/admin/clients/${clientId}/login`}
              prefillEmail={login?.email ?? email ?? ""}
              emailLocked={Boolean(login || email)}
              mode={login ? "password" : "create"}
              onDone={(message) => {
                setOpen(false);
                setNotice(message);
                router.refresh();
              }}
              onCancel={() => setOpen(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const OUTCOME_TEXT: Record<string, string> = {
  created: "Login created. Share the email and password with the client; they sign in at /login.",
  password_set: "Password set. The client can sign in with it now.",
  linked: "That email already had a login, so this client now uses it. Its password was not changed.",
};

function LoginForm({
  endpoint,
  prefillEmail,
  emailLocked,
  mode,
  onDone,
  onCancel,
}: {
  endpoint: string;
  prefillEmail: string;
  emailLocked: boolean;
  mode: "create" | "password";
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CreateLoginInput>({
    resolver: zodResolver(createLoginSchema),
    defaultValues: { email: prefillEmail, password: "" },
  });

  const onSubmit = async (data: CreateLoginInput) => {
    setSubmitError(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = (await res.json().catch(() => null)) as { error?: string; outcome?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? "Could not create the login.");
      onDone(OUTCOME_TEXT[body?.outcome ?? "created"] ?? OUTCOME_TEXT.created);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not create the login.");
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{mode === "password" ? "Set the client's password" : "Create client login"}</DialogTitle>
        <DialogDescription>They can sign in to their dashboard immediately with this email and password.</DialogDescription>
      </DialogHeader>
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <Field label="Email" required htmlFor="client-login-email" error={errors.email?.message}>
          <Input
            id="client-login-email"
            type="email"
            inputMode="email"
            autoComplete="off"
            readOnly={emailLocked}
            {...register("email")}
          />
        </Field>
        <Field
          label="Password"
          required
          htmlFor="client-login-password"
          error={errors.password?.message}
          hint="At least 8 characters. Share it with the client privately"
        >
          <Input id="client-login-password" type="text" autoComplete="new-password" {...register("password")} />
        </Field>

        {submitError ? (
          <p className="flex items-start gap-2 text-sm text-danger">
            <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {submitError}
          </p>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={isSubmitting}>
            {isSubmitting ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
            {mode === "password" ? "Set password" : "Create login"}
          </Button>
        </div>
      </form>
    </>
  );
}
