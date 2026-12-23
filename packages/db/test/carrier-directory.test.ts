// The shared carrier directory, search, company overrides, and the claim's Insurance box.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  CARRIER_SEED,
  carrierCard,
  claimDesk,
  companyCarrierFor,
  createLead,
  formatPhone10,
  getClaim,
  claimRecipients,
  queueClaimEmail,
  listDirectory,
  logCommunication,
  normalizePhone,
  reportCarrier,
  saveCarrier,
  saveCarrierContact,
  saveCarrierOverride,
  saveClaimDetails,
  searchCarriers,
  setClaimCarrier,
  telLink,
  type ClaimDetailsInput,
  type Database,
} from "../src/index.js";

const TODAY = "2027-03-10";
let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobId: string;
let retailJob: string;

// Every email address in the owner's research; nothing else may appear in the seeded directory.
const PUBLISHED_EMAILS = new Set([
  "cscfnol@chubb.com",
  "claims@actec.net",
  "claim-account-coordination@tmamerica.com",
  "claims.communications@citizensfla.com",
  "claims@ngic.com",
  "myclaim@foremost.com",
  "plclaims1@amig.com",
  "claims@thig.com",
  "claimdocuments@afics.com",
  // Added by the December 23, 2026 recheck, each read on the carrier's own site.
  "claims@trueins.com",
  "claims@bambooinsurance.com",
  "claims@twia.org",
  "newclaims@msplans.com",
  "msclaimsdocs@msplans.com",
  "ficlaims@fmins.com",
]);
// After the recheck: the one carrier whose number on file differed from its own site.
const FLAGGED = new Set(["sagesure"]);

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  const lead = (track: "insurance" | "retail") =>
    db.withTenant(a.tenantId, (tx) =>
      createLead(tx, {
        customer: { name: `Claim ${track}` },
        property: { street: "4 Hail Rd", city: "Nashville", state: "TN", zip: "37201" },
        track,
        salesRepId: a.ownerId,
      }),
    );
  jobId = (await lead("insurance")).jobId;
  retailJob = (await lead("retail")).jobId;
});
afterAll(async () => drop());

const dir = () => db.withTenant(a.tenantId, (tx) => listDirectory(tx));
const idOf = async (slug: string) => (await dir()).find((c) => c.slug === slug)?.id ?? "";

describe("seeded directory", () => {
  it("has every researched carrier once, with valid numbers and only published emails", async () => {
    const list = await dir();
    expect(list).toHaveLength(CARRIER_SEED.length + 19); // 19 added by the recheck
    expect(new Set(list.map((c) => c.slug)).size).toBe(list.length);
    for (const seed of CARRIER_SEED) {
      const c = list.find((x) => x.slug === seed.slug);
      expect(c, seed.slug).toBeDefined();
      expect(c?.name).toBe(seed.name);
      // A carrier with no number in the research got the one on its official page; none was replaced.
      if (seed.phone) expect(c?.claimsPhone).toBe(seed.phone);
      if (c?.claimsPhone) {
        expect(c.claimsPhone).toMatch(/^[2-9]\d{9}$/);
        expect(telLink(c.claimsPhone)).toBe(`tel:+1${c.claimsPhone}`);
        expect(formatPhone10(c.claimsPhone)).toMatch(/^\d{3}-\d{3}-\d{4}$/);
      }
      for (const e of [
        c?.newClaimEmail,
        c?.existingClaimEmail,
        c?.documentationEmail,
        c?.supplementEmail,
        c?.cocEmail,
      ]) {
        if (e) expect(PUBLISHED_EMAILS.has(e), `${seed.slug}: ${e}`).toBe(true);
      }
      expect(c?.verificationStatus).toBe(FLAGGED.has(seed.slug) ? "needs_review" : "verified");
      expect(c?.naicCode).toBeNull(); // none verified yet
    }
    const chubb = list.find((c) => c.slug === "chubb");
    expect(chubb).toMatchObject({ newClaimEmail: "cscfnol@chubb.com", documentationEmail: null, cocEmail: null });
    const usaa = list.find((c) => c.slug === "usaa");
    expect(usaa).toMatchObject({ claimsFax: "8005318669", mailingAddress: expect.stringContaining("P.O. Box 33490") });
    // No number in the research; the recheck added the one on the Auto Club Group's own claims page.
    expect(list.find((c) => c.slug === "aaa-acg")?.claimsPhone).toBe("8002289224");
    expect(list.find((c) => c.slug === "bamboo")?.claimsUrl).toBeNull();
  });

  it("can't be changed by a company", async () => {
    const id = await idOf("state-farm");
    await expect(
      db.withTenant(a.tenantId, (tx) =>
        tx.query("UPDATE carrier_directory SET claims_phone = '8005550000' WHERE id = $1", [id]),
      ),
    ).rejects.toThrow();
  });

  it("reads phone numbers people type", () => {
    expect(normalizePhone("(800) 732-5246")).toBe("8007325246");
    expect(normalizePhone("+1 800.732.5246")).toBe("8007325246");
    expect(normalizePhone("732-5246")).toBeNull();
    expect(normalizePhone("100-732-5246")).toBeNull();
  });
});

