import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { splitEmailList, type GeneralSettingsInput } from "@/lib/validations/settings";
import { DEFAULT_FX_MARGIN_PERCENT, FX_RATE_SETTING_KEYS, clampMargin, resolveFxRate, type FxRateSnapshot } from "@/lib/fx-rate";
import { HQ_CONTACT_KEYS, revalidateHqContact } from "@/lib/services/hq-contact";
import { MARKETING_KEYS, revalidateMarketingStats } from "@/lib/services/marketing-stats";
import { hqContactChanges, type HqContactChange, type HqContactField } from "@/lib/hq-contact-rules";

export { hqContactChanges, type HqContactChange } from "@/lib/hq-contact-rules";

/**
 * Setting keys this module owns. Everything else lives in its own service;
 * every commission figure (tier rates, the Core override, the downpayment
 * baseline) is in the published cashflow structure, never here.
 */
const KEYS = {
  companyName: HQ_CONTACT_KEYS.name,
  companyPhone: HQ_CONTACT_KEYS.phone,
  companyEmail: HQ_CONTACT_KEYS.email,
  hqWhatsapp: HQ_CONTACT_KEYS.whatsapp,
  hqTelegram: HQ_CONTACT_KEYS.telegram,
  hqAddress: HQ_CONTACT_KEYS.address,
  bankName: "company_bank_name",
  accountNumber: "company_account_number",
  accountName: "company_account_name",
  directTransferBankName: "direct_transfer_bank_name",
  directTransferAccountNumber: "direct_transfer_account_number",
  directTransferAccountName: "direct_transfer_account_name",
  directTransferProjects: "direct_transfer_projects",
  alertEmails: "alert_emails",
  ambassadorGroupUrl: "ambassador_whatsapp_group_url",
  ambassadorReferralMessage: "ambassador_referral_message",
  ambassadorCoreMessage: "ambassador_core_message",
  ambassadorTourVideoUrl: "ambassador_tour_video_url",
  ambassadorTourPosterUrl: "ambassador_tour_poster_url",
  ambassadorRecruitmentVideoUrl: "ambassador_recruitment_video_url",
  ambassadorRecruitmentPosterUrl: "ambassador_recruitment_poster_url",
  marketingProjectsDelivered: MARKETING_KEYS.projectsDelivered,
  fxMargin: FX_RATE_SETTING_KEYS.marginPercent,
  fxManualOverride: FX_RATE_SETTING_KEYS.manualOverride,
  fxManualOverrideSetAt: FX_RATE_SETTING_KEYS.manualOverrideSetAt,
} as const;

/** Setting keys the cashflow structure replaced (removed by `cashflow:seed`); listed so nothing new writes them. */
export const RETIRED_SETTING_KEYS = ["default_downpayment_percentage", "commission_rate_bronze", "commission_rate_silver", "commission_rate_gold", "commission_rate_platinum", "parent_commission_rate"] as const;

