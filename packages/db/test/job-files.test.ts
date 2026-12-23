// Files kept on jobs: what is allowed, what each file really is, removing and restoring, search, and walls
// between companies.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  addJobFile,
  cleanFileName,
  createLead,
  jobFileBytes,
  jobFileUsage,
  listJobFiles,
  lookAtFile,
  removeJobFile,
  restoreJobFile,
  searchJobFiles,
  updateJobFile,
  type Database,
  type TenantTx,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobA: string;
let jobB: string;

const lead = (tx: TenantTx, rep: string, name: string) =>
  createLead(tx, {
    customer: { name, phone: "+16155550111" },
    property: { street: "12 Oak Ln", city: "Franklin", state: "TN", zip: "37064" },
    track: "insurance",
    salesRepId: rep,
  });

const enc = (s: string) => new TextEncoder().encode(s);
const pdf = (extra = "") => enc(`%PDF-1.4\n% scope ${extra}\n%%EOF`);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const docx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9]);

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  jobA = (await db.withTenant(a.tenantId, (tx) => lead(tx, a.ownerId, "Ann Scope"))).jobId;
  jobB = (await db.withTenant(b.tenantId, (tx) => lead(tx, b.ownerId, "Ben Scope"))).jobId;
});
afterAll(async () => drop());

const inA = <T>(fn: (tx: TenantTx) => Promise<T>) => db.withTenant(a.tenantId, fn);
const add = (name: string, bytes: Uint8Array, category = "insurance_scope", job = jobA) =>
  inA((tx) => addJobFile(tx, { jobId: job, category, name, bytes, userId: a.ownerId }));

describe("what a file is", () => {
  it("goes by the first bytes, not the name", () => {
    expect(lookAtFile("scope.pdf", pdf())).toMatchObject({ contentType: "application/pdf", opens: true });
    expect(lookAtFile("photo.jpg", jpeg)).toMatchObject({ contentType: "image/jpeg", opens: true });
    expect(lookAtFile("contract.docx", docx)).toMatchObject({ label: "Word", opens: false });
    expect(lookAtFile("notes.txt", enc("hello"))).toMatchObject({ opens: true, label: "Text" });
    // A web page renamed .txt still only ever shows as plain text.
    expect(lookAtFile("page.txt", enc("<script>alert(1)</script>")).contentType).toBe("text/plain; charset=utf-8");
    expect(lookAtFile("mystery.bin", new Uint8Array([0, 1, 2]))).toMatchObject({
      contentType: "application/octet-stream",
      opens: false,
    });
  });
  it("cleans names", () => {
    expect(cleanFileName("C:\\Users\\me\\Scope.pdf")).toBe("Scope.pdf");
    expect(cleanFileName("../../etc/passwd")).toBe("passwd");
    expect(cleanFileName('a"b<c>.pdf')).toBe("abc.pdf");
    expect(cleanFileName("   ")).toBe("File");
    expect(cleanFileName(`${"x".repeat(400)}.pdf`)).toHaveLength(300);
  });
});

describe("keeping files", () => {
  it("keeps PDFs, photos, Word files and text, exactly as sent", async () => {
    const r = await add("State Farm scope.pdf", pdf("a"));
    expect("id" in r).toBe(true);
    expect("id" in (await add("Signed contract.jpg", jpeg, "contract"))).toBe(true);
    expect("id" in (await add("Change order.docx", docx, "change_order"))).toBe(true);
    const got = await inA((tx) => jobFileBytes(tx, (r as { id: string }).id));
    expect(Buffer.compare(got!.bytes, Buffer.from(pdf("a")))).toBe(0);
    expect(got!.file.category).toBe("insurance_scope");
  });
  it("turns away programs, empty files, oversized files, fakes and duplicates", async () => {
    expect(await add("invoice.exe", pdf("x"))).toEqual({ problem: expect.stringContaining("Programs") });
    expect(await add("page.html", enc("<b>hi</b>"))).toEqual({ problem: expect.stringContaining("Programs") });
    expect(await add("macro.xlsm", docx)).toEqual({ problem: expect.stringContaining("Programs") });
    expect(await add("empty.pdf", new Uint8Array())).toEqual({ problem: "That file is empty." });
    expect(await add("big.pdf", new Uint8Array(4 * 1024 * 1024 + 1))).toEqual({
      problem: expect.stringContaining("4 MB"),
    });
    expect(await add("fake.pdf", enc("not really a pdf"))).toEqual({
      problem: expect.stringContaining("isn't the kind"),
    });
    expect(await add("copy.pdf", pdf("a"))).toEqual({ problem: expect.stringContaining("already on this job") });
  });
  it("an unknown type becomes Other", async () => {
    const r = await add("letter.txt", enc("Dear homeowner"), "nonsense");
    const files = await inA((tx) => listJobFiles(tx, jobA));
    expect(files.find((f) => f.id === (r as { id: string }).id)?.category).toBe("other");
  });
});

