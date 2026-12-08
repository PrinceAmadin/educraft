import { isPersonRole, isStaffRole } from "@/lib/roles";

/**
 * May an emailed code set the password of an EXISTING login that a worker or
 * ambassador record with this email already sits on? Pure; `npm run check:login-codes`.
 *
 * Since 4 Oct 2026 an executive keeps their worker and ambassador records on
 * their own HQ login (one Gmail, every role). Until 8 Dec 2026 this answer was
 * "no" for every staff login, so the COO (whose ECW-0003 and EC-A-00008 are on
 * his COO login) was told his account "needs a quick fix" and could never reset
 * his password. A staff login is the person's own login like any other: the
 * code proves the inbox, and the code only ever goes to the login's own email.
 *
 * - "ok": send the code; a valid one sets this login's password (nothing else
 *   about the login changes: a staff login keeps its role).
 * - "inactive": a switched-off staff login, said plainly.
 * - "needs_admin": a switched-off worker/ambassador/client login, a login of an
 *   unknown kind, or a login under a different email than the record (the code
 *   would prove one inbox and change another account's password).
 */
export type LinkedLoginVerdict = "ok" | "inactive" | "needs_admin";

export function linkedLoginVerdict(
  login: { email: string; role: string; isActive: boolean },
  email: string,
): LinkedLoginVerdict {
  const staff = isStaffRole(login.role);
  if (!staff && !isPersonRole(login.role)) return "needs_admin";
  if (!login.isActive) return staff ? "inactive" : "needs_admin";
  if (login.email.trim().toLowerCase() !== email.trim().toLowerCase()) return "needs_admin";
  return "ok";
}
