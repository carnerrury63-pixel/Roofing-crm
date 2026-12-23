// Email from the company's own mailbox: the stored key is locked, one mailbox per company, nothing old sends
// by itself, an email can't be sent twice, failures stop after a few tries, and companies stay apart.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  claimEmail,
  companiesWithEmailToSend,
  createLead,
  currentMailbox,
  disconnectMailbox,
  emailsToSend,
  isEmail,
  lockToken,
  mailboxForSending,
  mailKey,
  markEmailFailed,
  markEmailSent,
  queueHomeownerEmail,
  queueTestEmail,
  saveMailbox,
  unlockToken,
  type Database,
  type TenantTx,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobA: string;
let jobB: string;
const key = randomBytes(32);

const lead = (tx: TenantTx, rep: string, name: string, email: string | null) =>
  createLead(tx, {
    customer: { name, phone: "+16155550111", ...(email ? { email } : {}) },
    property: { street: "3 Oak St", city: "Franklin", state: "TN", zip: "37064" },
    track: "retail",
    salesRepId: rep,
  });
const inA = <T>(fn: (tx: TenantTx) => Promise<T>) => db.withTenant(a.tenantId, fn);
const quoteEmail = (over: Record<string, unknown> = {}) =>
  inA((tx) =>
    queueHomeownerEmail(tx, {
      jobId: jobA,
      kind: "homeowner_quote",
      subject: "Your roof quote",
      body: "Hi Ann, here it is.",
      attachments: [{ kind: "quote", id: jobA }],
      userId: a.ownerId,
      ...over,
    }),
  );

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  jobA = (await inA((tx) => lead(tx, a.ownerId, "Ann Mail", "ann@example.com"))).jobId;
  jobB = (await db.withTenant(b.tenantId, (tx) => lead(tx, b.ownerId, "Ben Mail", null))).jobId;
});
afterAll(async () => drop());

describe("locking the key", () => {
  it("locks and unlocks, and refuses a changed lock or a different key", () => {
    const locked = lockToken("1//refresh-token", key);
    expect(locked).not.toContain("refresh");
    expect(unlockToken(locked, key)).toBe("1//refresh-token");
    expect(unlockToken(locked, randomBytes(32))).toBeNull();
    const parts = locked.split(".");
    parts[3] = `${parts[3]!.slice(0, -2)}AA`;
    expect(unlockToken(parts.join("."), key)).toBeNull();
    expect(unlockToken("junk", key)).toBeNull();
  });
  it("reads the server key in base64 or hex, and only 32 bytes", () => {
    expect(mailKey({ MAIL_TOKEN_KEY: key.toString("base64") })?.equals(key)).toBe(true);
    expect(mailKey({ MAIL_TOKEN_KEY: key.toString("hex") })?.equals(key)).toBe(true);
    expect(mailKey({ MAIL_TOKEN_KEY: "short" })).toBeNull();
    // An iPhone strong password works, always gives the same key, and a different password a different key.
    const phone = mailKey({ MAIL_TOKEN_KEY: "kegxu7-Wofdis-hymtyb" });
    expect(phone?.length).toBe(32);
    expect(mailKey({ MAIL_TOKEN_KEY: " kegxu7-Wofdis-hymtyb " })?.equals(phone as Buffer)).toBe(true);
    expect(mailKey({ MAIL_TOKEN_KEY: "kegxu7-Wofdis-hymtyc" })?.equals(phone as Buffer)).toBe(false);
    expect(mailKey({ MAIL_TOKEN_KEY: "only-nineteen-chars" })).toBeNull();
    expect(mailKey({})).toBeNull();
  });
  it("checks email addresses", () => {
    expect(isEmail("ann@example.com")).toBe(true);
    expect(isEmail("ann@example")).toBe(false);
    expect(isEmail("a b@example.com")).toBe(false);
    expect(isEmail("x@y.com\r\nBcc: evil@z.com")).toBe(false);
  });
});

describe("the company mailbox", () => {
  it("connects one mailbox, replaces it, and disconnecting forgets the key", async () => {
    await inA((tx) =>
      saveMailbox(tx, {
        provider: "google",
        email: "Office@Roofer.com",
        displayName: "Office",
        tokenLocked: lockToken("r1", key),
        userId: a.ownerId,
      }),
    );
    expect((await inA((tx) => currentMailbox(tx)))?.email).toBe("office@roofer.com");
    await inA((tx) =>
      saveMailbox(tx, {
        provider: "microsoft",
        email: "sales@roofer.com",
        displayName: "",
        tokenLocked: lockToken("r2", key),
        userId: a.ownerId,
      }),
    );
    const box = await inA((tx) => mailboxForSending(tx));
    expect(box).toMatchObject({ provider: "microsoft", email: "sales@roofer.com" });
    expect(unlockToken(box!.tokenLocked, key)).toBe("r2");
    const old = await inA((tx) =>
      tx.query<{ token_locked: string | null }>(
        "SELECT token_locked FROM mail_connections WHERE email = 'office@roofer.com'",
      ),
    );
    expect(old[0]?.token_locked).toBeNull();
    expect(await inA((tx) => disconnectMailbox(tx, a.ownerId))).toBe(true);
    expect(await inA((tx) => currentMailbox(tx))).toBeNull();
    await inA((tx) =>
      saveMailbox(tx, {
        provider: "google",
        email: "office@roofer.com",
        displayName: "Office",
        tokenLocked: lockToken("r3", key),
        userId: a.ownerId,
      }),
    );
  });
  it("another company sees none of it", async () => {
    expect(await db.withTenant(b.tenantId, (tx) => currentMailbox(tx))).toBeNull();
    expect(await db.withTenant(b.tenantId, (tx) => mailboxForSending(tx))).toBeNull();
  });
});

