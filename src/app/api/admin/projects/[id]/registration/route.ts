import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { rateLimited } from "@/lib/rate-limit";
import { RegistrationError, getRegistrationView } from "@/lib/services/registration-view";
import {
  activateRegistration,
  closeRegistration,
  createOtherProjects,
  reopenRegistration,
  submitApprovedTopic,
} from "@/lib/services/registration";
import { formatNaira } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: the registration as staff see it. Founder + COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    const view = project ? await getRegistrationView(project.id) : null;
    if (!view) return projectNotFound();
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/registration", error);
  }
}

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save_topic"), title: z.string().trim().max(400) }),
  z.object({ action: z.literal("activate") }),
  z.object({ action: z.literal("create_rest") }),
  z.object({ action: z.literal("reopen") }),
  z.object({ action: z.literal("close") }),
]);

const failedLine = (names: string[]) => (names.length ? ` Not created: ${names.join(", ")}. Press Create the rest.` : "");

/** POST: save the approved topic, activate, create the rest, reopen or close. Founder + COO. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "registration-staff", 30);
  if (limited) return limited;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const body = parsed.data;
    let message = "Saved.";
    if (body.action === "save_topic") {
      await submitApprovedTopic(project.id, body.title, "staff");
      message = "Topic saved. Press Activate when you are ready to start.";
    } else if (body.action === "activate") {
      const r = await activateRegistration(project.id, guard.session.userId);
      message = `${r.serviceName} has started at ${formatNaira(r.price)}. ${formatNaira(r.credit)} is credited and ${formatNaira(r.toPay)} of the downpayment is left to pay.${
        r.others.length ? ` Also created: ${r.others.join(", ")}.` : ""
      }${failedLine(r.failed)}`;
    } else if (body.action === "create_rest") {
      const r = await createOtherProjects(project.id, guard.session.userId);
      message = `${r.others.length ? `Created: ${r.others.join(", ")}.` : "Nothing was created."}${failedLine(r.failed)}`;
    } else if (body.action === "reopen") {
      await reopenRegistration(project.id);
      message = "Sent back to waiting for an approved topic.";
    } else {
      await closeRegistration(project.id);
      message = "Registration closed.";
    }
    return NextResponse.json({ message }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof RegistrationError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/registration", error);
  }
}
