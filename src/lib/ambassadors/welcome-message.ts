/**
 * The welcome a newly approved ambassador gets on WhatsApp, and the page it
 * links to. Pure: no database, safe in server and client components.
 *
 * The message is not sent by HQ — there is no WhatsApp API. On approval HQ
 * fills this template and opens a chat with it already typed; the Head of
 * Growth taps send. The CEO and the HOG edit the template on Settings >
 * Ambassador welcome, and the placeholders below are filled per ambassador.
 *
 * The page (`/ambassador-group/{token}`) is the one link in the message that
 * carries the WhatsApp group. Its group button stays locked to the first device
 * that opens it; the dashboard and promotional-material guidance is shown to
 * anyone holding a valid link, because none of it is secret.
 *
 * `check:client-copy` scans this file: an ambassador reads every sentence.
 */

import { greetingName } from "@/lib/whatsapp";

export const WELCOME_PLACEHOLDERS = [
  { token: "{AMBASSADOR}", meaning: "The name they asked us to call them (else the last word of their full name)" },
  { token: "{AMBASSADOR_LINK}", meaning: "Their own ambassador link, e.g. https://educraft-hq.vercel.app/EduCraftA/076" },
  { token: "{AMBASSADOR_ID}", meaning: "Their ambassador ID, e.g. EduCraftA-076" },
  { token: "{DASHBOARD}", meaning: "Where they sign in to their dashboard" },
  { token: "{WELCOME_PAGE}", meaning: "Their welcome page: the group link, the dashboard guide and the promotional-material guide" },
  { token: "{SENDER_NAME}", meaning: "Your name: whoever is signed in and sending it (the CEO or the Head of Growth)" },
  { token: "{SENDER_TITLE}", meaning: "Your title, as written on Settings > Team & roles, e.g. Head of Growth" },
] as const;

/** Without the welcome page there is no way into the WhatsApp group, so the template must keep it. */
export const REQUIRED_PLACEHOLDER = "{WELCOME_PAGE}";

export const WELCOME_MESSAGE_MAX = 3000;

export const DEFAULT_WELCOME_MESSAGE = [
  "Hello {AMBASSADOR},",
  "",
  "My name is {SENDER_NAME}, the {SENDER_TITLE} at EduCraft. Congratulations, your ambassador application has been approved and you are now part of the team.",
  "",
  "Your official ambassador link is:",
  "{AMBASSADOR_LINK}",
  "Share it with students. Every order that comes in through it is credited to you.",
  "",
  "You can sign in to your ambassador dashboard with the email and password you set when you applied:",
  "{DASHBOARD}",
  "",
  "Please open this page next. It has your link to the ambassador WhatsApp group, how to use your dashboard, and how to use the promotional materials we share every Monday, Wednesday and Friday:",
  "{WELCOME_PAGE}",
  "The group link opens only on the phone you first open it on, so please keep it to yourself.",
  "",
  "Welcome aboard.",
  "{SENDER_NAME}",
  "{SENDER_TITLE}, EduCraft",
].join("\n");

export interface WelcomeValues {
  fullName: string;
  /** What they asked to be called, when they have said. */
  preferredName?: string | null;
  /** e.g. "076" */
  slotCode: string;
  /** Their link's path when it is not /EduCraftA/{slot} (a Core or Sub slot, or no slot). */
  linkPath?: string;
  /** The live site's origin, no trailing slash. */
  siteUrl: string;
  /** The device-locked welcome page; null when it could not be minted (the dashboard stands in). */
  welcomePageUrl: string | null;
  /**
   * Who is sending it: the signed-in executive's call name and Team & roles title
   * (founder, 5 Dec 2026: the CEO sends welcomes too, so the HOG is never typed in).
   */
  sender?: { name: string; title: string } | null;
}

/** When nobody is named as the sender. */
export const DEFAULT_SENDER = { name: "The EduCraft team", title: "Ambassador team" } as const;

export function ambassadorIdLabel(slotCode: string): string {
  // Core and Sub slots ("ECCA-001", "ECSA-001-002") are already their own ID.
  return /^EC[CS]A-/.test(slotCode) ? slotCode : `EduCraftA-${slotCode}`;
}

export function ambassadorLinkFor(siteUrl: string, slotCode: string): string {
  return `${siteUrl}/EduCraftA/${slotCode}`;
}

