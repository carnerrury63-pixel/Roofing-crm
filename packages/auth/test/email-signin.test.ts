// Signing in with your work email: invites can be accepted with it, sign-ins match on the account's permanent id,
// passwords stop working once someone has linked their email (owners keep theirs), a shut-off account ends every
// session, and sending addresses never cross between companies.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  blockIdentity,
  identitiesForUser,
  identitiesToCheck,
  inviteTeamMember,
  linkIdentity,
  sendersFor,
  unlinkIdentity,
  type Database,
} from "@reroof/db";
import {
  createPasswordSetupLink,
  peekSetupLink,
  readSession,
  signInWithIdentity,
  signInWithPassword,
  usePasswordSetupLink,
  useSetupLinkForEmailSignIn,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let repId: string;

const tokenOf = (url: string) => url.split("/setup/")[1] ?? "";
const link = (userId: string, subject: string, email: string, provider: "google" | "microsoft" = "google") =>
  db.platform((tx) =>
    linkIdentity(tx, {
      userId,
      provider,
      subject,
      email,
      displayName: "Rep",
      tokenLocked: "v1.a.b.c",
      canSend: true,
      actor: userId,
    }),
  );

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  const r = await inviteTeamMember(db, {
    tenantId: a.tenantId,
    name: "Rita Rep",
    email: "rita@acme.example",
    phone: "",
    title: "",
    role: "sales",
    divisions: ["roofing"],
    invitedBy: a.ownerId,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  repId = r.userId;
});
afterAll(async () => drop());

describe("email sign-in", () => {
  it("accepts an invite by signing in with email, then signs in by the account's id", async () => {
    const { url } = await createPasswordSetupLink(db, { userId: repId, baseUrl: "https://app.example" });
    const peek = await peekSetupLink(db, tokenOf(url));
    expect(peek).toMatchObject({ userId: repId, email: "rita@acme.example" });
    expect("id" in (await link(repId, "g-rita", "rita@acme.example"))).toBe(true);
    expect(await useSetupLinkForEmailSignIn(db, { token: tokenOf(url), userId: repId })).toBe(true);
    expect(await useSetupLinkForEmailSignIn(db, { token: tokenOf(url), userId: repId })).toBe(false);
    expect(await peekSetupLink(db, tokenOf(url))).toBeNull();

    const s = await signInWithIdentity(db, { provider: "google", subject: "g-rita" });
    expect(s.ok).toBe(true);
    if (s.ok) expect(await readSession(db, s.token)).toMatchObject({ role: "sales", tenantId: a.tenantId });
    expect((await signInWithIdentity(db, { provider: "google", subject: "someone-else" })).ok).toBe(false);
    expect((await signInWithIdentity(db, { provider: "microsoft", subject: "g-rita" })).ok).toBe(false);
  });

  it("an account already used by another person can't be linked", async () => {
    const r = await link(a.ownerId, "g-rita", "owner@acme.example");
    expect("problem" in r).toBe(true);
  });

  it("once linked, a rep's password stops working; owners keep theirs as a backup", async () => {
    const { url } = await createPasswordSetupLink(db, { userId: repId, baseUrl: "https://app.example" });
    await usePasswordSetupLink(db, { token: tokenOf(url), password: "rita's long password" });
    const rep = await signInWithPassword(db, { email: "rita@acme.example", password: "rita's long password" });
    expect(rep).toEqual({ ok: false, reason: "use_email" });
    const wrong = await signInWithPassword(db, { email: "rita@acme.example", password: "not her password!!" });
    expect(wrong).toEqual({ ok: false, reason: "invalid" });

    const o = await createPasswordSetupLink(db, { userId: a.ownerId, baseUrl: "https://app.example" });
    await usePasswordSetupLink(db, { token: tokenOf(o.url), password: "owner's long password" });
    await link(a.ownerId, "g-owner", "owner@acme.example");
    expect((await signInWithPassword(db, { email: "owner@acme.example", password: "owner's long password" })).ok).toBe(
      true,
    );
  });

  it("only this company's active people send from their own address", async () => {
    const inA = await db.platform((tx) => sendersFor(tx, a.tenantId, [repId, a.ownerId]));
    expect(inA.get(repId)?.email).toBe("rita@acme.example");
    const inB = await db.platform((tx) => sendersFor(tx, b.tenantId, [repId, a.ownerId]));
    expect(inB.size).toBe(0);
  });

  it("checks are claimed so two runs never check the same account", async () => {
    // Only people who are signed in get checked.
    expect((await db.platform((tx) => identitiesToCheck(tx, { userId: repId, everyMinutes: 0 }))).length).toBe(0);
    await signInWithIdentity(db, { provider: "google", subject: "g-rita" });
    await db.platform((tx) => tx.query("UPDATE user_identities SET last_checked_at = now() - interval '1 hour'"));
    const first = await db.platform((tx) => identitiesToCheck(tx, { userId: repId }));
    const second = await db.platform((tx) => identitiesToCheck(tx, { userId: repId }));
    expect(first.length).toBe(1);
    expect(second.length).toBe(0);
  });

  it("a shut-off email account ends every session and stops sending; signing in again needs the account back", async () => {
    const s = await signInWithIdentity(db, { provider: "google", subject: "g-rita" });
    if (!s.ok) throw new Error("no session");
    const [id] = await db.platform((tx) => identitiesForUser(tx, repId));
    if (!id) throw new Error("no identity");
    expect(await db.platform((tx) => blockIdentity(tx, id.id, "shut off"))).toBeGreaterThan(0);
    expect(await readSession(db, s.token)).toBeNull();
    expect((await db.platform((tx) => sendersFor(tx, a.tenantId, [repId]))).size).toBe(0);
    // Their password still doesn't let them in.
    expect(await signInWithPassword(db, { email: "rita@acme.example", password: "rita's long password" })).toEqual({
      ok: false,
      reason: "use_email",
    });
  });

  it("stopping email sign-in signs them out and forgets the link", async () => {
    const [id] = await db.platform((tx) => identitiesForUser(tx, repId));
    if (!id) throw new Error("no identity");
    expect(
      await db.platform((tx) => unlinkIdentity(tx, { userId: repId, identityId: id.id, actor: a.ownerId })),
    ).toBeNull();
    expect(await db.platform((tx) => identitiesForUser(tx, repId))).toEqual([]);
    expect((await signInWithIdentity(db, { provider: "google", subject: "g-rita" })).ok).toBe(false);
    // With no email sign-in left, the password works again.
    expect((await signInWithPassword(db, { email: "rita@acme.example", password: "rita's long password" })).ok).toBe(
      true,
    );
  });

  it("a disabled member can't sign in with email either", async () => {
    await link(repId, "g-rita-2", "rita@acme.example");
    await db.platform((tx) =>
      tx.query("UPDATE memberships SET status = 'disabled' WHERE user_id = $1 AND tenant_id = $2", [repId, a.tenantId]),
    );
    expect(await signInWithIdentity(db, { provider: "google", subject: "g-rita-2" })).toEqual({
      ok: false,
      reason: "no_access",
    });
  });
});
