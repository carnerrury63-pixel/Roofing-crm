// The December 2026 recheck (migration 0047) and the scheduled 90-day check (runCarrierAutoCheck).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../test-support/db.js";
import {
  carrierHistory,
  lastAutoCheck,
  listDirectory,
  pageHasPhone,
  runCarrierAutoCheck,
  type Database,
  type PageFetch,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
// Far enough out that every carrier checked on 2026-12-23 is due again.
const LATER = "2027-06-01";

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
});
afterAll(async () => drop());

const all = () => db.platform((tx) => listDirectory(tx, { includeArchived: true }));
const bySlug = async (slug: string) => (await all()).find((c) => c.slug === slug);

describe("phone found on a page", () => {
  it("matches the number however it's written, and not when glued to other digits", () => {
    expect(pageHasPhone("Call 1-800-732-5246 any time", "8007325246")).toBe(true);
    expect(pageHasPhone("Claims: (800) 732.5246", "8007325246")).toBe(true);
    expect(pageHasPhone('<a href="tel:+18007325246">', "8007325246")).toBe(true);
    expect(pageHasPhone("Ref 98007325246", "8007325246")).toBe(false);
    expect(pageHasPhone("800-732-5247", "8007325246")).toBe(false);
    expect(pageHasPhone("anything", "12")).toBe(false);
  });
});

describe("the December 2026 recheck", () => {
  it("marks the rechecked carriers verified, with the official page and date", async () => {
    const sf = await bySlug("state-farm");
    expect(sf).toMatchObject({
      verificationStatus: "verified",
      verifiedOn: "2026-12-23",
      claimsPhone: "8007325246",
      sourceUrl: "https://www.statefarm.com/claims/home-and-property",
    });
    const history = await carrierHistory(db, sf?.id ?? "");
    expect(history.map((h) => h.action)).toContain("verified");
  });

  it("fills only empty fields from the official page", async () => {
    // Foremost's seed had no existing-claims email; the official page lists one.
    expect(await bySlug("foremost")).toMatchObject({ existingClaimEmail: "myclaim@foremost.com" });
    // AAA Auto Club Group had no number on file; it now has the one on its official page.
    expect(await bySlug("aaa-acg")).toMatchObject({ claimsPhone: "8002289224", verificationStatus: "verified" });
  });

  it("adds the new carriers as verified, and never uses a new-claim address for documents", async () => {
    const list = await all();
    expect(list.filter((c) => c.active)).toHaveLength(66);
    expect(list.filter((c) => c.verificationStatus !== "verified").map((c) => c.slug)).toEqual(["sagesure"]);
    expect(await bySlug("twia")).toMatchObject({ claimsPhone: "8007882247", states: ["TX"] });
    const ms = await bySlug("mississippi-windstorm");
    expect(ms?.newClaimEmail).toBe("newclaims@msplans.com");
    expect(ms?.documentationEmail).toBe("msclaimsdocs@msplans.com");
  });
});

describe("a number that differs from the carrier's site", () => {
  it("is flagged for review, not overwritten", async () => {
    // The starting research had SageSure's Wilshire line; SageSure's own contact page lists another.
    const sage = await bySlug("sagesure");
    expect(sage).toMatchObject({ verificationStatus: "needs_review", claimsPhone: "8007808423" });
    const flag = (await carrierHistory(db, sage?.id ?? "")).find((h) => h.action === "flagged");
    expect(flag?.changes).toMatchObject({ site_phone: "8663117243", on_file: "8007808423" });
    expect(flag?.source).toBe("https://sagesure.com/contact-us/");
  });
});

describe("the scheduled 90-day check", () => {
  it("does nothing while every carrier is inside its 90 days", async () => {
    expect(await runCarrierAutoCheck(db, "2027-01-15", { fetchPage: async () => ({ status: 200, text: "" }) })).toEqual(
      [],
    );
  });

  it("confirms, flags or retries each due carrier without changing contact details", async () => {
    const before = await all();
    const pages: Record<string, PageFetch> = {};
    const fetchPage = async (url: string): Promise<PageFetch> => {
      const c = before.find((x) => x.sourceUrl === url || x.claimsUrl === url);
      const n = Object.keys(pages).length;
      pages[url] =
        n === 0
          ? { status: 200, text: `Call us at ${c?.claimsPhone?.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3")}` }
          : n === 1
            ? { status: 200, text: "Our claims page moved its numbers into an app." }
            : n === 2
              ? { status: 403, text: "" }
              : { status: 404, text: "" };
      return pages[url];
    };
    const results = await runCarrierAutoCheck(db, LATER, { limit: 4, fetchPage });
    expect(results.map((r) => r.outcome)).toEqual(["confirmed", "flagged", "unreachable", "flagged"]);

    const after = await all();
    for (const r of results) {
      const was = before.find((c) => c.id === r.carrierId);
      const now = after.find((c) => c.id === r.carrierId);
      expect(now?.claimsPhone).toBe(was?.claimsPhone);
      expect(now?.documentationEmail).toBe(was?.documentationEmail);
    }
    const [ok, missing, blocked, gone] = results.map((r) => after.find((c) => c.id === r.carrierId));
    expect(ok).toMatchObject({ verificationStatus: "verified", verifiedOn: LATER });
    expect(missing?.verificationStatus).toBe("needs_review");
    expect(blocked).toMatchObject({ verificationStatus: "verified", verifiedOn: "2026-12-23" });
    expect(gone?.verificationStatus).toBe("needs_review");
    expect((await carrierHistory(db, gone?.id ?? "")).some((h) => h.action === "flagged")).toBe(true);
    expect(await lastAutoCheck(db, blocked?.id ?? "")).toMatchObject({
      on: LATER,
      result: expect.stringMatching(/403/),
    });
  });

  it("works through the rest in batches, doesn't retry within a week, and leaves flagged carriers to the admin", async () => {
    const blocked = async (): Promise<PageFetch> => ({ status: 403, text: "" });
    const first = await runCarrierAutoCheck(db, LATER, { limit: 50, fetchPage: blocked });
    const second = await runCarrierAutoCheck(db, LATER, { limit: 50, fetchPage: blocked });
    // 66 carriers: SageSure is already flagged, and the 4 from the last test were looked at today.
    expect(first.length + second.length).toBe(61);
    expect(await runCarrierAutoCheck(db, "2027-06-02", { limit: 50, fetchPage: blocked })).toEqual([]);

    const flagged = (await all()).filter((c) => c.verificationStatus === "needs_review").map((c) => c.id);
    expect(flagged).toHaveLength(3);
    const weekLater = [
      ...(await runCarrierAutoCheck(db, "2027-06-09", { limit: 50, fetchPage: blocked })),
      ...(await runCarrierAutoCheck(db, "2027-06-09", { limit: 50, fetchPage: blocked })),
    ];
    // A week on, all are due again except the 3 flagged ones and the one confirmed today.
    expect(weekLater).toHaveLength(62);
    expect(weekLater.some((r) => flagged.includes(r.carrierId))).toBe(false);
  });
});
