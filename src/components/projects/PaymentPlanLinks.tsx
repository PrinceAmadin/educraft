"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LuBan, LuCheck, LuCircleAlert, LuCopy, LuHandshake, LuLink, LuLoaderCircle, LuMessageCircle, LuWallet } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/forms/Field";
import { FormSection } from "@/components/forms/FormSection";
import { EmptyState } from "@/components/shared/EmptyState";
import { INSTALMENT_TEXT, MAX_PARTS, MIN_PARTS } from "@/lib/finance/instalment-rules";
import { TRUST_REASON_MIN, TRUST_TEXT } from "@/lib/trust";
import { cn, formatDate } from "@/lib/utils";

type ServiceOption = { serviceCode: string; serviceName: string };

export interface PlanOfferRow {
  id: string;
  /** [] = the standard terms (a trusted link only). */
  shares: number[];
  summary: string;
  trusted: boolean;
  serviceCode: string | null;
  clientEmail: string | null;
  note: string | null;
  link: string;
  createdAt: string;
  expiresAt: string;
  state: "open" | "used" | "revoked" | "expired";
  projectCode: string | null;
}

const STATE_STYLE: Record<PlanOfferRow["state"], string> = {
  open: "bg-primary/10 text-primary",
  used: "bg-success/15 text-success",
  revoked: "bg-elevated text-muted-foreground",
  expired: "bg-elevated text-muted-foreground",
};
const STATE_LABEL: Record<PlanOfferRow["state"], string> = { open: "Open", used: "Used", revoked: "Withdrawn", expired: "Expired" };

