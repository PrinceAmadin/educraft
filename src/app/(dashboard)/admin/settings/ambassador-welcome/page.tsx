import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { canAccessRoute, homeForRole } from "@/lib/rbac";
import { SettingsTabs } from "@/components/settings/SettingsTabs";
import { AmbassadorWelcomeEditor } from "@/components/settings/AmbassadorWelcomeEditor";
import { getWelcomeTemplateState, welcomeSender } from "@/lib/services/ambassador-welcome";

export const metadata: Metadata = { title: "Ambassador welcome" };
export const dynamic = "force-dynamic";

/** The WhatsApp welcome the Head of Growth sends each newly approved ambassador. The CEO and the HOG edit it. */
export default async function AmbassadorWelcomeSettingsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAccessRoute(session.user.role, "/admin/settings/ambassador-welcome")) redirect(homeForRole(session.user.role));

  const [state, sender] = await Promise.all([getWelcomeTemplateState(), welcomeSender(session.user.id)]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {session.user.role === "SUPER_ADMIN"
            ? "Company details, service catalogue, team access and bank details."
            : "Your bank details and the welcome new ambassadors are sent."}
        </p>
      </div>

      <SettingsTabs active="ambassador-welcome" role={session.user.role} />

      <AmbassadorWelcomeEditor
        initial={{
          template: state.template,
          isDefault: state.isDefault,
          updatedAt: state.updatedAt?.toISOString() ?? null,
          updatedByName: state.updatedByName,
        }}
        sender={sender}
      />
    </div>
  );
}
