// When commission can be paid: one point, or a split the company chooses; and the next payday.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_COMMISSION_PLAN,
  nextPayday,
  normalizeCommissionPlan,
  payableCommission,
  type PayFacts,
} from "../src/index.js";

const sold: PayFacts = { stage: "sold", depositCents: 0, paidCents: 0, priceCents: 2_000_000 };
const deposit: PayFacts = { ...sold, depositCents: 600_000, paidCents: 600_000 };
const complete: PayFacts = { ...deposit, stage: "complete" };
const paidOff: PayFacts = { ...complete, stage: "invoiced", paidCents: 2_000_000 };

describe("payable commission", () => {
  it("pays all at one point", () => {
    const at = (payOn: "sold" | "deposit" | "completed" | "collected", f: PayFacts) =>
      payableCommission(normalizeCommissionPlan({ payOn }), 200_000, f).payableCents;
    expect(at("sold", sold)).toBe(200_000);
    expect(at("deposit", sold)).toBe(0);
    expect(at("deposit", deposit)).toBe(200_000);
    expect(at("completed", deposit)).toBe(0);
    expect(at("completed", complete)).toBe(200_000);
    expect(at("collected", complete)).toBe(0);
    expect(at("collected", paidOff)).toBe(200_000);
    expect(at("sold", { ...sold, stage: "presented" })).toBe(0);
  });

  it("splits by the company's own percent, and says what the rest waits for", () => {
    const plan = normalizeCommissionPlan({
      payOn: "split",
      split: { firstPercent: 40, firstOn: "sold", restOn: "collected" },
    });
    expect(payableCommission(plan, 200_000, sold)).toEqual({
      payableCents: 80_000,
      waitingFor: "Rest waiting on the final check",
    });
    expect(payableCommission(plan, 200_000, paidOff)).toEqual({ payableCents: 200_000, waitingFor: null });
    expect(payableCommission(plan, 200_000, { ...sold, stage: "presented" }).payableCents).toBe(0);
  });

  it("keeps a split sensible: 1 to 99 percent, and the rest never due before the first part", () => {
    const plan = normalizeCommissionPlan({
      payOn: "split",
      split: { firstPercent: 150, firstOn: "collected", restOn: "sold" },
    });
    expect(plan.split).toEqual({ firstPercent: 99, firstOn: "sold", restOn: "collected" });
    expect(normalizeCommissionPlan({ payOn: "whenever" as never }).payOn).toBe("sold");
  });
});

describe("next payday", () => {
  it("every two weeks from a known payday", () => {
    const p = { every: "biweekly" as const, anchor: "2027-01-08" };
    expect(nextPayday(p, "2027-01-08")).toBe("2027-01-08");
    expect(nextPayday(p, "2027-01-09")).toBe("2027-01-22");
    expect(nextPayday(p, "2027-01-01")).toBe("2027-01-08");
  });
  it("weekly, twice a month, and monthly", () => {
    expect(nextPayday({ every: "weekly", anchor: "2027-01-08" }, "2027-01-10")).toBe("2027-01-15");
    expect(nextPayday({ every: "semimonthly", anchor: "" }, "2027-02-10")).toBe("2027-02-15");
    expect(nextPayday({ every: "semimonthly", anchor: "" }, "2027-02-16")).toBe("2027-02-28");
    expect(nextPayday({ every: "monthly", anchor: "" }, "2028-02-03")).toBe("2028-02-29");
    expect(DEFAULT_COMMISSION_PLAN.payday.every).toBe("biweekly");
  });
});
