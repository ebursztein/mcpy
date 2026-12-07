/**
 * Apple's client secret is a JWT signed with the Sign in with Apple key, not a
 * stored value. It is signed here, so it never expires on anyone.
 */

const APPLE_ISSUER = "https://appleid.apple.com";
/** Apple allows six months; a day is plenty, as the secret is signed again long before (auth.ts). */
export const APPLE_SECRET_TTL_SECONDS = 86_400;

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

/** The .p8 file's text to its key. Secrets pasted on one line keep "\n" as two characters. */
function pkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/\\n/g, "\n").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

export interface AppleKey {
  servicesId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
}

export async function appleClientSecret(key: AppleKey, now = Date.now()): Promise<string> {
  const signer = await crypto.subtle.importKey("pkcs8", pkcs8(key.privateKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const issuedAt = Math.floor(now / 1_000);
  const signed = `${encode({ alg: "ES256", kid: key.keyId })}.${encode({ iss: key.teamId, iat: issuedAt, exp: issuedAt + APPLE_SECRET_TTL_SECONDS, aud: APPLE_ISSUER, sub: key.servicesId })}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signer, new TextEncoder().encode(signed));
  return `${signed}.${base64url(new Uint8Array(signature))}`;
}
