const encoder = new TextEncoder();
const HMAC = { name: "HMAC", hash: "SHA-256" };

const importKey = (secret: string) =>
  crypto.subtle.importKey("raw", encoder.encode(secret), HMAC, false, ["sign", "verify"]);

/**
 * The private code of an appointment. It is computed from the id with a secret, so there is nothing
 * to store, and a repeated request can be given the same code again.
 */
export async function codeFor(id: string, secret: string): Promise<string> {
  const signature = await crypto.subtle.sign(HMAC, await importKey(secret), encoder.encode(id));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function isCode(code: string, id: string, secret: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(code)) return false;
  const signature = Uint8Array.from(code.match(/../g)!, (byte) => parseInt(byte, 16));
  // verify() compares in constant time, so the answer's delay reveals nothing about the code.
  return crypto.subtle.verify(HMAC, await importKey(secret), signature, encoder.encode(id));
}