/** Hard-coded fallbacks — what the app has always shipped with. */
const DEFAULTS = {
  companyName: "EduCraft",
  companyPhone: "07063421088",
  companyEmail: "educraft611@gmail.com",
  hqWhatsapp: "",
  hqTelegram: "",
  hqAddress: "",
  bankName: "",
  accountNumber: "",
  accountName: "",
  directTransferBankName: "",
  directTransferAccountNumber: "",
  directTransferAccountName: "",
  directTransferProjects: "",
  /** The founder's own Gmail: a different account from the sender, so alerts land in the inbox. */
  alertEmails: "amadinprince26@gmail.com",
  /** The ambassador WhatsApp group every approved ambassador's device-locked link opens. */
  ambassadorGroupUrl: "https://chat.whatsapp.com/D7Cp4C9jA2uLddpUyy0WPr",
  /**
   * The WhatsApp message a general or sub ambassador's link pre-fills;
   * {AMBASSADOR} becomes the ambassador's name. It names what EduCraft
   * actually does and ends on the student's own answer, so the chat opens
   * past "which services do you offer?" instead of starting there. The blank
   * lines survive the link: `waLink` encodes the message, so WhatsApp shows
   * the list as a list.
   */
  ambassadorReferralMessage:
    "Hi EduCraft! I was referred by {AMBASSADOR}. I'd like to order:\n\n1. Full final year project\n2. Chapters only (any of 1-5)\n3. Project defence slides\n4. Proofreading & formatting\n\nI need number:",
  /** The WhatsApp message a Core ambassador's recruitment link pre-fills; {AMBASSADOR} becomes the ambassador's name. */
  ambassadorCoreMessage: "Hi EduCraft! I was brought in by {AMBASSADOR}. I'd love to know more about the EduCraft Ambassadorship Program and how I can be a part of the brand.",
  /**
   * The tutorial video every new ambassador watches once. Empty by default and
   * empty is meaningful: with no video the gate never appears and the
   * dashboard section renders nothing, so the structure ships before the film
   * is made. Never serve it from /public/images — the service worker caches
   * that folder and its cacheFirst is range-unaware, which breaks seeking.
   */
  ambassadorTourVideoUrl: "",
  /** Poster frame shown before play. Empty = the browser's own first frame. */
  ambassadorTourPosterUrl: "",
  /**
   * The short recruitment clip on the public /join page, which the QR code on
   * a printed EduCraft card opens. A DIFFERENT film from the tutorial above:
   * that one is the long walkthrough an approved ambassador watches once,
   * this one is the 30-second hook a student sees before applying. Empty by
   * default and empty is meaningful: with no video the page's video section
   * renders nothing and everything else still works. Never serve it from
   * /public/images — the service worker caches that folder and its cacheFirst
   * is range-unaware, which breaks seeking.
   */
  ambassadorRecruitmentVideoUrl: "",
  /** Its poster frame. Supply one: without it a 9:16 frame on a slow connection is a tall black rectangle under the page's main button. */
  ambassadorRecruitmentPosterUrl: "",
  /**
   * Projects delivered, as the homepage states it. Blank by default and blank
   * is meaningful: the stat is dropped rather than guessed.
   *
   * This is a STATED figure, not a computed one, because EduCraft delivered
   * roughly a hundred projects a year before HQ existed and a database that
   * only knows what was typed into it cannot see them. It belongs to the
   * founder: Settings shows HQ's own count beside it so the gap stays visible.
   */
  marketingProjectsDelivered: "",
};

export interface GeneralSettings {
  companyName: string;
  companyPhone: string;
  companyEmail: string;
  /** The WhatsApp line, as typed; empty = the contact phone is the line. */
  hqWhatsapp: string;
  /** Telegram username without the @; empty = none. */
  hqTelegram: string;
  hqAddress: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  /** The account listed projects show for paying by direct transfer; only those projects ever see it. */
  directTransferBankName: string;
  directTransferAccountNumber: string;
  directTransferAccountName: string;
  /** Project codes whose Payments tab shows it, comma-separated. */
  directTransferProjects: string;
  /** The founder's inboxes, comma-separated: every team alert (the COO and HOG get theirs at their login email). */
  alertEmails: string;
  /** The WhatsApp group invite URL new ambassadors' device-locked links open. Super Admin only. */
  ambassadorGroupUrl: string;
  /** The WhatsApp message a general or sub ambassador's link pre-fills ({AMBASSADOR} = the ambassador's name). Super Admin only. */
  ambassadorReferralMessage: string;
  /** The WhatsApp message a Core ambassador's recruitment link pre-fills ({AMBASSADOR} = the ambassador's name). Super Admin only. */
  ambassadorCoreMessage: string;
  /** The ambassador tutorial video; empty = no tour anywhere. Super Admin only. */
  ambassadorTourVideoUrl: string;
  /** Its poster frame; empty = the browser's own. Super Admin only. */
  ambassadorTourPosterUrl: string;
  /** The recruitment clip on the public /join page; empty = no video section. Super Admin only. */
  ambassadorRecruitmentVideoUrl: string;
  /** Its poster frame; empty = the browser's own. Super Admin only. */
  ambassadorRecruitmentPosterUrl: string;
  /** Projects delivered as the homepage states it; blank = the stat is left off. Super Admin only. */
  marketingProjectsDelivered: string;
  /** Margin % applied on top of the base ₦/$ rate (0–20). */
  fxRateMarginPercent: number;
  /** Manual override for the base ₦/$ rate; empty string when unset. */
  fxRateManualOverride: string;
  /** The resolved rate snapshot, so the form can show the live effective figure. */
  fxRateSnapshot: FxRateSnapshot;
}

/**
 * The founder's inboxes, which get every team alert (new ambassador / worker
 * application, paid client order; see team-alerts.ts for the executives who
 * also get them). Falls back to the founder's Gmail when the setting is unset.
 * Not the sender (educraft611@gmail.com): Gmail files mail an account sends to
 * itself under Sent, so no inbox alert would show.
 */
