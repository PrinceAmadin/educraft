import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@/lib/background";
import { verifyMailer } from "@/lib/mailer";
import { onVercel } from "@/lib/host";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/internal/host-probe — measures what the host allows (Hostinger move).
 * Bearer CRON_SECRET only. Writes nothing to the database; returns no secrets.
 *
 *   ?test=sleep&s=N       holds the request N seconds, then answers (request cut-off)
 *   ?test=bg&s=N          answers at once, keeps working N seconds in the background
 *   ?test=status          what the background probes did (same process only)
 *   ?test=smtp            signs in to Gmail SMTP (587) without sending
 *   ?test=resvg           loads the native renderer and draws one tiny SVG
 *   ?test=memory          process memory
 */

type BgProbe = { id: string; startedAt: string; target: number; reached: number; finishedAt: string | null };
const g = globalThis as unknown as { __hostProbes?: BgProbe[]; __hostProbePid?: number };
g.__hostProbes ??= [];

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const a = Buffer.from(req.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const url = new URL(req.url);
  const test = url.searchParams.get("test") ?? "status";
  const secs = Math.min(600, Math.max(1, Number(url.searchParams.get("s")) || 10));
  const base = { pid: process.pid, uptimeSeconds: Math.round(process.uptime()), vercel: onVercel() };

  if (test === "sleep") {
    const started = Date.now();
    await sleep(secs * 1000);
    return NextResponse.json({ ...base, test, heldSeconds: Math.round((Date.now() - started) / 1000) });
  }

  if (test === "bg") {
    const probe: BgProbe = { id: Math.random().toString(36).slice(2, 8), startedAt: new Date().toISOString(), target: secs, reached: 0, finishedAt: null };
    g.__hostProbes!.push(probe);
    if (g.__hostProbes!.length > 20) g.__hostProbes!.shift();
    waitUntil(
      (async () => {
        for (let i = 1; i <= secs; i++) {
          await sleep(1000);
          probe.reached = i;
          if (i % 30 === 0) console.log(`[host-probe] ${probe.id} alive at ${i}s`);
        }
        probe.finishedAt = new Date().toISOString();
        console.log(`[host-probe] ${probe.id} finished ${secs}s`);
      })(),
    );
    return NextResponse.json({ ...base, test, probe: probe.id, target: secs });
  }

  if (test === "smtp") return NextResponse.json({ ...base, test, smtp: await verifyMailer() });

  if (test === "resvg") {
    const started = Date.now();
    try {
      const { Resvg } = await import("@resvg/resvg-js");
      const png = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#0D9488"/></svg>').render().asPng();
      return NextResponse.json({ ...base, test, ok: true, pngBytes: png.length, ms: Date.now() - started });
    } catch (err) {
      return NextResponse.json({ ...base, test, ok: false, error: err instanceof Error ? err.message.slice(0, 200) : "failed" });
    }
  }

  if (test === "memory") {
    const m = process.memoryUsage();
    const mb = (n: number) => Math.round(n / 1048576);
    return NextResponse.json({ ...base, test, rssMb: mb(m.rss), heapUsedMb: mb(m.heapUsed), heapTotalMb: mb(m.heapTotal) });
  }

  return NextResponse.json({ ...base, test: "status", probes: g.__hostProbes });
}