describe("carrier search", () => {
  const top = async (term: string) => (await db.withTenant(a.tenantId, (tx) => searchCarriers(tx, term)))[0]?.name;
  it("finds carriers by name, abbreviation, legal name, legacy name and word order", async () => {
    expect(await top("State Farm")).toBe("State Farm");
    expect(await top("SF")).toBe("State Farm");
    expect(await top("usaa")).toBe("USAA");
    expect(await top("United Services Automobile Association")).toBe("USAA");
    expect(await top("NatGen")).toBe("National General");
    expect(await top("ASI")).toBe("Progressive / ASI");
    expect(await top("Safeco")).toBe("Safeco / Liberty Mutual");
    expect(await top("Liberty Mutual")).toBe("Liberty Mutual");
    expect(await top("Farm Bureau Tennessee")).toBe("Tennessee Farm Bureau");
    expect(await top("TN Farm Bureau")).toBe("Tennessee Farm Bureau");
    expect(await top("stat")).toBe("State Farm");
  });
  it("keeps separate carriers with similar names separate", async () => {
    const aaa = await db.withTenant(a.tenantId, (tx) => searchCarriers(tx, "AAA"));
    expect(
      aaa
        .filter((h) => h.name.startsWith("AAA"))
        .map((h) => h.name)
        .sort(),
    ).toEqual(["AAA / CSAA Insurance Group", "AAA Auto Club Enterprises", "AAA Auto Club Group"]);
    const connect = await db.withTenant(a.tenantId, (tx) => searchCarriers(tx, "CONNECT"));
    expect(connect.filter((h) => h.name.startsWith("CONNECT"))).toHaveLength(2);
  });
});

describe("company carriers and overrides", () => {
  it("makes one company row per directory carrier, and adopts an older same-name carrier", async () => {
    const old = await db.withTenant(a.tenantId, (tx) =>
      saveCarrier(tx, { name: "state farm", claimsEmail: "docs@sf-local.example" }),
    );
    expect(old.ok).toBe(true);
    const sf = await idOf("state-farm");
    const first = await db.withTenant(a.tenantId, (tx) => companyCarrierFor(tx, sf));
    const again = await db.withTenant(a.tenantId, (tx) => companyCarrierFor(tx, sf));
    expect(first).toBe(old.ok ? old.id : "");
    expect(again).toBe(first);
    const card = await db.withTenant(a.tenantId, (tx) => carrierCard(tx, { directoryId: sf }));
    expect(card).toMatchObject({ claimsPhone: "8007325246", documentationEmail: "docs@sf-local.example" });
  });

  it("a company's override wins for that company only", async () => {
    const sf = await idOf("state-farm");
    const mine = (await db.withTenant(a.tenantId, (tx) => companyCarrierFor(tx, sf))) ?? "";
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        saveCarrierOverride(tx, mine, {
          claimsPhone: "615-555-0101",
          claimsPhoneNote: "Local CAT office",
          notes: "Ask for Pat",
          favorite: true,
        }),
      ),
    ).toEqual([]);
    expect(await db.withTenant(a.tenantId, (tx) => saveCarrierOverride(tx, mine, { claimsPhone: "12" }))).toEqual([
      "Enter the claims phone like 800-555-1234.",
    ]);
    const forA = await db.withTenant(a.tenantId, (tx) => carrierCard(tx, { directoryId: sf }));
    const forB = await db.withTenant(b.tenantId, (tx) => carrierCard(tx, { directoryId: sf }));
    expect(forA).toMatchObject({
      claimsPhone: "6155550101",
      claimsPhoneNote: "Local CAT office",
      companyNotes: "Ask for Pat",
    });
    expect(forB).toMatchObject({ claimsPhone: "8007325246", companyNotes: null, documentationEmail: null });
    const hit = (await db.withTenant(a.tenantId, (tx) => searchCarriers(tx, "State Farm")))[0];
    expect(hit).toMatchObject({ favorite: true, claimsPhone: "6155550101" });
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        saveCarrierContact(tx, { carrierId: mine, name: "Pat Adjuster", role: "field_adjuster", phone: "6155550199" }),
      ),
    ).toEqual([]);
    expect((await db.withTenant(a.tenantId, (tx) => carrierCard(tx, { directoryId: sf })))?.contacts[0]?.name).toBe(
      "Pat Adjuster",
    );
    expect((await db.withTenant(b.tenantId, (tx) => carrierCard(tx, { directoryId: sf })))?.contacts).toEqual([]);
  });

  it("local carriers are searchable only by their company", async () => {
    await db.withTenant(a.tenantId, (tx) => saveCarrier(tx, { name: "Middle Tennessee Mutual", claimsEmail: "" }));
    expect((await db.withTenant(a.tenantId, (tx) => searchCarriers(tx, "middle tenn")))[0]).toMatchObject({
      local: true,
    });
    expect(await db.withTenant(b.tenantId, (tx) => searchCarriers(tx, "middle tenn"))).toEqual([]);
  });

  it("takes reports of wrong details, privately per company", async () => {
    const id = await idOf("hippo");
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        reportCarrier(tx, { carrierId: id, field: "claims_phone", note: "", userId: a.ownerId }),
      ),
    ).toHaveLength(1);
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        reportCarrier(tx, { carrierId: id, field: "claims_phone", note: "Number changed", userId: a.ownerId }),
      ),
    ).toEqual([]);
    expect(await db.withTenant(b.tenantId, (tx) => tx.query("SELECT 1 FROM carrier_reports"))).toHaveLength(0);
  });
});

