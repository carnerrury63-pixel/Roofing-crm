import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  certificateByToken,
  createCertificate,
  createLead,
  currentCertificate,
  getClaim,
  listCarriers,
  listOutbox,
  saveCarrier,
  saveClaim,
  sendCertificate,
  signAsHomeowner,
  signAsRep,
  type ClaimInput,
  type Database,
} from "../src/index.js";

const TODAY = "2027-03-10";
// A PNG header followed by enough bytes to look like a real drawn signature.
const SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(800).fill(7)]);
const BLANK = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobId: string;
let carrierId: string;

const claim = (over: Partial<ClaimInput> = {}): ClaimInput => ({
  carrierId,
  claimNumber: "HO-778812",
  policyNumber: "P-1",
  dateOfLoss: "2027-01-15",
  adjusterName: "Dana Field",
  adjusterEmail: "dana@carrier.test",
  adjusterPhone: "",
  scopeTotal: "18,450.00",
  deductible: "1000",
  depreciation: "3,200",
  ...over,
});

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  ({ jobId } = await db.withTenant(a.tenantId, (tx) =>
    createLead(tx, {
      customer: { name: "Pat Rivera" },
      property: { street: "12 Oak St", city: "Nashville", state: "TN", zip: "37201" },
      track: "insurance",
    }),
  ));
});
afterAll(async () => drop());

describe("claims", () => {
  it("keeps carriers with their claims email, per company", async () => {
    expect(
      await db.withTenant(a.tenantId, (tx) => saveCarrier(tx, { name: "Acme Mutual", claimsEmail: "nope" })),
    ).toEqual({ ok: false, problems: ["Check the claims email address."] });
    const r = await db.withTenant(a.tenantId, (tx) =>
      saveCarrier(tx, { name: "Acme Mutual", claimsEmail: "Claims@AcmeMutual.test" }),
    );
    if (!r.ok) throw new Error("save failed");
    carrierId = r.id;
    expect(await db.withTenant(a.tenantId, listCarriers)).toEqual([
      { id: carrierId, name: "Acme Mutual", claimsEmail: "claims@acmemutual.test" },
    ]);
    expect(await db.withTenant(b.tenantId, listCarriers)).toEqual([]);
  });

  it("checks and saves the claim details", async () => {
    const bad = await db.withTenant(a.tenantId, (tx) =>
      saveClaim(tx, jobId, claim({ scopeTotal: "abc", dateOfLoss: "2099-01-01", depreciation: "99999" }), {
        today: TODAY,
      }),
    );
    expect(bad).toEqual(["The date of loss can't be in the future.", "Enter the scope total like 18,450.00."]);
    expect(await db.withTenant(a.tenantId, (tx) => saveClaim(tx, jobId, claim(), { today: TODAY }))).toEqual([]);
    expect(await db.withTenant(a.tenantId, (tx) => getClaim(tx, jobId))).toMatchObject({
      carrierName: "Acme Mutual",
      claimNumber: "HO-778812",
      scopeTotalCents: 1_845_000,
      depreciationCents: 320_000,
    });
    expect(await db.withTenant(b.tenantId, (tx) => saveClaim(tx, jobId, claim(), { today: TODAY }))).toEqual([
      "That job wasn't found.",
    ]);
  });

  it("keeps approved supplements, and checks depreciation against scope plus supplements", async () => {
    const bad = await db.withTenant(a.tenantId, (tx) =>
      saveClaim(tx, jobId, claim({ supplements: "x" }), { today: TODAY }),
    );
    expect(bad).toEqual(["Enter approved supplements like 1,500.00."]);
    // Depreciation over the scope alone is fine once supplements cover it.
    const ok = await db.withTenant(a.tenantId, (tx) =>
      saveClaim(tx, jobId, claim({ depreciation: "19,000", supplements: "1,500" }), { today: TODAY }),
    );
    expect(ok).toEqual([]);
    expect(await db.withTenant(a.tenantId, (tx) => getClaim(tx, jobId))).toMatchObject({ supplementCents: 150_000 });
    await db.withTenant(a.tenantId, (tx) => saveClaim(tx, jobId, claim(), { today: TODAY }));
  });

  it("makes the certificate only once the job is complete", async () => {
    const early = await db.withTenant(a.tenantId, (tx) => createCertificate(tx, { jobId, today: TODAY }));
    expect(early).toEqual({ ok: false, problems: ["Move the job to Complete first."] });
    await db.platform((tx) => tx.query("UPDATE jobs SET stage = 'complete', job_number = 1001 WHERE id = $1", [jobId]));
    const made = await db.withTenant(a.tenantId, (tx) => createCertificate(tx, { jobId, today: TODAY }));
    if (!made.ok) throw new Error(made.problems.join(" "));
    expect(made.certificate).toMatchObject({
      claimNumber: "HO-778812",
      // The claim's own adjuster comes before the carrier's general claims email.
      carrierEmail: "dana@carrier.test",
      scopeTotalCents: 1_845_000,
      homeownerName: "Pat Rivera",
      address: "12 Oak St, Nashville, TN 37201",
      homeownerSigned: null,
      repSigned: null,
    });
  });

  it("needs both signatures before it goes, then sends once with the claim number in the subject", async () => {
    const cert = await db.withTenant(a.tenantId, (tx) => currentCertificate(tx, jobId));
    const id = cert?.id ?? "";
    expect(await db.withTenant(a.tenantId, (tx) => sendCertificate(tx, { jobId, appUrl: "https://app.test" }))).toBe(
      "The homeowner hasn't signed yet.",
    );
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        signAsHomeowner(tx, { certificateId: id, signature: BLANK, typedName: "Pat" }),
      ),
    ).toBe("Sign in the box first.");
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        signAsHomeowner(tx, { certificateId: id, signature: SIG, typedName: "Pat Rivera" }),
      ),
    ).toBeNull();
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        signAsHomeowner(tx, { certificateId: id, signature: SIG, typedName: "Someone Else" }),
      ),
    ).toBe("This certificate is already signed.");
    expect(await db.withTenant(a.tenantId, (tx) => sendCertificate(tx, { jobId, appUrl: "https://app.test" }))).toBe(
      "The company rep hasn't signed yet.",
    );
    expect(
      await db.withTenant(a.tenantId, (tx) => signAsRep(tx, { certificateId: id, signature: SIG, userId: a.ownerId })),
    ).toBeNull();
    expect(
      await db.withTenant(a.tenantId, (tx) => sendCertificate(tx, { jobId, appUrl: "https://app.test" })),
    ).toBeNull();
    expect(await db.withTenant(a.tenantId, (tx) => sendCertificate(tx, { jobId, appUrl: "https://app.test" }))).toBe(
      "It was already sent.",
    );
    const mail = (await db.withTenant(a.tenantId, (tx) => listOutbox(tx, { jobId }))).filter(
      (m) => m.kind === "carrier_completion",
    );
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ toAddress: "dana@carrier.test", status: "ready", channel: "email" });
    expect(mail[0]?.subject).toContain("Claim HO-778812");
    expect(mail[0]?.body).toContain("Total contract price per the insurance scope: $18,450.00");
    expect(mail[0]?.body).toContain(`https://app.test/coc/${cert?.token ?? ""}`);
    // A sent certificate can't be remade, and other companies can't open it.
    expect(await db.withTenant(a.tenantId, (tx) => createCertificate(tx, { jobId, today: TODAY }))).toEqual({
      ok: false,
      problems: ["This certificate was already sent to the carrier."],
    });
    expect(await db.withTenant(b.tenantId, (tx) => certificateByToken(tx, cert?.token ?? ""))).toBeNull();
  });
});
