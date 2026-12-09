/** The rule the scheduler's tick uses to carry on a writing arm's run (pure; see arm-resume.ts). */

/** Quiet longer than the arms' own tab carry-on (60 s papers and ENT, 90 s decks), so the tab and the tick rarely race. */
export const ARM_QUIET_MS = 120_000;

/** Active, its lease expired (or never taken), and nothing written to it for ARM_QUIET_MS. */
export function isQuietRun(run: { status: string; lockedUntil: Date | null; updatedAt: Date }, active: readonly string[], now: number): boolean {
  return active.includes(run.status) && (!run.lockedUntil || run.lockedUntil.getTime() < now) && now - run.updatedAt.getTime() > ARM_QUIET_MS;
}
