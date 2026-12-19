/**
 * Makes HQ's Connect signing key (EduCraft Connect 0.2) and writes it, without printing it, into .env.local and
 * deploy-secrets/hostinger-production.env as CONNECT_SIGNING_KEY. Refuses to replace an existing key unless --rotate
 * (rotating makes every open pass invalid within the hour and Supabase picks up the new public key within ~30 minutes).
 *
 *   npm run connect:keygen                   create the key where it is missing
 *   npm run connect:keygen -- --rotate       replace it
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { exportPKCS8, generateKeyPair, exportJWK, calculateJwkThumbprint, importPKCS8, importJWK } from "jose";

const rotate = process.argv.includes("--rotate");
const files = [".env.local", "../../../deploy-secrets/hostinger-production.env"];

(async () => {
  // One key for both files: reuse a key one of them already holds (unless rotating), else make a new one.
  const existing = rotate
    ? undefined
    : files.filter(existsSync).map((f) => /^CONNECT_SIGNING_KEY=(.+)$/m.exec(readFileSync(f, "utf8"))?.[1]?.trim()).find(Boolean);
  let value: string;
  let publicKey: CryptoKey;
  if (existing) {
    value = existing;
    const priv = await importPKCS8(Buffer.from(existing, "base64").toString("utf8"), "ES256", { extractable: true });
    const j = await exportJWK(priv);
    publicKey = await importJWK({ kty: j.kty, crv: j.crv, x: j.x, y: j.y }, "ES256") as CryptoKey;
  } else {
    const pair = await generateKeyPair("ES256", { extractable: true });
    value = Buffer.from(await exportPKCS8(pair.privateKey), "utf8").toString("base64");
    publicKey = pair.publicKey;
  }
  const jwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
  for (const file of files) {
    if (!existsSync(file)) {
      console.log(`${file}: not found, skipped`);
      continue;
    }
    const text = readFileSync(file, "utf8");
    const has = /^CONNECT_SIGNING_KEY=.+$/m.test(text);
    if (has && !rotate) {
      console.log(`${file}: already has a key, kept (pass --rotate to replace it)`);
      continue;
    }
    const nl = text.includes("\r\n") ? "\r\n" : "\n";
    const line = `CONNECT_SIGNING_KEY=${value}`;
    const next = has ? text.replace(/^CONNECT_SIGNING_KEY=.*$/m, line) : `${text.replace(/\s*$/, "")}${nl}${line}${nl}`;
    writeFileSync(file, next);
    console.log(`${file}: key ${has ? "replaced" : "added"}`);
  }
  console.log(`Key id (public, safe to share): ${kid}. Both files must hold the same key; run once and copy nothing by hand.`);
})();
