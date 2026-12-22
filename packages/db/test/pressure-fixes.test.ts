// Regression tests for problems found in the December 2026 pressure test.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  booksSummary,
  createLead,
  inviteTeamMember,
  listCompanies,
  payCommission,
  recordCost,
  pricingSettings,
  recordPayment,
  restoreDefaults,
  savePricingSettings,
  setSeatLimit,
  type Database,
} from "../src/index.js";

const TODAY = "2027-03-10";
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
      customer: { name: "Robin Test" },
      property: { street: "1 Elm St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
      salesRepId: a.ownerId,
    }),
  ));
  await db.platform(async (tx) => {
    const s = await tx.one<{ id: string }>(
      "INSERT INTO suppliers (tenant_id, division, name) VALUES ($1, 'roofing', 'ABC Supply') RETURNING id",
      [a.tenantId],
    );
    const m = await tx.one<{ id: string }>(
      `INSERT INTO roof_measurements (tenant_id, division, job_id, squares, pitch) VALUES ($1, 'roofing', $2, 20, '6/12') RETURNING id`,
      [a.tenantId, jobId],
    );
    const pl = await tx.one<{ id: string }>(
      `INSERT INTO price_lists (tenant_id, division, supplier_id, name, effective_from, effective_to)
       VALUES ($1, 'roofing', $2, 'Test', '2027-01-01', '2027-12-31') RETURNING id`,
      [a.tenantId, s?.id],
    );
    const option = { key: "vista", label: "Vista", commissionCents: 100_000, overrideCents: 0, priceCents: 1_000_000 };
    await tx.query(
      `INSERT INTO quotes (tenant_id, division, job_id, measurement_id, price_list_id, settings, options)
       VALUES ($1, 'roofing', $2, $3, $4, '{}', $5)`,
      [a.tenantId, jobId, m?.id, pl?.id, JSON.stringify([option])],
    );
    await tx.query(
      `UPDATE jobs SET stage = 'complete', job_number = 1001, price_cents = 1000000, selected_option_key = 'vista',
              contract_signed_on = '2027-02-01' WHERE id = $1`,
      [jobId],
    );
    // Sold at 9pm Central on Feb 1, which is already Feb 2 in UTC.
    await tx.query(
      "INSERT INTO stage_events (tenant_id, division, job_id, from_stage, to_stage, at) VALUES ($1, 'roofing', $2, 'presented', 'sold', '2027-02-02 03:00+00')",
      [a.tenantId, jobId],
    );
  });
});
afterAll(async () => drop());

