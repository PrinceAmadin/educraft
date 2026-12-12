import type { Metadata } from "next";
import Link from "next/link";
import { LuListChecks, LuReplace, LuZap } from "react-icons/lu";
import { auth } from "@/lib/auth";
import { SettingsTabs } from "@/components/settings/SettingsTabs";
import { ServiceCatalogManager } from "@/components/settings/ServiceCatalogManager";
import { listDeletedServices, listServices } from "@/lib/services/service-catalog";
import { loadPricingSettings } from "@/lib/services/pricing-engine";

export const metadata: Metadata = { title: "Services" };
export const dynamic = "force-dynamic";

export default async function ServiceSettingsPage() {
  const [session, services, pricing, deleted] = await Promise.all([auth(), listServices(), loadPricingSettings(), listDeletedServices()]);
  const canManage = session?.user?.role === "SUPER_ADMIN";

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Company details, service catalogue, team access and bank details.
        </p>
      </div>

      <SettingsTabs active="services" role={session?.user?.role} />

      <div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Services</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              What clients can order at <span className="font-mono">/services</span> and{" "}
              <span className="font-mono">/intake</span>. Switch a service off to pause it, or delete one you no
              longer need. Past projects always keep their record.
            </p>
          </div>
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <Link
                href="/admin/settings/services/express"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-zone px-4 text-sm font-medium text-foreground hover:bg-muted"
              >
                <LuZap className="size-4 text-gold" aria-hidden />
                Express charges
              </Link>
              <Link
                href="/admin/settings/services/topic-changes"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-zone px-4 text-sm font-medium text-foreground hover:bg-muted"
              >
                <LuReplace className="size-4 text-primary" aria-hidden />
                Topic changes
              </Link>
              <Link
                href="/admin/settings/services/formatting"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-zone px-4 text-sm font-medium text-foreground hover:bg-muted"
              >
                <LuListChecks className="size-4 text-primary" aria-hidden />
                Formatting rules
              </Link>
            </div>
          ) : null}
        </div>
        {!canManage ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Only the founder (Super Admin) can add, edit or delete services.
          </p>
        ) : null}
        <div className="mt-4">
          <ServiceCatalogManager services={services} pricing={pricing} deleted={deleted} canManage={canManage} />
        </div>
      </div>
    </div>
  );
}
