import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LuArrowLeft } from "react-icons/lu";
import { auth } from "@/lib/auth";
import { SettingsTabs } from "@/components/settings/SettingsTabs";
import { TopicChangeFeesForm } from "@/components/settings/TopicChangeFeesForm";
import { getTopicChangeFees } from "@/lib/services/topic-change";

export const metadata: Metadata = { title: "Topic change fees" };
export const dynamic = "force-dynamic";

/** The CEO's topic change fee table (10 Dec 2026). The route row in rbac.ts already limits it to the super admin. */
export default async function TopicChangeFeesPage() {
  const session = await auth();
  if (session?.user?.role !== "SUPER_ADMIN") redirect("/admin/settings");
  const { fees, isDefault } = await getTopicChangeFees();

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
        <h2 className="mt-1 text-lg font-semibold text-foreground">Topic change fees</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          What a client pays when their supervisor changes the topic after work has started. Every fee is a percentage of the project&apos;s price
          (without any express fee). The worker and the commissions are paid on the increase at the project&apos;s own rates. Changes apply to
          quotes made from now on; a quote already made keeps its price.
        </p>
      </div>

      <TopicChangeFeesForm initial={fees} isDefault={isDefault} />
    </div>
  );
}
