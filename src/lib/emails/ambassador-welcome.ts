import { escapeHtml } from "@/lib/mailer";
import { TOUR_TEXT } from "@/lib/ambassador-tour";
import { callName } from "@/lib/call-name";

/**
 * Sent when an admin approves an ambassador application: their slot ID, the
 * client link to share, and how to sign in to their own dashboard. Same
 * palette as the other ambassador emails (white surface, teal accent).
 */
export function ambassadorWelcomeEmail(input: {
  fullName: string;
  /** What they asked to be called; else the last word of the full name. */
  preferredName?: string | null;
  slotCode: string;
  referralLink: string;
  loginUrl: string;
  /** False for older applications that never set a password. */
  hasLogin: boolean;
  /** The date their provisional slot runs out, if the rule applies to them. */
  provisionalUntil?: Date | null;
  /** Their device-locked WhatsApp group link, if one was minted. Opens only on the first device they open it with. */
  groupInviteUrl?: string | null;
  /** True when a tutorial video is configured, so the tour really is waiting. */
  hasTour?: boolean;
}): { subject: string; html: string; text: string } {
  const first = callName(input.fullName, input.preferredName, input.fullName);
  const subject = "Welcome to the EduCraft ambassador programme";
  const slotLabel = /^EC[CS]A-/.test(input.slotCode) ? input.slotCode : `EduCraftA-${input.slotCode}`;

  // They agreed to this when they applied; saying it again is how it stays fair.
  const deadline = input.provisionalUntil
    ? input.provisionalUntil.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : null;
  const provisionalLine = deadline
    ? `Your slot is provisional until ${deadline}. Once the first order you referred is confirmed, it is yours for good.`
    : null;

  const loginLine = input.hasLogin
    ? "Sign in to your dashboard with your email and password."
    : "We will send your dashboard login separately.";

  const groupUrl = input.groupInviteUrl?.trim() || null;

  // Only promised when there is actually a video to watch.
  const tourLine = input.hasTour && input.hasLogin ? TOUR_TEXT.emailLine : null;

  const text = [
    `Hi ${first},`,
    "",
    "Your application has been approved. You are now an EduCraft ambassador.",
    "",
    `Your slot ID: ${slotLabel}`,
    `Your client link: ${input.referralLink}`,
    "",
    "Share this link with students. When they open it, WhatsApp opens with a message that already says you referred them.",
    "",
    ...(groupUrl
      ? [
          "Join the ambassador WhatsApp group:",
          groupUrl,
          "This link opens only on the first device you open it with — it is yours alone, so please don't share it.",
          "",
        ]
      : []),
    provisionalLine ?? "",
    provisionalLine ? "" : "",
    loginLine,
    tourLine ?? "",
    input.hasLogin ? `Dashboard: ${input.loginUrl}` : "",
    "",
    "EduCraft, Academic & Technical Documentation Experts",
  ]
    .filter((l, i, arr) => l !== "" || arr[i - 1] !== "")
    .join("\n");

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:32px 16px;background:#F8F9FA;font-family:Inter,'Segoe UI',Arial,sans-serif;color:#0F172A">
  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border-radius:16px;padding:36px 32px;box-shadow:0 12px 40px rgba(15,23,42,0.06)">
    <p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#0D9488">EduCraft ambassador programme</p>
    <h1 style="margin:0 0 20px;font-size:22px;line-height:1.3;font-weight:700;color:#0F172A">Welcome aboard, ${escapeHtml(first)}</h1>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#475569">Your application has been approved. You are now an EduCraft ambassador.</p>
    <div style="margin:0 0 20px;padding:16px 18px;background:#F1F3F5;border-radius:12px">
      <p style="margin:0 0 4px;font-size:12px;color:#64748B">Your slot ID</p>
      <p style="margin:0 0 14px;font-size:16px;font-weight:600;font-family:'JetBrains Mono',Consolas,monospace;color:#0F172A">${escapeHtml(slotLabel)}</p>
      <p style="margin:0 0 4px;font-size:12px;color:#64748B">Your client link</p>
      <p style="margin:0;font-size:14px;word-break:break-all"><a href="${escapeHtml(input.referralLink)}" style="color:#0D9488;text-decoration:none;font-weight:600">${escapeHtml(input.referralLink)}</a></p>
    </div>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#0F172A">Share this link with students. When they open it, WhatsApp opens with a message that already says you referred them.</p>
    ${
      groupUrl
        ? `<div style="margin:0 0 20px;padding:16px 18px;background:#F1F3F5;border-radius:12px">
      <p style="margin:0 0 10px;font-size:15px;line-height:1.6;color:#0F172A">Join the EduCraft ambassador WhatsApp group:</p>
      <p style="margin:0 0 10px"><a href="${escapeHtml(groupUrl)}" style="display:inline-block;padding:12px 22px;background:#0D9488;color:#FFFFFF;border-radius:10px;font-size:15px;font-weight:600;text-decoration:none">Join the group</a></p>
      <p style="margin:0;font-size:12px;line-height:1.6;color:#64748B">This link opens only on the first device you open it with — it is yours alone, so please don't share it.</p>
    </div>`
        : ""
    }
    ${
      provisionalLine
        ? `<p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#475569">${escapeHtml(provisionalLine)}</p>`
        : ""
    }
    <p style="margin:0 0 ${input.hasLogin ? "20" : "24"}px;font-size:15px;line-height:1.7;color:#475569">${escapeHtml(loginLine)}</p>
    ${
      tourLine
        ? `<p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#475569">${escapeHtml(tourLine)}</p>`
        : ""
    }
    ${
      input.hasLogin
        ? `<p style="margin:0 0 24px"><a href="${escapeHtml(input.loginUrl)}" style="display:inline-block;padding:12px 22px;background:#0D9488;color:#FFFFFF;border-radius:10px;font-size:15px;font-weight:600;text-decoration:none">Open my dashboard</a></p>`
        : ""
    }
    <p style="margin:0;padding-top:18px;border-top:1px solid #E8EAED;font-size:12px;color:#64748B">EduCraft, Academic &amp; Technical Documentation Experts.</p>
  </div>
</body></html>`;

  return { subject, html, text };
}
