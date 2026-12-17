import { NextResponse } from "next/server";
import { requireAdminRoles, requireClient, requireWorker } from "@/lib/api";
import { db } from "@/lib/db";
import { effectiveRole } from "@/lib/rbac";
import { findClientProject } from "@/lib/services/client-portal";
import type { Resolver } from "@/lib/chat/handlers";

const notFound = () => ({ ok: false as const, response: NextResponse.json({ error: "Not found" }, { status: 404 }) });

/** The assigned specialist, in the Team chat only. A reassigned worker no longer matches. */
export const workerChat: Resolver = async (idOrCode, kind) => {
  const guard = await requireWorker();
  if (!guard.ok) return guard;
  if (kind !== "PROJECT_TEAM") return notFound();
  const project = await db.project.findFirst({ where: { workerId: guard.workerId, OR: [{ id: idOrCode }, { projectId: idOrCode }] }, select: { id: true } });
  return project ? { ok: true, projectDbId: project.id, viewer: { userId: guard.userId, side: "WORKER" } } : notFound();
};

/** The founder and the COO, in both chats. */
export const staffChat: Resolver = async (idOrCode) => {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard;
  const project = await db.project.findFirst({ where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] }, select: { id: true } });
  return project ? { ok: true, projectDbId: project.id, viewer: { userId: guard.session.userId, side: "STAFF", founder: effectiveRole(guard.session.role) === "SUPER_ADMIN" } } : notFound();
};

/** The client who owns the project, in the client chat only. */
export const clientChat: Resolver = async (code, kind) => {
  const guard = await requireClient();
  if (!guard.ok) return guard;
  if (kind !== "PROJECT_CLIENT") return notFound();
  const project = await findClientProject(guard.scope, code);
  return project ? { ok: true, projectDbId: project.id, viewer: { userId: guard.scope.userId, side: "CLIENT" } } : notFound();
};
