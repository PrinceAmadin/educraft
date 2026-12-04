import type { Metadata } from "next";
import { auth } from "@/lib/auth";
import { CommandCenter } from "@/components/command-center/CommandCenter";
import { CronHealthCard } from "@/components/command-center/CronHealthCard";
import { PageHeader } from "@/components/shared/PageHeader";
import { cronHealth } from "@/lib/services/finance/cron-health";
import { firstName } from "@/lib/utils";
import { preferredNameFor } from "@/lib/services/call-name";

export const metadata: Metadata = { title: "Command Center" };
export const dynamic = "force-dynamic";

/**
 * The founder's Command Center (Phase 5): four tabs under /admin, picked by
 * `?tab=` (Today when absent; the shell reads it with `useSearchParams`).
 * Each tab fetches its own aggregation from /api/admin/command-center/*; the
 * greeting is the only server-rendered data.
 */
export default async function AdminDashboardPage() {
  const session = await auth();
  const greetingName = firstName(session?.user?.name, "there", await preferredNameFor(session?.user?.id));
  const now = Date.now();
  const crons = await cronHealth(new Date(now)).catch(() => []);

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        title={`Welcome back, ${greetingName}`}
        description="Here is where EduCraft stands today."
      />
      <CronHealthCard lines={crons} now={now} />
      <CommandCenter />
    </div>
  );
}
