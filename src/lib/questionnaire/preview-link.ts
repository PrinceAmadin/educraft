/**
 * The preview link of an online questionnaire (11 Dec 2026, founder): staff,
 * the student and their supervisor try the form exactly as respondents will
 * see it, before it opens, and nothing they answer is saved.
 *
 * The link names the questionnaire and the version it shows and carries a
 * signature, so it needs no table and cannot be guessed or turned into
 * another project's form. Pure (the secret is passed in); check:questionnaire.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const PURPOSE = "questionnaire-preview:v1";
const TOKEN = /^([A-Za-z0-9_-]{8,80})\.(\d{1,4})\.([A-Za-z0-9_-]{22})$/;

function mac(secret: string, payload: string): string {
  return createHmac("sha256", `${secret}:${PURPOSE}`).update(payload).digest("base64url").slice(0, 22);
}

export function signPreview(secret: string, questionnaireId: string, version: number): string {
  const payload = `${Buffer.from(questionnaireId, "utf8").toString("base64url")}.${version}`;
  return `${payload}.${mac(secret, payload)}`;
}

export function readPreview(secret: string, token: string): { questionnaireId: string; version: number } | null {
  const m = TOKEN.exec(token);
  if (!m) return null;
  const want = Buffer.from(mac(secret, `${m[1]}.${m[2]}`));
  const got = Buffer.from(m[3]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const version = Number(m[2]);
  if (!Number.isInteger(version) || version < 1) return null;
  return { questionnaireId: Buffer.from(m[1], "base64url").toString("utf8"), version };
}

/** The server's signing secret (the session secret, with its own purpose string). */
export function previewSecret(): string | null {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || null;
}
