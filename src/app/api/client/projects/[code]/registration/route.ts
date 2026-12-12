import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireClient, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { findClientProject } from "@/lib/services/client-portal";
import { PaystackPaymentError, initializeTopicFeePayment } from "@/lib/services/paystack-payments";
import { RegistrationError, getRegistrationView } from "@/lib/services/registration-view";
import { submitApprovedTopic } from "@/lib/services/registration";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit_topic"), title: z.string().trim().max(400) }),
  z.object({ action: z.literal("buy_topics") }),
]);

/** POST { submit_topic | buy_topics }: only ever on the signed-in client's own registration. */
export async function POST(req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.scope.userId, "registration-client", 20);
  if (limited) return limited;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  try {
    const project = await findClientProject(guard.scope, params.code);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (parsed.data.action === "buy_topics") {
      const result = await initializeTopicFeePayment(project.id);
      return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
    }
    // A topic already with us is changed by staff, who may be checking it now.
    const view = await getRegistrationView(project.id);
    if (view?.stage === "TOPIC_SUBMITTED") {
      return NextResponse.json({ error: "We already have your approved topic. Send us a message to change it." }, { status: 409 });
    }
    await submitApprovedTopic(project.id, parsed.data.title, "client");
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof RegistrationError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof PaystackPaymentError) return NextResponse.json({ error: error.message }, { status: 409 });
    return serverError("POST /api/client/projects/[code]/registration", error);
  }
}
