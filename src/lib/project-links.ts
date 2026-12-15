/** Where a project opens, for each side. Pure. */

const withTab = (base: string, tab?: string) => (tab ? `${base}?tab=${tab}` : base);

export function workerProjectPath(code: string, tab?: string): string {
  return withTab(`/worker/projects/${encodeURIComponent(code)}`, tab);
}

export function adminProjectPath(code: string, tab?: string): string {
  return withTab(`/admin/projects/${encodeURIComponent(code)}`, tab);
}

/** The logins that open projects on the admin side; everyone else who works on one does so as its specialist. */
export function opensProjectsAsAdmin(role: string | null | undefined): boolean {
  return role === "SUPER_ADMIN" || role === "COO" || role === "OPS_MANAGER";
}
