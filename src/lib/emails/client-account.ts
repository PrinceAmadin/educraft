import { escapeHtml } from "@/lib/mailer";
import { callName } from "@/lib/call-name";

/**
 * Sent once, when a client's login is created on the order form: how to sign
 * in, and a way back in if it was not them (anyone who sets a new password with
 * the emailed code takes the account back).
 */
export function clientAccountCreatedEmail(input: {
  fullName: string;
  preferredName: string | null;
  email: string;
  signInUrl: string;
  resetUrl: string;
}): { subject: string; html: string; text: string } {
  const name = callName(input.fullName, input.preferredName);
  const subject = "Your EduCraft account is ready";
  const lines = [
    `Hello ${name},`,
    "",
    "Your EduCraft account was created with your order. Sign in to your dashboard with this email and the password you chose on the form:",
    input.signInUrl,
    "",
    `Email: ${input.email}`,
    "",
    "Every order you place with this email appears on the same dashboard.",
    "",
    "Didn't place an order, or forgot your password? Set a new one here (we email a code to this address):",
    input.resetUrl,
    "",
    "EduCraft",
  ];
  const text = lines.join("\n");
  const html = `<div style="font-family:Inter,Arial,sans-serif;font-size:15px;line-height:1.6;color:#0F172A;max-width:560px">
<p>Hello ${escapeHtml(name)},</p>
<p>Your EduCraft account was created with your order. Sign in to your dashboard with this email and the password you chose on the form.</p>
<p><a href="${escapeHtml(input.signInUrl)}" style="display:inline-block;background:#0D9488;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">Open my dashboard</a></p>
<p style="color:#475569">Email: <strong>${escapeHtml(input.email)}</strong></p>
<p>Every order you place with this email appears on the same dashboard.</p>
<p style="color:#64748B;font-size:13px">Didn't place an order, or forgot your password? <a href="${escapeHtml(input.resetUrl)}" style="color:#0D9488">Set a new one</a> (we email a code to this address).</p>
<p>EduCraft</p>
</div>`;
  return { subject, html, text };
}
