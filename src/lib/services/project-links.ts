import { db } from "@/lib/db";
import { adminProjectPath, opensProjectsAsAdmin, workerProjectPath } from "@/lib/project-links";

/**
 * The project's page for the person who started a piece of writing: the founder and the COO land on the
 * admin side, a specialist on their own. (A specialist sent to /admin was turned away silently.)
 */
export async function projectLinkFor(userId: string, projectCode: string, tab?: string): Promise<string> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  return opensProjectsAsAdmin(user?.role) ? adminProjectPath(projectCode, tab) : workerProjectPath(projectCode, tab);
}
