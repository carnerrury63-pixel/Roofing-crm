import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  afterInvoiced,
  createLead,
  currentInvoice,
  invoiceView,
  listOutbox,
  paidCents,
  recordPayment,
  setSendRule,
  voidPayment,
  type Database,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobId: string;

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  ({ jobId } = await db.withTenant(a.tenantId, (tx) =>
    createLead(tx, {
      customer: { name: "Pat Rivera", email: "pat@example.com" },
      property: { street: "12 Oak St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
    }),
  ));
  await db.platform((tx) =>
    tx.query("UPDATE jobs SET stage = 'complete', job_number = 1001, price_cents = 2395300 WHERE id = $1", [jobId]),
  );
});
afterAll(async () => drop());

describe("final invoice", () => {
  it("is made once, queues the homeowner message, and shows a live balance", async () => {
    await db.withTenant(a.tenantId, (tx) =>
      recordPayment(
        tx,
        { jobId, kind: "deposit", method: "check", amount: "7,186.00", receivedOn: "2027-01-02", reference: "" },
        { today: "2027-02-01", actorUserId: a.ownerId },
      ),
    );
    await db.withTenant(a.tenantId, (tx) => setSendRule(tx, "homeowner_invoice", "approve"));
    const first = await db.withTenant(a.tenantId, (tx) =>
      afterInvoiced(tx, { jobId, today: "2027-02-01", appUrl: "https://app.test/" }),
    );
    const again = await db.withTenant(a.tenantId, (tx) =>
      afterInvoiced(tx, { jobId, today: "2027-02-02", appUrl: "https://app.test" }),
    );
    expect(again.id).toBe(first.id);
    expect(first).toMatchObject({ number: 1001, amountCents: 2_395_300, issuedOn: "2027-02-01" });

    const outbox = await db.withTenant(a.tenantId, (tx) => listOutbox(tx, { jobId }));
    const msg = outbox.filter((m) => m.kind === "homeowner_invoice");
    expect(msg).toHaveLength(1);
    expect(msg[0]).toMatchObject({ status: "waiting_approval", toAddress: "pat@example.com" });
    expect(msg[0]?.body).toContain("Balance due: $16,767.00");
    expect(msg[0]?.body).toContain(`https://app.test/invoice/${first.token}`);

    const view = await db.withTenant(a.tenantId, (tx) => invoiceView(tx, first.token));
    expect(view).toMatchObject({
      number: 1001,
      paidCents: 718_600,
      balanceCents: 1_676_700,
      customerName: "Pat Rivera",
    });
    expect(JSON.stringify(view)).not.toMatch(/cost|margin|commission/i);
    expect(await db.withTenant(b.tenantId, (tx) => invoiceView(tx, first.token))).toBeNull();
    expect(await db.withTenant(b.tenantId, (tx) => currentInvoice(tx, jobId))).toBeNull();
  });

  it("follows payments as they come in and are voided", async () => {
    const problems = await db.withTenant(a.tenantId, (tx) =>
      recordPayment(
        tx,
        { jobId, kind: "final", method: "check", amount: "16767", receivedOn: "2027-02-05", reference: "" },
        { today: "2027-02-05", actorUserId: a.ownerId },
      ),
    );
    expect(problems).toEqual([]);
    const finalId = await db.withTenant(
      a.tenantId,
      async (tx) => (await tx.one<{ id: string }>("SELECT id FROM job_payments WHERE kind = 'final'"))?.id ?? "",
    );
    const token = (await db.withTenant(a.tenantId, (tx) => currentInvoice(tx, jobId)))?.token ?? "";
    expect((await db.withTenant(a.tenantId, (tx) => invoiceView(tx, token)))?.balanceCents).toBe(0);
    await db.withTenant(a.tenantId, (tx) => voidPayment(tx, { jobId, paymentId: finalId, actorUserId: a.ownerId }));
    expect(await db.withTenant(a.tenantId, (tx) => paidCents(tx, jobId))).toBe(718_600);
  });
});
