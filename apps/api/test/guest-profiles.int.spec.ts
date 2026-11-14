import type { GuestProfile } from "@tabtap/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GuestProfilesRepository } from "../src/data/guest-profiles.repository";
import type { TenantPool } from "../src/database/tenant-scope";
import { createTestApp, DEMO_TENANT_ID, type TestApp } from "./support/test-app";

const ANA: GuestProfile = {
  firstName: "Ana",
  lastName: "Pérez",
  documentType: "V",
  documentNumber: "12345678",
  phone: "0414-1234567",
  bank: "Banesco",
};

describe("guest profiles", () => {
  let t: TestApp;
  beforeEach(async () => (t = await createTestApp()));
  afterEach(() => t.close());

  const me = (token?: string) => {
    const req = t.http().get("/guest/me");
    return token ? req.set("Authorization", `Bearer ${token}`) : req;
  };
  const save = (body: object, token?: string) => {
    const req = t.http().put("/guest/profile");
    return (token ? req.set("Authorization", `Bearer ${token}`) : req).send(body);
  };
  /** Saves a new profile and returns this "browser's" token. */
  const register = async (profile: GuestProfile = ANA): Promise<string> => {
    const res = await save({ ...profile, consent: true }).expect(200);
    return res.body.token as string;
  };

  it("tells a browser it has never seen that it has no profile", async () => {
    const res = await me().expect(200);
    expect(res.body).toEqual({ enabled: true, profile: null });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("saves a profile only with the guest's consent and hands the browser a token", async () => {
    await save(ANA).expect(400);
    await save({ ...ANA, consent: false }).expect(400);
    expect((await t.db.query("SELECT 1 FROM guest_profiles")).rowCount).toBe(0);

    const res = await save({ ...ANA, consent: true }).expect(200);
    expect(res.body.profile).toEqual(ANA);
    expect(res.body.token).toMatch(/^[\w-]{43}$/);

    const cookie = ([] as string[]).concat(res.headers["set-cookie"] ?? []).join("; ");
    expect(cookie).toContain(`tabtap_guest=${res.body.token}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/guest/i);
  });

  it("recognizes the browser by its token, or by the cookie alone", async () => {
    const token = await register();

    expect((await me(token).expect(200)).body).toEqual({ enabled: true, profile: ANA });
    const byCookie = await t.http().get("/guest/me").set("Cookie", `other=1; tabtap_guest=${token}`).expect(200);
    expect(byCookie.body.profile).toEqual(ANA);
    // The cookie is renewed on every visit, so it doesn't run out for a regular guest.
    expect(([] as string[]).concat(byCookie.headers["set-cookie"] ?? []).join()).toContain(`tabtap_guest=${token}`);
  });

  it("falls back to the cookie when the stored token is stale", async () => {
    const token = await register();
    const res = await t
      .http()
      .get("/guest/me")
      .set("Authorization", `Bearer ${"x".repeat(43)}`)
      .set("Cookie", `tabtap_guest=${token}`)
      .expect(200);
    expect(res.body.profile).toEqual(ANA);
  });

  it("treats an unknown or malformed token as a new browser", async () => {
    await register();
    expect((await me("y".repeat(43)).expect(200)).body.profile).toBeNull();
    expect((await me("not a token!").expect(200)).body.profile).toBeNull();
    // Without a profile of its own it can't change anyone else's: it needs consent to make one.
    await save({ ...ANA, firstName: "Eve" }, "y".repeat(43)).expect(400);
  });

  it("updates the profile in place, with no new token and no second consent", async () => {
    const token = await register();
    const changed = { ...ANA, phone: "0424-7654321", bank: "Mercantil" };

    const res = await save(changed, token).expect(200);
    expect(res.body).toEqual({ profile: changed });
    expect((await me(token)).body.profile).toEqual(changed);
    expect((await t.db.query("SELECT 1 FROM guest_profiles")).rowCount).toBe(1);
  });

  it("tidies up what the guest typed", async () => {
    const res = await save({
      firstName: "  Ana   María ",
      lastName: " Pérez ",
      documentType: "E",
      documentNumber: " ab123456 ",
      phone: " 0414 1234567 ",
      bank: "   ",
      consent: true,
    }).expect(200);
    expect(res.body.profile).toEqual({
      firstName: "Ana María",
      lastName: "Pérez",
      documentType: "E",
      documentNumber: "AB123456",
      phone: "0414 1234567",
    });
  });

  it("rejects details that can't be right", async () => {
    const bad = (change: object) => save({ ...ANA, consent: true, ...change }).expect(400);
    await bad({ firstName: "" });
    await bad({ lastName: "x".repeat(51) });
    await bad({ documentType: "X" });
    await bad({ documentNumber: "12" });
    await bad({ documentNumber: "1234-5678" });
    await bad({ phone: "call me" });
    await bad({ bank: "x".repeat(61) });
    await bad({ isAdmin: true });
  });

  it("stores the details encrypted", async () => {
    await register();
    const { rows } = await t.db.query("SELECT data FROM guest_profiles");
    const stored = (rows[0].data as Buffer).toString("latin1");
    for (const secret of ["Ana", "12345678", "0414", "Banesco"]) expect(stored).not.toContain(secret);
    // Only a hash of the token is kept, as with staff sessions.
    const devices = await t.db.query("SELECT token_hash FROM guest_devices");
    expect((devices.rows[0].token_hash as Buffer).length).toBe(32);
  });

  it("deletes the profile for good", async () => {
    const token = await register();

    const res = await t.http().delete("/guest/profile").set("Authorization", `Bearer ${token}`).expect(204);
    expect(([] as string[]).concat(res.headers["set-cookie"] ?? []).join()).toMatch(/tabtap_guest=;/);
    expect((await me(token)).body.profile).toBeNull();
    expect((await t.db.query("SELECT 1 FROM guest_profiles")).rowCount).toBe(0);
    expect((await t.db.query("SELECT 1 FROM guest_devices")).rowCount).toBe(0);
    // Nothing left to delete is not an error.
    await t.http().delete("/guest/profile").set("Authorization", `Bearer ${token}`).expect(204);
  });

  it("keeps one guest's profile apart from another's", async () => {
    const ana = await register();
    const luis = await register({ ...ANA, firstName: "Luis", documentNumber: "87654321" });

    await t.http().delete("/guest/profile").set("Authorization", `Bearer ${ana}`).expect(204);
    expect((await me(luis)).body.profile).toMatchObject({ firstName: "Luis", documentNumber: "87654321" });
  });

  it("lets a guest save again when the stored details can no longer be read", async () => {
    const token = await register();
    // What a changed GUEST_DATA_KEY looks like: the row is there, but doesn't decrypt.
    await t.db.query("UPDATE guest_profiles SET data = decode(repeat('01', 40), 'hex')");

    expect((await me(token).expect(200)).body).toEqual({ enabled: true, profile: null });
    await save(ANA, token).expect(200);
    expect((await me(token)).body.profile).toEqual(ANA);
  });

  it("is out of reach of a restaurant-scoped database connection", async () => {
    await register();
    const pool = t.db as TenantPool;
    for (const table of ["guest_profiles", "guest_devices"]) {
      await expect(pool.runAsTenant(DEMO_TENANT_ID, () => pool.query(`SELECT 1 FROM ${table}`))).rejects.toThrow(
        /permission denied/,
      );
    }
  });

  it("forgets browsers that stayed away for two years, and the profiles left behind", async () => {
    const gone = await register();
    const active = await register({ ...ANA, firstName: "Luis" });
    await t.db.query(
      `UPDATE guest_devices SET last_used_at = now() - interval '25 months'
       WHERE profile_id = (SELECT id FROM guest_profiles ORDER BY created_at LIMIT 1)`,
    );

    expect(await t.app.get(GuestProfilesRepository).deleteAbandoned()).toBe(1);
    expect((await me(gone)).body.profile).toBeNull();
    expect((await me(active)).body.profile).toMatchObject({ firstName: "Luis" });
  });

  it("lets the guest app send the cookie from its own origin only", async () => {
    const allowed = await me().set("Origin", "https://guest.example.com");
    expect(allowed.headers["access-control-allow-origin"]).toBe("https://guest.example.com");
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

    const other = await me().set("Origin", "https://evil.example.com");
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("guest profiles without an encryption secret", () => {
  let t: TestApp;
  beforeEach(async () => {
    // Production has no built-in secret, so leaving GUEST_DATA_KEY out switches profiles off.
    t = await createTestApp({ NODE_ENV: "production", ADMIN_APP_URL: "https://admin.example.com" });
  });
  afterEach(() => t.close());

  it("says so, and stores nothing", async () => {
    expect((await t.http().get("/guest/me").expect(200)).body).toEqual({ enabled: false, profile: null });
    await t
      .http()
      .put("/guest/profile")
      .send({ ...ANA, consent: true })
      .expect(404);
    await t.http().delete("/guest/profile").expect(404);
    expect((await t.db.query("SELECT 1 FROM guest_profiles")).rowCount).toBe(0);
  });
});
