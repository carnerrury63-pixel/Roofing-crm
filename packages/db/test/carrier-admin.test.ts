// Platform admin tools for the carrier directory: edit with history, verify rules, merge, CSV, reports, link checks.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  adminArchiveCarrier,
  adminCarrierReports,
  adminCarriers,
  adminMergeCarriers,
  adminResolveReport,
  adminSaveCarrier,
  carrierCard,
  carrierHistory,
  checkCarrierLinks,
  companyCarrierFor,
  exportCarriersCsv,
  importCarriersCsv,
  listDirectory,
  reportCarrier,
  saveCarrierOverride,
  searchCarriers,
  type Database,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
const TODAY = "2027-03-10";

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});
afterAll(async () => drop());

const idOf = async (slug: string) =>
  (await db.platform((tx) => listDirectory(tx, { includeArchived: true }))).find((c) => c.slug === slug)?.id ?? "";

describe("platform admin: carriers", () => {
  it("adds a carrier, keeps history, and won't mark it verified without a source and date", async () => {
    const bad = await adminSaveCarrier(
      db,
      {
        fields: { slug: "test-mutual", displayName: "Test Mutual", claimsPhone: "123", verificationStatus: "verified" },
      },
      a.ownerId,
    );
    expect(!bad.ok && bad.problems).toHaveLength(2);
    const ok = await adminSaveCarrier(
      db,
      {
        fields: {
          slug: "test-mutual",
          displayName: "Test Mutual",
          claimsPhone: "(615) 555-0177",
          altNames: "TM | Test Mut",
          states: "tn|ky",
        },
      },
      a.ownerId,
    );
    expect(ok.ok).toBe(true);
    const id = ok.ok ? ok.id : "";
    const dup = await adminSaveCarrier(
      db,
      { fields: { slug: "test-mutual-2", displayName: "test mutual" } },
      a.ownerId,
    );
    expect(!dup.ok && dup.problems[0]).toMatch(/already in the directory/);
    const v = await adminSaveCarrier(
      db,
      {
        id,
        fields: { verificationStatus: "verified", sourceUrl: "https://example.com/claims", verifiedOn: "2027-03-01" },
      },
      a.ownerId,
    );
    expect(v.ok).toBe(true);
    const hist = await carrierHistory(db, id);
    expect(hist.map((h) => h.action)).toEqual(["verified", "edited"]);
    const list = await adminCarriers(db, TODAY);
    const row = list.find((c) => c.id === id);
    expect(row).toMatchObject({ claimsPhone: "6155550177", states: ["TN", "KY"], due: false });
    expect(list.find((c) => c.slug === "state-farm")?.due).toBe(false); // verified 2026-12-23, inside 90 days
    expect(list.find((c) => c.slug === "sagesure")?.due).toBe(true); // flagged for review
  });

  it("changes reach every company without overwriting their private overrides", async () => {
    const id = await idOf("hippo");
    const mine = (await db.withTenant(a.tenantId, (tx) => companyCarrierFor(tx, id))) ?? "";
    await db.withTenant(a.tenantId, (tx) => saveCarrierOverride(tx, mine, { claimsPhone: "615-555-0100" }));
    await adminSaveCarrier(
      db,
      { id, fields: { claimsPhone: "855-999-0000", portalUrl: "https://www.hippo.com/claims" } },
      a.ownerId,
    );
    const forA = await db.withTenant(a.tenantId, (tx) => carrierCard(tx, { directoryId: id }));
    const forB = await db.withTenant(b.tenantId, (tx) => carrierCard(tx, { directoryId: id }));
    expect(forA).toMatchObject({ claimsPhone: "6155550100", portalUrl: "https://www.hippo.com/claims" });
    expect(forB).toMatchObject({ claimsPhone: "8559990000" });
  });

  it("merges a duplicate: companies move over, names become searchable, duplicate archived", async () => {
    const dup = await adminSaveCarrier(
      db,
      { fields: { slug: "statefarm-dup", displayName: "State Farm Fire & Casualty Co" } },
      a.ownerId,
    );
    const dupId = dup.ok ? dup.id : "";
    const sf = await idOf("state-farm");
    await db.withTenant(b.tenantId, (tx) => companyCarrierFor(tx, dupId));
    expect(await adminMergeCarriers(db, dupId, dupId, a.ownerId)).toBe("Pick two different carriers.");
    expect(await adminMergeCarriers(db, dupId, sf, a.ownerId)).toBeNull();
    const hits = await db.withTenant(b.tenantId, (tx) => searchCarriers(tx, "State Farm Fire & Casualty Co"));
    expect(hits[0]?.name).toBe("State Farm");
    expect(hits.some((h) => h.name === "State Farm Fire & Casualty Co")).toBe(false);
    expect(
      await db.withTenant(b.tenantId, (tx) =>
        tx.query("SELECT 1 FROM insurance_carriers WHERE active AND directory_id = $1", [sf]),
      ),
    ).toHaveLength(1);
  });

  it("archives and restores", async () => {
    const id = await idOf("kin");
    expect(await adminArchiveCarrier(db, id, true, a.ownerId)).toBeNull();
    expect(
      (await db.withTenant(a.tenantId, (tx) => searchCarriers(tx, "Kin Insurance"))).some(
        (h) => h.name === "Kin Insurance",
      ),
    ).toBe(false);
    await adminArchiveCarrier(db, id, false, a.ownerId);
    expect((await db.withTenant(a.tenantId, (tx) => searchCarriers(tx, "Kin Insurance")))[0]?.name).toBe(
      "Kin Insurance",
    );
  });

  it("exports and re-imports CSV; unverified rows can't overwrite a verified carrier", async () => {
    const csv = await exportCarriersCsv(db);
    expect(csv.split("\n")[0]).toContain("slug,display_name");
    const again = await importCarriersCsv(db, csv, a.ownerId);
    expect(again).toMatchObject({ added: 0, updated: 0, problems: [] });
    const imported = await importCarriersCsv(
      db,
      "slug,display_name,claims_phone,verification_status\nnew-local-mutual,New Local Mutual,615-555-0123,unverified\ntest-mutual,Test Mutual,615-555-9999,researched\nbad-row,,abc,",
      a.ownerId,
    );
    expect(imported).toMatchObject({ added: 1, flagged: 1 });
    expect(imported.problems[0]).toMatch(/^Row 4/);
    const tm = (await adminCarriers(db, TODAY)).find((c) => c.slug === "test-mutual");
    expect(tm).toMatchObject({ claimsPhone: "6155550177", verificationStatus: "needs_review" });
  });

  it("reviews reports from companies", async () => {
    const id = await idOf("openly");
    await db.withTenant(a.tenantId, (tx) =>
      reportCarrier(tx, { carrierId: id, field: "claims_phone", note: "Menu changed", userId: a.ownerId }),
    );
    const open = await adminCarrierReports(db);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ carrierName: "Openly", companyName: "Acme Roofing", note: "Menu changed" });
    expect(await adminResolveReport(db, open[0]?.id ?? "", true, a.ownerId)).toBeNull();
    expect(await adminCarrierReports(db)).toHaveLength(0);
    expect((await adminCarriers(db, TODAY)).find((c) => c.id === id)?.verificationStatus).toBe("needs_review");
  });

  it("flags carriers whose links stop answering, without changing their details", async () => {
    const results = await checkCarrierLinks(db, a.ownerId, async (url) => (url.includes("allstate") ? 404 : 200));
    expect(results.filter((r) => !r.ok).map((r) => r.name)).toEqual(["Allstate"]);
    const allstate = (await adminCarriers(db, TODAY)).find((c) => c.slug === "allstate");
    expect(allstate).toMatchObject({
      verificationStatus: "needs_review",
      claimsUrl: "https://www.allstate.com/help-support/claims",
    });
  });
});