describe("changing and removing", () => {
  it("renames keeping the ending, changes type, and keeps a history", async () => {
    const files = await inA((tx) => listJobFiles(tx, jobA));
    const scope = files.find((f) => f.name === "State Farm scope.pdf")!;
    expect(
      await inA((tx) =>
        updateJobFile(tx, scope.id, { name: "First scope", category: "supplement", note: "Round 1" }, a.ownerId),
      ),
    ).toBeNull();
    const after = (await inA((tx) => listJobFiles(tx, jobA))).find((f) => f.id === scope.id)!;
    expect(after).toMatchObject({ name: "First scope.pdf", category: "supplement", note: "Round 1" });
    const log = await inA((tx) =>
      tx.query<{ action: string }>("SELECT action FROM audit_log WHERE entity_id = $1", [jobA]),
    );
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(["job.file_added", "job.file_changed"]));
  });
  it("removing needs a reason, hides the file, keeps it, and it can come back", async () => {
    const f = (await inA((tx) => listJobFiles(tx, jobA)))[0]!;
    expect(await inA((tx) => removeJobFile(tx, f.id, "  ", a.ownerId))).toBe("Say why the file is being removed.");
    expect(await inA((tx) => removeJobFile(tx, f.id, "Wrong job", a.ownerId))).toBeNull();
    expect((await inA((tx) => listJobFiles(tx, jobA))).some((x) => x.id === f.id)).toBe(false);
    const all = await inA((tx) => listJobFiles(tx, jobA, { removed: true }));
    expect(all.find((x) => x.id === f.id)).toMatchObject({ removedWhy: "Wrong job" });
    expect(await inA((tx) => restoreJobFile(tx, f.id, a.ownerId))).toBeNull();
    expect((await inA((tx) => listJobFiles(tx, jobA))).some((x) => x.id === f.id)).toBe(true);
  });
  it("files can't be deleted outright", async () => {
    await expect(inA((tx) => tx.query("DELETE FROM job_files"))).rejects.toThrow();
  });
});

describe("finding files", () => {
  it("searches by customer, address, file name and type", async () => {
    expect((await inA((tx) => searchJobFiles(tx, { term: "Ann" }))).hits.length).toBeGreaterThan(0);
    expect((await inA((tx) => searchJobFiles(tx, { term: "oak ln" }))).hits.length).toBeGreaterThan(0);
    expect((await inA((tx) => searchJobFiles(tx, { term: "change order" }))).hits).toHaveLength(1);
    expect((await inA((tx) => searchJobFiles(tx, { category: "contract" }))).hits).toHaveLength(1);
    expect((await inA((tx) => searchJobFiles(tx, { term: "100%_" }))).hits).toHaveLength(0);
    const usage = await inA((tx) => jobFileUsage(tx));
    expect(usage.files).toBe(4);
    expect(usage.bytes).toBeGreaterThan(0);
  });
  it("a salesperson's search only covers their own jobs", async () => {
    const other = "00000000-0000-4000-8000-000000000000";
    expect((await inA((tx) => searchJobFiles(tx, { onlyRep: other }))).hits).toHaveLength(0);
    expect((await inA((tx) => searchJobFiles(tx, { onlyRep: a.ownerId }))).hits.length).toBe(4);
  });
});

describe("walls between companies", () => {
  it("one company never sees or touches another's files", async () => {
    const r = await db.withTenant(b.tenantId, (tx) =>
      addJobFile(tx, { jobId: jobB, category: "permit", name: "Permit.pdf", bytes: pdf("b"), userId: b.ownerId }),
    );
    const idB = (r as { id: string }).id;
    expect(await inA((tx) => jobFileBytes(tx, idB))).toBeNull();
    expect(await inA((tx) => removeJobFile(tx, idB, "x", a.ownerId))).toBe("That file wasn't found.");
    expect(await add("Sneaky.pdf", pdf("c"), "other", jobB)).toEqual({ problem: "That job wasn't found." });
    expect((await inA((tx) => searchJobFiles(tx, { term: "Permit" }))).hits).toHaveLength(0);
  });
});
