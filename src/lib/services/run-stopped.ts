/** A writer that stopped for good tells the people who can act: the office always, and whoever started it. */

import { notifyRole, notifyUsers } from "@/lib/services/notifications";
import { projectLinkFor } from "@/lib/services/project-links";
import { adminProjectPath } from "@/lib/project-links";

export async function notifyRunStopped(input: { projectCode: string; what: string; reason: string | null; tab: string; startedById: string | null }): Promise<void> {
  const title = `${input.what} stopped: ${input.projectCode}`;
  const admin = adminProjectPath(input.projectCode, input.tab);
  await notifyRole(["SUPER_ADMIN", "COO"], {
    type: "warning",
    title,
    message: `${input.reason ?? "It did not finish."} Open the project to start it again.`.slice(0, 600),
    link: admin,
  }).catch((e) => console.error("[run stopped] office not told", e));
  if (!input.startedById) return;
  const link = await projectLinkFor(input.startedById, input.projectCode, input.tab);
  if (link === admin) return;
  await notifyUsers([input.startedById], { type: "warning", title, message: "It did not finish. The office has been told; the project page says what happens next.", link }).catch(() => undefined);
}
