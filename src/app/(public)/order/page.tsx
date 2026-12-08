import type { Metadata } from "next";
import Link from "next/link";
import { LuArrowLeft } from "react-icons/lu";
import { db } from "@/lib/db";
import { getActiveServices } from "@/lib/services/intake";
import { resolveTemplate } from "@/lib/intake-templates";
import { cartProblem, cartTotals, decodeCart, normalizeLine } from "@/lib/cart";
import { CartOrderFlow, type CartFlowService } from "@/components/intake/CartOrderFlow";
import { formatNaira } from "@/lib/utils";

export const metadata: Metadata = { title: "Your order" };
export const dynamic = "force-dynamic";

/** The cart's form: several services, details typed once, one payment. */
export default async function OrderPage({ searchParams }: { searchParams: { cart?: string; ref?: string } }) {
  const services = await getActiveServices();
  const byCode = new Map(services.map((s) => [s.serviceCode, s]));
  const lines = decodeCart(searchParams.cart).flatMap((l) => {
    const s = byCode.get(l.serviceCode);
    return s ? [normalizeLine(l, s)] : [];
  });
  const problem = cartProblem(lines, services);

  const back = (
    <Link
      href="/services"
      className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <LuArrowLeft className="size-4" aria-hidden />
      Back to the price list
    </Link>
  );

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

  const totals = cartTotals(lines, services);
  const flowServices: Record<string, CartFlowService> = {};
  for (const l of lines) {
    const s = byCode.get(l.serviceCode)!;
    const template = resolveTemplate(s.intakeFormTemplate);
    if (!template) continue;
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
          {totals.units.length} projects · from <span className="font-mono">{formatNaira(totals.total)}</span> · pay{" "}
          <span className="font-mono">{formatNaira(totals.dueNow)}</span> now
        </p>
      </div>
      <CartOrderFlow
        units={totals.units}
        services={flowServices}
        universities={await db.university.findMany({
          orderBy: { name: "asc" },
          select: { id: true, name: true, abbreviation: true },
        })}
        initialReferralCode={initialReferralCode}
      />
    </div>
  );
}
