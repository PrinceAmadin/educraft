/** EduCraft Connect: the pure rules, starting with the Realtime pass (0.2-0.3). No database, no network. */
import { createLocalJWKSet, decodeProtectedHeader, exportPKCS8, generateKeyPair, jwtVerify } from "jose";

let passed = 0;
const failed: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else failed.push(`${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
}

(async () => {
  // A throwaway key, never the real one.
  const pair = await generateKeyPair("ES256", { extractable: true });
  process.env.CONNECT_SIGNING_KEY = Buffer.from(await exportPKCS8(pair.privateKey)).toString("base64");
  process.env.CONNECT_ISSUER = "https://educraft-hq.com/";
  const { signRealtimePass, publicJwks, openIdConfiguration, PASS_TTL_SECONDS } = await import("../src/lib/connect/signing");

  const jwks = await publicJwks();
  const key = jwks.keys[0] as Record<string, unknown>;
  check("one public key is published", jwks.keys.length === 1);
  check("the published key holds no private part", !("d" in key) && key.kty === "EC" && key.crv === "P-256");
  check("the published key has an id and says it signs", typeof key.kid === "string" && (key.kid as string).length > 20 && key.use === "sig" && key.alg === "ES256");

  const conf = openIdConfiguration();
  check("issuer has no trailing slash", conf.issuer === "https://educraft-hq.com");
  check("discovery points at the key", conf.jwks_uri === "https://educraft-hq.com/.well-known/jwks.json");
  check("discovery says ES256 (Supabase refuses HS256)", JSON.stringify(conf.id_token_signing_alg_values_supported) === '["ES256"]');

  const now = Date.UTC(2026, 11, 19, 9, 0);
  const { token, expiresAt } = await signRealtimePass("user_abc", now);
  const header = decodeProtectedHeader(token);
  check("the pass carries the key id (Supabase needs kid)", header.kid === key.kid && header.alg === "ES256");
  const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), { issuer: conf.issuer, audience: "authenticated", currentDate: new Date(now + 1000) });
  check("the pass names the person and nothing else", payload.sub === "user_abc" && payload.role === "authenticated" && Object.keys(payload).sort().join(",") === "aud,exp,iat,iss,role,sub", Object.keys(payload));
  check("the pass lasts an hour", payload.exp! - payload.iat! === PASS_TTL_SECONDS && expiresAt === (Math.floor(now / 1000) + PASS_TTL_SECONDS) * 1000);
  let expired = false;
  try {
    await jwtVerify(token, createLocalJWKSet(jwks), { currentDate: new Date(now + (PASS_TTL_SECONDS + 5) * 1000) });
  } catch {
    expired = true;
  }
  check("an hour later the pass is refused", expired);
  const other = await generateKeyPair("ES256");
  let forged = false;
  try {
    const { SignJWT } = await import("jose");
    const fake = await new SignJWT({ role: "authenticated" }).setProtectedHeader({ alg: "ES256", kid: key.kid as string }).setSubject("user_abc").setIssuer(conf.issuer).setExpirationTime("1h").sign(other.privateKey);
    await jwtVerify(fake, createLocalJWKSet(jwks));
  } catch {
    forged = true;
  }
  check("a pass signed with another key is refused", forged);

  if (failed.length) {
    console.error(`check:connect — ${failed.length} failed, ${passed} passed`);
    for (const f of failed) console.error(`  FAIL ${f}`);
    process.exit(1);
  }
  console.log(`check:connect — all ${passed} checks passed`);
})();