describe("queuing and sending", () => {
  it("queues a quote email to the homeowner's address, ready to go", async () => {
    const r = await quoteEmail();
    expect("id" in r).toBe(true);
    const row = await inA((tx) =>
      tx.one<{ status: string; to_address: string; attachments: unknown }>(
        "SELECT status, to_address, attachments FROM outbox WHERE id = $1",
        [(r as { id: string }).id],
      ),
    );
    expect(row).toMatchObject({ status: "ready", to_address: "ann@example.com" });
  });
  it("refuses bad addresses, empty messages and other companies' jobs", async () => {
    expect(await quoteEmail({ toAddress: "not an email" })).toEqual({
      problem: "That email address doesn't look right.",
    });
    expect(await quoteEmail({ subject: "  " })).toEqual({ problem: "The email needs a subject and a message." });
    expect(await quoteEmail({ jobId: jobB })).toEqual({ problem: "That job wasn't found." });
    const noEmail = await db.withTenant(b.tenantId, (tx) =>
      queueHomeownerEmail(tx, {
        jobId: jobB,
        kind: "homeowner_quote",
        subject: "x",
        body: "y",
        attachments: [],
        userId: b.ownerId,
      }),
    );
    expect(noEmail).toEqual({ problem: "Add the homeowner's email first." });
  });
  it("only email approved after connecting goes by itself; older ones need a Send press", async () => {
    const box = (await inA((tx) => mailboxForSending(tx)))!;
    // An old ready message from before the mailbox existed.
    const old = await inA((tx) =>
      tx.one<{ id: string }>(
        `INSERT INTO outbox (job_id, kind, channel, to_name, to_address, subject, body, status, approved_at, created_at)
         VALUES ($1, 'homeowner_install_dates', 'email', 'Ann', 'ann@example.com', 'Old', 'Old', 'ready', now() - interval '2 days', now() - interval '2 days') RETURNING id`,
        [jobA],
      ),
    );
    const fresh = (await quoteEmail()) as { id: string };
    const auto = await inA((tx) => emailsToSend(tx, { connectedAt: box.connectedAt }));
    expect(auto.map((m) => m.id)).toContain(fresh.id);
    expect(auto.map((m) => m.id)).not.toContain(old!.id);
    const pressed = await inA((tx) => emailsToSend(tx, { connectedAt: box.connectedAt, ids: [old!.id] }));
    expect(pressed.map((m) => m.id)).toEqual([old!.id]);
    const companies = await db.platform((tx) => companiesWithEmailToSend(tx));
    expect(companies.some((c) => c.tenantId === a.tenantId)).toBe(true);
    expect(companies.some((c) => c.tenantId === b.tenantId)).toBe(false);
  });
  it("an email can only be claimed once at a time, and sent once", async () => {
    const m = (await quoteEmail()) as { id: string };
    expect(await inA((tx) => claimEmail(tx, m.id))).toBe(true);
    expect(await inA((tx) => claimEmail(tx, m.id))).toBe(false);
    await inA((tx) => markEmailSent(tx, m.id, "office@roofer.com", "gmail-123"));
    const row = await inA((tx) =>
      tx.one<{ status: string; from_address: string; provider_message_id: string }>(
        "SELECT status, from_address, provider_message_id FROM outbox WHERE id = $1",
        [m.id],
      ),
    );
    expect(row).toMatchObject({ status: "sent", from_address: "office@roofer.com", provider_message_id: "gmail-123" });
    expect(await inA((tx) => claimEmail(tx, m.id))).toBe(false);
  });
  it("stops after a few failed tries, or at once when retrying won't help", async () => {
    const m = (await quoteEmail()) as { id: string };
    await inA((tx) => markEmailFailed(tx, m.id, "Busy"));
    await inA((tx) => markEmailFailed(tx, m.id, "Busy"));
    expect(
      (await inA((tx) => tx.one<{ status: string }>("SELECT status FROM outbox WHERE id = $1", [m.id])))?.status,
    ).toBe("ready");
    await inA((tx) => markEmailFailed(tx, m.id, "Busy"));
    expect(
      await inA((tx) =>
        tx.one<{ status: string; reason: string }>("SELECT status, reason FROM outbox WHERE id = $1", [m.id]),
      ),
    ).toMatchObject({ status: "failed", reason: "Busy" });
    const n = (await quoteEmail()) as { id: string };
    await inA((tx) => markEmailFailed(tx, n.id, "Bad address", true));
    expect(
      (await inA((tx) => tx.one<{ status: string }>("SELECT status FROM outbox WHERE id = $1", [n.id])))?.status,
    ).toBe("failed");
  });
  it("a test email goes to the mailbox itself", async () => {
    const id = await inA((tx) => queueTestEmail(tx, "office@roofer.com", "Acme Roofing", a.ownerId));
    const row = await inA((tx) =>
      tx.one<{ to_address: string; kind: string; job_id: string | null }>(
        "SELECT to_address, kind, job_id FROM outbox WHERE id = $1",
        [id],
      ),
    );
    expect(row).toEqual({ to_address: "office@roofer.com", kind: "mail_test", job_id: null });
  });
});
