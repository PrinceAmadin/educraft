/**
 * One-click ticks for the QA review (16 Dec 2026, founder): a box for a whole
 * section and one for everything, over the per-line ticks both checklists save.
 * Pure: the panel and scripts/check-qa-ticks.ts use the same rules.
 */

export type GroupState = "none" | "some" | "all";

export type Ticks = Readonly<Record<string, boolean>>;

/** Empty, part-ticked or full. A section with no lines counts as empty. */
export function groupState(ticks: Ticks, ids: readonly string[]): GroupState {
  const done = ids.filter((id) => ticks[id] === true).length;
  if (done === 0) return "none";
  return done === ids.length ? "all" : "some";
}

/** What pressing the box does: a full section is unticked, anything else is filled. Other lines keep their tick. */
export function toggleGroup<T extends Ticks>(ticks: T, ids: readonly string[]): T {
  const value = groupState(ticks, ids) !== "all";
  return { ...ticks, ...Object.fromEntries(ids.map((id) => [id, value])) };
}

/** The box over both lists: full only when both are. */
export function combinedState(states: readonly GroupState[]): GroupState {
  if (states.length > 0 && states.every((s) => s === "all")) return "all";
  return states.some((s) => s !== "none") ? "some" : "none";
}

/** Every line in `ids` set one way. */
export function setAll<T extends Ticks>(ticks: T, ids: readonly string[], value: boolean): T {
  return { ...ticks, ...Object.fromEntries(ids.map((id) => [id, value])) };
}

/** What the QA record says about how the checks were ticked. */
export const tickedHow = (tickedAll: boolean | undefined) => (tickedAll ? " (ticked with Tick all)" : "");
