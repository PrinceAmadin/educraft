import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import {
  AmbassadorWelcomeError,
  buildAmbassadorWelcome,
  sendAmbassadorWelcomeEmail,
} from "@/lib/services/ambassador-welcome";
import { CallNameError, savePreferredName } from "@/lib/services/call-name";
import { db } from "@/lib/db";

const bodySchema = z.object({ sendEmail: z.boolean().optional(), preferredName: z.string().max(80).optional() });

/**
 * POST — the WhatsApp welcome for one ambassador, filled from the Settings
 * template, for the HOG or the founder to send again at any time; with
 * `sendEmail`, the welcome email is sent again too. Their existing welcome-page
 * link is reused (minted only if they have none).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["HOG"]);
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return badRequest("Invalid request");
  try {
    // The HOG corrects what we call them (they usually know): saved on the ambassador's own login.
    if (parsed.data.preferredName !== undefined) {
      const owner = await db.ambassador.findUnique({ where: { id: params.id }, select: { userId: true } });
      if (!owner?.userId) return badRequest("This ambassador has no login yet, so the name can't be saved. Edit the greeting in WhatsApp before you send it.");
      await savePreferredName(owner.userId, parsed.data.preferredName);
    }
    const welcome = await buildAmbassadorWelcome(params.id, guard.session.userId);
    let emailed: boolean | null = null;
    if (parsed.data.sendEmail) {
      if (!welcome.email) return badRequest("This ambassador has no email on record.");
      emailed = await sendAmbassadorWelcomeEmail(welcome);
      if (!emailed) return NextResponse.json({ error: "The email could not be sent. Try again shortly." }, { status: 502 });
    }
    return NextResponse.json({
      callName: welcome.callName,
      fullName: welcome.fullName,
      phone: welcome.phone,
      waNumber: welcome.waNumber,
      email: welcome.email,
      welcomePageUrl: welcome.welcomePageUrl,
      message: welcome.message,
      emailed,
    });
  } catch (error) {
    if (error instanceof AmbassadorWelcomeError) return NextResponse.json({ error: error.message }, { status: 404 });
    if (error instanceof CallNameError) return badRequest(error.message);
    return serverError("POST /api/admin/ambassadors/[id]/welcome", error);
  }
}
