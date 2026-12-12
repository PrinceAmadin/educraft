/**
 * Deleting a service on Settings > Services (12 Dec 2026). Pure; proved by
 * `npm run check:service-placement`.
 *
 * REMOVED  = nobody ever ordered it: the row goes for good.
 * ARCHIVED = past projects (or links already sent out) name it: it leaves the
 *            settings list, the price list and every form, and can be restored.
 */
export type DeleteOutcome = "REMOVED" | "ARCHIVED";

export function deleteOutcome(uses: { projects: number; links: number }): DeleteOutcome {
  return uses.projects + uses.links > 0 ? "ARCHIVED" : "REMOVED";
}

const list = (items: string[]) => {
  const shown = items.slice(0, 4);
  const more = items.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` and ${more} more` : "");
};

/** Why this service cannot be deleted yet, in plain words, or null. */
export function deleteProblem(use: {
  name: string;
  /** Services whose price is worked out from this one. */
  pricedFromIt: string[];
  /** Registrations and topic packages waiting to become this service. */
  waitingProjects: string[];
  /** Orders being paid for right now. */
  atCheckout: number;
}): string | null {
  if (use.pricedFromIt.length)
    return `The price of ${list(use.pricedFromIt)} is worked out from ${use.name}. Give ${use.pricedFromIt.length === 1 ? "it its own price" : "them their own prices"} first.`;
  if (use.waitingProjects.length)
    return `${list(use.waitingProjects)} ${use.waitingProjects.length === 1 ? "is" : "are"} waiting to start as ${use.name}. Activate or close ${use.waitingProjects.length === 1 ? "it" : "them"} first.`;
  if (use.atCheckout > 0) return `A client opened the payment page for ${use.name} in the last hour. Try again in an hour.`;
  return null;
}

/** What the confirm box says before anything happens. */
export function deleteWarning(projects: number): string {
  return projects === 0
    ? "Nobody has ordered it, so it is removed for good. This cannot be undone."
    : `${projects} project${projects === 1 ? "" : "s"} used this service. It leaves your settings, the price list and every order form. The project${projects === 1 ? " keeps its" : "s keep their"} record, and you can restore it under Deleted services.`;
}
