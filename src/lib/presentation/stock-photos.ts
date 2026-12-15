/**
 * Photographs for slides that have no picture of the report to show.
 *
 * Two libraries, both free for commercial use: Pexels when PEXELS_API_KEY is
 * set, and Openverse (public domain and CC0 only, so no credit is owed) without
 * a key. Only the slide's one to three plain words are ever sent: never the
 * client, the school or the project's title.
 *
 * A word search is often wrong ("white mouse" finds a painting), so a small
 * model looks at each candidate and keeps only real photographs that suit the
 * slide. What it keeps is saved with the deck, so building it again gives the
 * same photographs; the specialist can swap any of them or upload another.
 *
 * Server only.
 */

import crypto from "crypto";
import sharp from "sharp";
import { callClaudeForJson, type ClaudeAttachmentBlock } from "@/lib/anthropic";
import { buildPrivatePath } from "@/lib/files/paths";
import { putPrivateFile, readFileBytes } from "@/lib/files/storage";
import type { DeckPicture } from "./template/build";

export interface PhotoOption {
  id: string;
  /** Where the full photograph is fetched from; null for one the specialist uploaded. */
  url: string | null;
  thumb: string | null;
  /** The photograph's page in its library. */
  page: string | null;
  credit: string;
  alt: string;
  source: "Pexels" | "Openverse" | "Upload";
  /** How well it suits the slide, 3 to 5; only 4 and 5 are used without being asked for. */
  score?: number;
  /** What it looks like (lookOf), so the same photograph from two libraries is used once. */
  look?: string;
  /** Its copy in our private store once it is used. */
  path?: string;
  width?: number;
  height?: number;
}

/** A deck's photographs by the slide's words; "*" is the cover and the closing slide. */
export type DeckPhotos = Record<string, { options: PhotoOption[]; chosen: number[] }>;

export const COVER = "*";
const LOOK = 6;
const KEEP = 5;
/** The cover, the outline and the closing slide each show one; a slide's own words get a second for when it runs on. */
const wanted = (subject: string) => (subject === COVER ? 3 : 2);
const JUDGE_MODEL = "claude-haiku-5-5";
const AGENT = { "User-Agent": "slide-photo-search/1.0" };

export const PHOTO_TEXT = {
  system: [
    "You choose a photograph for a slide of a university defence. You are given its subject and the candidate pictures, numbered in order.",
    "For every picture say in a few words what it shows, then score it for the subject:",
    "5: plainly the subject, colour, bright, sharp. 4: the subject, a little less good. 3: a scene from the same field that would still suit the slide. 1: something else, or poor. 0: refused.",
    "Refuse (0): paintings, drawings, diagrams, maps, scans of documents, museum pieces, pictures with large writing, a logo or a watermark across them, collages, black-and-white or sepia pictures, pictures that are mostly black, anything bloody, sexual, frightening or cruel, and a posed portrait of one person, and anything with a company's name or branding plain to read.",
    "Say whose faces could be recognised: 'none' (no people, backs, hands, masks, or too far away to know anyone), 'working' (adults at work, such as a scientist at a bench or a farmer in a field), or 'other' (any child, and anyone shown as poor, hungry, displaced, sick, hurt, in need, under arrest or simply living their life). A slide may speak of crime, illness or violence, and a real person must never seem to be its victim or its culprit.",
    "Call the record_photos tool once, with every picture.",
  ].join("\n"),
} as const;

const PHOTO_TOOL = {
  type: "object",
  properties: {
    pictures: {
      type: "array",
      items: { type: "object", properties: { number: { type: "integer" }, faces: { type: "string", enum: ["none", "working", "other"], description: "Whose faces could be recognised." }, shows: { type: "string", description: "What it shows, in under ten words." }, score: { type: "integer", description: "0 to 5." } }, required: ["number", "faces", "shows", "score"] },
    },
  },
  required: ["pictures"],
};
const OFFERED = 3;
const GOOD = 4;

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

