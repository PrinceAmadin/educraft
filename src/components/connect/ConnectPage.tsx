import { Suspense } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { connectRoleOf, mayCreateGroup } from "@/lib/connect/rules";
import { loadPermissions } from "@/lib/services/connect";
import { ConnectScreen } from "@/components/connect/ConnectScreen";

/** The messenger page, the same in every portal: the login's own Connect role decides what it can do. */
export async function ConnectPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const role = connectRoleOf(session.user.role);
  const perms = await loadPermissions();
  if (!role || !perms.find((p) => p.role === role)?.enabled) redirect("/");
  return (
    <Suspense>
      <ConnectScreen canMakeGroups={mayCreateGroup(role)} canMakeChannels={role === "CEO" || role === "COO" || role === "HOG"} />
    </Suspense>
  );
}
