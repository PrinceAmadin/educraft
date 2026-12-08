"use client";

import * as React from "react";
import { LuCircleAlert, LuLoaderCircle, LuPencil } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { CART_SHARED_FIELDS, IntakeForm, type ServiceProp } from "@/components/intake/IntakeForm";
import { unitLabel, type CartUnit } from "@/lib/cart";
import { intakeBasePrice, normalizeChapters } from "@/lib/chapter-pricing";
import { computePrice } from "@/lib/pricing";
import type { IntakeTemplate } from "@/lib/intake-templates";
import type { IntakeSubmitInput } from "@/lib/validations/intake";
import { formatNaira } from "@/lib/utils";

type UniversityOption = { id: string; name: string; abbreviation: string };

export interface CartFlowService extends ServiceProp {
  template: IntakeTemplate;
}

/**
 * The cart's form: the intake form once per project, details typed once, then
 * one review, one agreement and one payment for everything that starts now.
 */
export function CartOrderFlow({
  units,
  services,
  universities,
  initialReferralCode,
}: {
  units: CartUnit[];
  services: Record<string, CartFlowService>;
  universities: UniversityOption[];
  initialReferralCode?: string;
}) {
  const [at, setAt] = React.useState<number>(0); // units.length = the review
  const [answers, setAnswers] = React.useState<(IntakeSubmitInput | undefined)[]>([]);
  const [agree, setAgree] = React.useState(false);
  const [paying, setPaying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const reviewing = at >= units.length;
  const shared = React.useMemo(() => {
    const first = answers[0];
    if (!first) return undefined;
    const out: Partial<IntakeSubmitInput> = {};
    for (const f of CART_SHARED_FIELDS) (out as Record<string, unknown>)[f] = first[f];
    return out;
  }, [answers]);

  function go(i: number) {
    setError(null);
    setAt(i);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** What one line costs from its own answers (its option and express included). */
  function priced(i: number) {
    const u = units[i];
    const s = services[u.serviceCode];
    const a = answers[i];
    const addon = s.variants?.find((v) => v.id === (a?.serviceVariantId ?? u.variantId))?.priceAddon ?? 0;
    return computePrice({
      basePrice: intakeBasePrice({
        serviceCode: u.serviceCode,
        basePrice: s.basePrice,
        variantAddon: addon,
        chapters: normalizeChapters(a?.chapters ?? u.chapters),
        papers: a?.papers ?? u.papers,
      }),
      expressSurcharge: s.expressDeliverySurcharge ?? 0,
      isExpressDelivery: Boolean(a?.isExpressDelivery),
      downpaymentPercentage: s.downpaymentPercentage,
    });
  }

  async function pay() {
    setError(null);
    if (!agree) {
      setError("Please agree to the terms to continue.");
      return;
    }
    const missing = units.findIndex((_, i) => !answers[i]);
    if (missing >= 0) {
      go(missing);
      return;
    }
    setPaying(true);
    try {
      const res = await fetch("/api/intake/initialize-cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: units.map((u, i) => ({
            data: { ...answers[i], ...shared, agreeTerms: true },
            afterIndex: u.afterIndex,
          })),
        }),
      });
      const body = (await res.json().catch(() => null)) as { authorizationUrl?: string; error?: string } | null;
      if (!res.ok || !body?.authorizationUrl) throw new Error(body?.error ?? "Could not start payment. Please try again.");
      window.location.href = body.authorizationUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start payment. Please try again.");
      setPaying(false);
    }
  }

  if (!reviewing) {
    const u = units[at];
    const s = services[u.serviceCode];
    const parent = u.afterIndex != null ? units[u.afterIndex] : null;
    return (
      <div>
        <p className="meta-label">
          Service {at + 1} of {units.length}
        </p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-foreground">{unitLabel(u)}</h2>
        {at > 0 ? (
          <p className="mt-1 text-[13.5px] text-muted-foreground">Your details carry over from the first service.</p>
        ) : null}
        <div className="mt-7">
          <IntakeForm
            key={at}
            template={s.template}
            service={s}
            universities={universities}
            initialReferralCode={initialReferralCode}
            initialChapters={u.chapters}
            initialPapers={u.papers}
            initialVariantId={u.variantId}
            cart={{
              shared: at > 0 ? shared : undefined,
              initial: answers[at],
              waitsFor: parent?.serviceName,
              isLast: at === units.length - 1,
              onBack: at > 0 ? () => go(at - 1) : undefined,
              onDone: (data) => {
                setAnswers((cur) => {
                  const next = [...cur];
                  next[at] = data;
                  return next;
                });
                go(at + 1);
              },
            }}
          />
        </div>
      </div>
    );
  }

  const prices = units.map((_, i) => priced(i));
  const total = prices.reduce((n, p) => n + p.total, 0);
  const dueNow = units.reduce((n, u, i) => n + (u.afterIndex == null ? prices[i].downpaymentAmount : 0), 0);
  const dueLater = units.reduce((n, u, i) => n + (u.afterIndex != null ? prices[i].downpaymentAmount : 0), 0);
  const pcts = [...new Set(units.map((u) => services[u.serviceCode].downpaymentPercentage))];

  return (
    <div className="space-y-8">
      <div>
        <p className="meta-label">Review</p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-foreground">Check everything, then pay once</h2>
      </div>

      <ul className="divide-y divide-border/80">
        {units.map((u, i) => {
          const a = answers[i];
          const parent = u.afterIndex != null ? units[u.afterIndex] : null;
          return (
            <li key={i} className="flex items-start justify-between gap-4 py-3.5">
              <div className="min-w-0">
                <p className="text-[15px] font-medium text-foreground">{unitLabel(u)}</p>
                {a?.projectTitle ? <p className="truncate text-[13px] text-muted-foreground">{a.projectTitle}</p> : null}
                {a?.isExpressDelivery ? <p className="text-[13px] text-muted-foreground">Express delivery</p> : null}
                {parent ? (
                  <p className="text-[13px] text-muted-foreground">
                    Starts after your {parent.serviceName.toLowerCase()} is approved. Paid then.
                  </p>
                ) : null}
                <button
                  type="button"
                  onClick={() => go(i)}
                  className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-primary hover:text-primary-hover"
                >
                  <LuPencil className="size-3.5" aria-hidden />
                  Change
                </button>
              </div>
              <div className="shrink-0 text-right">
                <p className="font-mono text-sm font-medium tabular-nums text-foreground">{formatNaira(prices[i].total)}</p>
                <p className="font-mono text-xs tabular-nums text-muted-foreground">
                  {formatNaira(prices[i].downpaymentAmount)} {parent ? "later" : "now"}
                </p>
              </div>
            </li>
          );
        })}
      </ul>

      <dl className="space-y-2 rounded-2xl bg-zone p-4 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Total for everything</dt>
          <dd className="font-mono tabular-nums text-foreground">{formatNaira(total)}</dd>
        </div>
        {dueLater > 0 ? (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Paid later, when its report is approved</dt>
            <dd className="font-mono tabular-nums text-foreground">{formatNaira(dueLater)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-4 pt-1">
          <dt className="font-semibold text-foreground">Pay now</dt>
          <dd className="font-mono text-base font-semibold tabular-nums text-foreground">{formatNaira(dueNow)}</dd>
        </div>
      </dl>

      <label className="flex cursor-pointer items-start gap-3 text-sm text-foreground">
        <input
          type="checkbox"
          checked={agree}
          onChange={(e) => setAgree(e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-[hsl(var(--primary))]"
        />
        <span>
          I agree to EduCraft&apos;s terms: {pcts.length === 1 ? `a ${pcts[0]}%` : "a"} downpayment on each service to
          begin, its balance on approval, and up to 3 rounds of revisions within scope.
        </span>
      </label>

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      <div className="sticky bottom-0 -mx-4 flex items-center justify-between gap-3 bg-background/95 px-4 py-3 pb-safe shadow-[0_-12px_24px_-18px_rgb(15_23_42/0.25)] backdrop-blur sm:static sm:mx-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:backdrop-blur-none">
        <Button type="button" variant="ghost" onClick={() => go(units.length - 1)} disabled={paying}>
          Back
        </Button>
        <Button type="button" onClick={pay} disabled={paying}>
          {paying ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
          {paying ? "Redirecting to Paystack…" : `Pay ${formatNaira(dueNow)}`}
        </Button>
      </div>
    </div>
  );
}
