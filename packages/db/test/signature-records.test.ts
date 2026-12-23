// Electronic signature records: the fingerprint of what was signed doesn't move when it's signed but does when a
// word changes, every record keeps the exact consent words, location is kept only when shared, records can't
// be changed or deleted, and companies stay apart.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  contentFingerprint,
  createDocumentTemplate,
  createLead,
  deviceName,
  ESIGN_CONSENT_TEXT,
  prepareJobDocument,
  recordSignature,
  signatureLines,
  signatureRecords,
  signJobDocument,
  type Database,
  type SignatureEvidence,
  type TenantTx,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobA: string;
let docA: string;

// A PNG big enough to count as a drawn signature (a blank pad makes a tiny file).
const png = Uint8Array.from([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  ...Array.from({ length: 800 }, (_, i) => i % 251),
]);
const inA = <T>(fn: (tx: TenantTx) => Promise<T>) => db.withTenant(a.tenantId, fn);
const evidence = (over: Partial<SignatureEvidence> = {}): SignatureEvidence => ({
  consented: true,
  ip: "203.0.113.7",
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit Version/18.0 Mobile Safari/604.1",
  timeZone: "America/Chicago",
  location: "shared",
  latitude: 36.162664,
  longitude: -86.781602,
  accuracyM: 12.4,
  remote: false,
  ...over,
});

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  jobA = (
    await inA((tx) =>
      createLead(tx, {
        customer: { name: "Ann Sign", phone: "+16155550111" },
        property: { street: "8 Elm St", city: "Franklin", state: "TN", zip: "37064" },
        track: "retail",
        salesRepId: a.ownerId,
      }),
    )
  ).jobId;
  const t = await inA((tx) =>
    createDocumentTemplate(tx, {
      title: "Work order",
      body: "I {{customer}} agree to the work.",
      companySigns: true,
      isContract: false,
      actorUserId: a.ownerId,
    }),
  );
  const prepared = await inA((tx) =>
    prepareJobDocument(tx, {
      jobId: jobA,
      templateId: (t as { id: string }).id,
      today: "2026-12-23",
      depositRate: 0.3,
      actorUserId: a.ownerId,
    }),
  );
  docA = (prepared as { id: string }).id;
});
afterAll(async () => drop());

describe("what was signed", () => {
  it("the fingerprint stays the same through signing, and changes if a word changes", async () => {
    const before = await inA((tx) => contentFingerprint(tx, "document", docA));
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    expect(
      await inA((tx) =>
        signJobDocument(tx, {
          jobId: jobA,
          documentId: docA,
          who: "homeowner",
          signature: png,
          typedName: "Ann Sign",
          userId: null,
        }),
      ),
    ).toBeNull();
    expect(await inA((tx) => contentFingerprint(tx, "document", docA))).toBe(before);
    await inA((tx) =>
      tx.query("UPDATE job_documents SET body = body || ' extra' WHERE id = $1", [docA]).catch(() => null),
    );
    const owner = await db.platform((tx) =>
      tx.query("UPDATE job_documents SET body = body || ' extra' WHERE id = $1 RETURNING id", [docA]),
    );
    expect(owner).toHaveLength(1);
    expect(await inA((tx) => contentFingerprint(tx, "document", docA))).not.toBe(before);
    await db.platform((tx) =>
      tx.query("UPDATE job_documents SET body = replace(body, ' extra', '') WHERE id = $1", [docA]),
    );
    expect(await inA((tx) => contentFingerprint(tx, "document", docA))).toBe(before);
  });
});