export async function getAlertEmails(): Promise<string[]> {
  const row = await db.setting.findUnique({ where: { key: KEYS.alertEmails } });
  const emails = splitEmailList(row?.value ?? "");
  return emails.length > 0 ? emails : splitEmailList(DEFAULTS.alertEmails);
}

async function readAll(): Promise<Record<string, string | undefined>> {
  const rows = await db.setting.findMany({ where: { key: { in: Object.values(KEYS) } } });
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function getGeneralSettings(): Promise<GeneralSettings> {
  const [s, fxRateSnapshot] = await Promise.all([readAll(), resolveFxRate()]);
  const num = (raw: string | undefined, fallback: number) => {
    const n = raw != null ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    companyName: s[KEYS.companyName]?.trim() || DEFAULTS.companyName,
    companyPhone: s[KEYS.companyPhone]?.trim() || DEFAULTS.companyPhone,
    companyEmail: s[KEYS.companyEmail]?.trim() || DEFAULTS.companyEmail,
    hqWhatsapp: s[KEYS.hqWhatsapp]?.trim() || DEFAULTS.hqWhatsapp,
    hqTelegram: s[KEYS.hqTelegram]?.trim().replace(/^@/, "") || DEFAULTS.hqTelegram,
    hqAddress: s[KEYS.hqAddress]?.trim() || DEFAULTS.hqAddress,
    bankName: s[KEYS.bankName]?.trim() || DEFAULTS.bankName,
    accountNumber: s[KEYS.accountNumber]?.trim() || DEFAULTS.accountNumber,
    accountName: s[KEYS.accountName]?.trim() || DEFAULTS.accountName,
    directTransferBankName: s[KEYS.directTransferBankName]?.trim() || DEFAULTS.directTransferBankName,
    directTransferAccountNumber: s[KEYS.directTransferAccountNumber]?.trim() || DEFAULTS.directTransferAccountNumber,
    directTransferAccountName: s[KEYS.directTransferAccountName]?.trim() || DEFAULTS.directTransferAccountName,
    directTransferProjects: s[KEYS.directTransferProjects]?.trim() || DEFAULTS.directTransferProjects,
    alertEmails: splitEmailList(s[KEYS.alertEmails] ?? "").join(", ") || DEFAULTS.alertEmails,
    ambassadorGroupUrl: s[KEYS.ambassadorGroupUrl]?.trim() || DEFAULTS.ambassadorGroupUrl,
    ambassadorReferralMessage: s[KEYS.ambassadorReferralMessage]?.trim() || DEFAULTS.ambassadorReferralMessage,
    ambassadorCoreMessage: s[KEYS.ambassadorCoreMessage]?.trim() || DEFAULTS.ambassadorCoreMessage,
    ambassadorTourVideoUrl: s[KEYS.ambassadorTourVideoUrl]?.trim() || DEFAULTS.ambassadorTourVideoUrl,
    ambassadorTourPosterUrl: s[KEYS.ambassadorTourPosterUrl]?.trim() || DEFAULTS.ambassadorTourPosterUrl,
    ambassadorRecruitmentVideoUrl: s[KEYS.ambassadorRecruitmentVideoUrl]?.trim() || DEFAULTS.ambassadorRecruitmentVideoUrl,
    ambassadorRecruitmentPosterUrl: s[KEYS.ambassadorRecruitmentPosterUrl]?.trim() || DEFAULTS.ambassadorRecruitmentPosterUrl,
    marketingProjectsDelivered: s[KEYS.marketingProjectsDelivered]?.trim() || DEFAULTS.marketingProjectsDelivered,
    fxRateMarginPercent: clampMargin(num(s[KEYS.fxMargin], DEFAULT_FX_MARGIN_PERCENT)),
    fxRateManualOverride: s[KEYS.fxManualOverride] ?? "",
    fxRateSnapshot,
  };
}

/**
 * The HQ contact (the number, WhatsApp line, mailbox, Telegram and address),
 * where the founder's alerts go and the ₦/$ rate are the founder's; the route
 * forwards only the bank details for anyone else. Commission figures are not
 * here: Settings > EduCraft Cashflow.
 *
 * A change to the HQ contact reaches every public page, ambassador link,
 * receipt and email footer at once: the cached contact is flushed and the
 * change is written to the cashflow audit log under `actor`.
 */
export async function updateGeneralSettings(input: GeneralSettingsInput, actor?: { userId: string }): Promise<{ contactChanges: HqContactChange[] }> {
  const writes: { key: string; value: string }[] = [];

  if (input.companyName !== undefined) writes.push({ key: KEYS.companyName, value: input.companyName });
  if (input.companyPhone !== undefined) writes.push({ key: KEYS.companyPhone, value: input.companyPhone });
  if (input.companyEmail !== undefined) writes.push({ key: KEYS.companyEmail, value: input.companyEmail });
  if (input.hqWhatsapp !== undefined) writes.push({ key: KEYS.hqWhatsapp, value: input.hqWhatsapp.trim() });
  if (input.hqTelegram !== undefined) writes.push({ key: KEYS.hqTelegram, value: input.hqTelegram.trim().replace(/^@/, "") });
  if (input.hqAddress !== undefined) writes.push({ key: KEYS.hqAddress, value: input.hqAddress.trim() });
  if (input.bankName !== undefined) writes.push({ key: KEYS.bankName, value: input.bankName });
  if (input.accountNumber !== undefined)
    writes.push({ key: KEYS.accountNumber, value: input.accountNumber });
  if (input.accountName !== undefined) writes.push({ key: KEYS.accountName, value: input.accountName });
  if (input.directTransferBankName !== undefined) writes.push({ key: KEYS.directTransferBankName, value: input.directTransferBankName });
  if (input.directTransferAccountNumber !== undefined)
    writes.push({ key: KEYS.directTransferAccountNumber, value: input.directTransferAccountNumber });
  if (input.directTransferAccountName !== undefined)
    writes.push({ key: KEYS.directTransferAccountName, value: input.directTransferAccountName });
  if (input.directTransferProjects !== undefined)
    writes.push({ key: KEYS.directTransferProjects, value: input.directTransferProjects });
  if (input.alertEmails !== undefined)
    writes.push({ key: KEYS.alertEmails, value: splitEmailList(input.alertEmails).join(", ") });
  if (input.ambassadorGroupUrl !== undefined)
    writes.push({ key: KEYS.ambassadorGroupUrl, value: input.ambassadorGroupUrl.trim() });
  if (input.ambassadorReferralMessage !== undefined)
    writes.push({ key: KEYS.ambassadorReferralMessage, value: input.ambassadorReferralMessage.trim() });
  if (input.ambassadorCoreMessage !== undefined)
    writes.push({ key: KEYS.ambassadorCoreMessage, value: input.ambassadorCoreMessage.trim() });
  if (input.ambassadorTourVideoUrl !== undefined)
    writes.push({ key: KEYS.ambassadorTourVideoUrl, value: input.ambassadorTourVideoUrl.trim() });
  if (input.ambassadorTourPosterUrl !== undefined)
    writes.push({ key: KEYS.ambassadorTourPosterUrl, value: input.ambassadorTourPosterUrl.trim() });
  if (input.ambassadorRecruitmentVideoUrl !== undefined)
    writes.push({ key: KEYS.ambassadorRecruitmentVideoUrl, value: input.ambassadorRecruitmentVideoUrl.trim() });
  if (input.ambassadorRecruitmentPosterUrl !== undefined)
    writes.push({ key: KEYS.ambassadorRecruitmentPosterUrl, value: input.ambassadorRecruitmentPosterUrl.trim() });
  if (input.marketingProjectsDelivered !== undefined)
    writes.push({ key: KEYS.marketingProjectsDelivered, value: input.marketingProjectsDelivered.trim() });

  if (input.fxRateMarginPercent !== undefined)
    writes.push({ key: KEYS.fxMargin, value: String(clampMargin(input.fxRateMarginPercent)) });
  if (input.fxRateManualOverride !== undefined) {
    const trimmed = input.fxRateManualOverride.trim();
    if (trimmed === "") {
      // An empty override clears the row so the auto value wins again.
      await db.setting.deleteMany({
        where: { key: { in: [KEYS.fxManualOverride, KEYS.fxManualOverrideSetAt] } },
      });
    } else {
      writes.push({ key: KEYS.fxManualOverride, value: trimmed });
      writes.push({ key: KEYS.fxManualOverrideSetAt, value: new Date().toISOString() });
    }
  }

  if (writes.length === 0) return { contactChanges: [] };

  // What the contact was before the write, for the audit line and the cache flush.
  const current = await getGeneralSettings();
  const contactChanges = hqContactChanges(current, input);

  await db.$transaction(async (tx) => {
    for (const w of writes) {
      await tx.setting.upsert({
        where: { key: w.key },
        update: { value: w.value },
        create: { key: w.key, value: w.value },
      });
    }
    if (contactChanges.length > 0) {
      const pick = (source: Record<HqContactField, string>) => Object.fromEntries(contactChanges.map((c) => [c.field, source[c.field]]));
      await tx.cashflowAuditLog.create({
        data: {
          actorUserId: actor?.userId ?? "unknown",
          action: "changed_hq_contact",
          entityType: "HqContact",
          entityId: "hq",
          beforeJson: pick(current) as Prisma.InputJsonValue,
          afterJson: Object.fromEntries(contactChanges.map((c) => [c.field, c.after])) as Prisma.InputJsonValue,
        },
      });
    }
  });

  if (contactChanges.length > 0) revalidateHqContact();
  if (input.marketingProjectsDelivered !== undefined) revalidateMarketingStats();
  return { contactChanges };
}

/**
 * The WhatsApp group URL a new ambassador's device-locked link redirects to.
 * Read at request time by the wrapper, so changing it (Super Admin only, on
 * Settings > General) updates where every ambassador's link points at once.
 */
export async function getAmbassadorGroupUrl(): Promise<string> {
  const row = await db.setting.findUnique({ where: { key: KEYS.ambassadorGroupUrl } });
  return row?.value?.trim() || DEFAULTS.ambassadorGroupUrl;
}

/**
 * The ambassador tutorial video and its poster, read at request time by the
 * portal gate and the dashboard section. No URL = no tour: the gate never
 * shows and the section renders nothing, which is how this ships before the
 * video exists.
 *
 * The file lives in the public Blob store (or any https host), never in
 * /public/images: the service worker cache-firsts that folder and answers a
 * Range request with a full 200, which breaks video seeking.
 */
export async function getAmbassadorTourVideo(): Promise<{ videoUrl: string; posterUrl: string }> {
  const rows = await db.setting.findMany({
    where: { key: { in: [KEYS.ambassadorTourVideoUrl, KEYS.ambassadorTourPosterUrl] } },
  });
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    videoUrl: byKey[KEYS.ambassadorTourVideoUrl]?.trim() || DEFAULTS.ambassadorTourVideoUrl,
    posterUrl: byKey[KEYS.ambassadorTourPosterUrl]?.trim() || DEFAULTS.ambassadorTourPosterUrl,
  };
}

