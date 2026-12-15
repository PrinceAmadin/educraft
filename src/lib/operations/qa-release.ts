/** The finished work reaches the client only once a person approved it in the QA review. */
export const QA_PASSED_STATUSES: readonly string[] = ["APPROVED", "BALANCE_VERIFIED", "DELIVERED", "SUPERVISOR_CORRECTIONS", "COMPLETED"];

/**
 * Why staff cannot release the finished work yet, and the button to the QA page when the project is
 * there. Null once QA approved it. The automatic quality check is not the QA review: a report can pass
 * the check and still wait here for a person.
 */
export function qaReleaseWait(status: string): { text: string; action: string | null } | null {
  if (QA_PASSED_STATUSES.includes(status)) return null;
  if (status === "SUBMITTED") return { text: "Waiting for the QA review, which nobody has started. It can be released once that review approves it.", action: "Open QA review" };
  if (status === "IN_QA_REVIEW") return { text: "The QA review is in progress. It can be released once that review approves it.", action: "Continue QA review" };
  return { text: "It has not been sent to QA yet. Send it to QA first: it is released once the QA review approves it.", action: null };
}