async function pexels(words: string, key: string): Promise<PhotoOption[]> {
  const q = new URLSearchParams({ query: words, per_page: String(LOOK), size: "medium" });
  const res = await fetch(`https://api.pexels.com/v1/search?${q}`, { headers: { Authorization: key }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Pexels answered ${res.status}`);
  const body = (await res.json()) as { photos?: { id: number; url: string; photographer: string; alt?: string; src: { large2x: string; medium: string } }[] };
  return (body.photos ?? []).map((p) => ({ id: `pexels-${p.id}`, url: p.src.large2x, thumb: p.src.medium, page: p.url, credit: `Photo by ${p.photographer} on Pexels`, alt: text(p.alt) || words, source: "Pexels" as const }));
}

async function openverse(words: string): Promise<PhotoOption[]> {
  const q = new URLSearchParams({ q: words, license: "cc0,pdm", category: "photograph", size: "large", page_size: "16" });
  const res = await fetch(`https://api.openverse.org/v1/images/?${q}`, { headers: AGENT, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Openverse answered ${res.status}`);
  const body = (await res.json()) as { results?: { id: string; title?: string; url: string; thumbnail?: string; foreign_landing_url?: string; creator?: string | null; source?: string; width?: number; height?: number; mature?: boolean }[] };
  return (body.results ?? [])
    .filter((r) => !r.mature && /^https:/.test(r.url) && !/rawpixel\.com\/image_/.test(r.url) /* those carry a watermark */ && (r.width ?? 1600) >= 1200 && (r.width ?? 4) / (r.height ?? 3) < 2.6)
    .slice(0, LOOK)
    .map((r) => ({ id: `openverse-${r.id}`, url: r.url, thumb: r.thumbnail ?? null, page: r.foreign_landing_url ?? null, credit: [r.creator ? `Photo by ${r.creator}` : "Photo", r.source ? `from ${r.source} (public domain)` : "(public domain)"].join(" "), alt: text(r.title) || words, source: "Openverse" as const }));
}

/** Candidates for some words: the whole phrase, then its last word when the phrase finds too little. */
async function search(words: string): Promise<PhotoOption[]> {
  const key = process.env.PEXELS_API_KEY?.trim();
  const ask = async (w: string) => {
    if (key) {
      const found = await pexels(w, key).catch(() => []);
      if (found.length >= 3) return found;
    }
    return openverse(w);
  };
  let found = await ask(words);
  const parts = words.split(" ");
  if (found.length < 3 && parts.length > 1) {
    const more = await ask(parts.slice(-1)[0]).catch(() => []);
    found = [...found, ...more.filter((m) => !found.some((f) => f.id === m.id))].slice(0, LOOK);
  }
  return found;
}

async function bytes(url: string, limit: number): Promise<Buffer> {
  const res = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`A photograph answered ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.byteLength > limit) throw new Error("A photograph is too large");
  return data;
}

/** A photograph as a slide holds it: upright, at most 1920 across, a JPEG. */
async function screenSize(data: Uint8Array): Promise<{ data: Buffer; width: number; height: number }> {
  const out = await sharp(data, { limitInputPixels: 80_000_000 }).rotate().flatten({ background: "#ffffff" }).resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 84 }).toBuffer({ resolveWithObject: true });
  return { data: out.data, width: out.info.width, height: out.info.height };
}

async function save(projectDbId: string, deckNumber: number, data: Uint8Array): Promise<{ path: string; width: number; height: number }> {
  const img = await screenSize(data);
  if (Math.max(img.width, img.height) < 700) throw new Error("This picture is too small for a slide. Use one at least 700 pixels across.");
  const path = buildPrivatePath({ projectDbId, purpose: "source", targetId: `deck-${deckNumber}`, random: crypto.randomBytes(12).toString("hex"), ext: "jpg" });
  await putPrivateFile(path, img.data, "image/jpeg");
  return { path, width: img.width, height: img.height };
}

/**
 * Photographs for every subject, best first. A subject with nothing suitable is left out.
 * `about`: other words to search with for a subject (the cover is "*", so it needs them).
 */
export async function findPhotos(subjects: readonly string[], usage: { projectId: string; step: string }, about: ReadonlyMap<string, readonly string[]>): Promise<DeckPhotos> {
  const out: DeckPhotos = {};
  // A few at a time: the free library asks for a gentle pace.
  for (let i = 0; i < subjects.length; i += 4) {
    const group = subjects.slice(i, i + 4);
    const rows = await Promise.all(
      group.map((s) =>
        judged(about.get(s) ?? [s], usage).catch((e) => {
          console.error("[deck] no photograph for", s, e instanceof Error ? e.message : e);
          return [] as PhotoOption[];
        }),
      ),
    );
    group.forEach((s, k) => {
      if (rows[k].length) out[s] = { options: rows[k], chosen: [] };
    });
  }
  return out;
}

/** What a picture looks like in 64 bits: the same photograph from two libraries gives nearly the same answer. */
export async function lookOf(picture: Uint8Array): Promise<string> {
  const { data } = await sharp(picture).flatten({ background: "#ffffff" }).greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const step = data.length / 72;
  let out = "";
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out += data[(y * 9 + x) * step] > data[(y * 9 + x + 1) * step] ? "1" : "0";
  return out;
}

const samePhoto = (a: PhotoOption, b: PhotoOption): boolean => a.id === b.id || Boolean(a.look && b.look && Array.from(a.look).filter((c, i) => c !== b.look![i]).length <= 8);

/** False for a black-and-white picture: an archive photograph looks out of place, and may be of a person who can be named. */
export async function isColour(picture: Uint8Array): Promise<boolean> {
  const { data } = await sharp(picture).toColourspace("srgb").removeAlpha().resize(48, 48, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  if (data.length < 48 * 48 * 3) return false;
  let spread = 0;
  for (let i = 0; i < data.length; i += 3) spread += Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
  return spread / (data.length / 3) >= 8;
}

/** A stranger whose face can be known is never set beside a slide's words, unless they are plainly an adult at work. */
export const mayShow = (faces: unknown): boolean => faces === "none" || faces === "working";

async function judged(asked: readonly string[], usage: { projectId: string; step: string }): Promise<PhotoOption[]> {
  // The cover may be given several ways of saying it; the best of all of them is wanted.
  const lists = await Promise.all(
    asked.slice(0, 3).map((w) =>
      search(w).catch((e) => {
        console.error("[deck] photo search failed", w, e instanceof Error ? e.message : e);
        return [] as PhotoOption[];
      }),
    ),
  );
  const found = lists.flat().filter((o, k, every) => every.findIndex((x) => x.id === o.id) === k);
  const seen = await Promise.all(
    found.map(async (o) => {
      try {
        const small = await sharp(await bytes(o.thumb ?? o.url!, 12_000_000)).resize({ width: 420, height: 420, fit: "inside" }).flatten({ background: "#ffffff" }).jpeg({ quality: 70 }).toBuffer();
        return (await isColour(small)) ? small : null;
      } catch {
        return null;
      }
    }),
  );
  const options = found.filter((_, k) => seen[k]);
  const pictures = seen.filter((b): b is Buffer => Boolean(b));
  if (!options.length) return [];
  const from = (k: number) => lists.findIndex((l) => l.some((o) => o.id === options[k].id));
  const reply = await callClaudeForJson<{ pictures?: { number?: unknown; faces?: unknown; shows?: unknown; score?: unknown }[] }>({
    system: PHOTO_TEXT.system,
    user: `Subject: "${asked.join('" or "')}". The ${pictures.length} pictures above are numbered 1 to ${pictures.length} in order.`,
    attachments: pictures.map((p): ClaudeAttachmentBlock => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: p.toString("base64") } })),
    toolName: "record_photos",
    toolDescription: "Record what each picture shows and how well it suits the subject.",
    inputSchema: PHOTO_TOOL,
    model: JUDGE_MODEL,
    maxTokens: 2500,
    timeoutMs: 60_000,
    usage: { projectId: usage.projectId, subsystem: "presentation", step: usage.step },
  });
  const looks = await Promise.all(pictures.map(lookOf));
  return (Array.isArray(reply.pictures) ? reply.pictures : [])
    .filter((r) => mayShow(r.faces))
    .map((r) => ({ k: Number(r.number) - 1, score: Number(r.score), shows: text(r.shows) }))
    .filter((r, j, all) => Number.isInteger(r.k) && r.k >= 0 && r.k < options.length && r.score >= OFFERED && all.findIndex((x) => x.k === r.k) === j)
    // The best of each way of asking first, so a cover, an outline and a closing slide do not show three of one thing.
    .map((r, _, all) => ({ ...r, turn: all.filter((x) => from(x.k) === from(r.k) && (x.score > r.score || (x.score === r.score && x.k < r.k))).length }))
    .sort((a, b) => Number(b.score >= GOOD) - Number(a.score >= GOOD) || a.turn - b.turn || b.score - a.score || a.k - b.k)
    .slice(0, asked.length > 1 ? KEEP + 7 : KEEP)
    .map((r) => ({ ...options[r.k], alt: r.shows || options[r.k].alt, score: r.score, look: looks[r.k] }));
}

/**
 * Who gets which photograph, each one once. The cover, outline and closing slide choose first, then
 * every subject takes the best of its own that is left. One left with nothing takes a scene the
 * cover had to spare: never another slide's subject, since a mushroom beside the validation method
 * says nothing. A second photograph per subject is given last, so it never costs a slide its first.
 */
export function shareOut(photos: DeckPhotos, words: readonly string[]): DeckPhotos {
  const good = (o: PhotoOption) => (o.score ?? GOOD) >= GOOD;
  const used: PhotoOption[] = [];
  const given = new Map<string, PhotoOption[]>();
  const take = (subject: string, from: readonly PhotoOption[]): boolean => {
    const o = from.find((x) => good(x) && !used.some((u) => samePhoto(u, x)));
    if (!o) return false;
    used.push(o);
    given.set(subject, [...(given.get(subject) ?? []), o]);
    return true;
  };
  const cover = photos[COVER]?.options ?? [];
  for (let i = 0; i < wanted(COVER); i++) take(COVER, cover);
  for (const w of words) if (!take(w, photos[w]?.options ?? [])) take(w, cover);
  // A cover whose own searches found too little borrows a second scene of the field.
  for (const w of words) if ((given.get(COVER)?.length ?? 0) < wanted(COVER)) take(COVER, photos[w]?.options ?? []);
  for (const w of words) if (given.get(w)?.length === 1) take(w, photos[w]?.options ?? []);
  const out: DeckPhotos = {};
  for (const [subject, first] of given) {
    const rest = (photos[subject]?.options ?? []).filter((o) => !first.some((f) => samePhoto(f, o)));
    out[subject] = { options: [...first, ...rest].slice(0, subject === COVER ? KEEP + 3 : KEEP), chosen: first.map((_, i) => i) };
  }
  return out;
}

/** Saves the photographs shared out with the deck. One that cannot be fetched gives way to the next unused one. */
export async function settlePhotos(photos: DeckPhotos, projectDbId: string, deckNumber: number): Promise<DeckPhotos> {
  const used = Object.values(photos).flatMap((r) => r.chosen.map((c) => r.options[c]));
  const out: DeckPhotos = {};
  for (const [subject, row] of Object.entries(photos)) {
    const options = row.options.map((o) => ({ ...o }));
    const chosen: number[] = [];
    const queue = [...row.chosen, ...options.map((_, i) => i).filter((i) => !row.chosen.includes(i) && !used.some((u) => samePhoto(u, options[i])) && (options[i].score ?? GOOD) >= GOOD)];
    for (const i of queue) {
      if (chosen.length >= row.chosen.length) break;
      try {
        Object.assign(options[i], await save(projectDbId, deckNumber, await bytes(options[i].url!, 40_000_000)));
        used.push(options[i]);
        chosen.push(i);
      } catch (e) {
        console.error("[deck] a photograph could not be saved", e instanceof Error ? e.message : e);
      }
    }
    if (chosen.length) out[subject] = { options, chosen };
  }
  return out;
}

/** Another of the photographs found for a subject, in place of the one shown. */
export async function pickPhoto(photos: DeckPhotos, subject: string, slot: number, option: number, projectDbId: string, deckNumber: number): Promise<DeckPhotos> {
  const row = photos[subject];
  const o = row?.options[option];
  if (!row || !o || slot < 0 || slot >= row.chosen.length) throw new Error("That photograph is no longer offered.");
  const options = row.options.map((x) => ({ ...x }));
  if (!o.path) Object.assign(options[option], await save(projectDbId, deckNumber, await bytes(o.url!, 40_000_000)));
  return { ...photos, [subject]: { options, chosen: row.chosen.map((c, i) => (i === slot ? option : c)) } };
}

/** The specialist's own photograph for a subject. */
export async function addPhoto(photos: DeckPhotos, subject: string, slot: number, data: Uint8Array, projectDbId: string, deckNumber: number): Promise<DeckPhotos> {
  const row = photos[subject];
  if (!row || slot < 0 || slot >= row.chosen.length) throw new Error("That slide has no photograph to replace.");
  const saved = await save(projectDbId, deckNumber, data);
  const options: PhotoOption[] = [...row.options, { id: `upload-${crypto.randomBytes(6).toString("hex")}`, url: null, thumb: null, page: null, credit: "Uploaded", alt: subject === COVER ? "" : subject, source: "Upload", ...saved }];
  return { ...photos, [subject]: { options, chosen: row.chosen.map((c, i) => (i === slot ? options.length - 1 : c)) } };
}

/** The photographs themselves, for the builder. One that cannot be read is left out, and the slide takes a layout without one. */
export async function loadPhotos(photos: DeckPhotos | null): Promise<Map<string, DeckPicture[]>> {
  const out = new Map<string, DeckPicture[]>();
  for (const [subject, row] of Object.entries(photos ?? {})) {
    const pics = await Promise.all(
      row.chosen.map(async (c): Promise<DeckPicture | null> => {
        const o = row.options[c];
        const data = o?.path ? await readFileBytes(o.path, 20_000_000).catch(() => null) : null;
        return data ? { data, mime: "image/jpeg", width: o.width ?? 1600, height: o.height ?? 1000, alt: [o.alt, o.source === "Upload" ? "" : o.credit].filter(Boolean).join(". ") } : null;
      }),
    );
    const read = pics.filter((p): p is DeckPicture => p !== null);
    if (read.length) out.set(subject, read);
  }
  return out;
}

/** One photograph for the tab: our copy when it is in use, else a small one from its library. */
export async function photoPreview(photos: DeckPhotos | null, subject: string, option: number): Promise<Buffer | null> {
  const o = photos?.[subject]?.options[option];
  if (!o) return null;
  const data = o.path ? await readFileBytes(o.path, 20_000_000) : o.thumb || o.url ? await bytes(o.thumb ?? o.url!, 12_000_000) : null;
  return data ? sharp(data).resize({ width: 480, height: 320, fit: "cover" }).jpeg({ quality: 74 }).toBuffer() : null;
}

/** Every stored photograph of a deck, for deleting with its project. */
export function photoPaths(photos: unknown): string[] {
  const rows = photos && typeof photos === "object" ? Object.values(photos as DeckPhotos) : [];
  return rows.flatMap((r) => (r?.options ?? []).map((o) => o.path).filter((p): p is string => Boolean(p)));
}
