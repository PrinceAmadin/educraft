/**
 * WhatsApp links. There is no WhatsApp API here: these open a chat with a
 * message already typed, and the person taps send (or attaches a file first).
 * Pure: safe in server and client components. EduCraft's own line comes from
 * the HQ contact settings (`getHqContact()`), never from a number typed here.
 */

import { callName } from "@/lib/call-name";

/**
 * A Nigerian phone number as WhatsApp wants it: "0803 123 4567", "+234 803…",
 * "234803…" -> "2348031234567". Null when it cannot be read as one.
 */
export function toWaNumber(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (/^0\d{10}$/.test(digits)) return `234${digits.slice(1)}`;
  if (/^234\d{10}$/.test(digits)) return digits;
  if (/^\d{10}$/.test(digits) && /^[789]/.test(digits)) return `234${digits}`;
  return null;
}

/** A chat with `number` (international digits) and `message` typed in. */
export function waLink(number: string, message: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

/** A chat with EduCraft's line (international digits from the HQ contact settings), e.g. from a client page. */
export function educraftWaLink(whatsapp: string, message: string): string {
  return waLink(whatsapp, message);
}

/** The name a message greets someone by: their call name, else the last word of the full name ("OYEWOLE Tunde" -> "Tunde"). */
export function greetingName(fullName: string, preferredName?: string | null): string {
  return callName(fullName, preferredName);
}

/** The message an admin sends when a chapter or the complete document is on the client's dashboard. */
export function documentReadyMessage(input: {
  fullName: string;
  title: string;
  isFinal: boolean;
  projectCode: string;
  clientId: string;
  documentsUrl: string;
}): string {
  const what = input.isFinal ? `Your complete project (${input.title})` : input.title;
  return `Hi ${greetingName(input.fullName)}, ${what} for your project ${input.projectCode} is ready on your EduCraft dashboard: ${input.documentsUrl}\nSign in with your Client ID ${input.clientId}.`;
}
