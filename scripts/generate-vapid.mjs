#!/usr/bin/env node
/**
 * Generates P-256 VAPID keypair (base64url) using built-in Node.js Web Crypto.
 * Usage: npm run vapid:gen
 */
import { webcrypto } from "node:crypto";

function toBase64Url(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

const keyPair = await webcrypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"]
);

const publicRaw = await webcrypto.subtle.exportKey("raw", keyPair.publicKey);
const privateJwk = await webcrypto.subtle.exportKey("jwk", keyPair.privateKey);

console.log("\nAdd these keys to Cloudflare Pages -> Settings -> Environment Variables:\n");
console.log(`VAPID_PUBLIC_KEY="${toBase64Url(publicRaw)}"`);
console.log(`VAPID_PRIVATE_KEY="${privateJwk.d}"`);
console.log(`VAPID_SUBJECT="mailto:admin@nexusclub.edu"\n`);
