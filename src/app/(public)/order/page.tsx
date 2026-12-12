import type { Metadata } from "next";
import { db } from "@/lib/db";
import { getActiveServices } from "@/lib/services/intake";
import { loadPricingSettings } from "@/lib/services/pricing-engine";
import { resolveTemplate } from "@/lib/intake-templates";
import { cartProblem, cartTotals, decodeCart, normalizeLine } from "@/lib/cart";
import { BackToServices } from "@/components/intake/BackToServices";
import { CartOrderFlow, type CartFlowService } from "@/components/intake/CartOrderFlow";
import { formatNaira } from "@/lib/utils";

export const metadata: Metadata = { title: "Your order" };
export const dynamic = "force-dynamic";

/** The cart's form: several services, details typed once, one payment. */
export default async function OrderPage({ searchParams }: { searchParams: { cart?: string; ref?: string } }) {
  const [services, { comboDiscount }] = await Promise.all([getActiveServices(), loadPricingSettings()]);
  const byCode = new Map(services.map((s) => [s.serviceCode, s]));
  const lines = decodeCart(searchParams.cart).flatMap((l) => {
    const s = byCode.get(l.serviceCode);
    return s ? [normalizeLine(l, s)] : [];
  });
  const problem = cartProblem(lines, services);

  const back = <BackToServices label="Back to the price list" />;

  if (problem) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:py-12">
        {back}
        <div className="mt-6 rounded-2xl bg-zone p-6 text-sm">
          <p className="font-medium text-foreground">This order can&apos;t go ahead yet</p>
          <p className="mt-1 text-muted-foreground">{problem}</p>
        </div>
      </div>
    );
  }

  const totals = cartTotals(lines, services, comboDiscount);
  const flowServices: Record<string, CartFlowService> = {};
  for (const l of lines) {
    const s = byCode.get(l.serviceCode)!;
    const template = resolveTemplate(s.intakeFormTemplate);
    if (!template || template === "project_registration") continue;
    flowServices[s.serviceCode] = {
      template,
      serviceCode: s.serviceCode,
      serviceName: s.serviceName,
      basePrice: s.basePrice,
      estimatedDays: s.estimatedDays,
      expressDeliverySurcharge: s.expressDeliverySurcharge,
      expressSchedule: s.expressSchedule,
      pricingModel: s.pricingModel,
      downpaymentPercentage: s.downpaymentPercentage,
      variants: s.variants,
    };
  }

  // A referral code in the link, prefilled only when it is a real, active ambassador's.
  const ref = searchParams.ref?.trim();
  const referrer = ref ? await db.ambassador.findUnique({ where: { referralCode: ref }, select: { status: true } }) : null;
  const initialReferralCode =
    referrer && referrer.status !== "Suspended" && referrer.status !== "Terminated" ? ref : undefined;

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:py-12">
      {back}
      <div className="mb-9 mt-3">
        <h1 className="font-display text-[1.75rem] font-bold leading-tight tracking-tight text-foreground sm:text-[2rem]">
          Your order
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {totals.units.length} projects · <span className="font-mono">{formatNaira(totals.dueNow)}</span> now ·{" "}
          <span className="font-mono">{formatNaira(totals.total - totals.dueNow)}</span> when it&apos;s finished
        </p>
        {totals.saving > 0 ? (
          <p className="mt-1 text-sm font-medium text-success">
            Picking {new Set(lines.map((l) => l.serviceCode)).size} services saves you{" "}
            <span className="font-mono">{formatNaira(totals.saving)}</span>
          </p>
        ) : null}
      </div>
      <CartOrderFlow
        units={totals.units}
        services={flowServices}
        universities={await db.university.findMany({
          orderBy: { name: "asc" },
          select: { id: true, name: true, abbreviation: true },
        })}
        initialReferralCode={initialReferralCode}
        perExtra={comboDiscount}
      />
    </div>
  );
}
