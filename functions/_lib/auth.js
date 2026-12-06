/**
 * Web Crypto HS256 JWT + Google OAuth 2.0 ID Token verification
 * 100% native to Cloudflare Workers / Pages Functions (zero Node polyfills).
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64UrlEncode(bytes) {
  let binary = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getHmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret || "dev-insecure-jwt-secret-change-me"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signJwt(payload, secret, expiresInSeconds = 60 * 60 * 12) {
  const header = { alg: "HS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expiresInSeconds };

  const encodedHeader = base64UrlEncode(encoder.encode(JSON.stringify(header)));
  const encodedBody = base64UrlEncode(encoder.encode(JSON.stringify(body)));
  const signingInput = `${encodedHeader}.${encodedBody}`;

  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput));
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function verifyJwt(token, secret) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedBody, encodedSig] = parts;
  const signingInput = `${encodedHeader}.${encodedBody}`;

  try {
    const key = await getHmacKey(secret);
    const sigBytes = base64UrlDecode(encodedSig);
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(signingInput));
    if (!valid) return null;

    const payload = JSON.parse(decoder.decode(base64UrlDecode(encodedBody)));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export async function verifyGoogleIdToken(idToken, expectedClientId) {
  if (!idToken) throw new Error("Missing Google ID token");

  const res = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
  );
  if (!res.ok) {
    throw new Error("Invalid or expired Google ID token");
  }

  const info = await res.json();
  if (expectedClientId && info.aud !== expectedClientId) {
    throw new Error("Google token audience mismatch");
  }
  if (!info.email || info.email_verified === "false") {
    throw new Error("Google account email is not verified");
  }

  return {
    email: info.email.trim().toLowerCase(),
    name: (info.name || info.email.split("@")[0]).trim(),
    picture: info.picture || "",
  };
}
