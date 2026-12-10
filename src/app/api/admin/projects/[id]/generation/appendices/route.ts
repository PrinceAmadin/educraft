import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { waitUntil } from "@/lib/background";
import { serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { opsGuard, parseBody } from "@/lib/services/operations/route-helpers";
import { AppendicesError, getAppendicesView, runAppendixWriter, saveAppendixByHand, setAppendixIncluded } from "@/lib/services/report-appendices";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const ROUTE = "/api/admin/projects/[id]/generation/appendices";

function failed(method: string, error: unknown) {
  if (error instanceof AppendicesError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  return serverError(`${method} ${ROUTE}`, error);
}

/** The Report tab's Appendices card. Founder + COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    return NextResponse.json(await getAppendicesView(project.id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failed("GET", error);
  }
}

/**
 * "Write again": the appendices HQ writes, written again from the approved chapters (replaces a hand
 * edit). The quality check writes them by itself before it scores a report. Answers 202 at once and
 * writes in the background; the card polls GET until the written time moves.
 */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const view = await getAppendicesView(project.id);
    if (!view.applies) return NextResponse.json({ error: "A chapter-based order has no appendices.", code: "NO_APPENDICES" }, { status: 409 });
    if (view.ownBack) return NextResponse.json({ error: "Your own supplementary pages are the appendices of this report.", code: "OWN_PAGES" }, { status: 409 });
    if (!view.chaptersReady) return NextResponse.json({ error: "The appendices are written from the finished chapters. Wait until every chapter is written.", code: "CHAPTERS_NOT_READY" }, { status: 409 });
    if (!view.writtenKinds.length) return NextResponse.json({ error: "HQ writes no appendix for this kind of report.", code: "NOTHING_TO_WRITE" }, { status: 409 });
    waitUntil(
      (async () => {
        try {
          await runAppendixWriter(project.id, { force: true });
        } catch (error) {
          console.error("[appendices route] threw", error);
        }
      })(),
    );
    return NextResponse.json({ accepted: true }, { status: 202 });
  } catch (error) {
    return failed("POST", error);
  }
}

const patchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), kind: z.string().min(1).max(40), title: z.string().min(1).max(200), body: z.string().min(1).max(200_000) }),
  z.object({ action: z.literal("include"), key: z.string().min(1).max(120), included: z.boolean() }),
]);

/** A written appendix corrected by hand, or an appendix taken out of the report / put back. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const view =
      body.data.action === "edit"
        ? await saveAppendixByHand(project.id, guard.actor.userId, body.data)
        : await setAppendixIncluded(project.id, body.data.key, body.data.included);
    return NextResponse.json(view);
  } catch (error) {
    return failed("PATCH", error);
  }
}