describe("the record", () => {
  it("keeps consent words, time, device, location and fingerprints", async () => {
    await inA((tx) =>
      recordSignature(tx, {
        jobId: jobA,
        subject: "document",
        subjectId: docA,
        signerRole: "homeowner",
        signerName: "Ann Sign",
        signature: png,
        evidence: evidence(),
      }),
    );
    const [r] = await inA((tx) => signatureRecords(tx, "document", docA));
    expect(r).toMatchObject({
      signerRole: "homeowner",
      signerName: "Ann Sign",
      consentText: ESIGN_CONSENT_TEXT,
      ip: "203.0.113.7",
      location: "shared",
      latitude: 36.162664,
      longitude: -86.781602,
      accuracyM: 12,
      signedRemotely: false,
    });
    expect(r!.contentSha256).toBe(await inA((tx) => contentFingerprint(tx, "document", docA)));
    expect(r!.signatureSha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("prints small lines with date, coordinates and device", async () => {
    const [r] = await inA((tx) => signatureRecords(tx, "document", docA));
    const lines = signatureLines(r!, "America/Chicago");
    expect(lines[0]).toMatch(/^Signed electronically .*2026/);
    expect(lines[0]).toMatch(/C[SD]T/);
    expect(lines[1]).toContain("36.16266, -86.78160 (within 12 m)");
    expect(lines[1]).toContain("iPhone, Safari");
    expect(lines[1]).toContain("IP 203.0.113.7");
  });
  it("keeps no coordinates when location wasn't shared, and says so", async () => {
    await inA((tx) =>
      recordSignature(tx, {
        jobId: jobA,
        subject: "document",
        subjectId: docA,
        signerRole: "company",
        signerName: "Owner",
        signature: png,
        evidence: evidence({ location: "denied", latitude: 1, longitude: 2 }),
      }),
    );
    const rec = (await inA((tx) => signatureRecords(tx, "document", docA))).find((x) => x.signerRole === "company")!;
    expect(rec).toMatchObject({ location: "denied", latitude: null, longitude: null, accuracyM: null });
    expect(signatureLines(rec, "America/Chicago")[1]).toContain("Location not shared");
    // "shared" with impossible coordinates is kept as unavailable, never as a made-up place.
    await inA((tx) =>
      recordSignature(tx, {
        jobId: jobA,
        subject: "document",
        subjectId: docA,
        signerRole: "rep",
        signerName: "Rep",
        signature: png,
        evidence: evidence({ latitude: 999, longitude: 5 }),
      }),
    );
    const rep = (await inA((tx) => signatureRecords(tx, "document", docA))).find((x) => x.signerRole === "rep")!;
    expect(rep).toMatchObject({ location: "unavailable", latitude: null });
  });
  it("can't be changed or deleted, and a record for something missing is refused", async () => {
    await expect(inA((tx) => tx.query("UPDATE signature_records SET signer_name = 'Someone else'"))).rejects.toThrow();
    await expect(inA((tx) => tx.query("DELETE FROM signature_records"))).rejects.toThrow();
    await expect(
      inA((tx) =>
        recordSignature(tx, {
          jobId: jobA,
          subject: "agreement",
          subjectId: "00000000-0000-4000-8000-000000000000",
          signerRole: "homeowner",
          signerName: "X",
          signature: png,
          evidence: evidence(),
        }),
      ),
    ).rejects.toThrow();
  });
  it("another company sees none of it", async () => {
    expect(await db.withTenant(b.tenantId, (tx) => signatureRecords(tx, "document", docA))).toEqual([]);
    expect(await db.withTenant(b.tenantId, (tx) => contentFingerprint(tx, "document", docA))).toBeNull();
  });
  it("names devices plainly", () => {
    expect(deviceName("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537")).toBe("Windows, Chrome");
    expect(deviceName("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537")).toBe("Android, Chrome");
    expect(deviceName(null)).toBe("Unknown device");
  });
  it("the words shown on the signing screen match the words kept", () => {
    const pad = readFileSync(new URL("../../../apps/web/components/signature-pad.tsx", import.meta.url), "utf8");
    const block = /const CONSENT =([\s\S]*?);/.exec(pad)?.[1] ?? "";
    const shown = [...block.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join("");
    expect(shown).toBe(ESIGN_CONSENT_TEXT);
  });
});
