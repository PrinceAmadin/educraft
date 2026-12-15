"use client";

import * as React from "react";
import { LuCheck, LuCircleAlert, LuLoaderCircle, LuPencil, LuTicket } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CART_SHARED_FIELDS, IntakeForm, type ServiceProp } from "@/components/intake/IntakeForm";
import { cartSaving, spreadSaving, unitLabel, type CartUnit } from "@/lib/cart";
import { intakeBasePrice, normalizeChapters } from "@/lib/chapter-pricing";
import { computePrice } from "@/lib/pricing";
import { expressQuote, parseSchedule } from "@/lib/express";
import type { FormTemplate as IntakeTemplate } from "@/lib/intake-templates";
import type { IntakeSubmitInput } from "@/lib/validations/intake";
import { formatNaira } from "@/lib/utils";
import { clearDraft, draftValues, readDraft, useDraftAutosave } from "@/hooks/useFormDraft";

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
  perExtra = 0,
}: {
  /** The multi-service saving per extra service (naira). */
  perExtra?: number;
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
  // One code for the whole order, on the line where it saves the most (the server picks and prices it).
  const [coupon, setCoupon] = React.useState<{ code: string; discountAmount: number; message: string; lineIndex: number } | null>(null);
  const [codeTyped, setCodeTyped] = React.useState("");
  const [couponBusy, setCouponBusy] = React.useState(false);
  const [couponProblem, setCouponProblem] = React.useState<string | null>(null);

  // The order is kept in this browser as it is filled (founder, 8 Dec 2026):
  // the services answered so far and where the client was. Never the password.
  const draftKey = React.useMemo(
    () =>
      "cart:" +
      units
        .map((u) => [u.serviceCode, u.variantId ?? "", normalizeChapters(u.chapters).join("."), u.papers ?? "", u.afterIndex ?? ""].join("~"))
        .join("|"),
    [units]
  );
  const [draftChecked, setDraftChecked] = React.useState(false);
  const [restored, setRestored] = React.useState<null | "kept" | "password">(null);
  React.useEffect(() => {
    const d = readDraft<{ answers: (IntakeSubmitInput | null)[] }>(draftKey);
    const kept = d?.values.answers;
    if (d && Array.isArray(kept) && kept.some(Boolean)) {
      setAnswers(kept.slice(0, units.length).map((a) => a ?? undefined));
      // The first service's password is not kept: it is typed again there.
      setAt(d.needsPassword ? 0 : Math.max(0, Math.min(d.step, units.length)));
      setRestored(d.needsPassword ? "password" : "kept");
    }
    setDraftChecked(true);
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useDraftAutosave<{ answers: (IntakeSubmitInput | null)[] }>(
    draftChecked && answers.some(Boolean) ? draftKey : null,
    () => ({
      step: at,
      values: {
        answers: answers.map((a) =>
          a ? (draftValues(a as unknown as Record<string, unknown>) as unknown as IntakeSubmitInput) : null
        ),
      },
      needsPassword: Boolean(answers[0]?.password),
    }),
    [answers, at]
  );
  function startOver() {
    clearDraft(draftKey);
    setAnswers([]);
    setRestored(null);
    setCoupon(null);
    go(0);
  }
  const keptNote = restored ? (
    <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-zone px-4 py-3 text-sm">
      <p className="text-foreground">
        {restored === "password"
          ? "We kept your order. Type your password again on the first service to carry on."
          : "We kept your order, so you can carry on where you stopped."}
      </p>
      <button type="button" onClick={startOver} className="font-medium text-primary hover:underline">
        Start over
      </button>
    </div>
  ) : null;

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
    // Changing a line can change what the code is worth: it is applied again on the review.
    if (i < units.length) setCoupon(null);
    setAt(i);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** One line's price before express and the saving (its option, chapters and papers). */
  function baseOf(i: number) {
    const u = units[i];
    const s = services[u.serviceCode];
    const a = answers[i];
    const addon = s.variants?.find((v) => v.id === (a?.serviceVariantId ?? u.variantId))?.priceAddon ?? 0;
    return intakeBasePrice({
      serviceCode: u.serviceCode,
      basePrice: s.basePrice,
      variantAddon: addon,
      chapters: normalizeChapters(a?.chapters ?? u.chapters, u.serviceCode),
      papers: a?.papers ?? u.papers,
    });
  }
  // The multi-service saving, spread as the server spreads it (dearest line that starts now first).
  const savingShares = spreadSaving(
    cartSaving(new Set(units.map((u) => u.serviceCode)).size, perExtra),
    units.map((u, i) => ({ startsNow: u.afterIndex == null, price: baseOf(i) }))
  );

  /** What one line costs from its own answers (its option, express and saving included). */
  function priced(i: number) {
    const s = services[units[i].serviceCode];
    const a = answers[i];
    const basePrice = baseOf(i);
    // Express: the fee for the day this line's client picked (the server prices it again).
    const q =
      a?.expressDays != null
        ? expressQuote({ schedule: parseSchedule(s.expressSchedule), standardDays: s.estimatedDays, base: basePrice, days: a.expressDays })
        : null;
    return computePrice({
      basePrice: basePrice - savingShares[i],
      expressSurcharge: q?.ok ? q.surcharge : 0,
      isExpressDelivery: Boolean(q?.ok),
      downpaymentPercentage: s.downpaymentPercentage,
      discountAmount: coupon?.lineIndex === i ? coupon.discountAmount : 0,
    });
  }

  async function applyCoupon() {
    const typed = codeTyped.trim();
    if (!typed) return;
    setCouponBusy(true);
    setCouponProblem(null);
    try {
      const first = answers[0];
      const res = await fetch("/api/intake/cart-coupon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: typed,
          items: units.map((u, i) => ({
            serviceCode: u.serviceCode,
            serviceVariantId: answers[i]?.serviceVariantId || u.variantId || null,
            chapters: answers[i]?.chapters ?? u.chapters,
            papers: answers[i]?.papers ?? u.papers,
            isExpressDelivery: Boolean(answers[i]?.isExpressDelivery),
            expressDays: answers[i]?.expressDays ?? null,
            startsNow: u.afterIndex == null,
          })),
          referralCode: first?.referralCode || null,
          email: first?.email || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setCoupon(null);
        setCouponProblem(data.reason || "We couldn't apply that code.");
        return;
      }
      setCoupon({ code: data.code, discountAmount: data.discountAmount, message: data.message, lineIndex: data.lineIndex });
    } catch {
      setCouponProblem("We couldn't reach EduCraft just then. Try again.");
    } finally {
      setCouponBusy(false);
    }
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
            data: { ...answers[i], ...shared, agreeTerms: true, couponCode: "" },
            afterIndex: u.afterIndex,
          })),
          couponCode: coupon?.code ?? null,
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
        {keptNote}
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
  // What the client owes: the list price less any code (`payable`).
  const total = prices.reduce((n, p) => n + p.payable, 0);
  const dueNow = units.reduce((n, u, i) => n + (u.afterIndex == null ? prices[i].downpaymentAmount : 0), 0);
  const dueLater = units.reduce((n, u, i) => n + (u.afterIndex != null ? prices[i].downpaymentAmount : 0), 0);
  const pcts = [...new Set(units.map((u) => services[u.serviceCode].downpaymentPercentage))];

  return (
    <div className="space-y-8">
      {keptNote}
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
                {a?.expressDays != null && prices[i].expressSurcharge > 0 ? (
                  <p className="text-[13px] text-muted-foreground">
                    Express, {a.expressDays} days (+{formatNaira(prices[i].expressSurcharge)})
                  </p>
                ) : null}
                {savingShares[i] > 0 ? (
                  <p className="text-[13px] text-success">Multi-service saving: {formatNaira(savingShares[i])} off</p>
                ) : null}
                {coupon?.lineIndex === i && coupon.discountAmount > 0 ? (
                  <p className="text-[13px] text-success">
                    Code {coupon.code}: {formatNaira(coupon.discountAmount)} off
                  </p>
                ) : null}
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
                <p className="font-mono text-sm font-medium tabular-nums text-foreground">{formatNaira(prices[i].payable)}</p>
                <p className="font-mono text-xs tabular-nums text-muted-foreground">
                  {formatNaira(prices[i].downpaymentAmount)} {parent ? "later" : "now"}
                </p>
              </div>
            </li>
          );
        })}
      </ul>

      <div>
        {coupon ? (
          <div className="flex items-start justify-between gap-3 text-sm">
            <p className="flex items-start gap-2 text-foreground">
              <LuCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
              <span>
                <span className="font-mono font-medium">{coupon.code}</span> · {coupon.message}
              </span>
            </p>
            <button
              type="button"
              onClick={() => {
                setCoupon(null);
                setCodeTyped("");
              }}
              className="min-h-11 shrink-0 text-sm font-medium text-muted-foreground hover:text-foreground"
            >
              Remove
            </button>
          </div>
        ) : (
          <div>
            <label htmlFor="cart-coupon" className="meta-label">
              Have a code?
            </label>
            <div className="mt-1.5 flex gap-2">
              <div className="relative flex-1">
                <LuTicket className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
                <Input
                  id="cart-coupon"
                  value={codeTyped}
                  onChange={(e) => setCodeTyped(e.target.value.toUpperCase())}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void applyCoupon();
                    }
                  }}
                  autoComplete="off"
                  className="pl-10 font-mono uppercase"
                  maxLength={32}
                />
              </div>
              <Button type="button" variant="secondary" onClick={applyCoupon} disabled={couponBusy || !codeTyped.trim()}>
                {couponBusy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
                Apply
              </Button>
            </div>
            {couponProblem ? <p className="mt-1.5 text-[13px] text-danger">{couponProblem}</p> : null}
            <p className="mt-1.5 text-xs text-muted-foreground">One code per order. It goes on the service where it saves you the most.</p>
          </div>
        )}
      </div>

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
          {paying ? "Opening the payment page…" : `Pay ${formatNaira(dueNow)}`}
        </Button>
      </div>
    </div>
  );
}
