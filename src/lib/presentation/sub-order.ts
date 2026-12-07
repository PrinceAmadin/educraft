/**
 * A sub-order: defence slides added to a report after it was ordered (founder,
 * 7 Dec 2026). It is a Project row only because that row carries its own
 * payment, receipt, specialist pay and ambassador commission through the
 * existing money engine. To everyone it is part of the report:
 *
 *   - never on a list, board or count (`NOT_SUB_ORDER` on every such query);
 *   - charged once, in full, inside the report's Payments tab;
 *   - worked by the report's own specialist, handed over the moment it is paid;
 *   - delivered as a "Defence slides" item in the report's Documents;
 *   - completed (so its shares are owed) when that item is released.
 *
 * Pure: no database, safe for any code that builds a Prisma `where`.
 */

import type { Prisma } from "@prisma/client";

/** The services a report's slides are sold as. */
export const SLIDE_ORDER_CODES = ["PPT-FYP", "PPT-PG", "PPT-FULL", "PPT-DESIGN"] as const;

/** A sub-order is a slides service hanging off a report. */
export function isSubOrder(p: { parentProjectId: string | null | undefined; serviceCode: string | null | undefined }): boolean {
  return Boolean(p.parentProjectId) && (SLIDE_ORDER_CODES as readonly string[]).includes((p.serviceCode ?? "").toUpperCase());
}

/** Prisma filter for "is a sub-order". */
export const SUB_ORDER: Prisma.ProjectWhereInput = {
  parentProjectId: { not: null },
  service: { serviceCode: { in: [...SLIDE_ORDER_CODES] } },
};

/**
 * Prisma filter that leaves sub-orders out. Combine with AND, never by spreading,
 * so it cannot overwrite a query's own NOT:  where: { AND: [where, NOT_SUB_ORDER] }.
 * A project with no parent is never a sub-order (the inner AND is false for it).
 */
export const NOT_SUB_ORDER: Prisma.ProjectWhereInput = { NOT: SUB_ORDER };

/** The report deliverable a sub-order is delivered as. */
export function subOrderDeliverableKey(subOrderDbId: string): string {
  return `slides-order:${subOrderDbId}`;
}

export function subOrderIdFromKey(key: string): string | null {
  return key.startsWith("slides-order:") ? key.slice("slides-order:".length) : null;
}

/** Statuses in which the specialist is working on the slides. */
export const SUB_ORDER_WORKING = ["ASSIGNED", "IN_PROGRESS", "AWAITING_CLIENT_INPUT", "SUBMITTED", "IN_QA_REVIEW", "REVISION_NEEDED"] as const;
/** Paid but not yet handed to anyone. */
export const SUB_ORDER_WAITING = ["DOWNPAYMENT_VERIFIED", "REQUIREMENTS_CONFIRMED"] as const;

/** Every sentence about sub-orders that a person reads. Client lines never mention how the deck is made. */
export const SUB_ORDER_TEXT = {
  deliverableTitle: (n: number) => (n > 1 ? `Defence slides ${n}` : "Defence slides"),
  handedNote: (reportCode: string) => `Given to the specialist on ${reportCode}: the slides are part of that report.`,
  followedNote: (reportCode: string) => `Moved with ${reportCode}: the slides stay with the report's specialist.`,
  completedNote: "Slides released to the client inside the report.",
  workerTitle: (reportCode: string) => `Defence slides added to ${reportCode}`,
  workerMessage: (reportCode: string) => `${reportCode} now includes defence slides. Build and correct them on its Presentation tab, then upload the deck under Documents.`,
  client: {
    heading: "Defence slides",
    charge: "Presentation slides for your defence",
    pay: (amount: string) => `Pay ${amount}`,
    paid: "Paid",
    free: "Included at no charge",
    confirming: "Confirming your payment",
    receipt: "Receipt",
  },
} as const;
