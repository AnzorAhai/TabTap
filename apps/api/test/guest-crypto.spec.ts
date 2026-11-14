import { describe, expect, it } from "vitest";
import { decryptJson, deriveGuestDataKey, encryptJson } from "../src/guests/guest-crypto";

const key = deriveGuestDataKey("a secret that is long enough for the test");
const details = { firstName: "Ana", documentNumber: "12345678" };

describe("guest data encryption", () => {
  it("reads back what it wrote", () => {
    expect(decryptJson(key, encryptJson(key, details))).toEqual(details);
  });

  it("writes the same details differently every time", () => {
    expect(encryptJson(key, details).equals(encryptJson(key, details))).toBe(false);
  });

  it("refuses data written with another secret", () => {
    const other = deriveGuestDataKey("another secret, also long enough to use");
    expect(() => decryptJson(other, encryptJson(key, details))).toThrow();
  });

  it("refuses data that was altered", () => {
    const stored = encryptJson(key, details);
    stored[stored.length - 1] ^= 1;
    expect(() => decryptJson(key, stored)).toThrow();
  });

  it("refuses data in a format it doesn't know", () => {
    expect(() => decryptJson(key, Buffer.from("plain text"))).toThrow(/unknown format/);
    const stored = encryptJson(key, details);
    stored[0] = 9;
    expect(() => decryptJson(key, stored)).toThrow(/unknown format/);
  });
});
