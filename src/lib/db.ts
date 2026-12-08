import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Supabase's pooler gives each database user ONE pool of server connections
 * (Pool Size, 15 on this project), shared by session mode (port 5432) and
 * transaction mode (port 6543). A session-mode client keeps its slot for as
 * long as it stays connected, and Prisma opens up to `2 × CPUs + 1` of them
 * per process. On 8 Dec 2026 local builds run on the session URL took every
 * slot, and production — the same user — could not log anyone in or save
 * anything until they stopped.
 *
 * So a session-mode URL with no `connection_limit` is capped at one connection
 * per process here. Production runs on transaction mode (6543) and is not
 * touched. Scripts that build their own PrismaClient are capped by the
 * `connection_limit=1` in `DIRECT_URL` itself.
 */
export function guardDatabaseUrl(raw: string | undefined): string | undefined {
  if (!raw) return raw;
  try {
    const url = new URL(raw);
    const sessionPooler = url.hostname.endsWith(".pooler.supabase.com") && url.port === "5432";
    if (sessionPooler && !url.searchParams.has("connection_limit")) {
      url.searchParams.set("connection_limit", "1");
      return url.toString();
    }
  } catch {
    // Not a URL Prisma would accept either: leave it for Prisma to report.
  }
  return raw;
}

const datasourceUrl = guardDatabaseUrl(process.env.DATABASE_URL);

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(datasourceUrl ? { datasourceUrl } : {}),
    log: process.env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
