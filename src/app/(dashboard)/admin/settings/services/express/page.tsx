import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LuArrowLeft } from "react-icons/lu";
import { auth } from "@/lib/auth";
import { SettingsTabs } from "@/components/settings/SettingsTabs";
import { ExpressScheduleManager } from "@/components/settings/ExpressScheduleManager";
import { listExpressServices } from "@/lib/services/express-schedules";

export const metadata: Metadata = { title: "Express charges" };
export const dynamic = "force-dynamic";

/** The CEO's per-day express table (8 Dec 2026). The route row in rbac.ts already limits it to the super admin. */
export default async function ExpressChargesPage() {
  const session = await auth();
  if (session?.user?.role !== "SUPER_ADMIN") redirect("/admin/settings");
  const services = await listExpressServices();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Company details, service catalogue, team access and bank details.</p>
      </div>

      <SettingsTabs active="services" role={session.user.role} />

      <div>
        <Link href="/admin/settings/services" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <LuArrowLeft className="size-4" aria-hidden />
          Services
        </Link>
        <h2 className="mt-1 text-lg font-semibold text-foreground">Express charges</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          The client picks how many days they want it in, and pays the percentage you set for that exact day. The worker on the job earns their
          share of the fee (Settings, EduCraft Cashflow) only when they hand the work in by the express date.
        </p>
      </div>

      <ExpressScheduleManager services={services} />
    </div>
  );
}
