/**
 * Removing an ambassador and reusing their slot (founder, 5 Dec 2026). Pure:
 * no database, so the roster, the page and `check:removal` share one rule.
 *
 * The ambassador's page has two controls only:
 *   Pause                  reversible: sign-in off, nothing new credited to them,
 *                          their slot kept. "Bring back" undoes it.
 *   Remove from the team   permanent: history kept, sign-in off, the slot
 *                          emptied. A record with no history at all (approved
 *                          by mistake, a test) is deleted outright instead.
 *
 * An emptied general slot RESTS for SLOT_REST_DAYS before it is given to a new
 * applicant: the old ambassador's link is still in WhatsApp statuses and
 * groups, and every click and order through it would otherwise credit the
 * next person the day after.
 */

export const SLOT_REST_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

/** When an emptied slot may be given out again; null = it may be given out now. */
export function slotReopensAt(vacatedAt: Date | null | undefined): Date | null {
  return vacatedAt ? new Date(vacatedAt.getTime() + SLOT_REST_DAYS * DAY) : null;
}

/** Still resting: emptied less than SLOT_REST_DAYS ago. */
export function slotIsResting(vacatedAt: Date | null | undefined, now: Date = new Date()): boolean {
  const reopens = slotReopensAt(vacatedAt);
  return reopens !== null && reopens.getTime() > now.getTime();
}

export const REMOVE_REASON_MIN = 5;
export const REMOVE_REASON_MAX = 300;

/** Paused = any closed-but-reversible state (Paused and Lapsed are older names for it). */
export function isPaused(status: string): boolean {
  return status === "Suspended" || status === "Paused" || status === "Lapsed";
}

export const REMOVAL_TEXT = {
  pause: "Pause",
  bringBack: "Bring back",
  pauseTitle: (name: string) => `Pause ${name}?`,
  pauseBody:
    "For a short break or while you look into something. Their sign-in is switched off and nothing new is credited to them, but they keep their slot and their link. Bring them back any time.",
  remove: "Remove from the team",
  removeTitle: (name: string) => `Remove ${name} from the team?`,
  removeIntro: "Use this when they are no longer an EduCraft ambassador.",
  removeKeeps: "Their jobs, commissions and payouts stay on record, and anything already owed to them is still paid.",
  removeSignIn: "Their sign-in is switched off and their welcome page link stops working.",
  removeSlot: (slot: string, reopens: string) =>
    `Slot ${slot} is emptied. It rests until ${reopens} so their old posts stop crediting anyone, then it goes to the next applicant.`,
  removeNoSlot: "They hold no slot.",
  removeSubs: (n: number) =>
    `Their ${n} sub-ambassador${n === 1 ? "" : "s"} stay on the team without a Core. Move them from their own pages if needed.`,
  removeNoHistory: "They have no jobs or referred clients, so their record is deleted completely.",
  removePermanent: "This cannot be undone.",
  reasonLabel: "Why are they leaving? (kept on their record)",
  reasonTooShort: `Write a short reason (at least ${REMOVE_REASON_MIN} characters).`,
  removedBanner: (when: string, by: string | null) => `Removed from the team on ${when}${by ? ` by ${by}` : ""}.`,
  removedSlot: (slot: string) => `They held slot ${slot}.`,
  executive: "This is an executive's own ambassador record. Change their role on Settings > Team & roles instead.",
  alreadyRemoved: "They have already been removed from the team.",
  restingUntil: (date: string) => `Rests until ${date}`,
  manageRemoveHint: "Remove them from their page",
} as const;
