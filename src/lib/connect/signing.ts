import { SignJWT, calculateJwkThumbprint, exportJWK, importPKCS8, type JWK } from "jose";

/**
 * EduCraft Connect 0.2 (19 Dec 2026): HQ is its own sign-in source for Supabase Realtime.
 *
 * HQ holds an ES256 key pair. The private key lives only in CONNECT_SIGNING_KEY (base64 of a PKCS#8 PEM, made by
 * `npm run connect:keygen`); the public half is published at /.well-known/jwks.json, and Supabase (Authentication >
 * Third-Party Auth > Custom OIDC, issuer below) trusts passes signed with it. No Supabase secret is copied anywhere.
 */

export const PASS_TTL_SECONDS = 60 * 60;
const ALG = "ES256";

export class SigningNotConfigured extends Error {}

export function connectIssuer(): string {
  return (process.env.CONNECT_ISSUER || "https://educraft-hq.com").replace(/\/+$/, "");
}

type Keys = { privateKey: CryptoKey; publicJwk: JWK & { kid: string } };
let cached: Promise<Keys> | null = null;

async function loadKeys(): Promise<Keys> {
  const raw = process.env.CONNECT_SIGNING_KEY?.trim();
  if (!raw) throw new SigningNotConfigured("CONNECT_SIGNING_KEY is not set");
  const pem = raw.includes("BEGIN") ? raw.replace(/\\n/g, "\n") : Buffer.from(raw, "base64").toString("utf8");
  const privateKey = await importPKCS8(pem, ALG, { extractable: true });
  const jwk = await exportJWK(privateKey);
  // The public half only: never the private scalar "d".
  const pub: JWK = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
  const kid = await calculateJwkThumbprint(pub);
  return { privateKey, publicJwk: { ...pub, kid, alg: ALG, use: "sig" } };
}

function keys(): Promise<Keys> {
  if (!cached) cached = loadKeys().catch((error) => ((cached = null), Promise.reject(error)));
  return cached;
}

export async function publicJwks(): Promise<{ keys: JWK[] }> {
  return { keys: [(await keys()).publicJwk] };
}

export function openIdConfiguration() {
  const issuer = connectIssuer();
  return {
    issuer,
    jwks_uri: `${issuer}/.well-known/jwks.json`,
    response_types_supported: ["id_token"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: [ALG],
    claims_supported: ["sub", "role", "iss", "aud", "exp", "iat"],
  };
}

/** A short-lived pass for one signed-in person: Supabase reads `sub` (their HQ user id) and `role` (always "authenticated"). */
export async function signRealtimePass(userId: string, now = Date.now()): Promise<{ token: string; expiresAt: number }> {
  const { privateKey, publicJwk } = await keys();
  const iat = Math.floor(now / 1000);
  const exp = iat + PASS_TTL_SECONDS;
  const token = await new SignJWT({ role: "authenticated" })
    .setProtectedHeader({ alg: ALG, kid: publicJwk.kid, typ: "JWT" })
    .setIssuer(connectIssuer())
    .setSubject(userId)
    .setAudience("authenticated")
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(privateKey);
  return { token, expiresAt: exp * 1000 };
}