describe("pressure-test fixes", () => {
  it("won't add another company's person (their setup link would take over their account)", async () => {
    await db.platform((tx) => tx.query("UPDATE users SET password_hash = 'x' WHERE email = 'owner@summit.example'"));
    const r = await inviteTeamMember(db, {
      tenantId: a.tenantId,
      name: "Ben",
      email: "owner@summit.example",
      phone: "",
      title: "",
      role: "office",
      divisions: ["roofing"],
      invitedBy: a.ownerId,
    });
    expect(r.ok).toBe(false);
    const rows = await db.platform((tx) =>
      tx.query(
        "SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'owner@summit.example' AND m.tenant_id = $1",
        [a.tenantId],
      ),
    );
    expect(rows).toHaveLength(0);
  });

  it("records a double-tapped payment once, even when both arrive together", async () => {
    const pay = () =>
      db.withTenant(a.tenantId, (tx) =>
        recordPayment(
          tx,
          { jobId, kind: "deposit", method: "check", amount: "3,000", receivedOn: "2027-03-01", reference: "1042" },
          { today: TODAY },
        ),
      );
    const results = await Promise.all([pay(), pay()]);
    expect(results.filter((p) => p.length === 0)).toHaveLength(1);
    const n = await db.platform((tx) =>
      tx.one<{ n: number }>("SELECT count(*)::int AS n FROM job_payments WHERE job_id = $1", [jobId]),
    );
    expect(n?.n).toBe(1);
  });

  it("refuses an accidental overpayment, records a confirmed one, and refunds only what came in", async () => {
    const pay = (
      kind: string,
      amount: string,
      extra: { mayRefund?: boolean; allowOverpay?: boolean; overpayment?: "confirm" | "block" } = {},
      reference = "x" + amount,
    ) =>
      db.withTenant(a.tenantId, (tx) =>
        recordPayment(
          tx,
          { jobId, kind, method: "check", amount, receivedOn: "2027-03-03", reference },
          { today: TODAY, ...extra },
        ),
      );
    // The job is $10,000 with $3,000 already in (from the double-tap test above).
    expect((await pay("final", "7,500"))[0]).toMatch(/more than the \$7,000.00 still owed/);
    expect((await pay("final", "7,500", { allowOverpay: true, overpayment: "block" }))[0]).toMatch(
      /doesn't take overpayments/,
    );
    expect(await pay("final", "7,500", { allowOverpay: true })).toEqual([]);
    expect((await pay("refund", "500"))[0]).toMatch(/doesn.t let your role/);
    expect((await pay("refund", "11,000", { mayRefund: true }, "Overpaid by mistake"))[0]).toMatch(
      /can't be more than/,
    );
    expect(await pay("refund", "500", { mayRefund: true }, "Overpaid by mistake")).toEqual([]);
    const net = await db.platform((tx) =>
      tx.one<{ s: number; r: number }>(
        "SELECT sum(amount_cents)::int AS s, min(amount_cents)::int AS r FROM job_payments WHERE job_id = $1 AND voided_at IS NULL",
        [jobId],
      ),
    );
    expect(net).toEqual({ s: 1_000_000, r: -50_000 });
    const audit = await db.platform((tx) =>
      tx.query("SELECT action FROM audit_log WHERE entity_id = $1 AND action LIKE 'payment.%' ORDER BY id", [jobId]),
    );
    expect(audit.map((r) => (r as { action: string }).action)).toEqual(["payment.overpaid", "payment.refund"]);
  });

  it("records a double-tapped cost once", async () => {
    const add = () =>
      db.withTenant(a.tenantId, (tx) =>
        recordCost(
          tx,
          { jobId, category: "labor", vendor: "Crew", note: "", amount: "4,000", spentOn: "2027-03-02" },
          { today: TODAY },
        ),
      );
    await Promise.all([add(), add()]);
    const n = await db.platform((tx) =>
      tx.one<{ n: number }>("SELECT count(*)::int AS n FROM job_costs WHERE job_id = $1", [jobId]),
    );
    expect(n?.n).toBe(1);
  });

  it("pays commission once and never more than is owed", async () => {
    const pay = (amount: string) =>
      db.withTenant(a.tenantId, (tx) => payCommission(tx, { jobId, amount, paidOn: "2027-03-05" }, { today: TODAY }));
    const both = await Promise.all([pay("600"), pay("600")]);
    expect(both.filter((p) => p.length === 0)).toHaveLength(1);
    expect((await pay("500"))[0]).toMatch(/more than/);
    expect(await pay("400")).toEqual([]);
    expect((await pay("1"))[0]).toMatch(/paid in full/);
  });

  it("drops a zero character instead of crashing the save", async () => {
    const { jobId: id } = await db.withTenant(a.tenantId, (tx) =>
      createLead(tx, {
        customer: { name: "Nul\u0000 Name" },
        property: { street: "2 Elm\u0000 St", city: "Nashville", state: "TN", zip: "37201" },
        track: "retail",
      }),
    );
    const c = await db.platform((tx) =>
      tx.one<{ name: string }>("SELECT c.name FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.id = $1", [
        id,
      ]),
    );
    expect(c?.name).toBe("Nul Name");
  });

  it("dates a sale by the company's own clock", async () => {
    const s = await db.withTenant(a.tenantId, (tx) => booksSummary(tx, { from: "2027-02-01", to: "2027-02-01" }));
    expect(s.rows[0]?.soldOn).toBe("2027-02-01");
  });

  it("keeps New Year's Eve and daylight-saving sales on the right local day", async () => {
    const sell = async (at: string, number: number) => {
      const { jobId: id } = await db.withTenant(a.tenantId, (tx) =>
        createLead(tx, {
          customer: { name: `Edge ${number}` },
          property: { street: `${number} Edge St`, city: "Nashville", state: "TN", zip: "37201" },
          track: "retail",
        }),
      );
      await db.platform(async (tx) => {
        await tx.query("UPDATE jobs SET job_number = $2, price_cents = 500000, stage = 'sold' WHERE id = $1", [
          id,
          number,
        ]);
        await tx.query(
          "INSERT INTO stage_events (tenant_id, division, job_id, from_stage, to_stage, at) VALUES ($1, 'roofing', $2, 'presented', 'sold', $3)",
          [a.tenantId, id, at],
        );
      });
    };
    await sell("2028-01-01 05:30+00", 2001); // 11:30pm Dec 31 in Central time
    await sell("2027-03-14 07:30+00", 2002); // 1:30am CST, just before clocks spring forward
    await sell("2027-03-14 08:30+00", 2003); // 3:30am CDT, just after
    const year2027 = await db.withTenant(a.tenantId, (tx) =>
      booksSummary(tx, { from: "2027-12-31", to: "2027-12-31" }),
    );
    expect(year2027.rows.map((r) => r.jobNumber)).toContain(2001);
    const y2028 = await db.withTenant(a.tenantId, (tx) => booksSummary(tx, { from: "2028-01-01", to: "2028-01-31" }));
    expect(y2028.rows.map((r) => r.jobNumber)).not.toContain(2001);
    const dst = await db.withTenant(a.tenantId, (tx) => booksSummary(tx, { from: "2027-03-14", to: "2027-03-14" }));
    expect(dst.rows.map((r) => r.soldOn)).toEqual(["2027-03-14", "2027-03-14"]);
  });

  it("restores one company's pricing defaults without touching another company", async () => {
    const tweak = (tenantId: string) =>
      db.withTenant(tenantId, async (tx) => savePricingSettings(tx, { ...(await pricingSettings(tx)), gpTarget: 0.4 }));
    expect(await tweak(a.tenantId)).toEqual([]);
    expect(await tweak(b.tenantId)).toEqual([]);
    expect(await db.withTenant(a.tenantId, (tx) => restoreDefaults(tx, "pricing", a.ownerId))).toEqual([]);
    expect((await db.withTenant(a.tenantId, (tx) => pricingSettings(tx))).gpTarget).toBe(0.49);
    expect((await db.withTenant(b.tenantId, (tx) => pricingSettings(tx))).gpTarget).toBe(0.4);
    expect(await db.withTenant(a.tenantId, (tx) => restoreDefaults(tx, "calendar", a.ownerId))).toEqual([]);
    expect(await db.withTenant(a.tenantId, (tx) => restoreDefaults(tx, "messages", a.ownerId))).toEqual([]);
  });

  it("lets platform staff raise a company's office seats, never below what's in use", async () => {
    expect(await setSeatLimit(db, { tenantId: b.tenantId, seats: 0 })).toMatch(/whole number/);
    expect(await setSeatLimit(db, { tenantId: b.tenantId, seats: 150 })).toBeNull();
    const row = (await listCompanies(db)).find((c) => c.id === b.tenantId);
    expect(row).toMatchObject({ seats: 150, seatsUsed: 1 });
  });
});
