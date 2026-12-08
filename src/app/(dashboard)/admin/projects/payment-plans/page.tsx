import type { Metadata } from "next";
import { db } from "@/lib/db";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/shared/PageHeader";
import { PaymentPlanLinks } from "@/components/projects/PaymentPlanLinks";
import { resolveTemplate } from "@/lib/intake-templates";
import { listPlanOffers } from "@/lib/services/finance/payment-plans";

export const metadata: Metadata = { title: "Payment plan links" };
export const dynamic = "force-dynamic";

/** Founder + COO (the /admin/projects row of rbac.ts). */
export default async function PaymentPlanLinksPage() {
  const session = await auth();
  const [services, plans] = await Promise.all([
    db.service.findMany({
      where: { isActive: true, NOT: { pricingModel: "VARIABLE", basePrice: 0 } },
      orderBy: [{ sortOrder: "asc" }, { serviceName: "asc" }],
      select: { serviceCode: true, serviceName: true, intakeFormTemplate: true },
    }),
    listPlanOffers(),
  ]);
  const withForms = services
    .filter((s) => resolveTemplate(s.intakeFormTemplate))
    .map(({ serviceCode, serviceName }) => ({ serviceCode, serviceName }));

  return (
    <div className="space-y-8">
      <PageHeader
        back={{ href: "/admin/projects", label: "All projects" }}
        title="Payment plan links"
        description="Let a client pay in two or three parts instead of the standard downpayment and balance."
      />
      <PaymentPlanLinks
        services={withForms}
        minFirstShare={plans.minFirstShare}
        defaultShares={plans.defaultShares}
        canTrust={session?.user?.role === "SUPER_ADMIN"}
        offers={plans.offers.map((o) => ({ ...o, createdAt: o.createdAt.toISOString(), expiresAt: o.expiresAt.toISOString() }))}
      />
    </div>
  );
}