/**
 * The recruitment clip and poster the public /join page plays — the page a
 * printed card's QR code opens. Read at request time, so swapping the film
 * changes what every already-printed card shows.
 *
 * No URL = no video section: the page drops it and still renders, which is how
 * /join ships before the film is uploaded. Same storage rule as the tour: the
 * public Blob store or any https host, never /public/images.
 */
export async function getAmbassadorRecruitmentVideo(): Promise<{ videoUrl: string; posterUrl: string }> {
  const rows = await db.setting.findMany({
    where: { key: { in: [KEYS.ambassadorRecruitmentVideoUrl, KEYS.ambassadorRecruitmentPosterUrl] } },
  });
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    videoUrl: byKey[KEYS.ambassadorRecruitmentVideoUrl]?.trim() || DEFAULTS.ambassadorRecruitmentVideoUrl,
    posterUrl: byKey[KEYS.ambassadorRecruitmentPosterUrl]?.trim() || DEFAULTS.ambassadorRecruitmentPosterUrl,
  };
}

/**
 * The two WhatsApp messages the ambassador links pre-fill, read at request time
 * by the redirect handler. `{AMBASSADOR}` in each is replaced with the
 * ambassador's name (see `fillAmbassadorMessage`). Editing them (Super Admin
 * only, on Settings > General) changes every ambassador link at once.
 */
/**
 * The shipped message texts, for the redirect's fallback when the Settings
 * read itself fails: a referral link must still open WhatsApp with a sensible
 * message (and record its click) through a database hiccup.
 */
export const AMBASSADOR_LINK_MESSAGE_DEFAULTS = {
  referral: DEFAULTS.ambassadorReferralMessage,
  core: DEFAULTS.ambassadorCoreMessage,
} as const;

export async function getAmbassadorLinkMessages(): Promise<{ referral: string; core: string }> {
  const rows = await db.setting.findMany({
    where: { key: { in: [KEYS.ambassadorReferralMessage, KEYS.ambassadorCoreMessage] } },
  });
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    referral: byKey[KEYS.ambassadorReferralMessage]?.trim() || DEFAULTS.ambassadorReferralMessage,
    core: byKey[KEYS.ambassadorCoreMessage]?.trim() || DEFAULTS.ambassadorCoreMessage,
  };
}
