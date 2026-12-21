import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import type { Database } from "@reroof/db";
import { createPasswordSetupLink, readSession, signInWithPassword, usePasswordSetupLink } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a } = await twoTenants(db));
});

afterAll(async () => drop());

const tokenOf = (url: string) => url.split("/setup/")[1] ?? "";

describe("password setup links", () => {
  it("let the owner choose a password once, then sign in", async () => {
    const { url } = await createPasswordSetupLink(db, { userId: a.ownerId, baseUrl: "https://app.example/" });
    expect(url).toMatch(/^https:\/\/app\.example\/setup\/[A-Za-z0-9_-]{43}$/);

    expect(await usePasswordSetupLink(db, { token: tokenOf(url), password: "short" })).toMatchObject({
      ok: false,
      reason: "weak",
    });
    expect(await usePasswordSetupLink(db, { token: tokenOf(url), password: "my own good password" })).toEqual({
      ok: true,
      userId: a.ownerId,
    });
    expect(await usePasswordSetupLink(db, { token: tokenOf(url), password: "another password!" })).toMatchObject({
      ok: false,
      reason: "expired",
    });

    const result = await signInWithPassword(db, { email: "owner@acme.example", password: "my own good password" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(await readSession(db, result.token)).toMatchObject({ role: "owner", tenantId: a.tenantId });
  });

  it("expire after 24 hours, and a new link cancels the old one", async () => {
    const now = new Date();
    const old = await createPasswordSetupLink(db, { userId: a.ownerId, baseUrl: "https://app.example", now });
    const late = new Date(now.getTime() + 25 * 3_600_000);
    expect(
      await usePasswordSetupLink(db, { token: tokenOf(old.url), password: "late password here", now: late }),
    ).toMatchObject({
      ok: false,
      reason: "expired",
    });

    const first = await createPasswordSetupLink(db, { userId: a.ownerId, baseUrl: "https://app.example" });
    await createPasswordSetupLink(db, { userId: a.ownerId, baseUrl: "https://app.example" });
    expect(await usePasswordSetupLink(db, { token: tokenOf(first.url), password: "replaced link pw" })).toMatchObject({
      ok: false,
      reason: "expired",
    });
  });

  it("signs the person out everywhere after a password change", async () => {
    const before = await signInWithPassword(db, { email: "owner@acme.example", password: "my own good password" });
    if (!before.ok) throw new Error("sign-in failed");
    const { url } = await createPasswordSetupLink(db, { userId: a.ownerId, baseUrl: "https://app.example" });
    await usePasswordSetupLink(db, { token: tokenOf(url), password: "a brand new password" });
    expect(await readSession(db, before.token)).toBeNull();
  });
});