/** The template with every placeholder filled. Unknown text is left exactly as written. */
export function fillWelcomeMessage(template: string, v: WelcomeValues): string {
  const dashboard = `${v.siteUrl}/ambassador`;
  const values: Record<string, string> = {
    "{AMBASSADOR}": greetingName(v.fullName, v.preferredName),
    "{AMBASSADOR_LINK}": v.linkPath ? `${v.siteUrl}${v.linkPath}` : ambassadorLinkFor(v.siteUrl, v.slotCode),
    "{AMBASSADOR_ID}": ambassadorIdLabel(v.slotCode),
    "{DASHBOARD}": dashboard,
    "{WELCOME_PAGE}": v.welcomePageUrl ?? dashboard,
    "{SENDER_NAME}": v.sender?.name?.trim() || DEFAULT_SENDER.name,
    "{SENDER_TITLE}": v.sender?.title?.trim() || DEFAULT_SENDER.title,
  };
  return template.replace(/\{[A-Z_]+\}/g, (m) => values[m] ?? m);
}

/** What a template can be saved as. Empty means "go back to the default". */
export function validateWelcomeTemplate(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const value = raw.replace(/\r\n/g, "\n").trim();
  if (value === "") return { ok: true, value: "" };
  if (value.length > WELCOME_MESSAGE_MAX) {
    return { ok: false, error: `Keep the message under ${WELCOME_MESSAGE_MAX.toLocaleString("en-NG")} characters.` };
  }
  const known = new Set<string>(WELCOME_PLACEHOLDERS.map((p) => p.token));
  const unknown = Array.from(new Set(value.match(/\{[^{}\s]*\}/g) ?? [])).filter((t) => !known.has(t));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `${unknown.join(", ")} is not a placeholder the system fills, so it would be sent exactly as written. Check the spelling against the list.`,
    };
  }
  if (!value.includes(REQUIRED_PLACEHOLDER)) {
    return {
      ok: false,
      error: `Keep ${REQUIRED_PLACEHOLDER} in the message: it is the only way a new ambassador gets into the WhatsApp group.`,
    };
  }
  return { ok: true, value };
}

/** Sample values for the live preview on the settings page. */
export const PREVIEW_VALUES: WelcomeValues = {
  fullName: "Chiamaka Okafor",
  slotCode: "076",
  siteUrl: "https://educraft-hq.vercel.app",
  welcomePageUrl: "https://educraft-hq.vercel.app/ambassador-group/3f9c1e…",
  sender: { name: "Ayomidele", title: "Head of Growth" },
};

/** Every sentence on the welcome page. */
export const WELCOME_PAGE_TEXT = {
  metaTitle: "Welcome to EduCraft",
  heading: (fullName: string | null, preferredName?: string | null) =>
    fullName ? `Welcome to EduCraft, ${greetingName(fullName, preferredName)}` : "Welcome to EduCraft",
  intro:
    "You are now an EduCraft ambassador. Here are the three things to do first: join the ambassador group, sign in to your dashboard, and learn how to share our promotional materials so every order is credited to you.",

  group: {
    title: "1. Join the ambassador WhatsApp group",
    body: "This is where we share news, promotional materials and tips. The button below works only on this phone, so please keep this page to yourself.",
    button: "Open the WhatsApp group",
    locked:
      "The group button on this page is tied to the phone or browser this page was first opened on, and it only works there. Open this page on that device, or ask the Head of Growth to send you a new link.",
  },

  dashboard: {
    title: "2. Sign in to your ambassador dashboard",
    steps: [
      "Open your dashboard with the button below.",
      "Sign in with the email and password you set when you applied.",
      "Forgot your password? Tap \"Forgot password\" on the sign-in page and we will email you a code to set a new one.",
    ],
    whatsThere:
      "On your dashboard you will find your ambassador link, how many people have clicked it, the students you have referred, what you have earned, and where you stand on the leaderboard.",
    button: "Open my dashboard",
    forgot: "Forgot password",
  },

  promo: {
    title: "3. Share our promotional materials the right way",
    schedule:
      "Every Monday, Wednesday and Friday we share flyers, captions and posts in the ambassador group for you to post on your status, class groups and pages.",
    rule:
      "Before you post, change the ambassador ID and link in the caption to your own. A student who orders through someone else's ID is credited to that person, not to you.",
    yourId: "Your ambassador ID",
    yourLink: "Your ambassador link",
    example: (slotCode: string) =>
      `For example, if a caption says EduCraftA/001, change it to EduCraftA/${slotCode} before you share it.`,
    copy: "Copy",
  },

  invalid: {
    title: "This link is not valid",
    body: "Check that you copied the whole link, or ask the Head of Growth to send it again.",
  },
  revoked: {
    title: "This link is no longer active",
    body: "Ask the Head of Growth for a new one.",
  },
  questions: "Questions?",
} as const;
