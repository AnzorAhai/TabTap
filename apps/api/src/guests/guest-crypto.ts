import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Guest profiles at rest: AES-256-GCM. Stored as version (1 byte) | IV (12) | tag (16) | ciphertext,
// so the scheme can change later without guessing what a row was written with.
const VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const HEADER_LENGTH = 1 + IV_LENGTH + TAG_LENGTH;

/** Any long random string works as the secret; the cipher key is derived from it. */
export function deriveGuestDataKey(secret: string): Buffer {
  return createHash("sha256").update(`tabtap.guest-profiles.v${VERSION}:${secret}`).digest();
}

export function encryptJson(key: Buffer, value: unknown): Buffer {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ciphertext]);
}

/** Throws if the data was written with another key or has been altered. */
export function decryptJson<T>(key: Buffer, stored: Buffer): T {
  if (stored.length <= HEADER_LENGTH || stored[0] !== VERSION) {
    throw new Error("Unreadable guest data: unknown format");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, stored.subarray(1, 1 + IV_LENGTH));
  decipher.setAuthTag(stored.subarray(1 + IV_LENGTH, HEADER_LENGTH));
  const plain = Buffer.concat([decipher.update(stored.subarray(HEADER_LENGTH)), decipher.final()]);
  return JSON.parse(plain.toString("utf8")) as T;
}
