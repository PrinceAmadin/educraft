import type { Metadata } from "next";
import { LuInbox } from "react-icons/lu";
import { EmptyState } from "@/components/shared/EmptyState";
import { ServicesCatalogue } from "@/components/services/ServicesCatalogue";
import { getActiveServices } from "@/lib/services/intake";
import { publicDownpaymentPercent } from "@/lib/services/cashflow";
import { loadPricingSettings } from "@/lib/services/pricing-engine";
import { formatNaira } from "@/lib/utils";
import { db } from "@/lib/db";

export const metadata: Metadata = {
  title: "Services",
  description:
    "Every EduCraft service with pricing: final year projects, master's and PhD work, defence slides, publication and more.",
};
export const dynamic = "force-dynamic";

type Search = { tab?: string; sub?: string; q?: string; cart?: string; ref?: string; plan?: string };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 500) : undefined);

export default async function ServicesPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const [services, downpaymentPercent, { comboDiscount }] = await Promise.all([
    getActiveServices(),
    publicDownpaymentPercent(),
    loadPricingSettings(),
  ]);
  const initial: Search = {
    tab: one(searchParams.tab),
    sub: one(searchParams.sub),
    q: one(searchParams.q),
    cart: one(searchParams.cart),
    ref: one(searchParams.ref),
    plan: one(searchParams.plan),
  };
  // A referral code in the link: named only when it is a real, active ambassador's.
  const referrer = initial.ref
    ? await db.ambassador.findUnique({ where: { referralCode: initial.ref.trim() }, select: { fullName: true, status: true } })
    : null;
  const referredBy = referrer && referrer.status !== "Suspended" && referrer.status !== "Terminated" ? referrer.fullName : null;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-24 pt-[clamp(2.5rem,7vh,4.5rem)] sm:px-6">
      <header className="max-w-2xl">
        <h1 className="font-display text-[clamp(2rem,4.2vw,2.75rem)] font-bold leading-[1.08] tracking-tight text-foreground">
          Services
        </h1>
        <p className="mt-3 max-w-[54ch] text-[15px] leading-relaxed text-muted-foreground sm:text-base">
          Everything you need for academic, technical and professional documentation. Prices are up
          front — you pay {downpaymentPercent === null ? "a downpayment" : `${downpaymentPercent}%`} to
          begin and the balance once the work passes quality
          review.
        </p>
        {referredBy ? (
          <p className="mt-3 inline-flex rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            Referred by {referredBy}. Your code is applied automatically.
          </p>
        ) : null}
        {comboDiscount > 0 ? (
          <p className="mt-2 max-w-[54ch] text-[15px] font-medium leading-relaxed text-success sm:text-base">
            Pick more than one service and save <span className="font-mono">{formatNaira(comboDiscount)}</span> on each
            extra one.
          </p>
        ) : null}
      </header>

      <div className="mt-8 sm:mt-10">
        {services.length === 0 ? (
          <EmptyState
            icon={LuInbox}
            title="No services listed right now"
            description="Please check back shortly."
          />
        ) : (
          <ServicesCatalogue services={services} initial={initial} perExtra={comboDiscount} />
        )}
      </div>
    </div>
  );
}
