/**
 * The Presentation arm's shared route pieces: a built deck as an HTTP download, and
 * which report a project's Presentation tab belongs to (a linked slides order reads
 * its parent report). Nothing is stored; the deck is built on demand.
 */

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { contentDisposition } from "@/lib/files/policy";
import { AssemblyError } from "@/lib/assembly/errors";
import { DeckSourceError } from "./deck-source";
import { DeckRunError, SLIDE_ORDER_CODES, architecturePng, buildDeck, changeDeckPhoto, deckFileName, deckRunFor } from "./deck-run";
import { photoPreview, type DeckPhotos } from "./stock-photos";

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

async function ownDeck(reportId: string, deckNumber: number, onlyOrderId: string | null) {
  const run = await deckRunFor(reportId, deckNumber);
  if (onlyOrderId && run.orderProjectId !== onlyOrderId) throw new DeckRunError("Deck not found.", 404, "NOT_FOUND");
  return run;
}

const picture = (data: Uint8Array, type: string, name?: string) =>
  new NextResponse(new Uint8Array(data), {
    headers: {
      "Content-Type": type,
      "Content-Length": String(data.length),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      ...(name ? { "Content-Disposition": contentDisposition(name) } : {}),
    },
  });

/** GET ?subject=&option= : a small copy of one photograph, for the tab. */
export async function deckPhoto(req: NextRequest, reportId: string, deckNumber: number, onlyOrderId: string | null): Promise<NextResponse> {
  const run = await ownDeck(reportId, deckNumber, onlyOrderId);
  const option = Number(req.nextUrl.searchParams.get("option"));
  const data = Number.isInteger(option) ? await photoPreview(run.photos as unknown as DeckPhotos | null, req.nextUrl.searchParams.get("subject") ?? "", option).catch(() => null) : null;
  return data ? picture(data, "image/jpeg") : NextResponse.json({ error: "Photograph not found." }, { status: 404 });
}

const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

/** POST { subject, slot, option } or a form with `file`: puts another photograph on the deck. */
export async function changePhotoFrom(req: NextRequest, reportId: string, deckNumber: number, onlyOrderId: string | null): Promise<NextResponse> {
  await ownDeck(reportId, deckNumber, onlyOrderId);
  const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
  if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    const subject = form?.get("subject");
    const slot = Number(form?.get("slot"));
    if (!(file instanceof Blob) || typeof subject !== "string" || !Number.isInteger(slot)) return bad("Choose a photograph to upload.");
    if (file.size > MAX_PHOTO_BYTES) return bad("That photograph is over 15 MB. Use a smaller one.");
    const data = new Uint8Array(await file.arrayBuffer());
    const jpeg = data[0] === 0xff && data[1] === 0xd8;
    const png = data[0] === 0x89 && data[1] === 0x50;
    if (!jpeg && !png) return bad("Upload a JPG or PNG photograph.");
    await changeDeckPhoto(reportId, deckNumber, { subject, slot, file: data });
  } else {
    const body = (await req.json().catch(() => null)) as { subject?: unknown; slot?: unknown; option?: unknown } | null;
    if (typeof body?.subject !== "string" || !Number.isInteger(body.slot) || !Number.isInteger(body.option)) return bad("Send the photograph to use.");
    await changeDeckPhoto(reportId, deckNumber, { subject: body.subject, slot: body.slot as number, option: body.option as number });
  }
  return NextResponse.json({ ok: true });
}

/** GET: the architecture HQ drew for the slides, as a picture to put in the report. */
export async function deckDiagram(reportId: string, deckNumber: number, onlyOrderId: string | null): Promise<NextResponse> {
  const run = await ownDeck(reportId, deckNumber, onlyOrderId);
  const png = await architecturePng(run);
  if (!png) return NextResponse.json({ error: "This deck has no drawn architecture." }, { status: 404 });
  const report = await db.project.findUniqueOrThrow({ where: { id: reportId }, select: { projectId: true } });
  return picture(png, "image/png", `${report.projectId} System architecture.png`);
}

/** "2" from the route as a deck number, or null. */
export function deckNumberParam(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : null;
}
