import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  DEFAULT_PRESENTATION,
  getPresentationContent,
  mergePresentation,
  monthlyPaymentCents,
  savePresentationContent,
  type Database,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string };
let b: { tenantId: string };

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});
afterAll(async () => drop());

describe("presentation wording", () => {
  it("a new company gets the plain defaults", async () => {
    expect(await db.withTenant(a.tenantId, (tx) => getPresentationContent(tx))).toEqual(DEFAULT_PRESENTATION);
  });

  it("saves a company's own words, keeps defaults for the rest, and keeps companies apart", async () => {
    await db.withTenant(a.tenantId, (tx) =>
      savePresentationContent(tx, { whyTitle: "Family owned since 1998", workmanshipYears: 10 }),
    );
    const mine = await db.withTenant(a.tenantId, (tx) => getPresentationContent(tx));
    expect(mine).toMatchObject({ whyTitle: "Family owned since 1998", workmanshipYears: 10 });
    expect(mine.process).toEqual(DEFAULT_PRESENTATION.process);
    expect((await db.withTenant(b.tenantId, (tx) => getPresentationContent(tx))).whyTitle).toBe(
      DEFAULT_PRESENTATION.whyTitle,
    );
  });

  it("ignores broken saved values instead of showing them", () => {
    const merged = mergePresentation({
      whyPoints: "oops",
      financeExampleApr: 9.99,
      financeTermsMonths: [0],
      welcomeTitle: " ",
    });
    expect(merged.whyPoints).toEqual(DEFAULT_PRESENTATION.whyPoints);
    expect(merged.financeExampleApr).toBe(DEFAULT_PRESENTATION.financeExampleApr);
    expect(merged.financeTermsMonths).toEqual(DEFAULT_PRESENTATION.financeTermsMonths);
    expect(merged.welcomeTitle).toBe(DEFAULT_PRESENTATION.welcomeTitle);
  });
});

describe("monthly payment estimate", () => {
  it("matches the standard loan formula, rounded up to the dollar", () => {
    // $20,000 at 9.99% for 120 months is $264.20, shown as $265.
    expect(monthlyPaymentCents(2_000_000, 0.0999, 120)).toBe(26_500);
    expect(monthlyPaymentCents(1_200_000, 0, 12)).toBe(100_000);
    expect(monthlyPaymentCents(0, 0.1, 60)).toBe(0);
  });
});
