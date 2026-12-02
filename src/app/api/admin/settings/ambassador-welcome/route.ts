import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { WelcomeTemplateError, getWelcomeTemplateState, saveWelcomeTemplate } from "@/lib/services/ambassador-welcome";
import { WELCOME_MESSAGE_MAX } from "@/lib/ambassadors/welcome-message";

const bodySchema = z.object({ template: z.string().max(WELCOME_MESSAGE_MAX + 500) });

/** The CEO and the Head of Growth word the WhatsApp welcome new ambassadors are sent. */
export async function GET() {
  const guard = await requireAdminRoles(["HOG"]);
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json(await getWelcomeTemplateState());
  } catch (error) {
    return serverError("GET /api/admin/settings/ambassador-welcome", error);
  }
}

export async function PUT(req: NextRequest) {
  const guard = await requireAdminRoles(["HOG"]);
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return badRequest("Please check the message", parsed.error.flatten());

  try {
    await saveWelcomeTemplate(parsed.data.template, guard.session.userId);
    return NextResponse.json(await getWelcomeTemplateState());
  } catch (error) {
    if (error instanceof WelcomeTemplateError) return badRequest(error.message);
    return serverError("PUT /api/admin/settings/ambassador-welcome", error);
  }
}