describe("the claim's Insurance box", () => {
  const details = (over: Partial<ClaimDetailsInput> = {}): ClaimDetailsInput => ({
    claimNumber: "CLM-1",
    policyNumber: "POL-9",
    dateOfLoss: "2027-03-01",
    causeOfLoss: "hail",
    underwriter: "",
    fieldName: "Field Fran",
    fieldPhone: "615 555 0123",
    fieldEmail: "Fran@Example.com",
    deskName: "",
    deskPhone: "",
    deskEmail: "",
    supplementContact: "",
    docsTo: "",
    assignedUserId: a.ownerId,
    adjusterMeetingOn: "2027-03-15",
    status: "inspection_set",
    notes: "Roof and gutters",
    nextFollowUp: "2027-03-12",
    ...over,
  });

  it("picks the carrier, saves claim details, and keeps them to the company", async () => {
    const sf = await idOf("state-farm");
    expect(
      await db.withTenant(a.tenantId, (tx) => setClaimCarrier(tx, jobId, { directoryId: sf }, a.ownerId)),
    ).toBeNull();
    expect(
      await db.withTenant(a.tenantId, (tx) => setClaimCarrier(tx, retailJob, { directoryId: sf }, a.ownerId)),
    ).toMatch(/only for insurance/);
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        saveClaimDetails(tx, jobId, details(), { today: TODAY, actorUserId: a.ownerId }),
      ),
    ).toEqual([]);
    const desk = await db.withTenant(a.tenantId, (tx) => claimDesk(tx, jobId));
    expect(desk).toMatchObject({
      claimNumber: "CLM-1",
      status: "inspection_set",
      fieldAdjuster: { name: "Field Fran", phone: "6155550123", email: "fran@example.com" },
      nextFollowUp: "2027-03-12",
    });
    expect(desk?.carrier?.name).toBe("State Farm");
    expect(await db.withTenant(b.tenantId, (tx) => claimDesk(tx, jobId))).toMatchObject({
      claimNumber: "",
      carrier: null,
    });
  });

  it("checks the details", async () => {
    const bad = await db.withTenant(a.tenantId, (tx) =>
      saveClaimDetails(tx, jobId, details({ fieldPhone: "555", deskEmail: "nope", dateOfLoss: "2099-01-01" }), {
        today: TODAY,
        actorUserId: a.ownerId,
      }),
    );
    expect(bad).toHaveLength(3);
  });

  it("logs dialer openings once and never as answered, and follow-ups update the claim", async () => {
    const log = (over: Record<string, string>) =>
      db.withTenant(a.tenantId, (tx) =>
        logCommunication(tx, { jobId, kind: "dialer_opened", userId: a.ownerId, ...over }, { today: TODAY }),
      );
    expect(await log({ withWhom: "State Farm claims" })).toEqual([]);
    expect(await log({ withWhom: "State Farm claims" })).toEqual([]); // double tap: still one
    expect(await log({ outcome: "reached" })).toHaveLength(1);
    expect(await log({ kind: "call_carrier", outcome: "voicemail", followUpOn: "2027-03-14" })).toEqual([]);
    expect(await log({ kind: "note" })).toEqual(["Add a note, an outcome, or a follow-up date."]);
    expect(await log({ kind: "note", notes: "x", followUpOn: "2027-01-01" })).toEqual([
      "Pick a follow-up date from today on.",
    ]);
    const desk = await db.withTenant(a.tenantId, (tx) => claimDesk(tx, jobId));
    expect(desk?.log.map((l) => l.kind)).toEqual(["call_carrier", "dialer_opened"]);
    expect(desk?.nextFollowUp).toBe("2027-03-14");
    expect(await db.withTenant(b.tenantId, (tx) => tx.query("SELECT 1 FROM claim_communications"))).toHaveLength(0);
  });

  it("sends claim documents only to safe addresses: the claim's own, then published document emails, never a new-claim address", async () => {
    const blank = details({ fieldEmail: "", deskEmail: "", docsTo: "" });
    await db.withTenant(a.tenantId, (tx) =>
      saveClaimDetails(tx, jobId, blank, { today: TODAY, actorUserId: a.ownerId }),
    );
    await db.withTenant(a.tenantId, async (tx) =>
      setClaimCarrier(tx, jobId, { directoryId: await idOf("chubb") }, a.ownerId),
    );
    expect((await db.withTenant(a.tenantId, (tx) => getClaim(tx, jobId)))?.carrierEmail).toBeNull();
    await db.withTenant(a.tenantId, async (tx) =>
      setClaimCarrier(tx, jobId, { directoryId: await idOf("citizens-florida") }, a.ownerId),
    );
    expect((await db.withTenant(a.tenantId, (tx) => getClaim(tx, jobId)))?.carrierEmail).toBe(
      "claims.communications@citizensfla.com",
    );
    await db.withTenant(a.tenantId, (tx) =>
      saveClaimDetails(tx, jobId, details({ fieldEmail: "adj@example.com" }), { today: TODAY, actorUserId: a.ownerId }),
    );
    expect((await db.withTenant(a.tenantId, (tx) => getClaim(tx, jobId)))?.carrierEmail).toBe("adj@example.com");
  });

  it("prepares claim emails only to verified places, always waiting for approval", async () => {
    const tm = await idOf("tokio-marine-america");
    await db.withTenant(a.tenantId, (tx) => setClaimCarrier(tx, jobId, { directoryId: tm }, a.ownerId));
    await db.withTenant(a.tenantId, (tx) =>
      saveClaimDetails(tx, jobId, details({ claimNumber: "TM-77", fieldEmail: "fran@example.com" }), {
        today: TODAY,
        actorUserId: a.ownerId,
      }),
    );
    const to = await db.withTenant(a.tenantId, (tx) => claimRecipients(tx, jobId, "certificate"));
    expect(to.map((r) => r.address)).toEqual(["fran@example.com", "claim-account-coordination@tmamerica.com"]);
    expect(to.some((r) => r.address === "claims@actec.net")).toBe(false); // new-claim intake only
    expect(to[1]?.needsConfirm).toBe(true);
    const q = (over: Partial<Parameters<typeof queueClaimEmail>[1]> = {}) =>
      db.withTenant(a.tenantId, (tx) =>
        queueClaimEmail(tx, {
          jobId,
          doc: "certificate",
          to: "fran@example.com",
          note: "",
          confirmed: false,
          appUrl: "https://app.test",
          senderName: "Ann Owner",
          actorUserId: a.ownerId,
          ...over,
        }),
      );
    expect(await q({ to: "claims@actec.net" })).toHaveLength(1);
    expect(await q({ to: "someone@guess.example" })).toHaveLength(1);
    expect(await q({ to: "claim-account-coordination@tmamerica.com" })).toEqual([
      "Confirm that claim-account-coordination@tmamerica.com accepts this document before sending.",
    ]);
    expect(await q()).toEqual([]);
    const box = await db.withTenant(a.tenantId, (tx) =>
      tx.query<{ to_address: string; subject: string; status: string; body: string }>(
        "SELECT to_address, subject, status, body FROM outbox WHERE job_id = $1 AND kind = 'claim_correspondence'",
        [jobId],
      ),
    );
    expect(box).toHaveLength(1);
    expect(box[0]).toMatchObject({ to_address: "fran@example.com", status: "waiting_approval" });
    expect(box[0]?.subject).toBe("Claim #TM-77 — Claim insurance — Certificate of Completion");
    expect(box[0]?.body).toContain("Ann Owner");
    expect(await db.withTenant(b.tenantId, (tx) => claimRecipients(tx, jobId, "certificate"))).toEqual([]);
  });
});
