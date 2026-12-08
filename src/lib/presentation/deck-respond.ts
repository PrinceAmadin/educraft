/**
 * The Presentation arm's shared route pieces: a built deck as an HTTP download, and
 * which report a project's Presentation tab belongs to (a linked slides order reads
 * its parent report). Nothing is stored; the deck is built on demand.
 */

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { contentDisposition } from "@/lib/files/policy";
import { AssemblyError } from "@/lib/assembly/errors";
import { DeckSourceError } from "./deck-source";
import { DeckRunError, SLIDE_ORDER_CODES, buildDeck, deckFileName, deckRunFor } from "./deck-run";

export const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** The report behind a project's Presentation tab, and the one deck a slides order may see. */
export async function deckScope(projectDbId: string): Promise<{ reportId: string; onlyOrderId: string | null } | null> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { id: true, parentProjectId: true, service: { select: { serviceCode: true } } } });
  if (!p) return null;
  const isOrder = (SLIDE_ORDER_CODES as readonly string[]).includes(p.service.serviceCode);
  // A standalone slides order (no report of ours) is its own source: the client's uploaded report.
  if (isOrder) return p.parentProjectId ? { reportId: p.parentProjectId, onlyOrderId: p.id } : { reportId: p.id, onlyOrderId: null };
  return { reportId: p.id, onlyOrderId: null };
}

export function deckError(error: unknown): NextResponse | null {
  if (error instanceof DeckRunError || error instanceof DeckSourceError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof AssemblyError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  return null;
}

export async function deckDownload(reportId: string, deckNumber: number, onlyOrderId: string | null): Promise<NextResponse> {
  try {
    const run = await deckRunFor(reportId, deckNumber);
    if (onlyOrderId && run.orderProjectId !== onlyOrderId) return NextResponse.json({ error: "Deck not found." }, { status: 404 });
    const { buffer } = await buildDeck(run);
    const report = await db.project.findUniqueOrThrow({ where: { id: reportId }, select: { projectId: true } });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": PPTX_TYPE,
        "Content-Disposition": contentDisposition(deckFileName(report.projectId, run)),
        "Content-Length": String(buffer.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const res = deckError(error);
    if (res) return res;
    throw error;
  }
}

/** "2" from the route as a deck number, or null. */
export function deckNumberParam(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : null;
}