export function PaymentPlanLinks({
  services,
  offers,
  minFirstShare,
  defaultShares,
  canTrust,
}: {
  services: ServiceOption[];
  offers: PlanOfferRow[];
  minFirstShare: number;
  defaultShares: number[];
  /** Only the CEO may trust a client (src/lib/trust.ts). */
  canTrust: boolean;
}) {
  const router = useRouter();
  const [serviceCode, setServiceCode] = React.useState("");
  const [shares, setShares] = React.useState<number[]>(defaultShares);
  const [clientEmail, setClientEmail] = React.useState("");
  const [note, setNote] = React.useState("");
  const [trusted, setTrusted] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState<string | null>(null);

  const standard = shares.length === 0;
  const sum = shares.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail.trim());
  const problem = standard
    ? trusted
      ? null
      : TRUST_TEXT.linkStandardNeedsTrust
    : sum !== 100
      ? INSTALMENT_TEXT.rules.sum(sum)
      : (shares[0] ?? 0) < minFirstShare
        ? INSTALMENT_TEXT.rules.firstTooSmall(minFirstShare)
        : shares.some((n) => n < 10)
          ? INSTALMENT_TEXT.rules.tooSmall(10)
          : null;
  // What a trusted link still needs before it can be made.
  const trustProblem = !trusted
    ? null
    : !emailOk
      ? TRUST_TEXT.linkEmailNeeded
      : note.trim().length < TRUST_REASON_MIN
        ? TRUST_TEXT.reasonNeeded
        : null;
  const terms = (row: { shares: number[]; trusted: boolean }) =>
    row.shares.length === 0 ? "the standard terms" : row.trusted ? INSTALMENT_TEXT.trustedSummary(row.shares) : INSTALMENT_TEXT.summary(row.shares);

  async function copy(link: string, id: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(id);
      window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 2000);
    } catch {
      setError("Could not copy. Select the link and copy it by hand.");
    }
  }

  function whatsappText(row: { link: string; shares: number[]; trusted: boolean }) {
    return row.trusted
      ? `Here is your EduCraft order link. Fill in your details and your project starts straight away, with nothing to pay today. You pay ${terms(row)}: ${row.link}`
      : `Here is your EduCraft order link with your payment plan (${terms(row)}). Fill in your details and pay the first part to start: ${row.link}`;
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/payment-plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serviceCode, shares, clientEmail, note, trusted }),
      });
      const data = (await res.json().catch(() => null)) as { id?: string; link?: string; error?: string } | null;
      if (!res.ok || !data?.link || !data.id) throw new Error(data?.error ?? "Could not create the link.");
      setClientEmail("");
      setNote("");
      setTrusted(false);
      if (standard) setShares(defaultShares);
      await copy(data.link, data.id);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the link.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setError(null);
    const res = await fetch(`/api/admin/payment-plans/${id}`, { method: "PATCH" });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error ?? "That did not work.");
      return;
    }
    router.refresh();
  }

  function setPart(i: number, value: string) {
    const n = Math.round(Number(value));
    setShares((prev) => prev.map((s, j) => (j === i ? (Number.isFinite(n) ? n : 0) : s)));
  }

  function setCount(count: number) {
    setShares(count === 0 ? [] : count === 3 ? [35, 35, 30] : [50, 50]);
  }

  return (
    <div className="space-y-12">
      <form onSubmit={create} className="max-w-2xl">
        <FormSection
          title="New payment plan link"
          description={`For a client who cannot pay the standard downpayment and balance. The link opens the normal order form; they pay only the first part today. It works once and lasts ${14} days.`}
        >
          <Field label="Service" required htmlFor="pp-service">
            <Select id="pp-service" value={serviceCode} onChange={(e) => setServiceCode(e.target.value)}>
              <option value="">Select a service</option>
              {services.map((s) => (
                <option key={s.serviceCode} value={s.serviceCode}>
                  {s.serviceName}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-start justify-between gap-4 rounded-xl bg-zone p-4">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[15px] font-medium text-foreground">
                <LuHandshake className="size-4 text-primary" aria-hidden />
                {TRUST_TEXT.linkSwitch}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {canTrust ? TRUST_TEXT.linkSwitchHelp : TRUST_TEXT.linkCeoOnly}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={trusted}
              aria-label={TRUST_TEXT.linkSwitch}
              disabled={!canTrust}
              onClick={() => {
                const next = !trusted;
                setTrusted(next);
                if (!next && standard) setShares(defaultShares);
              }}
              className={cn(
                "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                trusted ? "bg-primary" : "bg-input-border",
              )}
            >
              <span
                className={cn(
                  "inline-block size-5 rounded-full bg-white shadow transition-transform",
                  trusted ? "translate-x-6" : "translate-x-1",
                )}
              />
            </button>
          </div>
          <Field label="Terms" htmlFor="pp-count">
            <Select id="pp-count" value={String(shares.length)} onChange={(e) => setCount(Number(e.target.value))}>
              {trusted ? <option value={0}>Standard terms (downpayment + balance)</option> : null}
              {Array.from({ length: MAX_PARTS - MIN_PARTS + 1 }, (_, i) => MIN_PARTS + i).map((n) => (
                <option key={n} value={n}>
                  {n} parts
                </option>
              ))}
            </Select>
          </Field>
          <div className={cn("grid grid-cols-3 gap-3", standard && "hidden")}>
            {shares.map((s, i) => (
              <Field key={i} label={`Part ${i + 1} (%)`} htmlFor={`pp-part-${i}`}>
                <Input
                  id={`pp-part-${i}`}
                  type="number"
                  inputMode="numeric"
                  min={10}
                  max={100}
                  value={String(s)}
                  onChange={(e) => setPart(i, e.target.value)}
                />
              </Field>
            ))}
          </div>
          <p className={cn("text-sm", problem ? "text-danger" : "text-muted-foreground")}>
            {problem ??
              (standard
                ? "Nothing to pay to start. The client pays the usual downpayment before Chapters 1 and 2 open, and the balance before the complete project is released."
                : trusted
                  ? `Nothing to pay to start. The client pays ${INSTALMENT_TEXT.trustedSummary(shares)}.`
                  : `The client pays ${INSTALMENT_TEXT.summary(shares)}.`)}
          </p>
          {standard ? null : (
            <p className="text-xs text-muted-foreground">
              The first part can be no smaller than {minFirstShare}%: it has to cover what the order owes out the moment it is paid.
            </p>
          )}
          <Field
            label={trusted ? "Client's email" : "Client's email (optional)"}
            required={trusted}
            htmlFor="pp-email"
            hint={trusted ? "Required on a trusted link: only an order placed with this email can use it" : "When set, only an order placed with this email can use the link"}
          >
            <Input id="pp-email" type="email" value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} />
          </Field>
          <Field
            label={trusted ? TRUST_TEXT.reasonLabel : "Note"}
            required={trusted}
            htmlFor="pp-note"
            hint={trusted ? undefined : "For the team only"}
          >
            <Input
              id="pp-note"
              value={note}
              placeholder={trusted ? TRUST_TEXT.reasonPlaceholder : undefined}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          {trustProblem && (clientEmail || note) ? <p className="text-sm text-danger">{trustProblem}</p> : null}
          <div>
            <Button type="submit" disabled={busy || !serviceCode || Boolean(problem) || Boolean(trustProblem)}>
              {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuLink className="size-4" aria-hidden />}
              Create and copy link
            </Button>
          </div>
        </FormSection>
      </form>

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      <section>
        <h2 className="text-[15px] font-semibold text-foreground">Links</h2>
        {offers.length === 0 ? (
          <div className="mt-3">
            <EmptyState icon={LuWallet} title="No payment plan links yet" description="Create one above and send it to the client." />
          </div>
        ) : (
          <ul className="mt-2 divide-y divide-border/80">
            {offers.map((o) => (
              <li key={o.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-foreground">
                    <span className={o.shares.length ? "font-mono" : undefined}>{o.shares.length ? o.shares.join(" / ") : "Standard terms"}</span>
                    {o.trusted ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                        <LuHandshake className="size-3" aria-hidden />
                        {TRUST_TEXT.linkChip}
                      </span>
                    ) : null}
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATE_STYLE[o.state])}>{STATE_LABEL[o.state]}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {o.serviceCode ?? "Any service"}
                    {o.clientEmail ? ` · ${o.clientEmail}` : ""} · made {formatDate(o.createdAt)}
                    {o.state === "open" ? ` · expires ${formatDate(o.expiresAt)}` : ""}
                    {o.note ? ` · ${o.note}` : ""}
                  </p>
                  {o.projectCode ? (
                    <Link href={`/admin/projects/${o.projectCode}`} className="mt-1 inline-flex text-xs font-medium text-primary hover:underline">
                      Order {o.projectCode}
                    </Link>
                  ) : null}
                </div>
                {o.state === "open" ? (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => copy(o.link, o.id)}>
                      {copied === o.id ? <LuCheck className="size-4" aria-hidden /> : <LuCopy className="size-4" aria-hidden />}
                      {copied === o.id ? "Copied" : "Copy link"}
                    </Button>
                    <Button asChild size="sm" variant="outline">
                      <a href={`https://wa.me/?text=${encodeURIComponent(whatsappText(o))}`} target="_blank" rel="noopener noreferrer">
                        <LuMessageCircle className="size-4" aria-hidden />
                        WhatsApp
                      </a>
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => revoke(o.id)}>
                      <LuBan className="size-4" aria-hidden />
                      Withdraw
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
