/**
 * Where a report's pipeline pauses for the client's data. Pure, and free of
 * anything that runs only on the server, so the chapter orchestrator's rules
 * (and the screens that show them) can read it. Modes 2 and 4 pause after
 * Chapter 3 for the results; Mode 3 pauses after Chapter 2 for the build
 * specification and after Chapter 3 for the test results (founder, 27 Sept);
 * Modes 1 and 5 never pause.
 */

export type PauseKind = "SPECIFICATION" | "RESULTS";

// Mode 6 (qualitative) pauses where its host Mode 2 does: once, after Chapter 3, waiting on the
// client's own transcripts or coded output. That identical shape is why it hosts there.
const PAUSE_POINTS: Record<number, number[]> = { 1: [], 2: [3], 3: [2, 3], 4: [3], 5: [], 6: [3] };

/** The chapters after which a mode's pipeline waits for the client's data. */
export function pausePointsFor(mode: number): number[] {
  return PAUSE_POINTS[mode] ?? [];
}

export function pauseKind(mode: number, afterChapter: number): PauseKind {
  return mode === 3 && afterChapter === 2 ? "SPECIFICATION" : "RESULTS";
}

/** The pauses whose data a chapter needs (every pause before it): Chapter 4 in Mode 2 needs the pause after Chapter 3. */
export function pausesBeforeChapter(mode: number, chapter: number): number[] {
  return pausePointsFor(mode).filter((p) => p < chapter);
}

/**
 * Who supplies the data a report pauses for: the project's own choice (the "Implementation
 * handled by EduCraft" switch), else the client, in every mode (founder, 10 Dec 2026; from
 * 6 to 10 Dec a Mode 3 build defaulted to EduCraft). `mode` is kept for the callers.
 */
export function dataByEduCraftFor(choice: boolean | null | undefined, _mode?: number): boolean {
  return choice ?? false;
}

export interface SupplierSwitchState {
  /** The mode pauses for data at all (Modes 2, 3, 4 and 6); the switch shows only then. */
  applies: boolean;
  /** On = "Implementation handled by EduCraft": the client is not asked. */
  byEduCraft: boolean;
  /** No one has set it on this project: the default (the client) is in force. */
  isDefault: boolean;
}

/**
 * The project's "Implementation handled by EduCraft" switch (founder, 10 Dec 2026). It shows
 * what the client actually experiences: while a request is open or being checked, that
 * request's supplier wins (a request opened before the setting existed keeps what it was
 * stamped with until the switch is pressed); with none open, the setting for the next one.
 */
export function supplierSwitchState(
  choice: boolean | null | undefined,
  mode: number,
  pauses: readonly { status: string; suppliedByEduCraft: boolean }[],
): SupplierSwitchState {
  const live = pauses.filter((p) => p.status === "OPEN" || p.status === "SUBMITTED");
  const setting = dataByEduCraftFor(choice, mode);
  return {
    applies: pausePointsFor(mode).length > 0,
    byEduCraft: live.length ? live.every((p) => p.suppliedByEduCraft) : setting,
    isDefault: choice == null,
  };
}
