import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminRoles, serverError } from "@/lib/api";
import { nudge } from "@/lib/generation/orchestrator";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound, secondaryDataErrorBody } from "@/lib/generation/route-helpers";
import { REPORT_TARGET } from "@/lib/files/paths";
import { checkUploadedFile, UploadCheckError } from "@/lib/files/register";
import { addCompanyReports, collectionEvidenceCsv, removeCompanyReport, reportUploadRefusal, stopCompanyCollection } from "@/lib/services/company-collection";
import { SecondaryDataError, secondaryDataStatus, acceptCollectedData } from "@/lib/services/secondary-data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" };
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("use") }),
  z.object({ action: z.literal("stop") }),
  z.object({ action: z.literal("add"), files: z.array(z.object({ pathname: z.string().max(300), ticket: z.string().max(300), fileName: z.string().min(1).max(200) })).min(1).max(20) }),
  z.object({ action: z.literal("remove"), id: z.number().int().negative() }),
]);

/** GET: every figure read from the companies' accounts, with its page and document, as a CSV to check by hand. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const csv = await collectionEvidenceCsv(project.id);
    if (!csv) return NextResponse.json({ error: "Nothing has been collected yet." }, { status: 404, headers: NO_STORE });
    // The byte order mark makes Excel read the naira sign correctly.
    return new NextResponse(`\uFEFF${csv}`, {
      headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${project.projectId}-figures-and-pages.csv"` },
    });
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/generation/company-data", error);
  }
}

/** POST {action}: "add" sends uploaded annual reports to be read; "remove" takes one out; "use" makes the figures the project's dataset once a person has checked them; "stop" ends the reading. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Say what to do with the collected figures." }, { status: 400, headers: NO_STORE });
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const body = parsed.data;
    if (body.action === "stop") await stopCompanyCollection(project.id);
    else if (body.action === "remove") await removeCompanyReport(project.id, body.id);
    else if (body.action === "add") {
      const refusal = await reportUploadRefusal(project.id);
      if (refusal) return NextResponse.json({ error: refusal }, { status: 409, headers: NO_STORE });
      const files = await Promise.all(body.files.map((f) => checkUploadedFile(f, { userId: guard.session.userId, projectDbId: project.id, purpose: "report", targetId: REPORT_TARGET })));
      await addCompanyReports(project.id, files);
    }
    else await acceptCollectedData(project.id, { userId: guard.session.userId, role: "ADMIN" });
    // The report was waiting for this data: carry it on now.
    if (body.action === "use") await nudge(project.id).catch(() => undefined);
    return NextResponse.json(await secondaryDataStatus(project.id, project.projectId), { headers: NO_STORE });
  } catch (error) {
    if (error instanceof UploadCheckError) return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
    if (error instanceof SecondaryDataError) return NextResponse.json(secondaryDataErrorBody(error), { status: error.status, headers: NO_STORE });
    return serverError("POST /api/admin/projects/[id]/generation/company-data", error);
  }
}
